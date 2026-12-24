import { movement, facing, sampleMotion, type Facing, type MotionSet } from "../../src/domain/production/motion-set";

const data: { directions: 4 | 8; motion: MotionSet; sheets: Record<string,string>; map: string } =
  JSON.parse(document.getElementById("assets")!.textContent!);
const canvas = document.querySelector("canvas")!;
const ctx = canvas.getContext("2d")!;
const status = document.querySelector("output")!;
const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const held = new Map<string,string>();
const keys: Record<string,string> = { ArrowLeft:"a", ArrowRight:"d", ArrowUp:"w", ArrowDown:"s",
  KeyW:"w", KeyA:"a", KeyS:"s", KeyD:"d" };
// One scale and one travel envelope for all poses prevent jumps during a turn.
const poses = data.motion.clips.flatMap(c => c.frames);
const scale = Math.min(1, 64 / Math.max(...poses.map(f => Math.max(f.w, f.h))));
const extent = (size: (f: typeof poses[number]) => number) => Math.ceil(scale * Math.max(...poses.map(size)));
const left = extent(f => f.ax), right = canvas.width - extent(f => f.w - f.ax);
const top = extent(f => f.ay), bottom = canvas.height - extent(f => f.h - f.ay);
let x = 166, y = 107, direction: Facing = "S", elapsed = 0, last = 0;
let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
const find = (action: string) => data.motion.clips.find(c => c.direction === direction && c.action === action)!;
let clip = find("idle");
function setPaused(value: boolean) {
  paused = value;
  button("pause").textContent = paused ? "继续" : "暂停";
}
setPaused(paused);
button("pause").onclick = () => setPaused(!paused);
button("step").onclick = () => {
  setPaused(true);
  elapsed = sampleMotion(clip, elapsed).end % clip.duration;
};
button("anchor").onclick = () => {
  const b = button("anchor");
  b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
};
button("reset").onclick = () => {
  x = 166; y = 107; direction = "S"; elapsed = 0; clip = find("idle"); held.clear();
};
function press(id: string, key: string) {
  held.set(id, key);
  if (paused) setPaused(false);
}
window.onkeydown = e => {
  if (e.metaKey || e.altKey || e.ctrlKey) return;
  if (keys[e.code]) {
    e.preventDefault();
    if (!e.repeat) press(e.code, keys[e.code]!);
  } else if (e.code === "Space" && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    if (!e.repeat) setPaused(!paused);
  }
};
window.onkeyup = e => held.delete(e.code);
window.onblur = () => held.clear();
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-key]")) {
  b.onpointerdown = e => {
    b.setPointerCapture(e.pointerId);
    press(String(e.pointerId), b.dataset.key!);
  };
  const release = (e: PointerEvent) => held.delete(String(e.pointerId));
  b.onlostpointercapture = release;
  b.onpointercancel = release;
  b.onpointerup = release;
  b.onkeydown = e => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat) press(e.code, b.dataset.key!);
    }
  };
  b.onblur = () => { held.delete("Enter"); held.delete("Space"); };
}
const images = new Map<string, HTMLImageElement>();
async function load(key: string, url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  images.set(key, image);
}
function draw(now: number) {
  const dt = Math.min(now - last, 60);
  last = now;
  if (!paused) {
    const keys = new Set(held.values());
    const {dx,dy,length}=movement(keys);
    direction = facing(dx, dy, direction, data.directions);
    const move = dt * .065 / (length || 1);
    x = Math.max(left, Math.min(right, x + dx * move));
    y = Math.max(top, Math.min(bottom, y + dy * move));
    const next = find(length ? "walk" : "idle");
    elapsed = next === clip ? elapsed + dt : 0;
    clip = next;
  }
  const frame = sampleMotion(clip, elapsed);
  const px = Math.round(x), py = Math.round(y);
  ctx.drawImage(images.get("map")!, 164, 54, 320, 184, 0, 0, 320, 184);
  ctx.fillStyle = "#183e3577";
  ctx.beginPath(); ctx.ellipse(px,py,9,2,0,0,Math.PI*2); ctx.fill();
  ctx.drawImage(images.get(clip.sha256)!, frame.x,frame.y,frame.w,frame.h,
    Math.round(px-frame.ax*scale),Math.round(py-frame.ay*scale),Math.round(frame.w*scale),Math.round(frame.h*scale));
  if (button("anchor").getAttribute("aria-pressed") === "true") {
    ctx.fillStyle = "#ff2757"; ctx.fillRect(px-6,py,13,1); ctx.fillRect(px,py-6,1,13);
  }
  const text = [clip.action === "walk" ? "行走" : "待机", direction,
    "帧 " + (clip.frames.indexOf(frame)+1) + "/" + clip.frames.length, px + ", " + py].join("　");
  if (status.textContent !== text) status.textContent = text;
  requestAnimationFrame(draw);
}
Promise.all([load("map", data.map), ...Object.entries(data.sheets).map(([id,url]) => load(id,url))])
  .then(() => requestAnimationFrame(draw)).catch(() => { status.textContent = "图集读取失败，请重新打包。"; });
