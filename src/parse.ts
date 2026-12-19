// Parse MCP client configs and exported tool listings into a normalized model.
import { basename } from "node:path";

export interface ToolDef {
  name: string;
  description?: string;
  inputSchema?: unknown;
  [k: string]: unknown;
}

export interface ParsedServer {
  name: string;
  /** "tools" when tool schemas were found; "config-only" when the entry only launches a server. */
  kind: "tools" | "config-only";
  tools: ToolDef[];
  disabled: boolean;
  transport?: string;
}

export interface ParsedDoc {
  format: string;
  servers: ParsedServer[];
  warnings: string[];
}

/** Parse JSON, tolerating // and /* *\/ comments and trailing commas (VS Code style JSONC). */
export function parseJsonLoose(text: string): unknown {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try {
    return JSON.parse(src);
  } catch {
    return JSON.parse(stripJsonc(src));
  }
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
  // trailing commas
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

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function looksLikeTool(v: unknown): v is ToolDef {
  return isObj(v) && typeof v.name === "string" &&
    ("inputSchema" in v || "input_schema" in v || "parameters" in v || "description" in v);
}

function normalizeTool(t: ToolDef): ToolDef {
  const out: ToolDef = { ...t };
  if (out.inputSchema === undefined) {
    if (out.input_schema !== undefined) out.inputSchema = out.input_schema;
    else if (out.parameters !== undefined) out.inputSchema = out.parameters;
  }
  return out;
}

function transportOf(entry: Record<string, unknown>): string | undefined {
  if (typeof entry.command === "string") return "stdio";
  if (typeof entry.url === "string" || typeof entry.serverUrl === "string" || typeof entry.httpUrl === "string")
    return typeof entry.type === "string" ? entry.type : "http";
  if (typeof entry.type === "string") return entry.type;
  return undefined;
}

function serverFromEntry(name: string, entry: unknown, warnings: string[]): ParsedServer {
  const e = isObj(entry) ? entry : {};
  const disabled = e.disabled === true || e.enabled === false;
  const rawTools = Array.isArray(e.tools) ? e.tools : undefined;
  if (rawTools) {
    const tools = rawTools.filter(looksLikeTool).map(normalizeTool);
    if (tools.length !== rawTools.length) warnings.push(`server "${name}": ignored ${rawTools.length - tools.length} entr(ies) in "tools" that are not tool definitions`);
    return { name, kind: "tools", tools, disabled, transport: transportOf(e) };
  }
  return { name, kind: "config-only", tools: [], disabled, transport: transportOf(e) };
}

function serversFromMap(map: Record<string, unknown>, warnings: string[]): ParsedServer[] {
  return Object.entries(map).map(([name, entry]) => serverFromEntry(name, entry, warnings));
}

function defaultName(sourceLabel?: string): string {
  if (!sourceLabel) return "tools";
  return basename(sourceLabel).replace(/\.jsonc?$/i, "") || "tools";
}

/**
 * Detect and normalize supported shapes:
 *  - { "mcpServers": { name: {...} } }            Claude Desktop, Cursor, Windsurf, Claude Code
 *  - { "servers": { name: {...} } }               VS Code .vscode/mcp.json
 *  - { "mcp": { "servers": {...} } }              VS Code settings.json
 *  - { "projects": { path: { "mcpServers": {} } } } Claude Code ~/.claude.json
 *  - [ {name, description, inputSchema}, ... ]    exported tools/list array
 *  - { "tools": [ ... ] }                         exported tools/list result
 *  - { "result": { "tools": [ ... ] } }           JSON-RPC tools/list response
 *  - { serverName: [ tools ] | { tools: [...] } } per-server tool exports
 * Entries with an inline "tools" array are measured; launch-only entries are reported as config-only.
 */
export function parseDocument(doc: unknown, sourceLabel?: string): ParsedDoc {
  const warnings: string[] = [];
  if (Array.isArray(doc)) {
    const tools = doc.filter(looksLikeTool).map(normalizeTool);
    if (!tools.length) throw new Error("JSON array does not contain MCP tool definitions (objects with a \"name\").");
    return { format: "tool list (array)", servers: [{ name: defaultName(sourceLabel), kind: "tools", tools, disabled: false }], warnings };
  }
  if (!isObj(doc)) throw new Error("Expected a JSON object or array.");

  if (isObj(doc.mcpServers)) {
    return { format: "mcpServers map", servers: serversFromMap(doc.mcpServers, warnings), warnings };
  }
  if (isObj(doc.servers)) {
    return { format: "servers map (VS Code)", servers: serversFromMap(doc.servers, warnings), warnings };
  }
  if (isObj(doc.mcp) && isObj((doc.mcp as Record<string, unknown>).servers)) {
    return { format: "mcp.servers map (VS Code settings)", servers: serversFromMap((doc.mcp as Record<string, unknown>).servers as Record<string, unknown>, warnings), warnings };
  }
  if (isObj(doc.projects)) {
    const servers: ParsedServer[] = [];
    for (const [proj, pv] of Object.entries(doc.projects)) {
      if (isObj(pv) && isObj(pv.mcpServers)) {
        for (const s of serversFromMap(pv.mcpServers, warnings)) servers.push({ ...s, name: `${s.name} (${proj})` });
      }
    }
    if (servers.length) return { format: "projects.*.mcpServers (Claude Code)", servers, warnings };
  }
  if (isObj(doc.result) && Array.isArray((doc.result as Record<string, unknown>).tools)) {
    const tools = ((doc.result as Record<string, unknown>).tools as unknown[]).filter(looksLikeTool).map(normalizeTool);
    return { format: "JSON-RPC tools/list response", servers: [{ name: defaultName(sourceLabel), kind: "tools", tools, disabled: false }], warnings };
  }
  if (Array.isArray(doc.tools)) {
    const tools = (doc.tools as unknown[]).filter(looksLikeTool).map(normalizeTool);
    const name = typeof doc.server === "string" ? doc.server : typeof doc.name === "string" ? doc.name : defaultName(sourceLabel);
    return { format: "tools/list result", servers: [{ name, kind: "tools", tools, disabled: false }], warnings };
  }
  // Per-server export: { "github": [tools], "slack": { "tools": [...] } }
  const entries = Object.entries(doc);
  const perServer = entries.filter(([, v]) =>
    (Array.isArray(v) && v.length > 0 && v.every(looksLikeTool)) ||
    (isObj(v) && Array.isArray(v.tools) && (v.tools as unknown[]).every(looksLikeTool)));
  if (perServer.length && perServer.length === entries.filter(([k]) => !k.startsWith("_")).length) {
    const servers = perServer.map(([name, v]) => {
      const arr = (Array.isArray(v) ? v : ((v as Record<string, unknown>).tools as unknown[])) as unknown[];
      return { name, kind: "tools" as const, tools: (arr as ToolDef[]).map(normalizeTool), disabled: false };
    });
    return { format: "per-server tool export", servers, warnings };
  }
  throw new Error('Unrecognized format. Expected "mcpServers", "servers", a "tools" array, a tools/list response, or a per-server tool export.');
}

/** Canonical text counted for one tool: compact JSON with keys in fixed order name, description, inputSchema, then any other fields. */
export function canonicalToolText(t: ToolDef): string {
  const ordered: Record<string, unknown> = { name: t.name };
  if (t.description !== undefined) ordered.description = t.description;
  ordered.inputSchema = t.inputSchema ?? { type: "object", properties: {} };
  for (const k of Object.keys(t).sort()) {
    if (k === "name" || k === "description" || k === "inputSchema" || k === "input_schema" || k === "parameters") continue;
    ordered[k] = t[k];
  }
  return JSON.stringify(ordered);
}
