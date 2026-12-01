import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import type { StateCapture } from "../../src/fix/replay.ts";
import { compareStates, lineDiff, pixelChanges } from "../../src/fix/verify.ts";
import { looseFingerprint } from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";

/** A 40×20 white PNG with optional black rectangles [x, y, w, h]. */
function shot(...rects: [number, number, number, number][]): Buffer {
  const png = new PNG({ width: 40, height: 20 });
  png.data.fill(255);
  for (const [x, y, w, h] of rects) {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const i = (yy * 40 + xx) * 4;
        png.data[i] = png.data[i + 1] = png.data[i + 2] = 0;
      }
    }
  }
  return PNG.sync.write(png);
}

const finding = (ruleId: string, target: string, html = "<div>"): Finding => ({
  ruleId,
  impact: "serious",
  wcag: { criteria: [], level: null, version: null, en301549: [], bestPractice: false },
  help: "",
  helpUrl: "",
  pageUrl: "http://x/",
  state: "default",
  target: [target],
  ancestry: [`html > body > ${target}`],
  html,
  summary: "",
});

const wishlist = finding("r11y-keyboard", "div", '<div role="button">Save</div>');
const contrast = finding("color-contrast", "p", '<p class="promo">');
const before: StateCapture = {
  findings: [wishlist, contrast],
  aria: '- heading "Boots" [level=1]\n- text: Save\n- paragraph: Sale',
  shot: shot([2, 2, 6, 6]),
  boxes: [{ x: 2, y: 2, width: 6, height: 6 }],
};
const target = { loose: looseFingerprint(wishlist), ruleId: "r11y-keyboard", text: "Save" };
const element = { pixels: "element", tree: "element" } as const;

describe("compareStates", () => {
  it("accepts a fix that removes the issue and changes only the element", () => {
    const after: StateCapture = {
      ...before,
      findings: [contrast],
      aria: '- heading "Boots" [level=1]\n- button "Save"\n- paragraph: Sale',
      shot: shot([2, 2, 7, 6]),
    };
    const verdict = compareStates(before, after, target, element);
    expect(verdict).toMatchObject({ ok: true, reasons: [] });
    expect(verdict.notes.join(" ")).toContain('- text: Save → - button "Save"');
  });

  it("rejects when the issue stays, something new appears, or the tree changes elsewhere", () => {
    const after: StateCapture = {
      ...before,
      findings: [wishlist, contrast, finding("button-name", "button")],
      aria: before.aria.replace("paragraph: Sale", "paragraph: Sold out"),
    };
    expect(compareStates(before, after, target, element).reasons).toEqual([
      "the issue is still there (r11y-keyboard)",
      "new problem: button-name on button",
      "the accessibility tree changed elsewhere: - paragraph: Sale",
    ]);
  });

  it("rejects pixels changed outside the element, and any change when none is allowed", () => {
    const moved: StateCapture = {
      ...before,
      findings: [contrast],
      shot: shot([2, 2, 6, 6], [30, 10, 4, 4]),
    };
    expect(compareStates(before, moved, target, element).reasons).toEqual([
      "16 pixels changed outside the fixed element",
    ]);
    const inside: StateCapture = { ...before, findings: [contrast], shot: shot([2, 2, 7, 6]) };
    expect(compareStates(before, inside, target, { pixels: "none", tree: "none" }).ok).toBe(false);
  });
});

describe("pixelChanges / lineDiff", () => {
  it("counts inside and outside separately, and a resize as a change", () => {
    expect(pixelChanges(shot(), shot([0, 0, 2, 2]), [{ x: 0, y: 0, width: 1, height: 1 }])).toEqual(
      {
        outside: 0,
        inside: 4,
        sizeChanged: false,
      },
    );
    const tall = new PNG({ width: 40, height: 21 });
    expect(pixelChanges(shot(), PNG.sync.write(tall), []).sizeChanged).toBe(true);
  });

  it("diffs lines as multisets", () => {
    expect(lineDiff("a\nb\nb", "b\nc\nb")).toEqual({ removed: ["a"], added: ["c"] });
  });
});

describe("tree check (review p4-s10)", () => {
  const add = finding("r11y-keyboard", "div", '<div role="button">Add</div>');
  const base: StateCapture = {
    findings: [add],
    aria: '- text: Add\n- button "Add to cart"',
    shot: shot(),
    boxes: [],
  };
  const t = { loose: looseFingerprint(add), ruleId: "r11y-keyboard", text: "Add" };

  it("does not accept a line that merely contains the text", () => {
    const after: StateCapture = {
      ...base,
      findings: [],
      aria: '- button "Add"\n- button "Add to basket"',
    };
    expect(compareStates(base, after, t, element).reasons).toEqual([
      'the accessibility tree changed elsewhere: - button "Add to cart"',
    ]);
  });

  it("rejects a fix that makes the element disappear", () => {
    const after: StateCapture = { ...base, findings: [], aria: '- button "Add to cart"' };
    expect(compareStates(base, after, t, element).reasons).toEqual([
      "the fixed element is gone from the accessibility tree",
    ]);
  });
});

describe("name allowance (phase 5)", () => {
  const img = finding("image-alt", "img", '<img src="boot.svg">');
  const base: StateCapture = {
    findings: [img],
    aria: '- img\n- link "Cart":\n  - /url: cart.html',
    shot: shot(),
    boxes: [],
  };
  const t = { loose: looseFingerprint(img), ruleId: "image-alt", text: "Brown leather boot" };
  const named = { pixels: "none", tree: "name" } as const;

  it("accepts exactly: the element gained the drafted name", () => {
    const after = {
      ...base,
      findings: [],
      aria: base.aria.replace("- img", '- img "Brown leather boot"'),
    };
    expect(compareStates(base, after, t, named)).toMatchObject({ ok: true });
  });

  it("rejects any other tree change, even one mentioning the words", () => {
    const after = {
      ...base,
      findings: [],
      aria: '- img "Brown leather boot"\n- link "Brown leather boot":\n  - /url: cart.html',
    };
    expect(compareStates(base, after, t, named).ok).toBe(false);
  });
});
