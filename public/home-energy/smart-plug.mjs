const panel=document.querySelector("#smart-plug-monitor");
if(panel) {
  const $=selector=>panel.querySelector(selector);
  const number=new Intl.NumberFormat("en-SE",{maximumFractionDigits:3});
  const money=new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK"});
  const dayFormat=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
  const formatDay=ms=>dayFormat.format(ms);
  const period=$("#smart-plug-period"), device=$("#smart-plug-device");
  let days=[], serverToday="", busy=false;
  const display=(value,formatter=number)=>value===null?"—":formatter.format(value);
  function put(row,value){const td=document.createElement("td");td.textContent=value;row.append(td);}
  function render(){
    const selected=days.filter(d=>d.device===device.value);
    const known=selected.filter(d=>d.source==="smart-life"||d.intervals>0);
    const kwh=known.reduce((sum,d)=>sum+d.kwh,0);
    const priced=known.filter(d=>d.source==="smart-life"?d.cost!==null:d.priced_intervals>0);
    const cost=priced.reduce((sum,d)=>sum+d.cost,0);
    $("#smart-plug-total").textContent=known.length?display(kwh)+" kWh":"—";
    $("#smart-plug-cost").textContent=priced.length?display(cost,money):"—";
    const latest=Math.max(0,...selected.map(d=>d.latest_ts||0));
    $("#smart-plug-last").textContent=latest?new Date(latest).toLocaleString("en-GB",{timeZone:"Europe/Stockholm"}):"No automatic readings";
    const tbody=$("#smart-plug-days");
    tbody.replaceChildren();
    for(const d of selected) {
      const row=document.createElement("tr"), imported=d.source==="smart-life";
      const full=imported||d.intervals>=expectedIntervals(d.day);
      put(row,d.day);
      put(row,imported||d.intervals>0?display(d.kwh):"—");
      put(row,imported?display(d.cost,money):d.priced_intervals?display(d.cost,money):"—");
      put(row,imported?"Imported · estimated cost":(d.day===serverToday?"Today · ":"")+
        (full?"Complete":d.intervals+" / "+expectedIntervals(d.day)+" intervals")+
        (d.gaps?" · gaps":"")+(d.priced_intervals<d.intervals?" · price missing":""));
      tbody.append(row);
    }
    $("#smart-plug-empty").hidden=selected.length>0;
    $("#smart-plug-note").textContent="Totals include only known intervals. Imported full days replace automatic data for the same date; imported costs use the daily average spot price. Costs include VAT and configured variable charges, not fixed or demand charges.";
  }
  function expectedIntervals(day) {
    // At midday Stockholm is safely on the represented local date; DST change days are 23 or 25 hours.
    const noon=Date.parse(day+"T12:00:00Z");
    const hour=ms=>Number(new Intl.DateTimeFormat("en-GB",{hour:"2-digit",hourCycle:"h23",timeZone:"Europe/Stockholm"}).format(ms));
    return 96-(hour(noon)-hour(noon-86400000))*4;
  }
  async function load(){
    if(busy)return;
    busy=true;$("#smart-plug-status").textContent="Loading…";
    try{
      const now=Date.now(), range=Number(period.value);
      const to=formatDay(now),from=new Date(Date.parse(to)-(range-1)*86400000).toISOString().slice(0,10);
      const res=await fetch("/api/smart-plug-history?from="+from+"&to="+to,{cache:"no-store"});
      if(!res.ok)throw Error("Readings unavailable. Check your Home Energy login and deployment.");
      const data=await res.json();days=data.days;serverToday=data.today;
      const previous=device.value;
      const devices=new Map([["main-pc","Main PC"]]);
      for(const row of days)if(!devices.has(row.device)||row.source==="automatic")devices.set(row.device,row.label);
      device.replaceChildren(...[...devices].map(([value,label])=>new Option(label,value)));
      if(devices.has(previous))device.value=previous;
      $("#smart-plug-import-day").max=new Date(Date.parse(serverToday)-86400000).toISOString().slice(0,10);
      $("#smart-plug-status").textContent="";
      render();
    }catch(error){$("#smart-plug-status").textContent=error.message;}
    finally{busy=false;}
  }
  period.addEventListener("change",load);
  device.addEventListener("change",render);
  $("#smart-plug-refresh").addEventListener("click",load);
  $("#smart-plug-import").addEventListener("submit",async event=>{
    event.preventDefault();
    const status=$("#smart-plug-import-status"), submit=$("#smart-plug-submit");
    submit.disabled=true;
    try{
      const res=await fetch("/api/smart-plug-history",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({device:device.value,label:device.selectedOptions[0].textContent,
          day:$("#smart-plug-import-day").value,kwh:Number($("#smart-plug-import-kwh").value)})
      });
      const result=await res.json();
      if(!res.ok)throw Error(result.error||"Unable to import reading");
      status.textContent="Saved full-day reading.";await load();
    }catch(error){status.textContent=error.message;}
    finally{submit.disabled=false;}
  });
  // Load on demand, no automatic polling or full-history scans.
  panel.addEventListener("toggle",()=>{if(panel.open&&!days.length&&!busy)load();});
  if(panel.open)load();
}
