import { describe, expect, it } from "vitest";
import {
  BaselineError,
  compareBaseline,
  createBaseline,
  MAX_PLACES,
  parseBaseline,
  pathOf,
  serialiseBaseline,
  updateBaseline,
  wasChecked,
} from "../../src/ci/baseline.ts";
import type { PageRecord } from "../../src/crawl/crawler.ts";
import { groupFindings } from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";

const SITE = "http://localhost:4310/";
const CI = "http://127.0.0.1:9000/";

function finding(page: string, overrides: Partial<Finding> = {}, site = SITE): Finding {
  return {
    ruleId: "image-alt",
    impact: "critical",
    wcag: {
      criteria: ["1.1.1"],
      level: "A",
      version: "2.0",
      en301549: ["9.1.1.1"],
      bestPractice: false,
    },
    help: "Images must have alternative text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt",
    pageUrl: site + page,
    state: "default",
    target: [".hero"],
    ancestry: ["html > body > main > img"],
    html: '<img src="hero.svg" class="hero">',
    summary: "Element does not have an alt attribute",
    ...overrides,
  };
}

const at = (file: string, line: number) => ({
  source: {
    confidence: "exact" as const,
    method: "attribute" as const,
    host: { file, line, column: 3 },
    owners: [],
  },
});

const CONTRAST: Partial<Finding> = {
  ruleId: "color-contrast",
  impact: "serious",
  wcag: {
    criteria: ["1.4.3"],
    level: "AA",
    version: "2.0",
    en301549: [],
    bestPractice: false,
  },
  ancestry: ["html > body > footer > p"],
  target: [".promo"],
  html: '<p class="promo">',
};

function page(url: string, overrides: Partial<PageRecord> = {}): PageRecord {
  return { url, depth: 0, status: "scanned", states: ["default"], stateErrors: [], ...overrides };
}

const pages = (site: string, ...paths: string[]) => paths.map((p) => page(site + p));

describe("pathOf", () => {
  it("keeps path and query, drops host and hash", () => {
    expect(pathOf("http://localhost:3000/shop?page=2#top")).toBe("/shop?page=2");
    expect(pathOf("https://a.test/")).toBe("/");
  });
});

describe("createBaseline / serialise / parse", () => {
  const issues = groupFindings([
    finding("", at("app/page.tsx", 12)),
    finding("about", { target: [".team"], ancestry: ["html > body > section > img"] }),
    finding("", CONTRAST),
  ]);

  it("stores pages as paths, one sorted entry per issue", () => {
    const baseline = createBaseline(issues, SITE, "remedia11y 0.1.0");
    expect(baseline.entries.map((e) => e.ruleId)).toEqual([
      "color-contrast",
      "image-alt",
      "image-alt",
    ]);
    const mapped = baseline.entries.find((e) => e.source !== null);
    expect(mapped?.source).toBe("app/page.tsx:12");
    expect(mapped?.places).toEqual([{ page: "/", state: "default" }]);
    expect(baseline.entries[0]?.wcag).toEqual(["1.4.3"]);
  });

  it("serialises the same baseline to the same text, whatever the order", () => {
    const a = createBaseline(issues, SITE, "t");
    const b = { ...a, entries: [...a.entries].reverse() };
    expect(serialiseBaseline(b)).toBe(serialiseBaseline(a));
    expect(serialiseBaseline(a).endsWith("}\n")).toBe(true);
    expect(parseBaseline(serialiseBaseline(a))).toEqual(a);
  });

  it("caps the places kept per entry", () => {
    const many = groupFindings(Array.from({ length: 40 }, (_, i) => finding(`p${i}`)));
    const [entry] = createBaseline(many, SITE, "t").entries;
    expect(entry?.places).toHaveLength(MAX_PLACES);
  });

  it("refuses files that are not a baseline, saying where", () => {
    expect(() => parseBaseline("{", "b.json")).toThrow(BaselineError);
    expect(() => parseBaseline("{", "b.json")).toThrow(/b\.json is not valid JSON/);
    expect(() => parseBaseline('{"version":1,"tool":"x","url":"u","entries":[{}]}')).toThrow(
      /entries\.0\.fingerprint/,
    );
    expect(() => parseBaseline('{"version":2,"tool":"x","url":"u","entries":[]}')).toThrow(
      /version/,
    );
  });
});

describe("compareBaseline", () => {
  const before = groupFindings([finding("", at("app/page.tsx", 12)), finding("about", CONTRAST)]);
  const baseline = createBaseline(before, SITE, "t");

  it("nothing changed: all known, even on another host", () => {
    const now = groupFindings([
      finding("", at("app/page.tsx", 12), CI),
      finding("about", CONTRAST, CI),
    ]);
    const result = compareBaseline(baseline, now, { pages: pages(CI, "", "about") });
    expect(result.known).toHaveLength(2);
    expect(result.new).toEqual([]);
    expect(result.stale).toEqual([]);
    expect(result.notChecked).toEqual([]);
  });

  it("a new issue is new", () => {
    const now = groupFindings([
      finding("", at("app/page.tsx", 12)),
      finding("about", CONTRAST),
      finding("about", { ...at("app/about/page.tsx", 4), target: [".team"] }),
    ]);
    const result = compareBaseline(baseline, now, { pages: pages(SITE, "", "about") });
    expect(result.new.map((i) => i.occurrences[0]?.target)).toEqual([[".team"]]);
    expect(result.known).toHaveLength(2);
  });

  it("a fixed issue on a scanned page is stale", () => {
    const now = groupFindings([finding("", at("app/page.tsx", 12))]);
    const result = compareBaseline(baseline, now, { pages: pages(SITE, "", "about") });
    expect(result.stale.map((e) => e.ruleId)).toEqual(["color-contrast"]);
    expect(result.notChecked).toEqual([]);
  });

  it("an issue whose page was not reached is not checked, not stale", () => {
    const now = groupFindings([finding("", at("app/page.tsx", 12))]);
    const failed = [page(`${SITE}`), page(`${SITE}about`, { status: "error", states: [] })];
    for (const scanned of [pages(SITE, ""), failed]) {
      const result = compareBaseline(baseline, now, { pages: scanned });
      expect(result.stale).toEqual([]);
      expect(result.notChecked.map((e) => e.ruleId)).toEqual(["color-contrast"]);
    }
  });

  it("an issue seen only in a state that did not open this time is not checked", () => {
    const inMenu = createBaseline(
      groupFindings([finding("", { state: "toggle: Menu" })]),
      SITE,
      "t",
    );
    const result = compareBaseline(inMenu, [], { pages: pages(SITE, "") });
    expect(result.notChecked).toHaveLength(1);
    const opened = [page(SITE, { states: ["default", "toggle: Menu"] })];
    expect(compareBaseline(inMenu, [], { pages: opened }).stale).toHaveLength(1);
  });

  it("a state whose checks failed or did not finish is not checked (review #4)", () => {
    const keyboard = createBaseline(
      groupFindings([finding("", { ruleId: "r11y-keyboard", target: [".fake"] })]),
      SITE,
      "t",
    );
    const walkFailed = [
      page(SITE, { stateErrors: ["default: keyboard walk stopped after 200 tab stops"] }),
    ];
    const result = compareBaseline(keyboard, [], { pages: walkFailed });
    expect(result.stale).toEqual([]);
    expect(result.notChecked).toHaveLength(1);
    // An error in another state of the page does not matter for this one.
    const menuFailed = [page(SITE, { stateErrors: ["toggle: Menu: did not open"] })];
    expect(compareBaseline(keyboard, [], { pages: menuFailed }).stale).toHaveLength(1);
  });

  it("an entry whose rule did not run is not checked, not stale (review #4)", () => {
    const old = createBaseline(
      groupFindings([
        finding("", { ruleId: "region", target: ["main"], ancestry: ["html > body > main"] }),
      ]),
      SITE,
      "t",
    );
    const coverage = {
      axe: "4.14.1",
      ran: ["image-alt"],
      applicable: ["image-alt"],
      needsReview: {},
    };
    const result = compareBaseline(old, [], { pages: pages(SITE, ""), coverage });
    expect(result.stale).toEqual([]);
    expect(result.notChecked).toHaveLength(1);
    // Without a coverage record (older results), pages decide as before.
    expect(compareBaseline(old, [], { pages: pages(SITE, "") }).stale).toHaveLength(1);
  });

  it("a line that moved in the same file is still known; another file is new", () => {
    const moved = groupFindings([finding("", at("app/page.tsx", 15)), finding("about", CONTRAST)]);
    const result = compareBaseline(baseline, moved, { pages: pages(SITE, "", "about") });
    expect(result.new).toEqual([]);
    expect(result.known).toHaveLength(2);

    const elsewhere = groupFindings([
      finding("", at("app/other.tsx", 12)),
      finding("about", CONTRAST),
    ]);
    const second = compareBaseline(baseline, elsewhere, { pages: pages(SITE, "", "about") });
    expect(second.new).toHaveLength(1);
    expect(second.stale.map((e) => e.source)).toEqual(["app/page.tsx:12"]);
  });

  it("two copies of the same markup each need their own entry", () => {
    const one = createBaseline(groupFindings([finding("", at("a.tsx", 3))]), SITE, "t");
    const two = groupFindings([finding("", at("a.tsx", 3)), finding("", at("a.tsx", 30))]);
    const result = compareBaseline(one, two, { pages: pages(SITE, "") });
    expect(result.known).toHaveLength(1);
    expect(result.new).toHaveLength(1);
    expect(result.known[0]?.issue.source?.host?.line).toBe(3);
  });

  it("wasChecked compares paths, not hosts", () => {
    const [entry] = baseline.entries;
    if (entry === undefined) throw new Error("no entry");
    expect(wasChecked(entry, pages("https://ci.example/", "", "about"))).toBe(true);
  });
});

describe("updateBaseline", () => {
  it("drops stale, adds new, keeps not-checked and notes, refreshes moved lines", () => {
    const original = createBaseline(
      groupFindings([
        finding("", at("app/page.tsx", 12)),
        finding("about", CONTRAST),
        finding("contact", { ...CONTRAST, target: [".legal"], ancestry: ["html > body > p"] }),
      ]),
      SITE,
      "old",
    );
    const noted = {
      ...original,
      entries: original.entries.map((e) =>
        e.source === "app/page.tsx:12" ? { ...e, note: "hero rework in Q1" } : e,
      ),
    };
    const now = groupFindings([
      finding("", at("app/page.tsx", 14)),
      finding("", {
        ...at("app/page.tsx", 40),
        target: [".logo"],
        ancestry: ["html > body > a > img"],
      }),
    ]);
    const scan = { pages: pages(SITE, "", "about") }; // /contact not reached
    const comparison = compareBaseline(noted, now, scan);
    const updated = updateBaseline(noted, comparison, SITE, "new");
    expect(updated.tool).toBe("new");
    const sources = updated.entries.map((e) => `${e.ruleId} ${e.source ?? e.places[0]?.page}`);
    expect(sources.sort()).toEqual([
      "color-contrast /contact",
      "image-alt app/page.tsx:14",
      "image-alt app/page.tsx:40",
    ]);
    expect(updated.entries.find((e) => e.source === "app/page.tsx:14")?.note).toBe(
      "hero rework in Q1",
    );
    // Updating again against the same scan changes nothing.
    const again = updateBaseline(updated, compareBaseline(updated, now, scan), SITE, "new");
    expect(serialiseBaseline(again)).toBe(serialiseBaseline(updated));
  });
});
