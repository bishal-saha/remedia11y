/**
 * Start the app under test, wait until it answers, and later stop exactly what was started.
 *
 * The server runs in its own process group (detached), and stop() signals that whole group, so a
 * dev server's workers go too and nothing else on the machine is touched. Used by `remedia11y ci
 * --start` and by the tests.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

export interface AppServer {
  url: string;
  /** Everything the server printed, for failure messages. */
  output(): string;
  stop(): Promise<void>;
}

export interface StartOptions {
  cwd: string;
  /** A shell command line ("npm run start"), or argv without a shell (["npx", "next", "dev"]). */
  command: string | readonly string[];
  /** Readiness: the first answer below 500 from this URL. Its port must be free beforehand. */
  url: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

/** Keep only the end of a long log: the error is usually there. */
const tail = (text: string) => (text.length > 4000 ? `…${text.slice(-4000)}` : text);

export async function startServer(options: StartOptions): Promise<AppServer> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const target = new URL(options.url);
  const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));
  // Something else on the port would answer our readiness check and get scanned instead.
  if (await listening(port, target.hostname)) {
    throw new Error(`port ${port} is already in use; stop whatever runs there first`);
  }
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", BROWSER: "none", ...options.env };
  const child: ChildProcess =
    typeof options.command === "string"
      ? spawn(options.command, {
          cwd: options.cwd,
          shell: true,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
          env,
        })
      : spawn(options.command[0] as string, options.command.slice(1), {
          cwd: options.cwd,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
          env,
        });
  let log = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  // The group outlives the shell that started it (a script that backgrounds the server), so it
  // is always signalled as a group, whether or not the shell itself is still running.
  const killGroup = (signal: NodeJS.Signals): boolean => {
    if (child.pid === undefined) return false;
    try {
      process.kill(-child.pid, signal);
      return true;
    } catch {
      return false; // no process left in the group
    }
  };
  // If this process exits or is interrupted (Ctrl-C, a cancelled CI job), take the group too.
  const onExit = () => {
    killGroup("SIGKILL");
  };
  const onSignal = (signal: NodeJS.Signals) => {
    killGroup("SIGKILL");
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.once("exit", onExit);
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const groupAlive = () => {
    if (child.pid === undefined) return false;
    try {
      process.kill(-child.pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const stop = async () => {
    process.off("exit", onExit);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    if (!killGroup("SIGTERM")) return;
    for (let i = 0; i < 50 && groupAlive(); i++) await sleep(100);
    killGroup("SIGKILL");
  };
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      await stop();
      throw new Error(`the app exited before it answered (code ${child.exitCode}):\n${tail(log)}`);
    }
    try {
      const response = await fetch(options.url);
      if (response.status < 500) return { url: options.url, output: () => log, stop };
    } catch {
      // not listening yet
    }
    await sleep(500);
  }
  await stop();
  throw new Error(`the app did not answer on ${options.url} within ${timeoutMs} ms:\n${tail(log)}`);
}

/** Is anything accepting connections on this port? */
export function listening(port: number, host = "localhost"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
