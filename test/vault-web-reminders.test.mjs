import test from "node:test";
import assert from "node:assert/strict";
import {extractWebText} from "../src/vault-web.js";
import {inspectionSuggestions,vehicleDetails,extractReminders} from "../src/vault-reminders.js";
test("fee evidence works with or without inspection and excludes combined tax or conflicting fees",async()=>{
 const extract=async extra=>{
  const results=[{chunk_index:0,chunk_text:"Registreringsnummer ABC12X\n"+extra},{chunk_index:1,chunk_text:"Vägtrafikregisteravgift\n\n74 kr"}];
  return extractReminders({DB:{prepare:()=>({bind:()=>({first:async()=>({status:"ready"}),all:async()=>({results})})})}},"doc");
 };
 const only=await extract("Fordonskattepliktigt Nej");
 assert.equal(only.kind,"register_fee");
 assert.equal(only.registerFee.section,2);
 assert.deepEqual(only.suggestions,{});
 const both=await extract("Besiktigas senast 2028-07-31");
 assert.equal(both.kind,"inspection");
 assert.equal(both.registerFee.value,74);
 for(const extra of ["Årsskatt 1200 kronor","Fordonskattepliktigt Ja","Vägtrafikregisteravgift 80 kr","Registreringsnummer DEF45G"]){
  assert.equal((await extract(extra)).registerFee,null);
 }
});
test("Transportstyrelsen Word paragraphs yield one trailer inspection and a separate register fee",()=>{
 const deadline="Besiktigas senast\n\n2028-07-31";
 const rows=[
  {chunk_index:0,chunk_text:"Registreringsnummer\n\nABC12X\n\n"+deadline},
  {chunk_index:1,chunk_text:deadline+"\n\nSenast godkända besiktning\n\n2026-07-01\n\nFordonskattepliktigt\n\nNej\n\nVägtrafikregisteravgift\n\n74 kr"}
 ];
 const result=inspectionSuggestions(rows);
 assert.equal(result.renewal_date.value,"2028-07-31");
 assert.equal(result.renewal_date.quote,deadline);
 assert.deepEqual(vehicleDetails(rows),{registration:"ABC12X",tax:null,fee:74,month:null});
 assert.deepEqual(inspectionSuggestions([...rows,{chunk_index:2,chunk_text:"Besiktas senast 2028-08-31"}]),{});
});
test("HTML extraction ignores scripts and preserves table labels",()=>{
 const text=extractWebText("<script>bad()</script><table><tr><td>Besiktas senast</td><td>2027-11-30</td></tr></table>","text/html");
 assert.equal(text,"Besiktas senast 2027-11-30");
 assert.equal(inspectionSuggestions([{chunk_text:text,chunk_index:0}]).renewal_date.value,"2027-11-30");
});
test("MHTML quoted printable extraction",()=>{
 const raw='Content-Type: multipart/related; boundary="abc"\r\n\r\n--abc\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<p>Besiktas senast 2027-11-30</p><p>=C3=85r</p>\r\n--abc--';
 assert.match(extractWebText(raw,"multipart/related"),/År/);
});
test("Invalid and conflicting dates are not proposed",()=>{
 const row=chunk_text=>({chunk_text,chunk_index:0});
 assert.deepEqual(inspectionSuggestions([row("Besiktas senast 2027-02-30")]),{});
 assert.deepEqual(inspectionSuggestions([row("Besiktas senast 2027-11-30"),row("Besiktas senast 2028-11-30")]),{});
});
