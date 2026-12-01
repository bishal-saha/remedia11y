import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_EXCLUDE, loadConfig, parseConfig } from "../../src/config.ts";

describe("parseConfig", () => {
  it("fills every default from a bare URL", () => {
    expect(parseConfig({ url: "http://localhost:8080/" })).toEqual({
      url: "http://localhost:8080/",
      maxPages: 20,
      maxDepth: 3,
      delayMs: 0,
      timeoutMs: 15_000,
      viewport: { width: 1280, height: 800 },
      autoStates: true,
      maxStatesPerPage: 10,
      journeys: [],
      checks: { keyboard: true, focusVisible: true, focusNotObscured: true, reflow: true },
      maxTabStops: 200,
      source: {},
      fix: {},
      llm: { maxCostUsd: 1 },
      exclude: DEFAULT_EXCLUDE,
    });
    expect(DEFAULT_EXCLUDE).toContain("logout");
  });

  it("switches single custom checks off and keeps the others on", () => {
    const config = parseConfig({ url: "http://localhost/", checks: { reflow: false } });
    expect(config.checks).toEqual({
      keyboard: true,
      focusVisible: true,
      focusNotObscured: true,
      reflow: false,
    });
    expect(() => parseConfig({ url: "http://localhost/", checks: { contrast: true } })).toThrow(
      /checks/,
    );
  });

  it("accepts journeys made of the four step kinds", () => {
    const config = parseConfig({
      url: "https://shop.example/",
      journeys: [
        {
          name: "contact form errors",
          path: "/contact.html",
          steps: [
            { fill: { selector: "#email", value: "not-an-email" } },
            { press: "Tab" },
            { click: "#send" },
            { waitFor: ".error" },
          ],
        },
      ],
    });
    expect(config.journeys[0]?.steps).toHaveLength(4);
  });

  it("rejects a non-http URL", () => {
    expect(() => parseConfig({ url: "file:///etc/passwd" })).toThrow(ConfigError);
  });

  it("lists every bad field in one error", () => {
    try {
      parseConfig({ url: "nope", maxPages: 0, journeys: [{ name: "", path: "x", steps: [] }] });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as Error).message;
      expect(message).toContain("url");
      expect(message).toContain("maxPages");
      expect(message).toContain("journeys.0.name");
      expect(message).toContain("journeys.0.path");
    }
  });

  it("refuses journey paths that a browser would read as another host", () => {
    for (const path of ["//evil.example/login", "/\\evil.example/login", "/\\/evil.example"]) {
      const journey = { name: "j", path, steps: [{ click: "#go" }] };
      expect(() => parseConfig({ url: "http://a.test/", journeys: [journey] }), path).toThrow(
        /journeys\.0\.path: must be a path on the scanned site/,
      );
    }
  });

  it("lets a config replace the default exclude list", () => {
    expect(parseConfig({ url: "http://a.test/", exclude: [] }).exclude).toEqual([]);
  });

  it("rejects unknown keys so typos are caught", () => {
    expect(() => parseConfig({ url: "http://a.test/", maxPage: 5 })).toThrow(/maxPage/);
  });
});

describe("loadConfig", () => {
  it("lets CLI overrides win over the file", () => {
    const dir = mkdtempSync(join(tmpdir(), "r11y-"));
    const file = join(dir, "remedia11y.config.json");
    writeFileSync(file, JSON.stringify({ url: "http://a.test/", maxPages: 50 }));
    const config = loadConfig(file, { maxPages: 2 });
    expect(config.url).toBe("http://a.test/");
    expect(config.maxPages).toBe(2);
  });

  it("works with no file when the URL comes from the command line", () => {
    expect(loadConfig(undefined, { url: "http://b.test/" }).url).toBe("http://b.test/");
  });

  it("reports a file that is not JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "r11y-"));
    const file = join(dir, "bad.json");
    writeFileSync(file, "{ url: ");
    expect(() => loadConfig(file, {})).toThrow(/not valid JSON/);
  });
});

describe("source folders in a config file", () => {
  it("are relative to the config file, not to where the command runs", () => {
    const dir = mkdtempSync(join(tmpdir(), "r11y-config-"));
    const path = join(dir, "remedia11y.config.json");
    writeFileSync(
      path,
      JSON.stringify({ url: "http://localhost/", source: { root: "../app", static: "public" } }),
    );
    expect(loadConfig(path, {}).source).toEqual({
      root: resolve(dir, "../app"),
      static: join(dir, "public"),
    });
  });
});
