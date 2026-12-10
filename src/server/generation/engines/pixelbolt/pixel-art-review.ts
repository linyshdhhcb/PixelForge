const paletteSymbols = "123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function reviewPixelDraft(pixels: Uint8Array, size: number, mapWidth = 16) {
  const cells = size * size;
  const visited = new Uint8Array(cells);
  const colors = new Map<string, { rgb: number[]; count: number; symbol: string }>();
  const grid: string[] = [];
  let foreground = 0;
  let largest = 0;
  let isolated = 0;
  let edge = 0;
  let left = size, top = size, right = 0, bottom = 0;
  const painted = (cell: number) => pixels[cell * 4 + 3] !== 0;

  for (let cell = 0; cell < cells; cell++) {
    if (!painted(cell)) { grid.push("."); continue; }
    const x = cell % size, y = Math.floor(cell / size);
    left = Math.min(x, left);
    top = Math.min(y, top);
    right = Math.max(x, right);
    bottom = Math.max(y, bottom);
    foreground++;
    if (x === 0 || x === size - 1 || y === 0 || y === size - 1) edge++;
    const rgb = Array.from(pixels.subarray(cell * 4, cell * 4 + 3));
    const key = rgb.join(",");
    let color = colors.get(key);
    if (!color) {
      color = { rgb, count: 0, symbol: paletteSymbols[colors.size] ?? "?" };
      colors.set(key, color);
    }
    color.count++;
    grid.push(color.symbol);
    if (visited[cell]) continue;
    visited[cell] = 1;
    const component = [cell];
    for (let index = 0; index < component.length; index++) {
      const current = component[index]!;
      const px = current % size, py = Math.floor(current / size);
      for (let ny = Math.max(0, py - 1); ny <= Math.min(size - 1, py + 1); ny++) {
        for (let nx = Math.max(0, px - 1); nx <= Math.min(size - 1, px + 1); nx++) {
          const next = ny * size + nx;
          if (visited[next] || !painted(next)) continue;
          visited[next] = 1;
          component.push(next);
        }
      }
    }
    largest = Math.max(largest, component.length);
    if (component.length === 1) isolated++;
  }

  const luminances = [...colors.values()].filter(color => color.count >= Math.max(1, foreground * 0.04))
    .map(({ rgb: [r = 0, g = 0, b = 0] }) => 0.2126 * r + 0.7152 * g + 0.0722 * b);
  const contrast = luminances.length >= 2 ? Math.max(...luminances) - Math.min(...luminances) : 0;
  const detached = (foreground - largest) / foreground;
  const footprint = Math.max(right - left + 1, bottom - top + 1) / size;
  const score = 100 - Math.min(30, edge * 4) - Math.min(20, detached * 50) - Math.min(8, isolated * 2)
    - Math.max(0, 0.55 - footprint) * 40 - Math.max(0, 75 - contrast) / 5;
  const step = Math.max(1, Math.ceil(size / mapWidth));
  const rows: string[] = [];
  for (let y = 0; y < size; y += step) {
    let row = "";
    for (let x = 0; x < size; x += step) row += grid[y * size + x];
    rows.push(row);
  }
  const legend = [...colors.values()].map(({ rgb, symbol }) =>
    `${symbol}=${rgb.map(channel => channel.toString(16).padStart(2, "0")).join("")}`).join(" ");
  const feedback = [
    `Rendered draft at ${size}×${size}, bounds (${left},${top})–(${right},${bottom}), ${edge} border pixels, ${isolated} isolated pixels, material contrast ${Math.round(contrast)}/255.`,
    edge ? "Bring the silhouette inside the canvas." : "Keep the transparent margins.",
    detached > 0.12 ? "Check whether the disconnected parts belong to the design." : "Keep the main silhouette connected.",
    contrast < 75 ? "Separate the outline, main material and highlight into clearer values where the palette allows." : "Keep strong material value separation.",
    `Rendered pixel map (${step} px sampling, . = transparent; ${legend}):\n${rows.join("\n")}`,
    "Check the requested object reads from this silhouette at native size. Correct recognizable shape or material before adding detail. Keep accents clustered near a focal point.",
  ].join("\n");
  return { score, feedback, foreground, detached, footprint };
}
