import {vaultAccess} from "./vault.js";

const kinds=["Vehicle","Home","Pet","Appliance","Family member","Other"];
const valid=(s,max)=>typeof s==="string"&&s.trim()&&s.length<=max;
export async function household(request,env,email,path,{json,validate,fields,date}){
 const db=env.DB, method=request.method;
 const query=(sql,...args)=>db.prepare(sql).bind(...args);
 const rows=async(sql,...args)=>(await query(sql,...args).all()).results;
 const error=(message="Not found",code=404)=>json({error:message},code);
 const match=path.match(/^\/assets(?:\/([a-f0-9]{32})(?:\/(documents|reminders|expenses)(?:\/([a-f0-9-]{36}))?)?)?$/);
 if(!match)return error();
 const [,id,section,target]=match;
 const asset=id&&await query("SELECT id,name,kind,registration,notes FROM household_assets WHERE id=? AND owner_email=?",id,email).first();
 if(id&&!asset)return error();
 if(method==="GET"&&!section){
   if(!id){
     const assets=await rows(`SELECT a.id,a.kind,a.name,a.registration,
      count(r.id) AS active_count,min(coalesce(r.cancellation_deadline,r.renewal_date)) AS next_date
      FROM household_assets a LEFT JOIN household_obligations o ON o.asset_id=a.id
      LEFT JOIN renewals r ON r.id=o.renewal_id AND r.status IN ('active','review')
      WHERE a.owner_email=? GROUP BY a.id ORDER BY a.kind,a.name COLLATE NOCASE`,email);
     return json({assets});
   }
   const reminders=await rows(`SELECT r.id,r.name,r.status,r.vehicle_kind,r.vehicle_registration,r.renewal_date,
    r.cancellation_deadline,r.cost_ore,r.recurrence_months,r.reminder_days
    FROM household_obligations o JOIN renewals r ON r.id=o.renewal_id WHERE o.asset_id=?
    ORDER BY coalesce(r.cancellation_deadline,r.renewal_date)`,id);
   const available=await rows(`SELECT id,name,renewal_date FROM renewals WHERE owner_email=?
     AND vehicle_registration IS NULL AND status IN ('active','review')
     AND NOT EXISTS(SELECT 1 FROM asset_reminders WHERE renewal_id=renewals.id) ORDER BY name`,email);
   const expenses=await rows("SELECT id,description,spent_on,cost_ore FROM asset_expenses WHERE asset_id=? ORDER BY spent_on DESC",id);
   const history=await rows(`SELECT r.name,h.action,h.previous_renewal_date,h.previous_cost_ore,h.recorded_at,h.notes
     FROM household_obligations o JOIN renewals r ON r.id=o.renewal_id JOIN (
      SELECT renewal_id,action,previous_renewal_date,previous_cost_ore,recorded_at,notes FROM renewal_history
      UNION ALL SELECT renewal_id,'document_update',previous_renewal_date,previous_cost_ore,recorded_at,notes FROM renewal_document_updates
     ) h ON h.renewal_id=r.id WHERE o.asset_id=? ORDER BY h.recorded_at DESC`,id);
   const documents=await vaultAccess(request,env)===email?await rows(`SELECT d.id,d.title,
     EXISTS(SELECT 1 FROM asset_documents WHERE asset_id=? AND document_id=d.id) AS direct,
     EXISTS(SELECT 1 FROM renewal_documents l JOIN household_obligations o ON o.renewal_id=l.renewal_id
       WHERE o.asset_id=? AND l.document_id=d.id) AS supporting
     FROM vault_documents d WHERE d.status!='deleting' ORDER BY d.title COLLATE NOCASE`,id,id):null;
   return json({asset,reminders,available,expenses,history,documents});
 }
 if(section==="documents"&&await vaultAccess(request,env)!==email)return error("Vault access required",403);
 if(method==="DELETE"){
   if(!section){
     const result=await query(`DELETE FROM household_assets WHERE id=? AND owner_email=?
       AND NOT EXISTS(SELECT 1 FROM household_obligations WHERE asset_id=?)
       AND NOT EXISTS(SELECT 1 FROM asset_expenses WHERE asset_id=?)
       AND NOT EXISTS(SELECT 1 FROM asset_documents WHERE asset_id=?)`,id,email,id,id,id).run();
     return result.meta.changes?json({ok:true}):error("Only empty profiles can be removed.",409);
   }
   if(!target)return error();
   const where={documents:"asset_documents WHERE document_id=?",reminders:"asset_reminders WHERE renewal_id=?",expenses:"asset_expenses WHERE id=?"};
   const result=await query("DELETE FROM "+where[section]+" AND asset_id=?",target,id).run();
   return result.meta.changes?json({ok:true}):error();
 }
 if(target&&method==="PUT"&&section!=="expenses"){
   const result=section==="documents"
     ?await query("INSERT OR IGNORE INTO asset_documents SELECT ?,id FROM vault_documents WHERE id=? AND status!='deleting'",id,target).run()
     :await query("INSERT OR IGNORE INTO asset_reminders SELECT ?,id FROM renewals WHERE id=? AND owner_email=? AND vehicle_registration IS NULL",id,target,email).run();
   return result.meta.changes?json({ok:true}):error("Unavailable or already linked.",409);
 }
 if(target||!["POST","PUT"].includes(method))return error();
 const b=await request.json().catch(()=>null);
 if(!b||typeof b!=="object")return error("Invalid details",400);
 if(!section&&method===(id?"PUT":"POST")){
   if(!valid(b.name,120)||typeof (b.notes??"")!=="string"||(b.notes??"").length>4000)return error("Check the name and notes.",400);
   if(id){
     await query("UPDATE household_assets SET name=?,notes=? WHERE id=? AND owner_email=?",b.name.trim(),b.notes??asset.notes,id,email).run();
     return json({id});
   }
   if(!kinds.includes(b.kind))return error("Choose a profile type.",400);
   const reg=b.kind==="Vehicle"?String(b.registration??"").replace(/\s/g,"").toUpperCase():null;
   if(reg!==null&&!/^[A-Z]{3}\d{2}[A-Z0-9]$/.test(reg))return error("Enter a Swedish registration, e.g. ABC123.",400);
   const key=crypto.randomUUID().replaceAll("-","");
   const result=await query("INSERT INTO household_assets(id,owner_email,name,kind,registration,notes) VALUES(?,?,?,?,?,?) ON CONFLICT(owner_email,registration) DO NOTHING",key,email,b.name.trim(),b.kind,reg,b.notes??"").run();
   return result.meta.changes?json({id:key},201):error("This registration already has a profile.",409);
 }
 if(method==="POST"&&section==="expenses"){
   try{date(b.spent_on);}catch{return error("Invalid expense date",400);}
   if(!valid(b.description,160)||!Number.isSafeInteger(b.cost_ore)||b.cost_ore<=0||b.cost_ore>100000000000)return error("Check the expense and amount.",400);
   const key=crypto.randomUUID();
   await query("INSERT INTO asset_expenses VALUES(?,?,?,?,?)",key,id,b.description.trim(),b.spent_on,b.cost_ore).run();
   return json({id:key},201);
 }
 if(method==="POST"&&section==="reminders"){
   let values;
   try{values=validate({...b,visibility:"private",status:"active",category:asset.kind==="Vehicle"?"Vehicle":"Other"});}catch(e){return error(e.message,400);}
   const key=crypto.randomUUID(),now=new Date().toISOString();
   await db.batch([
     query("INSERT INTO renewals (id,owner_email,"+fields+",created_at,updated_at) VALUES ("+Array(17).fill("?").join(",")+")",key,email,...values,now,now),
     query("INSERT INTO asset_reminders VALUES(?,?)",id,key)
   ]);
   return json({id:key},201);
 }
 return error();
}
