/** Native .aseprite and .ase use the same header. Reject truncated or mismatched artifacts. */
export function readAsepriteHeader(bytes: Uint8Array) {
  if (bytes.byteLength < 128) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== bytes.byteLength || view.getUint16(4, true) !== 0xa5e0) return null;
  const frames = view.getUint16(6, true);
  const width = view.getUint16(8, true);
  const height = view.getUint16(10, true);
  if (!width || !height || !frames) return null;
  let offset = 128;
  for (let i = 0; i < frames; i++) {
    if (offset + 16 > bytes.byteLength || view.getUint16(offset + 4, true) !== 0xf1fa) return null;
    const size = view.getUint32(offset, true);
    if (size < 16 || offset + size > bytes.byteLength) return null;
    offset += size;
  }
  return offset === bytes.byteLength ? { width, height, frames } : null;
}
