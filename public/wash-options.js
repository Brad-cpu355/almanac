import {phonePushRequest} from "./phone-push.js?v=5";

export function homeEnergyProfile(hash){
  const params=new URLSearchParams(hash.replace(/^#/,""));
  if(params.get("wash")!=="home-energy-v1")return null;
  const profile={};
  for(const [name,min,max] of [["minutes",1,1440],["kwh",0.01,100],["extra",0,100],["hours",1,48],["earliest",0,8640000000000000]]){
    const raw=params.get(name);
    if(raw===null || !raw.trim())continue;
    const value=Number(raw);
    if(Number.isFinite(value) && value>=min && value<=max && (name!=="minutes" || Number.isInteger(value)))
      profile[name]=String(value);
  }
  return profile;
}

export function createWashOptions(isDev){
  const panel=document.createElement("details");
  panel.id="home-wash-options";
  panel.className="home-panel";
  const profile=homeEnergyProfile(location.hash);
  const alertDay=new URLSearchParams(location.search).get("wash");
  const fromAlert=/^\d{4}-\d{2}-\d{2}$/.test(alertDay||"");
  let savedProfile;
  try { savedProfile=JSON.parse(localStorage.getItem("almanac-wash-push")); } catch {}
  const defaults=profile||savedProfile;
  panel.open=!!profile||fromAlert;
  const heading=document.createElement("summary");
  heading.textContent="Plan a wash";
  const form=document.createElement("form");
  const input=(labelText,type,value,min,max,step)=>{
    const label=document.createElement("label");
    label.textContent=labelText+" ";
    const field=document.createElement("input");
    Object.assign(field,{type,value,min,max,step,required:true});
    label.append(field);
    form.append(label,document.createElement("br"));
    return field;
  };
  const minutes=input("Cycle minutes","number",defaults?.minutes??"120","1","1440","1");
  const kwh=input("Estimated kWh","number",defaults?.kwh??"0.7","0.01","100","any");
  const extra=input("Extra charges incl. VAT (SEK/kWh)","number",defaults?.extra??"0","0","100","any");
  const hours=input("Finish within (hours)","number",profile?.hours??"48","1","48","any");
  const find=document.createElement("button");
  find.className="btn btn-ghost";
  find.textContent="Find wash times";
  form.append(find);
  const results=document.createElement("div");
  const status=document.createElement("p");
  status.className="hint";
  status.setAttribute("role","status");
  if(profile)status.textContent="Home Energy settings loaded. Check them before finding wash times.";
  if(profile?.earliest){
    const earliest=document.createElement("p");
    earliest.textContent="Earliest start from Home Energy: "+new Date(Number(profile.earliest))
      .toLocaleString("sv-SE",{timeZone:"Europe/Stockholm"});
    form.append(earliest);
  }
  const connect=document.createElement("a");
  connect.href="/api/auth/google/calendar-start";
  connect.textContent="Connect Google Calendar for invites";
  const currency=new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK"});
  form.onsubmit=async event=>{
    event.preventDefault();
    results.replaceChildren();
    find.disabled=true;
    status.textContent="Checking SE4 prices…";
    const inputs={minutes:Number(minutes.value),kwh:Number(kwh.value),extra:Number(extra.value),hours:Number(hours.value)};
    if(fromAlert)inputs.day=alertDay;
    if(profile?.earliest)inputs.earliest=Number(profile.earliest);
    try{
      const response=await fetch("/api/wash-options?"+new URLSearchParams(inputs),{cache:"no-store"});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error);
      status.textContent=[
        !data.todayAvailable?"Today’s prices are unavailable.":"",
        !data.tomorrowAvailable?"Tomorrow’s complete prices are unavailable. Try again after your feed updates.":"",
        !data.best?"No full cycle fits in the available prices.":"",
        data.best?(inputs.extra?"Estimate includes VAT on spot and your entered per-kWh charges.":"Estimate includes VAT on spot. Add any separate per-kWh charges for a fuller estimate."):""
      ].filter(Boolean).join(" ");
      if(!data.best)return;
      const invite=document.createElement("form");
      const label=document.createElement("label");
      label.textContent="Invite the other household member ";
      const email=document.createElement("input");
      Object.assign(email,{type:"email",required:true,maxLength:254,autocomplete:"email"});
      label.append(email);
      invite.append(label);
      for(const [name,option] of [["Cheapest available",data.best],["Daytime fallback",data.fallback]]){
        if(!option)continue;
        const row=document.createElement("p");
        const end=option.endDate===option.date?option.endTime:option.endDate+" "+option.endTime;
        row.textContent=name+" · "+option.date+" "+option.time+"–"+end+" · "+currency.format(option.estimatedCost);
        const send=document.createElement("button");
        send.type="submit";
        send.className="btn btn-ghost";
        send.value=String(option.start);
        send.textContent=isDev?"Send test invite":"Send calendar invite";
        row.append(document.createElement("br"),send);
        invite.append(row);
      }
      invite.onsubmit=async event=>{
        event.preventDefault();
        if(!event.submitter)return;
        const buttons=invite.querySelectorAll("button");
        buttons.forEach(button=>button.disabled=true);
        try{
          const response=await fetch("/api/wash-options",{method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({...inputs,start:Number(event.submitter.value),email:email.value})
          });
          const outcome=await response.json();
          if(!response.ok)throw new Error(outcome.error||"Could not send the calendar invite.");
          status.textContent="Google Calendar accepted the invite. Check both calendars.";
        }catch(error){status.textContent=error.message;}
        finally{buttons.forEach(button=>button.disabled=false);}
      };
      results.append(invite);
    }catch(error){status.textContent=error.message;}
    finally{find.disabled=false;}
  };
  panel.append(heading,form,connect,status,results);
  {
    const alertControls=document.createElement("details");
    const alertHeading=document.createElement("summary");
    alertHeading.textContent="Tomorrow’s wash alert";
    const help=document.createElement("p");
    help.className="hint";
    help.textContent="Get one daily push on this device when tomorrow’s prices are complete. Uses the cycle length, kWh and charges above across all of tomorrow.";
    alertControls.append(alertHeading,help);
    const actions=[["Enable or update wash alerts","enable-wash"],["Turn off wash alerts","disable-wash"]];
    if(isDev)actions.splice(1,0,["Send test wash alert","test-wash"]);
    for(const [label,action] of actions){
      const control=document.createElement("button");
      control.type="button";
      control.className="btn btn-ghost";
      control.textContent=label;
      control.onclick=async()=>{
        if(action!=="disable-wash"&&!form.reportValidity())return;
        const settings={minutes:Number(minutes.value),kwh:Number(kwh.value),extra:Number(extra.value)};
        const buttons=alertControls.querySelectorAll("button");
        buttons.forEach(button=>button.disabled=true);
        try{
          const outcome=await phonePushRequest(action,settings);
          if(action==="enable-wash"){
            try { localStorage.setItem("almanac-wash-push",JSON.stringify(settings)); } catch {}
            status.textContent="Wash alerts enabled on this device.";
          }else if(action==="disable-wash"){
            try { localStorage.removeItem("almanac-wash-push"); } catch {}
            status.textContent="Wash alerts turned off on this device.";
          }else{
            status.textContent="Test sent. "+outcome.body.replace(/\n/g," · ");
          }
        }catch(error){status.textContent=error.message;}
        finally{buttons.forEach(button=>button.disabled=false);}
      };
      alertControls.append(control);
    }
    panel.append(alertControls);
  }
  if(fromAlert)queueMicrotask(()=>form.requestSubmit());
  return panel;
}
