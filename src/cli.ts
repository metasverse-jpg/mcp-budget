#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseDocument, parseJsonLoose, type ParsedDoc } from "./parse.js";
import { resolveInputs } from "./discover.js";
import { buildReport } from "./analyze.js";
import { planTrim, type Strategy } from "./trim.js";
import { parseEncoding } from "./tokens.js";
import { detectStyle, renderReport, renderTrim, paint } from "./render.js";

const here = dirname(fileURLToPath(import.meta.url));

function version(): string {
  for (const p of [join(here, "..", "package.json"), join(here, "..", "..", "package.json")]) {
    try { return JSON.parse(readFileSync(p, "utf8")).version ?? "0.0.0"; } catch { /* next */ }
  }
  return "0.0.0";
}

function fixturePath(): string {
  for (const p of [join(here, "..", "fixtures", "sample-5-servers.json"), join(here, "..", "..", "fixtures", "sample-5-servers.json")]) {
    if (existsSync(p)) return p;
  }
  throw new Error("Bundled sample fixture not found.");
}

const HELP = `mcp-budget — see how many tokens your MCP tool definitions cost before you type a prompt.

Usage
  mcp-budget scan [path] [--json] [--encoding cl100k_base|o200k_base] [--top N]
  mcp-budget trim [path] --budget <tokens> [--strategy lightest|order] [--keep a,b] [--json] [--out <file>]
  mcp-budget demo [--json] [--budget <tokens>]
  mcp-budget paths
  mcp-budget --help | --version

Commands
  scan    Measure per-server and per-tool token overhead. With no path, auto-discovers
          Claude Desktop, Cursor, VS Code, Windsurf and Claude Code configs.
  trim    Suggest which tools to disable to fit a token budget. Prints the plan; writes a
          file only with --out. Never modifies your input file.
  demo    Run scan + trim (budget 4000) against the bundled 5-server sample.
  paths   List the config locations auto-discovery checks.

Inputs
  Client configs ({"mcpServers": {...}} or VS Code {"servers": {...}}) list how to launch
  servers but usually do not contain tool schemas. To measure a server, save its tools/list
  output as JSON (array, {"tools": [...]}, or a JSON-RPC response) and pass that file.
  Configs or exports that inline "tools" arrays per server are measured directly.

Options
  --json            Machine-readable JSON output
  --encoding        Tokenizer encoding: cl100k_base (default) or o200k_base
  --top N           Heaviest tools to list (default 10)
  --budget N        Token budget for trim
  --strategy        lightest (default: keep as many tools as fit) or order (file order)
  --keep a,b        Always keep tool "a" or every tool of server "b"; "server/tool" also works
  --out <file>      Write trim result JSON to <file> (refuses to overwrite the input)
  --no-color        Disable ANSI colors (NO_COLOR is also respected)

100% local: mcp-budget reads local files only and makes no network calls.
`;

interface Loaded { label: string; path: string; raw: unknown; doc: ParsedDoc; }

function load(pathArg: string | undefined): { docs: Loaded[]; searched: string[] } {
  const { inputs, searched } = resolveInputs(pathArg);
  const docs: Loaded[] = [];
  const errors: string[] = [];
  for (const c of inputs) {
    try {
      const raw = parseJsonLoose(readFileSync(c.path, "utf8"));
      // VS Code user settings.json without an mcp section is not an MCP config; skip silently when auto-discovered.
      const doc = parseDocument(raw, c.path);
      if (!pathArg && doc.servers.length === 0 && /settings/.test(c.label)) continue;
      docs.push({ label: c.label, path: c.path, raw, doc });
    } catch (e) {
      if (pathArg) errors.push(`${c.path}: ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return { docs, searched };
}

function num(v: string | undefined, flag: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${flag} must be a number, got "${v}"`);
  return n;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: "boolean" },
        encoding: { type: "string" },
        top: { type: "string" },
        budget: { type: "string" },
        strategy: { type: "string" },
        keep: { type: "string" },
        out: { type: "string" },
        "no-color": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (e) {
    console.error(`Error: ${(e as Error).message}\n\nRun mcp-budget --help for usage.`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) { console.log(version()); return 0; }
  const cmd = positionals[0];
  if (values.help || !cmd || cmd === "help") { console.log(HELP); return cmd || values.help ? 0 : 1; }

  const style = detectStyle(process.stdout, process.env, argv);
  try {
    const enc = parseEncoding(values.encoding);

    if (cmd === "paths") {
      const { knownLocations } = await import("./discover.js");
      const list = knownLocations().map((c) => ({ ...c, exists: existsSync(c.path) }));
      if (values.json) console.log(JSON.stringify(list, null, 2));
      else for (const c of list) console.log(`${c.exists ? paint(style, "green", "found  ") : paint(style, "dim", "missing")}  ${c.label.padEnd(28)} ${c.path}`);
      return 0;
    }

    if (cmd === "scan" || cmd === "demo") {
      const isDemo = cmd === "demo";
      const pathArg = isDemo ? fixturePath() : positionals[1];
      const { docs, searched } = load(pathArg);
      if (!docs.length) {
        const msg = "No MCP config files found. Checked:\n" + searched.map((p) => "  " + p).join("\n") + "\n\nPass a path, or try: mcp-budget demo";
        if (values.json) console.log(JSON.stringify({ tool: "mcp-budget", error: "no configs found", searched }, null, 2));
        else console.error(msg);
        return 1;
      }
      const report = buildReport(docs, enc, version(), num(values.top, "--top") ?? 10);
      if (isDemo) {
        const budget = num(values.budget, "--budget") ?? 4000;
        const plan = planTrim(docs, budget, enc);
        if (values.json) {
          console.log(JSON.stringify({ demo: true, fixture: "bundled sample (illustrative, not exported from live servers)", scan: report, trim: { ...plan, trimmedConfigs: undefined } }, null, 2));
        } else {
          console.log(paint(style, "magenta", "DEMO") + paint(style, "dim", "  bundled 5-server sample (illustrative tool definitions, not exported from live servers)") + "\n");
          console.log(renderReport(report, style));
          console.log("\n" + paint(style, "dim", "─".repeat(60)) + "\n");
          console.log(renderTrim(plan, style));
        }
        return 0;
      }
      if (values.json) console.log(JSON.stringify(report, null, 2));
      else console.log(renderReport(report, style));
      return 0;
    }

    if (cmd === "trim") {
      const budget = num(values.budget, "--budget");
      if (budget === undefined) throw new Error("trim needs --budget <tokens>.");
      const strategy = (values.strategy ?? "lightest") as Strategy;
      if (strategy !== "lightest" && strategy !== "order") throw new Error('--strategy must be "lightest" or "order".');
      const pathArg = positionals[1];
      const { docs, searched } = load(pathArg);
      if (!docs.length) {
        console.error("No MCP config files found. Checked:\n" + searched.map((p) => "  " + p).join("\n"));
        return 1;
      }
      const plan = planTrim(docs, budget, enc, { strategy, keep: values.keep?.split(",") });
      if (plan.before.tools === 0) {
        console.error("No tool schemas found in the input, so there is nothing to trim. Export each server's tools/list output as JSON and pass that file.");
        if (plan.configOnlyServers.length) console.error("Launch-only servers: " + plan.configOnlyServers.join(", "));
        return 1;
      }
      if (values.out) {
        const out = resolve(values.out);
        if (docs.some((d) => resolve(d.path) === out)) throw new Error("--out points at an input file; choose a different path.");
        writeFileSync(out, JSON.stringify(plan, null, 2) + "\n");
        if (!values.json) console.log(renderTrim(plan, style) + "\n\nWrote " + out);
        else console.log(JSON.stringify({ written: out, ...plan }, null, 2));
        return 0;
      }
      if (values.json) console.log(JSON.stringify(plan, null, 2));
      else console.log(renderTrim(plan, style));
      return 0;
    }

    console.error(`Unknown command "${cmd}".\n\n` + HELP);
    return 2;
  } catch (e) {
    console.error("Error: " + (e as Error).message);
    return 1;
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const invokedViaBin = process.argv[1] && /mcp-budget(\.js)?$/.test(process.argv[1]);
if (invokedDirectly || invokedViaBin) {
  main().then((code) => { process.exitCode = code; });
}
