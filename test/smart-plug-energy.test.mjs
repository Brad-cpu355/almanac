import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ingestSmartPlugs, smartPlugHistory, interval, localDay, pruneSmartPlugs } from "../src/smart-plug-energy.mjs";
const Q=900000,owner="test@example.invalid",token="x".repeat(48);
const migration=readFileSync(new URL("../migrations/energy/0001_smart_plug.sql",import.meta.url),"utf8");
const t=Date.parse("2026-12-20T13:00:00Z");
function fixture(){
  const raw=new DatabaseSync(":memory:");raw.exec(migration);raw.exec(migration);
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
  return {raw,db,env,send,reading,importDay,history};
}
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
