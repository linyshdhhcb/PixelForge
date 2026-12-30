import { api } from "../../shared/api-client";
import { projectIdPattern } from "../projects/project-session";
import type { HomeDraft } from "./home-draft";

// Only the tab that submitted the brief should resume it. Keep a digest, never
// another copy of the prompt. Engine detection and UI locale can change on reload.
const prefix = "pf:home:launch:1:";
type Ticket = { slot: string; key: string; stored: boolean };

async function slotFor(draft: HomeDraft) {
  const { prompt, voxelChoice, engineOverride, production, joint, planFirst } = draft;
  const input = JSON.stringify([prompt, voxelChoice?.grid, voxelChoice?.cellPx, engineOverride, production, joint, planFirst]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return prefix + Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function previous(slot: string) {
  const key = sessionStorage.getItem(slot);
  return key && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(key) ? key : null;
}

export async function rememberLaunch(draft: HomeDraft, fallback: string): Promise<Ticket> {
  let key = fallback;
  try {
    const slot = await slotFor(draft);
    key = previous(slot) ?? fallback;
    sessionStorage.setItem(slot, key);
    return { slot, key, stored: true };
  } catch { return { slot: "", key, stored: false }; }
}

export function forgetLaunch(ticket: Ticket) {
  try {
    if (ticket.stored && previous(ticket.slot) === ticket.key) sessionStorage.removeItem(ticket.slot);
  } catch { /* In-memory submission tracking still works. */ }
}

export async function recoverLaunch(draft: HomeDraft, signal: AbortSignal) {
  if (!draft.prompt || draft.planFirst) return;
  let slot, key;
  try {
    slot = await slotFor(draft);
    key = previous(slot);
  } catch { return; }
  if (!key || signal.aborted) return;
  const receipt = await api<{ projectId: string; creationId?: string; autoProduction?: boolean }>(
    "/api/v1/projects/launch-receipt", { headers: { "idempotency-key": key },
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]) });
  if (signal.aborted) return;
  if (!projectIdPattern.test(receipt.projectId) || !(receipt.creationId || receipt.autoProduction)) throw Error("receipt");
  return { ticket: { slot, key, stored: true }, receipt };
}
