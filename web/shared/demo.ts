import type { LibraryPageView } from "../../src/contracts/library-view";

export const online = process.env.NEXT_PUBLIC_PAGES_BASE !== undefined;
export const samples = (process.env.NEXT_PUBLIC_PAGES_BASE ?? "") + "/samples";
export const repository = "https://github.com/linyshdhhcb/PixelForge";

export function sampleFile(url: string, extension = "png") {
  return online ? samples + "/media/" + url.split("/").pop() + "." + extension : url;
}

type Card = LibraryPageView["assets"][number] & { tags: string[] };

export async function readSample(url: string, init: RequestInit) {
  if ((init.method ?? "GET") !== "GET" || !url.startsWith("/api/v1/")) return new Response(null, { status: 405 });
  const [path, search] = url.slice(8).split("?");
  if (path === "assets/search") {
    const response = await fetch(samples + "/cards.json", { signal: init.signal });
    if (!response.ok) return response;
    const params = new URLSearchParams(search);
    const q = params.get("q")?.trim().toLowerCase();
    const tag = params.get("tag");
    const fields = ["projectId", "motion", "family", "form", "status"] as const;
    const cards = ((await response.json()) as Card[]).filter(
      (card) =>
        fields.every((key) => !params.get(key) || params.get(key) === card[key]) &&
        (!tag || card.tags.includes(tag)) &&
        (!q ||
          [card.name, card.projectName, card.kind, ...card.tags].some((value) => value.toLowerCase().includes(q))),
    );
    const limit = 20;
    const page = Math.min(
      Math.max(1, Math.floor(Number(params.get("page"))) || 1),
      Math.ceil(cards.length / limit) || 1,
    );
    return Response.json({
      assets: cards.slice((page - 1) * limit, page * limit),
      total: cards.length,
      page,
      limit,
    });
  }
  if (!/^projects(?:\/[\w-]+)*$/.test(path)) return new Response(null, { status: 404 });
  const file = path.includes("/media/") ? sampleFile(url, "json") : samples + "/" + path + ".json";
  return fetch(file, { signal: init.signal });
}

export async function sampleDownload(url: string) {
  const [source, query] = url.split("/download?");
  const params = new URLSearchParams(query);
  const format = params.get("format")!;
  if (!["jpeg", "webp", "svg"].includes(format)) return fetch(sampleFile(source, format));
  const response = await fetch(sampleFile(source));
  if (!response.ok) return response;
  const blob = await response.blob();
  const image = await createImageBitmap(blob);
  try {
    const { width, height } = image;
    if (format === "svg") {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image width="${width}" height="${height}" href="${data}"/></svg>`,
        { headers: { "Content-Type": "image/svg+xml" } },
      );
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    if (format === "jpeg") {
      context.fillStyle = "#" + params.get("background");
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0);
    const result = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value?.type === "image/" + format ? resolve(value) : reject(Error("Unsupported format"))),
        "image/" + format,
        1,
      ),
    );
    return new Response(result);
  } finally {
    image.close();
  }
}
