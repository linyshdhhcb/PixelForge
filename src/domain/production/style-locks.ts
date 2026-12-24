import type { StyleLock, StylePayload } from "@/contracts/style";
import { canonicalDigest } from "@/domain/canonical-json";

const rules: Record<StylePayload["exceptions"][number]["rule"], StyleLock> = {
  partial_alpha: "transparency", palette_extension: "palette",
  reserved_focus_color: "palette", outline_override: "outline",
};

function value(style: StylePayload, field: StyleLock) {
  return {
    field: style[field],
    exceptions: style.exceptions.filter(e => rules[e.rule] === field),
    ...(field === "references" && { examples: style.approvedExampleRevisionIds }),
  };
}

export function lockedChanges(before: StylePayload, after: StylePayload) {
  const conflicts: (StyleLock | "locks")[] = [];
  if (canonicalDigest(before.locks ?? []) !== canonicalDigest(after.locks ?? [])) conflicts.push("locks");
  for (const key of before.locks ?? []) {
    if (canonicalDigest(value(before, key)) !== canonicalDigest(value(after, key))) conflicts.push(key);
  }
  return conflicts;
}
