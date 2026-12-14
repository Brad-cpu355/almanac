import {phonePushRequest} from "./phone-push.js?v=5";
import {connectEnergyCharges} from "./energy-charges.js?v=1";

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

export function homeEnergyPriceRanges(hash,now=Date.now()){
  const params=new URLSearchParams(hash.replace(/^#/,""));
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",dateStyle:"short"}).format(now);
  if(params.get("wash")!=="home-energy-v1" || params.get("priceDate")!==today)return null;
  const range=label=>{
    const low=params.get(label+"Low");
    const high=params.get(label+"High");
    if(!low?.trim() || !high?.trim())return null;
    const minimum=Number(low);
    const maximum=Number(high);
    return Number.isFinite(minimum) && Number.isFinite(maximum) && minimum<=maximum
      ? {low:minimum,high:maximum} : null;
  };
  return {today:range("today"),tomorrow:range("tomorrow")};
}

export function createWashOptions(isDev){
  const panel=document.createElement("details");
  panel.id="home-wash-options";
  panel.className="home-panel wash-panel";
  const profile=homeEnergyProfile(location.hash);
  const alertDay=new URLSearchParams(location.search).get("wash");
  const fromAlert=/^\d{4}-\d{2}-\d{2}$/.test(alertDay||"");
  let savedProfile;
  try { savedProfile=JSON.parse(localStorage.getItem("almanac-wash-push")); } catch {}
  const defaults=profile||savedProfile;
  panel.open=!!profile||fromAlert;
  const heading=document.createElement("summary");
  heading.className="wash-summary";
  heading.textContent="Plan a wash";
  const content=document.createElement("div");
  content.className="wash-content";
  const form=document.createElement("form");
  form.className="wash-form";
  const fields=document.createElement("div");
  fields.className="wash-fields";
  form.append(fields);
  const input=(labelText,unit,value,min,max,step)=>{
    const label=document.createElement("label");
    label.className="wash-field";
    const caption=document.createElement("span");
    const units=document.createElement("small");
    units.textContent=unit;
    caption.append(labelText," ",units);
    const field=document.createElement("input");
    Object.assign(field,{type:"number",value,min,max,step,required:true});
    label.append(caption,field);
    fields.append(label);
    return field;
  };
  const minutes=input("Cycle length","min",defaults?.minutes??"120","1","1440","1");
  const kwh=input("Estimated energy","kWh",defaults?.kwh??"0.7","0.01","100","any");
  const chargeKey="almanac-wash-extra";
  let savedCharge;
  try { savedCharge=localStorage.getItem(chargeKey); } catch {}
  const initialCharge=profile?.extra??savedCharge??savedProfile?.extra;
  const extra=input("Extra charges incl. VAT","SEK/kWh",initialCharge??"0","0","100","any");
  const chargeStatus=document.createElement("p");
  chargeStatus.className="hint";
  chargeStatus.setAttribute("role","status");
  fields.after(chargeStatus);
  const refreshCharges=connectEnergyCharges(extra,{initial:initialCharge,status:chargeStatus,remember:value=>{
    try { localStorage.setItem(chargeKey,value); } catch {}
  }});
  panel.addEventListener("toggle",()=>{if(panel.open)void refreshCharges();});
  const hours=input("Finish within","hours",profile?.hours??"48","1","48","any");
  const actions=document.createElement("div");
  actions.className="wash-actions";
  const find=document.createElement("button");
  find.type="submit";
  find.className="btn btn-primary";
  find.textContent="Find wash times";
  form.append(actions);
  const results=document.createElement("div");
  results.className="wash-results";
  const status=document.createElement("p");
  status.className="hint";
  status.setAttribute("role","status");
  if(profile)status.textContent="Settings loaded from Home Energy.";
  if(profile?.earliest){
    const earliest=document.createElement("p");
    earliest.textContent="Earliest start from Home Energy: "+new Date(Number(profile.earliest))
      .toLocaleString("sv-SE",{timeZone:"Europe/Stockholm"});
    earliest.className="hint";
    actions.before(earliest);
  }
  const connect=document.createElement("a");
  connect.href="/api/auth/google/calendar-start";
  connect.className="wash-calendar";
  connect.textContent="Connect Google Calendar for invites";
  const homeEnergy=document.createElement("a");
  homeEnergy.href="/home-energy/";
  homeEnergy.className="wash-calendar";
  homeEnergy.textContent="Open Home Energy";
  actions.append(find,homeEnergy,connect);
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
      if(data.priceRanges)showPriceRanges(data.priceRanges);
      status.textContent=[
        !data.todayAvailable?"Today’s prices are unavailable.":"",
        !data.tomorrowAvailable?"Tomorrow’s complete prices are unavailable. Try again after your feed updates.":"",
        !data.best?"No full cycle fits in the available prices.":"",
        data.best?(inputs.extra?"Estimate includes VAT on spot and your entered per-kWh charges.":"Estimate includes VAT on spot. Add any separate per-kWh charges for a fuller estimate."):""
      ].filter(Boolean).join(" ");
      if(!data.best)return;
      const invite=document.createElement("form");
      invite.className="wash-invite";
      const label=document.createElement("label");
      label.className="wash-field";
      label.textContent="Household member’s email";
      const email=document.createElement("input");
      Object.assign(email,{type:"email",required:true,maxLength:254,autocomplete:"email"});
      label.append(email);
      const options=document.createElement("div");
      options.className="wash-options";
      invite.append(label,options);
      for(const [name,option] of [["Cheapest available",data.best],["Daytime fallback",data.fallback]]){
        if(!option)continue;
        const row=document.createElement("div");
        row.className="wash-option";
        const title=document.createElement("strong");
        title.textContent=name;
        const cost=document.createElement("strong");
        cost.className="wash-option-cost";
        cost.textContent=currency.format(option.estimatedCost);
        const end=option.endDate===option.date?option.endTime:option.endDate+" "+option.endTime;
        const time=document.createElement("span");
        time.textContent=option.date+" "+option.time+"–"+end;
        const send=document.createElement("button");
        send.type="submit";
        send.className="btn btn-ghost";
        send.value=String(option.start);
        send.textContent=isDev?"Send test invite":"Send calendar invite";
        row.append(title,cost,time,send);
        options.append(row);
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
  panel.append(heading,content);
  const prices=document.createElement("section");
  const priceTitle=document.createElement("p");
  priceTitle.className="wash-price-title";
  priceTitle.textContent="SE4 spot prices · SEK/kWh incl. VAT";
  const days=document.createElement("div");
  days.className="wash-prices";
  days.setAttribute("aria-live","polite");
  prices.append(priceTitle,days);
  content.append(prices,form,status,results);
  function showPriceRanges(ranges,emptyLabel="Prices unavailable"){
    days.replaceChildren();
    for(const [name,range] of [["Today",ranges?.today],["Tomorrow",ranges?.tomorrow]]){
      const day=document.createElement("div");
      const label=document.createElement("strong");
      label.textContent=name;
      const values=document.createElement("div");
      values.className="wash-price-values";
      if(range){
        for(const [caption,price] of [["Low",range.low],["High",range.high]]){
          const metric=document.createElement("span");
          const amount=document.createElement("strong");
          amount.textContent=currency.format(price);
          metric.append(caption,amount);
          values.append(metric);
        }
      }else{
        const unavailable=document.createElement("span");
        unavailable.textContent=emptyLabel;
        values.append(unavailable);
      }
      day.append(label,values);
      days.append(day);
    }
  }
  const handedOffPrices=homeEnergyPriceRanges(location.hash);
  showPriceRanges(handedOffPrices,"Loading prices…");
  let loadingPrices=false;
  async function loadPriceRanges(){
    if(!panel.open || loadingPrices)return;
    loadingPrices=true;
    try{
      const response=await fetch("/api/wash-options?prices=1",{cache:"no-store"});
      if(!response.ok)throw new Error("Spot prices unavailable");
      const {priceRanges}=await response.json();
      showPriceRanges(priceRanges||handedOffPrices);
    }catch{showPriceRanges(homeEnergyPriceRanges(location.hash));}
    finally{loadingPrices=false;}
  }
  panel.addEventListener("toggle",loadPriceRanges);
  {
    const alertControls=document.createElement("details");
    alertControls.className="wash-alert";
    const alertHeading=document.createElement("summary");
    alertHeading.className="wash-summary";
    alertHeading.textContent="Tomorrow’s wash alert";
    const help=document.createElement("p");
    help.className="hint";
    help.textContent="Get a push on this device when tomorrow’s prices are complete. The alert uses the cycle length, energy and charges above.";
    const alertActions=document.createElement("div");
    alertActions.className="wash-actions";
    alertControls.append(alertHeading,help,alertActions);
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
      alertActions.append(control);
    }
    content.append(alertControls);
  }
  if(fromAlert)queueMicrotask(()=>form.requestSubmit());
  return panel;
}
