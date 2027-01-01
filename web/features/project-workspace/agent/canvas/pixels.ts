import { decode, encode, convertIndexedToRgb } from "fast-png";

export type Point = [number,number];
export type Box = [number,number,number,number];
export function point(x:number,y:number,r:Pick<DOMRect,"left"|"top"|"width"|"height">,w:number,h:number):Point{
  return [Math.max(0,Math.min(w-1,Math.floor((x-r.left)*w/r.width))),
    Math.max(0,Math.min(h-1,Math.floor((y-r.top)*h/r.height)))];
}
export function box([x,y]:Point,[u,v]:Point):Box{
  return [Math.min(x,u),Math.min(y,v),Math.max(x,u)+1,Math.max(y,v)+1];
}
export function pixels(input:Uint8Array,w:number,h:number){
  const image=decode(input);
  if(image.width!==w||image.height!==h||image.depth!==8&&!image.palette)throw Error("unsupported_png");
  const bytes=image.palette?convertIndexedToRgb(image):image.data;
  const n=bytes.length/(w*h);
  const result=new Uint8ClampedArray(w*h*4);
  for(let i=0;i<w*h;i++){
    const j=i*n;
    result.set([bytes[j],bytes[j+(n>2?1:0)],bytes[j+(n>2?2:0)],n%2?255:bytes[j+n-1]],4*i);
  }
  return result;
}
export type BufferRGBA=Uint8ClampedArray;
export function png(data:BufferRGBA,width:number,height:number){
  const bytes=encode({width,height,channels:4,data:new Uint8Array(data)});
  let text="";
  for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(text);
}
// WebView2 only accepts downloads from the workspace origin. Data URLs
// have an opaque origin, so keep those for previews and use blobs for files.
export function downloadPng(encoded:string,filename:string){
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:"image/png"}));
  const link=document.createElement("a");
  link.download=filename;
  link.href=url;
  try{link.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),30000)}
}
export function paint(data:BufferRGBA,w:number,rect:Box,start:Point,end:Point,rgba:number[],fill=false,mask?:Uint8Array){
  const [left,top,right,bottom]=rect;
  const inside=(x:number,y:number)=>x>=left&&x<right&&y>=top&&y<bottom&&(!mask||!!mask[y*w+x]);
  const at=(x:number,y:number)=>4*(x+y*w);
  if(fill){
    const origin=data.slice(at(...start),at(...start)+4);
    if(origin.every((v,i)=>v===rgba[i]))return;
    const queue=[start];
    while(queue.length){
      const [x,y]=queue.pop()!;
      if(!inside(x,y)||!origin.every((v,i)=>data[at(x,y)+i]===v))continue;
      data.set(rgba,at(x,y));
      queue.push([x+1,y],[x-1,y],[x,y+1],[x,y-1]);
    }
  }else{
    const dx=end[0]-start[0],dy=end[1]-start[1],steps=Math.max(1,Math.abs(dx),Math.abs(dy));
    for(let i=0;i<=steps;i++){
      const x=Math.round(start[0]+dx*i/steps),y=Math.round(start[1]+dy*i/steps);
      if(inside(x,y))data.set(rgba,at(x,y));
    }
  }
}
export function tint(data:BufferRGBA,w:number,[left,top,right,bottom]:Box,mode:number,mask?:Uint8Array){
  const next=data.slice();
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
    const i=4*(x+y*w);
    if(!data[i+3]||(mask&&!mask[y*w+x]))continue;
    const [r,g,b]=data.subarray(i,i+3);
    next.set(mode===1?[r+30,g+6,b-19]:mode===2?[r-19,g+8,b+30]:[g,b,r],i);
  }
  return next;
}

// Even-odd scanline coverage at pixel centres. A degenerate loop selects nothing.
export function lasso(points:Point[],width:number,height:number){
 const mask=new Uint8Array(width*height);
 if(points.length<3)return mask;
 for(let y=0;y<height;y++){
  const crossings:number[]=[];
  let [x1,y1]=points.at(-1)!;
  for(const [x2,y2] of points){
   if((y1>y)!==(y2>y))crossings.push(x1+(y-y1)*(x2-x1)/(y2-y1));
   x1=x2;y1=y2;
  }
  crossings.sort((a,b)=>a-b);
  for(let i=0;i+1<crossings.length;i+=2){
   const left=Math.max(0,Math.ceil(crossings[i]!)),right=Math.min(width,Math.ceil(crossings[i+1]!));
   if(right>left)mask.fill(1,y*width+left,y*width+right);
  }
 }
 return mask;
}
