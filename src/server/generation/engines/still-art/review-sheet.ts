import sharp from "sharp";

// Proof only. Leave the source and the pixels used for release untouched.
export async function stillProof(png: Uint8Array, size: number) {
  if (size !== 32 && size !== 64) throw new RangeError("invalid_proof_size");
  const original = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (original.info.width !== size || original.info.height !== size || original.info.channels !== 4)
    throw new Error("invalid_still_proof");
  const makePanel = (background: string) =>
    sharp({ create: { width: 352, height: 280, channels: 3, background } })
      .png()
      .toBuffer();
  const [dark, light, enlarged] = await Promise.all([
    makePanel("#1d2436"),
    makePanel("#eee9de"),
    sharp(png)
      .resize(size * 4, size * 4, { kernel: "nearest" })
      .png()
      .toBuffer(),
  ]);
  const top = 140 - size / 2;
  return sharp({ create: { width: 704, height: 280, channels: 3, background: "#101622" } })
    .composite([
      { input: dark, left: 0, top: 0 },
      { input: light, left: 352, top: 0 },
      ...[0, 352].flatMap((x) => [
        { input: Buffer.from(png), left: x + 38 - size / 2, top },
        { input: enlarged, left: x + 216 - 2 * size, top: 140 - 2 * size },
      ]),
    ])
    .png()
    .toBuffer();
}
export const proofGuidance =
  "For the static render, both halves show the same frame 1 at actual size and 4x on dark and light backdrops. Only the sprite is artwork. First check the functional cue at 1x, then the material at 4x. Look for an unintended second reading: a raised accent masquerading as the subject, a flat printed mark instead of a movable part, a connected coating looking like separate objects, a glossy finish reading as matte. Prioritize that confusion over decorative polish. Use the existing named shapes for a localized correction only where warranted.";
