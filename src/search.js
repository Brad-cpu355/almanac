export async function searchTerms(request){
 const body=await request.json().catch(()=>null);
 if(typeof body?.query!=="string"||body.query.length>160)return null;
 const query=body.query.normalize("NFC").trim().toLowerCase();
 const terms=[...new Set(query.split(/\s+/))];
 return query.length>=2&&terms.length<=8?terms:null;
}

// SQLite's built-in lower() only handles ASCII.
const fold=expr=>"lower(replace(replace(replace("+expr+",'Å','å'),'Ä','ä'),'Ö','ö'))";

export async function searchVault(db,email,terms,withLinks){
 // Each term can be in the metadata, a linked profile, or a different section.
 const related=withLinks?`WITH relations AS (
   SELECT l.document_id,r.name||' '||r.provider||' '||coalesce(r.vehicle_registration,'') AS keywords
   FROM renewal_documents l JOIN renewals r ON r.id=l.renewal_id
   WHERE r.owner_email=? OR r.visibility='shared'
   UNION ALL
   SELECT l.document_id,a.name||' '||coalesce(a.registration,'')
   FROM household_assets a JOIN (
     SELECT asset_id,document_id FROM asset_documents
     UNION SELECT o.asset_id,d.document_id FROM household_obligations o JOIN renewal_documents d ON o.renewal_id=d.renewal_id
   ) l ON l.asset_id=a.id WHERE a.owner_email=?
 ),`:"WITH";
 const metadata="d.title||' '||coalesce(d.original_filename,'')||' '||d.category||' '||coalesce(d.tags,'')||' '||coalesce(d.summary,'')"+
   (withLinks?"||' '||coalesce((SELECT group_concat(keywords,' ') FROM relations WHERE document_id=d.id),'')":"");
 const text=fold("c.chunk_text");
 const where=terms.map(()=>" (instr(meta,?)>0 OR (status='ready' AND EXISTS (SELECT 1 FROM vault_chunks c WHERE c.document_id=docs.id AND instr("+text+",?)>0)))").join(" AND ");
 const {results}=await db.prepare(related+" docs AS (SELECT d.id,d.title,d.category,d.status,d.created_at,"+fold(metadata)+
   " AS meta FROM vault_documents d WHERE d.status!='deleting') "+
   "SELECT id,title,category,status,CASE WHEN status='ready' THEN (SELECT substr(c.chunk_text,max(1,instr("+text+",?)-42),145) FROM vault_chunks c WHERE c.document_id=docs.id AND instr("+text+",?)>0 ORDER BY c.chunk_index LIMIT 1) END AS excerpt FROM docs WHERE "+
   where+" ORDER BY instr("+fold("title")+",?)>0 DESC,created_at DESC,id LIMIT 51")
   .bind(...(withLinks?[email,email]:[]),terms[0],terms[0],...terms.flatMap(t=>[t,t]),terms[0]).all();
 return {documents:results.slice(0,50),more:results.length>50};
}

export async function searchRecords(db,email,terms){
 const matches=(...parts)=>{
   const text=parts.join(" ").normalize("NFC").toLowerCase();
   return terms.every(t=>text.includes(t));
 };
 const read=async sql=>(await db.prepare(sql).bind(email).all()).results;
 const [assets,expenses,renewals,changes]=await Promise.all([
   read("SELECT id,name,kind,notes,registration FROM household_assets WHERE owner_email=? ORDER BY name"),
   read("SELECT e.id,e.asset_id,e.description,e.spent_on,e.cost_ore FROM asset_expenses e JOIN household_assets a ON a.id=e.asset_id WHERE a.owner_email=? ORDER BY e.spent_on DESC"),
   read("SELECT id,name,category,notes,provider,vehicle_registration,vehicle_kind,renewal_date,cancellation_deadline,cost_ore,status FROM renewals WHERE owner_email=? OR visibility='shared' ORDER BY renewal_date"),
   read(`SELECT h.id,h.renewal_id,h.action,h.previous_renewal_date,h.notes,h.previous_cost_ore FROM (
    SELECT id,renewal_id,action,previous_renewal_date,notes,previous_cost_ore FROM renewal_history
    UNION ALL SELECT id,renewal_id,'document update',previous_renewal_date,notes,previous_cost_ore FROM renewal_document_updates
   ) h JOIN renewals r ON r.id=h.renewal_id WHERE r.owner_email=? OR r.visibility='shared'`)
 ]);
 const connections=(await db.prepare(`SELECT o.asset_id,o.renewal_id FROM household_obligations o
   JOIN household_assets a ON a.id=o.asset_id JOIN renewals r ON r.id=o.renewal_id
   WHERE a.owner_email=? AND r.owner_email=a.owner_email`).bind(email).all()).results;
 const byAsset=new Map(assets.map(a=>[a.id,a]));
 const byRenewal=new Map(connections.map(c=>[c.renewal_id,byAsset.get(c.asset_id)]));
 const rows=[];
 for(const a of assets){
   if(matches(a.name,a.kind,a.registration,a.notes))rows.push({kind:"Household",id:a.id,title:a.name,context:[a.kind,a.registration].filter(Boolean).join(" · ")});
 }
 for(const r of renewals){
   const asset=byRenewal.get(r.id);
   const fields=[r.name,r.provider,r.vehicle_registration,r.category,r.vehicle_kind?.replaceAll("_"," "),r.renewal_date,r.cancellation_deadline,r.status,r.notes,r.cost_ore==null?"":r.cost_ore/100,asset?.name,asset?.registration];
   const direct=matches(...fields);
   const found=!direct&&changes.find(h=>h.renewal_id===r.id&&matches(...fields,h.action,h.notes,h.previous_renewal_date,h.previous_cost_ore==null?"":h.previous_cost_ore/100));
   if(direct||found)rows.push({kind:"Renewals",id:r.id,title:r.name,history:found?.id,context:[r.provider,r.status,r.renewal_date,found&&"History · "+found.previous_renewal_date].filter(Boolean).join(" · ")});
 }
 for(const e of expenses){
   const a=byAsset.get(e.asset_id);
   if(a&&matches(a.name,a.registration,e.description,e.spent_on,e.cost_ore/100))rows.push({kind:"Expenses",id:a.id,expenseId:e.id,title:e.description,context:a.name+" · "+e.spent_on+" · "+e.cost_ore/100+" SEK"});
 }
 return {rows};
}
