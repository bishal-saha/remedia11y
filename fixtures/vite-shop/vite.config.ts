import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// In your app: import { remedia11y } from "remedia11y/vite";
import { remedia11y } from "../../src/mapper/vite.ts";

// R11Y_NO_LOADER=1: without the plugin (tests measure mapping through React's stacks alone).
export default defineConfig({
  plugins: process.env.R11Y_NO_LOADER ? [react()] : [remedia11y(), react()],
});
