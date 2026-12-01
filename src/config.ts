/** The scan configuration: a JSON file, overridden by command-line flags, validated by zod. */
import { readFileSync } from "node:fs";
import { z } from "zod";

const selector = z.string().min(1);

/** One action in a scripted journey. Exactly one key per step. */
const Step = z.union([
  z.strictObject({ click: selector }),
  z.strictObject({ fill: z.strictObject({ selector, value: z.string() }) }),
  z.strictObject({ press: z.string().min(1) }),
  z.strictObject({ waitFor: selector }),
]);

const Journey = z.strictObject({
  name: z.string().min(1),
  /** Path on the scanned site, starting with "/". */
  path: z.string().startsWith("/"),
  steps: z.array(Step).min(1),
});

const httpUrl = z.url({ protocol: /^https?$/ });

export const ScanConfigSchema = z.strictObject({
  url: httpUrl,
  maxPages: z.int().min(1).max(10_000).default(20),
  maxDepth: z.int().min(0).max(50).default(3),
  delayMs: z.int().min(0).default(0),
  timeoutMs: z.int().min(1_000).default(15_000),
  viewport: z
    .strictObject({ width: z.int().min(240), height: z.int().min(240) })
    .default({ width: 1280, height: 800 }),
  autoStates: z.boolean().default(true),
  maxStatesPerPage: z.int().min(0).max(100).default(10),
  journeys: z.array(Journey).default([]),
  /** URLs containing any of these substrings are not crawled. */
  exclude: z.array(z.string().min(1)).default([]),
});

export type ScanConfig = z.infer<typeof ScanConfigSchema>;
export type JourneyStep = z.infer<typeof Step>;
export type Journey = z.infer<typeof Journey>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function parseConfig(input: unknown): ScanConfig {
  const result = ScanConfigSchema.safeParse(input);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const where = issue.path.length > 0 ? issue.path.join(".") : "(config)";
    return `  - ${where}: ${issue.message}`;
  });
  throw new ConfigError(`invalid configuration:\n${problems.join("\n")}`);
}

/** Read the file (if any), then apply command-line overrides on top, then validate. */
export function loadConfig(
  path: string | undefined,
  overrides: Record<string, unknown>,
): ScanConfig {
  let fromFile: Record<string, unknown> = {};
  if (path !== undefined) {
    const text = readFileSync(path, "utf8");
    try {
      fromFile = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ConfigError(`${path} is not valid JSON`);
    }
  }
  const defined = Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined),
  );
  return parseConfig({ ...fromFile, ...defined });
}
