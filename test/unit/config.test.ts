import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, parseConfig } from "../../src/config.ts";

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
      exclude: [],
    });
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
