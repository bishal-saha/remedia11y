/** The reference docs must match the code: regenerate with `node tools/gen-docs.ts`. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ScanConfigSchema } from "../../src/config.ts";
import { cliReference } from "../../tools/gen-docs.ts";

/** Every key of the config schema, nested ones as "parent.child". */
function keys(schema: unknown, prefix = ""): string[] {
  const shape = (schema as { shape?: Record<string, unknown> }).shape;
  if (shape === undefined) {
    const def = (schema as { def?: { innerType?: unknown; element?: unknown } }).def;
    // Defaults and optionals wrap the real schema; arrays document their element's keys.
    const inner = def?.innerType ?? def?.element;
    return inner === undefined ? [] : keys(inner, prefix);
  }
  return Object.entries(shape).flatMap(([key, value]) => {
    const name = prefix === "" ? key : `${prefix}.${key}`;
    return [name, ...keys(value, name)];
  });
}

describe("reference docs are in sync with the code", () => {
  it("docs/cli.md is the CLI's own help (run node tools/gen-docs.ts)", () => {
    expect(readFileSync("docs/cli.md", "utf8")).toBe(cliReference());
  });

  it("docs/configuration.md documents every config key", () => {
    const doc = readFileSync("docs/configuration.md", "utf8");
    const all = keys(ScanConfigSchema);
    expect(all).toContain("checks.reflow");
    const missing = all.filter((key) => !doc.includes(`\`${key}\``));
    expect(missing).toEqual([]);
  });
});
