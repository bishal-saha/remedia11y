/**
 * Compare two screenshots the way a person would: did anything visibly change?
 *
 * Chromium's anti-aliasing is not perfectly repeatable: the same page can come back with one edge
 * pixel one shade lighter. So a pixel only counts as changed when one of its colour channels moves
 * by more than TOLERANCE (out of 255). The noise seen in practice is 1; a subtle real focus style
 * (#f5f5f5 to #e0e0e0, a background change) is 21.
 */
import { PNG } from "pngjs";

export const TOLERANCE = 8;

/** Number of pixels that differ visibly. Images of different sizes differ everywhere. */
export function changedPixels(a: Buffer, b: Buffer, tolerance = TOLERANCE): number {
  const one = PNG.sync.read(a);
  const two = PNG.sync.read(b);
  if (one.width !== two.width || one.height !== two.height) return one.width * one.height;
  let changed = 0;
  for (let i = 0; i < one.data.length; i += 4) {
    for (let c = 0; c < 4; c++) {
      if (Math.abs((one.data[i + c] ?? 0) - (two.data[i + c] ?? 0)) > tolerance) {
        changed++;
        break;
      }
    }
  }
  return changed;
}
