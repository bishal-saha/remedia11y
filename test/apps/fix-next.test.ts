/**
 * remedia11y fix on a real Next 16 dev server: the JSX codemod is applied to the component file,
 * Turbopack rebuilds, the verifier checks the page, and the file is put back byte for byte.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.ts";
import { type FixRun, runFix } from "../../src/fix/runner.ts";
import { type DevServer, startDevServer } from "../helpers/dev-server.ts";
import { FIXTURES } from "../helpers/fixtures.ts";

const f = FIXTURES["next-shop"];
const file = join(f.dir, "components/Wishlist.tsx");
let server: DevServer;
let original: Buffer;
let run: FixRun;

beforeAll(async () => {
  original = readFileSync(file);
  server = await startDevServer(f.dir, f.command, f.port);
  const config = parseConfig({ url: server.url, maxPages: 1, source: { root: f.dir } });
  run = await runFix(config, {
    apply: false,
    rules: ["r11y-keyboard"],
    stateDir: join(f.dir, ".remedia11y-test"),
  });
}, 600_000);
afterAll(() => server?.stop());

describe("remedia11y fix on Next 16", () => {
  it("finds a verified fix for the clickable div in Wishlist.tsx", () => {
    const outcome = run.outcomes[0];
    expect(run.outcomes).toHaveLength(1);
    expect(outcome?.kind).toBe("verified");
    if (outcome?.kind !== "verified") return;
    expect(outcome.proposal.edits.every((e) => e.file === "components/Wishlist.tsx")).toBe(true);
    mkdirSync("test-results", { recursive: true });
    writeFileSync(
      "test-results/fix-next.patch",
      `# ${outcome.proposal.codemod}: ${outcome.proposal.description}\n${outcome.notes.join("\n")}\n${outcome.patch}`,
    );
  });

  it("puts the component file back exactly", () => {
    expect(readFileSync(file).equals(original)).toBe(true);
  });
});
