export function showRota(root){
 const e=(tag,t)=>{const n=document.createElement(tag);if(t!=null)n.textContent=t;return n};
 const btn=(t,fn)=>{const b=e("button",t);b.type="button";b.className="btn btn-ghost";b.onclick=fn;return b};
 const date=d=>d.toISOString().slice(0,10), add=(d,n)=>new Date(d.getTime()+n*86400000);
 let week=new Date(new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Stockholm"})+"T00:00:00Z");week=add(week,-(week.getUTCDay()+6)%7);
 let plan, busy=false,dirty=false,token=0;
 const blank=()=>({people:["Brad","Lotta","Walter","Ingalill"],chores:["Cooking","Dog walk AM","Dog walk PM"],cells:Array.from({length:21},()=>({person:"",done:false}))});
 const shell=e("section");shell.className="asset-card rota";root.prepend(shell);
 const status=e("p");status.setAttribute("role","status");
 async function api(w,method="GET",body){const r=await fetch("/api/household-rota?week="+date(w),{method,headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,cache:"no-store"});const data=await r.json();if(!r.ok)throw Error(data.error||"Planner unavailable");return data;}
 async function load(){const id=++token;shell.replaceChildren(e("h3","Weekly responsibilities"),e("p","Loading…"));try{const data=await api(week);if(id!==token)return;plan=data.plan||blank();dirty=false;render();}catch(err){shell.replaceChildren(e("p",err.message),btn("Retry",load));}}
 function changeWeek(n){if(busy||dirty&&!confirm("Discard unsaved changes?"))return;week=add(week,n*7);load();}
 function render(){
 shell.replaceChildren();const head=e("div");head.className="rota-head";
 const th=add(week,3),num=Math.ceil(((th-Date.UTC(th.getUTCFullYear(),0,1))/86400000+1)/7);
 head.append(btn("‹",()=>changeWeek(-1)),e("strong","Week "+num+" · "+date(week)+" – "+date(add(week,6))),btn("›",()=>changeWeek(1)));shell.append(e("h3","Weekly responsibilities"),head);
 const tools=e("div");tools.className="rota-head";
 tools.append(btn("Copy previous week",async()=>{if(busy||dirty&&!confirm("Replace unsaved changes?"))return;busy=true;try{const p=(await api(add(week,-7))).plan;if(!p)throw Error("No saved plan last week");plan=p;plan.cells.forEach(c=>c.done=false);dirty=true;render();}catch(err){status.textContent=err.message;}finally{busy=false;}}),btn("Configure",()=>{if(busy)return;const people=prompt("Family members, separated by commas",plan.people.join(", "));if(people===null)return;const chores=prompt("Responsibilities, separated by commas",plan.chores.join(", "));if(chores===null)return;const split=s=>[...new Set(s.split(",").map(x=>x.trim()).filter(Boolean))];const pp=split(people),cc=split(chores);if(!pp.length||!cc.length||pp.length>15||cc.length>20||[...pp,...cc].some(x=>x.length>60)){status.textContent="Enter valid names and responsibilities";return;}const cells=Array.from({length:7*cc.length},(_,i)=>{const old=plan.chores.indexOf(cc[i%cc.length]);const c=old<0?null:plan.cells[Math.floor(i/cc.length)*plan.chores.length+old];return c&&pp.includes(c.person)?c:{person:"",done:false};});plan={people:pp,chores:cc,cells};dirty=true;render();}));shell.append(tools);
 const grid=e("div");grid.className="rota-grid";
 for(let day=0;day<7;day++){const card=e("section");card.className="rota-day";card.append(e("strong",add(week,day).toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"})));
 plan.chores.forEach((chore,j)=>{const c=plan.cells[day*plan.chores.length+j],row=e("label");row.className="rota-cell";const select=e("select");select.setAttribute("aria-label",chore+" assignee");for(const p of ["",...plan.people]){const opt=e("option",p||"Unassigned");opt.value=p;select.append(opt);}select.value=c.person;const check=e("input");check.type="checkbox";check.checked=c.done;check.disabled=!c.person;check.setAttribute("aria-label",chore+" completed");select.onchange=()=>{c.person=select.value;c.done=false;check.checked=false;check.disabled=!c.person;dirty=true;status.textContent="Unsaved changes";};check.onchange=()=>{c.done=check.checked;dirty=true;status.textContent="Unsaved changes";};row.append(e("span",chore),select,check);card.append(row);});grid.append(card);}shell.append(grid);
 const save=btn("Save week",async()=>{if(busy)return;busy=true;save.disabled=true;try{await api(week,"PUT",plan);dirty=false;status.textContent="Week saved";}catch(err){status.textContent=err.message;}finally{busy=false;save.disabled=false;}});save.className="btn btn-primary";shell.append(save,status);status.textContent=dirty?"Unsaved changes":"";
 }
 load();
}
