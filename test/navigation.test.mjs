import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
const part=(first,last)=>{
 const start=html.indexOf(first),end=html.indexOf(last,start);
 assert.ok(start>=0&&end>start);
 return html.slice(start,end);
};
function setup(){
 const nodes=new Map();
 function element(id){
   if(!nodes.has(id))nodes.set(id,{
     dataset:{},classList:{toggle(){}},hidden:false,
     append(child){child.parentElement=this;},prepend(child){child.parentElement=this;},
     setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
     addEventListener(type,fn){this[type]=fn;},close(){this.open=false;},showModal(){this.open=true;}
   });
   return nodes.get(id);
 }
 const buttons=Array.from(html.matchAll(/<button type="button" data-(view|section)="(\w+)"/g),([,type,key],i)=>{
   const b=element("button"+i);b.dataset[type]=key;return b;
 });
 const view=k=>buttons.find(b=>b.dataset.view===k);
 const section=k=>buttons.find(b=>b.dataset.section===k);
 const groups=["calendar","family","finances"].map(group=>({dataset:{group}}));
 const UI={view:"home"};
 const context={
   UI,el:{segButtons:buttons},document:{
     getElementById:element,createElement:()=>element("message"),
     querySelector:s=>view(s.split('"')[1]),querySelectorAll:()=>groups
   },
   MutationObserver:class{observe(){}},matchMedia:()=>({addEventListener(){}}),
   window:{scrollTo(){}},setView:v=>{UI.view=v;context.updateNavigation(v);}
 };
 runInNewContext(part("  const navGroups=","  function setView(v,target)")+
   part("  el.segButtons.forEach(b=>b.addEventListener","  /* ---------------- Lists"),context);
 return {context,element,view,section,groups,UI};
}
test("every existing shortcut keeps a unique route and sections remember the current view",()=>{
 const {view,section,groups,UI}=setup();
 for(const key of ["home","agenda","year","month","week","school","personal","household","lists","renewals","vault","allowance","bills"]){
   assert.equal(html.split('data-view="'+key+'"').length,2,key);
 }
 section("calendar").click();assert.equal(UI.view,"agenda");
 view("month").click();view("home").click();section("calendar").click();
 assert.equal(UI.view,"month");
 assert.deepEqual(groups.map(g=>g.hidden),[false,true,true]);
 section("family").click();assert.equal(UI.view,"school");
 view("personal").click();view("home").click();section("family").click();
 assert.equal(UI.view,"personal");
 assert.equal(section("family")["aria-current"],"page");
});
test("More closes on selection and combines family and finance badges",()=>{
 const {context,element,section,UI}=setup();
 element("openMore").onclick();assert.equal(element("moreNav").open,true);
 section("household").click();assert.equal(UI.view,"household");
 assert.equal(element("moreNav").open,false);
 element("schoolTabBadge").textContent="4";element("personalTabBadge").textContent="2";
 element("renewBadge").textContent="1";context.updateNavigationBadges();
 assert.equal(element("moreCount").textContent,"7");
 element("schoolTabBadge").hidden=true;context.updateNavigationBadges();
 assert.equal(element("moreCount").textContent,"3");
});
test("Finances respects access and keeps the original panels on Home when leaving Finances",()=>{
 const {context,element,view,section,UI}=setup();
 const bills=element("budgetBills");bills.hidden=true;context.syncFinanceAccess();
 assert.equal(view("bills").hidden,true);
 bills.hidden=false;context.syncFinanceAccess();view("bills").click();
 assert.equal(bills.parentElement,element("view-finance-details"));assert.equal(bills.open,true);
 view("home").click();assert.equal(bills.parentElement,element("home-finance"));assert.equal(bills.open,false);
 bills.open=true;
 view("agenda").click();assert.equal(bills.parentElement,element("home-finance"));assert.equal(bills.open,true);
 assert.doesNotMatch(html,/id="agenda-finance"/);
 view("bills").click();view("home").click();
 assert.equal(bills.parentElement,element("home-finance"));assert.equal(bills.open,true);
 bills.hidden=true;section("finances").click();assert.equal(UI.view,"renewals");
});
test("Month rolls across December and January while Year jumps whole years",()=>{
 const UI={year:2026,month:11,view:"month"};
 const scope={UI,renderYear(){}};
 runInNewContext(part("  function moveCalendar(step)","  el.yearPrev.addEventListener"),scope);
 scope.moveCalendar(1);assert.deepEqual([UI.year,UI.month],[2027,0]);
 scope.moveCalendar(-1);assert.deepEqual([UI.year,UI.month],[2026,11]);
 UI.view="year";scope.moveCalendar(1);assert.deepEqual([UI.year,UI.month],[2027,11]);
});
