import { readDashboardDetails } from "./energy-dashboard-records.js";
import { configuredDeviceInventory } from "./energy-inventory.mjs";

const monthPattern=/^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const DAY=86400000;
const stockholmHour=new Intl.DateTimeFormat("en-GB",{hour:"2-digit",hourCycle:"h23",timeZone:"Europe/Stockholm"});
const respond=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const dayBefore=(day,count)=>new Date(Date.parse(day)-count*DAY).toISOString().slice(0,10);

export function expectedIntervals(day) {
  const noon=Date.parse(day+"T12:00:00Z");
  return 96-(Number(stockholmHour.format(noon))-Number(stockholmHour.format(noon-DAY)))*4;
}

function monthDays(month) {
  const [year,number]=month.split("-").map(Number);
  const count=new Date(Date.UTC(year,number,0)).getUTCDate();
  return Array.from({length:count},(_,i)=>month+"-"+String(i+1).padStart(2,"0"));
}

export function projectSmartPlugMonth(month, history) {
  const days=monthDays(month);
  const lastDay=days.at(-1);
  const readings=history.filter(row=>row.day<=lastDay&&Number.isFinite(row.kwh)&&row.kwh>=0)
    .map(row=>({...row,intervals:row.source==="smart-life"?expectedIntervals(row.day):row.intervals}))
    .filter(row=>Number.isSafeInteger(row.intervals)&&row.intervals>0&&row.intervals<=expectedIntervals(row.day));
  if(!readings.length)return null;
  const last=readings.reduce((latest,row)=>row.day>latest?row.day:latest,"");
  const recent=readings.filter(row=>row.day>=dayBefore(last,29));
  const complete=recent.filter(row=>row.intervals===expectedIntervals(row.day));
  const sample=complete.length?complete:recent;
  const sum=(rows,key)=>rows.reduce((total,row)=>total+row[key],0);
  const sampleIntervals=sum(sample,"intervals");
  const rate=sum(sample,"kwh")/sampleIntervals;
  const monthReadings=readings.filter(row=>row.day.startsWith(month+"-"));
  const measuredKwh=sum(monthReadings,"kwh");
  const measuredIntervals=sum(monthReadings,"intervals");
  const totalIntervals=days.reduce((total,day)=>total+expectedIntervals(day),0);
  return {measuredKwh,measuredIntervals,totalIntervals,
    projectedKwh:measuredKwh+Math.max(0,totalIntervals-measuredIntervals)*rate,
    sampleIntervals,completeDays:complete.length,lastDay:last,
    fullMonth:measuredIntervals===totalIntervals};
}

async function ensureLinks(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS device_smart_plug_links (
    owner TEXT NOT NULL, device TEXT NOT NULL, appliance TEXT,
    PRIMARY KEY(owner,device), UNIQUE(owner,appliance)
  ) WITHOUT ROWID`).run();
}

async function readCatalog(db,owner) {
  const {results}=await db.prepare("SELECT id,label FROM smart_plug_appliances WHERE owner=? ORDER BY label,id").bind(owner).all();
  return results;
}

async function defaultWorkstationLink(db,owner,appliances) {
  // Seed the existing Main Workstation appliance once. An explicit unlink is a
  // saved NULL and prevents re-linking when the physical plug is moved.
  const workstation=appliances.find(a=>a.label.trim().toLowerCase()==="main workstation")
    ?? appliances.find(a=>a.label.trim().toLowerCase()==="main pc - main workstation")
    ?? appliances.find(a=>a.id==="main-pc"&&a.label.trim().toLowerCase()==="main pc");
  if(workstation)await db.prepare("INSERT OR IGNORE INTO device_smart_plug_links(owner,device,appliance) VALUES(?,'main-pc',?)")
    .bind(owner,workstation.id).run();
}

export async function deviceSmartPlugForecasts(request,db,owner,now=Date.now()) {
  if(!["GET","POST"].includes(request.method))return respond({error:"Method not allowed"},405);
  const url=new URL(request.url);
  await ensureLinks(db);
  const appliances=await readCatalog(db,owner);
  if(request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return respond({error:"Invalid origin"},403);
    const input=await request.json().catch(()=>null);
    if(!input||typeof input.device!=="string"||(input.appliance!==null&&!appliances.some(a=>a.id===input.appliance)))
      return respond({error:"Choose an existing device and smart plug appliance."},400);
    const snapshot=await readDashboardDetails(db,owner);
    if(!configuredDeviceInventory(snapshot.deviceProfiles,snapshot.deviceArchives,snapshot.deviceDetails).some(d=>d.id===input.device&&!d.measurementOnly))
      return respond({error:"Device not found."},404);
    // The unique appliance constraint prevents attributing one appliance to two rows.
    const result=await db.prepare(`INSERT INTO device_smart_plug_links(owner,device,appliance)
      SELECT ?1,?2,?3 WHERE NOT EXISTS(
        SELECT 1 FROM device_smart_plug_links WHERE owner=?1 AND appliance=?3 AND device<>?2
      ) ON CONFLICT(owner,device) DO UPDATE SET appliance=excluded.appliance
      WHERE NOT EXISTS(SELECT 1 FROM device_smart_plug_links WHERE owner=?1 AND appliance=?3 AND device<>?2)`)
      .bind(owner,input.device,input.appliance).run();
    if(!result.meta.changes)return respond({error:"This appliance is already linked to another device."},409);
    return respond({ok:true});
  }
  const month=url.searchParams.get("month");
  if(!monthPattern.test(month??""))return respond({error:"Select a valid month."},400);
  const currentLinks=await db.prepare("SELECT device,appliance FROM device_smart_plug_links WHERE owner=?").bind(owner).all();
  if(!currentLinks.results.some(link=>link.device==="main-pc"))await defaultWorkstationLink(db,owner,appliances);
  const links=(await db.prepare("SELECT device,appliance FROM device_smart_plug_links WHERE owner=? ORDER BY device").bind(owner).all()).results;
  const lastDay=monthDays(month).at(-1);
  // Retrieve the selected month's actual measurements and at most 30 days
  // around the most recent prior reading (even if the plug has since moved).
  const {results}=await db.prepare(`WITH known AS (
    SELECT l.device,d.day,d.kwh,d.intervals,'automatic' AS source
    FROM device_smart_plug_links l JOIN smart_plug_daily d ON d.owner=l.owner AND d.device=l.appliance
    WHERE l.owner=?1 AND d.day<=?2 AND d.intervals>0
      AND NOT EXISTS(SELECT 1 FROM smart_plug_imports i WHERE i.owner=d.owner AND i.device=d.device AND i.day=d.day)
    UNION ALL
    SELECT l.device,i.day,i.kwh,NULL,'smart-life' FROM device_smart_plug_links l
    JOIN smart_plug_imports i ON i.owner=l.owner AND i.device=l.appliance WHERE l.owner=?1 AND i.day<=?2
  ), latest AS (SELECT device,max(day) AS last FROM known GROUP BY device)
  SELECT k.* FROM known k JOIN latest t USING(device)
  WHERE k.day>=?3 OR k.day>=date(t.last,'-29 days')`).bind(owner,lastDay,month+"-01").all();
  const {results:assigned}=await db.prepare(`SELECT appliance,assigned_at,last_ts,last_counter,last_assignment_at
    FROM smart_plug_plugs WHERE owner=? AND appliance IS NOT NULL`).bind(owner).all();
  const forecasts=links.filter(link=>link.appliance!==null).map(link=>{
    const plug=assigned.find(entry=>entry.appliance===link.appliance);
    const measuring=Boolean(plug && plug.last_ts!==null && plug.last_counter!==null &&
      plug.last_assignment_at===plug.assigned_at && plug.last_ts>=plug.assigned_at &&
      now-plug.last_ts<=30*60000 && plug.last_ts<=now+120000);
    return {...link,label:appliances.find(a=>a.id===link.appliance)?.label??link.appliance,measuring,
      projection:projectSmartPlugMonth(month,results.filter(row=>row.device===link.device))};
  });
  return respond({month,appliances,links,forecasts});
}
