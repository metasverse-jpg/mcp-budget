// Bundles the browser inspector core (with both tokenizer encodings) into web/core.js,
// and copies the sample fixture into web/sample.json.
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("web", { recursive: true });
await build({
  entryPoints: ["web-src/core.ts"],
  bundle: true,
  format: "iife",
  globalName: "MCPBudget",
  outfile: "web/core.js",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  legalComments: "inline",
});
copyFileSync("fixtures/sample-5-servers.json", "web/sample.json");
console.log("web/core.js and web/sample.json written");
