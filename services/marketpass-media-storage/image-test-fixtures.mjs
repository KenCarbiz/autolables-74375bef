// Runtime-generated real image fixtures for decoder tests. No binary blobs.
export async function realWebp(sharp,width,height,seed=0,{lossless=true,noise=false}={}){
 const ch=3,data=Buffer.alloc(width*height*ch);
 let x=(seed*2654435761+12345)>>>0;
 for(let i=0;i<data.length;i++){
  if(noise){x=(Math.imul(x,1664525)+1013904223)>>>0;data[i]=x>>>24;}
  else data[i]=(((i/ch|0)%width)*255/width+(i%ch)*40+seed)&255;
 }
 return new Uint8Array(await sharp(data,{raw:{width,height,channels:ch}}).webp({lossless}).toBuffer());
}
export async function realPng(sharp,width,height){
 return new Uint8Array(await sharp(Buffer.alloc(width*height*3,120),{raw:{width,height,channels:3}}).png().toBuffer());
}
export async function animatedWebp(sharp,width,height){
 const frame=c=>Buffer.alloc(width*height*3,c);
 const raw=Buffer.concat([frame(10),frame(200)]);
 return new Uint8Array(await sharp(raw,{raw:{width,height:height*2,channels:3,pageHeight:height}}).webp({lossless:true,loop:0,delay:[100,100]}).toBuffer());
}
