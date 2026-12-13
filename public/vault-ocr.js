// All PDF processing and OCR assets are served by this Vault.
async function openPdf(file,read){
 const lib=await import("/vendor/pdfjs/pdf.mjs");
 lib.GlobalWorkerOptions.workerSrc="/vendor/pdfjs/pdf.worker.mjs";
 const task=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,enableXfa:false});
 try{return await read(await task.promise,lib.OPS);}
 finally{await task.destroy();}
}

export async function inspectPdf(file){
 if(file.size>10*1024*1024)throw Error("PDF exceeds the 10 MB limit.");
 return openPdf(file,async (pdf,ops)=>{
  const pages=[],scans=[],blanks=[];
  for(let n=1;n<=pdf.numPages;n++){
   const page=await pdf.getPage(n);
   const content=await page.getTextContent();
   const text=content.items.map(i=>(i.str||"")+(i.hasEOL?"\n":" ")).join("").trim();
   pages.push(text);
   // A page number or scanner watermark alone is not a searchable page.
   if(!text){
    // Empty pages may contain just a PDF graphics-state save/restore pair.
    const {fnArray}=await page.getOperatorList();
    if(fnArray.every(op=>op===ops.save||op===ops.restore))blanks.push(n);
    else scans.push(n);
   }else if((text.match(/[\p{L}\p{N}]/gu)||[]).length<20)scans.push(n);
   page.cleanup();
  }
  if(blanks.length===pages.length)throw Error("The PDF contains only blank pages.");
  return {pages,scans,blanks};
 });
}

let library;
async function startWorker(report){
 const base=location.origin+"/vendor/ocr";
 if(!window.Tesseract){
  await (library??=new Promise((resolve,reject)=>{
   const script=document.createElement("script");
   script.src=base+"/tesseract.min.js";
   script.onload=resolve;
   script.onerror=()=>{library=null;reject(Error("OCR could not load. Check your connection and retry."));};
   document.head.append(script);
  }));
 }
 // A failed language download can leave the worker's initialization promise pending.
 return new Promise((resolve,reject)=>{
  let stopped=false;
  const fail=()=>{
   stopped=true;
   clearTimeout(timer);
   reject(Error("OCR could not start. Check your connection and retry, or choose Store only."));
  };
  const timer=setTimeout(fail,120000);
  window.Tesseract.createWorker(["swe","eng"],1,{
   workerPath:base+"/worker.min.js",workerBlobURL:false,corePath:base,langPath:base,
   gzip:false,cacheMethod:"none",errorHandler:fail,
   logger:({status,progress})=>{
    if(!stopped&&status==="loading language traineddata")report("Loading OCR languages on this device… "+Math.round(progress*100)+"%");
   }
  }).then(worker=>{
   clearTimeout(timer);
   if(stopped)worker.terminate();
   else resolve(worker);
  },fail);
 });
}

export async function recognizePdf(file,report,inspection){
 report("Starting Swedish and English OCR. The first download may take a minute. Keep this tab open.");
 const worker=await startWorker(report);
 try{
  return await openPdf(file,async pdf=>{
   const pages=inspection?[...inspection.pages]:Array(pdf.numPages).fill("");
   const scans=inspection?.scans??pages.map((_,i)=>i+1);
   for(const n of scans){
    report("Reading PDF page "+n+" of "+pdf.numPages+" with OCR. Keep this tab open.");
    const page=await pdf.getPage(n);
    const base=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:2400/Math.max(base.width,base.height)});
    const canvas=document.createElement("canvas");
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    try{
     await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
     const {data}=await worker.recognize(canvas);
     pages[n-1]=data.text.trim()||pages[n-1];
    }finally{canvas.width=canvas.height=0;page.cleanup();}
   }
   if(!pages.some(p=>p.trim()))throw Error("OCR found no readable text. Check the scan quality.");
   if(pages.reduce((n,p)=>n+p.length+18,0)>120000)throw Error("This PDF has too much text. Split it into smaller documents.");
   return pages;
  });
 }finally{await worker.terminate();}
}
