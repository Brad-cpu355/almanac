// Extract archived web text without rendering or fetching any resources.
export function webFileType(name) {
  return /\.m(?:html|ht)$/i.test(name) ? "multipart/related" : /\.html?$/i.test(name) ? "text/html" : null;
}
function decodeBody(body, encoding, charset) {
  let bytes;
  if (encoding === "base64") bytes=Uint8Array.from(atob(body.replace(/\s/g,"")),c=>c.charCodeAt(0));
  else if (encoding === "quoted-printable") {
    const raw=body.replace(/=\r?\n/g,"");
    const out=[];
    for(let i=0;i<raw.length;i++){
      if(raw[i]==="=" && /^[0-9a-f]{2}$/i.test(raw.slice(i+1,i+3))){out.push(parseInt(raw.slice(i+1,i+3),16));i+=2;}
      else out.push(...new TextEncoder().encode(raw[i]));
    }
    bytes=Uint8Array.from(out);
  } else return body;
  return new TextDecoder(charset||"utf-8").decode(bytes);
}
function htmlText(html) {
  const entities={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" ",aring:"å",auml:"ä",ouml:"ö",Aring:"Å",Auml:"Ä",Ouml:"Ö"};
  return html.replace(/<!--[\s\S]*?-->/g,"").replace(/<(script|style|head|template|svg|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"")
    .replace(/<\/?(?:br|p|div|tr|li|h[1-6]|dt|dd|section|table)\b[^>]*>/gi,"\n")
    .replace(/<\/?(?:td|th)\b[^>]*>/gi," ").replace(/<[^>]*>/g,"")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(all,key)=>{
      if(key[0]==="#"){const n=key[1].toLowerCase()==="x"?parseInt(key.slice(2),16):Number(key.slice(1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):all;}
      return entities[key]??all;
    }).replace(/[ \t]+/g," ").replace(/\n\s*\n/g,"\n").trim();
}
export function extractWebText(raw,type) {
  if(type==="text/html")return htmlText(raw);
  const split=raw.search(/\r?\n\r?\n/);
  if(split<0)throw Error("Invalid web archive");
  const header=raw.slice(0,split).replace(/\r?\n[ \t]+/g," ");
  const boundary=header.match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
  if(!boundary)throw Error("Missing archive boundary");
  const parts=raw.slice(split).split("--"+(boundary[1]||boundary[2]));
  for(const part of parts){
    const clean=part.replace(/^\r?\n/,"");
    const i=clean.search(/\r?\n\r?\n/);if(i<0)continue;
    const h=clean.slice(0,i).replace(/\r?\n[ \t]+/g," ");
    if(!/^Content-Type:\s*text\/html\b/im.test(h))continue;
    const body=clean.slice(i).replace(/^\r?\n\r?\n/,"");
    const encoding=h.match(/^Content-Transfer-Encoding:\s*([^\s]+)/im)?.[1]?.toLowerCase();
    const charset=h.match(/charset\s*=\s*"?([^";\s]+)/i)?.[1];
    return htmlText(decodeBody(body,encoding,charset));
  }
  throw Error("No HTML page in archive");
}
