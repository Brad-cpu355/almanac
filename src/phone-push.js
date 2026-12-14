import { verifiedAccessEmail } from "./budget-access.js";

const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const encodeJson = value => encode(new TextEncoder().encode(JSON.stringify(value)));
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

export function pushEndpoint(value) {
  if(typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const allowed = ["fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"];
    if(url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return null;
    if(!allowed.includes(url.hostname) && !url.hostname.endsWith(".web.push.apple.com")) return null;
    return url;
  } catch {
    return null;
  }
}

export async function handlePhonePush(request,env,url) {
  const email = await verifiedAccessEmail(request,env.VAULT_ACCESS_ISSUER,env.VAULT_ACCESS_AUDIENCE);
  const allow = (env.VAULT_ALLOWED_EMAILS||"").toLowerCase().split(",").map(value=>value.trim());
  if(!email || !allow.includes(email.toLowerCase())) return reply({error:"Forbidden"},403);

  if(request.method === "GET") return reply({publicKey:(await keys(env.DB)).public_key});
  if(request.method !== "POST") return reply({error:"Method not allowed"},405);
  if(request.headers.get("Origin") !== url.origin) return reply({error:"Forbidden"},403);
  let body;
  try { body = await request.json(); } catch { return reply({error:"Invalid request"},400); }
  const endpoint = pushEndpoint(body?.endpoint);
  if(!endpoint) return reply({error:"Unsupported push subscription"},400);
  const {public_key,private_jwk} = await keys(env.DB);
  const key = await crypto.subtle.importKey("jwk",JSON.parse(private_jwk),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const claims = {aud:endpoint.origin,exp:Math.floor(Date.now()/1000)+3600,sub:url.origin};
  const token = encodeJson({typ:"JWT",alg:"ES256"})+"."+encodeJson(claims);
  const sig = encode(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,new TextEncoder().encode(token)));
  // A test notification has no payload. Its text is supplied by the service worker.
  const response = await fetch(endpoint,{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
    headers:{TTL:"60",Authorization:"vapid t="+token+"."+sig+", k="+public_key}
  }).catch(()=>null);
  if(!response?.ok) return reply({error:"The phone push service did not accept the test.",expired:[404,410].includes(response?.status)},502);
  return reply({accepted:true});
}
