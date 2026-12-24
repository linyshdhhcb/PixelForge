import { DomainFailure } from "../../../errors";

// Only the corner renderer duplicates boundary samples. Ordinary tiles need not match.
export function checkSharedEdges(data: Buffer, width: number, height: number, size: number) {
  if (![width,height,size].every(Number.isSafeInteger) || size < 2 || width < size || height < size ||
      width % size || height % size || data.length !== width * height * 4) {
    throw new DomainFailure("validation_failed", "Invalid terrain grid.");
  }
  let pairs = 0;
  function compare(x:number, y:number, step:number) {
    const b = (y * width + x) * 4;
    const a = b - step * 4;
    pairs++;
    if (!data[a+3] && !data[b+3]) return;
    if (data.readUInt32BE(a) !== data.readUInt32BE(b)) {
      throw new DomainFailure("validation_failed", "Terrain edges differ.", {
        reason:"terrain_seam", x, y, axis:step === 1 ? "x" : "y",
      });
    }
  }
  for (let x=size; x<width; x+=size)
    for (let y=0; y<height; y++) compare(x,y,1);
  for (let y=size; y<height; y+=size)
    for (let x=0; x<width; x++) compare(x,y,width);
  return { pairs };
}
