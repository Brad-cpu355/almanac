import test from "node:test";
import assert from "node:assert/strict";
import {buildRoundup,previewWeeklyRoundup,runWeeklyRoundup} from "../src/weekly-roundup.js";

test("production rejects preview and test send requests",async()=>{
  for(const method of ["GET","POST"]){
    const request=new Request("https://almanac.example/api/weekly-roundup",{method});
    assert.equal((await previewWeeklyRoundup(request,{})).status,404);
  }
});

test("roundup includes recurring events, overdue deadlines and Gmail counts",async()=>{
  const answers=[
    [{title:"Weekly practice",date:"2026-12-06",repeat:"weekly",skippedDates:["2026-12-13"]},
     {title:"Appointment <check-in>",date:"2026-12-14",time:"13:00"}],
    [{text:"Return form",due_date:"2026-12-12"}],
    [{name:"Insurance",due_date:"2026-12-19"}],
    [{count:2}],
    [{count:1}]
  ];
  const db={prepare(sql){
    const results=answers.shift();
    const statement={bind(...args){
      if(sql.includes("FROM renewals"))assert.deepEqual(args,["owner@example.com","2026-12-19"]);
      return statement;
    },all:async()=>({results})};
    return statement;
  }};
  const result=await buildRoundup(db,"owner@example.com",Date.parse("2026-12-13T17:00:00Z"),row=>row);
  assert.match(result.text,/Due or overdue\n2026-12-12 · Return form/);
  assert.match(result.text,/2026-12-19 · Insurance/);
  assert.match(result.text,/13:00 · Appointment/);
  assert.doesNotMatch(result.text,/Weekly practice/);
  assert.match(result.text,/School: 2 · Personal: 1/);
  assert.match(result.html,/<h2[^>]*>Due or overdue<\/h2>/);
  assert.match(result.html,/Appointment &lt;check-in&gt;/);
});

test("email stays disabled without sender configuration and ignores the other UTC slot",async()=>{
  const env={ROUNDUP_TO_EMAIL:"owner@example.com"};
  await runWeeklyRoundup(env,Date.parse("2026-12-13T17:00:00Z"));
  await runWeeklyRoundup({...env,ROUNDUP_FROM_EMAIL:"sender@example.com",RESEND_API_KEY:"test"},Date.parse("2026-12-13T16:00:00Z"));
});
