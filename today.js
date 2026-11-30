// Today: one queue of everything that needs you, across saved repositories, with the selected
// item in a detail pane. Selecting an item from another repository switches the page to it.
const inboxPanel = $("#p-inbox");
const inboxRepo = $("#inbox-project");
const inboxRefresh = $("#inbox-refresh");
const todayList = $("#today-list");
const todayInfo = $("#today-info");
let inboxData;
let inboxPoll;
let inboxLoading = false;
let inboxAutoRefresh = false;
let todayItems = [];
let landingItems = [];  // each repository's next PR in landing order, shown above the queue
let todaySelected = store.get("triage-today-selected") || "";
let todayOpenSeq = 0;
let todayOpenTimer;

const draftKinds = { review: "PR review", triage: "Issue triage", scope: "Scope recommendation", design: "Design proposal", implement: "Implementation" };
const runStates = { failed: "Failed", partial: "Incomplete", missed: "Missed" };
const projectUrl = (repo, suffix) => "/p/" + repo.split("/").map(encodeURIComponent).join("/") + "/" + suffix;
const shortRepo = (repo) => repo.split("/")[1] || repo;

// Groups in the order you should work them. `quiet` groups are for awareness, not action.
const TODAY_GROUPS = [
  { key: "draft", label: "Review a draft", empty: "" },
  { key: "land", label: "Ready to land" },
  { key: "decision", label: "Decide" },
  { key: "review", label: "Needs a review" },
  { key: "run", label: "Fix a triage run" },
  { key: "running", label: "Agent working", quiet: true },
];

function todayTime(value) {
  if (!value || Number.isNaN(Date.parse(value))) return "";
  return ago(value);
}

function buildTodayItems() {
  const visible = (item) => !inboxRepo.value || inboxRepo.value === item.repo;
  const items = [
    ...inboxData.drafts.map((d) => ({ ...d, kind: "draft", key: `draft:${d.repo}:${d.id}`,
      meta: draftKinds[d.type] || "Draft" })),
    ...inboxData.prs.filter((p) => p.action === "land").map((p) => ({ ...p, kind: "land", key: `pr:${p.repo}:${p.number}`,
      meta: p.verdict === "needs-auth" ? "Gates pass · needs your OK" : "Gates pass" })),
    ...inboxData.decisions.map((d) => ({ ...d, kind: "decision", key: `issue:${d.repo}:${d.number}`,
      meta: [d.priority, d.assignees.length ? d.assignees.join(", ") : "unassigned"].filter(Boolean).join(" · ") })),
    ...inboxData.prs.filter((p) => p.action === "review").map((p) => ({ ...p, kind: "review", key: `pr:${p.repo}:${p.number}`,
      meta: "by " + p.author })),
    ...inboxData.runs.map((r) => ({ ...r, kind: "run", key: `run:${r.repo}:${r.id || r.lane + r.at}`,
      title: (r.lane === "issues" ? "Issue triage" : "PR review") + " run", meta: runStates[r.status] })),
    ...inboxData.running.map((j) => ({ ...j, kind: "running", key: `job:${j.repo}:${j.id}`,
      meta: (draftKinds[j.type] || "Job") + " · " + j.status })),
  ];
  return items.filter(visible);
}

const findTodayItem = (key) => todayItems.find((i) => i.key === key) || landingItems.find((i) => i.key === key);

function renderLanding() {
  const visible = (item) => !inboxRepo.value || inboxRepo.value === item.repo;
  landingItems = inboxData.landing.filter(visible).map((p) => ({ ...p, kind: "candidate", key: `pr:${p.repo}:${p.number}` }));
  const box = $("#today-landing");
  if (!inboxData.projects.length) { box.innerHTML = ""; return; }
  if (!landingItems.length) {
    box.innerHTML = `<h2>Next to land <small>No open pull requests${inboxRepo.value ? " in this repository" : " in any repository"}.</small></h2>`;
    return;
  }
  const many = inboxData.projects.length > 1;
  box.innerHTML = `<h2>Next to land <small>first in each repository’s suggested landing order · select for the full gate check</small></h2>
    <div class="land-cards">${landingItems.map((p) => `
      <button type="button" class="land-card" data-key="${esc(p.key)}" aria-selected="${p.key === todaySelected}">
        <div class="small muted">${many ? esc(shortRepo(p.repo)) + " · " : ""}${p.open} open PR${p.open === 1 ? "" : "s"}</div>
        <div class="land-title"><span>#${p.number} ${esc(p.title)}</span>${VERDICT[p.verdict] ? verdictPill(p) : ""}</div>
        <div class="gates">${Object.entries(p.gates).map(([k, ok]) => `<span class="gate ${ok ? "ok" : "no"}">${ok ? "✓" : "✗"} ${esc(GATE_NAMES[k] || k)}</span>`).join("")}</div>
        <div class="small muted" style="margin-top:4px">${esc(p.blockers[0] || "Every gate passes.")}</div>
      </button>`).join("")}</div>`;
}

function rowHtml(item) {
  const group = TODAY_GROUPS.find((g) => g.key === item.kind);
  const when = todayTime(item.at);
  const ref = item.number ? "#" + item.number + " " : "";
  const meta = [inboxData.projects.length > 1 ? shortRepo(item.repo) : "", item.meta, when].filter(Boolean).join(" · ");
  return `<button type="button" class="q-row${group.quiet ? " quiet" : ""}" role="option" data-key="${esc(item.key)}"
      aria-selected="${item.key === todaySelected}"><span class="q-title">${esc(ref + item.title)}</span>
      <span class="q-meta">${esc(meta)}</span></button>`;
}

function renderInbox() {
  if (!inboxData) return;
  const { projects, refreshing } = inboxData;
  const selected = inboxRepo.value || store.get("triage-inbox-repo") || "";
  const repos = ["", ...projects.map((p) => p.repo)];
  if (repos.join("\n") !== Array.from(inboxRepo.options, (option) => option.value).join("\n")) {
    inboxRepo.replaceChildren(...repos.map((r) => new Option(r || "All repositories", r)));
  }
  inboxRepo.value = repos.includes(selected) ? selected : "";

  const previous = todayItems.findIndex((item) => item.key === todaySelected);
  todayItems = buildTodayItems();
  renderLanding();
  const actionable = todayItems.filter((item) => item.kind !== "running").length;
  const total = inboxData.drafts.length + inboxData.decisions.length + inboxData.runs.length + inboxData.prs.length;
  setBadge("#b-inbox", total, total ? "warn" : "ok");
  inboxRefresh.disabled = Boolean(refreshing.length);
  inboxRefresh.textContent = refreshing.length ? "Refreshing…" : "Refresh all";
  $("#inbox-status").textContent = refreshing.length
    ? "Refreshing " + refreshing.length + (refreshing.length === 1 ? " repository from GitHub…" : " repositories from GitHub…")
    : projects.length ? "" : "No repositories saved yet. Add one under Projects.";
  $("#inbox-coverage").innerHTML = projects.filter((p) => !inboxRepo.value || inboxRepo.value === p.repo)
    .filter((p) => p.stale || p.error).map((p) => `<div><b>${esc(shortRepo(p.repo))}</b>
      ${esc(p.error || (p.snapshotAt ? "data from " + todayTime(p.snapshotAt) : "no data yet"))}</div>`).join("");

  todayList.innerHTML = TODAY_GROUPS.map((g) => {
    const items = todayItems.filter((item) => item.kind === g.key);
    if (!items.length) return "";
    return `<div class="today-group" role="presentation">${esc(g.label)} <span class="badge">${items.length}</span></div>`
      + items.map(rowHtml).join("");
  }).join("") || (projects.length ? "" : '<div class="empty">Add a repository to start.</div>');
  if (projects.length && !actionable) {
    todayList.insertAdjacentHTML("afterbegin", '<div class="caught-up"><b>You’re caught up</b>Nothing needs you right now.</div>');
  }

  // Keep the selection; if the item was handled and left the queue, move to the one that took its place.
  if (!findTodayItem(todaySelected)) {
    const next = todayItems.filter((item) => item.kind !== "running");
    selectToday(next.length ? next[Math.min(Math.max(previous, 0), next.length - 1)].key : landingItems[0]?.key || "", false);
  } else if (!todayInfo.dataset.key) selectToday(todaySelected, false);
}

function draftIsDirty() {
  const body = $("#draft").hidden ? null : $("#dr-body");
  const job = OPEN_JOB && JOBS.find((j) => j.id === OPEN_JOB);
  return Boolean(body && !body.readOnly && job && body.value !== (job.body || ""));
}

function selectToday(key, scroll = true, delay = 0) {
  if (key !== todaySelected && draftIsDirty() && !confirm("Leave this draft? Your edits are not saved.")) return;
  todaySelected = key;
  store.set("triage-today-selected", key);
  document.querySelectorAll("#today-list .q-row, #today-landing .land-card")
    .forEach((row) => row.setAttribute("aria-selected", String(row.dataset.key === key)));
  const row = [...todayList.querySelectorAll(".q-row")].find((r) => r.dataset.key === key);
  if (row && scroll) row.scrollIntoView({ block: "nearest" });
  clearTimeout(todayOpenTimer);
  const item = findTodayItem(key);
  if (todayInfo.dataset.key === key && item) return;
  todayOpenTimer = setTimeout(() => openTodayItem(item), delay);  // a short delay keeps j/k fast
}

function closeDraftEditor() {
  OPEN_JOB = null;
  const draft = $("#draft");
  draft.hidden = true;
  draft.dataset.job = "";
}

function showInfo(html, key) {
  todayInfo.innerHTML = html;
  todayInfo.dataset.key = key || "";
  todayInfo.hidden = !html;
}

const infoHead = (title, meta, url) => `<h2>${esc(title)}${url ? ` <span class="toolbar"><a class="small" href="${esc(url)}" target="_blank" rel="noopener">Open on GitHub ↗</a></span>` : ""}</h2>
  ${meta ? `<div class="pad" style="padding-bottom:0"><div class="detail-meta">${meta}</div></div>` : ""}`;

async function openTodayItem(item) {
  const seq = ++todayOpenSeq;
  if (!item) {
    closeDraftEditor();
    showInfo(todayItems.length ? `<div class="caught-up"><b>Nothing selected</b>Pick an item from the queue.</div>` : "", "");
    return;
  }
  if (item.kind === "run") {
    closeDraftEditor();
    return showInfo(runDetailHtml(item), item.key);
  }
  if (PROJECT_ROUTE.slice(3).toLowerCase() !== item.repo.toLowerCase()) {
    closeDraftEditor();
    showInfo(`<div class="empty"><span class="spin"></span>Loading ${esc(item.repo)}…</div>`, "");
    await switchProject(item.repo);
    if (seq !== todayOpenSeq) return;
  }
  if (item.kind === "draft") {
    showInfo("", item.key);
    if (OPEN_JOB !== item.id) {  // reopening the same draft keeps your edits
      OPEN_JOB = item.id;
      $("#draft").dataset.job = "";
    }
    await loadJobs();
    if (seq !== todayOpenSeq) return;
    if (!JOBS.some((j) => j.id === item.id)) showInfo(`<div class="empty">This draft is no longer available. Refresh the queue.</div>`, item.key);
    return;
  }
  closeDraftEditor();
  if (["land", "review", "candidate"].includes(item.kind)) {
    const pr = SNAP?.prs.find((p) => p.number === item.number);
    return showInfo(pr ? prCardHtml(pr)
      : `<div class="empty">PR #${item.number} is not in the latest snapshot. It may have closed. Refresh to check.</div>`, item.key);
  }
  if (item.kind === "decision") return showIssue(item, seq);
  if (item.kind === "running") return showInfo(runningDetailHtml(item), item.key);
}

function runDetailHtml(item) {
  const history = projectUrl(item.repo, (item.id ? "?run=" + item.id : "") + "#projects");
  return `${infoHead(item.title, `${esc(item.repo)} · ${esc(runStates[item.status])} · ${esc(todayTime(item.at))}`)}
    <div class="pad">
      <p>${esc(item.detail || "The run stopped without a recorded reason.")}</p>
      <p class="small muted">${item.status === "missed"
        ? "The dashboard was not running at the scheduled time. Start a pass now to catch up."
        : "Read the run history and the job’s agent log, fix the cause, then start a pass."}</p>
      <div class="detail-actions"><a class="inbox-link" href="${esc(history)}">Open run history</a></div>
    </div>`;
}

function runningDetailHtml(item) {
  const job = JOBS.find((j) => j.id === item.id);
  const status = job ? job.status : item.status;
  return `${infoHead(`#${item.number} ${item.title}`, `${esc(item.repo)} · ${esc(draftKinds[item.type] || "Job")} · started ${esc(todayTime(item.at))}`, item.url)}
    <div class="pad">
      <p>${JOB_PILL[status] ? jobPill({ status }) : esc(status)} The agent is working. The draft appears under <b>Review a draft</b> when it finishes. Nothing is posted until you choose to.</p>
      <div class="detail-actions">${ACTIVE.includes(status) ? `<button type="button" data-cancel="${esc(item.id)}">Cancel run</button>` : ""}</div>
    </div>`;
}

function issueActions(row) {
  const task = stageTask(row);
  const job = task && !["approve", "land"].includes(task) ? latestIssueJob(row.number, task) : null;
  const draft = JOBS.find((j) => j.target === "issue" && j.pr === row.number && j.status === "done");
  const actions = [];
  if (draft) actions.push(`<button type="button" class="primary" data-open="${draft.id}">Open ${esc(draftKinds[draft.type] || "draft").toLowerCase()}</button>`);
  if (row.stage === "design-posted" || task === "implement") actions.push(`<button type="button" data-design="${row.number}">Review design</button>`);
  else if (job && ACTIVE.includes(job.status)) actions.push(jobPill(job));
  else if (taskEligible(row, task) && !draft) actions.push(`<button type="button" class="primary" data-itask="${task}" data-num="${row.number}">${TASK_BTN[task]}</button>`);
  for (const p of SNAP.prs.filter((p) => row.prs.includes(p.number))) actions.push(`<span class="small">PR ${ghLink(p.number, p.url)} ${verdictPill(p)}</span>`);
  return actions.join(" ");
}

async function showIssue(item, seq) {
  const row = SNAP?.issues.rows.find((r) => r.number === item.number);
  if (!row) return showInfo(`<div class="empty">Issue #${item.number} is not in the latest snapshot. It may have closed. Refresh to check.</div>`, item.key);
  const meta = [prioPill(row.priority, row.priorityRank), esc(row.status || "no status"),
    row.assignees.length ? "assigned " + esc(row.assignees.join(", ")) : "unassigned",
    "open " + days(row.createdAgeDays), "quiet " + days(row.updatedAgeDays),
    ...row.flags.map((f) => `<span class="pill warn">${esc(f)}</span>`)].join(" · ");
  showInfo(`${infoHead(`#${row.number} ${row.title}`, meta, row.url)}
    <div class="pad">
      <div class="detail-actions" id="today-issue-actions">${issueActions(row)}</div>
      <div id="today-issue-body" style="margin-top:14px"><div class="note"><span class="spin"></span>Reading the issue from GitHub…</div></div>
    </div>`, item.key);
  try {
    const r = await projectFetch(`/api/issues/${row.number}`, { cache: "no-store" });
    const issue = await r.json();
    if (!r.ok) throw new Error(issue.error || r.statusText);
    if (seq !== todayOpenSeq) return;
    const earlier = issue.commentCount - issue.comments.length;
    $("#today-issue-body").innerHTML = `<div class="md-box">${issue.body ? md(issue.body) : '<div class="note">No description.</div>'}</div>
      ${issue.comments.length ? `<div class="h3" style="margin-top:16px">Latest comments${earlier ? ` <span class="muted">(${earlier} earlier)</span>` : ""}</div>` : ""}
      ${issue.comments.map((c) => `<div class="quote"><span class="who">${esc(c.by)}</span> <span class="when">· ${esc(todayTime(c.at))} ·
        <a href="${esc(c.url)}" target="_blank" rel="noopener">open</a></span>${md(c.body)}</div>`).join("")}`;
  } catch (error) {
    if (seq === todayOpenSeq) $("#today-issue-body").innerHTML = `<div class="note">Could not read the issue: ${esc(error.message)}</div>`;
  }
}

async function updateInbox() {
  clearTimeout(inboxPoll);
  if (inboxPanel.hidden || inboxLoading) return;
  inboxLoading = true;
  try {
    inboxData = await registry("/api/inbox");
    renderInbox();
    if (!inboxAutoRefresh && !inboxData.refreshing.length && inboxData.projects.some((p) => p.stale)) {
      inboxAutoRefresh = true;
      const { refreshing } = await registry("/api/inbox/refresh", {});
      inboxData.refreshing = refreshing;
      renderInbox();
    }
  } catch (error) {
    $("#inbox-status").textContent = "Could not load the queue: " + error.message;
  } finally {
    inboxLoading = false;
    const busy = inboxData?.refreshing.length || inboxData?.running.length;
    inboxPoll = setTimeout(updateInbox, busy ? 3000 : 15000);
  }
}

async function refreshAll() {
  inboxAutoRefresh = true;
  inboxRefresh.disabled = true;
  $("#inbox-status").textContent = "Starting refresh…";
  try {
    const result = await registry("/api/inbox/refresh", {});
    if (inboxData) inboxData.refreshing = result.refreshing;
    updateInbox();
  } catch (error) {
    inboxRefresh.disabled = false;
    $("#inbox-status").textContent = error.message;
  }
}

// Returning to Today re-opens the selection: another tab may have switched the repository meanwhile.
window.openInbox = () => {
  todayInfo.dataset.key = "";
  if (inboxData) renderInbox();
  updateInbox();
};
let todayChangeTimer;
window.todayChanged = () => {
  clearTimeout(todayChangeTimer);
  todayChangeTimer = setTimeout(() => { todayInfo.dataset.key = ""; updateInbox(); }, 800);
};
inboxRepo.onchange = () => {
  store.set("triage-inbox-repo", inboxRepo.value);
  renderInbox();
};
inboxRefresh.onclick = refreshAll;
for (const box of [todayList, $("#today-landing")]) {
  box.addEventListener("click", (event) => {
    const row = event.target.closest(".q-row, .land-card");
    if (row) selectToday(row.dataset.key, false);
  });
}

document.addEventListener("keydown", (event) => {
  if (inboxPanel.hidden || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest("input, textarea, select, [contenteditable]")) return;
  const index = todayItems.findIndex((item) => item.key === todaySelected);
  if (event.key === "j" || event.key === "ArrowDown") {
    event.preventDefault();
    const next = todayItems[Math.min(index + 1, todayItems.length - 1)];
    if (next) selectToday(next.key, true, 150);
  } else if (event.key === "k" || event.key === "ArrowUp") {
    event.preventDefault();
    const prev = todayItems[Math.max(index - 1, 0)];
    if (prev) selectToday(prev.key, true, 150);
  } else if (event.key === "o") {
    const item = todayItems[index];
    if (item?.url) window.open(item.url, "_blank", "noopener");
  } else if (event.key === "r") {
    refreshAll();
  }
});

// Keep the sticky queue below the sticky header, whatever height the header wraps to.
const topBar = document.querySelector(".top");
const setTopHeight = () => document.documentElement.style.setProperty("--top-h", topBar.offsetHeight + 16 + "px");
new ResizeObserver(setTopHeight).observe(topBar);
setTopHeight();

if (!inboxPanel.hidden) updateInbox();
