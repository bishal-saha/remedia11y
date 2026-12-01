import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { changedPixels } from "../../src/checks/pixels.ts";

/** A width×height PNG filled with grey `shade`, with optional pixels set to other shades. */
function png(width: number, height: number, shade: number, set: [number, number, number][] = []) {
  const image = new PNG({ width, height });
  image.data.fill(shade);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  for (const [x, y, value] of set) {
    const at = (y * width + x) * 4;
    image.data[at] = image.data[at + 1] = image.data[at + 2] = value;
  }
  return PNG.sync.write(image);
}

describe("changedPixels", () => {
  it("is 0 for identical images", () => {
    expect(changedPixels(png(4, 4, 200), png(4, 4, 200))).toBe(0);
  });

  it("ignores anti-aliasing noise of a shade or two", () => {
    // The real case that made byte comparison flaky: one border pixel 162 vs 161.
    expect(changedPixels(png(4, 4, 255, [[1, 1, 162]]), png(4, 4, 255, [[1, 1, 161]]))).toBe(0);
  });

  it("counts pixels that visibly change, such as a thin light-grey ring", () => {
    const ring: [number, number, number][] = [
      [0, 0, 221],
      [1, 0, 221],
      [2, 0, 221],
    ];
    expect(changedPixels(png(4, 4, 255, ring), png(4, 4, 255))).toBe(3);
  });

  it("treats a different size as different everywhere", () => {
    expect(changedPixels(png(4, 4, 255), png(4, 5, 255))).toBe(16);
  });

  it("counts a subtle background change (#f5f5f5 to #e0e0e0) as visible", () => {
    expect(changedPixels(png(2, 2, 0xf5), png(2, 2, 0xe0))).toBe(4);
  });
});
