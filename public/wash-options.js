export function createWashOptions(){
  const panel=document.createElement("details");
  panel.id="home-wash-options";
  panel.className="home-panel";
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
  const minutes=input("Cycle minutes","number","120","15","720","1");
  const kwh=input("Estimated kWh","number","1","0.01","20","0.01");
  const find=document.createElement("button");
  find.className="btn btn-ghost";
  find.textContent="Find wash times";
  form.append(find);
  const results=document.createElement("div");
  const status=document.createElement("p");
  status.className="hint";
  status.setAttribute("role","status");
  const connect=document.createElement("a");
  connect.href="/api/auth/google/calendar-start";
  connect.textContent="Connect Google Calendar for invites";
  const currency=new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK"});
  form.onsubmit=async event=>{
    event.preventDefault();
    results.replaceChildren();
    find.disabled=true;
    status.textContent="Checking SE4 prices…";
    const inputs={minutes:Number(minutes.value),kwh:Number(kwh.value)};
    try{
      const response=await fetch("/api/wash-options?"+new URLSearchParams(inputs),{cache:"no-store"});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error);
      status.textContent=[
        !data.todayAvailable?"Today’s prices are unavailable.":"",
        !data.tomorrowAvailable?"Tomorrow’s complete prices are unavailable. Try again after your feed updates.":"",
        !data.best?"No full cycle fits in the available prices.":"",
        data.best?"Estimated spot cost only. Grid charges, taxes and supplier fees are excluded.":""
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
        row.textContent=name+" · "+option.date+" "+option.time+"–"+end+" · "+currency.format(option.spotCost);
        const send=document.createElement("button");
        send.type="submit";
        send.className="btn btn-ghost";
        send.value=String(option.start);
        send.textContent="Send test invite";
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
          status.textContent="Google Calendar accepted the Dev test invite. Check both calendars.";
        }catch(error){status.textContent=error.message;}
        finally{buttons.forEach(button=>button.disabled=false);}
      };
      results.append(invite);
    }catch(error){status.textContent=error.message;}
    finally{find.disabled=false;}
  };
  panel.append(heading,form,connect,status,results);
  return panel;
}
