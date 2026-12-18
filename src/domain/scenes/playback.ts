import type { Act, Facing, SceneMotion, SceneSnapshot, Point } from "../../contracts/scene-preview";

export type SceneState = {
  foot: Point;
  direction: Facing;
  action: Act;
  time: number;
  elapsed: number;
  carry: number;
  interaction: number | null;
  hit: boolean;
  casts: number;
  rings: number;
};
export type Control = Facing | "cast" | "interact" | "stop";
export const delta: Record<Facing, Point> = { S: [0, 1], W: [-1, 0], E: [1, 0], N: [0, -1] };
export function initial(scene: SceneSnapshot): SceneState {
  return {
    foot: [...scene.board.entry],
    direction: "N",
    action: "idle",
    time: 0,
    elapsed: 0,
    carry: 0,
    interaction: null,
    hit: false,
    casts: 0,
    rings: 0,
  };
}
export const track = (s: SceneSnapshot, v: SceneState) => s.moves[`${v.direction}-${v.action}`];
export const duration = (m: SceneMotion) => m.frames.reduce((n, f) => n + f.durationMs, 0);
export function pose(m: SceneMotion, ms: number) {
  let t = m.playback === "loop" ? ms % duration(m) : ms;
  for (const [index, frame] of m.frames.entries()) {
    if (t < frame.durationMs) return { frame, index, until: frame.durationMs - t };
    t -= frame.durationMs;
  }
  return { frame: m.frames[m.frames.length - 1]!, index: m.frames.length - 1, until: 1 };
}
export function near(s: SceneSnapshot, v: SceneState) {
  return Math.hypot(s.board.goal[0] - v.foot[0], s.board.goal[1] - v.foot[1]) <= s.interaction.radius;
}
export function control(s: SceneSnapshot, v: SceneState, key: Control) {
  if (key === "interact") {
    if (!near(s, v) || v.interaction !== null) return false;
    v.rings++;
    v.interaction = 0;
    return true;
  }
  if (v.action === "cast") return false;
  const dir = key === "cast" || key === "stop" ? v.direction : key;
  const action = key === "cast" ? "cast" : key === "stop" ? "idle" : "walk";
  if (v.direction === dir && v.action === action) return false;
  if (action === "cast") v.casts++;
  v.direction = dir;
  v.action = action;
  v.elapsed = 0;
  v.carry = 0;
  v.hit = false;
  return true;
}
export function blocked(s: SceneSnapshot, x: number, y: number) {
  const b = s.board,
    tx = Math.floor(x / b.tile),
    ty = Math.floor(y / b.tile);
  return tx < 0 || ty < 0 || tx >= b.columns || ty >= b.rows || b.blocked.some(([bx, by]) => bx === tx && by === ty);
}
export function advance(s: SceneSnapshot, v: SceneState, ms: number) {
  if (!Number.isFinite(ms) || ms < 0 || ms > 60000) throw Error("invalid_step");
  v.elapsed += ms;
  v.time += ms;
  if (v.interaction !== null) {
    v.interaction += ms;
    if (v.interaction >= duration(s.interaction)) v.interaction = null;
  }
  if (v.action === "cast") {
    const length = duration(track(s, v));
    if (v.elapsed >= length) {
      v.action = "idle";
      v.elapsed -= length;
    }
  } else if (v.action === "walk") {
    const [dx, dy] = delta[v.direction];
    v.carry += ms;
    while (v.carry >= 16) {
      v.carry -= 16;
      const x = v.foot[0] + dx,
        y = v.foot[1] + dy;
      if (blocked(s, x, y)) {
        v.hit = true;
        v.carry = 0;
        break;
      }
      v.foot = [x, y];
      v.hit = false;
    }
  }
}
export function replay(s: SceneSnapshot, commands: { input: Control; ms: number }[]) {
  const v = initial(s);
  return commands.map((c) => {
    const accepted = control(s, v, c.input);
    advance(s, v, c.ms);
    const clip = track(s, v);
    return { ...v, accepted, input: c.input, frame: pose(clip, v.elapsed).index, revision: clip.revisionId };
  });
}
