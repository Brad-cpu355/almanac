import { ensureDashboardRecords, readDashboardDetails, saveDashboardRecord } from "./energy-dashboard-records.js";
import { elpatronReading, elpatronPeriods } from "./elpatron-periods.mjs";
import { smhiAverage } from "./elpatron-weather.mjs";
import { configuredDeviceInventory, deviceEstimate } from "./energy-inventory.mjs";

const respond=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});

export async function energyDashboardEdit(request,db,owner,now=Date.now(),weather=smhiAverage) {
  if(request.method!=="POST")return respond({error:"Method not allowed"},405);
  if(request.headers.get("Origin")!==new URL(request.url).origin)return respond({error:"Invalid origin"},403);
  const input=await request.json().catch(()=>null);
  if(input?.operation==="insights"){
    if(typeof input.notes!=="string"||input.notes.length>16000)return respond({error:"Enter up to 16,000 characters."},400);
    await ensureDashboardRecords(db);
    await db.prepare("INSERT INTO energy_insight_notes(owner,notes) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET notes=excluded.notes")
      .bind(owner,input.notes).run();
    return respond({notes:input.notes});
  }
  if(input?.operation==="device-estimate"){
    const estimate=deviceEstimate(input);
    if(!estimate)return respond({error:"Choose a device, month and non-negative kWh estimate."},400);
    const snapshot=await readDashboardDetails(db,owner);
    const device=configuredDeviceInventory(snapshot.deviceProfiles,snapshot.deviceArchives).find(device=>device.id===estimate.device);
    if(!device||device.measurementOnly)return respond({error:"This device does not support estimates."},400);
    const result=await saveDashboardRecord(db,owner,{...estimate,operation:"device-estimate",issuedAt:now});
    if(!result?.saved)return respond({error:"A newer estimate is already saved. Refresh and try again."},409);
    return respond({estimate});
  }
  if(input?.operation!=="elpatron")return respond({error:"Unknown dashboard operation"},400);
  const preliminary=elpatronReading({...input,outdoor:input.outdoor??0});
  if(!preliminary||preliminary.end>now)return respond({error:"Enter a completed measurement period with valid temperatures and electricity usage."},400);
  const snapshot=await readDashboardDetails(db,owner);
  const periods=elpatronPeriods(snapshot.elpatronPeriods);
  if(periods.some(period=>period.id!==preliminary.id&&period.start<preliminary.end&&preliminary.start<period.end))
    return respond({error:"This interval overlaps an existing period. Select it to edit the existing measurement."},409);
  const existing=periods.find(period=>period.id===preliminary.id);
  let observations;
  try {
    if(input.outdoor===null)observations=await weather(preliminary.start,preliminary.end);
    else if(existing?.outdoor===input.outdoor&&existing.end===preliminary.end)
      observations={outdoor:existing.outdoor,source:existing.source,tailMinutes:existing.tailMinutes};
    else observations={outdoor:input.outdoor,source:"Entered average",tailMinutes:0};
  }catch(error){return respond({error:error.message},400);}
  const reading=elpatronReading({...preliminary,...observations});
  if(!reading)return respond({error:"Outdoor average is invalid."},400);
  const result=await saveDashboardRecord(db,owner,{...reading,operation:"elpatron",issuedAt:now});
  if(!result?.saved)return respond({error:"A newer or overlapping measurement is already saved. Refresh and try again."},409);
  return respond({period:reading});
}
