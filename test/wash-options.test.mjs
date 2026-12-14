import test from "node:test";
import assert from "node:assert/strict";
import {rankWashOptions} from "../src/wash-options.js";

const start=Date.parse("2026-12-14T07:00:00+01:00");
const quarter=900000;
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
