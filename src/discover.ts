import { existsSync, statSync, readdirSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join, resolve } from "node:path";

export interface Candidate { label: string; path: string; }

/** Well-known MCP config locations for the current OS, plus project-local files under cwd. */
export function knownLocations(home = homedir(), cwd = process.cwd(), os = platform(), env: NodeJS.ProcessEnv = process.env): Candidate[] {
  const appData = env.APPDATA || join(home, "AppData", "Roaming");
  const out: Candidate[] = [];
  if (os === "darwin") {
    out.push({ label: "Claude Desktop", path: join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json") });
    out.push({ label: "VS Code (user)", path: join(home, "Library", "Application Support", "Code", "User", "mcp.json") });
    out.push({ label: "VS Code (user settings)", path: join(home, "Library", "Application Support", "Code", "User", "settings.json") });
  } else if (os === "win32") {
    out.push({ label: "Claude Desktop", path: join(appData, "Claude", "claude_desktop_config.json") });
    out.push({ label: "VS Code (user)", path: join(appData, "Code", "User", "mcp.json") });
    out.push({ label: "VS Code (user settings)", path: join(appData, "Code", "User", "settings.json") });
  } else {
    out.push({ label: "Claude Desktop", path: join(home, ".config", "Claude", "claude_desktop_config.json") });
    out.push({ label: "VS Code (user)", path: join(home, ".config", "Code", "User", "mcp.json") });
    out.push({ label: "VS Code (user settings)", path: join(home, ".config", "Code", "User", "settings.json") });
  }
  out.push({ label: "Cursor (global)", path: join(home, ".cursor", "mcp.json") });
  out.push({ label: "Windsurf", path: join(home, ".codeium", "windsurf", "mcp_config.json") });
  out.push({ label: "Claude Code (user)", path: join(home, ".claude.json") });
  out.push({ label: "Claude Code (project)", path: join(cwd, ".mcp.json") });
  out.push({ label: "Cursor (project)", path: join(cwd, ".cursor", "mcp.json") });
  out.push({ label: "VS Code (workspace)", path: join(cwd, ".vscode", "mcp.json") });
  out.push({ label: "VS Code (workspace settings)", path: join(cwd, ".vscode", "settings.json") });
  return out;
}

const PROJECT_FILES = ["mcp.json", ".mcp.json", "mcp_config.json", "claude_desktop_config.json"];

/** Resolve a user path (file or directory) or auto-discover existing configs. */
export function resolveInputs(pathArg?: string): { inputs: Candidate[]; searched: string[] } {
  if (pathArg) {
    const p = resolve(pathArg);
    if (!existsSync(p)) throw new Error(`Path not found: ${pathArg}`);
    if (statSync(p).isDirectory()) {
      const found: Candidate[] = [];
      for (const f of PROJECT_FILES) { const fp = join(p, f); if (existsSync(fp)) found.push({ label: f, path: fp }); }
      for (const sub of [".cursor", ".vscode"]) {
        const fp = join(p, sub, "mcp.json");
        if (existsSync(fp)) found.push({ label: `${sub}/mcp.json`, path: fp });
      }
      if (!found.length) {
        for (const f of readdirSync(p)) if (f.endsWith(".json")) found.push({ label: f, path: join(p, f) });
      }
      if (!found.length) throw new Error(`No .json config found in directory ${pathArg}`);
      return { inputs: found, searched: [p] };
    }
    return { inputs: [{ label: pathArg, path: p }], searched: [p] };
  }
  const known = knownLocations();
  const inputs = known.filter((c) => existsSync(c.path));
  return { inputs, searched: known.map((c) => c.path) };
}
