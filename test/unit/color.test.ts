import { describe, expect, it } from "vitest";
import {
  contrast,
  fixContrast,
  parseColor,
  parseContrastSummary,
  toHex,
} from "../../src/fix/color.ts";

const c = (v: string) => parseColor(v) as NonNullable<ReturnType<typeof parseColor>>;

describe("contrast", () => {
  it("matches WCAG's reference values", () => {
    expect(contrast(c("#000"), c("#fff"))).toBeCloseTo(21, 5);
    expect(contrast(c("#aaa"), c("#fff"))).toBeCloseTo(2.32, 2);
    expect(contrast(c("#767676"), c("#fff"))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("parseColor", () => {
  it("reads the simple forms and refuses the rest", () => {
    expect(parseColor("#aaa")).toEqual({ r: 170, g: 170, b: 170 });
    expect(parseColor("rgb(244, 160, 160)")).toEqual({ r: 244, g: 160, b: 160 });
    expect(parseColor("var(--muted)")).toBeNull();
    expect(parseColor("color-mix(in srgb, red, blue)")).toBeNull();
  });
});

describe("fixContrast", () => {
  it("darkens grey on white just enough for 4.5:1, keeping it grey", () => {
    const out = fixContrast(c("#aaa"), c("#fff"), 4.5) as NonNullable<
      ReturnType<typeof fixContrast>
    >;
    expect(contrast(out, c("#fff"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(out, c("#fff"))).toBeLessThan(4.7);
    expect(out.r).toBe(out.g);
    expect(toHex(out)).toBe("#767676");
  });

  it("keeps the hue of a coloured text (pale red stays red)", () => {
    const out = fixContrast(c("#f4a0a0"), c("#fff"), 4.5) as NonNullable<
      ReturnType<typeof fixContrast>
    >;
    expect(contrast(out, c("#fff"))).toBeGreaterThanOrEqual(4.5);
    expect(out.r).toBeGreaterThan(out.g);
    expect(out.g).toBe(out.b);
  });

  it("lightens on a dark background, and gives up when nothing can reach the ratio", () => {
    const out = fixContrast(c("#555"), c("#222"), 4.5) as NonNullable<
      ReturnType<typeof fixContrast>
    >;
    expect(contrast(out, c("#222"))).toBeGreaterThanOrEqual(4.5);
    expect(out.r).toBeGreaterThan(0x55);
    expect(fixContrast(c("#777"), c("#777"), 22)).toBeNull();
  });
});

describe("parseContrastSummary", () => {
  it("reads axe's failure summary", () => {
    const summary =
      "Fix any of the following:\n  Element has insufficient color contrast of 2.32 (foreground color: #aaaaaa, background color: #ffffff, font size: 12.0pt (16px), font weight: normal). Expected contrast ratio of 4.5:1";
    expect(parseContrastSummary(summary)).toEqual({
      fg: { r: 170, g: 170, b: 170 },
      bg: { r: 255, g: 255, b: 255 },
      ratio: 4.5,
    });
  });
});
