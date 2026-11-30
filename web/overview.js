// Pinned issues and scheduled triage reports.

function renderReportRuns(reports) {
  return reports.map((r, i) => {
    const date = new Date(r.at);
    const valid = Number.isFinite(date.valueOf());
    const timestamp = valid ? date.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : r.at;
    return `<article class="report-run">
      <h3 class="small">${i ? "Previous run" : "Latest run"} · ${esc(timestamp)}${valid ? ` <span class="muted">(${ago(r.at)})</span>` : ""}</h3>
      <div class="md-box">${md(r.markdown)}</div></article>`;
  }).join("");
}

let pinnedState = { repo: null, items: [], loadedAt: 0, request: null };
const pinnedStorageKey = (repo) => `triage-pinned-issue:${repo.toLowerCase()}`;

function renderPinnedIssue() {
  const issue = pinnedState.items.find((item) => String(item.number) === $("#pinned-select").value);
  const box = $("#pinned-content"), source = $("#pinned-source");
  source.hidden = box.hidden = $("#pinned-close").hidden = !issue;
  if (!issue) { source.removeAttribute("href"); box.replaceChildren(); return; }
  source.href = issue.url;
  box.innerHTML = issue.reports.length ? renderReportRuns(issue.reports)
    : issue.body ? md(issue.body) : '<div class="note">This issue has no description.</div>';
  box.scrollTop = 0;
}

function loadPinnedIssues(force = false) {
  if (!SNAP?.repo) return;
  const panel = $("#overview-pins");
  if (!SNAP.workflow.issuesEnabled) { panel.hidden = true; return; }
  const repo = SNAP.repo;
  if (pinnedState.repo !== repo) pinnedState = { repo, items: [], loadedAt: 0, request: null };
  const state = pinnedState;
  if (state.request || (!force && Date.now() - state.loadedAt < 60000)) return state.request;

  const reload = $("#pinned-reload"), status = $("#pinned-status"), controls = $("#pinned-controls");
  reload.disabled = true;
  if (!state.loadedAt) {
    controls.hidden = true;
    $("#pinned-source").hidden = $("#pinned-content").hidden = $("#pinned-close").hidden = true;
  }
  state.request = (async () => {
    try {
      const response = await projectFetch("/api/pinned-issues", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || response.statusText);
      if (state !== pinnedState) return;
      state.items = data.issues;
      state.loadedAt = Date.now();
      panel.hidden = controls.hidden = !state.items.length;
      status.textContent = "";
      const select = $("#pinned-select");
      select.innerHTML = '<option value="">Choose a pinned issue</option>' + state.items.map((issue) =>
        `<option value="${issue.number}">#${issue.number} · ${esc(issue.title)}</option>`).join("");
      const selected = store.get(pinnedStorageKey(repo));
      select.value = state.items.some((issue) => String(issue.number) === selected) ? selected : "";
      renderPinnedIssue();
    } catch (error) {
      if (state !== pinnedState) return;
      panel.hidden = false;
      status.textContent = `Could not refresh pinned issues: ${error.message}`;
    } finally {
      state.request = null;
      if (state === pinnedState) reload.disabled = false;
    }
  })();
  return state.request;
}

function savePinnedSelection() {
  store.set(pinnedStorageKey(pinnedState.repo), $("#pinned-select").value);
  renderPinnedIssue();
}

$("#pinned-select").onchange = savePinnedSelection;
$("#pinned-close").onclick = () => {
  const select = $("#pinned-select");
  select.value = "";
  savePinnedSelection();
  select.focus();
};
$("#pinned-reload").onclick = () => loadPinnedIssues(true);

// Reports stored in the issue configured for the dedicated Triage reports tab.
let REPORTS_LOADED_AT = 0;
async function loadReports(force) {
  if (!force && Date.now() - REPORTS_LOADED_AT < 60000) return;  // tab switches don't refetch within a minute
  if (!SNAP?.workflow.reportsEnabled) return;
  const box = $("#reports");
  if (!REPORTS_LOADED_AT) box.innerHTML = `<div class="note"><span class="spin"></span>Reading the reports from GitHub…</div>`;
  let d;
  try { const r = await projectFetch("/api/triage-reports", { cache: "no-store" }); d = await r.json(); if (!r.ok) throw new Error(d.error || r.statusText); }
  catch (e) { box.innerHTML = `<div class="note">Could not load the reports: ${esc(e.message)}</div>`; return; }
  REPORTS_LOADED_AT = Date.now();
  $("#rp-meta").innerHTML = `the latest reports saved in the configured issue · stored in ${ghLink(d.issue, d.url)}`;
  if (!d.reports.length) { box.innerHTML = `<div class="empty">No reports saved to ${ghLink(d.issue, d.url)}.</div>`; return; }
  box.innerHTML = renderReportRuns(d.reports);
}
$("#rp-reload").onclick = () => loadReports(true);
