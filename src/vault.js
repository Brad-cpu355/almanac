import {searchVault,searchTerms} from "./search.js";
import { extractReminders } from "./vault-reminders.js";
import { webFileType } from "./vault-web.js";
import { extractRenewal } from "./renewal-extraction.js";
import { askVault, vaultBudgetStatus } from "./vault-ai.js";
import { enqueueVault, vaultId, vaultJobsAvailable } from "./vault-jobs.js";
import { verifiedAccessEmail } from "./budget-access.js";

const categories = new Set(["Renovation & House","Kids & School","Car","Dog","Insurance & Finance","Books","Health & Medical","Other"]);
const types = new Set(["application/pdf","image/jpeg","image/png","image/webp","text/plain","application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
const limit = 10 * 1024 * 1024;
const pagePayloadLimit=768*1024;
export function validPdfPages(pages){
  return Array.isArray(pages) && pages.length>0 && pages.length<=2000 &&
    pages.every(p=>typeof p==="string") && pages.some(p=>p.trim()) &&
    pages.reduce((n,p)=>n+p.length+18,0)<=120000;
}
const json = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const publicDocumentFields = "id,title,category,tags,summary,original_filename,file_type,file_size,uploaded_by,created_at,status,processing_error,ai_processing_enabled";

function bookInventoryRequest(question) {
  const clean = question.toLowerCase().replace(/\s+/g," ").replace(/[?.!]+$/,"").trim();
  if (/^how many books(?: (?:are (?:there|listed)|do i have|have i saved))?(?: in (?:the |my )?vault)?$/.test(clean))
    return "count";
  if (/^(?:(?:please )?(?:list|show me|give me a list of|provide (?:me )?(?:with )?a list of) (?:all (?:of )?)?(?:(?:my|the) )?books|(?:what|which) books (?:do i have|are listed|are there|have i saved))(?: in (?:the |my )?vault)?$/.test(clean))
    return "list";
  return null;
}

async function bookInventory(db, request) {
  const where = "FROM vault_documents WHERE category='Books' AND status!='deleting'";
  if (request === "count") {
    const {count} = await db.prepare("SELECT COUNT(*) AS count " + where).first();
    const answer = count === 1 ? "There is 1 file in the Vault’s Books category."
      : `There are ${count} files in the Vault’s Books category.`;
    return {answer, engine:"database", sources:[]};
  }
  const {results} = await db.prepare("SELECT id,title " + where + " ORDER BY title COLLATE NOCASE,id").all();
  const sources = results.map(({id,title}, index) => ({id,title,source:index+1,url:"/api/vault/files/"+id}));
  const answer = sources.length
    ? ["Files in the Vault’s Books category:", ...sources.map(({title,source}) =>
        "- "+title.replace(/\s+/g," ").trim()+" ["+source+"]")].join("\n")
    : "There are no files in the Vault’s Books category.";
  return {answer, engine:"database", sources};
}

export async function vaultAccess(request,env) {
  const allowed = new Set((env.VAULT_ALLOWED_EMAILS || "").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
  if (!env.VAULT_ACCESS_ISSUER || !env.VAULT_ACCESS_AUDIENCE || allowed.size !== 1)
    return json({error:"Vault authentication is not configured"},503);
  const email = (await verifiedAccessEmail(request,env.VAULT_ACCESS_ISSUER,env.VAULT_ACCESS_AUDIENCE))?.trim().toLowerCase();
  return email && allowed.has(email) ? email : json({error:"Forbidden"},403);
}

export async function handleVault(request,env) {
  const url = new URL(request.url);
  const email = await vaultAccess(request,env);
  if (email instanceof Response) return email;
  if (!env.VAULT_FILES || !env.DB) return json({error:"Vault storage is not configured"},503);
  if (!["GET","HEAD"].includes(request.method) && request.headers.get("Origin") !== url.origin)
    return json({error:"Invalid request origin"},403);
  try {
    const path = url.pathname.slice("/api/vault".length);
    if(path==="/search"&&request.method==="POST"){
      const terms=await searchTerms(request);
      if(!terms)return json({error:"Enter 2–160 characters and up to 8 search terms."},400);
      const withLinks=(env.RENEWALS_ALLOWED_EMAILS||"").split(",").some(s=>s.trim().toLowerCase()===email);
      return json(await searchVault(env.DB,email,terms,withLinks));
    }
    if(request.method==="GET" && path==="/ai-budget") return json(await vaultBudgetStatus(env));
    if(request.method==="POST" && ["/renewal-extraction","/reminder-extraction"].includes(path)){
      const body=await request.json();
      if(typeof body.documentId!=="string"||!vaultId.test(body.documentId))return json({error:"Invalid document"},400);
      const allowed=new Set((env.RENEWALS_ALLOWED_EMAILS||"").split(",").map(x=>x.trim().toLowerCase()));
      if(!allowed.has(email))return json({error:"Forbidden"},403);
      const result=await (path==="/reminder-extraction"?extractReminders:extractRenewal)(env,body.documentId);
      return json(result,result.status||200);
    }
    if (request.method === "POST" && path === "/ask") {
      const body = await request.json();
      if (typeof body.question !== "string" || !body.question.trim() || body.question.length > 2000) return json({error:"Invalid question"},400);
      const documentId=body.documentId??null;
      if(documentId!==null&&(typeof documentId!=="string"||!vaultId.test(documentId))) return json({error:"Invalid document"},400);
      const question = body.question.trim();
      const books = documentId === null ? bookInventoryRequest(question) : null;
      if (books) return json(await bookInventory(env.DB,books));
      if (/^how\s+many\s+documents\s+(?:(?:are\s+there|are)\s+)?in\s+(?:the\s+)?vault[?.!]*$/i.test(question)) {
        const { count } = await env.DB.prepare("SELECT COUNT(*) AS count FROM vault_documents WHERE status != 'deleting'").first();
        const answer = count === 1 ? "There is 1 document in the Vault." : `There are ${count} documents in the Vault.`;
        return json({ answer, engine: "database", sources: [] });
      }
      if (!env.AI || !env.VAULT_INDEX) return json({error:"AI unavailable"},503);
      return json(await askVault(env,question,documentId,["advanced","deep"].includes(body.engine) ? body.engine : "standard"));
    }
    const thumbnail=path.match(/^\/thumbnail\/([^/]+)$/);
    if(thumbnail && vaultId.test(thumbnail[1])){
      const doc=await env.DB.prepare("SELECT id,r2_key,file_type FROM vault_documents WHERE id=? AND status!='deleting'").bind(thumbnail[1]).first();
      if(!doc || !["image/jpeg","image/png","image/webp","application/pdf"].includes(doc.file_type))return json({error:"Thumbnail unavailable"},404);
      const key="vault-thumbnails/"+doc.id;
      if(request.method==="GET"){
        const object=await env.VAULT_FILES.get(key);
        if(!object)return json({error:"Thumbnail not generated"},404);
        return new Response(object.body,{headers:{"Content-Type":"image/webp","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}});
      }
      if(request.method==="PUT"){
        if(request.headers.get("Content-Type")!=="image/webp" || Number(request.headers.get("Content-Length"))>65536)return json({error:"Invalid thumbnail"},400);
        const reader=request.body?.getReader();if(!reader)return json({error:"Missing thumbnail"},400);
        const chunks=[];let size=0;
        while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();return json({error:"Thumbnail too large"},413);}chunks.push(value);}
        const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
        if(size<12||String.fromCharCode(...bytes.slice(0,4))!=="RIFF"||String.fromCharCode(...bytes.slice(8,12))!=="WEBP")return json({error:"Invalid thumbnail"},400);
        await env.VAULT_FILES.put(key,bytes,{httpMetadata:{contentType:"image/webp"}});
        if(!await env.DB.prepare("SELECT id FROM vault_documents WHERE id=? AND status!='deleting'").bind(doc.id).first()){await env.VAULT_FILES.delete(key);return json({error:"Document removed"},409);}
        return json({ok:true});
      }
      return json({error:"Method not allowed"},405);
    }
    const extracted = path.match(/^\/text\/([^/]+)$/);
    if(request.method==="GET" && extracted && vaultId.test(extracted[1])){
      const doc=await env.DB.prepare("SELECT title,status FROM vault_documents WHERE id=?").bind(extracted[1]).first();
      if(!doc || doc.status!=="ready")return json({error:"Extracted text unavailable"},404);
      if(url.searchParams.get("preview")==="1"){
        const first=await env.DB.prepare("SELECT substr(chunk_text,1,600) AS excerpt FROM vault_chunks WHERE document_id=? ORDER BY chunk_index LIMIT 1").bind(extracted[1]).first();
        return json({excerpt:first?.excerpt??""});
      }
      const {results}=await env.DB.prepare("SELECT chunk_index,chunk_text,page_number FROM vault_chunks WHERE document_id=? ORDER BY chunk_index").bind(extracted[1]).all();
      return json({title:doc.title,sections:results});
    }
    const retry = path.match(/^\/retry\/([^/]+)$/);
    if (request.method === "POST" && retry && vaultId.test(retry[1])) {
      if (!vaultJobsAvailable(env)) return json({error:"Document processing is unavailable"},503);
      const id = retry[1];
      let pageData=null;
      if(request.body){
        if(Number(request.headers.get("Content-Length")||Infinity)>pagePayloadLimit)return json({error:"OCR result too large"},413);
        const body=await request.json().catch(()=>null);
        if(!validPdfPages(body?.pages))return json({error:"Invalid OCR pages"},400);
        pageData=JSON.stringify(body.pages);
      }
      const job = await env.DB.prepare(`
        UPDATE vault_documents SET ai_processing_enabled=1,status='pending',processing_attempts=0,processing_due_at=0,
          processing_error=NULL,processing_token=NULL,pdf_ocr_pages=COALESCE(?,pdf_ocr_pages)
        WHERE id=? AND (? IS NULL OR file_type='application/pdf')
          AND (status IN ('failed','ready') OR (status='pending' AND ai_processing_enabled=0)) RETURNING id,status
      `).bind(pageData,id,pageData).first();
      if (!job) {
        const doc = await env.DB.prepare("SELECT status FROM vault_documents WHERE id=?").bind(id).first();
        return doc ? json({error:"Only ready or failed documents can be reprocessed"},409) : json({error:"Not found"},404);
      }
      await enqueueVault(env,id);
      return json(job,202);
    }
    if (request.method === "GET" && path === "/documents") {
      if (url.searchParams.has("text")) {
        const query = url.searchParams.get("text").trim();
        if (query.length > 120) return json({error:"Search text is too long"},400);
        const terms = [...new Set(query.split(/\s+/).filter(Boolean))].slice(0,8);
        if (!terms.length) return json({documents:[]});
        const columns = publicDocumentFields.split(",").map(field => "d."+field).join(",");
        const conditions = terms.map(() => "instr(lower(c.chunk_text),lower(?))>0").join(" AND ");
        const {results} = await env.DB.prepare(`
          WITH matches AS (
            SELECT document_id,min(chunk_index) AS chunk_index FROM vault_chunks c
            WHERE ${conditions} GROUP BY document_id
          )
          SELECT ${columns},substr(c.chunk_text,max(1,instr(lower(c.chunk_text),lower(?))-45),150) AS text_match
          FROM matches m JOIN vault_documents d ON d.id=m.document_id
          JOIN vault_chunks c ON c.document_id=m.document_id AND c.chunk_index=m.chunk_index
          WHERE d.status='ready' ORDER BY d.created_at DESC,d.id LIMIT 40
        `).bind(...terms,terms[0]).all();
        return json({documents:results});
      }
      const [{results}, storage] = await Promise.all([
        env.DB.prepare(`SELECT ${publicDocumentFields} FROM vault_documents WHERE status != 'deleting' ORDER BY created_at DESC LIMIT 200`).all(),
        env.DB.prepare("SELECT COUNT(*) AS files, COALESCE(SUM(file_size),0) AS bytes FROM vault_documents WHERE status != 'deleting'").first(),
      ]);
      return json({documents:results,storage});
    }
    if (request.method === "POST" && (path === "/upload" || path === "/note")) {
      const length = Number(request.headers.get("Content-Length"));
      if (!Number.isFinite(length) || length <= 0 || length > limit + 65536 + pagePayloadLimit) return json({error:"Invalid upload size"},413);
      let file, category, processAI=true,pageData=null;
      if (path === "/note") {
        const body = await request.json();
        if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 50000) return json({error:"Invalid note"},400);
        file = new File([body.text],"Note.txt",{type:"text/plain"});
        category = body.category;
        processAI = body.processAI !== false;
      } else {
        const form = await request.formData();
        file = form.get("file");
        category = form.get("category");
        processAI = form.get("processAI") !== "false";
        if(form.has("ocrPages")){
          const value=form.get("ocrPages");
          if(!processAI||file?.type!=="application/pdf"||typeof value!=="string"||value.length>pagePayloadLimit)
            return json({error:"Invalid OCR upload"},400);
          let pages;
          try{pages=JSON.parse(value);}catch{}
          if(!validPdfPages(pages))return json({error:"Invalid OCR pages or document too long"},400);
          pageData=JSON.stringify(pages);
        }
      }
      if(file instanceof File && webFileType(file.name)) file=new File([file],file.name,{type:webFileType(file.name)});
      if (!(file instanceof File) || !(types.has(file.type)||webFileType(file.name)===file.type) || !file.size || file.size > limit)
        return json({error:"Unsupported file or file too large"},400);
      if (category != null && category !== "" && !categories.has(category)) return json({error:"Invalid category"},400);
      if (processAI && !vaultJobsAvailable(env)) return json({error:"Document processing is unavailable"},503);
      const id = crypto.randomUUID(), key = "vault/"+id;
      const filename = file.name.slice(0,240);
      const bytes=await file.arrayBuffer();
      const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",value)),b=>b.toString(16).padStart(2,"0")).join("");
      const hash=await digest(bytes);
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS vault_gmail_claims (hash TEXT PRIMARY KEY, document_id TEXT NOT NULL)").run();
      const claim=await env.DB.prepare("INSERT OR IGNORE INTO vault_gmail_claims(hash,document_id) VALUES (?,?)").bind(hash,id).run();
      if(!claim.meta.changes) return json({error:"Identical document already stored or upload in progress"},409);
      try {
        const {results}=await env.DB.prepare("SELECT id,r2_key FROM vault_documents WHERE file_size=? AND status!='deleting' LIMIT 101").bind(file.size).all();
        if(results.length>100) throw new Error("Too many matching-size files to verify");
        for(const existing of results){const object=await env.VAULT_FILES.get(existing.r2_key);if(!object)throw new Error("Existing file unavailable");if(await digest(await object.arrayBuffer())===hash){await env.DB.prepare("DELETE FROM vault_gmail_claims WHERE hash=? AND document_id=?").bind(hash,id).run();return json({error:"Identical document already stored"},409);}}
        await env.VAULT_FILES.put(key,bytes,{httpMetadata:{contentType:file.type},customMetadata:{sha256:hash}});
        await env.DB.prepare("INSERT INTO vault_documents (id,title,r2_key,original_filename,file_type,file_size,uploaded_by,category,category_selected,ai_processing_enabled,status,pdf_ocr_pages) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id,filename,key,filename,file.type,file.size,email,category||"Other",Number(Boolean(category)),Number(processAI),processAI?'pending':'failed',pageData).run();
      } catch (error) {
        await env.VAULT_FILES.delete(key);
        await env.DB.prepare("DELETE FROM vault_gmail_claims WHERE hash=? AND document_id=?").bind(hash,id).run();
        throw error;
      }
      if(processAI) await enqueueVault(env,id);
      return json({id,status:processAI?"pending":"failed",ai_processing_enabled:Number(processAI)},201);
    }
    const match = path.match(/^\/(files|documents)\/([^/]+)$/);
    if (match && vaultId.test(match[2])) {
      const doc = await env.DB.prepare(`SELECT ${publicDocumentFields},r2_key,updated_at,document_date,language FROM vault_documents WHERE id=?`).bind(match[2]).first();
      if (!doc) return json({error:"Not found"},404);
      if (request.method === "DELETE" && match[1] === "documents") {
        if (!env.VAULT_INDEX) return json({error:"Index unavailable"},503);
        const claim=await env.DB.prepare("UPDATE vault_documents SET status='deleting' WHERE id=? AND status!='processing'").bind(doc.id).run();
        if (!claim.meta.changes) return json({error:"Document is processing"},409);
        const {results}=await env.DB.prepare("SELECT chunk_id FROM vault_chunks WHERE document_id=?").bind(doc.id).all();
        if(results.length) await env.VAULT_INDEX.deleteByIds(results.map(c=>c.chunk_id));
        await env.VAULT_FILES.delete(doc.r2_key);
        await env.VAULT_FILES.delete("vault-thumbnails/"+doc.id);
        await env.DB.prepare("CREATE TABLE IF NOT EXISTS vault_gmail_claims (hash TEXT PRIMARY KEY, document_id TEXT NOT NULL)").run();
        await env.DB.batch([env.DB.prepare("DELETE FROM vault_chunks WHERE document_id=?").bind(doc.id),env.DB.prepare("DELETE FROM vault_gmail_claims WHERE document_id=?").bind(doc.id),env.DB.prepare("DELETE FROM vault_documents WHERE id=?").bind(doc.id)]);
        return json({ok:true});
      }
      if (doc.status === "deleting") return json({error:"Deletion pending"},409);
      if (request.method === "GET" && match[1] === "files") {
        const object = await env.VAULT_FILES.get(doc.r2_key);
        if (!object) return json({error:"File not found"},404);
        return new Response(object.body,{headers:{"Content-Type":"application/octet-stream","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(doc.original_filename || "document").replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16)),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}});
      }
      if (request.method === "GET" && match[1] === "documents") {
        const {r2_key,...safe} = doc;
        const object=await env.VAULT_FILES.head(r2_key);
        const meta=object?.customMetadata;
        const source=meta?.source==="gmail" && /^[a-f0-9]{1,64}$/i.test(meta.messageId||"") ? {type:"gmail",messageId:meta.messageId,sender:meta.sender||"",subject:meta.subject||"",date:meta.date||""} : null;
        return json({document:safe,source});
      }
      if (request.method === "PATCH" && match[1] === "documents") {
        const body = await request.json();
        if (body && Object.hasOwn(body,"category") && !Object.hasOwn(body,"title") && !Object.hasOwn(body,"tags")) {
          if (!categories.has(body.category)) return json({error:"Invalid category"},400);
          await env.DB.prepare("UPDATE vault_documents SET category=?,category_selected=1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status!='deleting'")
            .bind(body.category,doc.id).run();
          return json({ok:true});
        }
        const title = body.title ?? doc.title, category = body.category ?? doc.category, tags = body.tags ?? JSON.parse(doc.tags);
        if (typeof title !== "string" || !title.trim() || title.length > 240 || !categories.has(category) || !Array.isArray(tags) || tags.length > 30 || tags.some(t=>typeof t !== "string" || t.length > 80)) return json({error:"Invalid metadata"},400);
        await env.DB.prepare("UPDATE vault_documents SET title=?,category=?,tags=?,metadata_edited=1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status!='deleting'").bind(title.trim(),category,JSON.stringify(tags),doc.id).run();
        return json({ok:true});
      }
    }
    return json({error:"Not found"},404);
  } catch {
    return json({error:"Vault request failed"},500);
  }
}
