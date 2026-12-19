import type { Report } from "./analyze.js";
import type { TrimPlan } from "./trim.js";

export interface Style { color: boolean; unicode: boolean; }

export function detectStyle(stream: { isTTY?: boolean } = process.stdout, env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): Style {
  const color = !argv.includes("--no-color") && !env.NO_COLOR && env.TERM !== "dumb" && (Boolean(stream.isTTY) || Boolean(env.FORCE_COLOR));
  const unicode = env.MCP_BUDGET_ASCII !== "1" && !(process.platform === "win32" && !env.WT_SESSION && !env.TERM_PROGRAM);
  return { color, unicode };
}

const codes: Record<string, string> = { reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m", red: "\x1b[31m", green: "\x1b[32m", yellow: "\x1b[33m", blue: "\x1b[34m", magenta: "\x1b[35m", cyan: "\x1b[36m" };

export function paint(s: Style, color: string, text: string): string {
  return s.color && codes[color] ? codes[color] + text + codes.reset : text;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const pctStr = (n: number) => n.toFixed(2) + "%";

function pad(text: string, width: number, align: "left" | "right" = "left"): string {
  const len = [...text].length;
  if (len >= width) return text;
  const fill = " ".repeat(width - len);
  return align === "left" ? text + fill : fill + text;
}

function truncate(text: string, max: number): string {
  return [...text].length <= max ? text : [...text].slice(0, Math.max(0, max - 1)).join("") + "…";
}

type Align = "left" | "right";
export function table(headers: string[], rows: string[][], aligns: Align[], s: Style, colors?: (row: number, col: number, raw: string) => string | undefined): string {
  const widths = headers.map((h, i) => Math.max([...h].length, ...rows.map((r) => [...(r[i] ?? "")].length)));
  const ch = s.unicode
    ? { tl: "┌", tm: "┬", tr: "┐", ml: "├", mm: "┼", mr: "┤", bl: "└", bm: "┴", br: "┘", h: "─", v: "│" }
    : { tl: "+", tm: "+", tr: "+", ml: "+", mm: "+", mr: "+", bl: "+", bm: "+", br: "+", h: "-", v: "|" };
  const line = (l: string, m: string, r: string) => paint(s, "dim", l + widths.map((w) => ch.h.repeat(w + 2)).join(m) + r);
  const row = (cells: string[], ri: number, header = false) =>
    paint(s, "dim", ch.v) +
    cells.map((c, i) => {
      const p = " " + pad(c, widths[i], header ? "left" : aligns[i]) + " ";
      if (header) return paint(s, "bold", p);
      const col = colors?.(ri, i, c);
      return col ? paint(s, col, p) : p;
    }).join(paint(s, "dim", ch.v)) +
    paint(s, "dim", ch.v);
  const out = [line(ch.tl, ch.tm, ch.tr), row(headers, -1, true), line(ch.ml, ch.mm, ch.mr)];
  rows.forEach((r, i) => out.push(row(r, i)));
  out.push(line(ch.bl, ch.bm, ch.br));
  return out.join("\n");
}

function bar(fraction: number, width: number, s: Style): string {
  const filled = Math.max(fraction > 0 ? 1 : 0, Math.round(fraction * width));
  const f = s.unicode ? "█" : "#";
  const e = s.unicode ? "░" : ".";
  return f.repeat(Math.min(width, filled)) + e.repeat(Math.max(0, width - filled));
}

function heatColor(pct128: number): string {
  if (pct128 >= 20) return "red";
  if (pct128 >= 10) return "yellow";
  return "green";
}

export function renderReport(r: Report, s: Style, opts: { title?: string } = {}): string {
  const L: string[] = [];
  L.push(paint(s, "bold", opts.title ?? "mcp-budget") + paint(s, "dim", "  ·  MCP tool-definition context tax"));
  for (const src of r.sources) L.push(paint(s, "dim", `source: ${src.path}  (${src.format})`));
  L.push(paint(s, "dim", `tokenizer: ${r.tokenizer}`));
  L.push("");

  const t = r.totals;
  L.push(
    `Total: ${paint(s, "bold", fmt(t.tokens) + " tokens")} across ${t.tools} tools in ${t.serversWithTools} server(s)` +
      (t.configOnlyServers ? paint(s, "dim", `  (+${t.configOnlyServers} launch-only server(s) without schemas)`) : ""),
  );
  L.push(`Share of context window:  128k ${paint(s, heatColor(t.pct128k), pctStr(t.pct128k))}   ·   200k ${paint(s, heatColor(t.pct200k * 1.5625), pctStr(t.pct200k))}`);
  L.push("");

  L.push(paint(s, "bold", "Per server"));
  const maxTokens = Math.max(1, ...r.servers.map((x) => x.tokens));
  L.push(
    table(
      ["Server", "Tools", "Tokens", "% of 128k", "% of 200k", "Share", ""],
      r.servers.map((x) => [
        truncate(x.name, 40) + (x.disabled ? " (disabled)" : ""),
        x.kind === "config-only" ? "-" : String(x.toolCount),
        x.kind === "config-only" ? "n/a" : fmt(x.tokens),
        x.kind === "config-only" ? "-" : pctStr(x.pct128k),
        x.kind === "config-only" ? "-" : pctStr(x.pct200k),
        x.kind === "config-only" ? "-" : x.shareOfTotal.toFixed(1) + "%",
        x.kind === "config-only" ? "launch-only" : bar(x.tokens / maxTokens, 16, s),
      ]),
      ["left", "right", "right", "right", "right", "right", "left"],
      s,
      (_ri, ci, raw) => (ci === 6 ? (raw === "launch-only" ? "dim" : "cyan") : ci === 0 ? "bold" : undefined),
    ),
  );
  L.push("");

  if (r.heaviestTools.length) {
    L.push(paint(s, "bold", `Heaviest tools (top ${r.heaviestTools.length})`));
    L.push(
      table(
        ["#", "Server", "Tool", "Tokens", "Desc", "Schema", "% of total"],
        r.heaviestTools.map((x, i) => [
          String(i + 1),
          truncate(x.server, 28),
          truncate(x.tool, 36),
          fmt(x.tokens),
          fmt(x.descriptionTokens),
          fmt(x.schemaTokens),
          t.tokens ? ((x.tokens / t.tokens) * 100).toFixed(1) + "%" : "-",
        ]),
        ["right", "left", "left", "right", "right", "right", "right"],
        s,
      ),
    );
    L.push("");
  }

  L.push(paint(s, "bold", "Warnings"));
  if (!r.warnings.length) L.push("  " + paint(s, "green", "No bloat warnings."));
  for (const w of r.warnings) {
    const tag = w.level === "warn" ? paint(s, "yellow", "!") : paint(s, "blue", "i");
    L.push(`  ${tag} ${w.message}`);
  }
  L.push("");
  L.push(paint(s, "dim", "Tip: mcp-budget trim <path> --budget <tokens> suggests which tools to disable to fit a budget."));
  return L.join("\n");
}

export function renderTrim(p: TrimPlan, s: Style): string {
  const L: string[] = [];
  L.push(paint(s, "bold", "mcp-budget trim") + paint(s, "dim", `  ·  budget ${fmt(p.budget)} tokens  ·  strategy ${p.strategy}`));
  L.push(paint(s, "dim", `tokenizer: ${p.tokenizer}`));
  L.push("");
  L.push(`Before: ${p.before.tools} tools, ${fmt(p.before.tokens)} tokens`);
  L.push(`After:  ${paint(s, "bold", `${p.after.tools} tools, ${fmt(p.after.tokens)} tokens`)}  (128k ${pctStr(p.after.pct128k)} · 200k ${pctStr(p.after.pct200k)})` + (p.fits ? "" : paint(s, "red", "  exceeds budget (pinned tools alone are over budget)")));
  L.push("");
  if (p.disable.length) {
    L.push(paint(s, "bold", `Disable (${p.disable.length})`));
    L.push(table(["Server", "Tool", "Tokens"], p.disable.map((d) => [truncate(d.server, 32), truncate(d.tool, 40), fmt(d.tokens)]), ["left", "left", "right"], s, (_r, c) => (c === 1 ? "yellow" : undefined)));
  } else {
    L.push(paint(s, "green", "Everything fits within the budget; nothing to disable."));
  }
  L.push("");
  L.push(paint(s, "bold", `Keep (${p.keep.length})`) + paint(s, "dim", `: ${p.keep.map((k) => k.tool + (k.reason === "pinned" ? "*" : "")).join(", ") || "-"}`));
  if (p.configOnlyServers.length) L.push(paint(s, "blue", "i") + ` Launch-only servers without schemas were skipped: ${p.configOnlyServers.join(", ")}`);
  L.push("");
  for (const h of p.howToApply) L.push(paint(s, "dim", "· " + h));
  return L.join("\n");
}
