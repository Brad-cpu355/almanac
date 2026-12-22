import { vaultAccess } from "./vault.js";

export const energyProjectPath = "/projects/energy-efficiency/";
const priorities = ["very-high", "high", "medium", "low"];
const statuses = ["planned", "in-progress", "blocked", "done"];
const categories = ["Heating", "Hot water", "Appliances", "House efficiency", "Electricity costs", "Monitoring"];
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const respond = (body,status=200) => Response.json(body,{status,headers});

export async function ensureEnergyProject(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS energy_efficiency_actions (
    owner TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL,
    priority TEXT NOT NULL, target_date TEXT NOT NULL, status TEXT NOT NULL,
    details TEXT NOT NULL, estimated_savings TEXT NOT NULL, verified_savings TEXT NOT NULL,
    updated_at INTEGER NOT NULL, PRIMARY KEY(owner,id)
  )`).run();
}

export async function readEnergyProject(db,owner) {
  await ensureEnergyProject(db);
  const {results} = await db.prepare(`SELECT id,title,category,priority,target_date AS targetDate,status,details,
    estimated_savings AS estimatedSavings,verified_savings AS verifiedSavings,updated_at AS updatedAt
    FROM energy_efficiency_actions WHERE owner=? ORDER BY status='done',
    CASE priority WHEN 'very-high' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,target_date,title`).bind(owner).all();
  return results;
}

function validDate(value) {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}

export async function saveEnergyAction(db,owner,input,now=Date.now()) {
  const {id,title,category,priority,targetDate,status,details="",estimatedSavings="",verifiedSavings="",updatedAt}=input??{};
  if(typeof title!=="string"||!title.trim()||title.length>160||!categories.includes(category)||!priorities.includes(priority)||!statuses.includes(status)||!validDate(targetDate)||
   ![details,estimatedSavings,verifiedSavings].every(value=>typeof value==="string"&&value.length<=2000)||
   (id!==null&&id!==undefined&&(typeof id!=="string"||!/^[a-z0-9-]{1,80}$/.test(id)||!Number.isSafeInteger(updatedAt))))
    return respond({error:"Enter a title, valid target date, priority and status."},400);
  await ensureEnergyProject(db);
  const actionId=id??crypto.randomUUID();
  if(id) {
    const changed=await db.prepare(`UPDATE energy_efficiency_actions SET title=?,category=?,priority=?,target_date=?,status=?,details=?,estimated_savings=?,verified_savings=?,updated_at=?
      WHERE owner=? AND id=? AND updated_at=?`).bind(title.trim(),category,priority,targetDate,status,details,estimatedSavings,verifiedSavings,Math.max(now,updatedAt+1),owner,id,updatedAt).run();
    if(!changed.meta.changes)return respond({error:"This action changed. Refresh the project and try again."},409);
  } else {
    await db.prepare(`INSERT INTO energy_efficiency_actions (owner,id,title,category,priority,target_date,status,details,estimated_savings,verified_savings,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(owner,actionId,title.trim(),category,priority,targetDate,status,details,estimatedSavings,verifiedSavings,now).run();
  }
  return respond({actions:await readEnergyProject(db,owner)});
}

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Energy Efficiency · Almanac</title><link rel="stylesheet" href="/energy-efficiency-project.css?v=1"><script type="module" src="/energy-efficiency-project.mjs?v=1"></script></head>
<body><main><nav aria-label="Project navigation"><a href="/">← Almanac</a><a href="/home-energy/analysis/">Home Energy analysis ↗</a></nav>
<header><div><h1>Energy Efficiency</h1><p>Household energy reduction and cost savings · 2027</p></div><button id="add-action" type="button">Add action</button></header>
<section class="project-overview"><div><h2>2027 target</h2><strong>10% lower electricity use</strong><p>Compare like-for-like weather and months. Confirm the full 2026 baseline at year end.</p></div><div><h2>Progress</h2><strong id="progress">Loading…</strong><progress id="progress-bar" max="1" value="0"></progress></div></section>
<div class="project-toolbar"><h2>Actions</h2><label>Show <select id="filter"><option value="open">Open actions</option><option value="all">All actions</option><option value="done">Completed actions</option></select></label></div>
<p id="status" role="status">Loading project…</p><div class="project-actions" id="actions"></div>
<p class="footnote">Estimates use the dashboard's January–November 2026 average variable rate of 2.41 kr/kWh unless otherwise stated. Savings from overlapping actions must not be added together.</p>
<dialog id="action-dialog"><form id="action-form"><h2 id="dialog-title">Edit action</h2>
<label>Action<input name="title" required maxlength="160"></label>
<div class="form-grid"><label>Workstream<select name="category">${categories.map(value=>`<option>${value}</option>`).join("")}</select></label><label>Priority<select name="priority"><option value="very-high">Very high</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
<label>Target date<input type="date" name="targetDate" required></label><label>Status<select name="status"><option value="planned">Planned</option><option value="in-progress">In progress</option><option value="blocked">Blocked</option><option value="done">Completed</option></select></label></div>
<label>Action details<textarea name="details" rows="3" maxlength="2000"></textarea></label><label>Estimated savings<textarea name="estimatedSavings" rows="2" maxlength="2000"></textarea></label><label>Verified savings<textarea name="verifiedSavings" rows="2" maxlength="2000"></textarea></label>
<p id="form-status" role="status"></p><div class="dialog-buttons"><button type="button" class="secondary" id="cancel-action">Cancel</button><button type="submit">Save action</button></div></form></dialog>
</main></body></html>`;

export async function energyEfficiencyProject(request,env) {
  const owner=await vaultAccess(request,env);
  if(typeof owner!=="string") return owner;
  const url=new URL(request.url);
  if(url.pathname==="/api/energy-efficiency-project"){
    if(request.method==="GET")return respond({actions:await readEnergyProject(env.DB,owner)});
    if(request.method!=="POST")return respond({error:"Method not allowed"},405);
    if(request.headers.get("Origin")!==url.origin)return respond({error:"Invalid origin"},403);
    return saveEnergyAction(env.DB,owner,await request.json().catch(()=>null));
  }
  if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers});
  return new Response(request.method==="HEAD"?null:page,{headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
}
