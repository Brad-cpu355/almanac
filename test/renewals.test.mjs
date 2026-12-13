import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import worker from "../src/worker.js";
test("renewals enforce two-account privacy and owner-only mutations",async t=>{
 const sql=new DatabaseSync(":memory:");t.after(()=>sql.close());
 sql.exec(readFileSync(new URL("../migrations/vault/0011_financial_renewals.sql",import.meta.url),"utf8"));
 const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const issuer="https://renewals-test.example.com",audience="renewals-test",origin="https://example.com";
 const key={...publicKey.export({format:"jwk"}),kid:"renewals-test"};
 t.mock.method(globalThis,"fetch",async()=>Response.json({keys:[key]}));
 const encode=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const token=email=>{const s=encode({alg:"RS256",kid:key.kid})+"."+encode({iss:issuer,aud:[audience],email,exp:Math.floor(Date.now()/1000)+300});return s+"."+sign("RSA-SHA256",Buffer.from(s),privateKey).toString("base64url");};
 const env={VAULT_ACCESS_ISSUER:issuer,VAULT_ACCESS_AUDIENCE:audience,RENEWALS_ALLOWED_EMAILS:"a@example.com,b@example.com",DB:{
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
 const old=(await list(a)).find(r=>r.id===aid);
 const decision=await call(a,"/"+aid+"/decision","POST",{action:"renewed",expected_updated_at:old.updated_at});
 assert.equal(decision.status,200);
 const next=(await list(a)).find(r=>r.id===aid);
 assert.equal(next.renewal_date,"2027-02-28");assert.equal(next.cancellation_deadline,null);
 const history=await (await call(a,"/"+aid+"/history")).json();
 assert.equal(history.history.length,1);assert.equal(history.history[0].previous_cost_ore,10000);
 assert.deepEqual((await (await call(b,"/"+aid+"/history")).json()).history,[]);
 assert.equal((await call(a,"/"+aid+"/decision","POST",{action:"cancelled",expected_updated_at:next.updated_at})).status,200);
 assert.equal((await list(a)).find(r=>r.id===aid).status,"cancelled");
});
