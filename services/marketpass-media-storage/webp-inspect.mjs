// Independent WebP container inspection: RIFF/WEBP framing, chunk walk bounded
// by the declared size, and canvas dimensions read from the encoded bitstream
// header (VP8 key frame, VP8L or VP8X). It never trusts a caller's width or
// height. It does not decode pixels (image-decoder.mjs does); it is only the pre-decode gate. A structurally valid header with the
// exact native canvas is required, and the digest binds the bytes.
const u32=(b,o)=>b[o]|(b[o+1]<<8)|(b[o+2]<<16)|(b[o+3]*16777216);
const u24=(b,o)=>b[o]|(b[o+1]<<8)|(b[o+2]<<16);
const tag=(b,o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
export function inspectWebp(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<30)return {ok:false,reason:"too-short"};
 if(tag(bytes,0)!=="RIFF"||tag(bytes,8)!=="WEBP")return {ok:false,reason:"not-webp"};
 const riff=u32(bytes,4);
 if(riff+8!==bytes.length||riff%2!==0)return {ok:false,reason:"riff-size"};
 let o=12,dims=null,first=null,image=false;
 while(o<bytes.length){
  if(o+8>bytes.length)return {ok:false,reason:"chunk-header"};
  const t=tag(bytes,o),n=u32(bytes,o+4),d=o+8,end=d+n+(n%2);
  if(end>bytes.length)return {ok:false,reason:"chunk-size"};
  if(first===null)first=t;
  if(t==="VP8X"){
   if(o!==12||n<10)return {ok:false,reason:"vp8x"};
   dims={width:u24(bytes,d+4)+1,height:u24(bytes,d+7)+1};
  }else if(t==="VP8 "){
   if(n<10||bytes[d+3]!==0x9d||bytes[d+4]!==0x01||bytes[d+5]!==0x2a||(bytes[d]&1)!==0)return {ok:false,reason:"vp8-keyframe"};
   const w=(bytes[d+6]|(bytes[d+7]<<8))&0x3fff,h=(bytes[d+8]|(bytes[d+9]<<8))&0x3fff;
   if(first==="VP8 ")dims={width:w,height:h};else if(dims&&(dims.width!==w||dims.height!==h))return {ok:false,reason:"canvas-mismatch"};
   image=true;
  }else if(t==="VP8L"){
   if(n<5||bytes[d]!==0x2f)return {ok:false,reason:"vp8l-signature"};
   const bits=u32(bytes,d+1);
   const w=(bits&0x3fff)+1,h=((bits>>>14)&0x3fff)+1,version=(bits>>>29)&7;
   if(version!==0)return {ok:false,reason:"vp8l-version"};
   if(first==="VP8L")dims={width:w,height:h};else if(dims&&(dims.width!==w||dims.height!==h))return {ok:false,reason:"canvas-mismatch"};
   image=true;
  }
  o=end;
 }
 if(!image||!dims)return {ok:false,reason:"no-image-chunk"};
 return {ok:true,width:dims.width,height:dims.height,mime:"image/webp"};
}
// Synthetic, structurally valid lossless WebP header for tests only.
export function syntheticWebp(width,height,seed=""){
 const payload=new TextEncoder().encode("synthetic:"+seed);
 const n=5+payload.length,pad=n%2;
 const b=new Uint8Array(12+8+n+pad);
 const w32=(o,v)=>{b[o]=v&255;b[o+1]=(v>>>8)&255;b[o+2]=(v>>>16)&255;b[o+3]=(v>>>24)&255;};
 b.set([82,73,70,70],0);w32(4,b.length-8);b.set([87,69,66,80],8);b.set([86,80,56,76],12);w32(16,n);
 b[20]=0x2f;w32(21,((width-1)&0x3fff)|(((height-1)&0x3fff)<<14));b.set(payload,25);
 return b;
}
