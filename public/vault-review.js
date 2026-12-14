const labels={inspection:"Inspection",tax:"Vehicle tax and register fee",register_fee:"Annual register fee"};
const money=value=>new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK",minimumFractionDigits:0}).format(value);
const date=s=>new Date(s+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});

export function compare(p){
 const match=p.matches[0];
 if(p.matches.length>1)return "Multiple matches · choose the correct record";
 if(!match)return "New suggestion";
 if(match.status==="completed"||match.status==="cancelled")return "Existing reminder is "+match.status;
 if(p.date)return match.renewal_date===p.date?"Date matches":"Different date";
 if(match.cost_ore==null)return "Cost missing on existing reminder";
 return match.cost_ore===Math.round(p.cost*100)?"Amount matches":"Different amount";
}
export function reviewSummary({result,proposals,links}){
 const parts=[result.vehicle.registration];
 for(const p of proposals)parts.push(labels[p.kind]+" · "+compare(p));
 if(!proposals.length)parts.push(links.length?"Already linked to "+links.length+" reminder"+(links.length===1?"":"s"):"No vehicle deadline or fee detected. Review other agreements with AI or enter details manually.");
 return parts.filter(Boolean).join(" · ");
}
function node(tag,text,cls){
 const el=document.createElement(tag);
 if(text!=null)el.textContent=text;
 if(cls)el.className=cls;
 return el;
}
function button(label,fn,primary=false){
 const el=node("button",label,primary?"btn btn-primary":"btn btn-ghost");
 el.type="button";el.onclick=fn;return el;
}
export async function showReview(d,{reviewData,renewalRequest,load,extract}){
 const dialog=node("dialog",null,"vault-review");
 dialog.setAttribute("aria-label","Manage reminders for "+d.title);
 const close=button("Close",()=>dialog.close());
 const head=node("header"),body=node("div"),status=node("p","Checking reminders…","hint");
 status.setAttribute("role","status");
 head.append(node("h3","Manage reminders"),close);
 dialog.append(head,node("strong",d.title),status,body);
 dialog.addEventListener("close",()=>dialog.remove());
 document.body.append(dialog);dialog.showModal();
 let working=false;
 dialog.oncancel=e=>{if(working)e.preventDefault();};
 function proceed(extraction){
   if(!window.createRenewalFromVault)throw Error("Renewals unavailable");
   dialog.close();
   window.createRenewalFromVault(d,extraction);
   document.getElementById("renewEditor").scrollIntoView({block:"start"});
 }
 function action(label,fn,primary=false){
   return button(label,async()=>{
     if(working)return;
     working=true;close.disabled=true;
     status.textContent="";
     try{await fn();}
     catch(e){status.textContent=e.message;status.scrollIntoView({block:"nearest"});}
     finally{working=false;close.disabled=false;}
   },primary);
 }
 function open(r){
   dialog.close();
   document.getElementById("renewFilter").value="all";
   window.focusRenewal?.(r.id);
   document.querySelector('[data-view="renewals"]').click();
 }
 function section(title){
   const part=node("section");part.append(node("h4",title));body.append(part);return part;
 }
 async function refresh(){
   const data=await reviewData(d);
   if(!dialog.open)return;
   const {result,proposals,links,assets,profiles}=data;
   const vehicle=result.vehicle;
   body.replaceChildren();
   status.textContent="Check the details before saving. No reminders have been changed.";
   if(vehicle.registration)body.append(node("h4","Vehicle · "+vehicle.registration));
   if(links.length){
     const linked=section("Linked reminders");
     for(const r of links)linked.append(button(r.name+" · "+date(r.renewal_date)+" ›",()=>open(r)));
   }
   for(const p of proposals){
     const part=section(labels[p.kind]+" · "+compare(p));
     const value=p.date?date(p.date):money(p.cost)+" per year";
     part.append(node("strong",value));
     if(p.kind==="tax")part.append(node("p","Payment month · "+vehicle.month+". Confirm the payment deadline on your notice."));
     if(p.kind==="register_fee")part.append(node("p","The document gives the amount only. Confirm the next payment date."));
     for(const m of p.matches)part.append(node("p","On file · "+m.name+" · "+date(m.renewal_date)+(m.cost_ore==null?"":" · "+money(m.cost_ore/100))));
     const evidence=p.kind==="inspection"?result.suggestions.renewal_date:result.registerFee;
     if(evidence)part.append(node("p",(evidence.page?"Page "+evidence.page:"Section "+evidence.section)+" · "+evidence.quote,"hint"));
     part.append(action(p.matches.length?"Review existing reminder":"Review suggestion",()=>proceed({...result,kind:p.kind,suggestions:p.kind==="tax"?{}:result.suggestions}),true));
   }
   const other=section(proposals.length?"Other reminders":"Agreement or policy");
   if(!proposals.length)other.append(node("p","No explicit vehicle deadline or fee found. AI can look for policy dates, costs and cancellation terms."));
   other.append(action("Extract terms with AI",async()=>{
     if(!confirm("Use your Vault AI budget to extract agreement terms for review?"))return;
     status.textContent="Reading agreement terms…";
     proceed(await extract());
   },!proposals.length),action("Enter manually",()=>proceed(null)));
   const household=section("Household");
   const eligible=assets.filter(a=>!profiles.some(p=>p.id===a.id)&&(!vehicle.registration||!a.registration||a.registration===vehicle.registration));
   for(const profile of profiles)household.append(node("p","Linked · "+profile.name));
   if(eligible.length){
     const select=node("select");select.setAttribute("aria-label","Household profile");
     select.add(new Option("Choose a profile…",""));
     for(const a of eligible)select.add(new Option(a.name+(a.registration&&a.registration!==a.name?" · "+a.registration:""),a.id));
     const match=eligible.find(a=>a.registration&&a.registration===vehicle.registration);
     if(match)select.value=match.id;
     household.append(select,action("Link document",async()=>{
       if(!select.value)throw Error("Choose a household profile.");
       await renewalRequest("/assets/"+select.value+"/documents/"+d.id,"PUT");
       await refresh();await load();
       status.textContent="Document linked to the profile.";
     }));
   }else if(!profiles.length)household.append(node("p","Create a profile under Household to link this document."));
 }
 try{await refresh();}
 catch(err){status.textContent=err.message;body.append(action("Try again",refresh),action("Enter manually",()=>proceed(null)));}
}
