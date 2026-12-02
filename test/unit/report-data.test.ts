import { describe, expect, it } from "vitest";
import { chooseSite, ReportError, reportData } from "../../src/compliance/data.ts";
import type { ScanResult } from "../../src/crawl/crawler.ts";
import { groupFindings } from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";
import { Register } from "../../src/register.ts";

function finding(site: string, page: string, extra: Partial<Finding> = {}): Finding {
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
    ancestry: ["html > body > img"],
    html: "<img>",
    summary: "",
    ...extra,
  };
}

function record(
  register: Register,
  site: string,
  pages: string[],
  findings: Finding[],
  complete = true,
) {
  const result: ScanResult = {
    startUrl: site,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    pages: pages.map((p) => ({
      url: site + p,
      depth: 0,
      status: "scanned" as const,
      states: ["default", ...(p === "" ? ["toggle: Menu"] : [])],
      stateErrors: [],
    })),
    findings,
    limitHit: false,
    complete,
  };
  return register.recordScan(result, groupFindings(findings));
}

const A = "http://a.test/";
const B = "http://b.test/";

describe("report data from the register", () => {
  it("uses the latest scan of the only site, with its pages and states", () => {
    const register = new Register(":memory:");
    record(register, A, ["", "about"], [finding(A, "")]);
    record(
      register,
      A,
      ["", "about"],
      [
        finding(A, ""),
        finding(A, "about", { ruleId: "link-name", target: [".x"], ancestry: ["html > body > a"] }),
      ],
      false,
    );
    const data = reportData(register);
    expect(data.scope.site).toBe("http://a.test");
    expect(data.scope.complete).toBe(false);
    expect(data.scope.pages).toEqual([
      { url: A, states: ["default", "toggle: Menu"] },
      { url: `${A}about`, states: ["default"] },
    ]);
    expect(data.issues.map((i) => i.ruleId).sort()).toEqual(["image-alt", "link-name"]);
    expect(data.issues[0]?.firstSeen).not.toBe("");
    expect(data.notRechecked).toBe(0);
  });

  it("leaves gone issues out and counts open ones the last scan did not see again", () => {
    const register = new Register(":memory:");
    record(
      register,
      A,
      ["", "about"],
      [
        finding(A, ""),
        finding(A, "about", { target: [".y"], ancestry: ["html > body > p > img"] }),
      ],
    );
    // Second scan reached only the home page: the /about issue stays open, not re-checked.
    record(register, A, [""], []);
    const data = reportData(register);
    expect(data.issues).toHaveLength(1);
    expect(data.notRechecked).toBe(1);
  });

  it("asks which site when there are several, and refuses unknown ones", () => {
    const register = new Register(":memory:");
    expect(() => chooseSite(register)).toThrow(/register is empty/);
    record(register, A, [""], [finding(A, "")]);
    record(register, B, [""], []);
    expect(() => chooseSite(register)).toThrow(ReportError);
    expect(() => chooseSite(register)).toThrow(/choose one with --site/);
    expect(chooseSite(register, "http://b.test/some/page").site).toBe("http://b.test");
    expect(reportData(register, B).issues).toEqual([]);
    expect(reportData(register, A).issues).toHaveLength(1);
    expect(() => chooseSite(register, "http://c.test")).toThrow(/no scans of/);
  });
});
