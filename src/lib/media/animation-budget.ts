export const ANIMATION_PIXEL_BUDGET = 4_194_304;

export function animationFitsPixelBudget(width: number, height: number, frameCount = 1) {
  const pixels = width * height * frameCount;
  return Number.isSafeInteger(pixels) && pixels > 0 && pixels <= ANIMATION_PIXEL_BUDGET;
}
