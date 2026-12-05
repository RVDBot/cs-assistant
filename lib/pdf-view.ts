// How sharp the pdf viewer draws a page. Without imports, so tests/ can load this file
// directly with `node --test`.

/** iOS refuses to draw a canvas above about 16.7 million pixels; stay below it. */
export const MAX_CANVAS_PIXELS = 16_000_000
const MAX_PIXEL_RATIO = 3

/**
 * The scale to draw a page at: as wide as the box, with the screen's extra pixels (at most
 * three times) so text stays sharp, but never more pixels than a phone can hold.
 */
export function renderScale({ pageWidth, pageHeight, boxWidth, pixelRatio }: {
  pageWidth: number; pageHeight: number; boxWidth: number; pixelRatio: number
}): number {
  const fit = boxWidth / pageWidth
  const scale = fit * Math.min(Math.max(pixelRatio, 1), MAX_PIXEL_RATIO)
  const maxScale = Math.sqrt(MAX_CANVAS_PIXELS / (pageWidth * pageHeight))
  return Math.min(scale, maxScale)
}
