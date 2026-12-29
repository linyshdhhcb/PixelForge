import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// Keep the original JPEGs for social cards. Only the smaller on-page previews are transcoded.
const games = new URL("../../web/public/home/games/", import.meta.url);
for (const file of await readdir(games)) {
  if (!file.endsWith(".jpg")) continue;
  const dest = file.replace(/\.jpg$/, ".webp");
  const { size } = await sharp(fileURLToPath(new URL(file, games)))
    .resize({ width: 768, withoutEnlargement: true })
    .webp({ quality: 86, effort: 6 })
    .toFile(fileURLToPath(new URL(dest, games)));
  console.log(dest, size);
}
