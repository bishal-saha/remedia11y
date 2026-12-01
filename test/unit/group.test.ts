import { readFileSync } from "node:fs";
import type { AxeResults } from "axe-core";
import { describe, expect, it } from "vitest";
import { normaliseAxe } from "../../src/engine/axe.ts";
import {
  fingerprint,
  fixLocation,
  groupFindings,
  htmlSkeleton,
  looksGenerated,
  looseFingerprint,
  normaliseSelector,
} from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";

const recorded = JSON.parse(
  readFileSync(new URL("../fixtures/axe-category.json", import.meta.url), "utf8"),
) as AxeResults;
const category = normaliseAxe(recorded, {
  pageUrl: "http://shop.test/category.html",
  state: "default",
});

function finding(overrides: Partial<Finding>): Finding {
  return {
    ruleId: "image-alt",
    impact: "critical",
    wcag: { criteria: ["1.1.1"], level: "A", version: "2.0", en301549: [], bestPractice: false },
    help: "Images must have alternative text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt",
    pageUrl: "http://shop.test/",
    state: "default",
    target: ["img"],
    ancestry: ["html > body > main:nth-child(2) > img:nth-child(2)"],
    html: '<img src="hero.svg" class="hero">',
    summary: "",
    ...overrides,
  };
}

describe("looksGenerated", () => {
  it("spots hashes, CSS-module suffixes and framework ids", () => {
    for (const token of [
      "css-1x2y3z",
      "Button_primary__3xYz1",
      "a1b2c3d4e5",
      "radix-123",
      "r:17",
    ]) {
      expect(looksGenerated(token), token).toBe(true);
    }
  });

  it("keeps hand-written names", () => {
    for (const token of [
      "hero",
      "quick-view",
      "card",
      "menu-toggle",
      "h1",
      "col-2",
      "size-guide",
    ]) {
      expect(looksGenerated(token), token).toBe(false);
    }
  });
});

describe("normaliseSelector", () => {
  it("drops list positions", () => {
    expect(normaliseSelector("html > body > ul:nth-child(2) > li:nth-of-type(3) > a")).toBe(
      "html > body > ul > li > a",
    );
  });

  it("drops generated ids and classes but keeps hand-written ones", () => {
    expect(normaliseSelector("#radix-123 > button.css-1x2y3z.primary")).toBe("> button.primary");
    expect(normaliseSelector("#main > img.hero")).toBe("#main > img.hero");
  });
});

describe("htmlSkeleton", () => {
  it("keeps the tag, attribute names and identity values; drops text and labels", () => {
    expect(
      htmlSkeleton(
        '<button type="button" class="tiny" aria-label="Compare Ridge Trail Boot">=</button>',
      ),
    ).toBe("<button aria-label class=tiny type=button>");
  });

  it("makes copies of the same markup identical", () => {
    const a = htmlSkeleton('<a href="/boots/ridge" class="card-link">Ridge</a>');
    const b = htmlSkeleton('<a href="/boots/scree" class="card-link">Scree</a>');
    expect(a).toBe(b);
  });

  it("tells different markup apart", () => {
    expect(htmlSkeleton('<img src="hero.svg" class="hero">')).not.toBe(
      htmlSkeleton('<img src="boot.svg" class="product-photo">'),
    );
  });

  it("returns an empty skeleton for something that is not a tag", () => {
    expect(htmlSkeleton("just text")).toBe("");
  });
});

describe("fingerprint", () => {
  it("is stable, short and ignores page, state and position", () => {
    const a = finding({ pageUrl: "http://shop.test/a", state: "default" });
    const b = finding({
      pageUrl: "http://shop.test/b",
      state: "toggle: Menu",
      ancestry: ["html > body > main:nth-child(3) > img:nth-child(5)"],
    });
    expect(fingerprint(a)).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprint(a)).toBe(fingerprint(b));
  });

  it("differs by rule", () => {
    expect(fingerprint(finding({}))).not.toBe(fingerprint(finding({ ruleId: "role-img-alt" })));
  });
});

describe("groupFindings", () => {
  it("groups the real category-page findings by root cause", () => {
    const issues = groupFindings(category);
    expect(issues.map((i) => [i.ruleId, i.occurrences.length])).toEqual([
      ["button-name", 2],
      ["target-size", 4],
      ["link-name", 1],
    ]);
  });

  it("makes one issue of the same footer link on five pages", () => {
    const footer = category.find((f) => f.ruleId === "link-name") as Finding;
    const pages = ["/", "/category.html", "/product.html", "/cart.html", "/contact.html"];
    const issues = groupFindings(
      pages.map((p) => ({ ...footer, pageUrl: `http://shop.test${p}` })),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.pages).toBe(5);
  });

  it("keeps two different images without alt as two issues", () => {
    const hero = finding({});
    const product = finding({
      pageUrl: "http://shop.test/product.html",
      html: '<img src="boot.svg" class="product-photo">',
    });
    expect(groupFindings([hero, product])).toHaveLength(2);
  });

  it("takes the highest impact of its occurrences and sorts by impact, then size", () => {
    const issues = groupFindings([
      finding({ ruleId: "label", impact: "moderate", html: "<input>" }),
      finding({
        ruleId: "label",
        impact: "critical",
        html: "<input>",
        pageUrl: "http://shop.test/b",
      }),
      finding({ ruleId: "color-contrast", impact: "serious", html: "<p>" }),
    ]);
    expect(issues.map((i) => [i.ruleId, i.impact])).toEqual([
      ["label", "critical"],
      ["color-contrast", "serious"],
    ]);
  });

  it("returns nothing for no findings", () => {
    expect(groupFindings([])).toEqual([]);
  });
});

describe("fingerprint with source locations (phase 3)", () => {
  const at = (line: number, file = "components/Gallery.tsx") => ({ file, line, column: 7 });
  const exact = (line: number) =>
    finding({ source: { confidence: "exact", method: "attribute", host: at(line), owners: [] } });

  it("keeps phase 1's fingerprint as the loose one, and as the fingerprint when unmapped", () => {
    const plain = finding({});
    expect(looseFingerprint(plain)).toBe(fingerprint(plain));
    expect(looseFingerprint(exact(8))).toBe(looseFingerprint(plain));
  });

  it("splits look-alikes on different lines and keeps template copies together", () => {
    expect(fingerprint(exact(8))).not.toBe(fingerprint(exact(9)));
    // Columns are ignored: same line, different column, same issue.
    const moved = finding({
      source: { confidence: "exact", method: "stack", host: { ...at(8), column: 0 }, owners: [] },
    });
    expect(fingerprint(moved)).toBe(fingerprint(exact(8)));
  });

  it("uses the call site for call-site mappings and ignores heuristic guesses", () => {
    const callSite = (line: number) =>
      finding({
        source: {
          confidence: "call-site",
          method: "stack",
          host: null,
          owners: [{ component: "Image", at: at(line, "app/page.tsx") }],
        },
      });
    expect(fingerprint(callSite(3))).not.toBe(fingerprint(callSite(4)));
    expect(fixLocation(callSite(3).source)).toEqual(at(3, "app/page.tsx"));
    const guess = finding({
      source: { confidence: "heuristic", method: "search", host: at(8), owners: [] },
    });
    expect(fingerprint(guess)).toBe(fingerprint(finding({})));
  });
});

describe("grouping with partly mapped occurrences (review p3-s10)", () => {
  const mappedAt = (line: number, page: string) =>
    finding({
      pageUrl: `http://shop.test/${page}`,
      source: {
        confidence: "exact",
        method: "stack",
        host: { file: "components/Card.tsx", line, column: 7 },
        owners: [],
      },
    });

  it("keeps an occurrence whose map failed in the issue of the one known line", () => {
    const issues = groupFindings([mappedAt(9, "a"), finding({ pageUrl: "http://shop.test/b" })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.pages).toBe(2);
    expect(issues[0]?.fingerprint).toBe(fingerprint(mappedAt(9, "a")));
  });

  it("splits by line when there are several, leaving the unknown one apart", () => {
    const issues = groupFindings([
      mappedAt(9, "a"),
      mappedAt(20, "a"),
      finding({ pageUrl: "http://shop.test/b" }),
    ]);
    expect(issues).toHaveLength(3);
  });
});
