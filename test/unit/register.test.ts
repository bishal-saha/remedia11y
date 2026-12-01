import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PageRecord, ScanResult } from "../../src/crawl/crawler.ts";
import { groupFindings } from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";
import { csvCell, Register } from "../../src/register.ts";

const SITE = "http://shop.test/";

function finding(page: string, overrides: Partial<Finding> = {}): Finding {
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
    pageUrl: SITE + page,
    state: "default",
    target: [".hero"],
    ancestry: ["html > body > main > img"],
    html: '<img src="hero.svg" class="hero">',
    summary: "Element does not have an alt attribute",
    ...overrides,
  };
}

const CONTRAST = {
  ruleId: "color-contrast",
  impact: "serious",
  html: '<p class="promo">',
} as const;

/** A scan of the given pages (all scanned in "default" + extra states) with these findings. */
function scan(pages: string[], findings: Finding[], extra: Partial<PageRecord> = {}): ScanResult {
  return {
    startUrl: SITE,
    startedAt: "2026-12-01T10:00:00.000Z",
    finishedAt: "2026-12-01T10:01:00.000Z",
    pages: pages.map((p) => ({
      url: SITE + p,
      depth: 0,
      status: "scanned",
      states: ["default"],
      stateErrors: [],
      ...extra,
    })),
    findings,
    limitHit: false,
    complete: true,
  };
}

function record(register: Register, result: ScanResult) {
  return register.recordScan(result, groupFindings(result.findings));
}

const statuses = (register: Register) =>
  Object.fromEntries(register.listIssues().map((i) => [i.ruleId, i.status]));

describe("Register lifecycle", () => {
  it("records new issues as open", () => {
    const register = new Register(":memory:");
    const summary = record(
      register,
      scan(["", "a"], [finding(""), finding("a"), finding("", CONTRAST)]),
    );
    expect(summary).toEqual({ scanId: 1, newIssues: 2, reopened: 0, stillOpen: 0, gone: 0 });
    const [first] = register.listIssues();
    expect(first).toMatchObject({ ruleId: "image-alt", status: "open", occurrences: 2, pages: 2 });
  });

  it("marks an issue gone when its pages were re-scanned and it was not found", () => {
    const register = new Register(":memory:");
    record(register, scan([""], [finding(""), finding("", CONTRAST)]));
    const summary = record(register, scan([""], [finding("")]));
    expect(summary).toMatchObject({ newIssues: 0, stillOpen: 1, gone: 1 });
    expect(statuses(register)).toEqual({ "image-alt": "open", "color-contrast": "gone" });
  });

  it("reopens an issue that comes back, and keeps it reopened while it stays", () => {
    const register = new Register(":memory:");
    record(register, scan([""], [finding("")]));
    record(register, scan([""], []));
    expect(record(register, scan([""], [finding("")]))).toMatchObject({ reopened: 1 });
    expect(statuses(register)).toEqual({ "image-alt": "reopened" });
    expect(record(register, scan([""], [finding("")]))).toMatchObject({ stillOpen: 1 });
    expect(statuses(register)).toEqual({ "image-alt": "reopened" });
  });

  it("never marks an issue gone when its page was not scanned this time", () => {
    const register = new Register(":memory:");
    record(register, scan(["", "a"], [finding("a")]));
    // Smaller crawl: page "a" was not visited, so we cannot know whether the image was fixed.
    expect(record(register, scan([""], []))).toMatchObject({ gone: 0 });
    expect(statuses(register)).toEqual({ "image-alt": "open" });
  });

  it("never marks an issue gone when its page failed to load", () => {
    const register = new Register(":memory:");
    record(register, scan(["a"], [finding("a")]));
    const failed = scan(["a"], [], { status: "error", error: "HTTP 500", states: [] });
    expect(record(register, failed)).toMatchObject({ gone: 0 });
  });

  it("never marks a state-only issue gone when that state was not opened", () => {
    const register = new Register(":memory:");
    const menu = finding("", {
      ruleId: "link-name",
      state: "toggle: Menu",
      html: '<a class="sale">',
    });
    record(register, scan([""], [menu], { states: ["default", "toggle: Menu"] }));
    expect(record(register, scan([""], []))).toMatchObject({ gone: 0 });
    expect(record(register, scan([""], [], { states: ["default", "toggle: Menu"] }))).toMatchObject(
      {
        gone: 1,
      },
    );
  });

  it("remembers locations across partial scans before saying an issue has gone", () => {
    const register = new Register(":memory:");
    record(register, scan(["a", "b"], [finding("a"), finding("b")]));
    // Partial scan: only "a" visited, still broken there.
    record(register, scan(["a"], [finding("a")]));
    // Partial scan: only "a" visited, fixed there. "b" has not been checked since scan 1.
    expect(record(register, scan(["a"], []))).toMatchObject({ gone: 0 });
    expect(statuses(register)).toEqual({ "image-alt": "open" });
    // A scan that re-checks both places finds it fixed everywhere.
    expect(record(register, scan(["a", "b"], []))).toMatchObject({ gone: 1 });
  });

  it("counts locations afresh after an issue is reopened", () => {
    const register = new Register(":memory:");
    record(register, scan(["a", "b"], [finding("a"), finding("b")]));
    record(register, scan(["a", "b"], []));
    record(register, scan(["a"], [finding("a")]));
    // Reopened on "a" only; "b" was checked clean when it went away, so it no longer counts.
    expect(record(register, scan(["a"], []))).toMatchObject({ gone: 1 });
  });

  it("takes the example page and target from one real occurrence", () => {
    const register = new Register(":memory:");
    const b = finding("b", { target: [".b-only"] });
    record(register, scan(["a", "b"], [finding("a", { target: [".z-target"] }), b]));
    const [issue] = register.listIssues();
    expect([issue?.examplePage, issue?.exampleTarget]).toEqual([`${SITE}a`, ".z-target"]);
  });

  it("keeps sites apart in one register file", () => {
    const register = new Register(":memory:");
    record(register, scan([""], [finding("")]));
    const other: ScanResult = { ...scan([""], []), startUrl: "http://other.test/" };
    other.pages = [{ ...(other.pages[0] as PageRecord), url: "http://other.test/" }];
    expect(record(register, other)).toMatchObject({ gone: 0 });
    expect(register.listIssues({ site: "http://shop.test" })).toHaveLength(1);
    expect(register.listIssues({ site: "http://other.test" })).toHaveLength(0);
  });

  it("filters by status", () => {
    const register = new Register(":memory:");
    record(register, scan([""], [finding(""), finding("", CONTRAST)]));
    record(register, scan([""], [finding("")]));
    expect(register.listIssues({ status: "gone" }).map((i) => i.ruleId)).toEqual([
      "color-contrast",
    ]);
  });

  it("survives being closed and reopened from a file", () => {
    const path = join(mkdtempSync(join(tmpdir(), "r11y-")), "register.db");
    const first = new Register(path);
    record(first, scan([""], [finding("")]));
    first.close();
    const again = new Register(path);
    expect(record(again, scan([""], [finding("")]))).toMatchObject({ scanId: 2, stillOpen: 1 });
    again.close();
  });
});

describe("CSV export", () => {
  it("writes one row per issue with WCAG and EN 301 549 columns", () => {
    const register = new Register(":memory:");
    record(register, scan([""], [finding("")]));
    const [header, row, end] = register.exportCsv().split("\n");
    expect(header).toBe(
      "fingerprint,status,rule,impact,wcag_criteria,wcag_level,en_301_549,pages,occurrences," +
        "example_page,example_target,first_seen_scan,last_seen_scan,help_url",
    );
    expect(row).toMatch(
      /^[0-9a-f]{16},open,image-alt,critical,1\.1\.1,A,9\.1\.1\.1,1,1,http:\/\/shop\.test\/,\.hero,1,1,https:/,
    );
    expect(end).toBe("");
  });

  it("quotes cells that need it and defuses spreadsheet formulas", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(3)).toBe("3");
  });
});
