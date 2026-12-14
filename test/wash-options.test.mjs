import test from "node:test";
import assert from "node:assert/strict";
import {rankWashOptions,washPushDue} from "../src/wash-options.js";
import {homeEnergyProfile} from "../public/wash-options.js";

const start=Date.parse("2026-12-14T07:00:00+01:00");
const quarter=900000;

test("wash price checks run on local quarter hours after 13:30 in both seasons",()=>{
  assert.equal(washPushDue(Date.parse("2026-12-14T12:29:00Z")),false);
  assert.equal(washPushDue(Date.parse("2026-12-14T12:30:00Z")),true);
  assert.equal(washPushDue(Date.parse("2026-07-14T11:30:00Z")),true);
  assert.equal(washPushDue(Date.parse("2026-07-14T11:31:00Z")),false);
  assert.equal(washPushDue(Date.parse("2026-07-14T20:15:00Z")),false);
});
function slots(rates){
  return rates.map((rate,i)=>({start:start+i*quarter,end:start+(i+1)*quarter,rate}));
}

test("ranks the whole wash cycle and offers a separate practical slot",()=>{
  const result=rankWashOptions(slots([0,8,2,2,3,3,1,1]),{now:start,minutes:30,kwh:2});
  assert.equal(result.best.start,start+6*quarter);
  assert.equal(result.best.spotCost,2);
  assert.equal(result.fallback.start,start+2*quarter);
  assert.equal(result.fallback.spotCost,4);
});

test("rejects a cycle spanning a missing price interval",()=>{
  const prices=slots([0,0,1,1]);
  prices.splice(1,1);
  const result=rankWashOptions(prices,{now:start,minutes:30,kwh:1});
  assert.equal(result.best.start,start+2*quarter);
  assert.equal(result.fallback,null);
});

test("uses Home Energy settings for VAT, variable charges and finish deadline",()=>{
  assert.deepEqual(homeEnergyProfile("#wash=home-energy-v1&minutes=120&kwh=0.7&extra=0.5&hours=8"),
    {minutes:"120",kwh:"0.7",extra:"0.5",hours:"8"});
  assert.deepEqual(homeEnergyProfile("#wash=home-energy-v1&minutes=1.5&extra=-5"),{});
  const result=rankWashOptions(slots([2,2,0,0]),{now:start,minutes:30,kwh:0.7,extra:0.5,deadline:start+2*quarter});
  assert.equal(result.best.start,start);
  assert.equal(result.best.estimatedCost,2.1);
});
