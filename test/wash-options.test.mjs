import test from "node:test";
import assert from "node:assert/strict";
import {rankWashOptions,washPushDue,washSpotRange} from "../src/wash-options.js";
import {homeEnergyPriceRanges,homeEnergyProfile} from "../public/wash-options.js";

const start=Date.parse("2026-12-14T07:00:00+01:00");
const quarter=900000;

test("shows Home Energy price ranges for the Stockholm date of the handoff",()=>{
  const hash="#wash=home-energy-v1&priceDate=2026-12-14&todayLow=-0.2&todayHigh=4&tomorrowLow=0&tomorrowHigh=3";
  assert.deepEqual(homeEnergyPriceRanges(hash,start),{today:{low:-0.2,high:4},tomorrow:{low:0,high:3}});
  assert.equal(homeEnergyPriceRanges(hash,Date.parse("2026-12-14T23:00:00Z")),null);
  assert.deepEqual(homeEnergyPriceRanges("#wash=home-energy-v1&priceDate=2026-12-14&todayLow=2&todayHigh=1",start),
    {today:null,tomorrow:null});
  assert.equal(homeEnergyPriceRanges("#wash=home-energy-v1",start),null);
});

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

test("daily spot ranges include VAT and retain negative prices",()=>{
  assert.deepEqual(washSpotRange(slots([0,2,-0.4,1])),{low:-0.5,high:2.5});
  assert.deepEqual(washSpotRange(slots([0,0])),{low:0,high:0});
  assert.equal(washSpotRange(undefined),null);
});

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
