import Model from "wavefunctioncollapse/model.js";
import type { FarmLayout } from "@/contracts/farm-layout";

export type Cell = [number, number];
export type FarmFixed = { masks: number[]; road: Cell[]; trees: Cell[] };
export const FARM_WFC = "wavefunctioncollapse/2.1.0+farm.1";
const steps: Cell[] = [[-1, 0], [0, 1], [1, 0], [0, -1]];
const tiles = Array.from({ length: 16 }, (_, index) => index);
const borders = [[1, 8], [8, 4], [2, 4], [1, 2]] as const;
const corners: Cell[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

export class FarmConstraint extends Error {
  constructor(readonly reason: string, readonly cells: Cell[] = [], readonly attempts?: number) { super(reason); }
}

export function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export const cellKey = (cell: Cell) => cell.join(",");
const same = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1];

function connection(a: number, b: number, side: number) {
  const out = borders[side]!;
  const incoming = borders[(side + 2) % 4]!;
  return out.every((bit, index) => Boolean(a & bit) === Boolean(b & incoming[index]!));
}

const neighbors = borders.map((_, side) => tiles.map(tile => tiles.filter(other => connection(tile, other, side))));

export function footprint(at: Cell, [width, height]: Cell): Cell[] {
  return Array.from({ length: width * height }, (_, i) => [at[0] + i % width, at[1] + Math.floor(i / width)]);
}

function pathBetween(from: Cell, to: Cell, passable: (cell: Cell) => boolean, order = steps) {
  if (!passable(from) || !passable(to)) return [];
  const queue = [from];
  const seen = new Map<string, Cell | null>([[cellKey(from), null]]);
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    if (same(current, to)) {
      const result: Cell[] = [];
      for (let cursor: Cell | null = current; cursor; cursor = seen.get(cellKey(cursor)) ?? null) result.push(cursor);
      return result.reverse();
    }
    for (const [dx, dy] of order) {
      const next: Cell = [current[0] + dx, current[1] + dy];
      const key = cellKey(next);
      if (!seen.has(key) && passable(next)) { queue.push(next); seen.set(key, current); }
    }
  }
  return [];
}

function edgeBit(cell: Cell, direction: Cell) {
  return 1 << steps.findIndex(([dx, dy]) => cell[0] + dx === direction[0] && cell[1] + dy === direction[1]);
}

export function solveFarm(layout: FarmLayout, seed: number, houseSize: Cell, doorOffset: number, fixed?: FarmFixed) {
  const { columns: cols, rows, waterSide, repair } = layout;
  const cells = Array.from({ length: cols * rows }, (_, i): Cell => [i % cols, Math.floor(i / cols)]);
  const inside = ([x, y]: Cell) => x >= 0 && y >= 0 && x < cols && y < rows;
  const index = ([x, y]: Cell) => x + y * cols;
  const distance = ([x]: Cell) => waterSide === "east" ? cols - 1 - x : x;
  const nameToEast = waterSide === "east";
  const building: Cell = layout.cottage ?? [nameToEast ? 3 : cols - 3 - houseSize[0], 1];
  const entrance: Cell = layout.entrance ?? [nameToEast ? 2 : cols - 3, rows - 1];
  const goal: Cell = [building[0] + doorOffset, building[1] + houseSize[1]];
  const base = footprint(building, houseSize);
  const bad = [...base, entrance, goal, ...layout.blocked, ...layout.pins.map(pin => pin.cell)].filter(cell => !inside(cell));
  if (bad.length) throw new FarmConstraint("cell_outside_grid", bad);
  if (entrance[0] !== 0 && entrance[0] !== cols - 1 && entrance[1] !== 0 && entrance[1] !== rows - 1) {
    throw new FarmConstraint("entrance_must_touch_boundary", [entrance]);
  }
  if (repair && (!fixed || repair[0] + repair[2] > cols || repair[1] + repair[3] > rows || fixed.masks.length !== cells.length)) {
    throw new FarmConstraint("repair_base_or_area_invalid", [[repair[0], repair[1]]]);
  }
  const inRepair = ([x, y]: Cell) => !repair || (x >= repair[0] && x < repair[0] + repair[2] && y >= repair[1] && y < repair[1] + repair[3]);
  const solid = new Set([...layout.blocked, ...base].map(cellKey));
  const waterPins = new Set(layout.pins.filter(pin => pin.terrain === "water").map(pin => cellKey(pin.cell)));
  const canRoute = (cell: Cell) => inside(cell) && distance(cell) > 1 && !solid.has(cellKey(cell)) && !waterPins.has(cellKey(cell));
  const random = seeded(seed);
  const rotation = Math.floor(random() * steps.length);
  const road = fixed?.road ?? pathBetween(entrance, goal, canRoute, [...steps.slice(rotation), ...steps.slice(0, rotation)]);
  if (road.length < 2 || !same(road[0]!, entrance) || !same(road.at(-1)!, goal) || road.some(cell => !canRoute(cell))) {
    throw new FarmConstraint("cottage_entrance_unreachable", [entrance, goal, ...layout.blocked]);
  }
  const land = new Set([...road, ...base, ...(fixed?.trees ?? []), ...layout.pins.filter(pin => pin.terrain === "land").map(pin => pin.cell)].map(cellKey));
  const roadMasks = cells.map(() => 0);
  road.forEach((cell, i) => {
    if (i > 0) roadMasks[index(cell)]! |= edgeBit(cell, road[i - 1]!);
    if (i + 1 < road.length) roadMasks[index(cell)]! |= edgeBit(cell, road[i + 1]!);
  });
  const joinCount = cells.flatMap(cell => steps.slice(1, 3).map(([dx, dy]) => [cell, [cell[0] + dx, cell[1] + dy] as Cell]))
    .filter((pair): pair is [Cell, Cell] => inside(pair[1]!));

  let conflicts: Cell[] = [];
  for (let attempt = 0; attempt < layout.attempts; attempt++) {
    const wave = new Model();
    wave.FMX = cols;
    wave.FMY = rows;
    wave.FMXxFMY = cells.length;
    wave.T = tiles.length;
    wave.weights = tiles.map(mask => mask === 0 || mask === 15 ? 5 : 1);
    wave.propagator = neighbors;
    wave.onBoundary = (x, y) => !inside([x, y]);
    wave.initialize();
    wave.clear();
    for (const cell of cells) {
      const i = index(cell), bank = distance(cell);
      const at = cellKey(cell);
      for (const mask of tiles) {
        const outsideEdit = fixed && !inRepair(cell) && mask !== fixed.masks[i];
        const forcedLand = (bank >= 4 || land.has(at)) && mask !== 0;
        const forcedWater = (bank === 0 || waterPins.has(at)) && mask !== 15;
        if (outsideEdit || forcedLand || forcedWater) wave.ban(i, mask);
      }
    }
    wave.propagate();
    if (!wave.iterate(cells.length + 1, seeded((seed + attempt * 1297) >>> 0)) || !wave.isGenerationComplete()) {
      conflicts = cells.filter((_, index) => wave.sumsOfOnes[index] === 0).slice(0, 12);
      continue;
    }
    const masks = wave.observed!;
    const vertices: Array<0 | 1> = Array.from({ length: (cols + 1) * (rows + 1) }, () => 0);
    for (const [cell, mask] of cells.map((cell, i) => [cell, masks[i]!] as const)) {
      for (const [n, [dx, dy]] of corners.entries()) {
        vertices[cell[0] + dx + (cell[1] + dy) * (cols + 1)] = mask & 1 << n ? 1 : 0;
      }
    }
    const occupied = new Set(solid);
    const treeCandidates = cells
      .filter(cell => !occupied.has(cellKey(cell)) && masks[index(cell)] === 0 && !roadMasks[index(cell)] &&
        cell[0] > 0 && cell[0] < cols - 1 && cell[1] > 1 && cell[1] < rows - 1)
      .map(cell => ({ cell, weight: random() })).sort((a, b) => a.weight - b.weight);
    const trees = fixed?.trees ?? [];
    if (!fixed) {
      for (const { cell } of treeCandidates) {
        if (trees.length === 6) break;
        if (trees.every(other => Math.abs(cell[0] - other[0]) + Math.abs(cell[1] - other[1]) >= 2)) trees.push(cell);
      }
    }
    for (const tree of trees) {
      if (!inside(tree) || occupied.has(cellKey(tree)) || masks[index(tree)] !== 0 || roadMasks[index(tree)]) {
        throw new FarmConstraint("tree_footprint_conflict", [tree]);
      }
      occupied.add(cellKey(tree));
    }
    const allWalkable = (cell: Cell) => inside(cell) && masks[index(cell)] === 0 && !occupied.has(cellKey(cell));
    const navigation = pathBetween(entrance, goal, allWalkable);
    const joinsOk = joinCount.every(([a, b]) => {
      const side = a[0] === b[0] ? 1 : 2;
      return connection(masks[index(a)]!, masks[index(b)]!, side) &&
        Boolean(roadMasks[index(a)]! & (1 << side)) === Boolean(roadMasks[index(b)]! & (1 << ((side + 2) % 4)));
    });
    if (!joinsOk || !navigation.length || !trees.length || !masks.some(mask => mask !== 0 && mask !== 15)) {
      throw new FarmConstraint("layout_quality_failed", [entrance, goal]);
    }
    return { masks, vertices, road, roadMasks, trees, building, entrance, goal, collision: cells.filter(cell => !allWalkable(cell)),
      navigation, attempts: attempt + 1, checkedJoins: joinCount.length,
      rebuiltCells: repair ? cells.filter(inRepair).length : cells.length,
      retainedCells: fixed ? cells.filter(cell => masks[index(cell)] === fixed.masks[index(cell)]).length : 0 };
  }
  throw new FarmConstraint("terrain_constraints_conflict", conflicts, layout.attempts);
}
