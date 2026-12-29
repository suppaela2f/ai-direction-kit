import { chmodSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const CLI_OUT_DIR = "scripts";
const CLI_ENTRY_FILE = "vivid-palette.mjs";
const EXECUTABLE_MODE = 0o755;

export default defineConfig({
  build: {
    outDir: CLI_OUT_DIR,
    emptyOutDir: false,
    ssr: "src/cli/index.ts",
    target: "node22",
    rollupOptions: {
      output: {
        entryFileNames: CLI_ENTRY_FILE,
        format: "es",
        banner: "#!/usr/bin/env node",
      },
    },
  },
  plugins: [
    {
      name: "chmod-cli-executable",
      closeBundle() {
        chmodSync(resolve(CLI_OUT_DIR, CLI_ENTRY_FILE), EXECUTABLE_MODE);
      },
    },
  ],
});
