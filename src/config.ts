/** The scan configuration: a JSON file, overridden by command-line flags, validated by zod. */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";

const selector = z.string().min(1);

/** One action in a scripted journey. Exactly one key per step. */
const Step = z.union([
  z.strictObject({ click: selector }),
  z.strictObject({ fill: z.strictObject({ selector, value: z.string() }) }),
  z.strictObject({ press: z.string().min(1) }),
  z.strictObject({ waitFor: selector }),
]);

/**
 * A path on the scanned site. "//other.site/x" and "/\\other.site" also start with "/", but a
 * browser reads them as another host, so the path must resolve to the same origin as a test URL.
 */
const sitePath = z
  .string()
  .startsWith("/")
  .refine((path) => new URL(path, "http://scanned.invalid/").origin === "http://scanned.invalid", {
    message: "must be a path on the scanned site, not another host",
  });

/**
 * Links the crawler skips unless the config sets its own list: following them could change data
 * or end a logged-in session. Substring match on the full URL.
 */
export const DEFAULT_EXCLUDE = [
  "logout",
  "log-out",
  "signout",
  "sign-out",
  "delete",
  "remove",
  "unsubscribe",
];

const Journey = z.strictObject({
  name: z.string().min(1),
  /** Path on the scanned site, starting with "/". */
  path: sitePath,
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
  /** remedia11y's own checks (phase 2), each on unless switched off. */
  checks: z
    .strictObject({
      keyboard: z.boolean().default(true),
      focusVisible: z.boolean().default(true),
      focusNotObscured: z.boolean().default(true),
      reflow: z.boolean().default(true),
    })
    .default({ keyboard: true, focusVisible: true, focusNotObscured: true, reflow: true }),
  /**
   * Where the scanned site's source code is (phase 3). With `root`, findings are also mapped
   * through React's dev stacks and source maps; files are only ever read from inside it.
   */
  source: z
    .strictObject({
      root: z.string().min(1).optional(),
      /** A static site: the folder its files are served from (URL path = file path). */
      static: z.string().min(1).optional(),
    })
    .default({}),
  /** remedia11y fix (phase 4). */
  fix: z
    .strictObject({
      /** Language for html-has-lang (default: the language most scanned pages declare). */
      lang: z.string().min(2).optional(),
      /**
       * After writing a file, how long a dev server needs before the page shows the change (ms).
       * The verifier also retries while the issue is still there, up to 5 times this long.
       */
      settleMs: z.int().min(0).max(60_000).optional(),
    })
    .default({}),
  /** Drafting words with a model (phase 5, `fix --llm`). */
  llm: z
    .strictObject({
      /** Model id (default: claude-opus-5-5). */
      model: z.string().min(1).optional(),
      /** Stop drafting once this much has been spent in one run (US$). */
      maxCostUsd: z.number().min(0).max(100).default(1),
    })
    .default({ maxCostUsd: 1 }),
  /** Most Tab presses per page state in the keyboard walk. */
  maxTabStops: z.int().min(1).max(2_000).default(200),
  /** URLs containing any of these substrings are not crawled (replaces DEFAULT_EXCLUDE). */
  exclude: z.array(z.string().min(1)).default(DEFAULT_EXCLUDE),
});

export type ScanConfig = z.infer<typeof ScanConfigSchema>;
export type ChecksConfig = ScanConfig["checks"];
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
  // Folders in a config file are relative to the file, wherever the command runs from.
  const source = fromFile.source as Record<string, unknown> | undefined;
  if (path !== undefined && source !== null && typeof source === "object") {
    for (const key of ["root", "static"]) {
      const value = source[key];
      if (typeof value === "string" && value !== "") source[key] = resolve(dirname(path), value);
    }
  }
  const defined = Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined),
  );
  return parseConfig({ ...fromFile, ...defined });
}
