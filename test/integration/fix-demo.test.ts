/**
 * Phase 4 acceptance on the Kestrel demo: every mechanical issue gets a verified fix or an honest
 * rejection, words are left for phase 5, the project is unchanged after a dry run, and --apply on
 * a copy really removes the fixed issues.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { crawl } from "../../src/crawl/crawler.ts";
import { readBundles } from "../../src/fix/bundle.ts";
import { Workspace } from "../../src/fix/edits.ts";
import type { FixOutcome } from "../../src/fix/model.ts";
import { captureState } from "../../src/fix/replay.ts";
import { type FixRun, runFix } from "../../src/fix/runner.ts";
import { compareStates, fixedIn } from "../../src/fix/verify.ts";
import { looseFingerprint } from "../../src/group.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser.close());

/** A throwaway copy of the demo shop, served. */
async function demoCopy(): Promise<{ dir: string; server: StaticServer }> {
  const dir = mkdtempSync(join(tmpdir(), "r11y-kestrel-"));
  cpSync("demo/kestrel-shop", dir, { recursive: true });
  return { dir, server: await serveStatic(dir) };
}

const files = (dir: string) =>
  Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(join(dir, f), "utf8")]));

const summary = (outcomes: FixOutcome[]) => {
  const out: Record<string, string[]> = {};
  for (const o of outcomes) out[o.kind] = [...(out[o.kind] ?? []), o.issue.ruleId];
  for (const list of Object.values(out)) list.sort();
  return out;
};

describe("remedia11y fix on the Kestrel demo", () => {
  let run: FixRun;
  let dir: string;
  let server: StaticServer;
  let before: Record<string, string>;
  beforeAll(async () => {
    ({ dir, server } = await demoCopy());
    before = files(dir);
    const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
    run = await runFix(config, {
      apply: false,
      stateDir: join(dir, "..", `${dir.split("/").pop()}-state`),
      browser,
    });
  }, 600_000);
  afterAll(() => server.close());

  it("verifies the mechanical fixes, rejects the button that looks different, leaves words alone", () => {
    expect(summary(run.outcomes)).toEqual({
      verified: [
        "color-contrast",
        "color-contrast",
        "html-has-lang",
        "r11y-focus-visible",
        "r11y-reflow",
      ],
      rejected: ["r11y-keyboard"],
      "needs-text": expect.any(Array),
      "needs-person": [
        "r11y-focus-not-obscured",
        "r11y-no-keyboard-trap",
        "target-size",
        "target-size",
      ],
    });
    expect(summary(run.outcomes)["needs-text"]).toHaveLength(17);
    const button = run.outcomes.find((o) => o.kind === "rejected");
    expect(button?.kind === "rejected" && button.reasons[0]).toMatch(/pixels changed outside/);
  });

  it("leaves every file exactly as it was, and writes the verified fixes as patches", () => {
    expect(files(dir)).toEqual(before);
    expect(run.patchDir).not.toBeNull();
    const all = readFileSync(join(run.patchDir as string, "all.patch"), "utf8");
    expect(all).toContain("+.promo { color: #767676; font-size: 16px; }");
    expect(all).toContain("+.buy:focus:not(:focus-visible) { outline: none; }");
    expect(all).toContain('+<html lang="en">');
  });

  it("writes an evidence bundle per verified fix: patch, meta, before/after pictures", () => {
    const bundles = readBundles(run.patchDir as string);
    expect(bundles.map((b) => b.name)).toEqual([
      "01-color-contrast",
      "02-color-contrast",
      "03-html-has-lang",
      "04-r11y-focus-visible",
      "05-r11y-reflow",
    ]);
    const contrast = bundles[0] as (typeof bundles)[number];
    expect(contrast.meta.wcag).toEqual(["1.4.3"]);
    expect(contrast.meta.checked).toBeGreaterThan(1);
    expect(contrast.meta.files).toEqual(["style.css"]);
    expect(contrast.patch).toContain("--- a/style.css");
    expect(contrast.meta.images).toBe(true);
    const before = PNG.sync.read(contrast.before as Buffer);
    const after = PNG.sync.read(contrast.after as Buffer);
    expect([after.width, after.height]).toEqual([before.width, before.height]);
    expect(before.width).toBeLessThanOrEqual(1200);
    expect(Buffer.compare(before.data, after.data)).not.toBe(0);
    // A lang attribute changes nothing on screen: no pictures.
    const lang = bundles.find((b) => b.meta.ruleId === "html-has-lang");
    expect(lang?.meta.images).toBe(false);
    expect(lang?.before).toBeNull();
  });
});

describe("remedia11y fix --apply on a copy", () => {
  it("writes the verified fixes, and a new scan no longer finds those issues", async () => {
    const { dir, server } = await demoCopy();
    try {
      const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
      const run = await runFix(config, {
        apply: true,
        stateDir: join(dir, "..", `${dir.split("/").pop()}-state`),
        browser,
      });
      expect(run.applied).toBe(true);
      expect(run.files.sort()).toEqual(["cart.html", "style.css"]);
      const fixed = new Set(
        run.outcomes.filter((o) => o.kind === "verified").map((o) => o.issue.looseFingerprint),
      );
      const rescan = await crawl(config, { browser });
      expect(rescan.findings.filter((f) => fixed.has(looseFingerprint(f)))).toEqual([]);
      // Five occurrences fixed: two contrast texts, the lang, the focus ring, the promo strip.
      expect(rescan.findings.length).toBe(run.scan.findings.length - 5);
    } finally {
      await server.close();
    }
  }, 600_000);
});

describe("the verifier stops a bad fix", () => {
  it("rejects a contrast fix that also makes the text bigger (it pushes the page down)", async () => {
    const { dir, server } = await demoCopy();
    try {
      const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
      const page = `${server.url}index.html`;
      const original = await captureState(browser, config, page, "default", [".promo"]);
      const issue = original.findings.find((f) => f.ruleId === "color-contrast");
      if (issue === undefined) throw new Error("no contrast finding");
      const workspace = new Workspace({ root: dir, stateDir: join(dir, "..", "bad-state") });
      const css = readFileSync(join(dir, "style.css"), "utf8");
      const start = css.indexOf("color: #aaa; font-size: 16px;");
      workspace.edit("style.css", [
        { file: "style.css", start, end: start + 29, text: "color: #767676; font-size: 22px;" },
      ]);
      const after = await captureState(browser, config, page, "default", [".promo"]);
      workspace.restoreAll();
      workspace.close();
      const verdict = compareStates(
        original,
        after,
        { fixed: fixedIn([issue]), ruleId: "color-contrast", text: "" },
        { pixels: "element", tree: "none" },
      );
      expect(verdict.ok).toBe(false);
      expect(verdict.reasons.join(" ")).toMatch(/page changed size|pixels changed outside/);
      writeFileSync(join(dir, "unused.txt"), ""); // the copy is thrown away
    } finally {
      await server.close();
    }
  });
});

describe("review fixes (p4-s10)", () => {
  it("two issues fixed by the same CSS edit: both verified, the edit written once", async () => {
    const { dir, server } = await demoCopy();
    try {
      const index = readFileSync(join(dir, "index.html"), "utf8");
      writeFileSync(
        join(dir, "index.html"),
        index.replace("</main>", '  <span class="promo">Gift wrap on request.</span>\n  </main>'),
      );
      const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
      const run = await runFix(config, {
        apply: false,
        rules: ["color-contrast"],
        stateDir: join(dir, "..", `${dir.split("/").pop()}-state`),
        browser,
      });
      expect(summary(run.outcomes).verified).toHaveLength(3);
      const all = readFileSync(join(run.patchDir as string, "all.patch"), "utf8");
      expect(all.match(/\+\.promo \{ color: #767676;/g)).toHaveLength(1);
    } finally {
      await server.close();
    }
  }, 600_000);

  it("a file with uncommitted changes rejects only the fixes that touch it", async () => {
    const { dir, server } = await demoCopy();
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
          cwd: dir,
          stdio: "ignore",
        });
      git("init", "-q");
      git("add", ".");
      git("commit", "-qm", "demo");
      writeFileSync(
        join(dir, "style.css"),
        `${readFileSync(join(dir, "style.css"), "utf8")}/* wip */\n`,
      );
      const config = loadConfig(join(dir, "remedia11y.config.json"), { url: server.url });
      const run = await runFix(config, {
        apply: false,
        rules: ["color-contrast", "html-has-lang"],
        stateDir: join(dir, "..", `${dir.split("/").pop()}-state`),
        browser,
      });
      const out = summary(run.outcomes);
      expect(out.verified).toEqual(["html-has-lang"]);
      expect(out.rejected).toEqual(["color-contrast", "color-contrast"]);
      const rejected = run.outcomes.find((o) => o.kind === "rejected");
      expect(rejected?.kind === "rejected" && rejected.reasons.join(" ")).toMatch(
        /uncommitted changes/,
      );
    } finally {
      await server.close();
    }
  }, 600_000);
});
