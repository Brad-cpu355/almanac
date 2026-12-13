import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import worker from "../src/worker.js";
test("renewals enforce two-account privacy and owner-only mutations",async t=>{
 const sql=new DatabaseSync(":memory:");t.after(()=>sql.close());
 sql.exec(readFileSync(new URL("../migrations/vault/0011_financial_renewals.sql",import.meta.url),"utf8"));
 sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE vault_documents(id TEXT PRIMARY KEY,title TEXT,status TEXT);");
 sql.exec(readFileSync(new URL("../migrations/vault/0012_renewal_documents.sql",import.meta.url),"utf8"));
 sql.exec(readFileSync(new URL("../migrations/vault/0013_conditional_renewal.sql",import.meta.url),"utf8"));
 sql.exec(readFileSync(new URL("../migrations/vault/0014_vehicle_identity.sql",import.meta.url),"utf8"));
 sql.exec("CREATE TABLE vault_chunks(document_id TEXT,chunk_text TEXT)");
 const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const issuer="https://renewals-test.example.com",audience="renewals-test",origin="https://example.com";
 const key={...publicKey.export({format:"jwk"}),kid:"renewals-test"};
 t.mock.method(globalThis,"fetch",async()=>Response.json({keys:[key]}));
 const encode=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const token=email=>{const s=encode({alg:"RS256",kid:key.kid})+"."+encode({iss:issuer,aud:[audience],email,exp:Math.floor(Date.now()/1000)+300});return s+"."+sign("RSA-SHA256",Buffer.from(s),privateKey).toString("base64url");};
 const env={VAULT_ACCESS_ISSUER:issuer,VAULT_ACCESS_AUDIENCE:audience,RENEWALS_ALLOWED_EMAILS:"a@example.com,b@example.com",VAULT_ALLOWED_EMAILS:"a@example.com",DB:{
 prepare(q){return {bind(...args){const s=sql.prepare(q);return {first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>({meta:s.run(...args)})};}};},
 async batch(stmts){sql.exec("BEGIN");try{const results=[];for(const s of stmts)results.push(await s.run());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}
 }};
 const call=(email,path="",method="GET",body,requestOrigin=origin)=>worker.fetch(new Request(origin+"/api/renewals"+path,{method,headers:{"Origin":requestOrigin,"Content-Type":"application/json",...(email?{"Cf-Access-Jwt-Assertion":token(email)}:{})},body:body===undefined?undefined:JSON.stringify(body)}),env);
 const a="a@example.com",b="b@example.com";
 const record={name:"Private A",renewal_date:"2027-01-31",recurrence_months:1,cancellation_deadline:"2027-01-15",cost_ore:10000};
 const create=async(email,body)=>{const r=await call(email,"","POST",body);assert.equal(r.status,201);return (await r.json()).id;};
 const aid=await create(a,record),bid=await create(b,{...record,name:"Private B"}),shared=await create(a,{...record,name:"Shared",visibility:"shared"});
 const list=async email=>{const r=await call(email);assert.equal(r.status,200);assert.match(r.headers.get("Cache-Control"),/no-store/);return (await r.json()).renewals;};
 assert.deepEqual((await list(a)).map(r=>r.id).sort(),[aid,shared].sort());
 assert.deepEqual((await list(b)).map(r=>r.id).sort(),[bid,shared].sort());
 assert.equal((await call(null)).status,403);
 assert.equal((await call("outsider@example.com")).status,403);
 assert.equal((await call(b,"/"+aid,"PUT",record)).status,404);
 assert.equal((await call(b,"/"+aid,"DELETE")).status,404);
 assert.equal((await call(b,"/"+shared,"PUT",record)).status,404);
 assert.equal((await call(b,"/"+aid+"/decision","POST",{action:"cancelled"})).status,404);
 assert.equal((await call(a,"/"+aid,"PUT",record,"https://other.example.com")).status,403);
 const doc="12345678-1234-1234-1234-123456789abc";
 sql.prepare("INSERT INTO vault_documents VALUES (?,?,?)").run(doc,"Policy","ready");
 const link="/"+aid+"/documents", target=link+"/"+doc;
 assert.equal((await call(a,target,"PUT")).status,200);
 assert.equal((await call(a,target,"PUT")).status,200);
 assert.deepEqual((await (await call(a,link)).json()).documents,[{id:doc,title:"Policy"}]);
 assert.equal((await call(b,link)).status,403);
 assert.equal((await call(b,"/"+shared+"/documents")).status,403);
 assert.equal((await call(b,target,"DELETE")).status,403);
 assert.equal((await call(a,target,"DELETE",undefined,"https://other.example.com")).status,403);
 assert.equal((await call(a,"/"+bid+"/documents")).status,404);
 assert.equal((await call(a,target,"DELETE")).status,200);
 assert.deepEqual((await (await call(a,link)).json()).documents,[]);
 const linked=await create(a,{...record,document_id:doc});
 assert.equal((await (await call(a,"/"+linked+"/documents")).json()).documents.length,1);
 assert.equal((await call(b,"","POST",{...record,document_id:doc})).status,403);
 sql.prepare("DELETE FROM vault_documents WHERE id=?").run(doc);
 assert.deepEqual((await (await call(a,"/"+linked+"/documents")).json()).documents,[]);
 assert.ok((await list(a)).some(r=>r.id===linked));
 assert.equal((await call(a,"/"+aid,"PUT",{...record,auto_renew:null,renewal_conditional:1})).status,200);
 assert.equal((await list(a)).find(r=>r.id===aid).renewal_conditional,1);
 assert.equal((await list(a)).find(r=>r.id===aid).auto_renew,null);
 const old=(await list(a)).find(r=>r.id===aid);
 const decision=await call(a,"/"+aid+"/decision","POST",{action:"renewed",expected_updated_at:old.updated_at});
 assert.equal(decision.status,200);
 const next=(await list(a)).find(r=>r.id===aid);
 assert.equal(next.renewal_conditional,1);
 assert.equal(next.renewal_date,"2027-02-28");assert.equal(next.cancellation_deadline,null);
 const history=await (await call(a,"/"+aid+"/history")).json();
 assert.equal(history.history.length,1);assert.equal(history.history[0].previous_cost_ore,10000);
 assert.deepEqual((await (await call(b,"/"+aid+"/history")).json()).history,[]);
 assert.equal((await call(a,"/"+aid+"/decision","POST",{action:"cancelled",expected_updated_at:next.updated_at})).status,200);
 assert.equal((await list(a)).find(r=>r.id===aid).status,"cancelled");

 await t.test("vehicle identity survives edits and document updates preserve history",async()=>{
   function document(reg){
     const id=crypto.randomUUID();
     sql.prepare("INSERT INTO vault_documents VALUES (?,?,?)").run(id,"Vehicle","ready");
     sql.prepare("INSERT INTO vault_chunks VALUES (?,?)").run(id,"Registreringsnummer: "+reg);
     return id;
   }
   const first=document("abc123"),second=document("ABC123"),other=document("XYZ123");
   const body={...record,document_id:first,vehicle_kind:"inspection",vehicle_registration:"FAKE99",name:"Family car"};
   const id=await create(a,body);
   const get=async()=> (await list(a)).find(r=>r.id===id);
   assert.equal((await get()).vehicle_registration,"ABC123");
   assert.equal((await call(a,"/"+id,"PUT",{...record,name:"Renamed"})).status,200);
   const find=async(kind,document_id=second)=>(await (await call(a,"/vehicle-match","POST",{kind,document_id})).json()).matches;
   assert.deepEqual((await find("inspection")).map(r=>r.id),[id]);
   assert.equal((await call(a,"","POST",{...body,document_id:second,renewal_date:"2028-01-31"})).status,409);
   const tax=await create(a,{...body,vehicle_kind:"tax"});
   assert.deepEqual((await find("tax")).map(r=>r.id),[tax]);
   const update={...body,document_id:second,expected_updated_at:(await get()).updated_at,renewal_date:"2028-01-31",cost_ore:0};
   const put=data=>call(a,"/"+id,"PUT",data);
   assert.equal((await put({...update,document_id:other})).status,409);
   assert.equal((await put({...update,vehicle_kind:"tax"})).status,409);
   assert.equal((await put(update)).status,200);
   assert.equal((await put(update)).status,409);
   assert.equal((await get()).cost_ore,0);
   assert.equal((await (await call(a,"/"+id+"/documents")).json()).documents.length,2);
   const events=async email=>(await (await call(email,"/"+id+"/history")).json()).history;
   assert.deepEqual(await events(b),[]);
   assert.deepEqual((await events(a)).map(h=>[h.action,h.previous_renewal_date,h.previous_cost_ore]),[["document_update",record.renewal_date,10000]]);
   assert.equal((await call(a,"/"+id+"/decision","POST",{action:"completed",expected_updated_at:(await get()).updated_at})).status,200);
   assert.deepEqual((await events(a)).map(h=>h.action),["completed","document_update"]);
   const legacy=await create(a,{...record,category:"Vehicle",name:"Vehicle inspection \u2014 Old title"});
   await call(a,"/"+legacy+"/documents/"+other,"PUT");
   const revised=document("XYZ123");
   const [match]=await find("inspection",revised);
   assert.equal(match.id,legacy);
   assert.equal((await call(a,"/"+legacy,"PUT",{...update,document_id:revised,expected_updated_at:match.updated_at})).status,200);
   assert.equal((await find("inspection",other))[0].vehicle_registration,"XYZ123");
   const legacyLinks=await (await call(a,"/"+legacy+"/documents")).json();
   assert.deepEqual(legacyLinks.documents.map(d=>d.id).sort(),[other,revised].sort());
 });
 await t.test("two registrations with identical names cannot update each other's reminders",async()=>{
   const makeDoc=reg=>{
     const doc=crypto.randomUUID();
     sql.prepare("INSERT INTO vault_documents VALUES (?,?,?)").run(doc,"QA","ready");
     sql.prepare("INSERT INTO vault_chunks VALUES (?,?)").run(doc,"Registreringsnummer: "+reg);
     return doc;
   };
   for(const vehicle_kind of ["inspection","tax"]){
     const body={...record,name:"Same vehicle title",vehicle_kind};
     const first=await create(a,{...body,document_id:makeDoc("QXA71K")});
     const second=await create(a,{...body,document_id:makeDoc("QXB72K")});
     const get=async id=>(await list(a)).find(r=>r.id===id);
     const before=await get(second),document_id=makeDoc("QXA71K");
     const update={...body,document_id,vehicle_registration:"QXB72K",renewal_date:"2028-07-01",cost_ore:217400};
     const matches=await (await call(a,"/vehicle-match","POST",{kind:vehicle_kind,document_id})).json();
     assert.deepEqual(matches.matches.map(r=>r.id),[first]);
     assert.equal((await call(a,"/"+second,"PUT",{...update,expected_updated_at:before.updated_at})).status,409);
     assert.equal((await call(a,"/"+first,"PUT",{...update,expected_updated_at:(await get(first)).updated_at})).status,200);
     assert.deepEqual(await get(second),before);
     assert.equal((await (await call(a,"/"+second+"/documents")).json()).documents.length,1);
     assert.deepEqual((await (await call(a,"/"+second+"/history")).json()).history,[]);
   }
 });
 await t.test("legacy tax title matching and updates agree on case and retain prior history",async()=>{
   const id=await create(a,{...record,category:"Vehicle",name:"Vehicle Tax — qzx82k"});
   const get=async()=> (await list(a)).find(r=>r.id===id);
   assert.equal((await get()).vehicle_registration,null);
   assert.equal((await call(a,"/"+id+"/decision","POST",{action:"renewed",expected_updated_at:(await get()).updated_at})).status,200);
   const document_id=crypto.randomUUID();
   sql.prepare("INSERT INTO vault_documents VALUES (?,?,?)").run(document_id,"New notice","ready");
   sql.prepare("INSERT INTO vault_chunks VALUES (?,?)").run(document_id,"Registreringsnummer: QZX82K");
   const matches=async kind=>(await (await call(a,"/vehicle-match","POST",{document_id,kind})).json()).matches;
   assert.deepEqual(await matches("inspection"),[]);
   const [old]=await matches("tax");
   assert.equal(old.id,id);
   const body={...old,name:"Family car",category:"Other",document_id,vehicle_kind:"tax",expected_updated_at:old.updated_at,renewal_date:"2027-07-01",cost_ore:217400};
   assert.equal((await call(a,"","POST",body)).status,409);
   assert.equal((await call(a,"/"+id,"PUT",body)).status,200);
   assert.equal((await call(a,"","POST",body)).status,409);
   assert.deepEqual((await matches("tax")).map(r=>[r.id,r.vehicle_registration,r.vehicle_kind]),[[id,"QZX82K","tax"]]);
   const {history}=await (await call(a,"/"+id+"/history")).json();
   assert.deepEqual(history.map(h=>[h.action,h.previous_renewal_date,h.previous_cost_ore]),[
     ["document_update","2027-02-28",10000],["renewed","2027-01-31",10000]
   ]);
 });
 await t.test("fee migration preserves existing reminders, links and history",()=>{
   const snapshot=()=>["renewals","renewal_documents","renewal_history","renewal_document_updates"].map(table=>sql.prepare("SELECT * FROM "+table+" ORDER BY rowid").all());
   const before=snapshot();
   sql.exec(readFileSync(new URL("../migrations/vault/0016_vehicle_register_fee.sql",import.meta.url),"utf8"));
   assert.deepEqual(snapshot(),before);
   assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 });
 await t.test("annual register fee updates independently of inspection and cannot be duplicated",async()=>{
   function notice(fee){
     const doc=crypto.randomUUID();
     sql.prepare("INSERT INTO vault_documents VALUES (?,?,?)").run(doc,"Trailer","ready");
     sql.prepare("INSERT INTO vault_chunks VALUES (?,?)").run(doc,"Registreringsnummer\nABC12X\nFordonskattepliktigt Nej\nVägtrafikregisteravgift "+fee+" kr");
     return doc;
   }
   const body={name:"Trailer",category:"Vehicle",document_id:notice(74),renewal_date:"2027-06-01",vehicle_kind:"register_fee",cost_ore:7400,recurrence_months:12};
   const inspection=await create(a,{...body,vehicle_kind:"inspection",cost_ore:null,recurrence_months:null});
   const get=async id=>(await list(a)).find(r=>r.id===id);
   const before=await get(inspection);
   const fee=await create(a,body),old=await get(fee);
   assert.equal(old.vehicle_kind,"register_fee");
   assert.equal(old.recurrence_months,12);
   const revised={...body,document_id:notice(80),cost_ore:8000,expected_updated_at:old.updated_at};
   assert.equal((await call(a,"","POST",revised)).status,409);
   assert.equal((await call(a,"/"+fee,"PUT",revised)).status,200);
   assert.equal((await get(fee)).cost_ore,8000);
   assert.equal((await (await call(a,"/"+fee+"/history")).json()).history[0].previous_cost_ore,7400);
   assert.deepEqual(await get(inspection),before);
 });
});
