import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ingestSmartPlugs, smartPlugHistory, smartPlugAssignment, smartPlugManage, interval, localDay, pruneSmartPlugs } from "../src/smart-plug-energy.mjs";
const Q=900000,owner="test@example.invalid",token="x".repeat(48);
const migration=readFileSync(new URL("../migrations/energy/0001_smart_plug.sql",import.meta.url),"utf8");
const assignmentMigration=readFileSync(new URL("../migrations/energy/0002_smart_plug_assignments.sql",import.meta.url),"utf8");
const t=Date.parse("2026-12-20T13:00:00Z");
function fixture(legacy=false){
  const raw=new DatabaseSync(":memory:");raw.exec(migration);raw.exec(migration);
  if(!legacy){raw.exec(assignmentMigration);raw.exec(assignmentMigration);}
  const wrap=(sql,args=[])=>({
    bind:(...values)=>wrap(sql,values),
    run:async()=>({meta:{changes:Number(raw.prepare(sql).run(...args).changes)}}),
    first:async()=>raw.prepare(sql).get(...args)||null,
    all:async()=>({results:raw.prepare(sql).all(...args)})
  });
  const db={prepare:sql=>wrap(sql),batch:async statements=>{
    raw.exec("BEGIN");try{const result=await Promise.all(statements.map(s=>s.run()));raw.exec("COMMIT");return result;}catch(e){raw.exec("ROLLBACK");throw e;}
  }};
  const env={DB:db,VAULT_ALLOWED_EMAILS:owner,SMART_PLUG_INGEST_TOKEN:token};
  const slots=async day=>Array.from({length:96},(_,i)=>({start:t-Q+i*Q,end:t+i*Q,rate:1}));
  const reading=(counter,device="main-pc")=>({device,label:"Main PC",source:"integrated",counter,power:40,current:.2,voltage:225});
  const send=(ts,readings,auth=token)=>ingestSmartPlugs(new Request("https://example.invalid/api/smart-plug-ingest",{method:"POST",headers:{Authorization:"Bearer "+auth,"Content-Type":"application/json"},body:JSON.stringify({timestamp:ts,readings})}),env,slots,ts);
  const importDay=(day,kwh,origin="https://example.invalid")=>smartPlugHistory(new Request("https://example.invalid/api/smart-plug-history",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify({device:"main-pc",day,kwh})}),db,owner,slots,t+86400000);
  const history=async()=>await (await smartPlugHistory(new Request("https://example.invalid/api/smart-plug-history?from=2026-12-01&to=2026-12-21"),db,owner,slots,t+86400000)).json();
  const assign=(body,now,origin="https://example.invalid")=>smartPlugAssignment(new Request("https://example.invalid/api/smart-plug-assignment",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),db,owner,now);
  const manage=(body,origin="https://example.invalid")=>smartPlugManage(new Request("https://example.invalid/api/smart-plug-manage",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),db,owner);
  return {raw,db,env,send,reading,importDay,history,assign,manage};
}
test("register and rename plugs while preserving appliance history and counters",async()=>{
  const f=fixture();
  await f.send(t,[f.reading(1)]);
  await f.send(t+Q,[f.reading(1.02)]);
  assert.equal((await f.history()).plugs[0].label,"SmartPlug 1");
  assert.equal((await f.manage({action:"rename",id:"main-pc",label:"PC plug"})).status,200);
  assert.equal((await f.manage({action:"add",id:"smartplug-2",label:"SmartPlug 2"})).status,200);
  assert.equal((await f.manage({action:"add",id:"smartplug-2",label:"Duplicate"})).status,409);
  assert.equal((await f.manage({action:"rename",id:"main-pc",label:"Bad"},"https://other.invalid")).status,403);
  const added=(await f.history()).plugs.find(p=>p.id==="smartplug-2");
  assert.equal(added.appliance,null);
  assert.equal(added.last_ts,null);
  await f.assign({plug:"smartplug-2",label:"Test appliance"},t+Q+1000);
  await f.send(t+2*Q,[f.reading(1.03),f.reading(4,"smartplug-2")]);
  await f.send(t+3*Q,[f.reading(1.04),f.reading(4.05,"smartplug-2")]);
  const history=await f.history();
  const pc=history.plugs.find(p=>p.id==="main-pc");
  assert.equal(pc.label,"PC plug");
  assert.equal(pc.appliance,"main-pc");
  assert.ok(Math.abs(history.days.find(row=>row.device==="main-pc").kwh-.04)<1e-8);
  assert.ok(Math.abs(history.days.find(row=>row.device!=="main-pc").kwh-.05)<1e-8);
});

test("physical label migration is applied once without touching appliance history",async()=>{
  const f=fixture();
  await f.send(t,[f.reading(1)]);
  f.raw.prepare("UPDATE smart_plug_plugs SET label='Main PC'").run();
  const migration=readFileSync(new URL("../migrations/energy/0003_smart_plug_name.sql",import.meta.url),"utf8");
  f.raw.exec(migration);
  assert.equal((await f.history()).plugs[0].label,"SmartPlug 1");
  await f.manage({action:"rename",id:"main-pc",label:"Main PC"});
  f.raw.exec(migration);
  assert.equal((await f.history()).plugs[0].label,"Main PC");
  assert.equal((await f.history()).appliances[0].label,"Main PC");
});

test("authenticated collection, idempotency, cost, daily summary, multiple devices",async()=>{
  const f=fixture();
  assert.equal((await f.send(t,[f.reading(1)],"wrong")).status,403);
  assert.equal((await f.send(t,[f.reading(1),f.reading(1)])).status,400);
  assert.equal((await (await f.send(t,[f.reading(1),f.reading(2,"other")])).json()).accepted,2);
  assert.equal((await (await f.send(t+Q,[f.reading(1.02),f.reading(2.1,"other")])).json()).accepted,2);
  assert.equal((await (await f.send(t+Q,[f.reading(1.02)])).json()).accepted,0);
  const {days}=await f.history();const pc=days.find(d=>d.device==="main-pc");
  assert.ok(Math.abs(pc.kwh-.02)<1e-8);assert.ok(Math.abs(pc.cost-.025)<1e-8);
  assert.equal(pc.intervals,1);assert.equal(pc.gaps,1);
});
test("import replaces same day's total, cannot import current day or cross origin, survives retention",async()=>{
  const f=fixture();await f.send(t,[f.reading(1)]);await f.send(t+Q,[f.reading(1.02)]);
  assert.equal((await f.importDay("2026-12-21",.7)).status,400);
  assert.equal((await f.importDay("2026-12-20",.7,"https://other.invalid")).status,403);
  assert.equal((await f.importDay("2026-12-20",.7)).status,200);
  assert.equal((await f.importDay("2026-12-20",.8)).status,200);
  await pruneSmartPlugs(f.db,t+91*86400000);
  assert.equal(f.raw.prepare("SELECT count(*) n FROM smart_plug_samples").get().n,0);
  assert.equal(f.raw.prepare("SELECT count(*) n FROM smart_plug_daily").get().n,1);
  const {days}=await f.history();assert.equal(days.length,1);assert.equal(days[0].kwh,.8);assert.equal(days[0].source,"smart-life");
});
test("missing and reset readings cannot invent energy; midnight belongs to preceding interval",()=>{
  const prior={ts:t,counter:1,source:"integrated"};
  assert.equal(interval(prior,{counter:0,source:"integrated"},t+Q).kwh,null);
  assert.equal(interval(prior,{counter:1.2,source:"integrated"},t+2*Q).quality,"gap");
  assert.equal(interval(prior,{counter:null,source:"integrated"},t+Q).kwh,null);
  assert.equal(interval(prior,{counter:1.2,source:"meter"},t+Q).kwh,null);
  const midnight=Date.parse("2026-12-20T23:00:00Z");
  assert.equal(localDay(midnight-1),"2026-12-20");assert.equal(localDay(midnight),"2026-12-21");
});
test("reassigning a physical plug keeps each appliance history and skips the transition",async()=>{
  const f=fixture();
  await f.send(t,[f.reading(1)]);
  await f.send(t+Q,[f.reading(1.02)]);
  const assigned=await (await f.assign({plug:"main-pc",label:"PC + monitors"},t+Q+1000)).json();
  const appliance=assigned.appliance;
  assert.ok(appliance.startsWith("appliance-"));
  await f.send(t+2*Q,[f.reading(1.06)]);
  await f.send(t+3*Q,[f.reading(1.09)]);
  assert.equal((await (await f.send(t+2*Q,[f.reading(1.06)])).json()).accepted,0);
  await f.assign({plug:"main-pc",appliance:"main-pc"},t+3*Q+1000);
  await f.send(t+4*Q,[f.reading(1.13)]);
  await f.send(t+5*Q,[f.reading(1.15)]);
  const result=await f.history();
  assert.equal(result.plugs[0].appliance,"main-pc");
  assert.equal(result.appliances.length,2);
  assert.ok(Math.abs(result.days.find(d=>d.device==="main-pc").kwh-.04)<1e-8);
  assert.ok(Math.abs(result.days.find(d=>d.device===appliance).kwh-.03)<1e-8);
  const changes=f.raw.prepare("SELECT count(*) n FROM smart_plug_samples WHERE quality='assignment-change'").get();
  assert.equal(changes.n,2);
});
test("unassigned and additional plugs remain independent and cannot claim one appliance twice",async()=>{
  const f=fixture();
  await f.send(t,[f.reading(1),f.reading(4,"other")]);
  assert.equal((await f.assign({plug:"other",appliance:"main-pc"},t+1000)).status,409);
  assert.equal((await f.assign({plug:"main-pc",appliance:null},t+1000,"https://other.invalid")).status,403);
  await f.assign({plug:"main-pc",appliance:null},t+1000);
  await f.send(t+Q,[f.reading(1.2),f.reading(4.05,"other")]);
  await f.assign({plug:"other",appliance:"main-pc"},t+Q+1000);
  await f.send(t+2*Q,[f.reading(1.4),f.reading(4.07,"other")]);
  await f.send(t+3*Q,[f.reading(4.10,"other")]);
  const history=await f.history();
  assert.ok(Math.abs(history.days.find(d=>d.device==="main-pc").kwh-.03)<1e-8);
  assert.ok(Math.abs(history.days.find(d=>d.device==="other").kwh-.05)<1e-8);
  assert.equal(history.plugs.find(p=>p.id==="main-pc").appliance,null);
});
test("legacy migration preserves the last meter counter and is safe to repeat after assigning",async()=>{
  const f=fixture(true);
  f.raw.prepare("INSERT INTO smart_plug_samples VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(owner,"main-pc",t,"2026-12-20","Main PC",1,40,225,.2,"integrated",null,null,"baseline");
  f.raw.exec(assignmentMigration);
  // Simulate one legacy Worker reading arriving before the new Worker deploys.
  f.raw.prepare("INSERT INTO smart_plug_samples VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(owner,"main-pc",t+Q,"2026-12-20","Main PC",1.01,40,225,.2,"integrated",.01,.0125,"integrated");
  await f.send(t+2*Q,[f.reading(1.03)]);
  const result=await (await f.assign({plug:"main-pc",label:"Monitors"},t+2*Q+1000)).json();
  f.raw.exec(assignmentMigration);
  assert.equal((await f.history()).plugs[0].appliance,result.appliance);
  assert.equal(f.raw.prepare("SELECT count(*) n FROM smart_plug_plugs").get().n,1);
  assert.ok(Math.abs((await f.history()).days.find(d=>d.device==="main-pc").kwh-.03)<1e-8);
});
