// Shared analysis core for the browser inspector. Mirrors src/parse.ts, src/analyze.ts and src/trim.ts.
import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";

const encoders: Record<string, Tiktoken> = {};
function enc(name: string): Tiktoken {
  if (!encoders[name]) encoders[name] = new Tiktoken(cl100k);
  return encoders[name];
}
export function countTokens(text: string, name = "cl100k_base"): number {
  if (!text) return 0;
  if (name !== "cl100k_base") throw new Error("The web inspector ships cl100k_base only; use the CLI with --encoding o200k_base.");
  return enc(name).encode(text, [], []).length;
}

const isObj = (v: any) => typeof v === "object" && v !== null && !Array.isArray(v);
const looksLikeTool = (v: any) => isObj(v) && typeof v.name === "string" && ("inputSchema" in v || "input_schema" in v || "parameters" in v || "description" in v);
function normalizeTool(t: any) {
  const out = { ...t };
  if (out.inputSchema === undefined) {
    if (out.input_schema !== undefined) out.inputSchema = out.input_schema;
    else if (out.parameters !== undefined) out.inputSchema = out.parameters;
  }
  return out;
}
export function stripJsonc(src: string): string {
  let out = "";
  let i = 0;
  let inStr = false;
  while (i < src.length) {
    const c = src[i];
    if (inStr) {
      out += c;
      if (c === "\\") { out += src[i + 1] ?? ""; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    out += c;
    i++;
  }
  let res = "";
  inStr = false;
  for (let j = 0; j < out.length; j++) {
    const c = out[j];
    if (inStr) {
      res += c;
      if (c === "\\") { res += out[j + 1] ?? ""; j++; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; res += c; continue; }
    if (c === ",") {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] === "}" || out[k] === "]") continue;
    }
    res += c;
  }
  return res;
}
export function parseJsonLoose(text: string): any {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try { return JSON.parse(src); } catch { return JSON.parse(stripJsonc(src)); }
}
function transportOf(e: any) {
  if (typeof e.command === "string") return "stdio";
  if (typeof e.url === "string" || typeof e.serverUrl === "string") return typeof e.type === "string" ? e.type : "http";
  return typeof e.type === "string" ? e.type : undefined;
}
function serverFromEntry(name: string, entry: any) {
  const e = isObj(entry) ? entry : {};
  const disabled = e.disabled === true || e.enabled === false;
  if (Array.isArray(e.tools)) return { name, kind: "tools", tools: e.tools.filter(looksLikeTool).map(normalizeTool), disabled, transport: transportOf(e) };
  return { name, kind: "config-only", tools: [], disabled, transport: transportOf(e) };
}
const serversFromMap = (m: any) => Object.entries(m).map(([n, e]) => serverFromEntry(n, e));

export function parseDocument(doc: any, sourceLabel = "pasted") {
  const warnings: string[] = [];
  if (Array.isArray(doc)) {
    const tools = doc.filter(looksLikeTool).map(normalizeTool);
    if (!tools.length) throw new Error("JSON array does not contain MCP tool definitions (objects with a name).");
    return { format: "tool list (array)", servers: [{ name: sourceLabel, kind: "tools", tools, disabled: false }], warnings };
  }
  if (!isObj(doc)) throw new Error("Expected a JSON object or array.");
  if (isObj(doc.mcpServers)) return { format: "mcpServers map", servers: serversFromMap(doc.mcpServers), warnings };
  if (isObj(doc.servers)) return { format: "servers map (VS Code)", servers: serversFromMap(doc.servers), warnings };
  if (isObj(doc.mcp) && isObj(doc.mcp.servers)) return { format: "mcp.servers map (VS Code settings)", servers: serversFromMap(doc.mcp.servers), warnings };
  if (isObj(doc.projects)) {
    const servers: any[] = [];
    for (const [proj, pv] of Object.entries<any>(doc.projects)) {
      if (isObj(pv) && isObj(pv.mcpServers)) for (const s of serversFromMap(pv.mcpServers)) servers.push({ ...s, name: s.name + " (" + proj + ")" });
    }
    if (servers.length) return { format: "projects.*.mcpServers (Claude Code)", servers, warnings };
  }
  if (isObj(doc.result) && Array.isArray(doc.result.tools)) return { format: "JSON-RPC tools/list response", servers: [{ name: sourceLabel, kind: "tools", tools: doc.result.tools.filter(looksLikeTool).map(normalizeTool), disabled: false }], warnings };
  if (Array.isArray(doc.tools)) return { format: "tools/list result", servers: [{ name: typeof doc.server === "string" ? doc.server : sourceLabel, kind: "tools", tools: doc.tools.filter(looksLikeTool).map(normalizeTool), disabled: false }], warnings };
  const entries = Object.entries<any>(doc);
  const perServer = entries.filter(([, v]) => (Array.isArray(v) && v.length > 0 && v.every(looksLikeTool)) || (isObj(v) && Array.isArray(v.tools) && v.tools.every(looksLikeTool)));
  if (perServer.length && perServer.length === entries.filter(([k]) => !k.startsWith("_")).length) {
    return { format: "per-server tool export", servers: perServer.map(([name, v]) => ({ name, kind: "tools", tools: (Array.isArray(v) ? v : v.tools).map(normalizeTool), disabled: false })), warnings };
  }
  throw new Error('Unrecognized format. Expected "mcpServers", "servers", a "tools" array, a tools/list response, or a per-server tool export.');
}

export function canonicalToolText(t: any): string {
  const ordered: any = { name: t.name };
  if (t.description !== undefined) ordered.description = t.description;
  ordered.inputSchema = t.inputSchema ?? { type: "object", properties: {} };
  for (const k of Object.keys(t).sort()) {
    if (k === "name" || k === "description" || k === "inputSchema" || k === "input_schema" || k === "parameters") continue;
    ordered[k] = t[k];
  }
  return JSON.stringify(ordered);
}

const pct = (n: number, d: number) => Math.round((n / d) * 10000) / 100;

export function analyze(text: string, encoding = "cl100k_base", topN = 10) {
  const doc = parseDocument(parseJsonLoose(text));
  let fileOrder = 0;
  const servers = doc.servers.map((s: any) => {
    const tools = s.tools.map((t: any) => {
      const schema = t.inputSchema ?? { type: "object", properties: {} };
      return {
        server: s.name, tool: t.name,
        tokens: countTokens(canonicalToolText(t), encoding),
        nameTokens: countTokens(t.name, encoding),
        descriptionTokens: t.description ? countTokens(t.description, encoding) : 0,
        schemaTokens: countTokens(JSON.stringify(schema), encoding),
        descriptionChars: t.description?.length ?? 0,
        order: fileOrder++,
      };
    }).sort((a: any, b: any) => b.tokens - a.tokens || a.tool.localeCompare(b.tool));
    const tokens = tools.reduce((a: number, t: any) => a + t.tokens, 0);
    return { name: s.name, kind: s.kind, disabled: s.disabled, transport: s.transport, toolCount: tools.length, tokens, pct128k: pct(tokens, 128000), pct200k: pct(tokens, 200000), shareOfTotal: 0, tools };
  }).sort((a: any, b: any) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const totalTokens = servers.reduce((a: number, s: any) => a + s.tokens, 0);
  const totalTools = servers.reduce((a: number, s: any) => a + s.toolCount, 0);
  for (const s of servers) s.shareOfTotal = totalTokens ? pct(s.tokens, totalTokens) : 0;
  const allTools = servers.flatMap((s: any) => s.tools).sort((a: any, b: any) => b.tokens - a.tokens || a.tool.localeCompare(b.tool));
  const withTools = servers.filter((s: any) => s.kind === "tools");
  const configOnly = servers.filter((s: any) => s.kind === "config-only");
  const warnings: { level: string; message: string }[] = [];
  if (configOnly.length) warnings.push({ level: "info", message: configOnly.length + " server(s) are launch-only entries with no tool schemas here: " + configOnly.map((s: any) => s.name).join(", ") + ". Paste each server's tools/list output to measure them." });
  const totalPct128 = pct(totalTokens, 128000);
  if (totalTokens > 0 && totalPct128 >= 10) warnings.push({ level: "warn", message: "Tool definitions use " + totalPct128 + "% of a 128k context window before any conversation starts." });
  if (totalTokens > 0 && servers[0] && servers[0].shareOfTotal >= 50 && withTools.length > 1) warnings.push({ level: "warn", message: '"' + servers[0].name + '" alone accounts for ' + servers[0].shareOfTotal + "% of the tool overhead (" + servers[0].tokens.toLocaleString("en-US") + " tokens, " + servers[0].toolCount + " tools)." });
  for (const t of allTools) if (t.descriptionChars > 1000) warnings.push({ level: "warn", message: t.server + "/" + t.tool + ": description is " + t.descriptionChars.toLocaleString("en-US") + " chars (" + t.descriptionTokens + " tokens). Long descriptions are often copied docs." });
  const avg = totalTools ? totalTokens / totalTools : 0;
  for (const t of allTools.slice(0, 5)) if (avg && t.tokens >= 3 * avg && t.tokens >= 300) warnings.push({ level: "warn", message: t.server + "/" + t.tool + " costs " + t.tokens + " tokens, " + (t.tokens / avg).toFixed(1) + "x the average tool (" + Math.round(avg) + ")." });
  const seen = new Map<string, string[]>();
  for (const t of allTools) { const l = seen.get(t.tool) ?? []; l.push(t.server); seen.set(t.tool, l); }
  for (const [tool, srvs] of seen) if (new Set(srvs).size > 1) warnings.push({ level: "info", message: 'Tool name "' + tool + '" is exposed by ' + new Set(srvs).size + " servers (" + [...new Set(srvs)].join(", ") + ")." });
  const disabled = servers.filter((s: any) => s.disabled);
  if (disabled.length) warnings.push({ level: "info", message: "Marked disabled in config (still counted): " + disabled.map((s: any) => s.name).join(", ") + "." });
  return {
    format: doc.format, encoding,
    totals: { servers: servers.length, serversWithTools: withTools.length, configOnlyServers: configOnly.length, tools: totalTools, tokens: totalTokens, pct128k: pct(totalTokens, 128000), pct200k: pct(totalTokens, 200000) },
    servers, allTools, heaviestTools: allTools.slice(0, topN), warnings,
  };
}

/** Same "lightest" strategy as the CLI: add tools cheapest-first, skipping any that do not fit. */
export function trim(report: any, budget: number) {
  // Keep ties in file order regardless of how servers are sorted for display.
  const entries = report.allTools.map((t: any) => ({ ...t })).sort((a: any, b: any) => a.order - b.order);
  const sorted = [...entries].sort((a, b) => a.tokens - b.tokens || a.order - b.order);
  const keep = new Set<any>();
  let used = 0;
  for (const e of sorted) if (used + e.tokens <= budget) { keep.add(e); used += e.tokens; }
  return {
    budget,
    before: { tools: entries.length, tokens: entries.reduce((a: number, e: any) => a + e.tokens, 0) },
    after: { tools: keep.size, tokens: used, pct128k: pct(used, 128000), pct200k: pct(used, 200000) },
    keep: entries.filter((e: any) => keep.has(e)),
    disable: entries.filter((e: any) => !keep.has(e)),
  };
}
