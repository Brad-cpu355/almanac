import { ingestVault, askVault } from "./vault-ai.js";
import { verifiedAccessEmail } from "./budget-access.js";

const categories = new Set(["Renovation & House","Kids & School","Car","Dog","Insurance & Finance","Other"]);
const types = new Set(["application/pdf","image/jpeg","image/png","image/webp","text/plain"]);
const limit = 10 * 1024 * 1024;
const json = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const validId = /^[a-f0-9-]{36}$/i;

export async function handleVault(request,env) {
  const url = new URL(request.url);
  const allowed = (env.VAULT_ALLOWED_EMAILS || "").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
  if (!env.VAULT_ACCESS_ISSUER || !env.VAULT_ACCESS_AUDIENCE || allowed.length !== (env.VAULT_DEVELOPMENT === 'true' ? 1 : 2))
    return json({error:"Vault authentication is not configured"},503);
  const email = (await verifiedAccessEmail(request,env.VAULT_ACCESS_ISSUER,env.VAULT_ACCESS_AUDIENCE))?.trim().toLowerCase();
  if (!email || !allowed.includes(email)) return json({error:"Forbidden"},403);
  if (!env.VAULT_FILES || !env.DB) return json({error:"Vault storage is not configured"},503);
  if (!["GET","HEAD"].includes(request.method) && request.headers.get("Origin") !== url.origin)
    return json({error:"Invalid request origin"},403);
  try {
    const path = url.pathname.slice("/api/vault".length);
    if (request.method === "POST" && path === "/ask") {
      if (!env.AI || !env.VAULT_INDEX) return json({error:"AI unavailable"},503);
      const body = await request.json();
      if (typeof body.question !== "string" || !body.question.trim() || body.question.length > 2000) return json({error:"Invalid question"},400);
      return json(await askVault(env,body.question.trim()));
    }
    const retry = path.match(/^\/retry\/([^/]+)$/);
    if (request.method === "POST" && retry && validId.test(retry[1])) {
      if (!env.AI || !env.VAULT_INDEX) return json({error:"AI unavailable"},503);
      const doc = await env.DB.prepare("SELECT status FROM vault_documents WHERE id=?").bind(retry[1]).first();
      if (!doc) return json({error:"Not found"},404);
      if (!["pending","failed"].includes(doc.status)) return json({error:"Document cannot be retried"},409);
      await ingestVault(env,retry[1]);
      return json(await env.DB.prepare("SELECT id,status FROM vault_documents WHERE id=?").bind(retry[1]).first());
    }
    if (request.method === "GET" && path === "/documents") {
      const {results} = await env.DB.prepare("SELECT id,title,category,tags,summary,original_filename,file_type,file_size,uploaded_by,created_at,status FROM vault_documents WHERE status != 'deleting' ORDER BY created_at DESC LIMIT 200").all();
      return json({documents:results});
    }
    if (request.method === "POST" && (path === "/upload" || path === "/note")) {
      const length = Number(request.headers.get("Content-Length"));
      if (!Number.isFinite(length) || length <= 0 || length > limit + 65536) return json({error:"Invalid upload size"},413);
      let file;
      if (path === "/note") {
        const body = await request.json();
        if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 50000) return json({error:"Invalid note"},400);
        file = new File([body.text],"Note.txt",{type:"text/plain"});
      } else {
        const form = await request.formData();
        file = form.get("file");
      }
      if (!(file instanceof File) || !types.has(file.type) || !file.size || file.size > limit)
        return json({error:"Unsupported file or file too large"},400);
      const id = crypto.randomUUID(), key = "vault/"+id;
      const filename = file.name.slice(0,240);
      await env.VAULT_FILES.put(key,file.stream(),{httpMetadata:{contentType:file.type}});
      try {
        await env.DB.prepare("INSERT INTO vault_documents (id,title,r2_key,original_filename,file_type,file_size,uploaded_by) VALUES (?,?,?,?,?,?,?)").bind(id,filename,key,filename,file.type,file.size,email).run();
      } catch (error) {
        await env.VAULT_FILES.delete(key);
        throw error;
      }
      if (env.AI && env.VAULT_INDEX) await ingestVault(env,id);
      return json(await env.DB.prepare("SELECT id,status FROM vault_documents WHERE id=?").bind(id).first(),201);
    }
    const match = path.match(/^\/(files|documents)\/([^/]+)$/);
    if (match && validId.test(match[2])) {
      const doc = await env.DB.prepare("SELECT * FROM vault_documents WHERE id=?").bind(match[2]).first();
      if (!doc) return json({error:"Not found"},404);
      if (request.method === "DELETE" && match[1] === "documents") {
        if (!env.VAULT_INDEX) return json({error:"Index unavailable"},503);
        const claim=await env.DB.prepare("UPDATE vault_documents SET status='deleting' WHERE id=? AND status!='processing'").bind(doc.id).run();
        if (!claim.meta.changes) return json({error:"Document is processing"},409);
        const {results}=await env.DB.prepare("SELECT chunk_id FROM vault_chunks WHERE document_id=?").bind(doc.id).all();
        if(results.length) await env.VAULT_INDEX.deleteByIds(results.map(c=>c.chunk_id));
        await env.VAULT_FILES.delete(doc.r2_key);
        await env.DB.batch([env.DB.prepare("DELETE FROM vault_chunks WHERE document_id=?").bind(doc.id),env.DB.prepare("DELETE FROM vault_documents WHERE id=?").bind(doc.id)]);
        return json({ok:true});
      }
      if (doc.status === "deleting") return json({error:"Deletion pending"},409);
      if (request.method === "GET" && match[1] === "files") {
        const object = await env.VAULT_FILES.get(doc.r2_key);
        if (!object) return json({error:"File not found"},404);
        return new Response(object.body,{headers:{"Content-Type":"application/octet-stream","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(doc.original_filename || "document").replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16)),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}});
      }
      if (request.method === "GET" && match[1] === "documents") {
        const {r2_key,processing_error,...safe} = doc;
        return json({document:safe});
      }
      if (request.method === "PATCH" && match[1] === "documents") {
        const body = await request.json();
        const title = body.title ?? doc.title, category = body.category ?? doc.category, tags = body.tags ?? JSON.parse(doc.tags);
        if (typeof title !== "string" || !title.trim() || title.length > 240 || !categories.has(category) || !Array.isArray(tags) || tags.length > 30 || tags.some(t=>typeof t !== "string" || t.length > 80)) return json({error:"Invalid metadata"},400);
        await env.DB.prepare("UPDATE vault_documents SET title=?,category=?,tags=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(title.trim(),category,JSON.stringify(tags),doc.id).run();
        return json({ok:true});
      }
    }
    return json({error:"Not found"},404);
  } catch {
    return json({error:"Vault request failed"},500);
  }
}
