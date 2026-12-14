import { verifiedAccessEmail } from "./budget-access.js";

const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const encodeJson = value => encode(new TextEncoder().encode(JSON.stringify(value)));
const decode = value => Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const utf8 = value => new TextEncoder().encode(value);
function join(...parts){
  const result=new Uint8Array(parts.reduce((size,part)=>size+part.byteLength,0));
  let offset=0;
  for(const part of parts){result.set(part,offset);offset+=part.byteLength;}
  return result;
}

async function encryptPush(subscription,message){
  const receiver=decode(subscription.p256dh);
  const auth=decode(subscription.auth);
  if(receiver.length!==65 || auth.length!==16) throw new Error("Invalid subscription keys");
  const peer=await crypto.subtle.importKey("raw",receiver,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const sender=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const senderKey=new Uint8Array(await crypto.subtle.exportKey("raw",sender.publicKey));
  const shared=await crypto.subtle.deriveBits({name:"ECDH",public:peer},sender.privateKey,256);
  async function hkdf(input,salt,info,bits){
    const key=await crypto.subtle.importKey("raw",input,"HKDF",false,["deriveBits"]);
    return crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,bits);
  }
  const material=await hkdf(shared,auth,join(utf8("WebPush: info\0"),receiver,senderKey),256);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const aes=await hkdf(material,salt,utf8("Content-Encoding: aes128gcm\0"),128);
  const iv=await hkdf(material,salt,utf8("Content-Encoding: nonce\0"),96);
  const key=await crypto.subtle.importKey("raw",aes,"AES-GCM",false,["encrypt"]);
  const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,join(utf8(JSON.stringify(message)),Uint8Array.of(2)));
  return join(salt,Uint8Array.of(0,0,16,0,senderKey.length),senderKey,new Uint8Array(encrypted));
}
const reply = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"no-store"}});

async function keys(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS phone_push_keys (id INTEGER PRIMARY KEY CHECK(id=1), public_key TEXT NOT NULL, private_jwk TEXT NOT NULL)").run();
  const select = db.prepare("SELECT public_key, private_jwk FROM phone_push_keys WHERE id=1");
  const existing = await select.first();
  if (existing) return existing;
  const pair = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const publicKey = encode(await crypto.subtle.exportKey("raw",pair.publicKey));
  const privateJwk = JSON.stringify(await crypto.subtle.exportKey("jwk",pair.privateKey));
  await db.prepare("INSERT OR IGNORE INTO phone_push_keys VALUES (1,?,?)").bind(publicKey,privateJwk).run();
  return select.first();
}

export function inspectPushEndpoint(value) {
  if(typeof value !== "string" || !value.trim()) return {error:"The phone did not provide a push address."};
  if(value.length>8192) return {error:"The phone’s push address is too long."};
  try {
    const url = new URL(value);
    const allowed = ["fcm.googleapis.com","updates.push.services.mozilla.com"];
    const host=url.hostname.replace(/\.$/,"");
    const provider=allowed.includes(host) || host==="push.apple.com" ||
      host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com");
    if(!provider){
      const label=/^[a-z0-9.-]{1,253}$/i.test(host)?host:"unrecognised hostname";
      return {error:"Unsupported push provider ("+label+")."};
    }
    if(url.protocol!=="https:" || url.port || url.username || url.password)
      return {error:"Invalid connection details for push provider ("+host+")."};
    url.hostname=host;
    url.hash="";
    return {endpoint:url};
  } catch {
    return {error:"The phone’s push address is invalid."};
  }
}

export async function handlePhonePush(request,env,url,buildWashTest) {
  const isDev=env.VAULT_DEVELOPMENT==="true";
  const host=isDev?"almanac-dev.brad11man.workers.dev":"almanac.brad11man.workers.dev";
  if(url.origin!=="https://"+host) return reply({error:"Not found"},404);
  const email = await verifiedAccessEmail(request,env.VAULT_ACCESS_ISSUER,env.VAULT_ACCESS_AUDIENCE);
  const allow = (env.VAULT_ALLOWED_EMAILS||"").toLowerCase().split(",").map(value=>value.trim());
  if(!email || !allow.includes(email.toLowerCase())) return reply({error:"Forbidden"},403);

  if(request.method === "GET") return reply({publicKey:(await keys(env.DB)).public_key});
  if(request.method !== "POST") return reply({error:"Method not allowed"},405);
  if(request.headers.get("Origin") !== url.origin) return reply({error:"Forbidden"},403);
  let body;
  try { body = await request.json(); } catch { return reply({error:"Invalid request"},400); }
  if(!isDev && !["enable-wash","disable-wash"].includes(body?.action)) return reply({error:"Not found"},404);
  const {endpoint,error}=inspectPushEndpoint(body?.endpoint);
  if(!endpoint) return reply({error},400);
  if(body.action==="test-wash"){
    if(!validWashPushProfile(body.profile))return reply({error:"Enter valid wash settings first."},400);
    const message=await buildWashTest(body.profile);
    if(!message)return reply({error:"No full wash fits the available complete SE4 price day."},409);
    const response=await sendPhonePush(env,url.origin,endpoint,body.keys,message,120);
    return response.ok?reply({accepted:true,day:message.day,body:message.body}):response;
  }
  if(body.action==="disable-wash"){
    await ensureWashPush(env.DB);
    await env.DB.prepare("DELETE FROM wash_push_devices WHERE endpoint=? AND owner=?").bind(endpoint.href,email).run();
    return reply({enabled:false});
  }
  if(body.action==="enable-wash"){
    const profile=body.profile;
    if(!validWashPushProfile(profile))return reply({error:"Enter valid wash settings first."},400);
    try { await encryptPush(body.keys,{test:true}); }
    catch { return reply({error:"Invalid phone subscription keys."},400); }
    await ensureWashPush(env.DB);
    await env.DB.prepare(`INSERT INTO wash_push_devices (endpoint,owner,keys_json,profile_json)
      VALUES (?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET keys_json=excluded.keys_json,profile_json=excluded.profile_json
      WHERE owner=excluded.owner`)
      .bind(endpoint.href,email,JSON.stringify(body.keys),JSON.stringify(profile)).run();
    return reply({enabled:true});
  }
  return sendPhonePush(env,url.origin,endpoint,body.keys,{test:true},60);
}

export async function ensureWashPush(db){
  await db.prepare(`CREATE TABLE IF NOT EXISTS wash_push_devices (
    endpoint TEXT PRIMARY KEY, owner TEXT NOT NULL, keys_json TEXT NOT NULL, profile_json TEXT NOT NULL,
    delivery_day TEXT, claim_until INTEGER NOT NULL DEFAULT 0
  )`).run();
}

function validWashPushProfile(profile){
  return profile && Number.isInteger(profile.minutes) && profile.minutes>=1 && profile.minutes<=1440 &&
    Number.isFinite(profile.kwh) && profile.kwh>=0.01 && profile.kwh<=100 &&
    Number.isFinite(profile.extra) && profile.extra>=0 && profile.extra<=100;
}

export async function sendPhonePush(env,origin,endpoint,subscription,message,ttl){
  let payload;
  try { payload=await encryptPush(subscription,message); }
  catch { return reply({error:"Invalid phone subscription keys. Reload Almanac and try again."},400); }
  const {public_key,private_jwk} = await keys(env.DB);
  const key = await crypto.subtle.importKey("jwk",JSON.parse(private_jwk),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const claims = {aud:endpoint.origin,exp:Math.floor(Date.now()/1000)+3600,sub:origin};
  const token = encodeJson({typ:"JWT",alg:"ES256"})+"."+encodeJson(claims);
  const sig = encode(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,new TextEncoder().encode(token)));
  const response = await fetch(endpoint,{
    method:"POST",redirect:"manual",signal:AbortSignal.timeout(10000),
    headers:{TTL:String(ttl),"Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream",Authorization:"vapid t="+token+"."+sig+", k="+public_key},
    body:payload
  }).catch(error=>{
    console.warn("Web Push request failed",endpoint.hostname,error.name);
    return null;
  });
  if(!response?.ok){
    const detail=await response?.json().catch(()=>null);
    const reason=typeof detail?.reason==="string" && /^[A-Za-z0-9_]{1,60}$/.test(detail.reason) ? " "+detail.reason : "";
    const status=response ? "HTTP "+response.status+reason : "connection failed";
    return reply({error:"Phone push test failed ("+status+").",expired:[404,410].includes(response?.status)},502);
  }
  return reply({accepted:true});
}
