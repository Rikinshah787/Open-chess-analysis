// Builds everything into dist/: the app, one extension per browser family, and the
// public site (landing page with the app under app/).
//   node scripts/build.mjs
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const at = (...parts) => join(root, ...parts);
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });

rmSync(at("dist"), { recursive: true, force: true });
run("cargo", "build", "--release", "--lib", "--target", "wasm32-unknown-unknown");
run("wasm-bindgen", "--target", "web", "--no-typescript", "--out-dir", at("dist/web/core"),
  at("target/wasm32-unknown-unknown/release/open_chess_analysis_core.wasm"));

cpSync(at("web"), at("dist/web"), { recursive: true });
cpSync(at("vendor"), at("dist/web/vendor"), { recursive: true });
cpSync(at("LICENSE"), at("dist/web/LICENSE"));

const manifest = JSON.parse(readFileSync(at("extension/manifest.json"), "utf8"));
const firefox = {
  ...manifest,
  browser_specific_settings: {
    gecko: { id: "open-chess-analysis@open-chess-analysis.invalid", strict_min_version: "128.0", data_collection_permissions: { required: ["none"] } },
  },
};
for (const [name, content] of [["chrome", manifest], ["firefox", firefox]]) {
  const out = at("dist", `extension-${name}`);
  mkdirSync(out, { recursive: true });
  cpSync(at("extension"), out, { recursive: true });
  cpSync(at("dist/web"), join(out, "app"), { recursive: true });
  writeFileSync(join(out, "manifest.json"), JSON.stringify(content, null, 2));
}
cpSync(at("site"), at("dist/site"), { recursive: true });
cpSync(at("dist/web"), at("dist/site/app"), { recursive: true });
console.log("Built dist/site, dist/web, dist/extension-chrome and dist/extension-firefox");
