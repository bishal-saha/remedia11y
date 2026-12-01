import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// In your app: import { remedia11y } from "remedia11y/vite";
import { remedia11y } from "../../src/mapper/vite.ts";

export default defineConfig({ plugins: [remedia11y(), react()] });
