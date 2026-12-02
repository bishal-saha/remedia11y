/** The app server helper behind ci --start: it stops the whole process group, always. */
import { describe, expect, it } from "vitest";
import { listening, startServer } from "../../src/ci/server.ts";

const serve = (port: number) =>
  `"${process.execPath}" -e "require('node:http').createServer((q, s) => s.end('ok')).listen(${port})"`;

describe("startServer", () => {
  it("stops a server that a wrapper started in the background (review #3)", async () => {
    const port = 47123;
    expect(await listening(port)).toBe(false);
    // The shell exits at once; the server starts a second later, still in the group.
    const command = `(sleep 1; exec ${serve(port)}) & exit 0`;
    await expect(
      startServer({ cwd: ".", command, url: `http://localhost:${port}/`, timeoutMs: 10_000 }),
    ).rejects.toThrow(/exited before it answered/);
    // Give the background job the moment it needed to start, then check it was stopped too.
    await new Promise((r) => setTimeout(r, 1500));
    expect(await listening(port)).toBe(false);
  });

  it("stops a normal server and frees its port", async () => {
    const port = 47124;
    const server = await startServer({
      cwd: ".",
      command: serve(port),
      url: `http://localhost:${port}/`,
    });
    expect(await listening(port)).toBe(true);
    await server.stop();
    expect(await listening(port)).toBe(false);
  });
});
