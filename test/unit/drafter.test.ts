import { describe, expect, it } from "vitest";
import {
  costOf,
  type DraftRequest,
  displayText,
  kindFor,
  rejectDraft,
} from "../../src/llm/drafter.ts";

const request = (overrides: Partial<DraftRequest> = {}): DraftRequest => ({
  ruleId: "image-alt",
  kind: "alt",
  html: '<img src="images/boot.svg" class="product-photo">',
  nearbyText: "Ridge Trail Boot",
  pageTitle: "Ridge Trail Boot · Kestrel Outfitters",
  pageUrl: "http://shop.test/product.html",
  ...overrides,
});
const draft = (text: string, decorative = false) => ({ text, decorative, reason: "r" });

describe("kindFor", () => {
  it("maps rules to the kind of words they need, and leaves the rest to a person", () => {
    expect(kindFor("image-alt")).toBe("alt");
    expect(kindFor("link-name")).toBe("name");
    expect(kindFor("label")).toBe("label");
    expect(kindFor("document-title")).toBeNull();
  });
});

describe("rejectDraft", () => {
  it("accepts specific, short words", () => {
    expect(rejectDraft(draft("Brown leather hiking boot, side view"), request())).toBeNull();
  });

  it("rejects generic words, file names, overlong text and markup", () => {
    expect(rejectDraft(draft("Image"), request())).toMatch(/kind of element/);
    expect(rejectDraft(draft("Photo of a boot"), request())).toMatch(/image of/);
    expect(rejectDraft(draft("boot.svg"), request())).toMatch(/file name/);
    expect(rejectDraft(draft("boot"), request())).toMatch(/file name/);
    expect(rejectDraft(draft("x".repeat(126)), request())).toMatch(/126 characters/);
    expect(rejectDraft(draft('Boot" onerror="alert(1)'), request())).toMatch(/do not belong/);
    expect(rejectDraft(draft(""), request())).toMatch(/empty/);
  });

  it("allows decorative only for an <img>, and then only with an empty text", () => {
    expect(rejectDraft(draft("", true), request())).toBeNull();
    expect(rejectDraft(draft("Boot", true), request())).toMatch(/empty alt/);
    const button = request({
      ruleId: "button-name",
      kind: "name",
      html: "<button><svg></svg></button>",
    });
    expect(rejectDraft(draft("", true), button)).toMatch(/only an <img>/);
  });
});

describe("costOf", () => {
  it("prices calls per million tokens, and never treats an unknown model as free", () => {
    expect(costOf("claude-opus-5-5", 1_000_000, 100_000)).toBeCloseTo(6, 6);
    expect(costOf("some-new-model", 1_000, 0)).toBeGreaterThan(0);
  });
});

describe("review fixes (p5-s08)", () => {
  it("refuses control, bidi and escape characters, line breaks, & and curly quotes", () => {
    for (const text of [
      "Boot\u001b[2J",
      "Boot\nline two",
      "Boot\u202Eeman",
      "Boot \\ poles",
      "Boot &quot; x",
      "Boot &#34; x",
      "\u201cBoot\u201d",
    ]) {
      expect(rejectDraft(draft(text), request()), JSON.stringify(text)).toMatch(/do not belong/);
    }
  });

  it("displayText makes model text safe for a terminal: one line, no control characters, clipped", () => {
    expect(displayText("a\u001b[31mb\nc", 200)).toBe("a [31mb c");
    expect(displayText("x".repeat(300))).toHaveLength(200);
  });
});
