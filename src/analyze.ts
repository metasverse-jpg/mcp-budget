import { canonicalToolText, type ParsedDoc, type ParsedServer } from "./parse.js";
import { countTokens, tokenizerLabel, type EncodingName } from "./tokens.js";

export const WINDOWS = [128_000, 200_000] as const;

export interface ToolCost { server: string; tool: string; tokens: number; nameTokens: number; descriptionTokens: number; schemaTokens: number; descriptionChars: number; }
export interface ServerCost {
  name: string; kind: ParsedServer["kind"]; disabled: boolean; transport?: string;
  toolCount: number; tokens: number; pct128k: number; pct200k: number; shareOfTotal: number;
  tools: ToolCost[];
}
export interface Warning { level: "info" | "warn"; message: string; }
export interface Report {
  tool: "mcp-budget";
  version: string;
  tokenizer: string;
  encoding: EncodingName;
  sources: { label: string; path: string; format: string }[];
  totals: { servers: number; serversWithTools: number; configOnlyServers: number; tools: number; tokens: number; pct128k: number; pct200k: number };
  servers: ServerCost[];
  heaviestTools: ToolCost[];
  warnings: Warning[];
  notes: string[];
}

export const NOTES = [
  "Per-tool cost = tokens of compact JSON {name, description, inputSchema, ...other tool fields}. Providers wrap tool lists differently, so real request overhead can differ slightly.",
  "Counts use the named OpenAI BPE encoding as a reproducible proxy; Claude, Gemini and other models tokenize differently.",
  "Launch-only config entries (command/args/url) carry no tool schemas. Export each server's tools/list response to measure them.",
];

const pct = (n: number, d: number) => Math.round((n / d) * 10000) / 100;

export function costTool(server: string, t: ParsedServer["tools"][number], enc: EncodingName): ToolCost {
  const schema = t.inputSchema ?? { type: "object", properties: {} };
  return {
    server,
    tool: t.name,
    tokens: countTokens(canonicalToolText(t), enc),
    nameTokens: countTokens(t.name, enc),
    descriptionTokens: t.description ? countTokens(t.description, enc) : 0,
    schemaTokens: countTokens(JSON.stringify(schema), enc),
    descriptionChars: t.description?.length ?? 0,
  };
}

export function buildReport(
  docs: { label: string; path: string; doc: ParsedDoc }[],
  enc: EncodingName,
  version: string,
  topN = 10,
): Report {
  const servers: ServerCost[] = [];
  const warnings: Warning[] = [];
  const multi = docs.length > 1;
  for (const d of docs) {
    for (const w of d.doc.warnings) warnings.push({ level: "info", message: w });
    for (const s of d.doc.servers) {
      const name = multi ? `${s.name} [${d.label}]` : s.name;
      const tools = s.tools.map((t) => costTool(name, t, enc)).sort((a, b) => b.tokens - a.tokens || a.tool.localeCompare(b.tool));
      const tokens = tools.reduce((a, t) => a + t.tokens, 0);
      servers.push({ name, kind: s.kind, disabled: s.disabled, transport: s.transport, toolCount: tools.length, tokens, pct128k: pct(tokens, 128_000), pct200k: pct(tokens, 200_000), shareOfTotal: 0, tools });
    }
  }
  servers.sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const totalTokens = servers.reduce((a, s) => a + s.tokens, 0);
  const totalTools = servers.reduce((a, s) => a + s.toolCount, 0);
  for (const s of servers) s.shareOfTotal = totalTokens ? pct(s.tokens, totalTokens) : 0;

  const allTools = servers.flatMap((s) => s.tools).sort((a, b) => b.tokens - a.tokens || a.tool.localeCompare(b.tool));
  const withTools = servers.filter((s) => s.kind === "tools");
  const configOnly = servers.filter((s) => s.kind === "config-only");

  if (configOnly.length) {
    warnings.push({ level: "info", message: `${configOnly.length} server(s) are launch-only entries with no tool schemas in this file: ${configOnly.map((s) => s.name).join(", ")}. Save each server's tools/list output as JSON and scan that to measure them.` });
  }
  const totalPct128 = pct(totalTokens, 128_000);
  if (totalTokens > 0 && totalPct128 >= 20) warnings.push({ level: "warn", message: `Tool definitions use ${totalPct128}% of a 128k context window before any conversation starts.` });
  else if (totalTokens > 0 && totalPct128 >= 10) warnings.push({ level: "warn", message: `Tool definitions use ${totalPct128}% of a 128k context window before any conversation starts.` });
  if (totalTokens > 0 && servers[0] && servers[0].shareOfTotal >= 50 && withTools.length > 1) {
    warnings.push({ level: "warn", message: `"${servers[0].name}" alone accounts for ${servers[0].shareOfTotal}% of the tool overhead (${servers[0].tokens.toLocaleString("en-US")} tokens, ${servers[0].toolCount} tools).` });
  }
  for (const t of allTools) {
    if (t.descriptionChars > 1000) warnings.push({ level: "warn", message: `${t.server}/${t.tool}: description is ${t.descriptionChars.toLocaleString("en-US")} chars (${t.descriptionTokens} tokens). Long descriptions are often copied docs.` });
  }
  const avg = totalTools ? totalTokens / totalTools : 0;
  for (const t of allTools.slice(0, 5)) {
    if (avg && t.tokens >= 3 * avg && t.tokens >= 300) warnings.push({ level: "warn", message: `${t.server}/${t.tool} costs ${t.tokens} tokens, ${(t.tokens / avg).toFixed(1)}x the average tool (${Math.round(avg)}).` });
  }
  const seen = new Map<string, string[]>();
  for (const t of allTools) { const l = seen.get(t.tool) ?? []; l.push(t.server); seen.set(t.tool, l); }
  for (const [tool, srvs] of seen) if (new Set(srvs).size > 1) warnings.push({ level: "info", message: `Tool name "${tool}" is exposed by ${new Set(srvs).size} servers (${[...new Set(srvs)].join(", ")}); clients may prefix or collide.` });
  const disabled = servers.filter((s) => s.disabled);
  if (disabled.length) warnings.push({ level: "info", message: `Marked disabled in config (still counted): ${disabled.map((s) => s.name).join(", ")}.` });

  return {
    tool: "mcp-budget",
    version,
    tokenizer: tokenizerLabel(enc),
    encoding: enc,
    sources: docs.map((d) => ({ label: d.label, path: d.path, format: d.doc.format })),
    totals: {
      servers: servers.length,
      serversWithTools: withTools.length,
      configOnlyServers: configOnly.length,
      tools: totalTools,
      tokens: totalTokens,
      pct128k: pct(totalTokens, 128_000),
      pct200k: pct(totalTokens, 200_000),
    },
    servers,
    heaviestTools: allTools.slice(0, topN),
    warnings,
    notes: NOTES,
  };
}
