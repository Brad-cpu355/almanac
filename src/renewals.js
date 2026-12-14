import {searchRecords,searchTerms} from "./search.js";
import {household} from "./household.js";
import { standaloneFee,vehicleDetails,extractReminders } from "./vault-reminders.js";
import { vaultAccess } from "./vault.js";
import { verifiedAccessEmail } from "./budget-access.js";
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const scope="(owner_email=? OR visibility='shared')";
const fields="visibility,name,provider,category,renewal_date,recurrence_months,cost_ore,cancellation_deadline,reminder_days,auto_renew,renewal_conditional,status,notes";
function date(v){if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw new Error("Invalid date");return v;}
function validate(b){
 const str=(v,max,required=false)=>{if(typeof v!=="string"||v.length>max||(required&&!v.trim()))throw new Error("Invalid text");return v.trim();};
 const int=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)throw new Error("Invalid number");return v;};
 const visibility=b.visibility??"private";if(!["private","shared"].includes(visibility))throw new Error("Invalid visibility");
 const renewal=date(b.renewal_date), deadline=b.cancellation_deadline==null?null:date(b.cancellation_deadline);
 if(deadline&&deadline>renewal)throw new Error("Deadline after renewal");
 const status=b.status??"active";if(!["active","review","cancelled","completed"].includes(status))throw new Error("Invalid status");
 return [visibility,str(b.name,160,true),str(b.provider??"",160),str(b.category??"Other",80,true),renewal,b.recurrence_months==null?null:int(b.recurrence_months,1,120),b.cost_ore==null?null:int(b.cost_ore,0,100000000000),deadline,int(b.reminder_days??30,0,365),b.auto_renew==null?null:int(b.auto_renew,0,1),int(b.renewal_conditional??0,0,1),status,str(b.notes??"",4000)];
}
function vehiclePrefix(kind){
 if(kind==="register_fee")return "Road traffic register fee — ";
 return kind==="inspection"?"Vehicle inspection — ":kind==="tax"?"Vehicle tax — ":null;
}
function legacyKind(row){
 // Match the case-insensitive prefix comparison used by SQLite LIKE in vehicleMatches.
 return row.category==="Vehicle" ? ["inspection","tax"].find(k=>row.name.toLowerCase().startsWith(vehiclePrefix(k).toLowerCase())) : null;
}
async function documentRegistration(db,id,kind){
 const chunks=await db.prepare("SELECT chunk_text FROM vault_chunks WHERE document_id=?").bind(id).all();
 const vehicle=vehicleDetails(chunks.results);
 if(kind==="register_fee"&&!standaloneFee(chunks.results,vehicle))return null;
 return vehicle.registration;
}
async function vehicleMatches(db,email,kind,registration){
 const prefix=vehiclePrefix(kind);
 const candidates=await db.prepare("SELECT * FROM renewals WHERE owner_email=? AND ((vehicle_registration=? AND vehicle_kind=?) OR (vehicle_registration IS NULL AND vehicle_kind IS NULL AND category='Vehicle' AND name LIKE ?)) ORDER BY vehicle_registration IS NULL,id").bind(email,registration,kind,prefix+"%").all();
 const matches=[];
 for(const {owner_email,...r} of candidates.results){
   if(!r.vehicle_registration){
     const suffix=r.name.slice(prefix.length).trim().toUpperCase();
     if(/^[A-Z]{3}\d{2}[A-Z0-9]$/.test(suffix)){
       if(suffix!==registration)continue;
     }else{
       const linked=await db.prepare("SELECT c.chunk_text FROM renewal_documents l JOIN vault_chunks c ON c.document_id=l.document_id WHERE l.renewal_id=?").bind(r.id).all();
       if(vehicleDetails(linked.results).registration!==registration)continue;
     }
   }
   matches.push(r);
 }
 return matches;
}
export async function handleRenewals(request,env){
 const allowed=new Set((env.RENEWALS_ALLOWED_EMAILS??"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 if(!allowed.size||!env.VAULT_ACCESS_ISSUER||!env.VAULT_ACCESS_AUDIENCE||!env.DB)return json({error:"Renewals not configured"},503);
 const email=(await verifiedAccessEmail(request,env.VAULT_ACCESS_ISSUER,env.VAULT_ACCESS_AUDIENCE))?.trim().toLowerCase();
 if(!email||!allowed.has(email))return json({error:"Forbidden"},403);
 const url=new URL(request.url), method=request.method;
 if(method!=="GET"&&request.headers.get("Origin")!==url.origin)return json({error:"Invalid origin"},403);
 const path=url.pathname.slice("/api/renewals".length);
 try{
 if(path==="/search"&&method==="POST"){
   const terms=await searchTerms(request);
   if(!terms)return json({error:"Enter 2–160 characters and up to 8 search terms."},400);
   return json(await searchRecords(env.DB,email,terms));
 }
 if(path.startsWith("/assets"))return await household(request,env,email,path,{json,validate,fields,date});
 if((path==="/vault-links"&&method==="GET")||(path==="/vault-review"&&method==="POST")){
   const access=await vaultAccess(request,env);
   if(access instanceof Response)return access;
   if(access!==email)return json({error:"Forbidden"},403);
   const links=await env.DB.prepare(`SELECT l.document_id,r.id,r.name,r.status,r.renewal_date,r.vehicle_registration,r.vehicle_kind
     FROM renewal_documents l JOIN renewals r ON r.id=l.renewal_id
     WHERE r.owner_email=? OR r.visibility='shared' ORDER BY r.renewal_date`).bind(email).all();
   const profiles=await env.DB.prepare(`SELECT DISTINCT a.id,a.name,a.registration,l.document_id
     FROM household_assets a JOIN (
       SELECT asset_id,document_id FROM asset_documents
       UNION SELECT o.asset_id,d.document_id FROM household_obligations o JOIN renewal_documents d ON o.renewal_id=d.renewal_id
     ) l ON l.asset_id=a.id WHERE a.owner_email=?`).bind(email).all();
   if(method==="GET")return json({links:links.results,profiles:profiles.results});
   const body=await request.json().catch(()=>null);
   if(typeof body?.documentId!=="string"||! /^[a-f0-9-]{36}$/i.test(body.documentId))return json({error:"Invalid document"},400);
   const id=body.documentId;
   const result=await extractReminders(env,id);
   if(result.error)return json(result,result.status);
   const {vehicle,suggestions,registerFee}=result;
   const proposals=[];
   if(suggestions.renewal_date)proposals.push({kind:"inspection",date:suggestions.renewal_date.value});
   if(registerFee)proposals.push({kind:"register_fee",cost:registerFee.value});
   if(vehicle.registration&&vehicle.month&&vehicle.tax>0&&vehicle.fee!==null)
     proposals.push({kind:"tax",cost:vehicle.tax+vehicle.fee});
   for(const p of proposals){
     const matches=vehicle.registration?await vehicleMatches(env.DB,email,p.kind,vehicle.registration):[];
     p.matches=matches.map(({id,name,renewal_date,cost_ore,status})=>({id,name,renewal_date,cost_ore,status}));
   }
   const assets=await env.DB.prepare("SELECT id,name,registration FROM household_assets WHERE owner_email=? ORDER BY name").bind(email).all();
   return json({result,proposals,assets:assets.results,links:links.results.filter(l=>l.document_id===id),
     profiles:profiles.results.filter(l=>l.document_id===id)});
 }
 if(path===""&&method==="GET"){
 const {results}=await env.DB.prepare("SELECT * FROM renewals WHERE "+scope+" ORDER BY renewal_date,id").bind(email).all();
 return json({renewals:results.map(({owner_email,...r})=>({...r,is_owner:owner_email===email}))});
 }
 if(path==="/vehicle-match"&&method==="POST"){
 const vaultEmail=await vaultAccess(request,env);if(vaultEmail instanceof Response)return vaultEmail;
 if(vaultEmail!==email)return json({error:"Forbidden"},403);
 const b=await request.json();
 const prefix=vehiclePrefix(b.kind);
 if(!prefix)return json({error:"Invalid obligation"},400);
 const doc=await env.DB.prepare("SELECT id FROM vault_documents WHERE id=? AND status='ready'").bind(b.document_id).first();
 if(!doc)return json({error:"Document unavailable"},404);
 const registration=await documentRegistration(env.DB,doc.id,b.kind);
 const matches=registration?await vehicleMatches(env.DB,email,b.kind,registration):[];
 return json({matches});
 }
 if(path===""&&method==="POST"){
 let values,b;try{b=await request.json();values=validate(b);}catch(e){return json({error:e.message},400);}
 const id=crypto.randomUUID(),now=new Date().toISOString();
 const insert=env.DB.prepare("INSERT INTO renewals (id,owner_email,"+fields+",created_at,updated_at) VALUES ("+Array(17).fill("?").join(",")+")").bind(id,email,...values,now,now);
 if(b.document_id!=null){
 if(typeof b.document_id!=="string"||! /^[0-9a-f-]{36}$/i.test(b.document_id))return json({error:"Invalid document"},400);
 const vaultEmail=await vaultAccess(request,env);if(vaultEmail instanceof Response)return vaultEmail;
 if(vaultEmail!==email)return json({error:"Forbidden"},403);
 const doc=await env.DB.prepare("SELECT id FROM vault_documents WHERE id=? AND status!='deleting'").bind(b.document_id).first();
 if(!doc)return json({error:"Document unavailable"},404);
 const kind=b.vehicle_kind??legacyKind(b);
 if(kind!=null&&!vehiclePrefix(kind))return json({error:"Invalid obligation"},400);
 const registration=kind?await documentRegistration(env.DB,doc.id,kind):null;
 if(kind==="register_fee"&&!registration)return json({error:"No separate register fee found for this vehicle"},409);
 if(registration&&(await vehicleMatches(env.DB,email,kind,registration)).length)
   return json({error:"A matching vehicle obligation already exists. Review the existing reminder."},409);
 const guarded=env.DB.prepare("INSERT INTO renewals (id,owner_email,"+fields+",created_at,updated_at,vehicle_registration,vehicle_kind) SELECT "+Array(19).fill("?").join(",")+" WHERE NOT EXISTS (SELECT 1 FROM renewals r JOIN renewal_documents l ON l.renewal_id=r.id WHERE l.document_id=? AND r.owner_email=? AND r.category=? AND r.renewal_date=? AND r.name=? AND (r.vehicle_kind IS NULL OR ? IS NULL OR r.vehicle_kind=?)) ON CONFLICT DO NOTHING").bind(id,email,...values,now,now,registration,registration?kind:null,b.document_id,email,values[3],values[4],values[1],kind??null,kind??null);
 const results=await env.DB.batch([guarded,env.DB.prepare("INSERT INTO renewal_documents (renewal_id,document_id,linked_at) SELECT id,?,? FROM renewals WHERE id=?").bind(b.document_id,now,id)]);
 if(!results[0].meta.changes)return json({error:"A matching vehicle obligation or document reminder already exists. Edit the existing agreement instead."},409);
 }else await insert.run();
 return json({id},201);
 }
 const links=path.match(/^\/([0-9a-f-]{36})\/documents(?:\/([0-9a-f-]{36}))?$/i);
 if(links){
 const vaultEmail=await vaultAccess(request,env);
 if(vaultEmail instanceof Response)return vaultEmail;
 if(vaultEmail!==email)return json({error:"Forbidden"},403);
 const [,id,doc]=links;
 if(method==="GET"&&!doc){
 const renewal=await env.DB.prepare("SELECT id FROM renewals WHERE id=? AND "+scope).bind(id,email).first();
 if(!renewal)return json({error:"Not found"},404);
 const {results}=await env.DB.prepare("SELECT d.id,d.title FROM renewal_documents l JOIN vault_documents d ON d.id=l.document_id WHERE l.renewal_id=? AND d.status!='deleting' ORDER BY d.title").bind(id).all();
 return json({documents:results});
 }
 if(!doc||!["PUT","DELETE"].includes(method))return json({error:"Method not allowed"},405);
 const renewal=await env.DB.prepare("SELECT id FROM renewals WHERE id=? AND owner_email=?").bind(id,email).first();
 if(!renewal)return json({error:"Not found"},404);
 if(method==="PUT"){
 const result=await env.DB.prepare("INSERT OR IGNORE INTO renewal_documents (renewal_id,document_id,linked_at) SELECT r.id,d.id,? FROM renewals r CROSS JOIN vault_documents d WHERE r.id=? AND r.owner_email=? AND d.id=? AND d.status!='deleting'").bind(new Date().toISOString(),id,email,doc).run();
 if(!result.meta.changes){
 const existing=await env.DB.prepare("SELECT l.document_id FROM renewal_documents l JOIN renewals r ON r.id=l.renewal_id JOIN vault_documents d ON d.id=l.document_id WHERE r.id=? AND r.owner_email=? AND d.id=? AND d.status!='deleting'").bind(id,email,doc).first();
 if(!existing)return json({error:"Not found"},404);
 }
 }else await env.DB.prepare("DELETE FROM renewal_documents WHERE renewal_id=? AND document_id=? AND EXISTS (SELECT 1 FROM renewals WHERE id=? AND owner_email=?)").bind(id,doc,id,email).run();
 return json({ok:true});
 }
 const match=path.match(/^\/([0-9a-f-]{36})(\/history|\/decision)?$/i);
 if(!match)return json({error:"Not found"},404);
 const id=match[1];
 if(match[2]==="/history"&&method==="GET"){
 const {results}=await env.DB.prepare(`SELECT h.id,h.action,h.previous_renewal_date,h.previous_cost_ore,h.recorded_at,h.notes FROM (
 SELECT id,renewal_id,action,previous_renewal_date,previous_cost_ore,recorded_at,notes FROM renewal_history
 UNION ALL SELECT id,renewal_id,'document_update',previous_renewal_date,previous_cost_ore,recorded_at,notes FROM renewal_document_updates
 ) h JOIN renewals r ON r.id=h.renewal_id WHERE r.id=? AND (r.owner_email=? OR r.visibility='shared') ORDER BY h.recorded_at DESC,h.id`).bind(id,email).all();
 return json({history:results});
 }
 if(match[2]==="/decision"&&method==="POST"){
 let b;try{b=await request.json();if(!b||!["renewed","cancelled","completed"].includes(b.action)||typeof (b.notes??"")!=="string"||(b.notes??"").length>4000)throw new Error();}catch{return json({error:"Invalid decision"},400);}
 const old=await env.DB.prepare("SELECT * FROM renewals WHERE id=? AND owner_email=?").bind(id,email).first();
 if(!old)return json({error:"Not found"},404);
 if(!["active","review"].includes(old.status))return json({error:"Agreement is closed"},409);
 if(b.expected_updated_at!==old.updated_at)return json({error:"Agreement changed; refresh and retry"},409);
 let values;
 try{
 const next={...old,status:b.action==="renewed"?"active":b.action==="cancelled"?"cancelled":"completed"};
 if(b.action==="renewed"){
 if(!old.recurrence_months&&!b.renewal_date)throw new Error("Next renewal date required");
 if(b.renewal_date)next.renewal_date=date(b.renewal_date);
 else {
 const [y,m,d]=old.renewal_date.split("-").map(Number);
 const target=new Date(Date.UTC(y,m-1+old.recurrence_months,1));
 const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
 target.setUTCDate(Math.min(d,last));next.renewal_date=date(target.toISOString().slice(0,10));
 }
 if(next.renewal_date<=old.renewal_date)throw new Error("Next date must be later");
 next.cancellation_deadline=b.cancellation_deadline??null;
 if(Object.hasOwn(b,"cost_ore"))next.cost_ore=b.cost_ore;
 }
 values=validate(next);
 }catch(e){return json({error:e.message},400);}
 const now=new Date(Math.max(Date.now(),Date.parse(old.updated_at)+1)).toISOString(), historyId=crypto.randomUUID();
 const results=await env.DB.batch([
 env.DB.prepare("INSERT INTO renewal_history (id,renewal_id,actor_email,action,previous_renewal_date,previous_cost_ore,recorded_at,notes) SELECT ?,id,owner_email,?,renewal_date,cost_ore,?,? FROM renewals WHERE id=? AND owner_email=? AND updated_at=? AND status IN ('active','review')").bind(historyId,b.action,now,b.notes??"",id,email,old.updated_at),
 env.DB.prepare("UPDATE renewals SET "+fields.split(",").map(f=>f+"=?").join(",")+",updated_at=? WHERE id=? AND owner_email=? AND updated_at=? AND EXISTS (SELECT 1 FROM renewal_history WHERE id=?)").bind(...values,now,id,email,old.updated_at,historyId)
 ]);
 return results[1].meta.changes?json({ok:true}):json({error:"Agreement changed; refresh and retry"},409);
 }
 if(match[2])return json({error:"Method not allowed"},405);
 if(method==="PUT"){
 let values,b;try{b=await request.json();values=validate(b);}catch(e){return json({error:e.message},400);}
 if(b.document_id){
 const vaultEmail=await vaultAccess(request,env);if(vaultEmail instanceof Response)return vaultEmail;
 if(vaultEmail!==email)return json({error:"Forbidden"},403);
 const doc=await env.DB.prepare("SELECT id FROM vault_documents WHERE id=? AND status='ready'").bind(b.document_id).first();
 if(!doc)return json({error:"Document unavailable"},404);
 const old=await env.DB.prepare("SELECT * FROM renewals WHERE id=? AND owner_email=?").bind(id,email).first();
 if(!old)return json({error:"Not found"},404);
 if(old.updated_at!==b.expected_updated_at)return json({error:"Agreement changed; refresh and retry"},409);
 const kind=old.vehicle_kind??legacyKind(old)??null;
 if(b.vehicle_kind!=null&&kind!==b.vehicle_kind)return json({error:"Vehicle obligation does not match"},409);
 const registration=kind?await documentRegistration(env.DB,doc.id,kind):null;
 if(kind){
   const matches=registration?await vehicleMatches(env.DB,email,kind,registration):[];
   if(!matches.some(r=>r.id===id)||matches.some(r=>r.id!==id&&r.vehicle_registration))
     return json({error:"Document does not match this vehicle obligation"},409);
 }
 const now=new Date(Math.max(Date.now(),Date.parse(old.updated_at)+1)).toISOString();
 const updateId=crypto.randomUUID();
 const results=await env.DB.batch([
 env.DB.prepare("INSERT INTO renewal_document_updates (id,renewal_id,previous_renewal_date,previous_cost_ore,recorded_at,notes) SELECT ?,id,renewal_date,cost_ore,?,? FROM renewals WHERE id=? AND owner_email=? AND updated_at=? AND EXISTS (SELECT 1 FROM vault_documents WHERE id=? AND status='ready') AND NOT EXISTS (SELECT 1 FROM renewals WHERE owner_email=? AND vehicle_registration=? AND vehicle_kind=? AND id<>?)").bind(updateId,now,"Updated from a supporting document",id,email,old.updated_at,doc.id,email,registration,kind,id),
 env.DB.prepare("UPDATE renewals SET "+fields.split(",").map(f=>f+"=?").join(",")+",vehicle_registration=?,vehicle_kind=?,updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM renewal_document_updates WHERE id=?)").bind(...values,registration,kind,now,id,updateId),
 env.DB.prepare("INSERT OR IGNORE INTO renewal_documents (renewal_id,document_id,linked_at) SELECT renewal_id,?,? FROM renewal_document_updates WHERE id=?").bind(doc.id,now,updateId)
 ]);
 return results[0].meta.changes?json({ok:true}):json({error:"Agreement changed; refresh and retry"},409);
 }
 const result=await env.DB.prepare("UPDATE renewals SET "+fields.split(",").map(f=>f+"=?").join(",")+",updated_at=? WHERE id=? AND owner_email=?").bind(...values,new Date().toISOString(),id,email).run();
 return result.meta.changes?json({ok:true}):json({error:"Not found"},404);
 }
 if(method==="DELETE"){
 const result=await env.DB.prepare("DELETE FROM renewals WHERE id=? AND owner_email=?").bind(id,email).run();
 return result.meta.changes?json({ok:true}):json({error:"Not found"},404);
 }
 return json({error:"Method not allowed"},405);
 }catch(e){console.error("Renewals API failure",e);return json({error:"Renewals unavailable"},500);}
}
