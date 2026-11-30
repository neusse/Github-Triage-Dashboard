// Changes since your last look, compared between snapshots.

// ---------------------------------------------------------------- changes
let CHG = null, SNAPS = [], BASE = null;
const SEV_WORD = ["important", "notable", "minor"];

function chooseBase(latestFile) {
  const older = SNAPS.filter((s) => s.file !== latestFile);
  const seen = store.get(`triage-seen-file:${SNAP?.repo}:${SNAP?.baseBranch}`);
  if (BASE && (BASE === latestFile || older.some((s) => s.file === BASE))) return BASE;
  if (seen && (seen === latestFile || older.some((s) => s.file === seen))) return seen;
  if (!older.length) return latestFile;
  const cutoff = new Date(SNAP.generatedAt) - 12 * 3600e3;          // default: about half a day back
  const cand = older.filter((s) => new Date(s.generatedAt) <= cutoff);
  return (cand.length ? cand[cand.length - 1] : older[0]).file;
}

async function loadChanges() {
  if (!SNAP || !SNAP.file) { CHG = null; renderChanges("This snapshot predates change tracking; press Refresh."); return; }
  const route = PROJECT_ROUTE;
  try {
    const list = await (await projectFetch("/api/snapshots", { cache: "no-store" })).json();
    if (route !== PROJECT_ROUTE) return;  // the user switched repositories meanwhile
    SNAPS = list;
    const base = chooseBase(SNAP.file);
    if (base === SNAP.file) {
      CHG = { base: { file: base, generatedAt: SNAP.generatedAt }, changes: [], touchedPrs: [], touchedIssues: [] };
    } else {
      const r = await projectFetch("/api/changes?base=" + encodeURIComponent(base), { cache: "no-store" });
      const body = await r.json();
      if (route !== PROJECT_ROUTE) return;
      if (!r.ok) throw new Error(body.error || r.statusText);
      CHG = body;
    }
    renderChanges();
    render(SNAP, true);  // re-render PR rows with "changed" markers
  } catch (e) { CHG = null; renderChanges("Could not compute changes: " + e.message); }
}

function groupChanges(list) {
  const groups = new Map();
  for (const c of list) {
    const key = c.kind + ":" + (c.number ?? c.text);
    if (!groups.has(key)) groups.set(key, { kind: c.kind, number: c.number, url: c.url, title: c.title, severity: c.severity, items: [] });
    const g = groups.get(key); g.items.push(c); g.severity = Math.min(g.severity, c.severity);
  }
  return [...groups.values()].sort((a, b) => a.severity - b.severity || (a.number ?? 0) - (b.number ?? 0));
}

function groupHtml(g, maxQuotes = 3) {
  const ref = g.number ? ghLink(g.number, g.url) : g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.kind)}</a>` : `<span class="muted">${esc(g.kind)}</span>`;
  const chips = g.items.filter((c) => !c.quote);
  const quotes = g.items.filter((c) => c.quote);
  const chipHtml = chips.map((c) => c.link
    ? `<a class="chip" href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.text)}</a>`
    : `<span class="s${c.severity}">${esc(c.text)}</span>`).join("");
  const quoteHtml = quotes.slice(-maxQuotes).map((c) => `<div class="quote"><span class="who">${esc(c.quote.by)}</span>
      <span class="when">· ${ago(c.quote.at)}</span>: ${esc(c.quote.text.length > 280 ? c.quote.text.slice(0, 280) + "…" : c.quote.text)}
      <a href="${esc(c.quote.url)}" target="_blank" rel="noopener">open</a></div>`).join("")
    + (quotes.length > maxQuotes ? `<div class="small muted" style="margin-top:4px">+${quotes.length - maxQuotes} earlier new comment(s)</div>` : "");
  return `<div class="chg-group"><span class="dot s${g.severity}" title="${SEV_WORD[g.severity]}"></span><span class="mono">${ref}</span>
    <span>${esc(g.title || g.items[0].text)}
      ${g.title && chipHtml ? `<div class="chg-list">${chipHtml}</div>` : ""}${g.title ? quoteHtml : ""}</span></div>`;
}

let CHG_FILTER = "all";
function sectionsHtml(groups, perSection, maxQuotes) {
  const secs = [["pr", "Pull requests"], ["issue", "Issues"], ["repo", "Repository"]];
  return secs.map(([k, name]) => {
    const gs = groups.filter((g) => (k === "repo" ? !["pr", "issue"].includes(g.kind) : g.kind === k));
    if (!gs.length) return "";
    const shown = perSection ? gs.slice(0, perSection) : gs;
    return `<div class="chg-sec">${name} · ${gs.length}</div>` + shown.map((g) => groupHtml(g, maxQuotes)).join("")
      + (gs.length > shown.length ? `<div class="empty"><a href="#changes">${gs.length - shown.length} more ${name.toLowerCase()} changed →</a></div>` : "");
  }).join("");
}

function renderChanges(errMsg) {
  const since = CHG ? `since ${new Date(CHG.base.generatedAt).toLocaleString()} (${ago(CHG.base.generatedAt)})` : "";
  document.querySelectorAll(".chg-since").forEach((e) => e.textContent = since);
  const sel = $("#chg-base"), seen = store.get(`triage-seen-file:${SNAP?.repo}:${SNAP?.baseBranch}`);
  sel.innerHTML = SNAPS.filter((s) => !SNAP || s.file !== SNAP.file).slice().reverse().map((s) =>
    `<option value="${esc(s.file)}" ${CHG && CHG.base.file === s.file ? "selected" : ""}>${esc(new Date(s.generatedAt).toLocaleString())} · ${ago(s.generatedAt)}${s.file === seen ? " · marked seen" : ""}</option>`).join("")
    || `<option>no older snapshots yet</option>`;
  if (CHG && SNAP && CHG.base.file === SNAP.file) sel.insertAdjacentHTML("afterbegin", `<option selected>caught up (marked seen)</option>`);

  if (errMsg || !CHG) {
    const m = `<div class="empty">${esc(errMsg || "No change data.")}</div>`;
    $("#chg-summary").innerHTML = m; $("#chg-all").innerHTML = m; setBadge("#b-changes", "–"); setBadge("#b-activity", ""); return;
  }
  const groups = groupChanges(CHG.changes);
  const hi = groups.filter((g) => g.severity === 0).length;
  setBadge("#b-changes", groups.length, hi ? "bad" : groups.length ? "warn" : "ok");
  setBadge("#b-activity", groups.length, hi ? "bad" : groups.length ? "warn" : "");
  if (!groups.length) {
    setBadge("#b-activity", "");
    const m = `<div class="caught">✓ Nothing changed ${esc(since)}.</div>`;
    $("#chg-summary").innerHTML = m; $("#chg-all").innerHTML = m; return;
  }
  const counts = { all: groups.length, pr: groups.filter((g) => g.kind === "pr").length, issue: groups.filter((g) => g.kind === "issue").length };
  document.querySelectorAll("#chg-filter button").forEach((b) => {
    b.textContent = { all: "All", pr: "PRs", issue: "Issues" }[b.dataset.f] + ` (${counts[b.dataset.f]})`;
    b.setAttribute("aria-pressed", b.dataset.f === CHG_FILTER);
  });
  $("#chg-summary").innerHTML = sectionsHtml(groups, 4, 1);
  const filtered = CHG_FILTER === "all" ? groups : groups.filter((g) => g.kind === CHG_FILTER);
  $("#chg-all").innerHTML = filtered.length ? sectionsHtml(filtered, 0, 5) : `<div class="caught">✓ No ${CHG_FILTER === "pr" ? "PR" : "issue"} changes ${esc(since)}.</div>`;
}
document.querySelectorAll("#chg-filter button").forEach((b) => b.onclick = () => { CHG_FILTER = b.dataset.f; renderChanges(); });

$("#chg-base").addEventListener("change", (e) => { BASE = e.target.value; loadChanges(); });
document.querySelectorAll(".mark-seen").forEach((b) => b.onclick = () => {
  if (!SNAP || !SNAP.file) return;
  store.set(`triage-seen-file:${SNAP.repo}:${SNAP.baseBranch}`, SNAP.file); BASE = SNAP.file; loadChanges();
});
