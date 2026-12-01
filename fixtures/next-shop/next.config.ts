import type { NextConfig } from "next";
// In your app: import { withRemedia11y } from "remedia11y/next";
import { withRemedia11y } from "../../src/mapper/next.ts";

const config: NextConfig = {
  // Next 16 writes an AGENTS.md on first run; not wanted in a test fixture.
  agentRules: false,
  // This fixture lives inside another repo with its own lockfile: say which folder is the app.
  turbopack: { root: import.meta.dirname },
};

// R11Y_NO_LOADER=1 runs the app without the loader: tests use it to measure mapping through
// React's stacks alone.
export default process.env.R11Y_NO_LOADER ? config : withRemedia11y(config);
