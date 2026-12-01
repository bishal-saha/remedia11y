import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { cropArea, cropPng, evidenceImages, MAX, PAD } from "../../src/fix/evidence.ts";

const image = { width: 1280, height: 3000 };

function png(width: number, height: number, fill: number): Buffer {
  const out = new PNG({ width, height });
  out.data.fill(fill);
  return PNG.sync.write(out);
}

describe("cropArea", () => {
  it("pads the boxes together", () => {
    expect(
      cropArea(
        [
          { x: 100, y: 200, width: 50, height: 20 },
          { x: 300, y: 260, width: 40, height: 10 },
        ],
        image,
      ),
    ).toEqual({ x: 100 - PAD, y: 200 - PAD, width: 240 + 2 * PAD, height: 70 + 2 * PAD });
  });

  it("stays inside the image", () => {
    expect(cropArea([{ x: 5, y: 2, width: 20, height: 20 }], { width: 40, height: 30 })).toEqual({
      x: 0,
      y: 0,
      width: 40,
      height: 30,
    });
  });

  it("shows the first box when all of them are too big together", () => {
    const area = cropArea(
      [
        { x: 10, y: 100, width: 200, height: 40 },
        { x: 10, y: 2500, width: 200, height: 40 },
      ],
      image,
    );
    expect(area).toEqual({ x: 0, y: 100 - PAD, width: 210 + PAD, height: 40 + 2 * PAD });
  });

  it("never exceeds the maximum, and is null with nothing to show", () => {
    const area = cropArea([{ x: 0, y: 0, width: 1280, height: 2000 }], image);
    expect(area?.width).toBe(MAX.width);
    expect(area?.height).toBe(MAX.height);
    expect(cropArea([], image)).toBeNull();
    expect(cropArea([{ x: 5000, y: 0, width: 10, height: 10 }], image)).toBeNull();
    expect(cropArea([{ x: 5, y: 5, width: 0, height: 10 }], image)).toBeNull();
  });
});

describe("cropPng / evidenceImages", () => {
  it("cuts the same area out of both pictures", () => {
    const images = evidenceImages({
      page: "http://x/",
      state: "default",
      before: png(200, 100, 0),
      after: png(200, 120, 255),
      boxes: [{ x: 50, y: 30, width: 20, height: 10 }],
    });
    const before = PNG.sync.read(images?.before as Buffer);
    const after = PNG.sync.read(images?.after as Buffer);
    expect([before.width, before.height]).toEqual([20 + 2 * PAD, 10 + 2 * PAD]);
    expect([after.width, after.height]).toEqual([before.width, before.height]);
    expect(after.data[0]).toBe(255);
  });

  it("refuses an area outside the image", () => {
    expect(() => cropPng(png(10, 10, 0), { x: 20, y: 0, width: 5, height: 5 })).toThrow(RangeError);
  });
});
