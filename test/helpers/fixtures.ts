/** The fixture apps under fixtures/, and how to start each one's dev server. */
import { fileURLToPath } from "node:url";

const dir = (name: string) => fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

export const FIXTURES = {
  "next-shop": {
    dir: dir("next-shop"),
    command: ["node_modules/.bin/next", "dev", "--port", "4310"],
    port: 4310,
  },
  "vite-shop": {
    dir: dir("vite-shop"),
    command: ["node_modules/.bin/vite", "--port", "4320", "--strictPort"],
    port: 4320,
  },
} as const;
