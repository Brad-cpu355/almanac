// Attachments are independent of Vault AI processing.
export async function attachments(request,env,parent,access){
 const db=env.DB,url=new URL(request.url),method=request.method;
 const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
 if(method!=="GET"&&request.headers.get("Origin")!==url.origin)return reply({error:"Invalid origin"},403);
 await ensureAttachments(db);
 const id=url.searchParams.get("attachment");
 const row=id?await db.prepare("SELECT * FROM item_attachments WHERE parent=? AND id=?").bind(parent,id).first():null;
 if(method==="GET"){
 if(id){if(!row||row.kind!=="file")return reply({error:"Not found"},404);
 const object=await env.VAULT_FILES.get(row.target);if(!object)return reply({error:"File missing"},404);
 return new Response(object.body,{headers:{"Content-Type":row.mime,"Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(row.title),"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}});}
 const {results}=await db.prepare("SELECT id,kind,title,CASE WHEN kind='file' THEN '' ELSE target END AS target FROM item_attachments WHERE parent=? ORDER BY rowid").bind(parent).all();return reply(results);}
 if(method==="DELETE"){if(!row)return reply({error:"Not found"},404);if(row.kind==="file")await env.VAULT_FILES.delete(row.target);await db.prepare("DELETE FROM item_attachments WHERE id=? AND parent=?").bind(id,parent).run();return reply({ok:true});}
 if(method!=="POST")return reply({error:"Method not allowed"},405);
 const form=await request.formData(),kind=form.get("kind"),newId=crypto.randomUUID();let title=String(form.get("title")||"").trim(),target=String(form.get("target")||""),mime="";
 if(kind==="file"){const file=form.get("file");if(!file||typeof file.arrayBuffer!=="function"||file.size>10*1024*1024||!file.size||!["application/pdf","image/jpeg","image/png","image/webp","image/heic","image/heif"].includes(file.type))return reply({error:"Choose a PDF or photo up to 10 MB"},400);title=file.name.slice(0,200);mime=file.type;target="event-list-attachments/"+newId;await env.VAULT_FILES.put(target,await file.arrayBuffer());}
 else if(kind==="link"){try{const u=new URL(target);if(!["http:","https:"].includes(u.protocol)||target.length>2048)throw Error();}catch{return reply({error:"Enter an HTTP or HTTPS link"},400);}if(!title)title=target.slice(0,200);}
 else if(kind==="vault"||kind==="asset"){if(!access)return reply({error:"Vault access required"},403);const doc=kind==="vault"?await db.prepare("SELECT title FROM vault_documents WHERE id=? AND status!='deleting'").bind(target).first():await db.prepare("SELECT name AS title FROM household_assets WHERE id=? AND owner_email=?").bind(target,access).first();if(!doc)return reply({error:"Asset not found"},404);title="Private "+(kind==="vault"?"document":"household asset");}
 else return reply({error:"Invalid attachment"},400);
 try{await db.prepare("INSERT INTO item_attachments(id,parent,kind,title,target,mime) VALUES(?,?,?,?,?,?)").bind(newId,parent,kind,title.slice(0,200),target,mime).run();}catch(e){if(kind==="file")await env.VAULT_FILES.delete(target);throw e;}return reply({id:newId},201);
}

export async function ensureAttachments(db){await db.prepare("CREATE TABLE IF NOT EXISTS item_attachments (id TEXT PRIMARY KEY, parent TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, target TEXT NOT NULL, mime TEXT NOT NULL DEFAULT '')").run(); await db.prepare("CREATE INDEX IF NOT EXISTS item_attachments_parent ON item_attachments(parent)").run();}
export async function sweepAttachments(env){
 const db=env.DB;await ensureAttachments(db);
 const {results}=await db.prepare(`SELECT id,target,kind FROM item_attachments a
   WHERE (parent LIKE 'event:%' AND NOT EXISTS (SELECT 1 FROM events e WHERE e.id=substr(a.parent,7) AND a.parent='event:'||e.id))
   OR (parent LIKE 'list:%' AND NOT EXISTS (SELECT 1 FROM checklist_items i
     WHERE i.id=substr(a.parent,6+instr(substr(a.parent,6),':')) AND a.parent='list:'||i.list_id||':'||i.id)) LIMIT 100`).all();
 for(const row of results){if(row.kind==="file"){if(row.target!=="event-list-attachments/"+row.id)throw Error("Unexpected attachment storage key");await env.VAULT_FILES.delete(row.target);}await db.prepare("DELETE FROM item_attachments WHERE id=?").bind(row.id).run();}
}
