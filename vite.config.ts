import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

const pkg = JSON.parse(readFileSync("./package.json", "utf-8"));

/**
 * Which build this is, for when the version number cannot say.
 *
 * `main` is a moving tip between releases, so every commit after v0.2.0 and
 * before the 0.3.0 bump reports 0.2.0 and means something different each time.
 * `git describe` answers with the distance from the last tag — `v0.2.0-5-g60c383e`
 * — which is the part that distinguishes them, and `-dirty` when the tree had
 * uncommitted changes, because a bundle built from one is not any commit.
 *
 * Empty when there is nothing to ask: a tarball or npm install has no .git,
 * and git may not be installed at all. System Info leaves the row out rather
 * than showing a blank, so this stays a diagnostic and never a requirement.
 */
function describeBuild(): string {
  try {
    return execFileSync("git", ["describe", "--tags", "--always", "--dirty", "--abbrev=7"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(describeBuild()),
  },
  plugins: [tailwindcss(), reactRouter(), tsconfigPaths()],
  ssr: {
    noExternal: [],
    external: [
      "@xterm/xterm",
      "@xterm/addon-fit",
      "@xterm/addon-web-links",
      "socket.io-client",
      "@monaco-editor/react",
    ],
  },
});
