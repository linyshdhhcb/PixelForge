import { readFileSync } from "node:fs";
import sharp from "sharp";

const sets = [
  ["yimu-xiantian", "#104840", "#84ffce", [
    "down:2 right:1 up:2 hoe:2 pour:2 pick:1 sit:1",
    "B025 B023 B024 B022 B021 C002 C003 C004",
    "I001 I003 I004 I007 I011 I012 I013 I014 I016 I017",
    "I022 I023 I024 I025 I018 I019 I020 I021 I006 I010",
  ]],
  ["gangtie-yujin", "#16365b", "#57dfff", [
    "E001 X003 X001 X004 X002 X005 E014",
    "M009 B002 B003 B014 B015 B017 B020 B025",
    "W001 W002 W003 W005 W006 D001 D002 D003 D005 D006",
    "H001 H005 H006 H009 H010 H012 H013 H015 H016 H017",
  ]],
  ["shenyuan-mojian", "#41245c", "#d294ff", [
    "21 26 46 51 66 116 300",
    "335 337 346 347 348 352 355 538",
    "409 410 415 416 417 418 421 423 427 428",
    "445 447 449 451 453 455 458 460 463 465",
  ]],
];
const frames = JSON.parse(readFileSync("demos/demo-03/src/atlas.js","utf8").split("=")[1]);
const {data, info} = await sharp("demos/demo-03/assets/atlas.png").ensureAlpha().raw().toBuffer({resolveWithObject:true});
const width = 1600, height = 560;
for (const [slug, shade, accent, rows] of sets) {
  const layers = [];
  const svg = body => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="560">${body}</svg>`);
  let bg = `<defs><radialGradient id="light" cx="0.145" cy="0.46" r=".55" gradientTransform="translate(0 -0.46) scale(1 2)"><stop stop-color="${shade}"/><stop offset="1" stop-color="#101323"/></radialGradient></defs>
  <rect width="1600" height="560" fill="url(#light)"/>
  <g stroke="${accent}" fill="none">
    <circle cx="234" cy="248" r="184" opacity=".25" stroke-width="2"/>
    <circle cx="234" cy="248" r="195" opacity=".4" stroke-dasharray="2 10" stroke-width="8"/>
    <path d="M464 34V526 M490 162H1570 M490 302H1570 M490 430H1570" opacity=".18" stroke-width="2"/>
  </g>`;
  for(let i=0;i<48;i++){
    const x=24+(i*137)%416,y=20+(i*77)%514;
    bg+=`<path d="M${x} ${y}h5v5h-5z" fill="${accent}" opacity="${.14+i%5*.12}"/>`;
  }
  for (const [x,y] of [[234,54],[40,248],[428,248],[464,162],[464,302],[464,430]]) {
    bg+=`<path d="M${x} ${y-8}l8 8 -8 8 -8 -8z" fill="${accent}"/>`;
  }
  layers.push({input:svg(bg)});
  async function put(key,x,y,w,h,center=true) {
    const [id,index] = key.split(":");
    let source;
    if(slug==="shenyuan-mojian"){
      const [start,n,size]=frames[id+"e"];
      const pos=start+(index===undefined?Math.floor(n/2):Number(index));
      source=sharp(data,{raw:info}).extract({left:pos%64*64,top:Math.floor(pos/64)*64,width:size,height:size});
    } else {
      source=sharp("demos/"+slug+"/assets/"+id+".png");
      const meta=await source.metadata();
      const size=Math.min(meta.height,meta.width);
      const side=id.startsWith("M")&&slug==="gangtie-yujin"?64:size;
      source=source.extract({left:Number(index||0)*side,top:0,width:side,height:side});
    }
    const raw=await source.png().toBuffer();
    const art=center?await sharp(raw).trim({threshold:1}).png().toBuffer():raw;
    const {data:input,info:m}=await sharp(art).resize(w,h,{fit:"inside",kernel:"nearest"}).png().toBuffer({resolveWithObject:true});
    layers.push({input,left:Math.round(x-m.width/2),top:Math.round(y-m.height/2)});
  }
  if(slug==="gangtie-yujin"){
    for(const [key,x,y,w] of [["M001",194,274,300],["M004",194,200,344],["M005",168,182,292],["M006",168,213,292],["W001",320,230,222]])await put(key,x,y,w,w,false);
  }else await put(slug==="yimu-xiantian"?"idle:1":"3:4",234,244,402,318);
  const strip=slug==="yimu-xiantian"?["C006","C007","C003"]:slug==="gangtie-yujin"?["P011","P012","P013"]:["2:1","4:3","11:4"];
  for(const [i,id] of strip.entries())await put(id,113+i*120,480,92,82);
  for(const [j,row] of rows.entries()){
    const items=row.split(" ");
    for(const [i,id] of items.entries()){
      const size=[126,104,80,82][j];
      await put(id,490+(i+.5)*1080/items.length,[89,232,366,492][j],size,size);
    }
  }
  await sharp({create:{width,height,channels:3,background:"#101323"}}).composite(layers).png().toFile("docs/media/"+slug+"-assets.png");
}
