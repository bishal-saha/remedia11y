/**
 * Start a fixture app's dev server for a test and stop exactly what was started (the process
 * group). A thin wrapper over src/ci/server.ts, which `remedia11y ci --start` uses too.
 */
import { type AppServer, startServer } from "../../src/ci/server.ts";

export type DevServer = AppServer;

export function startDevServer(
  cwd: string,
  command: readonly string[],
  port: number,
  options: { timeoutMs?: number; env?: Record<string, string> } = {},
): Promise<DevServer> {
  return startServer({
    cwd,
    command,
    url: `http://localhost:${port}/`,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.env === undefined ? {} : { env: options.env }),
  });
}
