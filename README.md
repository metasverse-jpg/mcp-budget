# mcp-budget

See how many tokens your MCP tool definitions cost **before you type a prompt**, broken down per server and per tool, and get a list of tools to disable to fit a token budget.

- **100% local.** Reads local files only. No network calls, no telemetry, no uploads.
- **CLI** with a table view and `--json` output, plus a browser inspector (`web/`) that runs entirely client-side.
- **Never edits your config.** `trim` prints a suggestion and writes a file only if you pass `--out`.

> npm package name: **`@jieshorts/mcp-budget`**. The unscoped name `mcp-budget` on npm belongs to an unrelated package, so run it as `npx -p @jieshorts/mcp-budget mcp-budget …`. Once installed, the command is `mcp-budget`.

## Try it in 2 seconds

```bash
npx -p @jieshorts/mcp-budget mcp-budget demo
```

Real output from the compiled CLI on the bundled sample (colors removed):

```text
DEMO  bundled 5-server sample (illustrative tool definitions, not exported from live servers)

mcp-budget  ·  MCP tool-definition context tax
source: …/fixtures/sample-5-servers.json  (mcpServers map)
tokenizer: js-tiktoken cl100k_base (exact BPE for this encoding)

Total: 4,526 tokens across 68 tools in 5 server(s)
Share of context window:  128k 3.54%   ·   200k 2.26%

Per server
┌────────────┬───────┬────────┬───────────┬───────────┬───────┬──────────────────┐
│ Server     │ Tools │ Tokens │ % of 128k │ % of 200k │ Share │                  │
├────────────┼───────┼────────┼───────────┼───────────┼───────┼──────────────────┤
│ github     │    26 │  2,239 │     1.75% │     1.12% │ 49.5% │ ████████████████ │
│ browser    │    20 │  1,091 │     0.85% │     0.55% │ 24.1% │ ████████░░░░░░░░ │
│ filesystem │    11 │    646 │     0.50% │     0.32% │ 14.3% │ █████░░░░░░░░░░░ │
│ slack      │     8 │    407 │     0.32% │     0.20% │  9.0% │ ███░░░░░░░░░░░░░ │
│ postgres   │     3 │    143 │     0.11% │     0.07% │  3.2% │ █░░░░░░░░░░░░░░░ │
└────────────┴───────┴────────┴───────────┴───────────┴───────┴──────────────────┘

Heaviest tools (top 10)
┌────┬────────────┬────────────────────────────┬────────┬──────┬────────┬────────────┐
│ #  │ Server     │ Tool                       │ Tokens │ Desc │ Schema │ % of total │
├────┼────────────┼────────────────────────────┼────────┼──────┼────────┼────────────┤
│  1 │ github     │ create_or_update_file      │    162 │   28 │    121 │       3.6% │
│  2 │ github     │ create_pull_request_review │    148 │   25 │    110 │       3.3% │
│  3 │ github     │ list_issues                │    130 │   18 │    101 │       2.9% │
│  4 │ filesystem │ edit_file                  │    127 │   26 │     90 │       2.8% │
│  5 │ github     │ list_pull_requests         │    127 │   18 │     97 │       2.8% │
│  6 │ github     │ update_issue               │    124 │   18 │     95 │       2.7% │
│  7 │ github     │ list_commits               │    114 │   18 │     84 │       2.5% │
│  8 │ github     │ create_issue               │    103 │   18 │     74 │       2.3% │
│  9 │ browser    │ browser_fill_form          │    102 │    7 │     83 │       2.3% │
│ 10 │ github     │ push_files                 │    100 │   11 │     78 │       2.2% │
└────┴────────────┴────────────────────────────┴────────┴──────┴────────┴────────────┘

Warnings
  No bloat warnings.

Tip: mcp-budget trim <path> --budget <tokens> suggests which tools to disable to fit a budget.

────────────────────────────────────────────────────────────

mcp-budget trim  ·  budget 4,000 tokens  ·  strategy lightest
tokenizer: js-tiktoken cl100k_base (exact BPE for this encoding)

Before: 68 tools, 4,526 tokens
After:  64 tools, 3,959 tokens  (128k 3.09% · 200k 1.98%)

Disable (4)
┌────────┬────────────────────────────┬────────┐
│ Server │ Tool                       │ Tokens │
├────────┼────────────────────────────┼────────┤
│ github │ create_or_update_file      │    162 │
│ github │ list_issues                │    130 │
│ github │ list_pull_requests         │    127 │
│ github │ create_pull_request_review │    148 │
└────────┴────────────────────────────┴────────┘

Keep (64): read_file, read_multiple_files, write_file, edit_file, create_directory, list_directory, directory_tree, move_file, search_files, get_file_info, list_allowed_directories, search_repositories, create_repository, get_file_contents, push_files, create_issue, create_pull_request, fork_repository, create_branch, list_commits, update_issue, add_issue_comment, search_code, search_issues, search_users, get_issue, get_pull_request, merge_pull_request, get_pull_request_files, get_pull_request_status, update_pull_request_branch, get_pull_request_comments, get_pull_request_reviews, slack_list_channels, slack_post_message, slack_reply_to_thread, slack_add_reaction, slack_get_channel_history, slack_get_thread_replies, slack_get_users, slack_get_user_profile, query, list_tables, describe_table, browser_navigate, browser_snapshot, browser_click, browser_type, browser_select_option, browser_hover, browser_press_key, browser_take_screenshot, browser_fill_form, browser_wait_for, browser_evaluate, browser_console_messages, browser_network_requests, browser_handle_dialog, browser_drag, browser_file_upload, browser_tabs, browser_navigate_back, browser_resize, browser_close

· The 'disable' list names tools to turn off. Most MCP clients let you disable individual tools per server in their MCP settings UI; prefer that over editing files.
· 'trimmedConfigs' is a copy of each input with disabled tool definitions removed. It only changes anything if your input contained inline tool schemas; launch-only configs (command/args) are returned unchanged.
· Nothing was written unless you passed --out.
```

The bundled sample is an **illustrative** 5-server setup (68 tools) written for this demo. Its tool definitions mimic the shape of real MCP tool listings but were not exported from live servers, so your numbers will differ.

## Measure your own setup

Most MCP client configs (Claude Desktop, Cursor `~/.cursor/mcp.json`, VS Code `.vscode/mcp.json`, Windsurf) only say **how to launch** each server. They don't contain the tool schemas that actually cost tokens. `mcp-budget` lists those servers as *launch-only*. To measure them, save each server's `tools/list` output as JSON and scan that file.

```bash
# Auto-discover local client configs (shows which servers are configured)
npx -p @jieshorts/mcp-budget mcp-budget scan

# Show which config locations are checked
npx -p @jieshorts/mcp-budget mcp-budget paths

# Scan an exported tools/list JSON (array, {"tools": [...]}, or JSON-RPC response)
npx -p @jieshorts/mcp-budget mcp-budget scan ./github-tools.json

# Scan a config or export that includes inline "tools" arrays per server
npx -p @jieshorts/mcp-budget mcp-budget scan ./servers-with-tools.json --json

# Suggest tools to disable to fit a 2,000-token budget
npx -p @jieshorts/mcp-budget mcp-budget trim ./servers-with-tools.json --budget 2000

# Keep specific tools or whole servers no matter what
npx -p @jieshorts/mcp-budget mcp-budget trim ./servers-with-tools.json --budget 2000 --keep github/create_issue,postgres

# Write the plan (including a trimmed copy of the input) to a new file
npx -p @jieshorts/mcp-budget mcp-budget trim ./servers-with-tools.json --budget 2000 --out ./trim-plan.json
```

Supported inputs: `{"mcpServers": {...}}` (Claude Desktop, Cursor, Windsurf, Claude Code), `{"servers": {...}}` and `{"mcp": {"servers": {...}}}` (VS Code), Claude Code `projects.*.mcpServers`, tool arrays, `{"tools": [...]}`, JSON-RPC `tools/list` responses, and per-server exports like `{"github": [...], "slack": {"tools": [...]}}`. JSONC (comments, trailing commas) is accepted.

### Trim strategies

| Strategy | Behaviour |
|---|---|
| `lightest` (default) | Adds tools from cheapest to most expensive, skipping any that don't fit. Keeps as many tools as possible. |
| `order` | Adds tools in file order and stops at the first one that doesn't fit. |

`lightest` optimizes for tool **count**, not for which tools you actually use. Pin the tools you rely on with `--keep`.

## How tokens are counted

- Each tool is serialized as compact JSON with keys in a fixed order (`name`, `description`, `inputSchema`, then any other tool fields alphabetically), and that text is tokenized.
- Default tokenizer: **js-tiktoken `cl100k_base`**, an exact BPE implementation. `--encoding o200k_base` is also available in the CLI.
- These are OpenAI encodings used as a **reproducible proxy**. Claude, Gemini and other models use different tokenizers, so treat the numbers as consistent estimates across runs, not as the exact count your provider bills.
- Provider-specific wrappers around the tool list add a small overhead that isn't included.
- The web inspector bundles `cl100k_base` only and produces the same numbers as the CLI (checked on the sample: 4,526 tokens).

## Web inspector

`web/` is a static site with no backend. Open `web/index.html` through any static server, or deploy the folder to Cloudflare Pages.

```bash
npm run build
npx serve web   # or: python3 -m http.server -d web 8080
```

Paste JSON (or load the 5-server sample) to see the total token tax, its share of 128k and 200k windows, per-server bars, the heaviest tools, a budget slider that suggests tools to disable, and a **Copy Markdown summary** button. Everything you paste stays in the browser tab. The only request after the page loads is fetching the bundled `sample.json` from the same site.

## Privacy

mcp-budget never sends your configs or schemas anywhere. The CLI makes no network calls. The web inspector has no backend, no analytics and no upload.

## Development

```bash
npm install
npm run build   # compiles the CLI to dist/ and bundles web/core.js
npm test        # builds, then runs the node:test suite
npm run demo
```

## License

MIT © 2026 JieShorts
