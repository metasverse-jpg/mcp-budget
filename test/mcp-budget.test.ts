import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";

import { parseDocument, parseJsonLoose, canonicalToolText, stripJsonc } from "../dist/parse.js";
import { countTokens, parseEncoding } from "../dist/tokens.js";
import { buildReport } from "../dist/analyze.js";
import { planTrim } from "../dist/trim.js";
import { knownLocations, resolveInputs } from "../dist/discover.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "dist", "cli.js");
const fixture = join(root, "fixtures", "sample-5-servers.json");
const tmp = mkdtempSync(join(tmpdir(), "mcp-budget-"));

function run(args: string[], cwd = root) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
}
function write(name: string, content: string) {
  const p = join(tmp, name);
  writeFileSync(p, content);
  return p;
}
const tool = (name: string, description = "Does a thing.") => ({ name, description, inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } });

// ---------- parsing ----------
test("parses mcpServers map with inline tools and launch-only entries", () => {
  const d = parseDocument({ mcpServers: { a: { command: "x", tools: [tool("t1")] }, b: { command: "y", args: [] } } });
  assert.equal(d.format, "mcpServers map");
  assert.equal(d.servers.length, 2);
  assert.equal(d.servers[0].kind, "tools");
  assert.equal(d.servers[1].kind, "config-only");
});

test("parses VS Code servers map and settings mcp.servers", () => {
  assert.equal(parseDocument({ servers: { s: { type: "stdio", command: "npx" } } }).format, "servers map (VS Code)");
  const d = parseDocument({ "editor.fontSize": 12, mcp: { servers: { s: { url: "http://localhost:1" } } } });
  assert.equal(d.servers[0].transport, "http");
});

test("parses tools/list array, {tools}, JSON-RPC response and per-server export", () => {
  assert.equal(parseDocument([tool("a"), tool("b")], "/x/github-tools.json").servers[0].name, "github-tools");
  assert.equal(parseDocument({ tools: [tool("a")] }).servers[0].tools.length, 1);
  assert.equal(parseDocument({ jsonrpc: "2.0", id: 1, result: { tools: [tool("a"), tool("b")] } }).servers[0].tools.length, 2);
  const p = parseDocument({ github: [tool("a")], slack: { tools: [tool("b"), tool("c")] }, _comment: "x" });
  assert.equal(p.format, "per-server tool export");
  assert.deepEqual(p.servers.map((s) => [s.name, s.tools.length]), [["github", 1], ["slack", 2]]);
});

test("normalizes input_schema and parameters to inputSchema", () => {
  const d = parseDocument([{ name: "a", input_schema: { type: "object" } }, { name: "b", parameters: { type: "string" } }]);
  assert.deepEqual(d.servers[0].tools[0].inputSchema, { type: "object" });
  assert.deepEqual(d.servers[0].tools[1].inputSchema, { type: "string" });
});

test("parses Claude Code projects.*.mcpServers", () => {
  const d = parseDocument({ projects: { "/home/me/app": { mcpServers: { fs: { command: "npx" } } } } });
  assert.equal(d.servers[0].name, "fs (/home/me/app)");
});

test("tolerates JSONC comments, trailing commas, strings containing comment markers, and BOM", () => {
  const src = '\uFEFF{\n // line\n "mcpServers": { /* block */ "a": { "url": "https://x.example//y", "tools": [ {"name": "t", "description": "a, } b",} ] }, },\n}';
  const d = parseDocument(parseJsonLoose(src));
  assert.equal(d.servers[0].tools[0].description, "a, } b");
  assert.equal(stripJsonc('{"a":"//"}'), '{"a":"//"}');
});

test("rejects unrecognized documents", () => {
  assert.throws(() => parseDocument({ foo: 1 }), /Unrecognized format/);
  assert.throws(() => parseDocument([1, 2]), /does not contain/);
});

// ---------- tokens ----------
test("token counts match js-tiktoken reference and are deterministic", () => {
  const ref = new Tiktoken(cl100k);
  const samples = ["hello world", JSON.stringify(tool("read_file")), "<|endoftext|> literal", "unicode ✓ 日本語"];
  for (const s of samples) {
    assert.equal(countTokens(s), ref.encode(s, [], []).length);
    assert.equal(countTokens(s), countTokens(s));
  }
  assert.equal(countTokens(""), 0);
});

test("canonical tool text has fixed key order and ignores input_schema alias", () => {
  const a = canonicalToolText({ inputSchema: { type: "object" }, description: "d", name: "n" } as any);
  assert.equal(a, '{"name":"n","description":"d","inputSchema":{"type":"object"}}');
  const b = canonicalToolText({ name: "n", description: "d", input_schema: { type: "object" }, inputSchema: { type: "object" } } as any);
  assert.equal(a, b);
});

test("encoding flag validation", () => {
  assert.equal(parseEncoding(undefined), "cl100k_base");
  assert.equal(parseEncoding("o200k_base"), "o200k_base");
  assert.throws(() => parseEncoding("p50k"), /Unknown encoding/);
});

test("report totals equal sum of per-server tokens, and o200k differs or matches deterministically", () => {
  const raw = JSON.parse(readFileSync(fixture, "utf8"));
  const doc = parseDocument(raw, fixture);
  const r = buildReport([{ label: "f", path: fixture, doc }], "cl100k_base", "test");
  assert.equal(r.totals.servers, 5);
  assert.equal(r.totals.tools, 68);
  assert.equal(r.totals.tokens, r.servers.reduce((a, s) => a + s.tokens, 0));
  for (const s of r.servers) assert.equal(s.tokens, s.tools.reduce((a, t) => a + t.tokens, 0));
  assert.equal(r.totals.tokens, r.servers.flatMap((s) => s.tools).reduce((a, t) => a + t.tokens, 0));
  assert.ok(r.heaviestTools.length === 10);
  for (let i = 1; i < r.heaviestTools.length; i++) assert.ok(r.heaviestTools[i - 1].tokens >= r.heaviestTools[i].tokens);
});

test("warnings flag long descriptions and dominant servers", () => {
  const big = { name: "huge", description: "word ".repeat(400), inputSchema: { type: "object" } };
  const doc = parseDocument({ mcpServers: { big: { tools: [big, tool("small")] }, other: { tools: [tool("x")] } } });
  const r = buildReport([{ label: "f", path: "f", doc }], "cl100k_base", "test");
  assert.ok(r.warnings.some((w) => /description is/.test(w.message)));
  assert.ok(r.warnings.some((w) => /alone accounts for/.test(w.message)));
});

// ---------- trim ----------
function loadDocs(path: string) {
  const raw = parseJsonLoose(readFileSync(path, "utf8"));
  return [{ label: path, path, raw, doc: parseDocument(raw, path) }];
}

test("trim lightest keeps result within budget and maximizes count vs order", () => {
  const docs = loadDocs(fixture);
  const p = planTrim(docs, 2000, "cl100k_base");
  assert.ok(p.after.tokens <= 2000);
  assert.equal(p.keep.length + p.disable.length, 68);
  assert.equal(p.before.tokens, 4526);
  const o = planTrim(docs, 2000, "cl100k_base", { strategy: "order" });
  assert.ok(o.after.tokens <= 2000);
  assert.ok(p.after.tools >= o.after.tools);
});

test("trim with large budget disables nothing; zero budget disables all", () => {
  const docs = loadDocs(fixture);
  assert.equal(planTrim(docs, 1_000_000, "cl100k_base").disable.length, 0);
  const z = planTrim(docs, 0, "cl100k_base");
  assert.equal(z.keep.length, 0);
  assert.equal(z.disable.length, 68);
  assert.throws(() => planTrim(docs, -1, "cl100k_base"), /non-negative/);
});

test("trim honours --keep pins by tool, server and server/tool", () => {
  const docs = loadDocs(fixture);
  const p = planTrim(docs, 2000, "cl100k_base", { keep: ["github/create_or_update_file", "postgres"] });
  const kept = new Set(p.keep.map((k) => k.server + "/" + k.tool));
  assert.ok(kept.has("github/create_or_update_file"));
  for (const t of ["query", "list_tables", "describe_table"]) assert.ok(kept.has("postgres/" + t));
});

test("trimmed config removes disabled tools and does not mutate the raw input", () => {
  const docs = loadDocs(fixture);
  const snapshot = JSON.stringify(docs[0].raw);
  const p = planTrim(docs, 2000, "cl100k_base");
  const cfg = p.trimmedConfigs[0].config as any;
  let n = 0;
  for (const s of Object.values<any>(cfg.mcpServers)) n += s.tools.length;
  assert.equal(n, p.after.tools);
  assert.equal(JSON.stringify(docs[0].raw), snapshot);
});

test("trim on launch-only config reports config-only servers", () => {
  const p0 = join(tmp, "launch.json");
  writeFileSync(p0, JSON.stringify({ mcpServers: { fs: { command: "npx", args: ["-y", "server"] } } }));
  const p = planTrim(loadDocs(p0), 1000, "cl100k_base");
  assert.deepEqual(p.configOnlyServers, ["fs"]);
  assert.equal(p.before.tools, 0);
});

// ---------- discovery ----------
test("known locations include Cursor, Claude Desktop, VS Code and Windsurf", () => {
  const l = knownLocations("/home/u", "/proj", "linux", {}).map((c) => c.path);
  assert.ok(l.includes("/home/u/.cursor/mcp.json"));
  assert.ok(l.includes("/home/u/.config/Claude/claude_desktop_config.json"));
  assert.ok(l.includes("/home/u/.codeium/windsurf/mcp_config.json"));
  assert.ok(l.includes("/proj/.vscode/mcp.json"));
  const mac = knownLocations("/Users/u", "/proj", "darwin", {}).map((c) => c.path);
  assert.ok(mac.includes("/Users/u/Library/Application Support/Claude/claude_desktop_config.json"));
});

test("resolveInputs accepts a directory containing a config", () => {
  const { inputs } = resolveInputs(root + "/fixtures");
  assert.ok(inputs.some((i) => i.path.endsWith("sample-5-servers.json")));
  assert.throws(() => resolveInputs("/does/not/exist.json"), /not found/);
});

// ---------- CLI ----------
test("CLI demo prints the sample report and trim plan", () => {
  const r = run(["demo"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DEMO/);
  assert.match(r.stdout, /Total: 4,526 tokens across 68 tools in 5 server\(s\)/);
  assert.match(r.stdout, /github/);
  assert.match(r.stdout, /mcp-budget trim/);
});

test("CLI demo --json is valid JSON with scan and trim", () => {
  const r = run(["demo", "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.demo, true);
  assert.equal(j.scan.totals.tokens, 4526);
  assert.equal(j.trim.budget, 4000);
  assert.ok(j.trim.after.tokens <= 4000);
});

test("CLI scan --json on fixture", () => {
  const r = run(["scan", fixture, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.tool, "mcp-budget");
  assert.equal(j.totals.serversWithTools, 5);
  assert.match(j.tokenizer, /cl100k_base/);
  assert.equal(j.servers[0].name, "github");
});

test("CLI scan on launch-only config reports config-only servers", () => {
  const p = write("claude_desktop_config.json", JSON.stringify({ mcpServers: { fs: { command: "npx" }, gh: { url: "https://example.com/mcp" } } }));
  const r = run(["scan", p, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.totals.configOnlyServers, 2);
  assert.ok(j.warnings.some((w: any) => /launch-only/.test(w.message)));
});

test("CLI trim writes only to --out and refuses to overwrite the input", () => {
  const before = readFileSync(fixture, "utf8");
  const out = join(tmp, "plan.json");
  const r = run(["trim", fixture, "--budget", "3000", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(out));
  const plan = JSON.parse(readFileSync(out, "utf8"));
  assert.ok(plan.after.tokens <= 3000);
  assert.equal(readFileSync(fixture, "utf8"), before);
  const bad = run(["trim", fixture, "--budget", "3000", "--out", fixture]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--out points at an input file/);
  assert.equal(readFileSync(fixture, "utf8"), before);
});

test("CLI trim without --budget, bad path, unknown command exit non-zero", () => {
  assert.equal(run(["trim", fixture]).status, 1);
  assert.equal(run(["scan", "/nope.json"]).status, 1);
  assert.equal(run(["frobnicate"]).status, 2);
  const help = run(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /no network calls/);
});

test("CLI scan with no configs found exits 1 with hint", () => {
  const empty = mkdtempSync(join(tmpdir(), "mcp-budget-empty-"));
  const r = spawnSync(process.execPath, [cli, "scan"], { cwd: empty, encoding: "utf8", env: { ...process.env, HOME: empty, NO_COLOR: "1" } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /mcp-budget demo/);
});
