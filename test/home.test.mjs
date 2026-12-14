import {test} from "node:test";
import assert from "node:assert/strict";
import {summary} from "../public/home.js";
const today="2026-12-14";
const row={status:"review",renewal_date:"2027-01-12",reminder_days:7,cost_ore:7400};
test("Home totals the next thirty dates, including today, without counting cancelled or unknown costs",()=>{
 const data={renewals:[row,{...row,renewal_date:today,cost_ore:null},{...row,renewal_date:"2027-01-13"},{...row,status:"cancelled"},{...row,status:"completed"}]};
 const result=summary(data,today);
 assert.equal(result.total,7400);
 assert.equal(result.missing,1);
 assert.equal(result.upcoming.length,2);
 assert.equal(result.deadlines.length,1);
});
test("Home keeps cancellation reminders separate from spend and opens the right agreement",()=>{
 let selected;
 const data={openRenewal:id=>selected=id,renewals:[{...row,id:"a",renewal_date:"2027-03-01",cancellation_deadline:"2026-12-21"},row]};
 const result=summary(data,today);
 assert.equal(result.deadlines.length,1);
 result.deadlines[0].open();
 assert.equal(selected,"a");
 assert.equal(result.total,7400);
});
test("Home includes open school actions and only due or overdue open tasks",()=>{
 const data={tasks:[{text:"later",dueDate:"2026-12-15"},{text:"past",dueDate:"2026-12-10"},{done:true,dueDate:today},{text:"now",dueDate:today}],notices:[{status:"action",title:"school"},{status:"completed"}]};
 assert.deepEqual(summary(data,today).deadlines.map(d=>d.title),["past","now","school"]);
});
