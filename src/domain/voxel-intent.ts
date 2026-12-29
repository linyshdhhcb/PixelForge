// A 2D sprite may use a voxel aesthetic. A request for editable geometry needs the explicit mode.
export function requestsVoxelOutput(prompt: string) {
  if (/(?:\.vox\b|\.glb\b|\b(?:vox|glb)\b|体素(?:模型|文件)|\bvoxel\s+(?:model|file|mesh)s?\b)/i.test(prompt)) return true;
  if (/(?:\b2d\b|二维|平面|精灵图|\bsprites?\b|\bvoxel[- ]style\b|体素风)/i.test(prompt)) return false;
  return /体素|\bvoxels?\b|(?:3d|三维)\s*(?:立体)?(?:像素|模型|pixel\b)/i.test(prompt);
}
