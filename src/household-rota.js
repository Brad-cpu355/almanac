export async function rota(request,env){
 const db=env.DB;
 const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
 const url=new URL(request.url), week=url.searchParams.get("week");
 if(!/^\d{4}-\d{2}-\d{2}$/.test(week||"")||new Date(week+"T00:00:00Z").getUTCDay()!==1)return reply({error:"Choose a Monday"},400);
 await db.prepare("CREATE TABLE IF NOT EXISTS household_rota (week TEXT PRIMARY KEY, plan TEXT NOT NULL)").run();
 if(request.method==="GET"){
 const row=await db.prepare("SELECT plan FROM household_rota WHERE week=?").bind(week).first();
 return reply({plan:row?JSON.parse(row.plan):null});
 }
 if(request.method!=="PUT")return reply({error:"Method not allowed"},405);
 const p=await request.json();
 if(!p||!Array.isArray(p.people)||!Array.isArray(p.chores)||!Array.isArray(p.cells)||p.people.length>15||p.chores.length>20||p.cells.length!==7*p.chores.length||![...p.people,...p.chores].every(x=>typeof x==="string"&&x.trim()&&x.length<=60)||!p.cells.every(c=>c&&typeof c.person==="string"&&(c.person===""||p.people.includes(c.person))&&typeof c.done==="boolean"))return reply({error:"Invalid plan"},400);
 await db.prepare("INSERT INTO household_rota(week,plan) VALUES(?,?) ON CONFLICT(week) DO UPDATE SET plan=excluded.plan").bind(week,JSON.stringify(p)).run();
 return reply({ok:true});
}
