export function showRota(root){
 const e=(tag,t)=>{const n=document.createElement(tag);if(t!=null)n.textContent=t;return n};
 const btn=(t,fn)=>{const b=e("button",t);b.type="button";b.className="btn btn-ghost";b.onclick=fn;return b};
 const date=d=>d.toISOString().slice(0,10), add=(d,n)=>new Date(d.getTime()+n*86400000);
 let week=new Date(new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Stockholm"})+"T00:00:00Z");week=add(week,-(week.getUTCDay()+6)%7);
 let editing=false; let plan, busy=false,dirty=false,token=0;
 const blank=()=>({people:["Brad","Lotta","Walter","Ingalill"],chores:["Cooking","Dog walk AM","Dog walk lunch","Dog walk PM"],cells:Array.from({length:28},()=>({person:"",done:false}))});
 function ordered(p){const rank=c=>/dog/i.test(c)?(/\bam\b|morning/i.test(c)?1:/lunch|midday/i.test(c)?2:/\bpm\b|evening/i.test(c)?3:0):0;const indices=p.chores.map((_,i)=>i);const slots=indices.filter(i=>rank(p.chores[i]));const sorted=slots.slice().sort((a,b)=>rank(p.chores[a])-rank(p.chores[b]));slots.forEach((i,j)=>indices[i]=sorted[j]);return {...p,chores:indices.map(i=>p.chores[i]),cells:Array.from({length:p.cells.length},(_,i)=>p.cells[Math.floor(i/indices.length)*indices.length+indices[i%indices.length]])};}
 const shell=e("section");shell.className="asset-card rota";root.prepend(shell);
 const status=e("p");status.setAttribute("role","status");
 async function api(w,method="GET",body){const r=await fetch("/api/household-rota?week="+date(w),{method,headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,cache:"no-store"});const data=await r.json();if(!r.ok)throw Error(data.error||"Planner unavailable");if(method==="PUT")window.dispatchEvent(new Event("household-rota-saved"));return data;}
 async function load(){const id=++token;shell.replaceChildren(e("h3","Weekly responsibilities"),e("p","Loading…"));try{const data=await api(week);if(id!==token)return;plan=ordered(data.plan||blank());dirty=false;render();}catch(err){shell.replaceChildren(e("p",err.message),btn("Retry",load));}}
 function changeWeek(n){if(busy||dirty&&!confirm("Discard unsaved changes?"))return;week=add(week,n*7);load();}
 function overview(){
 const palette=[["#dce8f8","#234c80"],["#e9ddf5","#63458b"],["#dceee0","#30633d"],["#f8e6d3","#925b25"],["#f4dce5","#803950"],["#e4e6ea","#444b58"]];
 const wrap=e("div");wrap.className="rota-table-wrap";
 const table=e("table");table.className="rota-table";
 const header=e("tr");header.append(e("th","Day"));plan.chores.forEach(c=>header.append(e("th",c)));const thead=e("thead");thead.append(header);table.append(thead);
 const body=e("tbody");
 for(let day=0;day<7;day++){const tr=e("tr");const label=e("th",add(week,day).toLocaleDateString("en-GB",{weekday:"short",day:"numeric",timeZone:"UTC"}));label.scope="row";tr.append(label);
 plan.chores.forEach((chore,j)=>{const c=plan.cells[day*plan.chores.length+j],td=e("td"),b=btn(c.person?(c.done?"✓ ":"")+c.person:"—",async()=>{if(busy)return;if(!c.person){editing=true;render();return;}busy=true;const old=c.done;c.done=!old;try{await api(week,"PUT",plan);render();}catch(err){c.done=old;status.textContent=err.message;}finally{busy=false;}});b.className="rota-chip";b.setAttribute("aria-label",chore+", "+(c.person||"Unassigned")+(c.done?", completed":""));b.setAttribute("aria-pressed",String(c.done));if(c.person){const colors=palette[plan.people.indexOf(c.person)%palette.length];b.style.background=colors[0];b.style.color=colors[1];}td.append(b);tr.append(td);});body.append(tr);}
 table.append(body);wrap.append(table);shell.append(wrap);
 const assigned=plan.cells.filter(c=>c.person);shell.append(e("p",assigned.filter(c=>c.done).length+" of "+assigned.length+" assigned responsibilities completed"),btn("Edit week",()=>{if(!busy){editing=true;render();}}),status);status.textContent="";
 }
 function render(){
 shell.replaceChildren();const head=e("div");head.className="rota-head";
 const th=add(week,3),num=Math.ceil(((th-Date.UTC(th.getUTCFullYear(),0,1))/86400000+1)/7);
 head.append(btn("‹",()=>changeWeek(-1)),e("strong","Week "+num+" · "+date(week)+" – "+date(add(week,6))),btn("›",()=>changeWeek(1)));shell.append(e("h3","Weekly responsibilities"),head);
 if(!editing){overview();return;}
 const tools=e("div");tools.className="rota-head";
 tools.append(btn("Overview",()=>{if(dirty&&!confirm("Discard unsaved changes?"))return;editing=false;load();}),btn("Copy previous week",async()=>{if(busy||dirty&&!confirm("Replace unsaved changes?"))return;busy=true;try{const p=(await api(add(week,-7))).plan;if(!p)throw Error("No saved plan last week");plan=ordered(p);plan.cells.forEach(c=>c.done=false);dirty=true;render();}catch(err){status.textContent=err.message;}finally{busy=false;}}),btn("Configure",()=>{if(busy)return;const people=prompt("Family members, separated by commas",plan.people.join(", "));if(people===null)return;const chores=prompt("Responsibilities, separated by commas",plan.chores.join(", "));if(chores===null)return;const split=s=>[...new Set(s.split(",").map(x=>x.trim()).filter(Boolean))];const pp=split(people),cc=split(chores);if(!pp.length||!cc.length||pp.length>15||cc.length>20||[...pp,...cc].some(x=>x.length>60)){status.textContent="Enter valid names and responsibilities";return;}const cells=Array.from({length:7*cc.length},(_,i)=>{const old=plan.chores.indexOf(cc[i%cc.length]);const c=old<0?null:plan.cells[Math.floor(i/cc.length)*plan.chores.length+old];return c&&pp.includes(c.person)?c:{person:"",done:false};});plan=ordered({people:pp,chores:cc,cells});dirty=true;render();}));shell.append(tools);
 const grid=e("div");grid.className="rota-grid";
 for(let day=0;day<7;day++){const card=e("section");card.className="rota-day";card.append(e("strong",add(week,day).toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"})));
 plan.chores.forEach((chore,j)=>{const c=plan.cells[day*plan.chores.length+j],row=e("label");row.className="rota-cell";const select=e("select");select.setAttribute("aria-label",chore+" assignee");for(const p of ["",...plan.people]){const opt=e("option",p||"Unassigned");opt.value=p;select.append(opt);}select.value=c.person;const check=e("input");check.type="checkbox";check.checked=c.done;check.disabled=!c.person;check.setAttribute("aria-label",chore+" completed");select.onchange=()=>{c.person=select.value;c.done=false;check.checked=false;check.disabled=!c.person;dirty=true;status.textContent="Unsaved changes";};check.onchange=()=>{c.done=check.checked;dirty=true;status.textContent="Unsaved changes";};row.append(e("span",chore),select,check);card.append(row);});grid.append(card);}shell.append(grid);
 const save=btn("Save week",async()=>{if(busy)return;busy=true;save.disabled=true;try{await api(week,"PUT",plan);dirty=false;editing=false;render();status.textContent="Week saved";}catch(err){status.textContent=err.message;}finally{busy=false;save.disabled=false;}});save.className="btn btn-primary";shell.append(save,status);status.textContent=dirty?"Unsaved changes":"";
 }
 load();
}
