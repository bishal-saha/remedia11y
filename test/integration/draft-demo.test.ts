/**
 * Phase 5 acceptance on the Kestrel demo with a fake drafter (no network, no key): every issue that
 * needs words gets a drafted, verified fix marked for review; bad drafts are refused; the budget
 * stops drafting; the files are unchanged after a dry run.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { crawl } from "../../src/crawl/crawler.ts";
import type { FixOutcome } from "../../src/fix/model.ts";
import { type FixRun, runFix } from "../../src/fix/runner.ts";
import type { DraftRequest } from "../../src/llm/drafter.ts";
import { FakeDrafter } from "../../src/llm/fake.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

const TEXT_RULES = ["image-alt", "label", "button-name", "link-name"];

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser.close());

async function demoCopy() {
  const dir = mkdtempSync(join(tmpdir(), "r11y-draft-"));
  cpSync("demo/kestrel-shop", dir, { recursive: true });
  return { dir, server: await serveStatic(dir) };
}

/** What a careful writer would say, from the context the drafter is given. */
function words(r: DraftRequest): string {
  if (r.kind === "alt") {
    if (r.html.includes("hero")) return "Hikers on a ridge at sunrise";
    if (r.html.includes("size-chart")) return "Boot size chart, EU 38 to 47";
    return "Ridge Trail Boot in brown leather";
  }
  if (r.kind === "label") return r.html.includes("email") ? "Email address" : "Quantity";
  if (r.html.includes("social")) return "Kestrel on social media";
  if (r.html.includes("sale")) return "Sale";
  return "Quick view";
}

const files = (dir: string) =>
  Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(join(dir, f), "utf8")]));
const kinds = (outcomes: FixOutcome[]) => outcomes.map((o) => o.kind);

describe("fix --llm on the Kestrel demo (fake drafter)", () => {
  let run: FixRun;
  let fake: FakeDrafter;
  let dir: string;
  let server: StaticServer;
  let before: Record<string, string>;
  beforeAll(async () => {
    ({ dir, server } = await demoCopy());
    before = files(dir);
    fake = new FakeDrafter(words);
    const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
    run = await runFix(config, {
      apply: false,
      rules: TEXT_RULES,
      drafter: fake,
      stateDir: `${dir}-state`,
      browser,
    });
  }, 900_000);
  afterAll(() => server.close());

  it("drafts and verifies every text issue, each marked as a draft to review", () => {
    expect(kinds(run.outcomes).every((k) => k === "verified")).toBe(true);
    expect(run.outcomes).toHaveLength(17);
    for (const o of run.outcomes) {
      expect(o.kind === "verified" && o.draft?.model).toBe("fake");
    }
    expect(run.llm).toEqual({ model: "fake", calls: 17, costUsd: 0 });
  });

  it("sends the drafter a crop for images, and the source lines around the element", () => {
    const photo = fake.requests.find((r) => r.html.includes("product-photo"));
    expect(photo?.image).toBeDefined();
    expect(photo?.source?.text).toContain('class="product-photo"');
    expect(photo?.pageTitle).toBe("Ridge Trail Boot · Kestrel Outfitters");
  });

  it("changes no file in a dry run, and the patch carries the drafted words", () => {
    expect(files(dir)).toEqual(before);
    const all = readFileSync(join(run.patchDir as string, "all.patch"), "utf8");
    expect(all).toContain('<img alt="Ridge Trail Boot in brown leather" src="boot.svg"');
    expect(all).toContain('aria-label="Quantity"');
  });
});

describe("guards and budget", () => {
  it("refuses generic drafts, and stops at the budget", async () => {
    const { dir, server } = await demoCopy();
    try {
      const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
      const generic = await runFix(config, {
        apply: false,
        rules: ["image-alt"],
        drafter: new FakeDrafter(() => "Image"),
        stateDir: `${dir}-a`,
        browser,
      });
      expect(kinds(generic.outcomes)).toEqual(["needs-text", "needs-text", "needs-text"]);
      expect(generic.outcomes[0]?.kind === "needs-text" && generic.outcomes[0].reason).toMatch(
        /names the kind of element/,
      );

      const pricey = await runFix(config, {
        apply: false,
        rules: ["image-alt"],
        drafter: new FakeDrafter(words, 0.6),
        maxCostUsd: 1,
        stateDir: `${dir}-b`,
        browser,
      });
      // US$0.60 per call, US$1 budget: two calls, then the budget is used up.
      expect(pricey.llm?.calls).toBe(2);
      const last = pricey.outcomes.at(-1);
      expect(last?.kind === "needs-text" && last.reason).toMatch(/budget .* is used up/);
    } finally {
      await server.close();
    }
  }, 900_000);
});

describe("fix --llm --apply (review p5-s08)", () => {
  it("applies the verified drafts, and a new scan no longer finds those images", async () => {
    const { dir, server } = await demoCopy();
    try {
      const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
      const run = await runFix(config, {
        apply: true,
        rules: ["image-alt"],
        drafter: new FakeDrafter(words),
        stateDir: `${dir}-apply`,
        browser,
      });
      expect(run.applied).toBe(true);
      expect(readFileSync(join(dir, "product.html"), "utf8")).toContain(
        '<img alt="Ridge Trail Boot in brown leather" src="boot.svg"',
      );
      const rescan = await crawl(config, { browser });
      expect(rescan.findings.filter((f) => f.ruleId === "image-alt")).toEqual([]);
    } finally {
      await server.close();
    }
  }, 900_000);
});
