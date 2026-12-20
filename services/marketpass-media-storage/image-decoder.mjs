// Full image decoding port for provider output. The worker never trusts a
// header: every pixel is decoded to raw RGBA by an independent decoder and the
// result is checked against the slot. Limits are enforced before any decode.
// A decoder port is {kind:"image-decoder", decode(bytes,{signal,limits}) ->
// {format,width,height,frames,channels:4,rgbaBytes,rgbaSha256}}.
// The reference adapter uses sharp (Apache-2.0), loaded only from an
// operator-specified path or package so the dependency stays optional.
import {createHash} from "node:crypto";
import {inspectWebp} from "./webp-inspect.mjs";

export const IMAGE_LIMITS=Object.freeze({maxEncodedBytes:50*1024*1024,maxPixels:40_000_000,maxDimension:16384,allowedFormats:Object.freeze(["webp"])});
const rgbaDigest=b=>createHash("sha256").update(b).digest("hex");

// Cheap structural pre-check that runs before the decoder is invoked.
export function preflightImage(bytes,limits=IMAGE_LIMITS){
 if(!(bytes instanceof Uint8Array)||bytes.length<1)return {ok:false,reason:"empty"};
 if(bytes.length>limits.maxEncodedBytes)return {ok:false,reason:"encoded-too-large"};
 const h=inspectWebp(bytes);
 if(!h.ok)return {ok:false,reason:"not-webp:"+h.reason};
 if(h.width>limits.maxDimension||h.height>limits.maxDimension)return {ok:false,reason:"dimension-limit"};
 if(h.width*h.height>limits.maxPixels)return {ok:false,reason:"pixel-limit"};
 return {ok:true,format:"webp",width:h.width,height:h.height};
}

export function createSharpDecoder(sharp,limits=IMAGE_LIMITS){
 if(typeof sharp!=="function"||typeof sharp.cache!=="function")throw new TypeError("sharp module required");
 sharp.cache(false);
 const open=(bytes,extra)=>sharp(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),{limitInputPixels:limits.maxPixels,failOn:"error",sequentialRead:true,...extra});
 return Object.freeze({kind:"image-decoder",async decode(bytes,{signal}={}){
  if(signal?.aborted)throw Error("aborted");
  const pre=preflightImage(bytes,limits);
  if(!pre.ok)throw Error("image refused: "+pre.reason);
  const meta=await open(bytes,{animated:true}).metadata();
  const frames=meta.pages??1;
  if(!limits.allowedFormats.includes(meta.format))throw Error("image refused: format "+meta.format);
  if(frames!==1)throw Error("image refused: animated or multi-frame");
  if(meta.width!==pre.width||meta.height!==pre.height)throw Error("image refused: header disagrees with decoder");
  const {data,info}=await open(bytes,{animated:false}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if(signal?.aborted)throw Error("aborted");
  if(info.channels!==4||info.width!==pre.width||info.height!==pre.height||data.length!==info.width*info.height*4)throw Error("image refused: decoded pixels incomplete");
  return Object.freeze({format:meta.format,width:info.width,height:info.height,frames,channels:4,rgbaBytes:data.length,rgbaSha256:rgbaDigest(data)});
 }});
}

// ALX_SHARP_MODULE: absolute path or package name of sharp.
export async function loadSharpDecoder(spec=process.env.ALX_SHARP_MODULE||"sharp",limits=IMAGE_LIMITS){
 const mod=await import(spec);
 return createSharpDecoder(mod.default??mod,limits);
}
