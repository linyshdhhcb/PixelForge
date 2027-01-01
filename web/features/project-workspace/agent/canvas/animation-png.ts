import {encode} from "fast-png";
import {composite,count,type Book} from "./pixel-book";

const crcTable=Uint32Array.from({length:256},(_,byte)=>{
  let value=byte;
  for(let i=0;i<8;i++)value=(value>>>1)^((value&1)?0xedb88320:0);
  return value>>>0;
});

function chunk(type:string,data:Uint8Array){
  const bytes=new Uint8Array(data.length+12),view=new DataView(bytes.buffer);
  view.setUint32(0,data.length);
  bytes.set(new TextEncoder().encode(type),4);
  bytes.set(data,8);
  let crc=0xffffffff;
  for(let i=4;i<bytes.length-4;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);
  view.setUint32(bytes.length-4,crc^0xffffffff);
  return bytes;
}

// Each frame replaces the full canvas, including pixels erased since the previous frame.
export function animationPng(book:Book,width:number,height:number){
  const parts:Uint8Array[]=[];
  let sequence=0,total=0;
  for(let i=0;i<count(book);i++){
    const bytes=encode({width,height,channels:4,data:new Uint8Array(composite(book,i))});
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(i===0){
      const control=new Uint8Array(8);
      new DataView(control.buffer).setUint32(0,count(book));
      if(book.effect?.playback==="once")new DataView(control.buffer).setUint32(4,1);
      parts.push(bytes.slice(0,33),chunk("acTL",control));
    }
    const fc=new Uint8Array(26),meta=new DataView(fc.buffer);
    meta.setUint32(0,sequence++);
    meta.setUint32(4,width);
    meta.setUint32(8,height);
    meta.setUint16(20,book.durations?.[i]??1);
    meta.setUint16(22,book.durations?1000:book.fps);
    parts.push(chunk("fcTL",fc));
    // Reuse only IDAT payloads from the locally encoded RGBA image.
    for(let p=33;p<bytes.length;){
      const size=view.getUint32(p);
      if(view.getUint32(p+4)===0x49444154){
        if(!i)parts.push(bytes.slice(p,p+size+12));
        else{
          const fd=new Uint8Array(size+4);
          new DataView(fd.buffer).setUint32(0,sequence++);
          fd.set(bytes.subarray(p+8,p+8+size),4);
          parts.push(chunk("fdAT",fd));
        }
      }
      p+=size+12;
    }
  }
  parts.push(chunk("IEND",new Uint8Array()));
  for(const part of parts)total+=part.length;
  const result=new Uint8Array(total);
  let offset=0;
  for(const part of parts){result.set(part,offset);offset+=part.length}
  return result;
}
