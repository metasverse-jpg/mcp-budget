# mcp-budget launch kit

All numbers below come from running the compiled CLI on the **bundled illustrative 5-server sample** (see `docs/demo-output.txt`):

- 4,526 tokens across 68 tools in 5 servers (cl100k_base)
- 3.54% of a 128k window, 2.26% of a 200k window
- github 2,239 (26 tools, 49.5%), browser 1,091 (20, 24.1%), filesystem 646 (11, 14.3%), slack 407 (8, 9.0%), postgres 143 (3, 3.2%)
- Heaviest tool: `github/create_or_update_file`, 162 tokens (121 of them the input schema)
- Trim to a 4,000-token budget: keep 64 of 68 tools (3,959 tokens)
- Same sample with o200k_base: 4,692 tokens

Say "sample" whenever you quote these numbers. Don't claim they represent typical real-world MCP setups, and don't claim Claude token counts: cl100k_base is a reproducible proxy.

Before posting, replace `<REPO_URL>` and `<WEB_URL>` with the real GitHub and Cloudflare Pages URLs.

Install line to use everywhere (the unscoped npm name `mcp-budget` belongs to an unrelated package):

```
npx -p @jieshorts/mcp-budget mcp-budget demo
```

---

## Show HN

**Title:** Show HN: mcp-budget – see how many tokens your MCP tool definitions cost

**Text:**

I kept adding MCP servers and wondered how much context their tool definitions take up before a conversation even starts, so I wrote a small local CLI to measure it.

`npx -p @jieshorts/mcp-budget mcp-budget demo` runs against a bundled 5-server sample: 68 tools, 4,526 tokens with cl100k_base, about 3.5% of a 128k window. One server (github, 26 tools) accounts for 49.5% of that, and the heaviest single tool is 162 tokens, mostly its input schema.

What it does:
- scan: per-server and per-tool token table, share of 128k/200k, heaviest tools, bloat warnings, and --json
- trim --budget N: suggests which tools to disable to fit a budget (never edits your files)
- a static web inspector that runs in the browser: <WEB_URL>

One caveat I ran into: client configs (Claude Desktop, Cursor, VS Code) usually only list how to launch servers, not their tool schemas. So to measure a real server you save its tools/list output as JSON and point mcp-budget at it. I'd like feedback on whether a safe "ask the server for tools/list" mode would be useful, or whether keeping it purely file-based is better.

Counting notes: each tool is counted as compact JSON {name, description, inputSchema}. cl100k_base is used as a reproducible proxy, so Claude/Gemini counts will differ.

Everything is local, no network calls. MIT. Code: <REPO_URL>

---

## r/ClaudeAI

**Title:** I measured how many tokens MCP tool definitions use before you type anything (local CLI, nothing uploaded)

**Body:**

If you run several MCP servers, their tool definitions are sent along with your requests. I wanted a number for that, so I built mcp-budget.

On the bundled 5-server sample (illustrative, 68 tools) it reports 4,526 tokens, 3.54% of a 128k window. The github sample server alone is 2,239 tokens across 26 tools. Trimming to a 4,000-token budget keeps 64 of the 68 tools.

```
npx -p @jieshorts/mcp-budget mcp-budget demo
```

To measure your own servers, save each server's tools/list output as JSON and run `mcp-budget scan <file>`. Your Claude Desktop config mostly lists launch commands, so it shows which servers you have but not their token cost.

It runs locally with no network calls. There's also a browser version where you paste JSON: <WEB_URL>

Curious what numbers people get on their real setups, and which tools turn out to be the expensive ones. Code: <REPO_URL>

---

## r/cursor

**Title:** mcp-budget: local tool that shows the token cost of each MCP server's tools, plus a trim suggestion

**Body:**

Cursor reads MCP servers from `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project). Those files list how servers start, not the tool schemas, so mcp-budget shows them as "launch-only". Export a server's tool list (or paste the tools/list JSON) and it breaks the cost down per server and per tool.

Sample run (bundled illustrative 5-server sample): 4,526 tokens across 68 tools, 3.54% of 128k. `trim --budget 2000` on the same sample keeps 40 tools (1,953 tokens) and lists 28 to disable.

```
npx -p @jieshorts/mcp-budget mcp-budget scan ~/.cursor/mcp.json
npx -p @jieshorts/mcp-budget mcp-budget demo
```

Local only, no uploads, and it never modifies your config. Feedback welcome, especially on what "value" should mean when deciding which tools to keep. Right now the default keeps as many tools as fit, cheapest first, and you can pin tools with `--keep`.

<REPO_URL> · web: <WEB_URL>

---

## r/mcp

**Title:** mcp-budget: per-server and per-tool token overhead for MCP tool definitions (CLI + browser, 100% local)

**Body:**

Sharing a small open-source utility that measures the context cost of MCP tool definitions.

- Input: tools/list exports (array, {"tools": [...]}, JSON-RPC response), per-server exports, or configs with inline tool schemas. Plain client configs are detected and flagged as launch-only.
- Output: table or JSON with tokens per server and per tool (split into description vs schema), share of 128k/200k, heaviest tools, warnings for very long descriptions or one server dominating.
- trim: given a token budget, lists tools to disable. Writes a file only with --out.
- Tokenizer: js-tiktoken cl100k_base (o200k_base optional), counted on compact JSON of each tool.

Bundled sample result: 4,526 tokens, 68 tools, 5 servers. Try it: `npx -p @jieshorts/mcp-budget mcp-budget demo`

<REPO_URL> · <WEB_URL>

---

## X thread

1/ How many tokens do your MCP tools cost before you type a prompt? I built mcp-budget to find out. Local CLI + browser inspector, no uploads.

2/ Bundled 5-server sample (illustrative): 68 tools = 4,526 tokens, 3.54% of a 128k window. One server was 49.5% of that.

3/ It ranks the heaviest tools and splits each into description vs schema cost. Heaviest in the sample: 162 tokens, 121 of them schema.

4/ `trim --budget 4000` suggests what to disable: keep 64 of 68 tools at 3,959 tokens. It never edits your config.

5/ Try it: npx -p @jieshorts/mcp-budget mcp-budget demo
Code: <REPO_URL>
Paste JSON in the browser: <WEB_URL>

(Attach a terminal screenshot of `mcp-budget demo` and a screenshot of the web inspector with the sample loaded. `web-preview.png` in the project folder is one such screenshot.)

---

## awesome-mcp-servers draft PR

Target: a community "awesome MCP servers" list that has a developer tools / utilities section. Check that list's contribution rules first and match its entry format.

**PR title:** Add mcp-budget (local MCP tool token-overhead auditor)

**Entry:**

```
- [JieShorts/mcp-budget](<REPO_URL>) - Local CLI and browser inspector that measures the token overhead of MCP tool definitions per server and per tool, and suggests tools to disable to fit a token budget. Runs offline.
```

**PR description:**

Adds mcp-budget, an MIT-licensed local utility for measuring the context cost of MCP tool definitions. It reads local JSON only and makes no network calls. Happy to adjust the wording to fit the list's format.

Only open this PR if the list accepts tools (not just servers). Don't open duplicate PRs across many lists on the same day.

---

## Posting notes

- Post from your own accounts, disclose that you built it, and reply to comments yourself. Don't cross-post identical text to several subreddits at once. Space posts out and adapt each one, as drafted above.
- Check each community's current self-promotion rules before posting.
- Don't claim usage, stars or benchmarks you don't have.

---

## Human-only launch checklist

1. Check npm: the scope `@jieshorts` needs an npm account or org named `jieshorts`. If you can't get it, publish under your npm username's scope instead and update the README and posts.
2. Create the public repo `JieShorts/mcp-budget` on GitHub (create the JieShorts account or org first if it doesn't exist).
3. From `/workspace/venture-scout/mcp-budget`, run `npm install && npm run build && npm test`, then `git init && git add . && git commit -m "mcp-budget v0.1.0"`, add the remote, and push to `main`.
4. Run `npm login`, then `npm publish` (the package is scoped and public via publishConfig). Then check that `npx -p @jieshorts/mcp-budget mcp-budget demo` works.
5. In Cloudflare Pages, create a project, connect the repo or upload the folder, and set the build output directory to `web` (no build command needed if `web/core.js` is committed; otherwise use `npm run build`). $0 on the free tier.
6. Put the real repo and Pages URLs into README, LAUNCH.md posts and the GitHub repo description/website field, then push.
7. Take a terminal screenshot of `mcp-budget demo` for the X thread (optional; `web-preview.png` already shows the web inspector).
8. Post Show HN, then the subreddit posts spaced out over several days, then the X thread. Reply to comments.
9. If a suitable list exists, open the awesome-mcp-servers PR.
10. After 14 days, record GitHub stars, npm downloads and web visits, and decide kill / iterate / scale.
