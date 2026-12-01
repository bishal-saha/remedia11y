/**
 * fix --llm on Next 16 (fake drafter): names forwarded through props are written where the
 * component is used, verified through hot reload, and every file is put back.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.ts";
import { type FixRun, runFix } from "../../src/fix/runner.ts";
import { FakeDrafter } from "../../src/llm/fake.ts";
import { type DevServer, startDevServer } from "../helpers/dev-server.ts";
import { FIXTURES } from "../helpers/fixtures.ts";

const f = FIXTURES["next-shop"];
const watched = ["app/page.tsx", "components/ProductCard.tsx", "app/cart/page.tsx"];
let server: DevServer;
let originals: Buffer[];
let run: FixRun;

beforeAll(async () => {
  originals = watched.map((file) => readFileSync(join(f.dir, file)));
  server = await startDevServer(f.dir, f.command, f.port);
  const config = parseConfig({
    url: server.url,
    maxPages: 2,
    autoStates: false,
    source: { root: f.dir },
  });
  run = await runFix(config, {
    apply: false,
    rules: ["image-alt", "button-name", "label"],
    drafter: new FakeDrafter((r) =>
      r.kind === "alt"
        ? "Ridge Trail Boot in brown leather"
        : r.kind === "label"
          ? "Quantity"
          : "Add to cart",
    ),
    stateDir: join(f.dir, ".remedia11y-test"),
  });
}, 900_000);
afterAll(() => server?.stop());

const byRule = (rule: string) => run.outcomes.filter((o) => o.issue.ruleId === rule);

describe("fix --llm on Next 16", () => {
  it("writes a forwarded alt where ProductCard is used, and Button's label in ProductCard", () => {
    const patches = run.outcomes.flatMap((o) => (o.kind === "verified" ? [o.patch] : [])).join("");
    expect(patches).toContain(
      '+      <ProductCard alt="Ridge Trail Boot in brown leather" name="Ridge Trail Boot"',
    );
    expect(patches).toContain('+      <Button label="Add to cart">');
    expect(patches).toContain('+      <input aria-label="Quantity" type="number"');
  });

  it("does not draft one text for two images written on one line", () => {
    const badges = byRule("image-alt").find((o) => o.kind === "needs-text");
    expect(badges?.kind === "needs-text" && badges.reason).toMatch(/each needs its own words/);
  });

  it("puts every file back", () => {
    watched.forEach((file, i) => {
      expect(readFileSync(join(f.dir, file)).equals(originals[i] as Buffer)).toBe(true);
    });
  });
});
