const panel=document.querySelector("#smart-plug-monitor");
if(panel) {
  const $=selector=>panel.querySelector(selector);
  const number=new Intl.NumberFormat("en-SE",{maximumFractionDigits:3});
  const money=new Intl.NumberFormat("sv-SE",{style:"currency",currency:"SEK"});
  const dayFormat=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
  const formatDay=ms=>dayFormat.format(ms);
  const period=$("#smart-plug-period"), device=$("#smart-plug-device");
  const plug=$("#smart-plug-physical"),target=$("#smart-plug-target"),name=$("#smart-plug-new"),assign=$("#smart-plug-assign");
  const manageSelect=$("#smart-plug-manage-select"), plugId=$("#smart-plug-id"), plugLabel=$("#smart-plug-label"), manageSave=$("#smart-plug-manage-save");
  let days=[], plugs=[], appliances=[], serverToday="", busy=false;
  function showManageSelection(){
    const selected=plugs.find(p=>p.id===manageSelect.value);
    let next=1;
    while(plugs.some(p=>p.id==="smartplug-"+next||p.label==="SmartPlug "+next||(next===1&&p.id==="main-pc")))next++;
    plugId.value=selected?.id??"smartplug-"+next;
    plugId.readOnly=Boolean(selected);
    plugLabel.value=selected?.label??"SmartPlug "+next;
    manageSave.textContent=selected?"Save name":"Add plug";
  }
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
  function renderAssignment(){
    const current=plugs.find(p=>p.id===plug.value);
    const hasPlug=Boolean(current);
    plug.disabled=!plugs.length;
    target.disabled=!hasPlug;
    assign.disabled=!hasPlug;
    const options=[new Option("Unassigned","")];
    for(const appliance of appliances){
      const option=new Option(appliance.label,appliance.id);
      option.disabled=plugs.some(p=>p.id!==plug.value&&p.appliance===appliance.id);
      options.push(option);
    }
    options.push(new Option("Add a new appliance…","__new__"));
    target.replaceChildren(...options);
    target.value=current?.appliance??"";
    updateNewAppliance();
  }
  function updateNewAppliance(){
    const creating=target.value==="__new__";
    $("#smart-plug-new-label").hidden=!creating;
    name.required=creating;
    if(!creating)name.value="";
  }
  function renderCatalog(){
    const previous=plug.value;
    const labels=new Map(appliances.map(a=>[a.id,a.label]));
    plug.replaceChildren(...plugs.map(p=>new Option(p.label+" · "+(labels.get(p.appliance)??"Unassigned"),p.id)));
    if(plugs.some(p=>p.id===previous))plug.value=previous;
    renderAssignment();
    const managed=manageSelect.value;
    manageSelect.replaceChildren(new Option("Add new plug…",""),...plugs.map(p=>new Option(p.label,p.id)));
    if(plugs.some(p=>p.id===managed))manageSelect.value=managed;
    showManageSelection();
    $("#smart-plug-connections").replaceChildren(...plugs.map(p=>{
      const item=document.createElement("li");
      const state=p.last_ts==null?"Awaiting first report":Date.now()-p.last_ts<=30*60000?"Reporting":"No recent reports";
      item.textContent=p.label+" ("+p.id+") · "+state+(p.last_ts==null?"":" · Last report "+new Date(p.last_ts).toLocaleString("en-GB",{timeZone:"Europe/Stockholm"}));
      return item;
    }));
    if(!plugs.length)$("#smart-plug-assignment-status").textContent="Smart plugs appear here after their first Home Assistant report.";
  }
  async function load(){
    if(busy)return;
    busy=true;$("#smart-plug-status").textContent="Loading…";
    try{
      const now=Date.now(), range=Number(period.value);
      const to=formatDay(now),from=new Date(Date.parse(to)-(range-1)*86400000).toISOString().slice(0,10);
      const res=await fetch("/api/smart-plug-history?from="+from+"&to="+to,{cache:"no-store"});
      if(!res.ok)throw Error("Readings unavailable. Check your Home Energy login and deployment.");
      const data=await res.json();days=data.days;serverToday=data.today;plugs=data.plugs??[];appliances=data.appliances??[];
      const previous=device.value;
      const devices=new Map(appliances.map(a=>[a.id,a.label]));
      for(const row of days)if(!devices.has(row.device))devices.set(row.device,row.label);
      if(!devices.size)devices.set("main-pc","Main PC");
      device.replaceChildren(...[...devices].map(([value,label])=>new Option(label,value)));
      if(devices.has(previous))device.value=previous;
      $("#smart-plug-import-day").max=new Date(Date.parse(serverToday)-86400000).toISOString().slice(0,10);
      $("#smart-plug-status").textContent="";
      renderCatalog();
      render();
    }catch(error){$("#smart-plug-status").textContent=error.message;}
    finally{busy=false;}
  }
  manageSelect.addEventListener("change",showManageSelection);
  $("#smart-plug-manage").addEventListener("submit",async event=>{
    event.preventDefault();
    const status=$("#smart-plug-manage-status");
    manageSave.disabled=true;
    try{
      const res=await fetch("/api/smart-plug-manage",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:manageSelect.value?"rename":"add",id:plugId.value.trim(),label:plugLabel.value.trim()})
      });
      const result=await res.json();
      if(!res.ok)throw Error(result.error||"Unable to save plug");
      await load();
      manageSelect.value=result.id;
      showManageSelection();
      plug.value=result.id;
      renderAssignment();
      status.textContent="Plug saved.";
    }catch(error){status.textContent=error.message;}
    finally{manageSave.disabled=false;}
  });
  period.addEventListener("change",load);
  device.addEventListener("change",render);
  plug.addEventListener("change",renderAssignment);
  target.addEventListener("change",updateNewAppliance);
  $("#smart-plug-assignment").addEventListener("submit",async event=>{
    event.preventDefault();
    if(!plug.value)return;
    const status=$("#smart-plug-assignment-status");
    const body=target.value==="__new__"?{plug:plug.value,label:name.value.trim()}:
      {plug:plug.value,appliance:target.value||null};
    assign.disabled=true;
    try{
      const res=await fetch("/api/smart-plug-assignment",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
      });
      const result=await res.json();
      if(!res.ok)throw Error(result.error||"Unable to save assignment");
      await load();
      if(result.appliance&&[...device.options].some(o=>o.value===result.appliance)){
        device.value=result.appliance;
        render();
      }
      status.textContent="Assignment saved.";
    }catch(error){status.textContent=error.message;}
    finally{assign.disabled=!plug.value;}
  });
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
