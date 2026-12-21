import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { deviceSmartPlugForecasts, expectedIntervals, projectSmartPlugMonth } from "../src/device-smart-plug-forecasts.mjs";
import { deviceMonthCosts } from "../public/home-energy/device-inventory.mjs";
import { configuredDeviceInventory } from "../src/energy-inventory.mjs";

function reading(day,kwh,intervals=96,source="automatic"){
  return {day,kwh,intervals,source};
}
test("a forecast is available immediately and becomes actual at full coverage",()=>{
  const early=projectSmartPlugMonth("2026-12",[reading("2026-12-19",.5,24)]);
  assert.equal(early.measuredKwh,.5);
  assert.equal(early.projectedKwh,62);
  assert.equal(early.completeDays,0);
  const updated=projectSmartPlugMonth("2026-12",[reading("2026-12-19",.5,24),reading("2026-12-20",1.5)]);
  assert.equal(updated.measuredKwh,2);
  assert.equal(updated.completeDays,1);
  assert.equal(updated.projectedKwh,46.625);
  const full=projectSmartPlugMonth("2026-12",Array.from({length:31},(_,i)=>reading("2026-12-"+String(i+1).padStart(2,"0"),1)));
  assert.equal(full.fullMonth,true);
  assert.equal(full.projectedKwh,31);
});
test("prior readings forecast the next month without filling missing intervals with zero",()=>{
  const next=projectSmartPlugMonth("2027-01",[reading("2026-12-20",2),reading("2027-02-01",50)]);
  assert.equal(next.measuredKwh,0);
  assert.equal(next.projectedKwh,62);
  assert.equal(next.lastDay,"2026-12-20");
  assert.equal(projectSmartPlugMonth("2026-11",[reading("2026-12-20",2)]),null);
  assert.equal(expectedIntervals("2026-03-29"),92);
  assert.equal(expectedIntervals("2026-10-25"),100);
  const imported=projectSmartPlugMonth("2026-03",[reading("2026-03-29",2,null,"smart-life")]);
  assert.equal(imported.measuredIntervals,92);
  assert.equal(imported.completeDays,1);
});
function fixture(){
  const raw=new DatabaseSync(":memory:");
  for(const name of ["0001_smart_plug.sql","0002_smart_plug_assignments.sql"])
    raw.exec(readFileSync(new URL("../migrations/energy/"+name,import.meta.url),"utf8"));
  function wrap(sql,args=[]){
    return {bind:(...values)=>wrap(sql,values),
      run:async()=>({meta:{changes:Number(raw.prepare(sql).run(...args).changes)}}),
      first:async()=>raw.prepare(sql).get(...args)||null,
      all:async()=>({results:raw.prepare(sql).all(...args)})};
  }
  const db={prepare:sql=>wrap(sql),batch:async statements=>Promise.all(statements.map(s=>s.run()))};
  const owner="owner@example.invalid";
  const send=(body,month="2026-12",account=owner,origin="https://example.invalid",now)=>deviceSmartPlugForecasts(
    new Request("https://example.invalid/api/device-smart-plug-forecasts?month="+month,body?{
      method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}:undefined),db,account,now);
  raw.prepare("INSERT INTO smart_plug_appliances VALUES (?,?,?)").run(owner,"workstation","Main Workstation");
  raw.prepare("INSERT INTO smart_plug_daily(owner,device,day,label,kwh,intervals,latest_ts) VALUES(?,?,?,?,?,?,?)")
    .run(owner,"workstation","2026-12-20","Main Workstation",1,96,0);
  return {raw,db,owner,send};
}
test("seed the workstation link, replace imported days, enforce links and retain history",async()=>{
  const {raw,owner,send}=fixture();
  const response=await send();
  assert.equal(response.status,200);
  let result=await response.json();
  assert.equal(result.forecasts[0].device,"main-pc");
  assert.equal(result.forecasts[0].projection.projectedKwh,31);
  raw.prepare("INSERT INTO smart_plug_imports VALUES(?,?,?,?,?,?,?)").run(owner,"workstation","2026-12-20","Main Workstation",2,0,0);
  result=await (await send()).json();
  assert.equal(result.forecasts[0].projection.measuredKwh,2);
  assert.equal(result.forecasts[0].projection.projectedKwh,62);
  assert.equal((await send({device:"kettle",appliance:"workstation"})).status,409);
  assert.equal((await send({device:"main-pc",appliance:null})).status,200);
  assert.equal((await (await send()).json()).forecasts.length,0);
  assert.equal((await send({device:"kettle",appliance:"workstation"})).status,200);
  assert.equal((await send({device:"main-pc",appliance:"workstation"})).status,409);
  assert.equal((await (await send(null,"2027-02")).json()).forecasts[0].projection.measuredKwh,0);
  assert.equal((await send({device:"kettle",appliance:null},"2026-12",owner,"https://other.invalid")).status,403);
  assert.equal((await (await send(null,"2026-12","other@example.invalid")).json()).forecasts.length,0);
});
test("highlight only a recently reporting measurement for the linked appliance",async()=>{
  const {raw,owner,send}=fixture();
  const now=Date.parse("2026-12-21T12:00Z");
  const assigned=now-20*60000;
  raw.prepare("INSERT INTO smart_plug_plugs(owner,id,label,appliance,assigned_at,last_ts,last_counter,last_assignment_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(owner,"main-pc","SmartPlug 1","workstation",assigned,now-5*60000,12,assigned);
  let result=await (await send(null,"2026-12",owner,undefined,now)).json();
  assert.equal(result.forecasts[0].measuring,true);
  result=await (await send(null,"2026-12",owner,undefined,now+31*60000)).json();
  assert.equal(result.forecasts[0].measuring,false);
  raw.prepare("UPDATE smart_plug_plugs SET assigned_at=?, last_assignment_at=? WHERE owner=? AND id='main-pc'")
    .run(now,assigned,owner);
  result=await (await send(null,"2026-12",owner,undefined,now)).json();
  assert.equal(result.forecasts[0].measuring,false);
  raw.prepare("UPDATE smart_plug_plugs SET appliance=NULL,assigned_at=? WHERE owner=? AND id='main-pc'")
    .run(now+1,owner);
  result=await (await send(null,"2026-12",owner,undefined,now+1000)).json();
  assert.equal(result.forecasts[0].measuring,false);
  assert.ok(result.forecasts[0].projection);
});

test("the deployment migration links Main Workstation once and preserves a manual unlink",async()=>{
  const {raw,send}=fixture();
  const migration=readFileSync(new URL("../migrations/energy/0004_device_smart_plug_links.sql",import.meta.url),"utf8");
  raw.exec(migration);
  assert.equal(raw.prepare("SELECT appliance FROM device_smart_plug_links WHERE device='main-pc'").get().appliance,"workstation");
  await send({device:"main-pc",appliance:null});
  raw.exec(migration);
  assert.equal(raw.prepare("SELECT appliance FROM device_smart_plug_links WHERE device='main-pc'").get().appliance,null);
});
test("forecast replaces estimate only, manual measurements retain priority and fallback cost appears",()=>{
  const forecast={device:"main-pc",label:"Main Workstation",projection:projectSmartPlugMonth("2026-12",[reading("2026-12-20",2)])};
  const inventory=configuredDeviceInventory();
  const bills=[{month:"2026-11",kwh:1000,variable:200000}];
  const row=readings=>deviceMonthCosts(inventory,readings,bills,"2026-12",[],[forecast]).rows.find(row=>row.id==="main-pc");
  assert.equal(row([]).kwh,62);
  assert.equal(row([]).cost,124);
  assert.equal(row([]).forecastRateMonth,"2026-11");
  assert.equal(row([{device:"main-pc",month:"2026-12",kwh:44}]).kwh,44);
  assert.equal(row([{device:"main-pc",month:"2026-12",kwh:44}]).usingForecast,false);
});
