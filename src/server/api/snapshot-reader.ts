import type { Studio } from "../studio";

/**
 * Per API instance, for synchronous database-only reads with validated JSON arguments.
 * Keep identity checks, response headers, live previews and request logging outside this function.
 * An event insert is the only local change ignored here. Other connections (including the Worker)
 * always invalidate, even if they only wrote a heartbeat.
 */
export function snapshotReader<Args extends unknown[], Value>(
  studio: Studio, read: (...args: Args) => Value, capacity = 1,
) {
  let external = -1, local = -1;
  const entries = new Map<string, Value>();
  return (...args: Args): Value => {
    const stamp = studio.db.readVersion();
    if (!stamp) return read(...args);
    const writes = stamp.local - studio.telemetry.localEventWrites;
    if (external !== stamp.external || local !== writes) {
      entries.clear();
      external = stamp.external;
      local = writes;
    }
    const key = JSON.stringify(args);
    const hit = entries.get(key);
    if (hit !== undefined) return hit;
    const value = read(...args);
    if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
    entries.set(key, value);
    return value;
  };
}
