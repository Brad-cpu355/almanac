export function energyChargeValue(raw){
  if(typeof raw==="string" && !raw.trim())return null;
  if(typeof raw!=="string" && typeof raw!=="number")return null;
  const value=Number(raw);
  return Number.isFinite(value) && value>=0 && value<=100 ? value : null;
}

export function connectEnergyCharges(input,{initial,remember,updated=()=>{},status}){
  let revision=0;
  let queued=0;
  let loading=false;
  let unsaved=null;
  let writes=Promise.resolve();

  const message=text=>{status.textContent=text;};
  const apply=value=>{
    if(value===null)return;
    input.value=String(value);
    remember(input.value);
    updated();
    message("Charges synced with your Almanac account.");
  };
  async function request(extra,initialize=false){
    const options={cache:"no-store"};
    if(extra!==undefined)Object.assign(options,{method:"PUT",keepalive:true,
      headers:{"Content-Type":"application/json"},body:JSON.stringify({extra,initialize})});
    const response=await fetch("/api/energy-settings",options);
    if(!response.ok)throw new Error("Charge sync unavailable");
    return energyChargeValue((await response.json()).extra);
  }
  function save(value){
    const current=revision;
    unsaved=value;
    queued++;
    message("Saving charges…");
    writes=writes.then(async()=>{
      const saved=await request(value);
      if(current===revision){
        unsaved=null;
        apply(saved);
      }
    }).catch(()=>{
      if(current===revision)message("Charges saved on this browser. Sync will retry when you return.");
    }).finally(()=>{queued--;});
  }
  async function refresh(){
    if(loading || queued || document.activeElement===input)return;
    if(unsaved!==null){save(unsaved);return;}
    loading=true;
    const current=revision;
    try{
      let shared=await request();
      if(current!==revision || document.activeElement===input)return;
      const seed=energyChargeValue(initial);
      if(shared===null && seed!==null)shared=await request(seed,true);
      if(current!==revision || document.activeElement===input)return;
      if(shared===null)message("Enter a charge to sync it with your Almanac account.");
      else apply(shared);
    }catch{
      message("Charge sync is unavailable. Showing this browser’s value.");
    }finally{loading=false;}
  }
  input.addEventListener("input",()=>{
    revision++;
    if(energyChargeValue(input.value)!==null && input.validity.valid)remember(input.value);
  });
  input.addEventListener("change",()=>{
    const value=energyChargeValue(input.value);
    if(value!==null && input.validity.valid)save(value);
  });
  window.addEventListener("focus",refresh);
  void refresh();
  return refresh;
}
