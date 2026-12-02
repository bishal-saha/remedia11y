import { describe, expect, it } from "vitest";
import { conformance, type ReportIssue, type Scope } from "../../src/compliance/conformance.ts";
import { axeRules, customRules } from "../../src/compliance/coverage.ts";
import {
  a,
  conformanceHtml,
  esc,
  indexHtml,
  registerHtml,
} from "../../src/compliance/render-html.ts";

const scope: Scope = {
  site: "http://shop.test",
  scanId: 1,
  startedAt: "2026-12-02T10:00:00Z",
  finishedAt: "2026-12-02T10:01:00Z",
  complete: true,
  pages: [{ url: "http://shop.test/", states: ["default"] }],
  tool: "remedia11y 0.1.0",
  coverage: {
    axe: "4.14.1",
    ran: [...axeRules(), ...customRules()].map((r) => r.id),
    applicable: [...axeRules(), ...customRules()].map((r) => r.id),
    needsReview: {},
  },
  notRechecked: 0,
};
const evil: ReportIssue = {
  fingerprint: "fp",
  ruleId: "image-alt",
  help: "<script>alert(1)</script>",
  helpUrl: "javascript:alert(1)",
  impact: "critical",
  status: "open",
  criteria: ["1.1.1"],
  bestPractice: false,
  pages: 1,
  occurrences: 1,
  examplePage: 'http://shop.test/"><img src=x onerror=alert(1)>',
  exampleTarget: "img[alt='x']</code><b>",
  source: "app/page.tsx:3",
  firstSeen: "2026-12-01T00:00:00Z",
  prUrl: "https://github.com/acme/shop/pull/4",
};

describe("HTML reports", () => {
  it("escapes everything and links only http(s)", () => {
    expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    expect(a("x", "javascript:alert(1)")).toBe("x");
    expect(a("PR", "https://github.com/a/b/pull/1")).toBe(
      '<a href="https://github.com/a/b/pull/1">PR</a>',
    );
    const html =
      registerHtml({ scope, issues: [evil], notRechecked: 0 }) +
      conformanceHtml(conformance("wcag22", [evil], scope));
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('<a href="https://github.com/acme/shop/pull/4">Pull request</a>');
  });

  it("has the structure assistive technology needs", () => {
    const html = conformanceHtml(conformance("en301549-v4", [evil], scope));
    expect(html).toMatch(/^<!doctype html>\n<html lang="en">/);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<a class="skip" href="#main">');
    expect(html).toContain('<main id="main">');
    expect(html).toContain("<caption>55 criteria of EN 301 549 V4.1.1, clause 9 (web)</caption>");
    expect(html).toContain('<th scope="col">Clause</th>');
    expect(html).toContain('<th scope="row">1.1.1 Non-text Content</th>');
    expect(html).toContain(
      'role="region" aria-label="EN 301 549 V4.1.1 criteria, scrollable" tabindex="0"',
    );
    expect(html).toContain('<span class="status fails">Fails (automated)</span>');
    expect(html).toContain("1 criterion with failures found");
    expect(html).not.toMatch(
      /<script|https?:\/\/(?!shop\.test|github\.com|dequeuniversity)[^"\s<]+\.(css|js)/,
    );
  });

  it("an index page lists the documents", () => {
    const html = indexHtml(scope, [{ file: "conformance-wcag22.html", title: "WCAG 2.2" }]);
    expect(html).toContain('<a href="conformance-wcag22.html">WCAG 2.2</a>');
  });
});
