// Only this disposable process compiles third-party bytes. No host functions or shared memory.
import { readFileSync } from "node:fs";

function load(bytes) {
  // Accept a small ABI: one integer signature, functions, one export and code.
  // Custom sections carry metadata. No imports, tables, memory, globals, start or data.
  const signature = Buffer.from([1, 0x60, 3, 0x7f, 0x7f, 0x7f, 1, 0x7f]);
  let typed = false;
  for (let i = 8; i < bytes.length;) {
    const section = bytes[i++];
    if (![0, 1, 3, 7, 10].includes(section)) throw Error();
    let length = 0;
    for (let shift = 0; ; shift += 7) {
      if (shift > 28 || i >= bytes.length) throw Error();
      const b = bytes[i++];
      length += (b & 127) * 2 ** shift;
      if (!(b & 128)) break;
    }
    if (i + length > bytes.length) throw Error();
    if (section === 1) {
      if (!signature.equals(bytes.subarray(i, i + length))) throw Error();
      typed = true;
    }
    i += length;
  }
  if (!typed) throw Error();
  const mod = new WebAssembly.Module(bytes);
  const exports = WebAssembly.Module.exports(mod);
  if (exports.length !== 1 || exports[0].name !== "shade" || exports[0].kind !== "function") throw Error();
  return new WebAssembly.Instance(mod, {}).exports.shade;
}

try {
  const request = JSON.parse(readFileSync(0, "utf8"));
  const shade = load(Buffer.from(request.module, "base64"));
  const rgba = Buffer.from(request.rgba, "base64");
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    const rgb = shade(rgba.readUIntBE(i, 3), (i / 4) % request.width, Math.floor(i / 4 / request.width));
    rgba.writeUIntBE(rgb & 0xffffff, i, 3);
  }
  process.stdout.write(rgba);
} catch {
  process.exitCode = 1;
}
