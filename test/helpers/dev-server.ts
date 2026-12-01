/**
 * Start a fixture app's dev server for a test and stop exactly what was started.
 *
 * The server runs in its own process group (detached), and stop() signals that whole group, so
 * Next's worker processes go too and nothing else on the machine is touched.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

export interface DevServer {
  url: string;
  /** Everything the server printed, for failure messages. */
  output(): string;
  stop(): Promise<void>;
}

export async function startDevServer(
  cwd: string,
  command: readonly string[],
  port: number,
  options: { timeoutMs?: number; env?: Record<string, string> } = {},
): Promise<DevServer> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const [bin, ...args] = command as [string, ...string[]];
  const child: ChildProcess = spawn(bin, args, {
    cwd,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", BROWSER: "none", ...options.env },
  });
  let log = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  const url = `http://localhost:${port}/`;
  const stop = async () => {
    if (child.pid === undefined || child.exitCode !== null) return;
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      return;
    }
    for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) {
      await sleep(100);
    }
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // already gone
    }
  };
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`dev server exited early:\n${log}`);
    try {
      const response = await fetch(url);
      if (response.status < 500) return { url, output: () => log, stop };
    } catch {
      // not listening yet
    }
    await sleep(500);
  }
  await stop();
  throw new Error(`dev server did not answer on ${url} within ${timeoutMs} ms:\n${log}`);
}
