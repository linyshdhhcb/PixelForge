export type Model = { base: string; model: string; key: string };
export type Sprite = { png: string; size: number; name: string };
export type Batch = { id: string; project: string; prompt: string; sprites: Sprite[]; created: number };

// Never serialize credentials. A settings change invalidates the previous session.
let active: Model | undefined;
export const currentModel = () => active;
export function configure(value?: Model) { active = value; }

export function endpoint(base: string) {
  const url = new URL(base);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw Error("url");
  const path = url.href.replace(/\/+$/, "");
  return path.endsWith("/chat/completions") ? path : path + "/chat/completions";
}

const instructions = `You are a pixel artist. Reply ONLY with JSON {"sprites":[{"name":"short title","ops":[{"op":"rect","x":5,"y":5,"w":8,"h":6,"color":"#382943"}]}]}.
Draw 1 to 4 requested distinct static sprites, each on its own transparent square canvas. Respond in the user's language for names. Each sprite must be finished, readable, centered, with 1px padding, dark silhouette, rich midtones, highlights and clusters of detail. Layer 15-80 PixelBolt operations back to front. Valid ops: rect or ellipse (filled bounding box x,y,w,h), line (x,y,x2,y2), pixel (x,y). Integer coordinates starting at 0. Every op has color #RRGGBB. No other fields, no markdown.`;

export async function chat(config: Model, prompt?: string, size = 32) {
  const messages = prompt ? [
    { role: "system", content: instructions + " Canvas size: " + size + "x" + size + "." },
    { role: "user", content: prompt },
  ] : [{ role: "user", content: "Reply with OK only." }];
  const response = await fetch(endpoint(config.base), {
    method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.key },
    body: JSON.stringify({ model: config.model, messages, stream: false }),
    signal: AbortSignal.timeout(150000),
  });
  if (!response.ok) throw Error("HTTP " + response.status);
  const content = (await response.json()).choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim() || content.length > 250000) throw Error("format");
  if (config.key.length >= 8 && content.includes(config.key)) throw Error("format");
  return content;
}

function operation(raw: Record<string, unknown>, size: number) {
  const { op, color } = raw;
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) throw Error("color");
  function number(key: string, min = 0) {
    const n = raw[key];
    if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > size) throw Error("coordinate");
    return n;
  }
  const point = { x: number("x"), y: number("y"), color };
  switch (op) {
    case "pixel": return { ...point, op };
    case "rect": case "ellipse": return { ...point, op, w: number("w", 1), h: number("h", 1) };
    case "line": return { ...point, op, x2: number("x2"), y2: number("y2") };
    default: throw Error("operation");
  }
}

export async function rasterize(text: string, size: number): Promise<Sprite[]> {
  const { renderProject } = await import("pixelbolt/core");
  const { sprites } = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?/i, "").replace(/\x60{3}$/, ""));
  if (!Array.isArray(sprites) || !sprites.length || sprites.length > 4) throw Error("sprites");
  return sprites.map(({ name, ops }, i) => {
    if (!Array.isArray(ops) || !ops.length || ops.length > 512) throw Error("ops");
    const recipe = { version: 1, name: "sprite", width: size, height: size,
      frames: [{ name: "still", duration: 100, ops: ops.map(op => operation(op, size)) }] };
    const pixels = renderProject(recipe).frames[0]!.data;
    if (!pixels.some((v, index) => index % 4 === 3 && v > 0)) throw Error("empty");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), size, size), 0, 0);
    return { name: typeof name === "string" && name.trim() ? name.slice(0, 60) : "Sprite " + (i + 1),
      size, png: canvas.toDataURL("image/png") };
  });
}

// Append-only batches prevent concurrent tabs from overwriting previous generations.
export function batches(change?: Batch | string): Promise<Batch[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("PixelForge.browser.v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("batches", { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error("blocked"));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("batches", change ? "readwrite" : "readonly");
      db.close();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore("batches");
      if (typeof change === "string") store.delete(change);
      else if (change) store.add(change);
      const result = store.getAll();
      tx.oncomplete = () => resolve((result.result as Batch[]).sort((a,b) => b.created - a.created));
    };
  });
}
