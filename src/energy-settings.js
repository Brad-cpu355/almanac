const respond=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});

export async function energySettings(request,db,owner){
  const read=request.method==="GET";
  if(!read && request.method!=="PUT")return respond({error:"Method not allowed"},405);
  let input;
  if(!read){
    if(request.headers.get("Origin")!==new URL(request.url).origin)return respond({error:"Invalid request origin"},403);
    input=await request.json().catch(()=>null);
    if(typeof input?.extra!=="number" || !Number.isFinite(input.extra) || input.extra<0 || input.extra>100)
      return respond({error:"Enter a charge from 0 to 100 SEK/kWh."},400);
  }
  await db.prepare("CREATE TABLE IF NOT EXISTS energy_settings (owner TEXT PRIMARY KEY, extra REAL NOT NULL CHECK (extra >= 0 AND extra <= 100))").run();
  if(!read)await db.prepare(
    "INSERT INTO energy_settings (owner,extra) VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET extra=excluded.extra WHERE ?=0"
  ).bind(owner,input.extra,input.initialize===true?1:0).run();
  const row=await db.prepare("SELECT extra FROM energy_settings WHERE owner=?").bind(owner).first();
  return respond({extra:row?.extra??null});
}
