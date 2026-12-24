import {test,expect} from "bun:test";
import sharp from "sharp";
import {checkSharedEdges} from "./shared-edges";
import {terrain} from "./terrain";

test("shared edges locate horizontal and vertical defects and ignore invisible RGB",()=>{
  const data=Buffer.alloc(8*12*4);
  data[16]=255;
  expect(checkSharedEdges(data,8,12,4)).toEqual({pairs:28});
  for(const [x,y,axis] of [[4,1,"x"],[2,8,"y"]] as const){
    const alpha=(y*8+x)*4+3;
    data[alpha]=255;
    expect(()=>checkSharedEdges(data,8,12,4)).toThrow(expect.objectContaining({
      details:{reason:"terrain_seam",x,y,axis},
    }));
    data[alpha]=0;
  }
  expect(()=>checkSharedEdges(data,8,12,5)).toThrow();
});

const settings={size:16,seed:95,rotation:0,roughness:.24,corners:[[0,1,0,1],[1,0,1,0],[1,1,0,0]]};
test("reject an empty selected patch before blending",async()=>{
  const map=await sharp({create:{width:32,height:16,channels:4,background:"#00000000"}})
    .composite([{input:{create:{width:16,height:16,channels:4,background:"red"}},left:0,top:0}]).png().toBuffer();
  const textures=[0,16].map(x=>({id:"map",x,y:0}));
  await expect(terrain({...settings,textures},[map,map])).rejects.toMatchObject({
    details:{reason:"empty_terrain_texture",index:1},
  });
});

test("three demo sources keep shared samples through four rotations",async()=>{
  const frames=JSON.parse((await Bun.file("demos/demo-03/src/atlas.js").text()).split("=")[1]!);
  const tile=(key:string)=>{
    const n=frames[key][0];
    return ["demo-03/assets/atlas.png",n%64*64,Math.floor(n/64)*64] as const;
  };
  const sets=[
    [["yimu-xiantian/assets/map.png",368,218],["yimu-xiantian/assets/map.png",309,149]],
    [["gangtie-yujin/assets/T008.png",0,0],["gangtie-yujin/assets/T009.png",0,0]],
    [tile("81e"),tile("82e")],
  ] as const;
  for(const set of sets){
    const textures=set.map(([id,x,y])=>({id,x,y}));
    const images=await Promise.all(textures.map(t=>Bun.file("demos/"+t.id).bytes()));
    for(let rotation=0;rotation<4;rotation++){
      const result=await terrain({...settings,rotation,textures},images);
      expect(result.metadata.seams.pairs).toBe(112);
      const {data,info}=await sharp(result.png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      expect(info.width).toBe(rotation%2?32:48);
      expect(checkSharedEdges(data,info.width,info.height,16).pairs).toBe(112);
    }
  }
});
