import {taxNotes} from "./vehicle-tax.js";
import {active,due,daysUntilDue,needsAttention,nextRecurringDate,reminderDateLabel,vehicleReminderKind} from "./renewal-window.js";
(()=>{
const root=document.getElementById("view-renewals"), form=document.getElementById("renewEditor"), list=document.getElementById("renewList"), status=document.getElementById("renewStatus"), badge=document.getElementById("renewBadge");
let rows=[],editing=null,busy=false,sourceDoc=null,decisionDialog=null;
const node=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const vehicleKinds=["inspection","tax","register_fee"];
const kindLabel=kind=>kind==="register_fee"?"road traffic register fee":kind;
const displayDate=d=>new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(d+"T00:00:00Z"));
const money=n=>new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK"}).format(n/100);
async function api(path="",method="GET",body){const res=await fetch("/api/renewals"+path,{method,cache:"no-store",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});const data=await res.json();if(!res.ok)throw Error(data.error||"Request failed");return data;}
function button(label,fn){const b=node("button",label,"btn btn-ghost");b.type="button";b.onclick=fn;return b;}
let focusId=null,focusHistory=false;
window.focusRenewal=(id,history=false)=>{focusId=id;focusHistory=history;};
window.homeRenewals=()=>status.dataset.loaded==="yes"?rows.filter(active).map(({id,name,renewal_date,cancellation_deadline,reminder_days,status,cost_ore,category,vehicle_registration,vehicle_kind})=>({id,name,renewal_date,cancellation_deadline,reminder_days,status,cost_ore,category,vehicle_registration,vehicle_kind})):null;

function reminderActions(r) {
 const kind=vehicleReminderKind(r);
 const payment=kind==="tax"||kind==="register_fee";
 const cancel=[r.category==="Subscription"?"Cancel subscription":kind||r.category==="Passport"||r.category==="Warranty"?"Cancel reminder":"Cancel agreement","cancelled"];
 if(payment&&!r.recurrence_months)return [["Mark as paid","completed"],cancel];
 const advance=kind==="inspection"?"Record inspection":payment?"Mark as paid":
   r.category==="Insurance"?"Renew policy":r.category==="Passport"?"Record new passport":
   r.category==="Warranty"?"Extend warranty":"Renew";
 return [
   [advance,"renewed"],
   cancel,
   [r.category==="Warranty"?"Archive warranty":"Complete","completed"]
 ];
}
function render(){
 const date=today(),attention=r=>needsAttention(r,date);
 const count=rows.filter(attention).length;badge.hidden=!count;badge.textContent=count;
 list.replaceChildren();const filter=document.getElementById("renewFilter").value;
 const visible=rows.filter(r=>filter==="all"||(filter==="attention"?attention(r):active(r))).sort((a,b)=>Number(attention(b))-Number(attention(a))||due(a).localeCompare(due(b)));
 if(!visible.length)list.append(node("p","No reminders in this view.","hint"));
 for(const r of visible){
 const card=node("article","","renew-card"+(attention(r)?" attention":""));
 card.dataset.category=r.category||"Other";
 const category=node("span",card.dataset.category,"renew-category");
 const meta=[r.provider,r.vehicle_registration&&[r.vehicle_registration,kindLabel(r.vehicle_kind)].join(" "),r.visibility,r.status].filter(Boolean).join(" · ");
 card.append(node("h3",r.name),category,node("p",meta,"renew-meta"));
 card.append(node("p",reminderDateLabel(r)+" · "+displayDate(r.renewal_date)+(r.cost_ore==null?"":" · "+money(r.cost_ore))));
 if(r.cancellation_deadline)card.append(node("p","Cancel by: "+displayDate(r.cancellation_deadline),attention(r)?"renew-warning":""));
 if(attention(r)){const d=daysUntilDue(r,date);card.append(node("p",d<0?"Deadline passed "+(-d)+" days ago":d===0?"Decision due today":"Decision due in "+d+" days","renew-warning"));}
 if(r.notes)card.append(node("p",r.notes,"renew-meta"));
 if(focusId===r.id){
   card.tabIndex=-1;
   const expand=focusHistory;
   requestAnimationFrame(()=>{if(card.isConnected){card.focus();card.scrollIntoView({block:"center"});if(expand)actions.lastElementChild.click();}});
 }
 const actions=node("div","","renew-actions");
 if(r.is_owner){
   actions.append(button("Edit",()=>edit(r)));
   if(active(r))for(const [label,action] of reminderActions(r))actions.append(button(label,()=>reviewDecision(r,action,label)));
 }
 actions.append(button("Documents",()=>documents(r)));
 const panel=node("div","","renew-meta");panel.hidden=true;
 const selectedChange=focusId===r.id&&focusHistory;
 actions.append(button("History",async()=>{
   if(!panel.hidden){panel.hidden=true;return;}
   try{
     const data=await api("/"+r.id+"/history");
     panel.replaceChildren();panel.hidden=false;
     for(const h of data.history){
       const entry=node("p",[
         h.action==="document_update"?"Updated from document":h.action,
         new Date(h.recorded_at).toLocaleString(),"Previous date: "+displayDate(h.previous_renewal_date),
         h.previous_cost_ore==null?"":money(h.previous_cost_ore),h.notes
       ].filter(Boolean).join(" · "));
       panel.append(entry);
       if(h.id===selectedChange&&root.classList.contains("active")){
         entry.className="search-target";entry.tabIndex=-1;entry.focus();entry.scrollIntoView({block:"center"});
       }
     }
     if(!data.history.length)panel.textContent="No history yet.";
   }catch(e){status.textContent=e.message;}
 }));
 card.append(actions,panel);list.append(card);
 }
}
let generation=0;
window.renewalCalendarItems=()=>rows.filter(active).flatMap(r=>[
 {date:r.renewal_date,title:reminderDateLabel(r)+": "+r.name,kind:"Renewal",id:r.id},
 ...(r.cancellation_deadline?[{date:r.cancellation_deadline,title:"Cancel by: "+r.name,kind:"Cancellation deadline",id:r.id}]:[]),
 ...(r.reminder_days>0?[{date:new Date(Date.parse(due(r))-r.reminder_days*86400000).toISOString().slice(0,10),title:"Reminder: "+r.name,kind:"Reminder",id:r.id}]:[])
]);
async function refresh(){const token=++generation;try{const data=await api();if(token!==generation)return;rows=data.renewals;status.dataset.loaded="yes";status.textContent="";render();}catch(e){if(token!==generation)return;rows=[];status.dataset.loaded="no";render();status.textContent=e.message;}focusId=null;window.refreshRenewalCalendar?.();}
window.addEventListener("pagehide",()=>{generation++;rows=[];decisionDialog?.close();sourceDoc=null;form.querySelectorAll('[data-renew-source]').forEach(n=>n.remove());form.reset();form.hidden=true;editing=null;render();window.refreshRenewalCalendar?.();});
window.addEventListener("pageshow",e=>{if(e.persisted)refresh();});
function edit(r){status.textContent="";editing=r;sourceDoc=null;form.querySelectorAll('[data-renew-source]').forEach(n=>n.remove());form.reset();for(const el of form.elements){if(!el.name)continue;if(r&&Object.hasOwn(r,el.name))el.value=r[el.name]??"";}if(r?.renewal_conditional===1)form.elements.auto_renew.value="2";if(r)form.elements.cost.value=r.cost_ore==null?"":r.cost_ore/100;form.hidden=false;form.elements.name.focus();}
function documentLink(d){
 const link=node("a",d.title);
 link.href="/api/vault/files/"+encodeURIComponent(d.id);
 link.target="_blank";
 link.rel="noopener noreferrer";
 return link;
}

function reviewDecision(r,action,label){
 if(busy||decisionDialog?.open)return;
 const dialog=node("dialog","","renew-decision");
 decisionDialog=dialog;
 dialog.setAttribute("aria-labelledby","renewDecisionTitle");
 const heading=node("h3",label);
 heading.id="renewDecisionTitle";
 const review=node("form","");
 const advancing=action==="renewed";
 const kind=vehicleReminderKind(r);
 const inspection=kind==="inspection";
 const payment=kind==="tax"||kind==="register_fee";
 const dateLabel=reminderDateLabel(r);
 review.append(heading,node("p",r.name,"renew-decision-name"),
   node("p","Current "+dateLabel.toLowerCase()+" · "+displayDate(r.renewal_date)),
   node("p","Current amount · "+(r.cost_ore==null?"Unspecified":money(r.cost_ore))));
 if(action==="cancelled")review.append(node("p","Record the cancellation and close this reminder.","hint"));
 if(label==="Mark as paid")review.append(node("p",advancing?"Record this payment and schedule the next reminder.":"Record this payment and close the reminder.","hint"));
 if(r.cancellation_deadline)review.append(node("p","Current cancellation deadline · "+displayDate(r.cancellation_deadline)));
 function field(name,label,type,value=""){
   const wrapper=node("label",label);
   const input=node("input","");
   input.name=name;
   input.type=type;
   input.value=value;
   wrapper.append(input);
   review.append(wrapper);
   return input;
 }
 if(advancing){
   const nextLabel=inspection?"Next official inspection deadline":payment?"Next payment reminder":
     r.category==="Passport"?"New passport expiry date":r.category==="Warranty"?"New warranty expiry date":"Next renewal date";
   const proposed=inspection||!r.recurrence_months?"":nextRecurringDate(r.renewal_date,r.recurrence_months);
   const next=field("renewal_date",nextLabel,"date",proposed);
   next.required=true;
   if(inspection)review.append(node("p","Enter the deadline shown on the latest inspection record.","hint"));
   if(!(inspection||payment||r.category==="Passport")||r.cancellation_deadline){
     field("cancellation_deadline","New cancellation deadline (optional)","date");
   }
   const amount=field("cost","Next amount (SEK, optional)","number",r.cost_ore==null?"":r.cost_ore/100);
   amount.min=0;
   amount.max=1000000000;
   amount.step="0.01";
 }
 const sources=node("ul","");
 const documentsStatus=node("p","Loading supporting documents…","hint");
 documentsStatus.setAttribute("role","status");
 review.append(node("h4","Supporting documents"),documentsStatus,sources);
 const message=node("p","","renew-warning");
 message.setAttribute("role","alert");
 const actions=node("div","","renew-actions");
 const close=button("Close",()=>dialog.close());
 const save=node("button",label,"btn btn-primary");
 save.type="submit";
 actions.append(save,close);
 review.append(message,actions);
 dialog.append(review);
 dialog.addEventListener("close",()=>{dialog.remove();if(decisionDialog===dialog)decisionDialog=null;});
 dialog.addEventListener("cancel",e=>{if(save.disabled)e.preventDefault();});
 review.onsubmit=async e=>{
   e.preventDefault();
   if(busy)return;
   const fields=new FormData(review);
   const body={action,expected_updated_at:r.updated_at};
   if(advancing){
     body.renewal_date=fields.get("renewal_date");
     body.cancellation_deadline=fields.get("cancellation_deadline")||null;
     const amount=fields.get("cost");
     body.cost_ore=amount===""?null:Math.round(Number(amount)*100);
   }
   busy=true;
   save.disabled=close.disabled=true;
   message.textContent="";
   try{
     await api("/"+r.id+"/decision","POST",body);
     if(dialog.open){
       dialog.close();
       focusId=r.id;
       focusHistory=false;
       await refresh();
       if(!list.querySelector('[tabindex="-1"]'))document.getElementById("renewFilter").focus();
     }
   }catch(error){message.textContent=error.message;}
   finally{busy=false;save.disabled=close.disabled=false;}
 };
 document.body.append(dialog);
 dialog.showModal();
 close.focus();
 api("/"+r.id+"/documents").then(({documents})=>{
   documentsStatus.textContent=documents.length?"":"No linked documents.";
   for(const d of documents){
     const item=node("li","");
     item.append(documentLink(d));
     sources.append(item);
   }
 }).catch(()=>{documentsStatus.textContent="Supporting documents unavailable.";});
}
form.onsubmit=async e=>{e.preventDefault();if(busy)return;const b=Object.fromEntries(new FormData(form));for(const k of ["recurrence_months","auto_renew","reminder_days"])b[k]=b[k]===""?null:Number(b[k]);b.renewal_conditional=b.auto_renew===2?1:0;if(b.auto_renew===2)b.auto_renew=null;b.cost_ore=b.cost===""?null:Math.round(Number(b.cost)*100);delete b.cost;if(sourceDoc){b.document_id=sourceDoc.id;if(vehicleKinds.includes(sourceDoc.kind))b.vehicle_kind=sourceDoc.kind;if(editing)b.expected_updated_at=editing.updated_at;}b.cancellation_deadline=b.cancellation_deadline||null;busy=true;try{await api(editing?"/"+editing.id:"",editing?"PUT":"POST",b);form.hidden=true;await refresh();}catch(e){status.textContent=e.message;}finally{busy=false;}};
document.getElementById("renewAdd").onclick=()=>edit(null);
document.getElementById("renewClose").onclick=()=>{form.hidden=true;};
document.getElementById("renewFilter").onchange=render;
async function documents(r){
 const dialog=node("dialog","");dialog.style.cssText="width:min(560px,90vw);max-height:85vh;overflow:auto;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:20px;box-sizing:border-box";
 const content=node("div",""),message=node("p","","hint");
 dialog.append(node("h3","Supporting documents"),content,message,button("Close",()=>dialog.close()));
 dialog.addEventListener("close",()=>dialog.remove());document.body.append(dialog);dialog.showModal();
 async function load(){
 content.replaceChildren();message.textContent="";
 try{
 const data=await api("/"+r.id+"/documents");
 for(const d of data.documents){
 const line=node("div","","renew-actions"),a=documentLink(d);a.textContent="Open document: "+d.title;a.className="btn btn-ghost";line.append(a);
 if(r.is_owner)line.append(button("Unlink",async()=>{try{await api("/"+r.id+"/documents/"+d.id,"DELETE");await load();}catch(e){message.textContent=e.message;}}));content.append(line);
 }
 if(!data.documents.length)content.append(node("p","No linked documents."));
 if(r.is_owner){
 const response=await fetch("/api/vault/documents",{cache:"no-store"});if(!response.ok)throw Error("Vault unavailable");
 const available=(await response.json()).documents.filter(d=>!data.documents.some(x=>x.id===d.id));
 const select=node("select","");select.setAttribute("aria-label","Choose Vault document");select.append(new Option("Choose a document",""),...available.map(d=>new Option(d.title,d.id)));select.style.maxWidth="100%";
 const add=button("Link document",async()=>{if(!select.value)return;add.disabled=true;try{await api("/"+r.id+"/documents/"+select.value,"PUT");await load();}catch(e){message.textContent=e.message;add.disabled=false;}});content.append(select,add);
 }
 }catch(e){message.textContent=e.message;}
 }
 await load();
}
window.createRenewalFromVault=(d,extraction=null)=>{
 document.querySelector('[data-view="renewals"]').click();edit(null);sourceDoc={id:d.id,title:d.title,kind:extraction?.kind};form.elements.name.value=d.title.slice(0,160);form.elements.visibility.value="private";
 const hint=node("p","Supporting document: "+d.title,"hint");hint.dataset.renewSource="true";form.prepend(hint);
 if(!extraction?.registerFee&&extraction?.vehicle?.registration && extraction.vehicle.month && extraction.vehicle.tax>0 && extraction.vehicle.fee!==null && extraction.kind!=="tax"){
 const v=extraction.vehicle;
 const choice=node("div","","renew-actions");choice.dataset.renewSource="true";
 choice.append(button("Review vehicle tax",()=>window.createRenewalFromVault(d,{...extraction,kind:"tax",suggestions:{}})));form.prepend(choice);
 }
 if(extraction){
 const panel=node("section","","renew-card");panel.dataset.renewSource="true";
 panel.append(node("h3",extraction.kind==="inspection"?"Review inspection deadline":"Review AI suggestions"),node("p",extraction.kind==="inspection"?"Check the official deadline against the quotation, apply it and save. No automatic recurrence.":"Check each original quotation before applying. Missing terms are not inferred. Estimated extraction cost: $"+Number(extraction.estimatedCost).toFixed(4),"hint"));
 if(extraction.kind==="tax"){
 const v=extraction.vehicle;
 const months=["JANUARI","FEBRUARI","MARS","APRIL","MAJ","JUNI","JULI","AUGUSTI","SEPTEMBER","OKTOBER","NOVEMBER","DECEMBER"];
 const m=months.indexOf(v.month.toUpperCase()),now=today(),y=Number(now.slice(0,4));
 let date=new Date(Date.UTC(y,m-1,1)).toISOString().slice(0,10);
 if(date<now)date=new Date(Date.UTC(y+1,m-1,1)).toISOString().slice(0,10);
 panel.replaceChildren(node("h3","Review vehicle tax"),node("p","Registration: "+v.registration+" · Annual tax: "+v.tax+" SEK · Register fee: "+v.fee+" SEK · Payment month: "+v.month),node("p","Planning reminder only; official payment deadline unknown.","hint"));
 form.elements.name.value="Vehicle tax — "+v.registration;
 form.elements.category.value="Vehicle";form.elements.renewal_date.value=date;
 form.elements.cost.value=v.tax+v.fee;form.elements.recurrence_months.value="12";form.elements.reminder_days.value="0";
 form.elements.notes.value=taxNotes(v);
 }
 if(extraction.kind==="register_fee"){
 const fee=extraction.registerFee,reg=extraction.vehicle.registration;
 panel.replaceChildren(node("h3","Review annual road traffic register fee"),
  node("p",reg+" · "+money(fee.value*100)+" every 12 months"),
  node("p",(fee.page?"Page "+fee.page:"Section "+fee.section)+": "+fee.quote,"renew-meta"),
  node("p","Enter the next fee date under “Renewal or expiry date” before saving. The document gives no payment deadline.","hint"));
 if(extraction.suggestions.renewal_date)panel.append(button("Review inspection instead",()=>window.createRenewalFromVault(d,{...extraction,kind:"inspection"})));
 form.elements.name.value="Road traffic register fee — "+reg;
 form.elements.category.value="Vehicle";
 form.elements.renewal_date.value="";
 form.elements.cost.value=fee.value;
 form.elements.recurrence_months.value="12";
 form.elements.auto_renew.value="";
 form.elements.notes.value="Vägtrafikregisteravgift · Annual road traffic register fee";
 }
 if(extraction.kind==="inspection"){
 if(extraction.registerFee)panel.append(
  node("p","The annual register fee is separate from the inspection.","hint"),
  button("Review annual register fee · "+money(extraction.registerFee.value*100),()=>window.createRenewalFromVault(d,{...extraction,kind:"register_fee"}))
 );
 form.elements.name.value="Vehicle inspection — "+(extraction.vehicle?.registration||d.title.slice(0,130));
 form.elements.renewal_date.value=extraction.suggestions.renewal_date.value;
 form.elements.category.value="Vehicle";
 form.elements.recurrence_months.value="";
 form.elements.auto_renew.value="0";
 form.elements.reminder_days.value="60";
 form.elements.notes.value="Official inspection deadline. Confirm the new deadline after inspection.";
 }
 form.elements.status.value="review";
 if(extraction.kind!=="register_fee")for(const [key,item] of Object.entries(extraction.suggestions)){
 const field=form.elements.namedItem(key);if(!field)continue;
 const value=key==="auto_renew"?String(Number(item.value)):String(item.value);
 if(field.tagName==="SELECT"&&![...field.options].some(o=>o.value===value))continue;
 const line=node("div","","renew-meta");line.append(node("strong",({name:"Agreement name",provider:"Provider",category:"Category",renewal_date:"Renewal or expiry date",cancellation_deadline:"Cancellation deadline",cost:"Cost (SEK)",recurrence_months:"Repeat every (months)",auto_renew:"Automatic renewal"})[key]||key),node("p",key==="auto_renew"?({"0":"No","1":"Yes","2":"Conditional"}[value]||value):value),node("p",(item.page?"Page "+item.page:"Section "+item.section)+": "+item.quote));
 line.append(button("Apply suggestion",()=>{field.value=value;}));panel.append(line);
 }
 if(!extraction.kind&&!Object.keys(extraction.suggestions).length)panel.append(node("p","No supported terms found. Enter details manually."));
 form.prepend(panel);
 if(extraction.registerFee)panel.scrollIntoView({block:"start"});
 if(vehicleKinds.includes(extraction.kind)){
 api("/vehicle-match","POST",{document_id:d.id,kind:extraction.kind}).then(({matches})=>{
 if(!panel.isConnected||sourceDoc?.id!==d.id)return;
 for(const r of matches){
 const nextDate=extraction.kind==="inspection"?extraction.suggestions.renewal_date?.value:null;
 const nextCost=extraction.kind==="register_fee"?extraction.registerFee.value:extraction.kind==="tax"?extraction.vehicle.tax+extraction.vehicle.fee:null;
 const comparison=node("section","","renew-card");
 const vehicle=(r.vehicle_registration||extraction.vehicle.registration)+" · "+kindLabel(extraction.kind);
 comparison.append(node("h3","Existing obligation: "+r.name),node("p",vehicle),node("p","Current date: "+r.renewal_date+" → Proposed: "+(nextDate||"Unknown")));
 if(nextCost!==null)comparison.append(node("p","Current cost: "+(r.cost_ore==null?"Unknown":money(r.cost_ore))+" → Proposed: "+money(nextCost*100)));
 comparison.append(button("Update existing reminder",()=>{
 if(!confirm("Review and update "+vehicle+"? Previous supporting documents will be retained."))return;
 edit(r);sourceDoc={id:d.id,title:d.title,kind:extraction?.kind};
 if(nextDate)form.elements.renewal_date.value=nextDate;
 if(nextCost!==null){
   form.elements.cost.value=nextCost;
   if(extraction.kind==="tax")form.elements.notes.value=taxNotes(extraction.vehicle,r.notes);
 }
 const notice=node("p","Updating "+vehicle+". Review the fields and Save to confirm.","hint");notice.dataset.renewSource="true";form.prepend(notice);
 }));panel.prepend(comparison);
 }
 }).catch(e=>{if(panel.isConnected)panel.append(node("p",e.message,"renew-warning"));});
 // A single vehicle notice can support both tax and inspection. The match
 // above already checks the registration and the selected obligation.
 if(extraction.vehicle?.registration)return;
 }
 }
 api("/vault-links").then(data=>{
 const matches=data.links.filter(l=>l.document_id===d.id).map(l=>l.name);
 if(sourceDoc?.id===d.id&&hint.isConnected&&matches.length)hint.append(node("p","Possible duplicate — document already linked to: "+matches.join(", "),"renew-warning"));
 }).catch(()=>{});
};
window.refreshRenewals=refresh;
refresh();
})();
