type Axis = "x" | "z" | "y";
type Opening = {
  axis: Axis; area: number; width: number; height: number; tilted: boolean;
  minU: number; maxU: number; minV: number; maxV: number;
};

// Each occupied voxel covers exactly three half-height rows in 2*y ± depth.
// Test entire pixel footprints, not just rays through voxel centres.
function projectTilted(mask: Uint8Array, width: number, col: number, row: number) {
  const start = row * width + col;
  mask[start] = mask[start + width] = mask[start + 2 * width] = 1;
}

function collect(mask: Uint8Array, width: number, axis: Axis, tilted: boolean, openings: Opening[]) {
  const rows = mask.length / width, scale = tilted ? 2 : 1;
  const queue = new Uint16Array(mask.length);
  let end = 0;
  function visit(at: number) {
    if (mask[at] !== 0) return;
    mask[at] = 2;
    queue[end++] = at;
  }
  function flood() {
    for (let i = 0; i < end; i++) {
      const at = queue[i]!, x = at % width;
      if (x > 0) visit(at - 1);
      if (x + 1 < width) visit(at + 1);
      if (at >= width) visit(at - width);
      if (at + width < mask.length) visit(at + width);
    }
  }

  // Remove all exterior background, including slots that reach just one edge.
  for (let x = 0; x < width; x++) {
    visit(x);
    visit(mask.length - width + x);
  }
  for (let row = 0; row < rows; row++) {
    visit(row * width);
    visit((row + 1) * width - 1);
  }
  flood();

  for (let at = 0; at < mask.length; at++) {
    if (mask[at] !== 0) continue;
    end = 0;
    visit(at);
    flood();
    if (end < 4 * scale) continue;
    let minX = width, maxX = 0, minY = rows, maxY = 0, fits = false;
    for (let i = 0; i < end; i++) {
      const pixel = queue[i]!, x = pixel % width, y = Math.floor(pixel / width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      // Neighbouring background pixels must belong to this same component.
      if (fits || x + 1 >= width || y + 2 * scale > rows) continue;
      let run = 0;
      for (; run < 2 * scale; run++) {
        const p = pixel + run * width;
        if (mask[p] !== 2 || mask[p + 1] !== 2) break;
      }
      fits = run === 2 * scale;
    }
    if (fits) openings.push({
      axis, tilted, area: end / scale, width: maxX - minX + 1, height: (maxY - minY + 1) / scale,
      minU: minX, maxU: maxX, minV: minY, maxV: maxY,
    });
  }
}

/**
 * Inclusive (u,v) bounds use (z,y) for X, (x,y) for Z and (x,z) for Y.
 * Tilted v bounds use half-rows starting at 2*y + grid-1-depth (+) or 2*y + depth (-).
 * Heights and areas always use unforeshortened voxel units.
 */
export function openingViews(data: Uint8Array, grid: number): Opening[] {
  if (!Number.isInteger(grid) || grid < 1 || grid > 48 || data.length !== grid ** 3) return [];
  const plane = grid * grid;
  const xView = new Uint8Array(plane), zView = new Uint8Array(plane), yView = new Uint8Array(plane);
  const posX = new Uint8Array(3 * plane), negX = new Uint8Array(3 * plane);
  const posZ = new Uint8Array(3 * plane), negZ = new Uint8Array(3 * plane);
  for (let z = 0; z < grid; z++) {
    for (let y = 0; y < grid; y++) {
      const base = z * plane + y * grid;
      for (let x = 0; x < grid; x++) {
        if (!data[base + x]) continue;
        xView[y * grid + z] = zView[y * grid + x] = yView[z * grid + x] = 1;
        projectTilted(posX, grid, z, 2 * y + grid - 1 - x);
        projectTilted(negX, grid, z, 2 * y + x);
        projectTilted(posZ, grid, x, 2 * y + grid - 1 - z);
        projectTilted(negZ, grid, x, 2 * y + z);
      }
    }
  }
  const openings: Opening[] = [];
  collect(xView, grid, "x", false, openings);
  collect(zView, grid, "z", false, openings);
  collect(yView, grid, "y", false, openings);
  collect(posX, grid, "x", true, openings);
  collect(negX, grid, "x", true, openings);
  collect(posZ, grid, "z", true, openings);
  collect(negZ, grid, "z", true, openings);
  return openings;
}
