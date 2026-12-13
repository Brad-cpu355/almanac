export function inspectionSuggestions(sections) {
 const found=new Map();
 for(const row of sections){
  const pattern=/\bBesiktas\s+senast\s*:?\s*(\d{4}-\d{2}-\d{2})\b/giu;
  for(const match of row.chunk_text.matchAll(pattern)){
   const value=match[1], parsed=new Date(value);
   if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==value)continue;
   found.set(value,{value,quote:match[0],section:row.chunk_index+1,page:row.page_number});
  }
 }
 if(found.size!==1)return {};
 return {renewal_date:[...found.values()][0]};
}
export async function extractReminders(env,id){
 const doc=await env.DB.prepare("SELECT status FROM vault_documents WHERE id=?").bind(id).first();
 if(doc?.status!=="ready")return {status:409,error:"Document must be ready"};
 const {results}=await env.DB.prepare("SELECT chunk_text,chunk_index,page_number FROM vault_chunks WHERE document_id=? ORDER BY chunk_index").bind(id).all();
 const suggestions=inspectionSuggestions(results);
 return {suggestions,estimatedCost:0,kind:Object.keys(suggestions).length?"inspection":null};
}
