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
  const statements=[];
  for(const reading of readings) {
    const prior=await db.prepare("SELECT ts,counter,source FROM smart_plug_samples WHERE owner=? AND device=? ORDER BY ts DESC LIMIT 1").bind(owner,reading.device).first();
    if(prior?.ts>=ts) continue;
    const {kwh,quality}=interval(prior,reading,ts);
    const cost=kwh===null||rate===null?null:kwh*rate;
    statements.push(db.prepare(`INSERT INTO smart_plug_samples(owner,device,ts,day,label,counter,power,voltage,current,source,kwh,cost,quality)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(
        SELECT 1 FROM smart_plug_samples WHERE owner=? AND device=? AND ts>=?)
      ON CONFLICT(owner,device,ts) DO NOTHING`).bind(owner,reading.device,ts,day,reading.label,reading.counter,reading.power,reading.voltage,reading.current,reading.source,kwh,cost,quality,owner,reading.device,ts));
  }
  const results=statements.length?await db.batch(statements):[];
  return respond({accepted:results.reduce((n,r)=>n+(r.meta.changes>0?1:0),0),timestamp:ts});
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
    await db.prepare(`INSERT INTO smart_plug_imports(owner,device,day,kwh,label,cost,updated_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,device,day) DO UPDATE SET kwh=excluded.kwh,label=excluded.label,cost=excluded.cost,updated_at=excluded.updated_at`)
      .bind(owner,body.device,body.day,body.kwh,labelFor(body.device,body.label),cost,now).run();
    return respond({ok:true});
  }
  if(request.method!=="GET")return respond({error:"Method not allowed"},405);
  const from=url.searchParams.get("from")||dayBefore(today(now),30);
  const to=url.searchParams.get("to")||today(now);
  if(!validDay(from)||!validDay(to)||from>to||Date.parse(to)-Date.parse(from)>366*DAY)
    return respond({error:"Select a period of at most 367 days"},400);
  const {results}=await db.prepare(`SELECT d.device,d.day,d.label,d.kwh,d.cost,d.intervals,d.priced_intervals,d.gaps,d.latest_ts,'automatic' AS source
    FROM smart_plug_daily d WHERE d.owner=? AND d.day BETWEEN ? AND ?
    AND NOT EXISTS(SELECT 1 FROM smart_plug_imports i WHERE i.owner=d.owner AND i.device=d.device AND i.day=d.day)
    UNION ALL SELECT device,day,label,kwh,cost,NULL,NULL,NULL,NULL,'smart-life' FROM smart_plug_imports
    WHERE owner=? AND day BETWEEN ? AND ? ORDER BY day DESC,device`).bind(owner,from,to,owner,from,to).all();
  return respond({days:results,today:today(now),from,to});
}
export async function pruneSmartPlugs(db,now=Date.now()) {
  // Daily summaries survive deletion of interval detail.
  await db.prepare("DELETE FROM smart_plug_samples WHERE ts<?").bind(now-90*DAY).run();
  await db.prepare("DELETE FROM smart_plug_prices WHERE day<?").bind(dayBefore(today(now),90)).run();
}
