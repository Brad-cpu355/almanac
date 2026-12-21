const Q = 900000, DAY = 86400000;
const stockholm = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
export const localDay = ms => stockholm.format(ms);
const respond = (body,status=200) => Response.json(body,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const validId = id => typeof id==="string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(id);
const validDay = day => typeof day==="string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day;
const nonnegative = (n,max) => typeof n==="number" && Number.isFinite(n) && n>=0 && n<=max;
const labelFor = (id,label) => typeof label==="string" && label.trim() && label.trim().length<=80 ? label.trim() : id;
const today = now => localDay(now);
const dayBefore = (day,n) => new Date(Date.parse(day)-n*DAY).toISOString().slice(0,10);
const ownerFor = env => {
  const values = [...new Set((env.VAULT_ALLOWED_EMAILS||"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean))];
  return values.length===1 ? values[0] : null;
};
async function authorized(request,secret) {
  if(typeof secret!=="string" || secret.length<32) return false;
  const token=request.headers.get("Authorization");
  if(!token?.startsWith("Bearer ") || token.length>1024) return false;
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
  const signature=await crypto.subtle.sign("HMAC",key,enc.encode(secret));
  return crypto.subtle.verify("HMAC",key,signature,enc.encode(token.slice(7)));
}
async function smallJson(request) {
  if(!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return null;
  const reader=request.body?.getReader();
  if(!reader) return null;
  let length=0, chunks=[];
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      length+=value.byteLength;
      if(length>16000){await reader.cancel();return null;}
      chunks.push(value);
    }
    const bytes=new Uint8Array(length);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {return null;}
}
export function normalizeReading(row) {
  if(!validId(row?.device) || !["integrated","meter"].includes(row.source) ||
    ![["counter",1e9],["power",25000],["voltage",1000],["current",100]].every(([key,max])=>
      row[key]===null || nonnegative(row[key],max))) return null;
  return {device:row.device,label:labelFor(row.device,row.label),source:row.source,
    counter:row.counter,power:row.power,voltage:row.voltage,current:row.current};
}
// Only a contiguous interval with valid counters is attributed to a price slot.
// A gap/reset is unknown rather than a zero or an invented consumption value.
export function interval(previous,reading,ts) {
  if(!previous) return {kwh:null,quality:"baseline"};
  if(previous.ts!==ts-Q) return {kwh:null,quality:"gap"};
  if(previous.source!==reading.source || previous.counter===null || reading.counter===null)
    return {kwh:null,quality:"unavailable"};
  const kwh=reading.counter-previous.counter;
  if(kwh<0 || kwh>6.25) return {kwh:null,quality:"reset-or-invalid"};
  return {kwh,quality:reading.source};
}
async function prices(db,day,loadPrices) {
  const cached=await db.prepare("SELECT slots FROM smart_plug_prices WHERE day=?").bind(day).first();
  if(cached) return JSON.parse(cached.slots);
  try {
    const slots=await loadPrices(day);
    await db.prepare("INSERT OR IGNORE INTO smart_plug_prices(day,slots) VALUES(?,?)").bind(day,JSON.stringify(slots)).run();
    return slots;
  } catch {return [];}
}
async function extraCharge(db,owner) {
  const row=await db.prepare("SELECT extra FROM energy_settings WHERE owner=?").bind(owner).first();
  return row?.extra ?? 0;
}
async function plugReadingState(db,owner,plug,ts) {
  return db.prepare(`SELECT p.last_ts AS ts,p.last_counter AS counter,p.last_source AS source,
    p.last_assignment_at,h.assigned_at,h.appliance,a.label AS appliance_label
    FROM smart_plug_plugs p
    JOIN smart_plug_assignment_history h ON h.owner=p.owner AND h.plug=p.id
      AND h.assigned_at=(SELECT max(assigned_at) FROM smart_plug_assignment_history
        WHERE owner=p.owner AND plug=p.id AND assigned_at<=?)
    LEFT JOIN smart_plug_appliances a ON a.owner=p.owner AND a.id=h.appliance
    WHERE p.owner=? AND p.id=?`).bind(ts,owner,plug).first();
}
async function registerPlug(db,owner,reading) {
  const occupied=await db.prepare("SELECT id FROM smart_plug_plugs WHERE owner=? AND appliance=?")
    .bind(owner,reading.device).first();
  const appliance=occupied&&occupied.id!==reading.device?"appliance-"+crypto.randomUUID():reading.device;
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO smart_plug_appliances(owner,id,label) VALUES(?,?,?)")
      .bind(owner,appliance,reading.label),
    db.prepare("INSERT OR IGNORE INTO smart_plug_plugs(owner,id,label,appliance,assigned_at) VALUES(?,?,?,?,0)")
      .bind(owner,reading.device,reading.device==="main-pc"?"SmartPlug 1":reading.label,appliance)
  ]);
}
async function savePlugReading(db,owner,reading,ts,day,rate) {
  let state=await plugReadingState(db,owner,reading.device,ts);
  if(!state){
    await registerPlug(db,owner,reading);
    state=await plugReadingState(db,owner,reading.device,ts);
  }
  // The legacy Worker may have accepted one more sample between applying
  // the additive migration and deploying this Worker. Recover that counter
  // for an unchanged original assignment before computing a new interval.
  if(state?.assigned_at===0&&state.appliance===reading.device&&
      (state.ts===null||state.ts<ts-Q)){
    const legacy=await db.prepare("SELECT ts,counter,source FROM smart_plug_samples WHERE owner=? AND device=? ORDER BY ts DESC LIMIT 1")
      .bind(owner,reading.device).first();
    if(legacy&&(state.ts===null||legacy.ts>state.ts)){
      await db.prepare(`UPDATE smart_plug_plugs SET last_ts=?,last_counter=?,last_source=?,last_assignment_at=0
        WHERE owner=? AND id=? AND last_ts IS ? AND assigned_at=0`)
        .bind(legacy.ts,legacy.counter,legacy.source,owner,reading.device,state.ts).run();
      state=await plugReadingState(db,owner,reading.device,ts);
    }
  }
  // Compare-and-set the physical counter and the attributed reading in one
  // D1 transaction. A retried or concurrent report cannot count twice.
  for(let attempt=0;attempt<2;attempt++){
    if(!state || (state.ts!==null&&state.ts>=ts))return 0;
    const prior=state.ts===null?null:state;
    const measurement=prior&&state.last_assignment_at!==state.assigned_at
      ?{kwh:null,quality:"assignment-change"}:interval(prior,reading,ts);
    const {kwh,quality}=measurement;
    const cost=kwh===null||rate===null?null:kwh*rate;
    const statements=[];
    const assignmentGuard=`NOT EXISTS (SELECT 1 FROM smart_plug_assignment_history
      WHERE owner=? AND plug=? AND assigned_at>? AND assigned_at<=?)`;
    const guardArgs=[owner,reading.device,state.assigned_at,ts];
    if(state.appliance!==null){
      statements.push(db.prepare(`INSERT INTO smart_plug_samples(owner,device,ts,day,label,counter,power,voltage,current,source,kwh,cost,quality)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(
          SELECT 1 FROM smart_plug_plugs WHERE owner=? AND id=? AND last_ts IS ?) AND ${assignmentGuard}
        ON CONFLICT(owner,device,ts) DO NOTHING`).bind(owner,state.appliance,ts,day,state.appliance_label,
          reading.counter,reading.power,reading.voltage,reading.current,reading.source,kwh,cost,quality,
          owner,reading.device,state.ts,...guardArgs));
    }
    statements.push(db.prepare(`UPDATE smart_plug_plugs SET last_ts=?,last_counter=?,last_source=?,last_assignment_at=?
      WHERE owner=? AND id=? AND last_ts IS ? AND ${assignmentGuard}`).bind(
        ts,reading.counter,reading.source,state.assigned_at,owner,reading.device,state.ts,...guardArgs));
    const results=await db.batch(statements);
    if(results.at(-1).meta.changes>0)return 1;
    state=await plugReadingState(db,owner,reading.device,ts);
  }
  return 0;
}
export async function ingestSmartPlugs(request,env,loadPrices,now=Date.now()) {
  if(request.method!=="POST") return respond({error:"Method not allowed"},405);
  const owner=ownerFor(env);
  if(!owner || !env.SMART_PLUG_INGEST_TOKEN || env.SMART_PLUG_INGEST_TOKEN.length<32) return respond({error:"Energy collection not configured"},503);
  if(!await authorized(request,env.SMART_PLUG_INGEST_TOKEN))return respond({error:"Forbidden"},403);
  const body=await smallJson(request);
  // Accept current-quarter readings only, within two minutes of the boundary.
  // Stable timestamps make repeated submissions idempotent.
  const ts=body?.timestamp;
  if(!Number.isSafeInteger(ts)||ts%Q!==0||Math.abs(now-ts)>120000||
     !Array.isArray(body.readings)||!body.readings.length||body.readings.length>20)
    return respond({error:"Send 1–20 readings with the current 15-minute boundary (UTC epoch milliseconds)"},400);
  const readings=body.readings.map(normalizeReading);
  if(readings.some(r=>!r)||new Set(readings.map(r=>r.device)).size!==readings.length)
    return respond({error:"Invalid or duplicate device reading"},400);
  const db=env.DB, day=localDay(ts-1);
  const [slots,extra]=await Promise.all([prices(db,day,loadPrices),extraCharge(db,owner)]);
  const slot=slots.find(s=>s.start===ts-Q&&s.end===ts);
  const rate=slot?slot.rate*1.25+extra:null;
  let accepted=0;
  for(const reading of readings)accepted+=await savePlugReading(db,owner,reading,ts,day,rate);
  return respond({accepted,timestamp:ts});
}
export async function smartPlugManage(request,db,owner) {
  if(request.method!=="POST")return respond({error:"Method not allowed"},405);
  if(request.headers.get("Origin")!==new URL(request.url).origin)return respond({error:"Invalid origin"},403);
  const body=await smallJson(request);
  if(!validId(body?.id)||typeof body.label!=="string"||!body.label.trim()||body.label.trim().length>80)
    return respond({error:"Enter a stable plug ID and a name of 1–80 characters."},400);
  const label=body.label.trim();
  if(body.action==="add"){
    const result=await db.prepare("INSERT OR IGNORE INTO smart_plug_plugs(owner,id,label,appliance,assigned_at) VALUES(?,?,?,NULL,0)")
      .bind(owner,body.id,label).run();
    if(!result.meta.changes)return respond({error:"That plug ID already exists. Select it to rename it."},409);
  }else if(body.action==="rename"){
    const result=await db.prepare("UPDATE smart_plug_plugs SET label=? WHERE owner=? AND id=?")
      .bind(label,owner,body.id).run();
    if(!result.meta.changes)return respond({error:"Smart plug not found"},404);
  }else return respond({error:"Choose Add or Rename."},400);
  return respond({ok:true,id:body.id});
}

async function assignmentCatalog(db,owner) {
  const [plugs,appliances]=await Promise.all([
    db.prepare("SELECT id,label,appliance,assigned_at,last_ts FROM smart_plug_plugs WHERE owner=? ORDER BY label,id")
      .bind(owner).all(),
    db.prepare("SELECT id,label FROM smart_plug_appliances WHERE owner=? ORDER BY label,id")
      .bind(owner).all()
  ]);
  return {plugs:plugs.results,appliances:appliances.results};
}
export async function smartPlugAssignment(request,db,owner,now=Date.now()) {
  if(request.method!=="POST")return respond({error:"Method not allowed"},405);
  if(request.headers.get("Origin")!==new URL(request.url).origin)return respond({error:"Invalid origin"},403);
  const body=await smallJson(request);
  if(!validId(body?.plug))return respond({error:"Choose a smart plug"},400);
  const plug=await db.prepare("SELECT appliance FROM smart_plug_plugs WHERE owner=? AND id=?").bind(owner,body.plug).first();
  if(!plug)return respond({error:"Smart plug not found"},404);
  let appliance=body.appliance;
  const statements=[];
  if(typeof body.label==="string"){
    const label=body.label.trim();
    if(!label||label.length>80)return respond({error:"Enter an appliance name of 1–80 characters"},400);
    const existing=await db.prepare("SELECT id FROM smart_plug_appliances WHERE owner=? AND label=? COLLATE NOCASE")
      .bind(owner,label).first();
    appliance=existing?.id??"appliance-"+crypto.randomUUID();
    if(!existing)statements.push(db.prepare("INSERT INTO smart_plug_appliances(owner,id,label) VALUES(?,?,?)")
      .bind(owner,appliance,label));
  }else if(appliance!==null){
    if(!validId(appliance))return respond({error:"Choose an appliance or Unassigned"},400);
    if(!await db.prepare("SELECT id FROM smart_plug_appliances WHERE owner=? AND id=?").bind(owner,appliance).first())
      return respond({error:"Appliance not found"},404);
  }
  if(plug.appliance===appliance)return respond({ok:true,appliance});
  const occupied=await db.prepare("SELECT id FROM smart_plug_plugs WHERE owner=? AND appliance=? AND id<>?")
    .bind(owner,appliance,body.plug).first();
  if(occupied)return respond({error:"This appliance is already assigned to another smart plug"},409);
  statements.push(db.prepare(`UPDATE smart_plug_plugs SET appliance=?,assigned_at=max(?,assigned_at+1,coalesce(last_ts+1,0))
    WHERE owner=? AND id=? AND appliance IS NOT ? AND NOT EXISTS (
      SELECT 1 FROM smart_plug_plugs p WHERE p.owner=? AND p.appliance=? AND p.id<>?)`)
    .bind(appliance,now,owner,body.plug,appliance,owner,appliance,body.plug));
  const results=await db.batch(statements);
  if(!results.at(-1).meta.changes)return respond({error:"Assignment changed. Refresh and try again."},409);
  return respond({ok:true,appliance});
}
export async function smartPlugHistory(request,db,owner,loadPrices,now=Date.now()) {
  const url=new URL(request.url);
  if(request.method==="POST") {
    if(request.headers.get("Origin")!==url.origin)return respond({error:"Invalid origin"},403);
    const body=await smallJson(request);
    if(!validId(body?.device)||!validDay(body?.day)||body.day>=today(now)||!nonnegative(body.kwh,600))
      return respond({error:"Enter a device, completed Stockholm date and full-day kWh"},400);
    const slots=await prices(db,body.day,loadPrices);
    const extra=await extraCharge(db,owner);
    const cost=slots.length?body.kwh*(slots.reduce((sum,s)=>sum+s.rate,0)/slots.length*1.25+extra):null;
    await db.batch([db.prepare("INSERT OR IGNORE INTO smart_plug_appliances(owner,id,label) VALUES(?,?,?)")
      .bind(owner,body.device,labelFor(body.device,body.label)),
      db.prepare(`INSERT INTO smart_plug_imports(owner,device,day,kwh,label,cost,updated_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,device,day) DO UPDATE SET kwh=excluded.kwh,label=excluded.label,cost=excluded.cost,updated_at=excluded.updated_at`)
      .bind(owner,body.device,body.day,body.kwh,labelFor(body.device,body.label),cost,now)]);
    return respond({ok:true});
  }
  if(request.method!=="GET")return respond({error:"Method not allowed"},405);
  const from=url.searchParams.get("from")||dayBefore(today(now),30);
  const to=url.searchParams.get("to")||today(now);
  if(!validDay(from)||!validDay(to)||from>to||Date.parse(to)-Date.parse(from)>366*DAY)
    return respond({error:"Select a period of at most 367 days"},400);
  const [{results},catalog]=await Promise.all([db.prepare(`SELECT d.device,d.day,d.label,d.kwh,d.cost,d.intervals,d.priced_intervals,d.gaps,d.latest_ts,'automatic' AS source
    FROM smart_plug_daily d WHERE d.owner=? AND d.day BETWEEN ? AND ?
    AND NOT EXISTS(SELECT 1 FROM smart_plug_imports i WHERE i.owner=d.owner AND i.device=d.device AND i.day=d.day)
    UNION ALL SELECT device,day,label,kwh,cost,NULL,NULL,NULL,NULL,'smart-life' FROM smart_plug_imports
    WHERE owner=? AND day BETWEEN ? AND ? ORDER BY day DESC,device`).bind(owner,from,to,owner,from,to).all(),assignmentCatalog(db,owner)]);
  return respond({days:results,today:today(now),from,to,...catalog});
}
export async function pruneSmartPlugs(db,now=Date.now()) {
  // Daily summaries survive deletion of interval detail.
  await db.prepare("DELETE FROM smart_plug_samples WHERE ts<?").bind(now-90*DAY).run();
  await db.prepare("DELETE FROM smart_plug_prices WHERE day<?").bind(dayBefore(today(now),90)).run();
}
