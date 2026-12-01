import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

let server: StaticServer;
beforeAll(async () => {
  server = await serveStatic("demo/kestrel-shop");
});
afterAll(() => server.close());

/** Raw GET, so "/../" is sent as typed instead of being cleaned up by fetch(). */
function rawGet(path: string): Promise<{ status: number; type: string }> {
  return new Promise((done, fail) => {
    const req = request(new URL(server.url), { path }, (res) => {
      res.resume();
      done({ status: res.statusCode ?? 0, type: String(res.headers["content-type"]) });
    });
    req.on("error", fail);
    req.end();
  });
}

describe("serveStatic", () => {
  it("serves index.html for the root", async () => {
    expect(await rawGet("/")).toEqual({ status: 200, type: "text/html; charset=utf-8" });
  });

  it("returns 404 for a missing file", async () => {
    expect((await rawGet("/nope.html")).status).toBe(404);
  });

  it("never serves files outside the folder", async () => {
    // URL parsing already collapses "/../" segments, so these stay inside the folder: 404.
    expect((await rawGet("/../../package.json")).status).toBe(404);
    expect((await rawGet("/%2e%2e/%2e%2e/package.json")).status).toBe(404);
    // An encoded slash survives URL parsing and becomes "../" only after decoding: refused.
    expect((await rawGet("/..%2f..%2fpackage.json")).status).toBe(403);
  });

  it("answers 400 to a malformed escape instead of crashing", async () => {
    expect((await rawGet("/%E0%A4%A")).status).toBe(400);
    expect((await rawGet("/")).status).toBe(200);
  });
});
