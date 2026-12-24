/** Counts visible pixels, ignoring RGB hidden behind zero alpha. */
export function pixelMetrics(decoded: { data: ArrayLike<number>; channels: number }, colors?: ReadonlySet<number>) {
  const { data, channels } = decoded;
  if ((channels !== 3 && channels !== 4) || data.length % channels) throw new RangeError("Expected RGB or RGBA");
  const used = new Set<number>();
  let visible = 0, partial = 0, outOfPalette = 0;
  for (let k = 0; k < data.length; k += channels) {
    const alpha = channels === 4 ? data[k + 3] : 255;
    if (!alpha) continue;
    visible++;
    if (alpha !== 255) partial++;
    const color = (data[k]! << 16) | (data[k + 1]! << 8) | data[k + 2]!;
    used.add(color);
    if (colors && !colors.has(color)) outOfPalette++;
  }
  return { visible, partial, outOfPalette, distinctColors: used.size,
    transparent: data.length / channels - visible,
    paletteCoverage: visible && colors ? (visible - outOfPalette) / visible : null };
}
