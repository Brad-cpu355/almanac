import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { advancedAnswer, vaultBudgetStatus, askVault } from "../src/vault-ai.js";
function fixture(){
 const db=new DatabaseSync(":memory:");
 const env={VAULT_DEVELOPMENT:"true",OPENAI_API_KEY:"test",AI_BUDGET:{prepare(sql){
  const stmt=db.prepare(sql);
  const wrap=args=>({run:async()=>({meta:{changes:Number(stmt.run(...args).changes)}}),first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)})});
  return {...wrap([]),bind:(...args)=>wrap(args)};
 }}};
 return {db,env};
}
const success=async()=>Response.json({status:"completed",usage:{input_tokens:100,output_tokens:50},output:[{type:"message",content:[{type:"output_text",text:"answer"}]}]});
test("actual usage reconciles and spending indicator reports SEK",async()=>{
 const {env}=fixture();
 assert.equal((await vaultBudgetStatus(env)).estimatedSpend,0);
 assert.equal(await advancedAnswer(env,"system","question",success),"answer");
 assert.equal((await vaultBudgetStatus(env)).estimatedSpend,0.0113);
});
test("concurrent reservations cannot exceed monthly limit",async()=>{
 const {env,db}=fixture();await vaultBudgetStatus(env);
 const month=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit"}).format(new Date()).slice(0,7);
 db.prepare("INSERT INTO vault_ai_budget VALUES (?,?)").run(month,99500000);
 let calls=0;
 const provider=async()=>{calls++;return new Response("",{status:503});};
 await Promise.all(Array.from({length:10},()=>advancedAnswer(env,"system","question",provider)));
 assert.equal(calls,1);
 assert.ok((await vaultBudgetStatus(env)).estimatedSpend<=100);
});
test("failed requests retain reservation and production cannot call provider",async()=>{
 const {env}=fixture();
 assert.equal(await advancedAnswer(env,"s","q",async()=>new Response("",{status:503})),null);
 assert.ok((await vaultBudgetStatus(env)).estimatedSpend>0);
 env.VAULT_DEVELOPMENT="false";
 assert.equal(await advancedAnswer(env,"s","q",async()=>{throw Error("must not call");}),null);
 assert.equal((await vaultBudgetStatus(env)).available,false);
});
test("two environments share a single spending ledger",async()=>{
 const {env}=fixture();
 const other={...env,VAULT_DEVELOPMENT:"false",VAULT_ADVANCED_AI:"true",DB:{prepare(){throw Error("document database must not be used for budget");}}};
 await vaultBudgetStatus(env);
 await advancedAnswer(env,"s","q",success);
 await advancedAnswer(other,"s","q",success);
 assert.equal((await vaultBudgetStatus(env)).estimatedSpend,0.0226);
 assert.equal((await vaultBudgetStatus(other)).estimatedSpend,0.0226);
});
test("Stockholm month boundary excludes previous month spending",async()=>{
 const {env,db}=fixture();await vaultBudgetStatus(env);
 const original=globalThis.Date;
 globalThis.Date=class extends original{constructor(...args){super(...(args.length?args:["2026-12-31T23:30:00Z"]));}};
 try{
  db.prepare("INSERT INTO vault_ai_budget VALUES (?,?)").run("2026-12",99999999);
  assert.equal((await vaultBudgetStatus(env)).estimatedSpend,0);
  await advancedAnswer(env,"s","q",success);
  assert.equal(db.prepare("SELECT used FROM vault_ai_budget WHERE month=?").get("2027-01").used,11300);
 }finally{globalThis.Date=original;}
});
test("advanced unavailable falls back to standard answer",async()=>{
 const {env}=fixture();delete env.OPENAI_API_KEY;
 env.DB={prepare(){return {bind(){return {all:async()=>({results:[{id:"doc",title:"Test",chunk_text:"Evidence",chunk_index:0,page_number:1}]}),first:async()=>null};}};}};
 env.AI={run:async()=>({response:"standard answer [1]"})};
 const result=await askVault(env,"question","doc","advanced");
 assert.equal(result.answer,"standard answer [1]");
 assert.equal(result.engine,"standard");
});

test("routine and deep use separate prices and output limits on one ledger",async()=>{
 const {env}=fixture();
 const requests=[], costs=[];
 const provider=async(url,options)=>{requests.push(JSON.parse(options.body));return success();};
 await advancedAnswer(env,"s","q",provider,"advanced",cost=>costs.push(cost));
 await advancedAnswer(env,"s","q",provider,"deep",cost=>costs.push(cost));
 assert.equal(requests[0].model,"gpt-6-luna");
 assert.equal(requests[0].max_output_tokens,600);
 assert.equal(requests[1].model,"gpt-6.2-sol");
 assert.equal(requests[1].max_output_tokens,2000);
 assert.deepEqual(costs,[0.0006,0.0113]);
 assert.equal((await vaultBudgetStatus(env)).estimatedSpend,0.0119);
});
