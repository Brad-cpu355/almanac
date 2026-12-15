import {showRota} from "./household-rota.js";
import {active,due,needsAttention} from "./renewal-window.js";

const kinds=["Vehicle","Home","Pet","Appliance","Family member","Other"];
const money=ore=>new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK",minimumFractionDigits:0}).format(ore/100);
const date=d=>new Date(d+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Stockholm"});
function el(tag,text,cls){
 const n=document.createElement(tag);
 if(text!=null)n.textContent=text;
 if(cls)n.className=cls;
 return n;
}
function button(label,fn,primary=false){
 const b=el("button",label,"btn "+(primary?"btn-primary":"btn-ghost"));
 b.type="button";b.onclick=fn;return b;
}
function block(title){
 const card=el("section",null,"asset-card");
 card.append(el("h3",title));return card;
}
function row(title,subtitle,...actions){
 const box=el("div",null,"asset-row"),copy=el("div");
 copy.append(el("strong",title),el("p",subtitle,"hint"));
 box.append(copy,...actions);return box;
}
async function request(path="",method="GET",body){
 const res=await fetch("/api/renewals/assets"+path,{method,cache:"no-store",
  headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});
 const data=await res.json();
 if(!res.ok)throw Error(data.error||"Household unavailable");
 return data;
}
function field(form,name,title,type="text",value="",max=160){
 const label=el("label",title),input=el(type==="textarea"?"textarea":"input");
 if(type!=="textarea")input.type=type;
 input.name=name;input.value=value;input.maxLength=max;
 label.append(input);form.append(label);return input;
}
function editor(root,title,build,save){
 const dialog=el("dialog",null,"asset-editor"),form=el("form");
 form.append(el("h3",title));build(form);
 const error=el("p",null,"asset-error");error.setAttribute("role","alert");
 const submit=el("button","Save","btn btn-primary");
 form.append(error,submit,button("Cancel",()=>dialog.close()));
 form.onsubmit=async e=>{
   e.preventDefault();if(submit.disabled)return;
   submit.disabled=true;
   try{await save(Object.fromEntries(new FormData(form)));dialog.close();}
   catch(err){error.textContent=err.message;submit.disabled=false;}
 };
 dialog.append(form);root.append(dialog);
 dialog.onclose=()=>dialog.remove();dialog.showModal();
}
let selected=null, generation=0;
window.addEventListener("pagehide",()=>{
 generation++;selected=null;document.getElementById("view-household").replaceChildren();
});
window.addEventListener("pageshow",e=>{
 if(e.persisted&&document.getElementById("view-household").classList.contains("active"))
   document.querySelector('[data-view="household"]').click();
});

export function showHousehold(root,openRenewal,upload,initialId,expenseId){
 const shell=el("div"),status=el("p",null,"hint"),content=el("div");
 status.setAttribute("role","status");shell.append(status,content);root.replaceChildren(shell);showRota(root);
 async function load(id=null){
   const token=++generation;
   selected=id;status.textContent="Loading…";content.replaceChildren();
   try{
     const data=await request(id?"/"+id:"");
     if(!shell.isConnected||token!==generation)return;
     status.textContent="";
     if(id)profile(data);else overview(data.assets);
     root.scrollIntoView({block:"start"});
   }catch(err){
     if(token!==generation)return;
     status.textContent=err.message;
     content.append(button("Back to household",()=>load()));
   }
 }
 function edit(asset){
   editor(shell,asset?"Edit profile":"New asset",form=>{
     if(!asset){
       const label=el("label","Type"),kind=el("select");
       kind.name="kind";for(const k of kinds)kind.add(new Option(k,k));
       label.append(kind);form.append(label);
       const reg=field(form,"registration","Registration","text","",12);
       reg.placeholder="ABC123";
       kind.onchange=()=>{reg.required=kind.value==="Vehicle";reg.parentElement.hidden=!reg.required;};
       kind.onchange();
     }else form.append(el("p",[asset.kind,asset.registration].filter(Boolean).join(" · "),"hint"));
     field(form,"name","Name","text",asset?.name||"",120).required=true;
     field(form,"notes","Notes","textarea",asset?.notes||"",4000);
   },async body=>{
     const result=await request(asset?"/"+asset.id:"",asset?"PUT":"POST",body);
     await load(result.id);
   });
 }
 function overview(assets){
   const head=el("div",null,"asset-head");
   head.append(el("h2","Household"),button("+ Add asset",()=>edit(),true));
   content.append(head,el("p","Private profiles · Vehicles with a verified registration appear automatically.","hint"));
   if(!assets.length)content.append(el("p","Add a vehicle, home, pet, appliance or family member to get started."));
   for(const kind of kinds){
     const group=assets.filter(a=>a.kind===kind);
     if(!group.length)continue;
     const grid=el("div",null,"asset-grid");
     for(const a of group){
       const card=el("button",null,"asset-card asset-open");
       card.type="button";card.onclick=()=>load(a.id);
       card.append(el("small",a.registration&&a.registration!==a.name?a.registration:kind),
         el("strong",a.name+" ›"),el("span",a.active_count+" active reminder"+(a.active_count===1?"":"s")),
         el("span",a.next_date?"Next deadline · "+date(a.next_date):"No deadlines",a.next_date&&a.next_date<today()?"asset-error":"hint"));
       grid.append(card);
     }
     content.append(grid);
   }
 }
 function profile({asset,reminders,available,expenses,history,documents}){
   const {id}=asset;
   const head=el("div",null,"asset-head");
   head.append(button("‹ All assets",()=>load()),button("Edit profile",()=>edit(asset)));
   content.append(head,el("h2",asset.name),el("p",[asset.kind,asset.registration,"Private"].filter(Boolean).join(" · "),"hint"));
   if(asset.notes)content.append(el("p",asset.notes,"asset-notes"));
   const grid=el("div",null,"asset-grid");
   content.append(grid);
   async function change(path,method,body){
     await request("/"+id+path,method,body);
     if(path.startsWith("/reminders"))window.refreshRenewals?.();
     if(shell.isConnected)await load(path?id:null);
   }
   function remove(label,path,question){
     return button(label,async e=>{
       if(!confirm(question))return;
       e.currentTarget.disabled=true;
       try{await change(path,"DELETE");}catch(err){status.textContent=err.message;e.target.disabled=false;status.scrollIntoView();}
     });
   }
   function picker(card,label,path,options){
     if(!options.length)return;
     const form=el("form",null,"asset-picker"),select=el("select");
     select.setAttribute("aria-label",label);select.required=true;
     select.add(new Option("Choose existing…",""));
     for(const o of options)select.add(new Option(o.title||o.name+" · "+date(o.renewal_date),o.id));
     const submit=el("button",label,"btn btn-ghost"),error=el("span",null,"asset-error");
     form.append(select,submit,error);card.append(form);
     form.onsubmit=async e=>{
       e.preventDefault();submit.disabled=true;
       try{await change(path+"/"+select.value,"PUT");}catch(err){error.textContent=err.message;submit.disabled=false;}
     };
   }
   const dueCard=block("Reminders"),docs=block("Documents"),costs=block("Expenses"),log=block("History");
   grid.append(dueCard,docs,costs,log);
   const current=reminders.filter(active);
   if(!current.length)dueCard.append(el("p","No active reminders.","hint"));
   for(const r of current){
     const info=[r.cancellation_deadline?"Cancel by "+date(due(r)):date(due(r)),r.cost_ore==null?"":money(r.cost_ore),r.recurrence_months?"Every "+r.recurrence_months+" months":""];
     const item=row(r.name,info.filter(Boolean).join(" · "),button("Open",()=>openRenewal(r.id,false)));
     if(needsAttention(r,today()))item.classList.add("asset-due");
     if(!r.vehicle_registration)item.append(remove("Unlink","/reminders/"+r.id,"Keep the reminder in Renewals and remove this link?"));
     dueCard.append(item);
   }
   dueCard.append(button("+ Reminder",()=>editor(shell,"Add reminder",form=>{
     field(form,"name","Reminder").required=true;
     field(form,"renewal_date","Due date","date").required=true;
     const advance=field(form,"reminder_days","Days before deadline","number",30);
     advance.min=0;advance.max=365;advance.required=true;
     const repeat=field(form,"recurrence_months","Repeat every (months, optional)","number");
     repeat.min=1;repeat.max=120;
     const amount=field(form,"amount","Cost (SEK, optional)","number");
     amount.min=0;amount.step="0.01";
   },b=>change("/reminders","POST",{name:b.name,renewal_date:b.renewal_date,reminder_days:+b.reminder_days,
     recurrence_months:b.recurrence_months?+b.recurrence_months:null,cost_ore:b.amount?Math.round(b.amount*100):null}))));
   picker(dueCard,"Link reminder","/reminders",available);
   if(!documents)docs.append(el("p","Vault access required.","hint"));
   else{
     const linked=documents.filter(d=>d.direct||d.supporting);
     if(!linked.length)docs.append(el("p","No documents linked.","hint"));
     for(const d of linked){
       const link=el("a","Download","btn btn-ghost");link.href="/api/vault/files/"+encodeURIComponent(d.id);
       const item=row(d.title,d.supporting?"Supporting a reminder":"Linked to profile",link);
       if(d.direct)item.append(remove("Unlink","/documents/"+d.id,"Remove the profile link? The original and any reminder links will be kept."));
       docs.append(item);
     }
     picker(docs,"Link document","/documents",documents.filter(d=>!d.direct&&!d.supporting));
     docs.append(button("Upload to Vault",upload),el("p","After uploading, return here to link the document.","hint"));
   }
   costs.append(el("p","Recorded total · "+money(expenses.reduce((s,e)=>s+e.cost_ore,0))));
   for(const e of expenses){
     const item=row(e.description,date(e.spent_on)+" · "+money(e.cost_ore),
       remove("Remove","/expenses/"+e.id,"Remove this expense from the profile?"));
     item.dataset.expenseId=e.id;
     costs.append(item);
   }
   costs.append(button("+ Expense",()=>editor(shell,"Record expense",form=>{
     field(form,"description","Description").required=true;
     field(form,"spent_on","Date","date",today()).required=true;
     const amount=field(form,"amount","Amount (SEK)","number");amount.required=true;amount.step="0.01";amount.min="0.01";
   },b=>change("/expenses","POST",{description:b.description,spent_on:b.spent_on,cost_ore:Math.round(b.amount*100)}))));
   for(const r of reminders.filter(r=>!active(r)))log.append(row(r.name,r.status,button("Open",()=>openRenewal(r.id,true))));
   for(const h of history)log.append(row(h.name,[h.action.replaceAll("_"," "),date(h.recorded_at.slice(0,10)),"Previous date "+date(h.previous_renewal_date),h.previous_cost_ore==null?"":money(h.previous_cost_ore),h.notes].filter(Boolean).join(" · ")));
   if(log.childElementCount===1)log.append(el("p","No renewal decisions or document updates yet.","hint"));
   if(!reminders.length&&!expenses.length&&!documents?.some(d=>d.direct))
     content.append(remove("Remove empty profile","","Remove this empty profile?"));
 }
 load(initialId||selected).then(()=>{
   if(!expenseId||!shell.isConnected)return;
   const hit=Array.from(content.querySelectorAll("[data-expense-id]")).find(n=>n.dataset.expenseId===expenseId);
   if(hit){hit.tabIndex=-1;hit.classList.add("search-target");hit.focus();hit.scrollIntoView({block:"center"});}
 });
}
