import test from "node:test";
import assert from "node:assert/strict";
import "../public/inbox.js";
const {preview,dismissSelected} = globalThis.AlmanacInbox;

test("Unikum preview exposes the topic while preserving source fields", () => {
  const item = Object.freeze({
    subject:"Your latest notifications from Unikum - guardian in Malmö stad GRF",
    sender:'"Unikum.net" <unikum@unikum.net>',
    snippet:"Hello Test Parent. In the last 24 hours, you, as guardian, have received these notifications. Linnéskolan * A Teacher has written a message, &quot;Klassdag 9d&quot;. Best regards,"
  });
  assert.deepEqual(preview(item),{heading:"Klassdag 9d",sender:"Unikum.net",snippet:"Linnéskolan · A Teacher"});
});
test("subject-only mail handles Swedish characters, numeric entities and missing fields",()=>{
  assert.equal(preview({subject:"M&ouml;te &#38; &#xC5;sa &#99999999;"}).heading,"Möte & Åsa &#99999999;");
  assert.equal(preview({}).heading,"(No subject)");
  assert.equal(preview({subject:"Dentist"}).snippet,"");
  assert.equal(preview({subject:"Hello",snippet:"Hello Sam. Best regards,"}).snippet,"Hello Sam. Best regards,");
});
test("bulk review sends only distinct selected IDs to the correct inbox and reports failures",async()=>{
  for(const scope of ["personal","school"]){
    const calls=[];
    const failed=await dismissSelected(scope,["a","b","a","c","d"],async(url,options)=>{
      const body=JSON.parse(options.body);
      calls.push([url,options.method,body]);
      if(body.id==="b") throw Error("offline");
      if(body.id==="c") return new Response(null,{status:409});
      return Response.json({status:"dismissed"});
    });
    assert.equal(failed,2);
    assert.deepEqual(calls,["a","b","c","d"].map(id=>["/api/"+scope+"-email/review","POST",{id,decision:"dismiss"}]));
  }
});
