import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";

const target="public/vendor/ocr/";
mkdirSync(target,{recursive:true});
for(const name of ["worker.min.js","tesseract.min.js"]){
  copyFileSync("node_modules/tesseract.js/dist/"+name,target+name);
}
for(const name of ["tesseract-core-simd-lstm.wasm.js","tesseract-core-lstm.wasm.js"]){
  copyFileSync("node_modules/tesseract.js-core/"+name,target+name);
}
for(const language of ["eng","swe"]){
  const file=language+".traineddata";
  writeFileSync(target+file,gunzipSync(readFileSync("node_modules/@tesseract.js-data/"+language+"/4.0.0_best_int/"+file+".gz")));
}
copyFileSync("node_modules/tesseract.js-core/LICENSE",target+"LICENSE.txt");
