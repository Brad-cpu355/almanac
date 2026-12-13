// All PDF processing and OCR assets are served by this Vault.
async function openPdf(file,read){
 const lib=await import("/vendor/pdfjs/pdf.mjs");
 lib.GlobalWorkerOptions.workerSrc="/vendor/pdfjs/pdf.worker.mjs";
 const task=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,enableXfa:false});
 try{return await read(await task.promise);}
 finally{await task.destroy();}
}

export async function inspectPdf(file){
 if(file.size>10*1024*1024)throw Error("PDF exceeds the 10 MB limit.");
 return openPdf(file,async pdf=>{
  const pages=[],scans=[];
  for(let n=1;n<=pdf.numPages;n++){
   const page=await pdf.getPage(n);
   const content=await page.getTextContent();
   const text=content.items.map(i=>(i.str||"")+(i.hasEOL?"\n":" ")).join("").trim();
   pages.push(text);
   // A page number or scanner watermark alone is not a searchable page.
   if((text.match(/[\p{L}\p{N}]/gu)||[]).length<20)scans.push(n);
   page.cleanup();
  }
  return {pages,scans};
 });
}

let library;
async function startWorker(){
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
 return window.Tesseract.createWorker(["swe","eng"],1,{
  workerPath:base+"/worker.min.js",workerBlobURL:false,corePath:base,langPath:base,
  gzip:false,cacheMethod:"none"
 });
}

export async function recognizePdf(file,report,inspection){
 report("Loading Swedish and English OCR on this device…");
 const worker=await startWorker();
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
