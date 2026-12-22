import {active,due,needsAttention,reminderDateLabel} from "./renewal-window.js";
import {addPhonePushControls} from "./phone-push.js?v=5";
import {createWashOptions} from "./wash-options.js?v=11";

const byDate=(a,b)=>a.date.localeCompare(b.date)||(a.time||"").localeCompare(b.time||"");
export function summary(data,today){
  const deadlines=[], upcoming=[];
  let total=0, missing=0;
  for(const task of data.tasks||[]){
    if(!task.done && task.dueDate && task.dueDate<=today)
      deadlines.push({date:task.dueDate,title:task.text,type:"Task",open:()=>data.openTask(task)});
  }
  for(const n of data.notices||[]){
    if(n.status==="action")
      deadlines.push({date:n.dueDate||"9999",title:n.title,type:"School",open:()=>data.openNotice(n)});
  }
  for(const r of data.renewals||[]){
    if(!active(r))continue;
    const open=()=>data.openRenewal(r.id);
    if(needsAttention(r,today)) deadlines.push({date:due(r),title:r.name,type:r.cancellation_deadline?"Cancel by":reminderDateLabel(r),open});
    const days=(Date.parse(r.renewal_date)-Date.parse(today))/86400000;
    if(days>=0 && days<30){
      upcoming.push({date:r.renewal_date,title:r.name,cost:r.cost_ore,open});
      if(r.cost_ore==null)missing++;else total+=r.cost_ore;
    }
  }
  return {deadlines:deadlines.sort(byDate),upcoming:upcoming.sort(byDate),total,missing};
}

function node(tag,text,cls){
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
function button(label,open,cls="home-row"){
  const b=node("button",label,cls);
  b.type="button";b.onclick=open;
  return b;
}
const money=n=>new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK",minimumFractionDigits:0}).format(n/100);
const dateLabel=date=>new Date(date+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});
const addDays=(date,days)=>new Date(Date.parse(date)+86400000*days).toISOString().slice(0,10);

export function weeklyDeadlines(data,today){
  const end=addDays(today,6);
  const inWeek=date=>date && date>today && date<=end;
  const rows=[];
  for(const task of data.tasks||[]){
    if(!task.done && inWeek(task.dueDate))
      rows.push({date:task.dueDate,title:task.text,type:"Task",open:()=>data.openTask(task)});
  }
  for(const renewal of data.renewals||[]){
    const date=due(renewal);
    if(active(renewal) && inWeek(date))
      rows.push({date,title:renewal.name,type:renewal.cancellation_deadline?"Cancel by":reminderDateLabel(renewal),open:()=>data.openRenewal(renewal.id)});
  }
  return rows.sort(byDate);
}

export function renderHome(root,data){
  const now=new Date();
  const today=now.toLocaleDateString("sv-SE",{timeZone:"Europe/Stockholm"});
  const hour=Number(now.toLocaleString("sv-SE",{timeZone:"Europe/Stockholm",hour:"2-digit",hourCycle:"h23"}));
  const {deadlines,upcoming,total,missing}=summary(data,today);
  const events=[];
  for(let i=0;i<7;i++){
    const date=addDays(today,i);
    const day=data.strToDate(date);
    for(const ev of data.events){
      if(data.occursOn(ev,day))events.push({date,time:ev.time,title:data.displayTitle(ev),open:()=>data.openEvent(ev)});
    }
  }
  events.sort(byDate);
  const {school,personal}=data.reviews;
  const header=root.querySelector("#home-greeting");
  const actions=root.querySelector("#home-actions");
  const content=root.querySelector("#home-content");
  const focused=document.activeElement;
  const focusRegion=[header,actions,content].find(region=>region.contains(focused));
  const focusIndex=focusRegion?Array.from(focusRegion.querySelectorAll("button")).indexOf(focused):-1;
  const previous=focused?.textContent;
  const greeting=node("div");
  greeting.append(node("p",now.toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",timeZone:"Europe/Stockholm"})),
    node("h2",hour<12?"Good morning":hour<18?"Good afternoon":"Good evening"));
  const quickActions=[];
  for(const [title,open] of [
    ["Event",()=>document.getElementById("quickAddEvent").click()],
    ["Task",()=>document.getElementById("quickAddTask").click()],
    ["Document",data.addDocument],
    ...(data.shopping==null?[]:[["Shopping item",()=>data.openShopping(true)]])
  ])quickActions.push(button("+ "+title,open,"btn btn-ghost"));
  const energyProject=node("a","Energy Efficiency ↗","btn btn-ghost home-energy-project");
  energyProject.href="/projects/energy-efficiency/";
  quickActions.push(energyProject);
  const grid=node("div",null,"home-grid"),stats=node("div",null,"home-stats");
  function panel(title,value,subtitle,link,view){
    const section=node("section",null,"home-panel");
    section.tabIndex=-1;
    const metric=button(null,()=>{section.focus({preventScroll:true});section.scrollIntoView({block:"center"});},"home-stat");
    metric.append(node("span",title),node("strong",value),node("small",subtitle));
    stats.append(metric);
    const head=node("div",null,"home-head");
    head.append(node("h3",title),button(link+" →",()=>data.openView(view),"home-link"));
    section.append(head);grid.append(section);
    return section;
  }
  function line(panel,label,title,open,late=false){
    const row=button(null,open);
    row.append(node("span",label,late?"home-late":""),node("strong",title),node("span","›"));
    panel.append(row);
  }
  function note(panel,text){panel.append(node("p",text,"hint"));}
  const incomplete=[!data.tasks&&"tasks",!data.notices&&"school notices",!data.renewals&&"renewals"].filter(Boolean);
  const briefing=node("div",null,"home-grid");
  function disclosure(key,label){
    const panel=node("details",null,"home-panel");
    panel.dataset.homeDisclosure=key;
    panel.open=root.querySelector('[data-home-disclosure="'+key+'"]')?.open||false;
    panel.append(node("summary",label));
    briefing.append(panel);
    return panel;
  }
  const emailCount=(school||0)+(personal||0);
  const alertCount=deadlines.length+emailCount;
  const alerts=node("section",null,"home-panel home-notifications");
  alerts.id="home-notifications";
  alerts.hidden=root.querySelector("#home-notifications")?.hidden??true;
  const bell=button(null,()=>{
    alerts.hidden=!alerts.hidden;
    bell.setAttribute("aria-expanded",String(!alerts.hidden));
  },"btn btn-ghost home-bell");
  bell.setAttribute("aria-label","Notifications ("+alertCount+")");
  bell.setAttribute("aria-controls",alerts.id);
  bell.setAttribute("aria-expanded",String(!alerts.hidden));
  bell.append(node("span","🔔"),node("span",alertCount));
  const welcome=node("div",null,"home-welcome");
  welcome.append(greeting,bell);
  for(const item of deadlines)
    line(alerts,item.type,item.title,item.open,item.date<today);
  if(school>0)line(alerts,"School email",school+" to review",()=>data.openReview("school"));
  if(personal>0)line(alerts,"Personal email",personal+" to review",()=>data.openReview("personal"));
  if(!alertCount)note(alerts,"No alerts in the data available right now.");
  const isDev=location.hostname==="almanac-dev.brad11man.workers.dev";
  if(isDev){
    const phoneControls=root.querySelector("#home-phone-push");
    if(phoneControls) alerts.append(phoneControls);
    else addPhonePushControls(alerts);
  }

  const weekly=disclosure("weekly","Weekly summary · "+dateLabel(today)+" to "+dateLabel(addDays(today,6)));
  for(const item of deadlines.filter(item=>item.date<=today))
    line(weekly,item.date<today?"Overdue":"Due today",item.title,item.open,item.date<today);
  const week=[...events,...weeklyDeadlines(data,today)].sort(byDate);
  for(const item of week)line(weekly,dateLabel(item.date)+" · "+(item.type||data.formatTime(item.time)||"All day"),item.title,item.open);
  if(!week.length)note(weekly,"No upcoming events or deadlines in the data available right now.");
  const existingEmailPreview=root.querySelector("#weekly-email-preview");
  if(isDev && existingEmailPreview) weekly.append(existingEmailPreview);
  else if(isDev){
    const emailPreview=node("div");
    emailPreview.id="weekly-email-preview";
    const message=node("p",null,"hint");
    message.setAttribute("role","status");
    const content=node("pre");
    content.style.whiteSpace="pre-wrap";
    content.hidden=true;
    const send=button("Send test roundup",async()=>{
      send.disabled=true;
      try{
        const response=await fetch("/api/weekly-roundup",{method:"POST"});
        const result=await response.json();
        if(!response.ok)throw new Error(result.error||"Could not send the test roundup.");
        message.textContent="The email provider accepted the test. Check your inbox.";
      }catch(error){
        message.textContent=error.message;
      }finally{
        send.disabled=false;
      }
    },"btn btn-ghost");
    send.hidden=true;
    const preview=button("Preview weekly email",async()=>{
      preview.disabled=true;
      message.textContent="Loading email preview…";
      try{
        const response=await fetch("/api/weekly-roundup",{cache:"no-store"});
        if(!response.ok)throw new Error("Could not load the weekly email preview.");
        const data=await response.json();
        content.textContent=data.text;
        content.hidden=false;
        send.hidden=!data.sending;
        message.textContent=data.sending?"Scheduled for Sundays at 18:00 Stockholm time.":"Delivery is awaiting email sender setup.";
      }catch(error){
        message.textContent=error.message;
      }finally{
        preview.disabled=false;
      }
    },"btn btn-ghost");
    emailPreview.append(preview,send,message,content);
    weekly.append(emailPreview);
  }

  const attention=panel("Needs attention",incomplete.length?"—":deadlines.length,"Tasks, school & renewals","Agenda","agenda");
  attention.classList.add("home-attention");
  if(incomplete.length)note(attention,"Waiting for "+incomplete.join(", ")+".");
  if(!deadlines.length&&!incomplete.length)note(attention,"Nothing needs your attention right now.");
  for(const d of deadlines){
    const date=d.date==="9999"?"":d.date===today?"today":dateLabel(d.date);
    line(attention,d.type+" "+date,d.title,d.open,d.date<today);
  }
  const schedule=panel("Next 7 days",data.calendar==="connecting"?"—":events.length,"Calendar events","Agenda","agenda");
  schedule.classList.add("home-schedule");
  if(data.calendar!=="sync")note(schedule,data.calendar==="connecting"?"Loading calendar…":"Calendar offline. Events may be out of date.");
  if(!events.length&&data.calendar==="sync")note(schedule,"No events in the next seven days.");
  if(events.length&&events[0].date!==today)note(schedule,"No events today.");
  const scheduleRows=node("div",null,"home-schedule-rows");
  for(const e of events)line(scheduleRows,(e.date===today?"Today":dateLabel(e.date))+" · "+(data.formatTime(e.time)||"All day"),e.title,e.open);
  schedule.append(scheduleRows);
  const costs=panel("Next 30 days",!data.renewals||missing&&missing===upcoming.length?"—":money(total),"Known renewal costs","Renewals","renewals");
  if(!data.renewals)note(costs,"Renewal information unavailable.");
  else if(!upcoming.length)note(costs,"No renewals in the next 30 days.");
  if(missing)note(costs,missing+" without a recorded cost. Only known amounts are included.");
  for(const r of upcoming)line(costs,dateLabel(r.date),r.title+" · "+(r.cost==null?"Cost unknown":money(r.cost)),r.open);
  const inbox=panel("Emails to review",school==null||personal==null?"—":school+personal,"School & personal","Personal","personal");
  line(inbox,"School",school==null?"Unavailable":school+" to review",()=>data.openReview("school"));
  line(inbox,"Personal",personal==null?"Unavailable":personal+" to review",()=>data.openReview("personal"));
  const household=node("section",null,"home-panel");
  const heading=node("div",null,"home-head");
  heading.append(node("h3","Household"),button("All assets →",()=>data.openView("household"),"home-link"));
  household.append(heading);
  if(data.shopping!=null)line(household,"Shopping",data.shopping+" items left",()=>data.openShopping(false));
  if(data.renewals){
    const next=new Map();
    for(const r of [...data.renewals].sort((a,b)=>due(a).localeCompare(due(b)))){
      const key=r.vehicle_registration||r.category;
      if(!next.has(key))next.set(key,r);
    }
    for(const [key,r] of next)line(household,key,r.name+" · "+(r.cancellation_deadline?"Cancel by ":"")+dateLabel(due(r))+" "+due(r).slice(0,4),()=>data.openRenewal(r.id),due(r)<today);
    if(!next.size)note(household,"No active agreements.");
  }
  line(household,"Vault","Browse documents",()=>data.openView("vault"));
  briefing.append(root.querySelector("#home-wash-options")||createWashOptions(isDev));
  header.replaceChildren(welcome,alerts);
  actions.replaceChildren(...quickActions);
  content.replaceChildren(stats,briefing,grid,household);
  const next=focusRegion?.querySelectorAll("button")[focusIndex];
  if(next&&next.textContent===previous)next.focus({preventScroll:true});
}
