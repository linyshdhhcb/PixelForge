/** CPU preview for a horizontal strip of RGBA voxel slices, bottom slice first. */
export function renderSlicePreview(strip: Uint8Array, width: number, depth: number, layers: number, size = 128) {
  if (![width, depth, layers, size].every(Number.isSafeInteger) || width < 1 || depth < 1 || layers < 1 ||
      width > 128 || depth > 128 || layers > 128 || width * depth * layers > 262_144 || size < 32 || size > 256 ||
      !(strip instanceof Uint8Array) || strip.length !== width * depth * layers * 4)
    throw new Error("Invalid slice strip");
  const at = (x: number, y: number, z: number) => ((y * width * layers + z * width + x) * 4);
  const solid = (x: number, y: number, z: number) => x >= 0 && x < width && y >= 0 && y < depth &&
    z >= 0 && z < layers && strip[at(x, y, z) + 3]! >= 128;
  const directions = [
    { axis: 0, sign: 1, light: .86 }, { axis: 0, sign: -1, light: .86 },
    { axis: 1, sign: 1, light: .94 }, { axis: 1, sign: -1, light: .94 },
    { axis: 2, sign: 1, light: 1 },
  ];
  // Fit all eight directions, including a diagonal with the greatest projected height.
  const diagonal = Math.hypot(width, depth);
  const extent = Math.max(diagonal, layers * .8944 + diagonal * .4472);
  const scale = size * .88 / extent;
  const atlas = new Uint8Array(size * size * 8 * 4);
  for (let frame = 0; frame < 8; frame++) {
    const angle = frame * Math.PI / 4, c = Math.cos(angle), s = Math.sin(angle);
    const view = [s, c, .5], depthBuffer = new Float64Array(size * size).fill(-Infinity);
    const rgba = new Uint8Array(size * size * 4);
    function project(p: number[]) {
      const [x, y, z] = p as [number, number, number];
      const horizontal = x * c - y * s, forward = x * s + y * c;
      return [size / 2 + horizontal * scale, size / 2 - (z * .8944 - forward * .4472) * scale,
        forward + z * .5] as const;
    }
    function triangle(a: readonly number[], b: readonly number[], c0: readonly number[], color: number[]) {
      const area = (b[0]! - a[0]!) * (c0[1]! - a[1]!) - (b[1]! - a[1]!) * (c0[0]! - a[0]!);
      if (Math.abs(area) < 1e-8) return;
      const minX = Math.max(0, Math.floor(Math.min(a[0]!, b[0]!, c0[0]!)));
      const maxX = Math.min(size - 1, Math.ceil(Math.max(a[0]!, b[0]!, c0[0]!)));
      const minY = Math.max(0, Math.floor(Math.min(a[1]!, b[1]!, c0[1]!)));
      const maxY = Math.min(size - 1, Math.ceil(Math.max(a[1]!, b[1]!, c0[1]!)));
      for (let py = minY; py <= maxY; py++) for (let px = minX; px <= maxX; px++) {
        const x = px + .5, y = py + .5;
        const u = ((b[0]! - x) * (c0[1]! - y) - (b[1]! - y) * (c0[0]! - x)) / area;
        const v = ((c0[0]! - x) * (a[1]! - y) - (c0[1]! - y) * (a[0]! - x)) / area;
        const w = 1 - u - v;
        if (u < -1e-7 || v < -1e-7 || w < -1e-7) continue;
        const depthValue = u * a[2]! + v * b[2]! + w * c0[2]!, index = py * size + px;
        if (depthValue <= depthBuffer[index]!) continue;
        depthBuffer[index] = depthValue;
        rgba.set([color[0]!, color[1]!, color[2]!, 255], index * 4);
      }
    }
    for (let z = 0; z < layers; z++) for (let y = 0; y < depth; y++) for (let x = 0; x < width; x++) {
      if (!solid(x, y, z)) continue;
      const index = at(x, y, z), center = [x - (width - 1) / 2, y - (depth - 1) / 2, z - (layers - 1) / 2];
      for (const face of directions) {
        if (view[face.axis]! * face.sign <= 1e-8) continue;
        const neighbor = [x, y, z]; neighbor[face.axis]! += face.sign;
        if (solid(neighbor[0]!, neighbor[1]!, neighbor[2]!)) continue;
        const other = [0, 1, 2].filter(axis => axis !== face.axis);
        const vertices = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([u, v]) => {
          const p = [...center]; p[face.axis]! += face.sign * .5; p[other[0]!]! += u!; p[other[1]!]! += v!;
          return project(p);
        });
        const color = [0, 1, 2].map(i => Math.round(strip[index + i]! * face.light));
        triangle(vertices[0]!, vertices[1]!, vertices[2]!, color);
        triangle(vertices[0]!, vertices[2]!, vertices[3]!, color);
      }
    }
    // Add a one-pixel silhouette without covering visible detail.
    const outlined = rgba.slice();
    for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
      const i = (y * size + x) * 4;
      if (rgba[i + 3]) continue;
      if ([i - 4, i + 4, i - size * 4, i + size * 4].some(j => rgba[j + 3])) outlined.set([25, 22, 30, 255], i);
    }
    for (let y = 0; y < size; y++) atlas.set(outlined.subarray(y * size * 4, (y + 1) * size * 4), (y * size * 8 + frame * size) * 4);
  }
  return atlas;
}
