/**
 * The GitHub Action and the example workflows: their YAML is checked for the usual supply-chain
 * and injection mistakes, and the Action's check step is rehearsed here with the environment
 * GitHub would give it (outputs file, job summary, event, API), against the Kestrel demo and the
 * fake GitHub. The Action itself is not run on GitHub in this phase.
 */
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { COMMENT_MARKER } from "../../src/ci/report.ts";
import { fakeGitHub, TOKEN } from "../helpers/fake-github.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

const read = (file: string) => parse(readFileSync(file, "utf8"));
const action = read("action.yml") as {
  inputs: Record<string, { default?: string }>;
  outputs: Record<string, { value: string }>;
  runs: { using: string; steps: Step[] };
};
const workflows = [
  "examples/workflows/accessibility.yml",
  "examples/workflows/accessibility-fix.yml",
];

function allSteps(): Step[] {
  const steps = [...action.runs.steps];
  for (const file of workflows) {
    const wf = read(file) as { jobs: Record<string, { steps: Step[] }> };
    for (const job of Object.values(wf.jobs)) steps.push(...job.steps);
  }
  return steps;
}

describe("action.yml and the example workflows", () => {
  it("is a composite action with the documented inputs and a result output", () => {
    expect(action.runs.using).toBe("composite");
    expect(Object.keys(action.inputs).sort()).toEqual(
      ["baseline", "comment", "config", "node-version", "start", "url", "working-directory"].sort(),
    );
    expect(action.inputs.baseline?.default).toBe("remedia11y.baseline.json");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression, not a template
    expect(action.outputs.result?.value).toBe("${{ steps.ci.outputs.result }}");
  });

  it("pins every third-party action to a full commit SHA", () => {
    for (const step of allSteps()) {
      if (step.uses === undefined || step.uses.startsWith("bishal-saha/remedia11y@")) continue;
      expect(step.uses, step.uses).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    }
  });

  it("never puts an expression straight into a shell script", () => {
    for (const step of allSteps()) {
      if (step.run === undefined) continue;
      // github.token and inputs reach scripts through env only.
      expect(step.run, step.name).not.toMatch(/\$\{\{/);
    }
  });

  it("asks for the least permissions, and the check workflow does not keep git credentials", () => {
    const check = read(workflows[0] as string) as {
      permissions: Record<string, string>;
      jobs: Record<string, { steps: Step[] }>;
    };
    expect(check.permissions).toEqual({ contents: "read", "pull-requests": "write" });
    const checkout = check.jobs.remedia11y?.steps.find((s) =>
      s.uses?.startsWith("actions/checkout"),
    );
    expect(checkout?.with?.["persist-credentials"]).toBe(false);
    const fix = read(workflows[1] as string) as {
      permissions: Record<string, string>;
      on: unknown;
    };
    expect(fix.permissions).toEqual({ contents: "write", "pull-requests": "write" });
    expect(fix.on).toEqual({ workflow_dispatch: null });
  });
});

describe("the Action's check step, rehearsed locally", () => {
  let dir: string;
  let server: StaticServer;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "r11y-action-"));
    cpSync("demo/kestrel-shop", dir, { recursive: true });
    server = await serveStatic(dir);
    writeFileSync(
      join(dir, "remedia11y.config.json"),
      JSON.stringify({ url: server.url, maxDepth: 0, autoStates: false }),
    );
  });
  afterAll(() => server.close());

  function step(env: Record<string, string>) {
    return new Promise<{ code: number | null; out: string; err: string }>((done) => {
      const child = spawn("bash", [resolve("action/run.sh")], {
        cwd: dir,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          GITHUB_ACTION_PATH: resolve("."),
          R11Y_BASELINE: "remedia11y.baseline.json",
          R11Y_COMMENT: "false",
          ...env,
        },
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (c) => {
        out += c;
      });
      child.stderr.on("data", (c) => {
        err += c;
      });
      child.on("close", (code) => done({ code, out, err }));
    });
  }

  it("passes against a fresh baseline, fails on a new issue, and comments on the PR", async () => {
    const made = spawn(process.execPath, [resolve("src/cli.ts"), "baseline", "-q"], { cwd: dir });
    await new Promise((done) => made.on("close", done));

    const output = join(dir, "github-output");
    const summary = join(dir, "summary.md");
    writeFileSync(output, "");
    const pass = await step({ GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary });
    expect(pass.code, pass.err).toBe(0);
    expect(readFileSync(output, "utf8")).toBe("result=pass\n");
    expect(readFileSync(summary, "utf8")).toContain("### ✅ remedia11y");

    const index = join(dir, "index.html");
    const original = readFileSync(index, "utf8");
    writeFileSync(
      index,
      original.replace("</main>", '<img src="boot.svg" class="new-boot"></main>'),
    );
    const gh = await fakeGitHub("acme", "shop");
    try {
      const event = join(dir, "event.json");
      writeFileSync(event, JSON.stringify({ pull_request: { number: 9 } }));
      writeFileSync(output, "");
      const fail = await step({
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        R11Y_COMMENT: "true",
        GITHUB_TOKEN: TOKEN,
        GITHUB_API_URL: gh.url,
        GITHUB_REPOSITORY: "acme/shop",
        GITHUB_EVENT_PATH: event,
      });
      expect(fail.code).toBe(1);
      expect(readFileSync(output, "utf8")).toBe("result=fail\n");
      expect(fail.out).toContain(".new-boot");
      expect(gh.comments.map((c) => c.issue)).toEqual([9]);
      expect(gh.comments[0]?.body.startsWith(COMMENT_MARKER)).toBe(true);
    } finally {
      writeFileSync(index, original);
      await gh.close();
    }
  });

  it("a URL input cannot smuggle in an option, and errors are reported as such", async () => {
    const output = join(dir, "github-output");
    writeFileSync(output, "");
    const odd = await step({ GITHUB_OUTPUT: output, R11Y_URL: "--update-baseline" });
    expect(odd.code).toBe(3);
    expect(readFileSync(output, "utf8")).toBe("result=error\n");
    // The baseline was not rewritten by the smuggled option.
    expect(readFileSync(join(dir, "remedia11y.baseline.json"), "utf8")).toContain('"entries"');
    expect(odd.err).not.toContain("Baseline updated");
  });
});
