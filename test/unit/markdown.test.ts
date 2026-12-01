import { describe, expect, it } from "vitest";
import { compareBaseline, createBaseline } from "../../src/ci/baseline.ts";
import { clip, code, codeBlock, link, text } from "../../src/ci/markdown.ts";
import { COMMENT_MARKER, renderCiMarkdown, renderCiText } from "../../src/ci/report.ts";
import { groupFindings } from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";

describe("safe Markdown", () => {
  it("code spans cannot be closed from inside", () => {
    expect(code("a`b")).toBe("``a`b``");
    expect(code("``x")).toBe("``` ``x ```");
    expect(code("line\none")).toBe("`line one`");
    expect(code("")).toBe("` `");
  });

  it("code blocks use a longer fence than the content", () => {
    const block = codeBlock("```\nevil\n```", "html");
    expect(block.startsWith("````html\n")).toBe(true);
    expect(block.endsWith("\n````")).toBe(true);
  });

  it("text escapes Markdown and HTML and breaks mentions and list markers", () => {
    const out = text("<img src=x onerror=alert(1)> **bold** [x](http://evil) @org/team #12 & `c`");
    expect(out).not.toMatch(/(^|[^\\])</);
    expect(out).toContain("\\*\\*bold\\*\\*");
    expect(out).toContain("\\[x\\]\\(http://evil\\)");
    expect(out).toContain("@⁠org");
    expect(out).toContain("\\#12");
    expect(out).toContain("&amp;");
    expect(text("1. first")).toBe("1\\. first");
    expect(text("- item")).toBe("\\- item");
  });

  it("drops control and bidi characters, and clips", () => {
    expect(text("a\u0007b‮c")).toBe("abc");
    expect(clip("abcdef", 4)).toBe("abc…");
    expect([...text("é".repeat(400), 10)]).toHaveLength(10);
  });

  it("links only to https", () => {
    expect(link("image-alt", "https://dequeuniversity.com/rules/axe/4.14/image-alt")).toBe(
      "[image-alt](https://dequeuniversity.com/rules/axe/4.14/image-alt)",
    );
    expect(link("x", "javascript:alert(1)")).toBe("x");
    expect(link("x", "not a url")).toBe("x");
  });
});

describe("ci report", () => {
  const f = (overrides: Partial<Finding>): Finding => ({
    ruleId: "image-alt",
    impact: "critical",
    wcag: { criteria: ["1.1.1"], level: "A", version: "2.0", en301549: [], bestPractice: false },
    help: "Images must have alternative text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt",
    pageUrl: "http://localhost/",
    state: "default",
    target: [".hero"],
    ancestry: ["html > body > img"],
    html: "<img>",
    summary: "",
    ...overrides,
  });
  const pages = [
    {
      url: "http://localhost/",
      depth: 0,
      status: "scanned" as const,
      states: ["default"],
      stateErrors: [],
    },
  ];
  const base = createBaseline(groupFindings([f({})]), "http://localhost/", "t");

  it("says what failed and how to fix a stale entry", () => {
    const now = groupFindings([
      f({ target: ["img.`@everyone`"], ancestry: ["html > body > p > img"] }),
    ]);
    const report = {
      comparison: compareBaseline(base, now, { pages }),
      pages,
      complete: true,
      baselineFile: "remedia11y.baseline.json",
      updated: false,
    };
    const md = renderCiMarkdown(report);
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md).toContain("### ❌ remedia11y: Failed: 1 new issue and 1 stale baseline entry.");
    expect(md).toContain("[image-alt](https://dequeuniversity.com/rules/axe/4.14/image-alt)");
    expect(md).toContain("`` img.`@everyone` ``");
    expect(md).toContain("| 1.1.1 |");
    expect(md).toContain("--update-baseline");
    const out = renderCiText(report);
    expect(out).toContain("Failed: 1 new issue and 1 stale baseline entry.");
    expect(out).toContain("Stale baseline entries");
  });

  it("passes quietly when nothing changed, and mentions an incomplete scan", () => {
    const report = {
      comparison: compareBaseline(base, groupFindings([f({})]), { pages }),
      pages,
      complete: false,
      baselineFile: "b.json",
      updated: false,
    };
    expect(renderCiMarkdown(report)).toContain("### ✅ remedia11y: No new accessibility issues");
    expect(renderCiText(report)).toContain("INCOMPLETE");
  });
});
