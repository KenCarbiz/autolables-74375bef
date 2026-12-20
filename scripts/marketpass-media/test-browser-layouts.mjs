// Existing AutoLabels fixture route, real browser rendering, no external network.
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
const root=process.env.MP_PLAYWRIGHT_ROOT,out=process.env.MP_VISUAL_OUT;
assert.ok(root&&out,"certification paths required");
const {chromium,webkit}=await import(pathToFileURL(join(root,"node_modules/playwright/index.mjs")));
const origin="http://127.0.0.1:4173";
const layouts=["01-overview","02-advisor","03-verified","04-scenic","05-intelligence"];
const sizes=[[390,844],[768,1024],[1366,768],[1920,1080],[3440,1440]];
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#203c55"/><rect x="8" y="8" width="1584" height="884" fill="none" stroke="#f9d14b" stroke-width="16"/><path d="M100 750H1500" stroke="#fff" stroke-width="8"/><text x="800" y="450" text-anchor="middle" font-size="48" fill="#fff">Synthetic image - not a real vehicle</text></svg>';
await mkdir(out,{recursive:true});
let result=[],failed=0;
for(const [name,engine,dimensions] of [["chromium",chromium,sizes],["webkit",webkit,[sizes[0],sizes[2]]]]){
 const browser=await engine.launch({headless:true});
 try{
  for(const [width,height] of dimensions)for(const layout of layouts)for(const theme of ["light","dark"]){
   const id=[name,width+"x"+height,layout,theme].join("-");
   const context=await browser.newContext({viewport:{width,height},colorScheme:theme,serviceWorkers:"block"});
   const page=await context.newPage();let external=0,errors=[];
   page.on("pageerror",e=>errors.push(String(e).slice(0,200)));
   await context.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin)return route.continue();
    external++;
    if(req.resourceType()==="image")return route.fulfill({status:200,contentType:"image/svg+xml",body:svg});
    return route.abort();
   });
   try{
    await page.goto(origin+"/v-next/demo?preview=1&scenario=new2026&controls=0&mpLayout="+layout+"&mpTheme="+theme,{waitUntil:"domcontentloaded"});
    const el=page.locator('[data-marketpass-page="ready"]');
    await el.waitFor({timeout:20000});
    const actual=await el.getAttribute("data-mp-layout");
    assert.equal(actual,width<768?null:layout);
    const geometry=await el.evaluate(e=>({client:e.clientWidth,scroll:e.scrollWidth,viewport:window.innerWidth,visible:e.getBoundingClientRect().width,images:[...e.querySelectorAll("img")].map(i=>({loaded:i.complete&&i.naturalWidth>0,fit:getComputedStyle(i).objectFit}))}));
    assert.ok(geometry.visible>0&&geometry.visible<=width+2,"root fits viewport");
    // Report actual scroll/crop characteristics; existing original-photo
    // layout is not proof of future approved-composition no-crop placement.
    assert.equal(errors.length,0,"page exceptions");
    await page.screenshot({path:join(out,id+".png"),animations:"disabled"});
    result.push({id,actual:actual??"classic",geometry,externalBlockedOrStubbed:external,status:"pass"});
    console.log("ok "+id+" layout="+(actual??"classic")+" overflow="+Math.max(0,geometry.scroll-geometry.client));
   }catch(e){failed++;result.push({id,status:"fail",error:String(e),errors,externalBlockedOrStubbed:external});console.error("FAIL "+id+" "+e);try{await page.screenshot({path:join(out,id+"-failure.png"),animations:"disabled",timeout:5000})}catch{}}
   finally{await context.close()}
  }
 }finally{await browser.close()}
}
await writeFile(join(out,"results.json"),JSON.stringify({count:result.length,failed,results:result},null,2));
console.log(result.length+" browser fixture cases; "+failed+" failed. Screenshots are synthetic; not real native iOS or live artwork certification.");
if(failed)process.exitCode=1;
