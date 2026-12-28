"""Local-only anonymized native gallery for Q08. Does not make network calls."""
from pathlib import Path
from PIL import Image, ImageDraw
from hashlib import sha256
import io,json,random,sys,zipfile,time,statistics
base=Path("artifacts/qa/quality-v1")
out=base/"blind"
out.mkdir(exist_ok=True)
groups="SPATIVWFBC"
pairs=[k+"0"+str(i) for k in groups for i in range(1,5)]
key=out/"key.json"
if not key.exists():
    rng=random.SystemRandom()
    rng.shuffle(pairs)
    with key.open("x") as f:json.dump({k:rng.sample([1,2],2) for k in pairs},f)
order=json.loads(key.read_text())
assert set(order)==set(pairs)
def record(k,v):
    folder=base/f"q08-v{v}-{k}"
    m=json.loads((folder/"metrics.json").read_text())
    assert m["id"]==k and m["cycle"]==f"q08-v{v}" and m["head"]=="6815d1a6fe072bbf621b361278ad9c804b7110d4"
    return folder,m
def render(k,v):
    folder,m=record(k,v)
    if m["result"]!="delivered":return []
    def read(name):
        f=folder/name
        assert f.is_file() and not f.is_symlink() and f.stat().st_size<=16777216
        b=f.read_bytes()
        assert sha256(b).hexdigest()==m["files"][name]
        return b
    items=[]
    for i in range(len(m["slots"])):
        voxel=k[0] in "VWFBC"
        im=Image.open(io.BytesIO(read(str(i)+("-views.png" if voxel else ".png")))).convert("RGBA")
        if k[0]=="T" and im.width==im.height and im.width%4==0:
            n=im.width//4
            scene=Image.new("RGBA",(5*n,5*n))
            for y in range(5):
                for x in range(5):
                    mask=sum((x+u in [2,3] or y+w in [2,3])<<j for j,(u,w) in enumerate([(0,0),(1,0),(1,1),(0,1)]))
                    a,b=mask%4*n,mask//4*n
                    scene.paste(im.crop((a,b,a+n,b+n)),(x*n,y*n))
            items.append(scene)
        if k[0]=="A":
            pv=m["clips"][i].get("preview",{})
            if pv.get("kind")=="animation":
                for _ in range(2):
                    for f in pv["frames"]:
                        x,y,w,h=f["rect"]
                        assert x+w<=im.width and y+h<=im.height
                        im.crop((x,y,x+w,y+h)).load()
                        time.sleep(min(1,f["durationMs"]/1000))
        items.append(im)
        if voxel:
            with zipfile.ZipFile(io.BytesIO(read(str(i)+".zip"))) as z:
                assert z.getinfo("slices.png").file_size<4194304
                strip=Image.open(io.BytesIO(z.read("slices.png"))).convert("RGBA")
                for y in [0,strip.height//64*32,strip.height-32]:
                    items.append(strip.crop((0,y,32,y+32)))
    return items
if sys.argv[1]=="gallery":
    for g in groups:
        rows=[]
        for k in order:
            if k[0]!=g:continue
            if not all((base/f"q08-v{v}-{k}/metrics.json").exists() for v in [1,2]):break
            for j,v in enumerate(order[k]):
                rows.append((k+"-"+"LR"[j],render(k,v)))
        if len(rows)!=8 or (out/(g+".png")).exists():continue
        w=max([250]+[sum(i.width+4 for i in pics)+64 for _,pics in rows])
        heights=[max([18]+[i.height for i in pics])+5 for _,pics in rows]
        assert w*sum(heights)<24000000
        canvas=Image.new("RGB",(w,sum(heights)),"#303748")
        pen=ImageDraw.Draw(canvas)
        y=0
        for (label,pics),h in zip(rows,heights):
            pen.text((3,y),label+("" if pics else " -"),fill="white")
            x=60
            for im in pics:
                canvas.paste(im,(x,y),im);x+=im.width+4
            y+=h
        canvas.save(out/(g+".png"))
        print(g)

if sys.argv[1]=="report":
    grades=json.loads((out/"grades.json").read_text(encoding="utf8"))
    rows=["| 题号 | 左右顺序 | 左评分 | 右评分 | 观察 |","|---|---|---|---|---|"]
    runs=["id,version,result,stage,calls,ms,input,output,cached,startedAt,grade"]
    for k,vs in order.items():
        l,r,note=grades[k]
        rows.append(f"| {k} | {vs} | {l} | {r} | {note} |")
        for v,score in zip(vs,[l,r]):
            _,m=record(k,v)
            assert (score!="-")==(m["result"]=="delivered")
            grade="C" if score=="-" or "0" in score else "A" if sum(map(int,score))>=8 else "B"
            usage=[sum(u[t] or 0 for u in m["modelUsage"].values()) for t in ["inputTokens","outputTokens","cacheReadTokens"]]
            runs.append(",".join(map(str,[k,v,m["result"],m["stage"],m["calls"],m["ms"],*usage,m["startedAt"],grade])))
    (out/"reviews.md").write_text("\n".join(rows)+"\n",encoding="utf8")
    (out/"orders.csv").write_text("\n".join(runs)+"\n")
    for v in [1,2]:
        parts=[s.split(",") for s in runs[1:] if s.split(",")[1]==str(v)]
        print(v,sum(p[2]=="delivered" for p in parts),[p[0] for p in parts if p[-1]=="A"],sum(int(p[4]) for p in parts),sorted(int(p[5]) for p in parts)[37])
        for g in groups:
            subset=[p for p in parts if p[0][0]==g]
            print(g,sum(p[2]=="delivered" for p in subset),sum(int(p[4]) for p in subset),max(int(p[5]) for p in subset))
