import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readEnergyProject,saveEnergyAction} from "../src/energy-efficiency-project.js";

test("private energy project actions can be created, updated and verified only by their owner",async()=>{
  const raw=new DatabaseSync(":memory:");
  function wrap(sql,args=[]){return {bind:(...values)=>wrap(sql,values),run:async()=>({meta:{changes:Number(raw.prepare(sql).run(...args).changes)}}),all:async()=>({results:raw.prepare(sql).all(...args)})};}
  const db={prepare:sql=>wrap(sql)};
  const owner="owner@example.invalid",other="other@example.invalid";
  const input={title:"Measure dehumidifier",category:"Appliances",priority:"high",targetDate:"2027-01-22",status:"planned",details:"Measure one week",estimatedSavings:"27 kWh/month",verifiedSavings:""};
  assert.equal((await saveEnergyAction(db,owner,{...input,targetDate:"2027-02-31"},1)).status,400);
  const created=(await (await saveEnergyAction(db,owner,input,2)).json()).actions[0];
  assert.equal(created.title,input.title);
  assert.equal((await readEnergyProject(db,other)).length,0);
  assert.equal((await saveEnergyAction(db,other,{...created,status:"done"},3)).status,409);
  assert.equal((await saveEnergyAction(db,owner,{...created,status:"done",verifiedSavings:"24 kWh/month"},4)).status,200);
  assert.equal((await readEnergyProject(db,owner))[0].verifiedSavings,"24 kWh/month");
  assert.equal((await saveEnergyAction(db,owner,created,5)).status,409);
});
