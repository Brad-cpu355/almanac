export function inspectionSuggestions(sections) {
 const found=new Map();
 for(const row of sections){
  const pattern=/\bBesikt(?:ig)?as\s+senast\s*:?\s*(\d{4}-\d{2}-\d{2})\b/giu;
  for(const match of row.chunk_text.matchAll(pattern)){
   const value=match[1], parsed=new Date(value);
   if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==value)continue;
   found.set(value,{value,quote:match[0],section:row.chunk_index+1,page:row.page_number});
  }
 }
 if(found.size!==1)return {};
 return {renewal_date:[...found.values()][0]};
}
const registerFeePattern=/Vägtrafikregisteravgift\s*:?\s*(\d[\d \u00a0\u202f]*)\s*kr(?:onor)?\b/gi;
export function vehicleDetails(sections){
 const text=sections.map(r=>r.chunk_text).join("\n");
 const unique=(regex)=>{const values=[...new Set([...text.matchAll(regex)].map(m=>m[1].trim().toUpperCase()))];return values.length===1?values[0]:null;};
 const registration=unique(/Registreringsnummer\s*:?\s*([A-Z]{3}\d{2}[A-Z0-9])\b/gi);
 const tax=unique(/Årsskatt\s*:?\s*(\d[\d ]*)\s*kr(?:onor)?\b/gi);
 const fee=unique(registerFeePattern);
 const month=unique(/Betalningsmånad\/er\s*:?\s*(januari|februari|mars|april|maj|juni|juli|augusti|september|oktober|november|december)\b/gi);
 return {registration,tax:tax===null?null:Number(tax.replace(/ /g,"")),fee:fee===null?null:Number(fee.replace(/\s/g,"")),month};
}
export function standaloneFee(sections,vehicle){
 // Taxable vehicles already include this amount in the combined tax reminder.
 if(!vehicle.registration||!Number.isSafeInteger(vehicle.fee)||vehicle.fee<=0||vehicle.tax>0)return null;
 const text=sections.map(r=>r.chunk_text).join("\n");
 if(/Fordonskattepliktigt\s*:?\s*Ja\b/iu.test(text)||(/Årsskatt/iu.test(text)&&vehicle.tax===null))return null;
 let evidence=null;
 for(const row of sections){
  for(const match of row.chunk_text.matchAll(registerFeePattern)){
   evidence={value:vehicle.fee,quote:match[0],section:row.chunk_index+1,page:row.page_number};
  }
 }
 return evidence;
}
export async function extractReminders(env,id){
 const doc=await env.DB.prepare("SELECT status FROM vault_documents WHERE id=?").bind(id).first();
 if(doc?.status!=="ready")return {status:409,error:"Document must be ready"};
 const {results}=await env.DB.prepare("SELECT chunk_text,chunk_index,page_number FROM vault_chunks WHERE document_id=? ORDER BY chunk_index").bind(id).all();
 const suggestions=inspectionSuggestions(results);
 const vehicle=vehicleDetails(results),registerFee=standaloneFee(results,vehicle);
 return {suggestions,vehicle,registerFee,estimatedCost:0,kind:suggestions.renewal_date?"inspection":registerFee?"register_fee":null};
}
