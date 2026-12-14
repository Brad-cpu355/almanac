const words=s=>s.normalize("NFC").toLowerCase().trim().split(/\s+/).filter(Boolean);
export function localResults(query,data){
 const terms=words(query), rows=[];
 function add(kind,title,context,other,open){
   const text=[title,context,other].join(" ").normalize("NFC").toLowerCase();
   if(terms.every(t=>text.includes(t)))rows.push({kind,title,context,open});
 }
 for(const list of data.lists){
   if(list.locked)continue;
   add("Lists",list.name,"Open list","",()=>data.openList(list));
   for(const item of list.items||[]){
     add("Lists",item.label,list.name+" · "+(item.checked?"Checked":"Open"),"",()=>data.openList(list,item));
   }
 }
 for(const event of [...data.events].sort((a,b)=>b.date.localeCompare(a.date))){
   add("Events",data.title(event),data.eventLabel(event),[event.title,event.notes,event.date,event.endDate].join(" "),()=>data.openEvent(event));
 }
 for(const n of data.notices){
   const child=n.child==="walter"?"Walter":"Ingalill";
   add("School notices",n.title,child+(n.dueDate?" · Due "+n.dueDate:""),n.details,()=>data.openNotice(n));
 }
 for(const task of data.tasks){
   add("Tasks",task.text,(task.done?"Completed":"Open")+(task.dueDate?" · Due "+task.dueDate:""),"",()=>data.openTask(task));
 }
 for(const [type,items] of [["School",data.school],["Personal",data.personal]]){
   for(const item of items.filter(i=>i.status==="pending")){
     add("Emails to review",item.subject||"(No subject)",[type,item.sender,item.proposed?.date].filter(Boolean).join(" · "),item.snippet,()=>data.openEmail(type,item));
   }
 }
 for(const bill of data.bills)add("Bills",bill.title,bill.context,"",bill.open);
 return rows;
}

async function remote(source,query,signal){
 const res=await fetch("/api/"+source+"/search",{method:"POST",cache:"no-store",redirect:"error",signal,
   headers:{"Content-Type":"application/json"},body:JSON.stringify({query})});
 if(res.status===403)return {rows:[]};
 if(!res.ok)throw Error(source);
 const data=await res.json();
 if(source==="renewals")return data;
 return {more:data.more,rows:data.documents.map(d=>({kind:"Vault",id:d.id,title:d.title,
   context:[d.category,d.status==="ready"?"":d.status,d.excerpt].filter(Boolean).join(" · ")}))};
}

export function startSearch(getData,openRecord){
 const byId=id=>document.getElementById(id);
 const input=byId("almanacSearch"),clear=byId("clearAlmanacSearch"),panel=byId("almanacSearchResults");
 const status=byId("almanacSearchStatus"),list=byId("almanacSearchList");
 const make=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
 let timer,controller,query="",local=[],external=[],pending=false,warning="",more=false;
 function reset(){
   clearTimeout(timer);controller?.abort();
   query=input.value=warning="";panel.hidden=clear.hidden=true;
   local=[];external=[];pending=more=false;list.replaceChildren();status.textContent="";
 }
 function draw(){
   const groups=new Map();
   for(const row of [...external,...local]){
     if(!groups.has(row.kind))groups.set(row.kind,[]);
     groups.get(row.kind).push(row);
   }
   const count=local.length+external.length;
   status.textContent=[count?count+(more?"+":"")+(count===1?" result":" results"):pending?"":"No matches.",
     pending?"Searching…":"",warning,more?"Showing the first 50 Vault matches. Refine your search.":""].filter(Boolean).join(" · ");
   const fragment=document.createDocumentFragment();
   for(const [name,items] of groups){
     const section=make("section",""),heading=make("h3",name+" ("+items.length+")");
     section.append(heading);
     function append(row){
       const b=make("button","");b.type="button";b.className="search-hit";
       b.append(make("strong",row.title),make("small",row.context));
       b.onclick=()=>{reset();if(row.open)row.open();else openRecord(row);};
       section.append(b);
     }
     items.slice(0,5).forEach(append);
     if(items.length>5){
       const all=make("button","Show all "+items.length);all.type="button";all.className="btn btn-ghost";
       all.onclick=()=>{all.remove();items.slice(5).forEach(append);section.querySelectorAll(".search-hit")[5].focus();};
       section.append(all);
     }
     fragment.append(section);
   }
   list.replaceChildren(fragment);
 }
 function refresh(){
   if(!query||panel.hidden||list.contains(document.activeElement))return;
   local=localResults(query,getData());draw();
 }
 function search(){
   const text=input.value.trim();
   if(!text){reset();return;}
   clearTimeout(timer);controller?.abort();clear.hidden=false;panel.hidden=false;
   query=warning="";external=[];local=[];more=false;list.replaceChildren();list.scrollTop=0;
   if(text.length<2||new Set(words(text)).size>8){
     status.textContent="Use at least two characters and up to eight words.";return;
   }
   query=text;pending=true;
   const {signal}=controller=new AbortController();
   refresh();
   timer=setTimeout(async()=>{
     const results=await Promise.allSettled(["renewals","vault"].map(s=>remote(s,text,signal)));
     if(signal.aborted)return;
     pending=false;
     const failed=[];
     results.forEach((result,i)=>{
       if(result.status==="fulfilled"){external.push(...result.value.rows);more ||= result.value.more;}
       else failed.push(i?"Vault":"Household and renewals");
     });
     warning=failed.length?failed.join(", ")+" unavailable. Results may be incomplete.":"";
     draw();
   },300);
 }
 input.addEventListener("input",search);
 clear.onclick=()=>{reset();input.focus();};
 document.addEventListener("keydown",e=>{
   if(e.key==="Escape"&&!panel.hidden&&byId("globalSearch").contains(e.target)){
     e.preventDefault();reset();input.focus();
   }
   if(e.key==="/"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.closest("input,textarea,select,[contenteditable]")&&!document.querySelector("dialog[open],.overlay:not([hidden])")){
     e.preventDefault();input.focus();input.select();
   }
   if(e.key==="ArrowDown"&&e.target===input)list.querySelector("button")?.focus();
 });
 window.addEventListener("pagehide",reset);
 document.addEventListener("visibilitychange",()=>{if(document.hidden)reset();});
 return {reset,refresh};
}
