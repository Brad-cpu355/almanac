import {test} from "node:test";
import assert from "node:assert/strict";
import {localResults,startSearch} from "../public/global-search.js";
import {searchTerms} from "../src/search.js";

const empty={lists:[],events:[],tasks:[],notices:[],personal:[],school:[],bills:[]};
test("local search finds checked and open items without exposing password-protected lists",()=>{
 const data={...empty,lists:[
   {name:"Dairy",items:[{label:"Mjölk",checked:true},{label:"Milk"}]},
   {name:"Private milk",locked:true,unlocked:true,items:[{label:"Milk"}]}
 ]};
 assert.equal(localResults("milk",data).length,1);
 assert.equal(localResults("mjölk dairy",data)[0].context,"Dairy · Checked");
 assert.equal(localResults("private",data).length,0);
});
test("local matches include events, open email suggestions, school notices, tasks and bills",()=>{
 const data={...empty,events:[{title:"Dentist",date:"2026-12-17",notes:"checkup"}],title:e=>e.title,eventLabel:e=>e.date,
 tasks:[{text:"Dentist booking"}],notices:[{title:"Dentist visit"}],personal:[{subject:"Dentist",status:"dismissed"}],
 school:[{subject:"Appointment",snippet:"Dentist",status:"pending"}],bills:[{title:"Dentist",context:"100 kr"}]};
 assert.deepEqual(localResults("dentist",data).map(r=>r.kind),["Events","School notices","Tasks","Emails to review","Bills"]);
 assert.equal(localResults("checkup 2026",data).length,1);
});
test("server search bounds and normalizes terms",async()=>{
 const parse=query=>searchTerms({json:async()=>({query})});
 assert.deepEqual(await parse("  ÅR  år ABC 123 "),["år","abc","123"]);
 for(const invalid of ["","a","a b c d e f g h i","z".repeat(161),null])assert.equal(await parse(invalid),null);
});
test("old responses cannot replace a newer search and clearing discards results",async t=>{
 class Element {
   children=[];textContent="";value="";
   addEventListener(name,fn){this[name]=fn;}
   append(...nodes){this.children.push(...nodes);}
   replaceChildren(...nodes){this.children=nodes;}
   contains(){return false;}
 }
 const nodes=new Map();
 const doc=new Element();
 doc.getElementById=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 doc.createElement=()=>new Element();doc.createDocumentFragment=()=>new Element();
 globalThis.document=doc;globalThis.window=new Element();
 t.after(()=>{delete globalThis.document;delete globalThis.window;});
 let send;
 t.mock.method(globalThis,"setTimeout",fn=>{send=fn;});
 const replies=[];
 t.mock.method(globalThis,"fetch",()=>new Promise(resolve=>replies.push(data=>resolve(Response.json(data)))));
 const search=startSearch(()=>empty,()=>{});
 const input=doc.getElementById("almanacSearch"),status=doc.getElementById("almanacSearchStatus");
 input.value="first";input.input();const old=send();
 input.value="second";input.input();const latest=send();
 replies[2]({rows:[{kind:"Renewals",title:"second"}]});replies[3]({documents:[]});
 await latest;assert.equal(status.textContent,"1 result");
 replies[0]({rows:[]});replies[1]({documents:[]});await old;
 assert.equal(status.textContent,"1 result");
 search.reset();assert.equal(input.value,"");assert.equal(status.textContent,"");
 assert.equal(doc.getElementById("almanacSearchList").children.length,0);
});
