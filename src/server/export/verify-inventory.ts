import type { BlobStore } from "../storage/blob-store";

/** One verification per content hash and per preflight, never cached across requests. */
export async function invalidFiles(
  blobs: Pick<BlobStore, "verify">,
  files: ReadonlyMap<string, { revisions: ReadonlySet<string> }>,
): Promise<Set<string>> {
  const hashes = [...files.keys()];
  const invalid = new Set<string>();
  for (let start = 0; start < hashes.length; start += 8) {
    const batch = hashes.slice(start, start + 8);
    const verified = await Promise.all(batch.map(hash => blobs.verify(hash).catch(() => false)));
    batch.forEach((hash, i) => {
      if (!verified[i]) for (const id of files.get(hash)!.revisions) invalid.add(id);
    });
  }
  return invalid;
}
