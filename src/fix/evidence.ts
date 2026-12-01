/**
 * Evidence for a reviewer: what the fixed element looked like before and after the fix, cut from
 * the verifier's own full-page screenshots of the issue's state (so the pictures show exactly
 * what was verified, not a later re-render).
 */
import { PNG } from "pngjs";
import type { Box } from "./replay.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the verifier saw in the issue's own state, kept for the evidence bundle. */
export interface Evidence {
  page: string;
  state: string;
  before: Buffer;
  after: Buffer;
  /** The fixed elements' boxes before the fix (page coordinates). */
  boxes: Box[];
}

export const PAD = 24;
export const MAX = { width: 1200, height: 900 } as const;

/**
 * The area to show: the boxes together plus PAD, inside the image, at most MAX. When the boxes
 * together are bigger than MAX (a colour fix that touches every matching element), the first
 * box, the issue's own element, is shown. Null when there is nothing to show.
 */
export function cropArea(
  boxes: readonly Box[],
  image: { width: number; height: number },
): Rect | null {
  const inside = boxes.filter(
    (b) =>
      b.width > 0 &&
      b.height > 0 &&
      b.x < image.width &&
      b.y < image.height &&
      b.x + b.width > 0 &&
      b.y + b.height > 0,
  );
  if (inside.length === 0) return null;
  const union = (list: readonly Box[]) => {
    const x0 = Math.min(...list.map((b) => b.x));
    const y0 = Math.min(...list.map((b) => b.y));
    const x1 = Math.max(...list.map((b) => b.x + b.width));
    const y1 = Math.max(...list.map((b) => b.y + b.height));
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  };
  let area = union(inside);
  if (area.width + 2 * PAD > MAX.width || area.height + 2 * PAD > MAX.height) {
    area = union(inside.slice(0, 1));
  }
  const x = Math.max(0, Math.floor(area.x - PAD));
  const y = Math.max(0, Math.floor(area.y - PAD));
  const right = Math.min(image.width, Math.ceil(area.x + area.width + PAD));
  const bottom = Math.min(image.height, Math.ceil(area.y + area.height + PAD));
  const width = Math.min(right - x, MAX.width);
  const height = Math.min(bottom - y, MAX.height);
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Cut `rect` out of a PNG (clamped to the image). */
export function cropPng(png: Buffer, rect: Rect): Buffer {
  const source = PNG.sync.read(png);
  const width = Math.min(rect.width, source.width - rect.x);
  const height = Math.min(rect.height, source.height - rect.y);
  if (width <= 0 || height <= 0) throw new RangeError("crop area is outside the image");
  const out = new PNG({ width, height });
  PNG.bitblt(source, out, rect.x, rect.y, width, height, 0, 0);
  return PNG.sync.write(out);
}

/** Before and after crops of the same area, or null when the fix shows nothing on screen. */
export function evidenceImages(evidence: Evidence): { before: Buffer; after: Buffer } | null {
  const before = PNG.sync.read(evidence.before);
  const after = PNG.sync.read(evidence.after);
  // The same area in both pictures, so they can be compared side by side; an image that changed
  // size (a reflow fix) is cut to what both have.
  const rect = cropArea(evidence.boxes, {
    width: Math.min(before.width, after.width),
    height: Math.min(before.height, after.height),
  });
  if (rect === null) return null;
  return { before: cropPng(evidence.before, rect), after: cropPng(evidence.after, rect) };
}
