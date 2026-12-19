(() => {
  const $ = (id) => document.getElementById(id);
  const input = $("input");
  const fmt = (n) => n.toLocaleString("en-US");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let report = null;
  let sourceName = "pasted JSON";

  function setStatus(msg, err) { const s = $("status"); s.textContent = msg; s.classList.toggle("err", !!err); }

  function analyzeNow() {
    const text = input.value.trim();
    if (!text) { report = null; $("results").hidden = true; $("empty").hidden = false; setStatus(""); return; }
    try {
      report = MCPBudget.analyze(text, "cl100k_base", 15);
      setStatus("Parsed as " + report.format + ".");
      render();
    } catch (e) {
      report = null;
      $("results").hidden = true; $("empty").hidden = false;
      setStatus("Could not analyze: " + (e && e.message ? e.message : e), true);
    }
  }

  function heat(el, pct) { el.classList.remove("mid", "hi"); if (pct >= 20) el.classList.add("hi"); else if (pct >= 10) el.classList.add("mid"); }

  function render() {
    const r = report;
    $("results").hidden = false; $("empty").hidden = true;
    const t = r.totals;
    $("k-total").textContent = fmt(t.tokens);
    $("k-sub").textContent = t.tools + " tools · " + t.serversWithTools + " server(s) with schemas" + (t.configOnlyServers ? " · " + t.configOnlyServers + " launch-only" : "");
    $("k-128").textContent = t.pct128k.toFixed(2) + "%";
    $("k-200").textContent = t.pct200k.toFixed(2) + "%";
    $("m-128").style.width = Math.min(100, t.pct128k) + "%"; heat($("m-128"), t.pct128k);
    $("m-200").style.width = Math.min(100, t.pct200k) + "%"; heat($("m-200"), t.pct200k);

    const max = Math.max(1, ...r.servers.map((s) => s.tokens));
    $("bars").innerHTML = r.servers.map((s, i) => {
      if (s.kind === "config-only") return '<div class="bar-row launch"><div class="bar-name" title="' + esc(s.name) + '">' + esc(s.name) + '</div><div class="bar-track"></div><div class="bar-val">launch-only · no schemas</div></div>';
      return '<div class="bar-row"><div class="bar-name" title="' + esc(s.name) + '">' + esc(s.name) + '</div>' +
        '<div class="bar-track"><div class="bar-fill' + (i === 0 ? " top" : "") + '" style="width:' + (s.tokens / max * 100).toFixed(1) + '%"></div></div>' +
        '<div class="bar-val"><b>' + fmt(s.tokens) + '</b> tok · ' + s.toolCount + ' tools · ' + s.shareOfTotal.toFixed(1) + '%</div></div>';
    }).join("") || '<p class="hint">No servers found.</p>';

    const slider = $("budget");
    slider.max = String(Math.max(10, t.tokens));
    slider.step = String(t.tokens > 20000 ? 100 : 10);
    if (slider.dataset.user === undefined) slider.value = String(Math.round(t.tokens * 0.8 / 10) * 10);
    else slider.value = String(Math.min(Number(slider.dataset.user), t.tokens));
    renderTrim();

    $("heavy").querySelector("tbody").innerHTML = r.heaviestTools.map((x, i) =>
      "<tr><td>" + (i + 1) + "</td><td>" + esc(x.server) + "</td><td>" + esc(x.tool) + '</td><td class="num tok">' + fmt(x.tokens) + '</td><td class="num">' + fmt(x.descriptionTokens) + '</td><td class="num">' + fmt(x.schemaTokens) + '</td><td class="num">' + (t.tokens ? (x.tokens / t.tokens * 100).toFixed(1) + "%" : "-") + "</td></tr>"
    ).join("") || '<tr><td colspan="7">No tool schemas found.</td></tr>';

    $("warnings").innerHTML = r.warnings.length
      ? r.warnings.map((w) => '<li class="' + w.level + '">' + esc(w.message) + "</li>").join("")
      : '<li class="ok">No bloat warnings.</li>';

    $("method").textContent = "Method: each tool is counted as compact JSON {name, description, inputSchema, …other fields} with " + r.encoding + " (js-tiktoken, exact BPE for that encoding). Provider wrappers add a little overhead that is not included. Nothing you paste on this page leaves your browser.";
    renderMarkdown();
  }

  function renderTrim() {
    if (!report) return;
    const budget = Number($("budget").value);
    const p = MCPBudget.trim(report, budget);
    $("budget-val").textContent = fmt(budget);
    $("t-keep").textContent = p.after.tools;
    $("t-all").textContent = p.before.tools;
    $("t-after").textContent = fmt(p.after.tokens);
    $("t-pct").textContent = p.after.pct128k.toFixed(2) + "%";
    $("t-disable").innerHTML = p.disable.length
      ? '<span class="hint" style="margin:0 6px 0 0">Disable:</span>' + p.disable.map((d) => '<span class="chip">' + esc(d.server) + "/" + esc(d.tool) + " <small>" + d.tokens + "</small></span>").join("")
      : '<span class="hint" style="margin:0">Everything fits within this budget.</span>';
    renderMarkdown();
  }

  function markdown() {
    const r = report; if (!r) return "";
    const t = r.totals;
    const budget = Number($("budget").value);
    const p = MCPBudget.trim(r, budget);
    const L = [];
    L.push("### MCP context tax (" + sourceName + ")");
    L.push("");
    L.push("**" + fmt(t.tokens) + " tokens** across " + t.tools + " tools in " + t.serversWithTools + " server(s) — " + t.pct128k.toFixed(2) + "% of 128k, " + t.pct200k.toFixed(2) + "% of 200k.");
    L.push("");
    L.push("| Server | Tools | Tokens | % of 128k | Share |");
    L.push("|---|---:|---:|---:|---:|");
    for (const s of r.servers) L.push("| " + s.name + " | " + (s.kind === "config-only" ? "-" : s.toolCount) + " | " + (s.kind === "config-only" ? "n/a (launch-only)" : fmt(s.tokens)) + " | " + (s.kind === "config-only" ? "-" : s.pct128k.toFixed(2) + "%") + " | " + (s.kind === "config-only" ? "-" : s.shareOfTotal.toFixed(1) + "%") + " |");
    L.push("");
    L.push("Heaviest tools: " + r.heaviestTools.slice(0, 5).map((x) => "BT" + x.server + "/" + x.tool + "BT (" + x.tokens + ")").join(", "));
    if (p.disable.length) {
      L.push("");
      L.push("Trim to " + fmt(budget) + " tokens: keep " + p.after.tools + "/" + p.before.tools + " tools (" + fmt(p.after.tokens) + " tokens), disable " + p.disable.length + ": " + p.disable.map((d) => "BT" + d.tool + "BT").join(", "));
    }
    L.push("");
    L.push("_Counted with mcp-budget, " + r.encoding + ". Measured locally._");
    return L.join("\n").replace(/BT/g, String.fromCharCode(96));
  }
  function renderMarkdown() { $("md").textContent = markdown(); }

  let timer;
  input.addEventListener("input", () => { sourceName = "pasted JSON"; clearTimeout(timer); timer = setTimeout(analyzeNow, 150); });
  const encSel = $("encoding"); if (encSel) encSel.addEventListener("change", analyzeNow);
  $("budget").addEventListener("input", (e) => { e.target.dataset.user = e.target.value; renderTrim(); });
  $("clear").addEventListener("click", () => { input.value = ""; delete $("budget").dataset.user; analyzeNow(); input.focus(); });
  $("sample").addEventListener("click", async () => {
    try {
      const res = await fetch("sample.json");
      if (!res.ok) throw new Error("HTTP " + res.status);
      input.value = JSON.stringify(await res.json(), null, 2);
      sourceName = "bundled 5-server sample";
      delete $("budget").dataset.user;
      analyzeNow();
    } catch (e) {
      setStatus("Could not load the bundled sample (" + e.message + "). If you opened this file directly from disk, serve the folder over HTTP or paste the JSON instead.", true);
    }
  });
  $("file").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    input.value = await f.text(); // stays in the browser; nothing is uploaded
    sourceName = f.name;
    delete $("budget").dataset.user;
    analyzeNow();
  });
  $("copy").addEventListener("click", async () => {
    const md = markdown();
    try { await navigator.clipboard.writeText(md); $("copy-status").textContent = "Copied."; }
    catch { const ta = document.createElement("textarea"); ta.value = md; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); $("copy-status").textContent = "Copied."; }
    setTimeout(() => { $("copy-status").textContent = ""; }, 2000);
  });
})();
