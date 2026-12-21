import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { seasonalBaseline } from "../public/home-energy/energy-insights.mjs";
import { energyDashboardEdit } from "../src/energy-dashboard-edit.js";
import { readDashboardDetails, saveDashboardRecord } from "../src/energy-dashboard-records.js";
import { configuredDeviceInventory } from "../src/energy-inventory.mjs";
import { deviceMonthCosts } from "../public/home-energy/device-inventory.mjs";
import { compareElpatron } from "../public/home-energy/elpatron-comparison.mjs";
import { compareHousehold, dailyChartData, weatherAdjustedHousehold } from "../public/home-energy/eon-household.mjs";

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

test("E.ON daily readings persist privately, can replace estimates, and exclude provisional and transition dates", async () => {
  const {db,owner,send} = fixture();
  const record = (date,kwh,mode,quality,outdoor=null) => ({operation:"eon-household",date,kwh,mode,quality,outdoor});
  assert.equal((await send(record("2026-12-14",80,"on","chart"))).status,200);
  assert.equal((await send(record("2026-12-17",40,"off","meter",4.9))).status,200);
  assert.equal((await send(record("2026-12-16",60,"transition","meter"))).status,200);
  assert.equal((await send(record("2026-12-21",20,"off","provisional"))).status,200);
  assert.equal((await send(record("2026-12-21",20,"off","meter"))).status,400);
  assert.equal((await send(record("2026-02-30",20,"off","meter"))).status,400);
  assert.equal((await send(record("2026-12-14",90,"on","meter"), Date.parse("2026-12-21T12:01Z"))).status,200);
  const snapshot = await readDashboardDetails(db,owner);
  const result = compareHousehold(snapshot.householdReadings);
  assert.equal(snapshot.householdReadings.length,4);
  assert.equal(result.on.average,90);
  assert.equal(result.off.average,40);
  assert.equal(result.off.outdoor,4.9);
  assert.equal(result.on.estimated,false);
  assert.equal(result.saving,50);
  assert.equal((await readDashboardDetails(db,"other@example.invalid")).householdReadings.length,0);
});

test("daily chart orders dates and calculates Ecodan share only with complete matched readings", async () => {
  const {db,owner,send} = fixture();
  await send({operation:"eon-household",date:"2026-12-17",kwh:40,ecodanKwh:24,mode:"off",quality:"meter",outdoor:4.9});
  await send({operation:"eon-household",date:"2026-12-14",kwh:80,mode:"on",quality:"meter"});
  await send({operation:"eon-household",date:"2026-12-21",kwh:20,ecodanKwh:10,mode:"off",quality:"provisional"});
  const rows = dailyChartData((await readDashboardDetails(db,owner)).householdReadings);
  assert.deepEqual(rows.map(row=>row.date),["2026-12-14","2026-12-17","2026-12-21"]);
  assert.deepEqual(rows.map(row=>row.share),[null,60,null]);
  assert.equal(rows[1].day-rows[0].day,3);
});

test("weather adjustment fits all complete on-days and only compares complete off-days within the baseline temperature range", () => {
  const row = (date,kwh,outdoor,mode="on",quality="meter") => ({date,kwh,outdoor,mode,quality});
  const baseline = [0,1,2,3,4].map((outdoor,index)=>row(`2026-12-0${index+1}`,70-3*outdoor,outdoor));
  const rows = [...baseline,row("2026-12-06",20,2,"transition"),row("2026-12-07",40,2,"off"),row("2026-12-08",50,4,"off"),
    row("2026-12-09",1,3,"off","provisional"),row("2026-12-10",2,9,"off"),row("2026-12-11",2,1,"on","chart")];
  const model = weatherAdjustedHousehold(rows);
  assert.equal(model.baselineDays,5);
  assert.equal(model.comparedDays,2);
  assert.equal(model.slope,-3);
  assert.equal(model.expectedPerDay,61);
  assert.equal(model.actualPerDay,45);
  assert.equal(model.savingPerDay,16);
  assert.equal(model.savingTotal,32);
  assert.equal(model.predictions.has("2026-12-06"),false);
  assert.equal(model.predictions.has("2026-12-10"),false);
  assert.equal(weatherAdjustedHousehold(baseline.slice(0,4)),null);
});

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

test("add devices, edit descriptions, archive and restore with measured history retained",async()=>{
  const {db,owner,send}=fixture();
  const now=Date.parse("2026-12-21T12:00Z");
  const add=await send({operation:"device-details",id:"",name:"New monitor",description:"Desk display",
    startMonth:"2026-11",kwh:30},now);
  assert.equal(add.status,200);
  const added=await add.json();
  assert.ok(added.device.startsWith("custom-"));
  const newId=added.device;
  const rows=(month,snapshot)=>deviceMonthCosts(configuredDeviceInventory(snapshot.deviceProfiles,snapshot.deviceArchives,snapshot.deviceDetails),
    snapshot.deviceReadings,[],month,snapshot.deviceEstimates).rows;
  let snapshot=await readDashboardDetails(db,owner);
  assert.equal(rows("2026-10",snapshot).find(row=>row.id===newId),undefined);
  assert.equal(rows("2026-11",snapshot).find(row=>row.id===newId).kwh,30);
  assert.equal(rows("2026-12",snapshot).find(row=>row.id===newId).kwh,31);
  assert.equal((await send({operation:"device-details",id:newId,name:"Renamed display",description:"Updated details"},now+1)).status,200);
  assert.equal((await send({operation:"device-details",id:"kitchen-fridge",name:"Kitchen refrigerator",description:"New description"},now+2)).status,200);
  snapshot=await readDashboardDetails(db,owner);
  const fridge=rows("2026-12",snapshot).find(row=>row.id==="kitchen-fridge");
  assert.equal(fridge.name,"Kitchen refrigerator");
  assert.equal(fridge.usage,"New description");
  assert.equal(fridge.kwh,16.14);
  assert.equal(rows("2026-12",snapshot).find(row=>row.id===newId).usage,"Updated details");
  assert.equal(rows("2026-12",snapshot).find(row=>row.id===newId).kwh,31);
  assert.equal((await send({operation:"device-archive",id:newId,month:"2026-12",archived:true},now+3)).status,200);
  snapshot=await readDashboardDetails(db,owner);
  assert.equal(rows("2026-11",snapshot).find(row=>row.id===newId).kwh,30);
  assert.equal(rows("2026-12",snapshot).find(row=>row.id===newId),undefined);
  await saveDashboardRecord(db,owner,{operation:"device",device:newId,month:"2026-12",kwh:19,issuedAt:now+4});
  snapshot=await readDashboardDetails(db,owner);
  const archived=rows("2026-12",snapshot).find(row=>row.id===newId);
  assert.equal(archived.kwh,19);
  assert.equal(archived.archived,true);
  assert.equal((await send({operation:"device-archive",id:newId,month:"2027-01",archived:false},now+5)).status,200);
  assert.equal((await send({operation:"device-estimate",device:newId,month:"2027-01",scope:"ongoing",kwh:40},now+6)).status,200);
  snapshot=await readDashboardDetails(db,owner);
  assert.equal(rows("2027-01",snapshot).find(row=>row.id===newId).kwh,40);
  assert.equal((await send({operation:"device-details",id:"unknown",name:"Invalid",description:""},now+7)).status,404);
  assert.equal((await send({operation:"device-details",id:"",name:"Bad",description:"",startMonth:"2026-13",kwh:15},now+7)).status,400);
  assert.equal((await send({operation:"device-archive",id:newId,month:"2026-10",archived:true},now+7)).status,400);
  const other=await readDashboardDetails(db,"other@example.invalid");
  assert.equal(other.deviceDetails.length,0);
  assert.equal(rows("2026-12",other).find(row=>row.id===newId),undefined);
});

test("edit monthly and recurring device estimates, reset them and preserve measured readings",async()=>{
  const {db,owner,send}=fixture();
  const now=Date.parse("2026-12-21T12:00Z");
  const input={operation:"device-estimate",device:"main-pc",month:"2026-11",scope:"ongoing",kwh:60};
  assert.equal((await send(input,now)).status,200);
  assert.equal((await send({...input,month:"2026-12",scope:"month",kwh:75},now+1)).status,200);
  assert.equal((await send({...input,kwh:-1},now+2)).status,400);
  assert.equal((await send({...input,device:"pc-screens"},now+2)).status,400);
  assert.equal((await send({...input,kwh:10},now+2,"https://other.invalid")).status,403);
  const inventory=configuredDeviceInventory();
  const calculate=(snapshot,month)=>deviceMonthCosts(inventory,snapshot.deviceReadings,
    [{month,kwh:1000,variable:200000}],month,snapshot.deviceEstimates).rows.find(row=>row.id==="main-pc");
  let snapshot=await readDashboardDetails(db,owner);
  assert.equal(calculate(snapshot,"2026-10").kwh,44.64);
  assert.equal(calculate(snapshot,"2026-11").kwh,60);
  assert.equal(calculate(snapshot,"2026-11").cost,120);
  assert.equal(calculate(snapshot,"2026-12").kwh,75);
  assert.equal(calculate(snapshot,"2027-01").kwh,62);
  assert.equal((await send({...input,scope:"month",month:"2026-12",kwh:null},now+2)).status,200);
  snapshot=await readDashboardDetails(db,owner);
  assert.equal(calculate(snapshot,"2026-12").kwh,62);
  await saveDashboardRecord(db,owner,{operation:"device",device:"main-pc",month:"2026-12",kwh:33,issuedAt:now+3});
  snapshot=await readDashboardDetails(db,owner);
  assert.equal(calculate(snapshot,"2026-12").kwh,33);
  assert.equal(calculate(snapshot,"2026-12").measured,33);
  assert.equal((await send({...input,kwh:null,month:"2027-01"},now+4)).status,200);
  snapshot=await readDashboardDetails(db,owner);
  assert.equal(calculate(snapshot,"2027-01").kwh,44.64);
  assert.equal((await readDashboardDetails(db,"other@example.invalid")).deviceEstimates.length,0);
});

test("one-off pool estimates can account for out-of-season use and zero remains an estimate",async()=>{
  const {db,owner,send}=fixture();
  await send({operation:"device-estimate",device:"pool",month:"2026-12",scope:"month",kwh:12});
  await send({operation:"device-estimate",device:"pool",month:"2026-08",scope:"month",kwh:0});
  const snapshot=await readDashboardDetails(db,owner);
  const rows=month=>deviceMonthCosts(configuredDeviceInventory(),[],[],month,snapshot.deviceEstimates).rows;
  assert.equal(rows("2026-12").find(row=>row.id==="pool").kwh,12);
  assert.equal(rows("2026-08").find(row=>row.id==="pool").kwh,0);
  assert.equal(rows("2026-07").find(row=>row.id==="pool").kwh,297.6);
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
