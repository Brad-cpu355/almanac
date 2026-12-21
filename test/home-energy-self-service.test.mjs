import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { seasonalBaseline } from "../public/home-energy/energy-insights.mjs";
import { energyDashboardEdit } from "../src/energy-dashboard-edit.js";
import { readDashboardDetails } from "../src/energy-dashboard-records.js";
import { compareElpatron } from "../public/home-energy/elpatron-comparison.mjs";

function fixture(){
  const raw=new DatabaseSync(":memory:");
  function wrap(sql,args=[]){
    return {bind:(...values)=>wrap(sql,values),
      run:async()=>({meta:{changes:Number(raw.prepare(sql).run(...args).changes)}}),
      first:async()=>raw.prepare(sql).get(...args)||null,
      all:async()=>({results:raw.prepare(sql).all(...args)})};
  }
  const db={prepare:sql=>wrap(sql),batch:async statements=>Promise.all(statements.map(s=>s.run()))};
  const owner="owner@example.invalid";
  const send=(body,now=Date.parse("2026-12-21T12:00Z"),origin="https://example.invalid",weather)=>energyDashboardEdit(
    new Request("https://example.invalid/api/energy-dashboard-edit",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),db,owner,now,weather);
  return { db,owner,send };
}

test("baseline uses only complete April–October seasons after the change",()=>{
  const readings={"2024-05":500,"2024-07":600,"2026-11":4000};
  for(let month=4;month<=10;month++){
    const suffix=String(month).padStart(2,"0");
    readings["2023-"+suffix]=5000;
    readings["2025-"+suffix]=1000;
    readings["2026-"+suffix]=1200;
  }
  assert.deepEqual(seasonalBaseline(readings),{kwh:1100,years:[2025,2026]});
  delete readings["2026-05"];
  assert.deepEqual(seasonalBaseline(readings),{kwh:1000,years:[2025]});
  assert.equal(seasonalBaseline({"2024-06":1000}),null);
});

test("observations persist per authenticated owner and reject cross-origin changes",async()=>{
  const {db,owner,send}=fixture();
  assert.equal((await send({operation:"insights",notes:"Pool pump checked."})).status,200);
  assert.equal((await readDashboardDetails(db,owner)).insightNotes,"Pool pump checked.");
  assert.equal((await readDashboardDetails(db,"other@example.invalid")).insightNotes,"");
  assert.equal((await send({operation:"insights",notes:"unwanted"},undefined,"https://other.invalid")).status,403);
  await send({operation:"insights",notes:"Updated notes"});
  assert.equal((await readDashboardDetails(db,owner)).insightNotes,"Updated notes");
});

test("save and edit Elpatron readings, fetch weather, reject overlaps, recalculate",async()=>{
  const {db,owner,send}=fixture();
  const start=Date.parse("2026-12-19T04:00Z"), end=Date.parse("2026-12-20T04:00Z");
  const period={operation:"elpatron",start,end,mode:"off",heatingKwh:20,indoor:19,outdoor:null};
  const now=Date.parse("2026-12-21T12:00Z");
  let calls=0;
  const weather=async()=>{calls++;return {outdoor:4,source:"SMHI hourly",tailMinutes:0};};
  assert.equal((await send(period,now,undefined,weather)).status,200);
  assert.equal(calls,1);
  assert.equal((await send({...period,start:start+3600000},now+1,undefined,weather)).status,409);
  const updated=await send({...period,heatingKwh:22,outdoor:4},now+2);
  assert.equal(updated.status,200);
  assert.equal((await updated.json()).period.source,"SMHI hourly");
  const on={...period,start:end,end:end+86400000,mode:"on",heatingKwh:44,outdoor:4};
  assert.equal((await send(on,now+3)).status,200);
  const saved=(await readDashboardDetails(db,owner)).elpatronPeriods;
  assert.equal(saved.length,2);
  assert.equal(compareElpatron(saved).find(row=>row.mode==="off").saving,22);
});
