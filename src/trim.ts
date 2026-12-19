import { canonicalToolText, type ParsedDoc, type ToolDef } from "./parse.js";
import { countTokens, tokenizerLabel, type EncodingName } from "./tokens.js";

export type Strategy = "lightest" | "order";

export interface TrimItem { server: string; tool: string; tokens: number; source: string; reason?: string; }

export interface TrimPlan {
  tool: "mcp-budget";
  tokenizer: string;
  encoding: EncodingName;
  budget: number;
  strategy: Strategy;
  before: { tools: number; tokens: number };
  after: { tools: number; tokens: number; pct128k: number; pct200k: number };
  fits: boolean;
  keep: TrimItem[];
  disable: TrimItem[];
  pinned: string[];
  configOnlyServers: string[];
  /** Input documents with disabled tool definitions removed (only where tools were inline). */
  trimmedConfigs: { source: string; config: unknown }[];
  howToApply: string[];
}

interface Entry { server: string; tool: string; tokens: number; source: string; docIdx: number; order: number; ref: ToolDef; }

function matchesPin(pin: string, e: Entry): boolean {
  const p = pin.trim();
  if (!p) return false;
  if (p.includes("/")) return p === `${e.server}/${e.tool}`;
  return p === e.tool || p === e.server;
}

/**
 * Choose which tools to keep within a token budget.
 *  - strategy "lightest" (default): pin requested tools first, then add tools from cheapest to most expensive,
 *    skipping any that do not fit. Maximizes the number of tools kept.
 *  - strategy "order": pin requested tools first, then add tools in file order until the next one would exceed the budget.
 * The input files are never modified; callers decide whether to write the result.
 */
export function planTrim(
  docs: { label: string; path: string; raw: unknown; doc: ParsedDoc }[],
  budget: number,
  enc: EncodingName,
  opts: { strategy?: Strategy; keep?: string[] } = {},
): TrimPlan {
  if (!Number.isFinite(budget) || budget < 0) throw new Error("--budget must be a non-negative number of tokens.");
  const strategy = opts.strategy ?? "lightest";
  const pins = (opts.keep ?? []).filter(Boolean);
  const multi = docs.length > 1;
  const entries: Entry[] = [];
  const configOnly: string[] = [];
  docs.forEach((d, docIdx) => {
    for (const s of d.doc.servers) {
      const sname = multi ? `${s.name} [${d.label}]` : s.name;
      if (s.kind === "config-only") { configOnly.push(sname); continue; }
      for (const t of s.tools) {
        entries.push({ server: sname, tool: t.name, tokens: countTokens(canonicalToolText(t), enc), source: d.path, docIdx, order: entries.length, ref: t });
      }
    }
  });

  const kept = new Set<Entry>();
  let used = 0;
  const pinnedEntries = entries.filter((e) => pins.some((p) => matchesPin(p, e)));
  for (const e of pinnedEntries) { kept.add(e); used += e.tokens; }

  const rest = entries.filter((e) => !kept.has(e));
  if (strategy === "lightest") {
    rest.sort((a, b) => a.tokens - b.tokens || a.order - b.order);
    for (const e of rest) if (used + e.tokens <= budget) { kept.add(e); used += e.tokens; }
  } else {
    rest.sort((a, b) => a.order - b.order);
    for (const e of rest) {
      if (used + e.tokens <= budget) { kept.add(e); used += e.tokens; } else break;
    }
  }

  const bySrc = (a: Entry, b: Entry) => a.order - b.order;
  const toItem = (e: Entry, reason?: string): TrimItem => ({ server: e.server, tool: e.tool, tokens: e.tokens, source: e.source, ...(reason ? { reason } : {}) });
  const keepList = entries.filter((e) => kept.has(e)).sort(bySrc);
  const disableList = entries.filter((e) => !kept.has(e)).sort(bySrc);
  const beforeTokens = entries.reduce((a, e) => a + e.tokens, 0);
  const pct = (n: number, d: number) => Math.round((n / d) * 10000) / 100;

  // Build trimmed copies: remove disabled tool objects from inline "tools" arrays.
  const disabledRefs = new Set<ToolDef>(disableList.map((e) => e.ref));
  const trimmedConfigs = docs.map((d) => ({ source: d.path, config: pruneTools(d.raw, disabledRefs, d.doc) }));

  return {
    tool: "mcp-budget",
    tokenizer: tokenizerLabel(enc),
    encoding: enc,
    budget,
    strategy,
    before: { tools: entries.length, tokens: beforeTokens },
    after: { tools: keepList.length, tokens: used, pct128k: pct(used, 128_000), pct200k: pct(used, 200_000) },
    fits: used <= budget,
    keep: keepList.map((e) => toItem(e, pinnedEntries.includes(e) ? "pinned" : undefined)),
    disable: disableList.map((e) => toItem(e, "over budget")),
    pinned: pins,
    configOnlyServers: configOnly,
    trimmedConfigs,
    howToApply: [
      "The 'disable' list names tools to turn off. Most MCP clients let you disable individual tools per server in their MCP settings UI; prefer that over editing files.",
      "'trimmedConfigs' is a copy of each input with disabled tool definitions removed. It only changes anything if your input contained inline tool schemas; launch-only configs (command/args) are returned unchanged.",
      "Nothing was written unless you passed --out.",
    ],
  };
}

/** Deep-clone raw and drop tool objects that are disabled, matching by identity against parsed refs is impossible after cloning,
 * so match by canonical text within the same document structure. */
function pruneTools(raw: unknown, disabled: Set<ToolDef>, doc: ParsedDoc): unknown {
  const disabledKeys = new Set<string>();
  for (const t of disabled) disabledKeys.add(canonicalToolText(t));
  if (!disabledKeys.size) return structuredClone(raw);
  const isTool = (v: unknown): v is ToolDef => typeof v === "object" && v !== null && !Array.isArray(v) && typeof (v as ToolDef).name === "string";
  const norm = (t: ToolDef): ToolDef => {
    const o: ToolDef = { ...t };
    if (o.inputSchema === undefined) {
      if (o.input_schema !== undefined) o.inputSchema = o.input_schema;
      else if (o.parameters !== undefined) o.inputSchema = o.parameters;
    }
    return o;
  };
  const walk = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) {
      const mapped = v.map((x) => walk(x));
      if (key === "tools" || v.every(isTool)) {
        return mapped.filter((x) => !(isTool(x) && disabledKeys.has(canonicalToolText(norm(x)))));
      }
      return mapped;
    }
    if (typeof v === "object" && v !== null) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = walk(x, k);
      return out;
    }
    return v;
  };
  void doc;
  // Top-level array of tools
  if (Array.isArray(raw)) return (raw as unknown[]).filter((x) => !(isTool(x) && disabledKeys.has(canonicalToolText(norm(x))))).map((x) => structuredClone(x));
  return walk(structuredClone(raw));
}
