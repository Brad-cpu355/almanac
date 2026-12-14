import { verifiedAccessEmail } from "./budget-access.js";

const stockholm=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"});
const stockholmTime=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const dayMs=86400000;
const offset=(date,days)=>new Date(Date.parse(date)+days*dayMs).toISOString().slice(0,10);
const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));

function occurs(event,date){
  if(date<event.date || event.skippedDates?.includes(date))return false;
  const repeat=event.repeat || (event.recurring?"yearly":"");
  if(!repeat)return date<=(event.endDate || event.date);
  if(event.repeatUntil && date>event.repeatUntil)return false;
  if(repeat==="weekly")return (Date.parse(date)-Date.parse(event.date))%(7*dayMs)===0;
  if(repeat==="monthly")return date.slice(8)===event.date.slice(8);
  return repeat==="yearly" && date.slice(5)===event.date.slice(5);
}

export async function buildRoundup(db,email,timestamp,mapEvent){
  const today=stockholm.format(timestamp);
  const end=offset(today,6);
  const queries=[
    ["SELECT * FROM events WHERE date<=?",end],
    ["SELECT text,due_date FROM tasks WHERE done=0 AND due_date<>'' AND due_date<=? ORDER BY due_date",end],
    ["SELECT name, COALESCE(cancellation_deadline,renewal_date) AS due_date FROM renewals WHERE status IN ('active','review') AND (owner_email=? OR visibility='shared') AND COALESCE(cancellation_deadline,renewal_date)<=? ORDER BY due_date",email,end],
    ["SELECT COUNT(*) AS count FROM school_email_suggestions WHERE review_status='pending' AND lower(sender) NOT LIKE '%maria.rosenqvist@malmo.se%'"],
    ["SELECT COUNT(*) AS count FROM personal_email_suggestions WHERE review_status='pending'"]
  ];
  const [events,tasks,renewals,school,personal]=await Promise.all(queries.map(async ([sql,...args],index)=>{
    try{
      const statement=db.prepare(sql);
      return (await (args.length?statement.bind(...args):statement).all()).results;
    }catch(error){
      if(index>=3 && /no such table/i.test(error.message))return [{count:0}];
      throw error;
    }
  }));
  const mapped=events.map(mapEvent);
  const calendar=[];
  for(let i=0;i<7;i++){
    const date=offset(today,i);
    for(const event of mapped){
      if(occurs(event,date))calendar.push({date,label:(event.time?event.time+" · ":"")+event.title});
    }
  }
  calendar.sort((a,b)=>a.date.localeCompare(b.date)||a.label.localeCompare(b.label));
  const deadlines=[...tasks.map(task=>({date:task.due_date,label:task.text})),...renewals.map(renewal=>({date:renewal.due_date,label:renewal.name}))]
    .sort((a,b)=>a.date.localeCompare(b.date));
  const line=item=>item.date+" · "+item.label.replace(/[\r\n]+/g," ");
  const sections=[
    ["Due or overdue",deadlines.filter(item=>item.date<=today)],
    ["Coming up",deadlines.filter(item=>item.date>today)],
    ["Calendar",calendar],
  ].map(([title,rows])=>({title,items:rows.slice(0,40).map(line),more:rows.length>40}));
  const subject="Almanac weekly roundup · "+today+" to "+end;
  const gmailTitle="Gmail suggestions awaiting review";
  const gmailCount="School: "+school[0].count+" · Personal: "+personal[0].count;
  const moreText="Open Almanac to see the rest.";
  const text=[subject,...sections.map(({title,items,more})=>
    [title,...(items.length?items:["None"]),...(more?[moreText]:[])].join("\n")),
    gmailTitle+"\n"+gmailCount].join("\n\n");
  const heading=title=>'<h2 style="margin:22px 0 6px;font-size:19px;line-height:1.35">'+escapeHtml(title)+'</h2>';
  const html='<h1 style="margin:0 0 16px;font-size:24px;line-height:1.3">'+escapeHtml(subject)+'</h1>'+
    sections.map(({title,items,more})=>heading(title)+(items.length
      ? '<ul style="margin:0;padding-left:22px">'+items.map(item=>'<li>'+escapeHtml(item)+'</li>').join("")+'</ul>'
      : '<p style="margin:0">None</p>')+(more?'<p>'+moreText+'</p>':"")).join("")+
    heading(gmailTitle)+'<p style="margin:0">'+escapeHtml(gmailCount)+'</p>';
  return {subject,text,html,today};
}

function recipient(env){
  return env.ROUNDUP_TO_EMAIL?.trim().toLowerCase();
}

export async function runWeeklyRoundup(env,time,mapEvent){
  const to=recipient(env);
  if(!to || !env.ROUNDUP_FROM_EMAIL || !env.RESEND_API_KEY)return;
  if(stockholmTime.format(time)!=="18:00" || new Date(stockholm.format(time)).getUTCDay()!==0)return;
  await sendRoundup(env,time,mapEvent,to);
}

async function sendRoundup(env,time,mapEvent,to,test=false){
  const {subject,text,html,today}=await buildRoundup(env.DB,to,time,mapEvent);
  const base=env.VAULT_DEVELOPMENT==="true"?"https://almanac-dev.brad11man.workers.dev/":"https://almanac.brad11man.workers.dev/";
  const key=test?"test-html-"+Math.floor(time/3600000):today;
  const response=await fetch("https://api.resend.com/emails",{
    method:"POST",redirect:"manual",signal:AbortSignal.timeout(10000),
    headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"almanac-weekly-"+new URL(base).hostname+"-"+key},
    body:JSON.stringify({
      from:env.ROUNDUP_FROM_EMAIL,to:[to],subject:test?"Test · "+subject:subject,
      text:text+"\n\nOpen Almanac\n"+base,
      html:'<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">'+html+
        '<p style="margin-top:24px"><a href="'+escapeHtml(base)+'">Open Almanac</a></p></div>'
    })
  });
  if(!response.ok)throw new Error("Weekly roundup email failed (HTTP "+response.status+")");
}

export async function previewWeeklyRoundup(request,env,mapEvent){
  if(env.VAULT_DEVELOPMENT!=="true")return new Response("Not found",{status:404});
  const email=await verifiedAccessEmail(request,env.VAULT_ACCESS_ISSUER,env.VAULT_ACCESS_AUDIENCE);
  const owners=(env.VAULT_ALLOWED_EMAILS||"").toLowerCase().split(",").map(value=>value.trim());
  if(!email || !owners.includes(email.toLowerCase()))return new Response("Forbidden",{status:403});
  const sending=recipient(env)===email.toLowerCase() && !!env.ROUNDUP_FROM_EMAIL && !!env.RESEND_API_KEY;
  if(request.method==="POST"){
    const headers={"Cache-Control":"no-store"};
    if(request.headers.get("Origin")!==new URL(request.url).origin)return Response.json({error:"Forbidden"},{status:403,headers});
    if(!sending)return Response.json({error:"The email sender or recipient is not configured for this account."},{status:409,headers});
    try{
      await sendRoundup(env,Date.now(),mapEvent,email.toLowerCase(),true);
      return Response.json({accepted:true},{headers});
    }catch(error){
      const status=error.message.match(/\(HTTP (\d{3})\)$/)?.[1];
      return Response.json({error:status?"Email provider rejected the test (HTTP "+status+").":"Could not send the test roundup."},{status:502,headers});
    }
  }
  if(request.method!=="GET")return new Response("Method not allowed",{status:405});
  const roundup=await buildRoundup(env.DB,email.toLowerCase(),Date.now(),mapEvent);
  return Response.json({text:roundup.text,sending},
    {headers:{"Cache-Control":"no-store"}});
}
