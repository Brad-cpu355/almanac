(() => {
const root=document.getElementById("view-vault");
if(!root)return;
const cats=["Renovation & House","Kids & School","Car","Dog","Insurance & Finance","Other"];
const $=id=>document.getElementById(id);
const status=$("vaultStatus");
let docs=[],busy=false,pollTimer;
function node(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
async function api(path,method="GET",body){
 const res=await fetch("/api/vault"+path,{method,cache:"no-store",headers:body&&!(body instanceof FormData)?{"Content-Type":"application/json"}:{},body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
 const data=await res.json();if(!res.ok)throw Error(data.error||"Vault unavailable");return data;
}
async function run(fn){if(busy)return;busy=true;status.textContent="Working…";try{await fn();status.textContent="";}catch(e){status.textContent=e.message;}finally{busy=false;}}
function button(text,fn){const b=node("button",text);b.type="button";b.className="btn btn-ghost";b.onclick=()=>run(fn);return b;}
function link(id,title){const a=node("a",title);a.href="/api/vault/files/"+encodeURIComponent(id);return a;}
function render(){
 const list=$("vaultDocs");list.replaceChildren();
 const q=$("vaultFilter").value.toLowerCase(),cat=$("vaultCategory").value;
 for(const d of docs.filter(d=>(!cat||d.category===cat)&&[d.title,d.summary,d.tags,d.original_filename].join(" ").toLowerCase().includes(q))){
 const card=node("article");card.className="vault-card";
 card.append(node("h3",d.title),node("p",d.category+" · "+d.status),node("p",d.summary),node("p",d.uploaded_by+" · "+d.created_at));
 if(d.processing_error)card.append(node("p",d.status==="pending"?d.processing_error+" Automatic retry is scheduled.":d.processing_error));
 let tags=[];try{tags=JSON.parse(d.tags);}catch{}
 card.append(node("p",tags.join(", ")),link(d.id,"Download original"));
 const actions=node("div");actions.className="vault-actions";
 actions.append(button("Edit",async()=>{const title=prompt("Title",d.title);if(title===null)return;const category=prompt("Category: "+cats.join(" / "),d.category);if(category===null)return;const value=prompt("Tags (comma separated)",tags.join(", "));if(value===null)return;await api("/documents/"+d.id,"PATCH",{title,category,tags:value.split(",").map(x=>x.trim()).filter(Boolean)});await load();}));
 if(d.status==="failed")actions.append(button("Retry",async()=>{await api("/retry/"+d.id,"POST");await load();}));
 actions.append(button("Delete",async()=>{if(confirm("Delete this document permanently?")){await api("/documents/"+d.id,"DELETE");await load();}}));
 card.append(actions);list.append(card);
 }
 if(!list.children.length)list.append(node("p","No matching documents."));
}
function schedulePoll(){
 clearTimeout(pollTimer);
 if(!root.classList.contains("active")||document.hidden||!docs.some(d=>d.status==="pending"||d.status==="processing"))return;
 pollTimer=setTimeout(async()=>{
  if(document.hidden||!root.classList.contains("active"))return;
  if(busy){schedulePoll();return;}
  busy=true;
  try{await load();}catch(e){status.textContent=e.message;schedulePoll();}
  finally{busy=false;}
 },3000);
}
async function load(){docs=(await api("/documents")).documents;render();schedulePoll();}
document.addEventListener("visibilitychange",schedulePoll);
for(const c of cats){const o=node("option",c);o.value=c;$("vaultCategory").append(o);}
$("vaultFilter").oninput=render;$("vaultCategory").onchange=render;
$("vaultUpload").onsubmit=e=>{e.preventDefault();run(async()=>{const f=new FormData(e.target);await api("/upload","POST",f);e.target.reset();await load();});};
$("vaultNote").onsubmit=e=>{e.preventDefault();run(async()=>{await api("/note","POST",{text:$("vaultNoteText").value});e.target.reset();await load();});};
$("vaultAsk").onsubmit=e=>{e.preventDefault();run(async()=>{const out=$("vaultAnswer");out.replaceChildren();const r=await api("/ask","POST",{question:$("vaultQuestion").value});out.append(node("p",r.answer||"No supporting documents found."));for(const s of r.sources||[]){const p=node("p");p.append(link(s.id,"["+s.source+"] "+s.title));out.append(p);}});};
window.refreshVault=()=>run(load);
})();
