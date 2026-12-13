import {test} from "node:test";
import assert from "node:assert/strict";
import {checkedSuggestions,extractRenewal,policyTermEnd} from "../src/renewal-extraction.js";
test("policy expiry requires an explicit, unique and valid dated term",()=>{
 const row=chunk_text=>({chunk_text,chunk_index:1,page_number:3});
 const quote="Avtalstid 2025-03-01 - 2026-02-28";
 assert.deepEqual(policyTermEnd([row(quote)]),{value:"2026-02-28",quote,section:2,page:3});
 assert.equal(policyTermEnd([row(quote),row("Försäkringstid 2026-03-01 – 2027-02-28")]),undefined);
 for(const invalid of ["Huvudförfallodag 1 mars","Avtalstid 2025-03-01 - 2026-02-30","Avtalstid 2027-01-01 - 2026-01-01"]){
  assert.equal(policyTermEnd([row(invalid)]),undefined);
 }
});
const rows=[{chunk_index:0,page_number:2,chunk_text:"Förnyas 1 mars 2027. Årspremie 4800 SEK. Automatisk förnyelse."}];
test("accepts supported Swedish evidence and rejects fabricated quotations",()=>{
 const result=checkedSuggestions(JSON.stringify({renewal_date:{value:"2027-03-01",quote:"Förnyas 1 mars 2027",section:1},cost:{value:4800,currency:"SEK",quote:"Årspremie 4800 SEK",section:1},cancellation_deadline:{value:"2027-02-01",quote:"Cancel by February",section:1}}),rows);
 assert.equal(result.renewal_date.page,2);assert.equal(result.cost.value,4800);assert.equal(result.cancellation_deadline,undefined);
});
test("rejects malformed dates, currencies, section references and types",()=>{
 const quote="Årspremie 4800 SEK";
 assert.deepEqual(checkedSuggestions(JSON.stringify({renewal_date:{value:"2027-02-30",quote,section:1},cost:{value:4800,currency:"USD",quote,section:1},provider:{value:"Unknown",quote,section:2},auto_renew:{value:"yes",quote,section:1},recurrence_months:{value:0,quote,section:1}}),rows),{});
});
test("missing or oversized extracted text does not invoke AI",async()=>{
 for(const [results,status] of [[[],409],[[{chunk_text:"x".repeat(40001)}],422]]){
 const env={DB:{prepare:()=>({bind:()=>({all:async()=>({results})})})}};
 assert.equal((await extractRenewal(env,"test")).status,status);
 }
});
