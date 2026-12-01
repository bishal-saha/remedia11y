/**
 * Start a fixture app by hand: node test/helpers/run-fixture.ts next-shop|vite-shop
 * Ctrl+C stops it (and only it).
 */

import { startDevServer } from "./dev-server.ts";
import { FIXTURES } from "./fixtures.ts";

const name = process.argv[2] as keyof typeof FIXTURES;
const fixture = FIXTURES[name];
if (fixture === undefined) {
  console.error(`usage: node test/helpers/run-fixture.ts ${Object.keys(FIXTURES).join("|")}`);
  process.exit(3);
}
const server = await startDevServer(fixture.dir, fixture.command, fixture.port);
console.log(`${name} on ${server.url} (Ctrl+C to stop)`);
const stop = async () => {
  await server.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
