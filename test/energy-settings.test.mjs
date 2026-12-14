import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {energySettings} from "../src/energy-settings.js";
import {energyChargeValue} from "../public/energy-charges.js";

const origin="https://almanac.test";
function request(method,body,requestOrigin=origin){
  const init={method};
  if(body)Object.assign(init,{body:JSON.stringify(body),headers:{"Content-Type":"application/json","Origin":requestOrigin}});
  return new Request(origin+"/api/energy-settings",init);
}
function database(){
  const connection=new DatabaseSync(":memory:");
  return {
    close:()=>connection.close(),
    prepare(sql){
      const statement=connection.prepare(sql);
      return {
        run:()=>statement.run(),
        bind(...args){return {run:()=>statement.run(...args),first:()=>statement.get(...args)};}
      };
    }
  };
}

test("shares charges by account and preserves an existing value during migration",async t=>{
  const db=database();
  t.after(db.close);
  const send=(method,body,user="owner")=>energySettings(request(method,body),db,user).then(response=>response.json());
  assert.deepEqual(await send("GET"),{extra:null});
  assert.deepEqual(await send("PUT",{extra:0.89575,initialize:true}),{extra:0.89575});
  assert.deepEqual(await send("PUT",{extra:1,initialize:true}),{extra:0.89575});
  assert.deepEqual(await send("GET"),{extra:0.89575});
  assert.deepEqual(await send("GET",undefined,"another"),{extra:null});
  assert.deepEqual(await send("PUT",{extra:0}),{extra:0});
  assert.deepEqual(await send("GET"),{extra:0});
});

test("rejects cross-origin writes and invalid charge values",async t=>{
  const db=database();
  t.after(db.close);
  assert.equal((await energySettings(request("PUT",{extra:1},"https://other.test"),db,"owner")).status,403);
  for(const extra of ["0.9",null,-1,101]){
    assert.equal((await energySettings(request("PUT",{extra}),db,"owner")).status,400);
  }
  assert.equal((await energySettings(request("POST",{}),db,"owner")).status,405);
});

test("distinguishes an empty charge from an explicit zero",()=>{
  assert.equal(energyChargeValue(null),null);
  assert.equal(energyChargeValue(""),null);
  assert.equal(energyChargeValue("0"),0);
  assert.equal(energyChargeValue("0.89575"),0.89575);
  assert.equal(energyChargeValue("101"),null);
});