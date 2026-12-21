import { ensureDashboardRecords, readDashboardDetails, saveDashboardRecord } from "./energy-dashboard-records.js";
import { elpatronReading, elpatronPeriods } from "./elpatron-periods.mjs";
import { smhiAverage } from "./elpatron-weather.mjs";
import { householdReading } from "../public/home-energy/eon-household.mjs";
import { configuredDeviceInventory, deviceArchive, deviceDetails, deviceEstimate, deviceProfileMonth } from "./energy-inventory.mjs";

const respond=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const configuredInventory = snapshot => configuredDeviceInventory(snapshot.deviceProfiles, snapshot.deviceArchives, snapshot.deviceDetails);

async function saveDeviceManagement(db,owner,input,now) {
  const snapshot = await readDashboardDetails(db,owner);
  const existing = configuredInventory(snapshot).find(device => device.id === input.id);
  let record, month;
  if (input.operation === "device-details") {
    if (input.id === "") {
      const [year, monthNumber] = String(input.startMonth ?? "").split("-").map(Number);
      const days = new Date(Date.UTC(year,monthNumber,0)).getUTCDate();
      if (!Number.isFinite(input.kwh) || input.kwh < 0 || !Number.isFinite(days))
        return respond({error:"Enter the estimated kWh for the starting month."},400);
      record = deviceDetails({ id: "custom-"+crypto.randomUUID(), name: input.name, description: input.description,
        startMonth: input.startMonth, dailyKwh: input.kwh / days });
    } else {
      if (!existing) return respond({error:"Device not found."},404);
      const previous = snapshot.deviceDetails.find(device => device.id === input.id);
      record = deviceDetails({ ...previous, id: input.id, name: input.name, description: input.description });
    }
    month = deviceProfileMonth;
    if (!record) return respond({error:"Enter a device name, description and valid starting month."},400);
  } else {
    if (!existing) return respond({error:"Device not found."},404);
    record = deviceArchive({ device: input.id, month: input.month, archived: input.archived });
    if (!record || (existing.startMonth && record.month < existing.startMonth))
      return respond({error:"Choose an effective month on or after the device's starting month."},400);
    month = record.month;
  }
  const saved = await saveDashboardRecord(db,owner,{...record,month,operation:input.operation,issuedAt:now});
  if (!saved?.saved) return respond({error:"A newer device change is already saved. Refresh and try again."},409);
  return respond({device:record.id ?? record.device, inventory:configuredInventory(await readDashboardDetails(db,owner))});
}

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
  if(input?.operation==="device-details" || input?.operation==="device-archive")
    return saveDeviceManagement(db,owner,input,now);
  if(input?.operation==="device-estimate"){
    const estimate=deviceEstimate(input);
    if(!estimate)return respond({error:"Choose a device, month and non-negative kWh estimate."},400);
    const snapshot=await readDashboardDetails(db,owner);
    const device=configuredInventory(snapshot).find(device=>device.id===estimate.device);
    if(!device||device.measurementOnly)return respond({error:"This device does not support estimates."},400);
    const result=await saveDashboardRecord(db,owner,{...estimate,operation:"device-estimate",issuedAt:now});
    if(!result?.saved)return respond({error:"A newer estimate is already saved. Refresh and try again."},409);
    return respond({estimate});
  }
  if(input?.operation==="eon-household") {
    const reading = householdReading(input);
    const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
    if (!reading || reading.date > today || (reading.date === today && reading.quality === "meter")) return respond({error:"Enter a valid daily reading. Today's reading must be provisional."},400);
    const result = await saveDashboardRecord(db,owner,{...reading,operation:"eon-household",issuedAt:now});
    if (!result?.saved) return respond({error:"A newer reading is already saved. Refresh and retry."},409);
    return respond({reading});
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
