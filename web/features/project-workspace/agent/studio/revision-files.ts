import { VOXEL_FILES } from "../../../../../src/contracts/voxel";
import type { Artifact } from "./sheet";

type Entry = { id: string; fileKey: string; sha256: string };

// Some summaries only report status. A supplied inventory must match the visible files.
// Callers also check project, asset, revision and approval before allowing an action.
export function matchesCurrent(a: Artifact, revision: { files?: Entry[] }) {
  const { files } = revision;
  if (files === undefined) return true;
  if (!Array.isArray(files)) return false;
  const has = (key: string, id: string, sha?: string) =>
    files.some(f => f.fileKey === key && f.id === id && (!sha || f.sha256 === sha));
  return has("prop", a.fileId, a.sha256) &&
    (!a.metadataFileId || has("metadata", a.metadataFileId, a.metadataSha256)) &&
    (!a.modelFiles || a.modelFiles.every(f => has(VOXEL_FILES[f.format].key, f.fileId, f.sha256))) &&
    (!a.auxiliary || a.auxiliary.every(f => has(f.key, f.fileId, f.sha256))) &&
    (!a.sourceFiles || a.sourceFiles.every(f => has("aseprite-source", f.fileId, f.sha256)));
}
