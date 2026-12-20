// Isolated HTTP transport boundary. Not registered as a public or hosted route.
import {createMarketpassDeliveryRuntime} from "./runtime-delivery-adapter.mjs";
const denied=()=>new Response(null,{status:404,headers:{"cache-control":"private, no-store, max-age=0","cdn-cache-control":"no-store","surrogate-control":"no-store","pragma":"no-cache","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin","referrer-policy":"no-referrer","content-length":"0"}});
export function createMarketpassHttpHandler(config,ports){
 const serve=createMarketpassDeliveryRuntime(config,ports);
 return async function handle(request){
  try{
   if(config?.enabled!==true||!["GET","HEAD"].includes(request.method))return denied();
   const u=new URL(request.url);
   // The path's opaque identifier is NOT permission. No client scope input,
   // query overrides, redirect, public bucket URL or raw DB row.
   const m=/^\/private-marketpass-media\/v1\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(u.pathname);
   if(!m||u.search||u.hash)return denied();
   const r=await serve(request,m[1]);
   if(r.status!==200)return denied();
   return new Response(request.method==="HEAD"?null:r.body,{status:200,headers:r.headers});
  }catch{return denied();}
 };
}
