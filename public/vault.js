(() => {
const root=document.getElementById("view-vault");
if(!root)return;
const cats=["Renovation & House","Kids & School","Car","Dog","Insurance & Finance","Books","Health & Medical","Computers & Tech","Other"];
const categoryIcons=["house","school","car","paw","wallet","book","medical","computer","folder"];
const categoryColors=["personal","school","work","family","lotta","school","personal","work","other"];
const iconPaths={
 house:"m3 10 9-7 9 7M5 9v12h5v-6h4v6h5V9",
 school:"m2 9 10-5 10 5-10 5-10-5Zm4 2v5c3 3 9 3 12 0v-5m4-2v7",
 car:"m5 8 2-4h10l2 4M5 17v2m14-2v2M4 17h16a1 1 0 0 0 1-1v-4l-2-4H5l-2 4v4a1 1 0 0 0 1 1Zm2-4h2m8 0h2",
 paw:"M6 17c0-2 2-5 6-5s6 3 6 5c0 3-3 3-6 2-3 1-6 1-6-2ZM5 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm5-4a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm5 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm5 4a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
 wallet:"M20 8V5H5a2 2 0 0 0 0 4h15v11H5a2 2 0 0 1-2-2V7m17 5h-5a2 2 0 0 0 0 4h5",
 book:"M12 5c-2-2-6-2-9-1v15c3-1 7-1 9 1 2-2 6-2 9-1V4c-3-1-7-1-9 1Zm0 0v15",
 medical:"M4 7h16v13H4ZM9 7V4h6v3m-3 3v7m-3.5-3.5h7",
 computer:"M3 4h18v13H3Zm9 13v4m-4 0h8",
 folder:"M3 19V5h6l2 3h10v11H3Z",
 lock:"M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5V10Zm7 4v3",
 send:"m21 3-6 18-4-8-8-4 18-6ZM11 13l10-10",
 camera:"M3 7h4l2-3h6l2 3h4v13H3V7Zm9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
 upload:"M12 16V3m-5 5 5-5 5 5M3 16v5h18v-5",
 pencil:"m4 16-1 5 5-1L21 7l-4-4L4 16Zm11-11 4 4M4 16l4 4",
 file:"M6 3h9l4 4v14H6V3Zm8 0v5h5m-9 4h5m-5 4h5",
};
const $=id=>document.getElementById(id);
const status=$("vaultStatus");
const statusNames={pending:"Queued",processing:"Processing",ready:"Ready",failed:"Failed"};
const displayStatus=d=>d.ai_processing_enabled===0?"Stored — no AI":statusNames[d.status];
function aiChoice(){
 const label=node("div"),heading=node("label","Document processing"),check=node("select");
 check.id="vault-processing-"+crypto.randomUUID();heading.htmlFor=check.id;
 label.style.cssText="display:grid;gap:6px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2);margin:8px 0;grid-column:1/-1;width:100%;box-sizing:border-box";
 heading.style.fontWeight="600";check.style.cssText="width:100%;min-height:40px";
 check.append(new Option("Process with AI","ai"),new Option("Store only — no AI","store"));check.value="ai";
 const hint=node("small","Extract text and make the document searchable.");hint.style.opacity=".8";
 check.onchange=()=>{hint.textContent=check.value==="ai"?"Extract text and make the document searchable.":"No AI usage. Process later if needed.";};
 label.append(heading,check,hint);return {label,check};
}
let docs=[],busy=false,pollTimer,recentUpload,currentAnswer,answerRequest=0;
function node(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function icon(name){
 const ns="http://www.w3.org/2000/svg";
 const svg=document.createElementNS(ns,"svg");
 const path=document.createElementNS(ns,"path");
 svg.setAttribute("viewBox","0 0 24 24");
 svg.setAttribute("aria-hidden","true");
 svg.classList.add("vault-icon");
 path.setAttribute("d",iconPaths[name]);
 svg.append(path);
 return svg;
}
async function api(path,method="GET",body){
 if(location.protocol==="file:")throw Error("Open the development Vault to use this action.");
 const res=await fetch("/api/vault"+path,{method,cache:"no-store",headers:body&&!(body instanceof FormData)?{"Content-Type":"application/json"}:{},body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
 const data=await res.json();if(!res.ok)throw Error(data.error||"Vault unavailable");return data;
}
async function run(fn){if(busy)return;busy=true;status.textContent="Working…";try{await fn();status.textContent="";}catch(e){status.textContent=e.message;}finally{busy=false;}}
function button(text,fn){const b=node("button",text);b.type="button";b.className="btn btn-ghost";b.onclick=()=>run(fn);return b;}
function link(id,title){const a=node("a",title);a.href="/api/vault/files/"+encodeURIComponent(id);return a;}
function showView(view){
 for(const panel of root.querySelectorAll("[data-vault-panel]"))panel.hidden=panel.dataset.vaultPanel!==view;
 for(const control of root.querySelectorAll("[data-vault-view]")){
  if(control.dataset.vaultView===view)control.setAttribute("aria-current","true");
  else control.removeAttribute("aria-current");
 }
 $("vaultAddPanel").hidden=view==="documents";
}
let vaultLinks=null;
async function renewalRequest(path,method="GET",body){
 const res=await fetch("/api/renewals"+path,{method,cache:"no-store",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});
 const data=await res.json();
 if(!res.ok)throw Error(data.error||"Reminders unavailable");
 return data;
}
const reviewData=d=>renewalRequest("/vault-review","POST",{documentId:d.id});
async function manage(d){
 const {showReview}=await import("./vault-review.js");
 await showReview(d,{reviewData,renewalRequest,load,extract:async()=>{
   const result=await api("/renewal-extraction","POST",{documentId:d.id});
   await refreshAiBudget();
   return result;
 }});
}
function showRecent(){
 const recent=$("vaultRecent");
 if(!recentUpload)return;
 const doc=docs.find(d=>d.id===recentUpload.id)||recentUpload;
 recent.hidden=false;
 recent.replaceChildren(node("strong",doc.title+" · "+displayStatus(doc)));
 if(doc.processing_error)recent.append(node("p",doc.processing_error));
 if(doc.status==="ready"){
   const hint=node("p","Checking for reminders…");
   recent.append(hint,button("Manage reminders",()=>manage(doc)));
   if(!recentUpload.review)recentUpload.review=Promise.all([reviewData(doc),import("./vault-review.js")]);
   recentUpload.review.then(([data,ui])=>{
     if(hint.isConnected)hint.textContent=ui.reviewSummary(data);
   }).catch(()=>{
     if(hint.isConnected)hint.textContent="Automatic check unavailable. Try Manage reminders.";
     if(recentUpload?.id===doc.id)delete recentUpload.review;
   });
 }
 recent.append(button("View document",async()=>{
   $("vaultCategory").value="";$("vaultFilter").value="";
   showView("documents");render();
   const card=document.getElementById("vault-card-"+doc.id);
   card?.focus();card?.scrollIntoView({block:"center"});
 }));
 const dismiss=node("button","Dismiss");dismiss.type="button";dismiss.className="btn btn-ghost";
 dismiss.onclick=()=>{recentUpload=null;recent.hidden=true;recent.replaceChildren();};
 recent.append(dismiss);
}
const vaultTimestampFormatter = new Intl.DateTimeFormat("en-GB", {
 timeZone:"Europe/Stockholm", day:"numeric", month:"short", year:"numeric",
 hour:"2-digit", minute:"2-digit", hourCycle:"h23", timeZoneName:"short",
});
function formatVaultTimestamp(value){
 if(!value)return "";
 // D1 CURRENT_TIMESTAMP is UTC without an explicit offset.
 const utc=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
  ? value.replace(" ","T")+"Z" : value;
 const date=new Date(utc);
 return Number.isNaN(date.getTime()) ? value : vaultTimestampFormatter.format(date);
}
let thumbMode="adaptive";try{thumbMode=localStorage.getItem("vaultThumbMode")||"adaptive";}catch{}
const thumbCache=new Map(),thumbPending=new Map();
const thumbObserver=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){thumbObserver.unobserve(entry.target);entry.target.loadThumb();}}},{rootMargin:"80px"});
let pdfModule;
async function renderPdfPage(bytes,maxSize,pageNumber=1){
 const lib=await (pdfModule??=import("/vendor/pdfjs/pdf.mjs"));
 lib.GlobalWorkerOptions.workerSrc="/vendor/pdfjs/pdf.worker.mjs";
 const task=lib.getDocument({data:bytes,isEvalSupported:false,enableXfa:false});
 try{
  const pdf=await task.promise;const page=await pdf.getPage(pageNumber);
  const base=page.getViewport({scale:1});const viewport=page.getViewport({scale:Math.min(3,maxSize/Math.max(base.width,base.height))});
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
  await page.render({canvas,canvasContext:canvas.getContext("2d"),viewport}).promise;
  return {canvas,pages:pdf.numPages};
 }finally{await task.destroy();}
}
async function imageThumb(d){
 if(thumbCache.has(d.id))return thumbCache.get(d.id);
 if(thumbPending.has(d.id))return thumbPending.get(d.id);
 const task=(async()=>{
  const endpoint="/api/vault/thumbnail/"+encodeURIComponent(d.id);
  let response=await fetch(endpoint),blob;
  if(response.ok)blob=await response.blob();
  else if(response.status===404){
   response=await fetch("/api/vault/files/"+encodeURIComponent(d.id));if(!response.ok)throw Error("Image unavailable");
   let canvas;
   if(d.file_type==="application/pdf"){({canvas}=await renderPdfPage(new Uint8Array(await response.arrayBuffer()),200));}else{
   const bitmap=await createImageBitmap(await response.blob());
   const scale=Math.min(1,200/Math.max(bitmap.width,bitmap.height));
   canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();}
   blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",0.75));
   if(!blob||blob.type!=="image/webp")throw Error("Thumbnail unsupported");
   await fetch(endpoint,{method:"PUT",headers:{"Content-Type":"image/webp"},body:blob});
  }else throw Error("Thumbnail unavailable");
  const url=URL.createObjectURL(blob);thumbCache.set(d.id,url);return url;
 })();thumbPending.set(d.id,task);try{return await task;}finally{thumbPending.delete(d.id);}
}
async function previewVaultImage(d,attachment=null){
 const response=attachment?await fetch("/api/vault/gmail/preview",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messageId:attachment.messageId,partId:attachment.partId})}):await fetch("/api/vault/files/"+encodeURIComponent(d.id));if(!response.ok)throw Error("Preview unavailable");
 if(d.file_type==="text/plain"){const dialog=node("dialog");dialog.style.cssText="background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:14px;width:min(900px,92vw);max-height:90vh;overflow:auto;padding:16px";const close=node("button","Close");close.type="button";close.className="btn btn-ghost";close.onclick=()=>dialog.close();const pre=node("pre",(await response.text()).slice(0,200000));pre.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere";dialog.append(node("h3",d.title),close,pre);dialog.addEventListener("close",()=>dialog.remove());document.body.append(dialog);dialog.showModal();return;}
 if(d.file_type==="application/pdf"){
  const bytes=new Uint8Array(await response.arrayBuffer());
  const dialog=node("dialog");dialog.style.cssText="background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:14px;width:min(900px,92vw);max-height:90vh;overflow:auto;padding:16px";
  const close=node("button","Close"),prev=node("button","Previous"),next=node("button","Next"),label=node("span"),area=node("div");let page=1,pages=1;
  for(const b of [close,prev,next]){b.type="button";b.className="btn btn-ghost";}
  async function show(){prev.disabled=next.disabled=true;try{const result=await renderPdfPage(bytes.slice(),1600,page);pages=result.pages;result.canvas.style.cssText="display:block;width:100%;height:auto";area.replaceChildren(result.canvas);label.textContent="Page "+page+" of "+pages;}catch{area.textContent="PDF preview unavailable";}finally{prev.disabled=page<=1;next.disabled=page>=pages;}}
  close.onclick=()=>dialog.close();prev.onclick=()=>{if(page>1){page--;show();}};next.onclick=()=>{if(page<pages){page++;show();}};
  const controls=node("div");controls.style.cssText="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0";controls.append(prev,label,next,close);dialog.append(node("h3",d.title),controls,area);dialog.addEventListener("close",()=>dialog.remove());document.body.append(dialog);dialog.showModal();await show();return;
 }
 const url=URL.createObjectURL(new Blob([await response.blob()],{type:d.file_type}));
 const dialog=node("dialog");dialog.style.cssText="background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:14px;width:min(900px,92vw);max-height:90vh;overflow:auto;padding:16px";
 const close=node("button","Close");close.className="btn btn-ghost";close.onclick=()=>dialog.close();
 const img=node("img");img.src=url;img.alt=d.title;img.style.cssText="display:block;width:100%;height:auto;margin-top:12px";
 dialog.append(node("h3",d.title),close,img);dialog.addEventListener("close",()=>{URL.revokeObjectURL(url);dialog.remove();});document.body.append(dialog);dialog.showModal();
}
const textFormats=new Map([
 ["application/vnd.openxmlformats-officedocument.wordprocessingml.document","DOCX"],
 ["multipart/related","WEB"],["text/html","WEB"],["text/plain","TXT"]
]);
function textThumbnail(thumb,d,format){
 const page=node("span"),excerpt=node("span",d.title);
 page.className="vault-text-page";
 page.dataset.format=format;
 page.setAttribute("aria-hidden","true");
 page.append(node("strong",format),excerpt);
 thumb.append(page);
 thumb.onclick=()=>run(()=>showExtractedText(d));
 thumb.loadThumb=async()=>{
  try{
   const data=await api("/text/"+encodeURIComponent(d.id)+"?preview=1");
   excerpt.textContent=data.excerpt?.trim()||d.title;
  }catch{ /* Keep the titled page clickable when the excerpt is unavailable. */ }
 };
}
async function showExtractedText(d){
 const data=await api("/text/"+d.id);
 const dialog=node("dialog"),close=node("button","Close");
 close.type="button";close.onclick=()=>dialog.close();
 dialog.addEventListener("close",()=>dialog.remove());
 const pre=node("pre",data.sections.map(s=>"Section "+(s.chunk_index+1)+"\n"+s.chunk_text).join("\n\n"));
 pre.style.whiteSpace="pre-wrap";pre.style.overflowWrap="anywhere";
 dialog.style.maxWidth="90vw";dialog.style.maxHeight="85vh";
 dialog.append(node("h3",data.title),close,pre);
 document.body.append(dialog);dialog.showModal();
}
function render(){
 const expanded=new Set(Array.from($("vaultDocs").querySelectorAll("details[open]"),n=>n.closest("article").id));
 const list=$("vaultDocs");thumbObserver.disconnect();list.replaceChildren();
 if(!$("vaultThumbMode")){const label=node("label","Thumbnails ");const select=node("select");select.id="vaultThumbMode";select.append(new Option("Adaptive","adaptive"),new Option("Desktop only","desktop"),new Option("Off","off"));select.value=thumbMode;select.onchange=()=>{thumbMode=select.value;try{localStorage.setItem("vaultThumbMode",thumbMode);}catch{}render();};label.append(select);label.style.cssText="display:flex;align-items:center;gap:8px;margin:8px 0";list.before(label);}
 const q=$("vaultFilter").value.toLowerCase(),cat=$("vaultCategory").value;
 for(const d of docs){
 if(cat&&d.category!==cat)continue;
 const linked=vaultLinks?.links.filter(l=>l.document_id===d.id)||[];
 const profiles=vaultLinks?.profiles.filter(l=>l.document_id===d.id)||[];
 if(q&&![d.title,d.summary,d.tags,d.original_filename,...linked.map(l=>l.name),...profiles.flatMap(p=>[p.name,p.registration])].join(" ").toLowerCase().includes(q))continue;
 const card=node("article");card.className="vault-card";
 card.id="vault-card-"+d.id;card.tabIndex=-1;
 const meta=node("p",[d.category,displayStatus(d),formatVaultTimestamp(d.created_at)].filter(Boolean).join(" · "));meta.className="vault-meta";
 card.append(node("h3",d.title),meta);
 const context=[...profiles.map(p=>[p.name,p.registration!==p.name?p.registration:""].filter(Boolean).join(" · "))];
 if(linked.length)context.push(linked.length+" linked reminder"+(linked.length===1?"":"s"));
 if(context.length)card.append(node("p",context.join(" · ")));
 const more=node("details"),toggle=node("summary","More");
 more.className="vault-more";more.open=expanded.has(card.id);
 toggle.setAttribute("aria-label","More options for "+d.title);
 more.append(toggle);
 if(d.summary)more.append(node("p",d.summary));
 if(d.uploaded_by)more.append(node("p","Uploaded by "+d.uploaded_by));
 if(d.processing_error)card.append(node("p",d.status==="pending"?d.processing_error+" Automatic retry is scheduled.":d.processing_error));
 let tags=[];try{tags=JSON.parse(d.tags);}catch{}
 if(tags.length)more.append(node("p",tags.join(", ")));
 const categoryLabel=node("label","Category");categoryLabel.className="vault-document-category";
 const categorySelect=node("select");
 categorySelect.setAttribute("aria-label","Category for "+d.title);
 categorySelect.append(...cats.map(category=>new Option(category,category)));
 categorySelect.value=d.category;
 categorySelect.onchange=async()=>{
  const category=categorySelect.value;
  categorySelect.value=d.category;
  await run(async()=>{await api("/documents/"+d.id,"PATCH",{category});await load();});
 };
 categoryLabel.append(categorySelect);
 more.append(categoryLabel);
 const format=d.status==="ready"&&textFormats.get(d.file_type);
 if(thumbMode!=="off" && (thumbMode!=="desktop"||matchMedia("(min-width: 700px)").matches) && (format||["image/jpeg","image/png","image/webp","application/pdf"].includes(d.file_type))){
  const content=node("div");content.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:start";
  const details=node("div");details.style.minWidth="0";while(card.firstChild)details.append(card.firstChild);
  const thumb=node("button");thumb.type="button";thumb.title="Preview "+d.title;thumb.setAttribute("aria-label",thumb.title);thumb.style.cssText="width:clamp(52px,12vw,120px);min-height:40px;padding:0;border:0;background:transparent;cursor:pointer";
  if(format)textThumbnail(thumb,d,format);
  else{
  const img=node("img");img.alt="";img.style.cssText="width:100%;max-height:150px;object-fit:contain;border-radius:4px";thumb.append(img);thumb.onclick=()=>run(()=>previewVaultImage(d));thumb.loadThumb=async()=>{try{img.src=await imageThumb(d);img.hidden=false;thumb.querySelector("[data-thumb-error]")?.remove();}catch(e){img.hidden=true;if(!thumb.querySelector("[data-thumb-error]")){const fallback=node("span","Preview unavailable");fallback.dataset.thumbError="true";fallback.style.cssText="display:block;font-size:11px;overflow-wrap:anywhere";thumb.append(fallback);}thumb.title="Preview unavailable: "+e.message;thumb.onclick=()=>run(async()=>{await thumb.loadThumb();if(!img.hidden)await previewVaultImage(d);else throw Error(thumb.title);});}};
  }
  content.append(details,thumb);card.append(content);thumbObserver.observe(thumb);
 }
 const actions=node("div");actions.className="vault-actions";
 const primary=node("div");primary.className="vault-actions vault-primary";
 if(format||["image/jpeg","image/png","image/webp","application/pdf"].includes(d.file_type))
  primary.append(button("Preview",()=>format?showExtractedText(d):previewVaultImage(d)));
 (primary.children.length?actions:primary).append(link(d.id,"Download original"));
 if(d.status!=="ready")actions.append(button("Create reminder manually",async()=>{if(!window.createRenewalFromVault)throw Error("Renewals unavailable");window.createRenewalFromVault(d);}));
 actions.append(button("Source",async()=>{
  const data=await api("/documents/"+d.id);
  const dialog=node("dialog");dialog.style.width="min(560px,90vw)";dialog.style.maxHeight="85vh";dialog.style.overflowWrap="anywhere";dialog.style.cssText+=";box-sizing:border-box;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:20px;font-family:inherit;font-size:inherit;line-height:1.5;overflow:auto;";
  const close=node("button","Close");close.type="button";close.className="btn btn-ghost";close.onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>dialog.remove());
  dialog.append(node("h3","Document source"),node("p",data.document.original_filename||d.title));
  if(data.source?.type==="gmail"){
   for(const [label,value] of [["Sender",data.source.sender],["Subject",data.source.subject],["Date",data.source.date]]){const p=node("p");p.append(node("strong",label+": "),document.createTextNode(value||"Unknown"));dialog.append(p);}
   const emailLink=node("a","Open original email");emailLink.href="https://mail.google.com/mail/u/0/#all/"+encodeURIComponent(data.source.messageId);emailLink.target="_blank";emailLink.rel="noopener noreferrer";emailLink.className="btn btn-ghost";dialog.append(emailLink);
  }else dialog.append(node("p","No Gmail source recorded for this document."));
  const footer=node("div");footer.style.cssText="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:flex-end;border-top:1px solid var(--line);padding-top:12px;margin-top:16px";const emailAction=dialog.querySelector("a");if(emailAction){emailAction.style.cssText="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:40px";footer.append(emailAction);}close.style.cssText="display:inline-flex;align-items:center;justify-content:center;min-height:40px";footer.append(close);dialog.append(footer);document.body.append(dialog);dialog.showModal();
 }));
 if(d.status==="ready"){
  primary.append(button("Manage reminders",()=>manage(d)));
  const ask=node("button","Ask AI");
  ask.type="button";ask.className="btn btn-ghost";
  ask.onclick=()=>{showView("ask");$("vaultAskDocument").value=d.id;$("vaultQuestion").focus();};
  primary.append(ask);
  actions.append(button("Reprocess document",async()=>{if(confirm("Rebuild extracted text from the original file?")){await api("/retry/"+d.id,"POST");await load();}}));
  actions.append(button("View extracted text",()=>showExtractedText(d)));
 }
 actions.append(button("Edit",async()=>{const title=prompt("Title",d.title);if(title===null)return;const value=prompt("Tags (comma separated)",tags.join(", "));if(value===null)return;await api("/documents/"+d.id,"PATCH",{title,tags:value.split(",").map(x=>x.trim()).filter(Boolean)});await load();}));
 const pdf=d.file_type==="application/pdf";
 if(pdf&&["failed","ready"].includes(d.status)){
  (d.status==="failed"&&d.ai_processing_enabled!==0?primary:actions).append(button("Run OCR",async()=>{
   if(!confirm("Read this PDF on your device and rebuild its searchable text with AI? The original file and links will be kept."))return;
   const progress=node("p");progress.setAttribute("role","status");card.append(progress);
   try{
    const response=await fetch("/api/vault/files/"+encodeURIComponent(d.id),{cache:"no-store"});
    if(!response.ok)throw Error("PDF unavailable");
    const {recognizePdf}=await import("./vault-ocr.js");
    const pages=await recognizePdf(await response.blob(),message=>progress.textContent=message);
    await api("/retry/"+d.id,"POST",{pages});
    await load();
   }catch(error){progress.textContent=error.message||"OCR failed. Please retry.";throw error;}
  }));
 }
 if(d.ai_processing_enabled===0)primary.append(button("Process with AI",async()=>{
  if(!confirm("Process this document with AI? This uses your Vault AI budget."))return;
  let body;
  if(pdf){
   const response=await fetch("/api/vault/files/"+encodeURIComponent(d.id),{cache:"no-store"});
   if(!response.ok)throw Error("PDF unavailable");
   const file=await response.blob(),{inspectPdf,recognizePdf}=await import("./vault-ocr.js");
   const inspection=await inspectPdf(file);
   if(inspection.scans.length)body={pages:await recognizePdf(file,message=>status.textContent=message,inspection)};
  }
  await api("/retry/"+d.id,"POST",body);await load();
 }));
 if(d.status==="failed"&&d.ai_processing_enabled!==0&&!(pdf&&/embedded text|OCR/i.test(d.processing_error)))primary.append(button("Retry",async()=>{await api("/retry/"+d.id,"POST");await load();}));
 actions.append(button("Delete",async()=>{if(confirm("Delete this document permanently?")){await api("/documents/"+d.id,"DELETE");if(recentUpload?.id===d.id){recentUpload=null;$("vaultRecent").hidden=true;$("vaultRecent").replaceChildren();}await load();}}));
 more.append(actions);primary.append(more);card.append(primary);list.append(card);
 }
 if(!list.children.length)list.append(node("p","No matching documents."));
}
function schedulePoll(){
 clearTimeout(pollTimer);
 if(!root.classList.contains("active")||document.hidden||!docs.some(d=>d.ai_processing_enabled!==0&&(d.status==="pending"||d.status==="processing")))return;
 pollTimer=setTimeout(async()=>{
  if(document.hidden||!root.classList.contains("active"))return;
  if(busy){schedulePoll();return;}
  busy=true;
  try{await load();}catch(e){status.textContent=e.message;schedulePoll();}
  finally{busy=false;}
 },3000);
}
let preferredEngine="advanced", lastAiEngine=null;
try{if(localStorage.getItem("almanacVaultEngine")==="standard")preferredEngine="standard";}catch{}
$("vaultEngine").onchange=()=>{
 preferredEngine=$("vaultEngine").value;
 try{localStorage.setItem("almanacVaultEngine",preferredEngine);}catch{}
};
function vaultMoney(amount,currency,digits){
 return currency==="USD"?"$"+amount.toFixed(digits):amount.toFixed(digits)+" kr";
}
async function refreshAiBudget(){
 const field=$("vaultAiSpend"), selector=$("vaultEngine");
 try {
  const b=await api("/ai-budget");
  selector.options[1].disabled=!b.available;selector.options[2].disabled=!b.available;
  selector.value=b.available?preferredEngine:"standard";
  field.replaceChildren();
  if(b.available){
   const month=new Intl.DateTimeFormat("en-GB",{month:"long",timeZone:"Europe/Stockholm"}).format(new Date());
   field.append(node("span",month+" estimated OpenAI usage: "+vaultMoney(b.estimatedSpend,b.currency,2)+" / "+vaultMoney(b.limit,b.currency,2)));
   const meter=node("progress");meter.max=b.limit;meter.value=Math.min(b.limit,b.estimatedSpend);meter.setAttribute("aria-label","Monthly AI budget used");meter.style.cssText="display:block;width:100%;height:8px;margin:5px 0;accent-color:#80b5f5";field.append(meter);
   field.append(node("span",lastAiEngine?"Last answer: "+(lastAiEngine==="database"?"Vault database":lastAiEngine==="standard"?"Cloudflare":"OpenAI")+". ":""),node("span","Advanced and Deep Analysis send relevant excerpts to OpenAI."));
  }else field.textContent="Advanced AI unavailable; Standard AI remains available.";
 }catch{selector.options[1].disabled=true;selector.options[2].disabled=true;selector.value="standard";field.textContent="AI spending status unavailable.";}
}
function storageText(storage){
 if(!storage)return "Storage usage unavailable.";
 const units=["B","KB","MB","GB","TB","PB"];
 let size=storage.bytes, index=0;
 while(size>=1000 && index<units.length-1){size/=1000;index++;}
 const count=storage.files.toLocaleString();
 const formatted=size.toLocaleString(undefined,{maximumFractionDigits:index===0?0:2});
 const referenceBytes=10_000_000_000;
 const percentage=(storage.bytes/referenceBytes).toLocaleString(undefined,{
  style:"percent",minimumFractionDigits:1,maximumFractionDigits:1,
 });
 return "Storage used · "+count+(storage.files===1?" file":" files")+" · "+formatted+" "+units[index]+" of 10 GB ("+percentage+")";
}
async function load(focusId){
 await refreshAiBudget();
 const result=await api("/documents").catch(error=>{
  $("vaultStorage").textContent=storageText();
  throw error;
 });
 docs=result.documents;
 if(typeof focusId==="string"&&!docs.some(d=>d.id===focusId)){
   const detail=await api("/documents/"+encodeURIComponent(focusId));
   docs.unshift(detail.document);
 }
 vaultLinks=await renewalRequest("/vault-links").catch(()=>null);
 if(recentUpload?.review&&docs.find(d=>d.id===recentUpload.id)?.status!=="ready")delete recentUpload.review;
 $("vaultStorage").textContent=storageText(result.storage);
 const scope=$("vaultAskDocument");
 const selected=scope.value;
 scope.replaceChildren(new Option("All Vault documents",""),...docs.filter(doc=>doc.status==="ready").map(doc=>new Option(doc.title,doc.id)));
 if(Array.from(scope.options).some(option=>option.value===selected))scope.value=selected;
 render();
 showRecent();
 schedulePoll();
 if(typeof focusId==="string"&&root.classList.contains("active")){
   const card=$("vault-card-"+focusId);
   card?.focus();card?.scrollIntoView({block:"center"});
 }
}
document.addEventListener("visibilitychange",schedulePoll);
for(const control of root.querySelectorAll("[data-vault-view]"))control.onclick=()=>showView(control.dataset.vaultView);
for(const [index,category] of cats.entries()){
 for(const id of ["vaultCategory","vaultUploadCategory","vaultNoteCategory"])$(id).append(new Option(category,category));
 const tile=node("button");
 tile.append(icon(categoryIcons[index]),node("span",category));
 tile.type="button";tile.className="vault-tile";
 tile.dataset.color=categoryColors[index];
 tile.onclick=()=>{
  $("vaultFilter").value="";
  $("vaultCategory").value=category;
  showView("documents");
  render();
  $("vaultCategory").focus();
 };
 $("vaultCategories").append(tile);
}
function chooseFile(photo){
 const field=$("vaultFile");
 $("vaultNote").hidden=true;
 $("vaultUpload").hidden=false;
 field.accept=photo?"image/*":"application/pdf,image/jpeg,image/png,image/webp,text/plain,.docx,.html,.htm,.mhtml,.mht";
 if(photo)field.setAttribute("capture","environment");
 else field.removeAttribute("capture");
 $("vaultFileLabel").textContent=photo?"Photo up to 10 MB":"File up to 10 MB";
 field.value="";
 pdfHint.textContent="";
 field.click();
}
$("vaultTakePhoto").onclick=()=>chooseFile(true);
$("vaultChooseFile").onclick=()=>chooseFile(false);
$("vaultLock").append(icon("lock"));
$("vaultSend").prepend(icon("send"));
for(const [id,graphic] of [["vaultTakePhoto","camera"],["vaultChooseFile","upload"],["vaultQuickNote","pencil"]]){
 $(id).prepend(icon(graphic));
}
function openNote(){
 $("vaultUpload").hidden=true;
 $("vaultNote").hidden=false;
 $("vaultNoteText").focus();
}
$("vaultQuickNote").onclick=openNote;
$("vaultFilter").oninput=render;$("vaultCategory").onchange=render;
const uploadAI=aiChoice(),noteAI=aiChoice();
const pdfHint=node("p");pdfHint.setAttribute("role","status");
$("vaultFile").after(pdfHint);
let pdfCheck;
$("vaultFile").onchange=()=>{
 const file=$("vaultFile").files[0];
 pdfHint.textContent="";pdfCheck=null;
 if(file?.type!=="application/pdf")return;
 pdfHint.textContent="Checking PDF pages for embedded text…";
 const check=pdfCheck={file};
 check.result=import("./vault-ocr.js").then(m=>m.inspectPdf(file)).then(info=>{
  if(check===pdfCheck){
   const count=info.pages.length;
   pdfHint.textContent=info.scans.length
    ? "Pages needing OCR: "+info.scans.length+" of "+count+". Process with AI will read these on this device before upload."
    : "Embedded text found. No OCR needed.";
   if(info.blanks.length)pdfHint.textContent+=" Blank pages skipped: "+info.blanks.join(", ")+".";
  }
  return info;
 }).catch(error=>{
  if(check===pdfCheck)pdfHint.textContent="PDF check failed. "+error.message;
  return null;
 });
};
$("vaultUpload").prepend(uploadAI.label);$("vaultNote").prepend(noteAI.label);
$("vaultUpload").onsubmit=e=>{e.preventDefault();run(async()=>{
 const form=new FormData(e.target);form.set("processAI",String((uploadAI.check.value==="ai")));
 const file=$("vaultFile").files[0];
 if(file?.type==="application/pdf"&&form.get("processAI")==="true"){
  if(pdfCheck?.file!==file)$("vaultFile").onchange();
  const inspection=await pdfCheck.result;
  if(!inspection)throw Error("Could not read the PDF. Check that it is unlocked, or choose Store only.");
  if(inspection.scans.length){
   const {recognizePdf}=await import("./vault-ocr.js");
   try{
    const pages=await recognizePdf(file,message=>{if(pdfCheck?.file===file)pdfHint.textContent=message;},inspection);
    form.set("ocrPages",JSON.stringify(pages));
    pdfHint.textContent="OCR complete. Uploading the original PDF and searchable text…";
   }catch(error){if(pdfCheck?.file===file)pdfHint.textContent=error.message||"OCR failed. Please retry.";throw error;}
  }
  if($("vaultFile").files[0]!==file||uploadAI.check.value!=="ai")throw Error("Upload selection changed. Review it and upload again.");
 }
 let job;try{job=await api("/upload","POST",form);}catch(e){if(/Identical document already stored|Identical document already stored or upload in progress/i.test(e.message)){const warning=node("dialog");warning.style.cssText="background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:20px;width:min(420px,90vw);box-sizing:border-box";const close=node("button","OK");close.type="button";close.className="btn btn-ghost";close.onclick=()=>warning.close();warning.append(node("h3","Duplicate document"),node("p","An identical document already exists in the Vault or is currently being uploaded. No additional copy was stored."+(file.type==="application/pdf"?" To recover a scan, open Documents and select Run OCR on the saved PDF.":"")),close);warning.addEventListener("close",()=>warning.remove());document.body.append(warning);warning.showModal();return;}throw e;}
 recentUpload={...job,title:form.get("file").name};
 pdfCheck=null;pdfHint.textContent="";
 showRecent();
 e.target.reset();
 for(const choice of [uploadAI,noteAI]){choice.check.value="ai";choice.check.onchange();}
 e.target.hidden=true;
 await load();
});};
$("vaultNote").onsubmit=e=>{e.preventDefault();run(async()=>{
 const job=await api("/note","POST",{text:$("vaultNoteText").value,category:$("vaultNoteCategory").value,processAI:(noteAI.check.value==="ai")});
 recentUpload={...job,title:"Note"};
 showRecent();
 e.target.reset();
 e.target.hidden=true;
 await load();
});};
function renderAnswer(result,question){
 currentAnswer=result.answer?.trim()?{...result,question}:null;
 $("vaultAnswerTask").hidden=!currentAnswer;
 $("vaultAnswerNote").hidden=!currentAnswer;
 const out=$("vaultAnswer");
 const answer=node("div");
 answer.className="vault-answer-text";
 const sources=new Map((result.sources||[]).map(source=>[source.source,source]));
 const cited=new Set();
 const text=result.answer||"No supporting documents found.";
 function inline(parent,line){
  let index=0;
  for(const match of line.matchAll(/\*\*([^*\n]+)\*\*|\[(\d+)\]/g)){
   parent.append(line.slice(index,match.index));
   if(match[1]){const strong=node("strong");inline(strong,match[1]);parent.append(strong);}
   else {const source=sources.get(Number(match[2]));if(source){parent.append(link(source.id,match[0]));cited.add(source.source);}else parent.append(match[0]);}
   index=match.index+match[0].length;
  }
  parent.append(line.slice(index));
 }
 let bulletList=null;
 for(const line of text.split(/\r?\n/)){
  if(!line.trim()){bulletList=null;continue;}
  const bullet=line.match(/^\s*[-*]\s*(.+)$/);
  if(bullet){if(!bulletList){bulletList=node("ul");answer.append(bulletList);}const li=node("li");inline(li,bullet[1]);bulletList.append(li);continue;}
  bulletList=null;
  const quote=line.match(/^\s*>\s?(.*)$/);
  const p=node(quote?"blockquote":"p");inline(p,quote?quote[1]:line);answer.append(p);
 }
 const panel=node("section");panel.className="vault-answer-panel";
 const heading=node("div");heading.className="vault-answer-heading";
 heading.append(node("strong","Vault answer"),node("small",(result.engine==="database"?"Vault database":result.engine==="deep"?"Deep Analysis":result.engine==="advanced"?"Advanced AI":"Standard AI")+(Number.isFinite(result.estimatedQuestionCost)?" · Estimated OpenAI cost: "+vaultMoney(result.estimatedQuestionCost,result.currency,result.currency==="USD"?5:3):"")));
 panel.append(heading,answer);
 out.replaceChildren(panel);
 out.append($("vaultAnswerActions"));
 const byDocument=new Map();
 for(const source of sources.values()){
  if(cited.size&&!cited.has(source.source))continue;
  if(!byDocument.has(source.id))byDocument.set(source.id,source);
 }
 if(!byDocument.size)return;
 const list=node("div");
 list.className="vault-sources";
 list.append(node("strong",cited.size?"Sources":"Retrieved documents"));
 for(const source of byDocument.values()){
  const row=link(source.id,"");
  row.className="vault-source";
  const details=node("span");
  details.append(node("strong",source.title));
  const category=docs.find(doc=>doc.id===source.id)?.category;
  const pages=Array.from(new Set(Array.from(sources.values())
   .filter(entry=>entry.id===source.id&&(!cited.size||cited.has(entry.source)))
   .map(entry=>entry.page_number).filter(Number.isInteger))).sort((a,b)=>a-b);
  const pageLabel=pages.length?(pages.length===1?"Page ":"Pages ")+pages.join(", "):"";
  const meta=[category,pageLabel].filter(Boolean).join(" · ");
  if(meta){const text=node("small",meta);text.className="vault-meta";details.append(text);}
  row.append(icon("file"),details,node("span","↗"));
  list.append(row);
 }
 out.append(list);
}
function resetAnswer(){
 currentAnswer=null;
 const actions=$("vaultAnswerActions");
 $("vaultAnswer").before(actions);
 $("vaultAnswer").replaceChildren();
 $("vaultAnswerTask").hidden=true;
 $("vaultAnswerNote").hidden=true;
 $("vaultTaskForm").reset();
 $("vaultTaskForm").hidden=true;
 $("vaultTaskStatus").textContent="";
}
$("vaultClearAnswer").onclick=()=>{
 ++answerRequest;
 resetAnswer();
 $("vaultAnswerActions").hidden=true;
 $("vaultAsk").reset();
 $("vaultEngine").value=$("vaultEngine").options[1].disabled?"standard":preferredEngine;
 status.textContent="";
 $("vaultQuestion").focus();
};
$("vaultAnswerTask").onclick=()=>{
 if(!currentAnswer)return;
 const selection=window.getSelection();
 const chosen=$("vaultAnswer").contains(selection?.anchorNode)&&$("vaultAnswer").contains(selection?.focusNode)
  ? selection.toString().trim() : "";
 const text=(chosen||currentAnswer.answer).replace(/\s*\[\d+\]/g,"").trim();
 const title=$("vaultTaskTitle");
 title.value=text.length<=title.maxLength?text:"";
 const fieldset=$("vaultTaskSources");
 const refs=new Set(Array.from((chosen||currentAnswer.answer).matchAll(/\[(\d+)\]/g),match=>Number(match[1])));
 const sources=new Map();
 for(const source of currentAnswer.sources||[]){
  const previous=sources.get(source.id);
  sources.set(source.id,{title:source.title,checked:previous?.checked||refs.has(source.source)});
 }
 fieldset.querySelectorAll("label").forEach(label=>label.remove());
 fieldset.hidden=!sources.size;
 for(const [id,source] of sources){
  const label=node("label");
  const input=node("input");
  input.type="checkbox";
  input.name="documentId";
  input.value=id;
  input.checked=source.checked;
  label.append(input,node("span",source.title));
  fieldset.append(label);
 }
 $("vaultTaskForm").hidden=false;
 title.focus();
};
$("vaultCancelTask").onclick=()=>{
 $("vaultTaskForm").hidden=true;
 $("vaultTaskForm").reset();
 $("vaultTaskStatus").textContent="";
 $("vaultAnswerTask").focus();
};
$("vaultTaskForm").onsubmit=async e=>{
 e.preventDefault();
 const save=$("vaultSaveTask");
 const title=$("vaultTaskTitle").value.trim();
 if(save.disabled||!title)return;
 save.disabled=true;
 $("vaultTaskStatus").textContent="Saving task…";
 try{
  const ids=new FormData(e.target).getAll("documentId");
  await window.saveVaultTask(title,$("vaultTaskDue").value,ids);
  if(!$("vaultTaskForm").hidden)$("vaultCancelTask").click();
  status.textContent="Task added to Almanac.";
 }catch(error){
  const message=error.message==="Internal error"?"Could not save the task. Your draft is still here.":error.message;
  if(!$("vaultTaskForm").hidden)$("vaultTaskStatus").textContent=message;
  else status.textContent=error.message;
 }finally{save.disabled=false;}
};
$("vaultAnswerNote").onclick=()=>{
 if(!currentAnswer)return;
 const field=$("vaultNoteText");
 const {question,answer,sources=[]}=currentAnswer;
 const refs=new Set(Array.from(answer.matchAll(/\[(\d+)\]/g),match=>Number(match[1])));
 const citations=sources.filter(source=>refs.has(source.source))
  .map(source=>"["+source.source+"] "+source.title).join("\n");
 const draft=question+"\n\n"+answer+(citations?"\n\nSources\n"+citations:"");
 if(field.value.trim()&&field.value!==draft&&!confirm("Replace the current unsaved note draft?"))return;
 field.value=draft;
 showView("add");
 openNote();
};
$("vaultAsk").onsubmit=e=>{e.preventDefault();run(async()=>{
 const request=++answerRequest;
 const question=$("vaultQuestion").value.trim();
 resetAnswer();
 $("vaultAnswerActions").hidden=false;
 try{
  const result=await api("/ask","POST",{question,documentId:$("vaultAskDocument").value||null,engine:$("vaultEngine").value});
  if(request===answerRequest){
   renderAnswer(result,question);
   if(result.answer)lastAiEngine=result.engine;
   await refreshAiBudget();
  }
 }catch(error){
  if(request===answerRequest)throw error;
 }
});};

const gmailButton=node("button","Import from Gmail");
gmailButton.type="button";gmailButton.className=$("vaultChooseFile").className;gmailButton.replaceChildren(icon("file"),node("span","Import from Gmail"));
$("vaultChooseFile").after(gmailButton);
gmailButton.onclick=()=>{
 const dialog=node("dialog");dialog.className="vault-gmail-dialog";
 const form=node("form"),query=node("input"),search=node("button","Search"),close=node("button","Close"),results=node("div"),notice=node("p"),category=node("select"),more=node("button","More results"),importButton=node("button","Import selected");
 query.placeholder="Keywords, filename, or Gmail search filters";query.required=true;query.maxLength=300;query.style.width="100%";
 search.type="submit";close.type=more.type=importButton.type="button";
 for(const b of [search,close,more,importButton])b.className="btn btn-ghost";
 category.append(new Option("Automatic category",""),...cats.map(c=>new Option(c,c)));
 const label=node("label","Category ");label.append(category);const gmailAI=aiChoice();
 const filter=node("input");filter.placeholder="Filter results by filename";filter.setAttribute("aria-label","Filter attachments by filename");filter.style.width="100%";const verify=node("button","Check selected for duplicates");verify.type="button";verify.className="btn btn-ghost";verify.disabled=true;const hideKnown=node("input");hideKnown.type="checkbox";hideKnown.checked=true;const hideLabel=node("label");hideLabel.append(hideKnown,node("span","Hide documents already in Vault"));const selected=new Map();const selectAll=node("button","Select all visible"),deselectAll=node("button","Deselect all"),counter=node("span","0 selected");for(const button of [selectAll,deselectAll]){button.type="button";button.className="btn btn-ghost";}const selectionBar=node("div");selectionBar.style.cssText="display:flex;flex-wrap:wrap;gap:8px;align-items:center";selectionBar.append(selectAll,deselectAll,counter);let next=null,activeQuery="",working=false;
 more.hidden=true;importButton.disabled=true;
 const updateSelection=()=>{counter.textContent=selected.size+" selected";importButton.disabled=verify.disabled=working||!selected.size;selectAll.disabled=deselectAll.disabled=working;};
 selectAll.onclick=()=>{if(working)return;for(const row of results.children){const check=row.querySelector("input[type=checkbox]");if(!row.hidden&&check&&!check.disabled&&!check.checked){check.checked=true;check.onchange();}}updateSelection();};
 deselectAll.onclick=()=>{if(working)return;for(const {check} of selected.values())check.checked=false;selected.clear();updateSelection();};
 const setBusy=value=>{working=value;search.disabled=more.disabled=query.disabled=category.disabled=gmailAI.check.disabled=close.disabled=value;updateSelection();};
 async function searchPage(reset){
  if(working)return;
  if(reset){selected.clear();results.replaceChildren();activeQuery=query.value.trim();next=null;more.hidden=true;}
  setBusy(true);notice.textContent="Searching Gmail…";
  try{
   const params=new URLSearchParams({q:activeQuery});if(next)params.set("page",next);
   const data=await api("/gmail/search?"+params);
   for(const a of data.attachments){
    const row=node("article");row.className="vault-card gmail-result";row.dataset.filename=a.filename.toLowerCase();
    const check=node("input");check.type="checkbox";
    const key=a.messageId+":"+a.partId;
    const supported=["application/pdf","image/jpeg","image/png","image/webp","text/plain","application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(a.mimeType)&&a.size>0&&a.size<=10485760;
    check.disabled=!supported||Boolean(a.duplicate);check.checked=selected.has(key);
    const title=node("label");title.append(check,node("span"," "+a.filename));
    const detail=node("p",[a.subject,a.sender,a.date,Math.ceil(a.size/1024)+" KB"].join(" · "));detail.className="vault-meta";
    const state=node("p",a.duplicate?"Duplicate — already in Vault: "+a.existingTitle:supported?"Not checked":"Unsupported file type or size");if(a.duplicate){row.dataset.inVault="true";state.style.color="#d97706";state.style.fontWeight="bold";}state.setAttribute("role","status");
    check.onchange=()=>{if(working){check.checked=selected.has(key);return;}if(check.checked)selected.set(key,{a,state,check});else selected.delete(key);updateSelection();};
    row.append(title,detail,state);
    if(supported&&["application/pdf","image/jpeg","image/png","image/webp","text/plain"].includes(a.mimeType)){const preview=node("button","Preview");preview.type="button";preview.className="btn btn-ghost";preview.onclick=async()=>{if(working)return;preview.disabled=true;try{await previewVaultImage({title:a.filename,file_type:a.mimeType},a);}catch(e){notice.textContent=e.message;}finally{preview.disabled=false;}};row.append(preview);}
    results.append(row);
   }
   filter.oninput();next=data.nextPageToken;more.hidden=!next;notice.textContent=results.children.length+" attachments found";
  }catch(e){notice.textContent=e.message;}finally{filter.oninput();setBusy(false);}
 }
 filter.oninput=()=>{for(const row of results.children)row.hidden=!row.dataset.filename.includes(filter.value.trim().toLowerCase())||(hideKnown.checked&&row.dataset.inVault==="true");};
 hideKnown.onchange=()=>filter.oninput();
 verify.onclick=async()=>{
  if(working||!selected.size)return;
  setBusy(true);let duplicates=0,clear=0,failed=0;
  try{
   for(const [key,{a,state,check}] of selected){
    state.textContent="Checking…";
    try{
     const data=await api("/gmail/check","POST",{messageId:a.messageId,partId:a.partId});
     if(data.duplicate){check.closest("article").dataset.inVault="true";state.textContent="Duplicate — already in Vault: "+data.title;state.style.color="#d97706";state.style.fontWeight="bold";check.closest("article").dataset.inVault="true";check.checked=false;check.disabled=true;selected.delete(key);duplicates++;}
     else{state.textContent="No identical file found";clear++;}
    }catch(e){state.textContent=e.message;failed++;}
   }
   notice.textContent=duplicates+" duplicates found, "+clear+" new candidates, "+failed+" checks failed.";
  }finally{setBusy(false);}
 };
 form.onsubmit=e=>{e.preventDefault();searchPage(true);};more.onclick=()=>searchPage(false);
 importButton.onclick=async()=>{
  if(working||!selected.size||!confirm("Import "+selected.size+" selected attachments? New files will enter Vault AI processing."))return;
  setBusy(true);let added=0,skipped=0,failed=0;
  try{
   for(const [key,{a,state,check}] of selected){
    state.textContent="Checking and importing…";
    try{
     const data=await api("/gmail/import","POST",{messageId:a.messageId,partId:a.partId,category:category.value,processAI:(gmailAI.check.value==="ai")});
     state.textContent=data.duplicate?"Duplicate — already in Vault: "+data.title:"Imported — queued";if(data.duplicate){state.style.color="#d97706";state.style.fontWeight="bold";}data.duplicate?skipped++:added++;
     check.checked=false;check.disabled=true;selected.delete(key);
    }catch(e){state.textContent=e.message;failed++;}
   }
   notice.textContent=added+" imported, "+skipped+" duplicates skipped, "+failed+" failed.";if(skipped)notice.textContent+=" Duplicate files were not imported.";notice.style.fontWeight="bold";notice.setAttribute("role","status");
   await load();
  }catch(e){notice.textContent+=" "+e.message;}finally{setBusy(false);}
 };
 close.onclick=()=>dialog.close();dialog.addEventListener("cancel",e=>{if(working)e.preventDefault();});dialog.addEventListener("close",()=>dialog.remove());
 form.className="gmail-search";form.append(query,search);
 const controls=node("header");controls.className="gmail-header";
 const heading=node("div");heading.className="gmail-heading";heading.append(node("h2","Import from Gmail"),close);
 const filters=node("details");filters.className="gmail-filters";filters.append(node("summary","Filters & category"),filter,label,hideLabel);
 controls.append(heading,form,filters);
 const scroll=node("section");scroll.className="gmail-results";scroll.append(results,more);
 const footer=node("footer");footer.className="gmail-footer";const actions=node("div");actions.className="gmail-actions";actions.append(verify,importButton);footer.append(gmailAI.label,notice,selectionBar,actions);
 const css=node("style");css.textContent=`
 .vault-gmail-dialog{box-sizing:border-box;width:min(820px,94vw);max-width:94vw;height:min(780px,90dvh);max-height:90dvh;padding:0;border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--ink);font:inherit;line-height:1.45;overflow:hidden}
 .vault-gmail-dialog[open]{display:flex;flex-direction:column}
 .vault-gmail-dialog::backdrop{background:rgba(0,0,0,.55)}
 .vault-gmail-dialog *{box-sizing:border-box}
 .gmail-header,.gmail-footer{padding:12px 16px;flex:none;display:grid;gap:8px}
 .gmail-header{border-bottom:1px solid var(--line)}.gmail-footer{border-top:1px solid var(--line)}
 .gmail-heading,.gmail-search,.gmail-actions{display:flex;align-items:center;gap:8px}
 .gmail-heading{justify-content:space-between}.gmail-heading h2{font:inherit;font-size:1.2rem;font-weight:700;margin:0}
 .vault-gmail-dialog input:not([type=checkbox]),.vault-gmail-dialog select{font:inherit;font-size:16px;min-height:42px;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--surface-2);color:var(--ink);min-width:0}
 .gmail-search input{flex:1}.gmail-filters summary{cursor:pointer;padding:6px 0}.gmail-filters[open] label{display:flex;align-items:center;gap:8px;margin-top:8px}.gmail-filters select{flex:1}
 .vault-gmail-dialog button{min-height:40px;padding:8px 12px;font:inherit;font-size:.85rem;white-space:normal;cursor:pointer;text-align:center;justify-content:center;align-items:center}
 .vault-gmail-dialog button:disabled{opacity:.45;cursor:default}
 .gmail-results{flex:1;min-height:0;overflow:auto;padding:12px 16px;overscroll-behavior:contain}
 .gmail-result{margin-bottom:8px;padding:12px;overflow-wrap:anywhere;background:var(--surface-2);border:1px solid var(--line);border-radius:10px;line-height:1.45}.gmail-result label{display:flex;align-items:center;gap:10px;font-weight:600;cursor:pointer;min-height:32px;line-height:1.4;margin:0}.gmail-result input[type=checkbox]{width:20px;height:20px;flex:none}.gmail-result p{margin:8px 0 0;font-size:.85rem;line-height:1.5}
 .gmail-footer p{margin:0;font-size:.85rem}.gmail-actions button{flex:1;display:flex;text-align:center;justify-content:center;align-items:center;line-height:1.35}.gmail-actions button:last-child{background:var(--accent);color:var(--accent-contrast);border:1px solid var(--accent)}
 @media(max-width:600px){.vault-gmail-dialog{width:100%;max-width:100%;height:100dvh;max-height:100dvh;margin:0;border:0;border-radius:0}.gmail-header,.gmail-footer{padding:10px 12px}.gmail-footer{padding-bottom:max(12px,env(safe-area-inset-bottom))}.gmail-results{padding:8px 12px}.gmail-actions button{min-height:44px}.gmail-heading h2{font-size:1.1rem}}
 `;
 dialog.append(css,controls,scroll,footer);document.body.append(dialog);dialog.showModal();query.focus();
};

window.refreshVault=(focusId)=>{
 if(focusId){
   showView("documents");
   $("vaultFilter").value="";$("vaultCategory").value="";
 }
 if(recentUpload)delete recentUpload.review;
 if(location.protocol==="file:"){render();return;}
 run(()=>load(focusId));
};
})();
