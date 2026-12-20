import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const page=readFileSync(new URL("../public/home-energy/index.html",import.meta.url),"utf8");
const navigation=page.match(/<script>\s*([\s\S]*?)const dateFormat/)[1];

test("the public Home Energy preview links to authenticated production usage analysis",()=>{
  assert.match(page,/id="usageAnalysisLink" href="https:\/\/almanac\.brad11man\.workers\.dev\/home-energy\/analysis\/"/);
  const link={};
  runInNewContext(navigation,{
    location:new URL("https://shrill-firefly-420e.brad11man.workers.dev/"),
    document:{getElementById:()=>link}
  });
  assert.equal(link.href,"https://almanac.brad11man.workers.dev/home-energy/analysis/");
});

test("the development preview and signed-in page link to development usage analysis",()=>{
  for(const url of [
    "https://home-energy-almanac-dev.brad11man.workers.dev/",
    "https://almanac-dev.brad11man.workers.dev/home-energy/"
  ]){
    const link={};
    runInNewContext(navigation,{location:new URL(url),document:{getElementById:()=>link}});
    assert.equal(link.href,"https://almanac-dev.brad11man.workers.dev/home-energy/analysis/");
  }
});
