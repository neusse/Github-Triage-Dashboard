// Agent jobs: polling, the Agent runs table, and the draft editor for reviews and issue drafts.

// ------------------------------------------------------------------- work
const draftLink = pageParams.get("draft");
let JOBS = [], CANDS = [], CFG = {}, ICFG = {}, VIEWER = "",
    OPEN_JOB = /^[a-f0-9]{12}$/.test(draftLink || "") ? draftLink : null, POLL = null;
const ACTIVE = ["queued", "preparing", "running", "gating"];
const JOB_PILL = { queued: ["", "queued"], preparing: ["info", "preparing"], running: ["info", "working"], gating: ["info", "running gate"],
  done: ["ok", "draft ready"], posted: ["ok", "posted"], failed: ["bad", "failed"],
  cancelled: ["", "cancelled"], interrupted: ["warn", "interrupted"], stopped: ["warn", "stopped: blocked"] };
const api = async (path, body) => {
  const r = await projectFetch(path, { method: "POST", headers: { "X-Triage": "1", "X-Triage-Repo": SNAP?.repo || "", "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  if (path !== "/api/markdown") window.todayChanged?.();  // a confirmed write may change what needs you
  return j;
};
const dur = (a, b) => {
  if (!a) return "";
  const s = ((b ? new Date(b) : Date.now()) - new Date(a)) / 1000;
  return s < 90 ? Math.round(s) + "s" : s < 5400 ? Math.round(s / 60) + " min" : s < 129600 ? Math.round(s / 3600) + " h" : Math.round(s / 86400) + " d";
};

async function loadJobs() {
  const route = PROJECT_ROUTE;
  try {
    const query = OPEN_JOB ? "?include=" + encodeURIComponent(OPEN_JOB) : "";
    const response = await projectFetch("/api/jobs" + query, { cache: "no-store" });
    const r = await response.json().catch(() => ({}));
    if (route !== PROJECT_ROUTE) return;
    // While a worker restarts the registry answers with an error; keep the last good job list.
    if (!response.ok || !Array.isArray(r.jobs)) throw new Error(r.error || response.statusText);
    if (SNAP && r.repo !== SNAP.repo) await load();
    JOBS = r.jobs; CANDS = r.candidates; CFG = r.config; ICFG = r.implConfig || {}; VIEWER = r.viewer || "";
    // The page loads its code once; when the dashboard is updated, reload so no stale buttons stay on screen.
    if (window.UI_VERSION === undefined) window.UI_VERSION = r.uiVersion;
    else if (r.uiVersion && r.uiVersion !== window.UI_VERSION) {
      const editing = !$("#draft").hidden && $("#draft").querySelector("textarea:not([readonly])");
      if (!editing) { location.reload(); return; }
      showErr("The dashboard was updated. Save or copy your draft, then reload the page.");
    }
    renderWork();
    // The server refreshes after its own GitHub writes and every few minutes; pick up the new snapshot.
    if (r.snapshotAt && r.snapshotAt !== SNAP?.generatedAt) { await load(); }
    else if (SNAP) render(SNAP);  // refresh "Draft review" buttons in the queue
  } catch (e) { $("#runs").innerHTML = `<tr><td class="empty">Could not load jobs: ${esc(e.message)}</td></tr>`; }
  const active = JOBS.some((j) => ACTIVE.includes(j.status));
  clearTimeout(POLL);
  POLL = setTimeout(loadJobs, active ? 4000 : 30000);
}

function latestJobFor(n, head) { return JOBS.find((j) => j.pr === n && j.head === head); }

const TASK_WORD = { review: "review", triage: "triage", scope: "scope", design: "design", implement: "implement" };
const TASK_BTN = { triage: "Draft triage", scope: "Draft scope", design: "Draft design", approve: "Approve design", land: "Land", implement: "Implement" };
let STAGE = store.get("triage-stage") || "all";

const jobPill = (j) => `<span class="pill ${JOB_PILL[j.status][0]}">${ACTIVE.includes(j.status) && j.status !== "queued" ? '<span class="spin"></span>' : ""}${JOB_PILL[j.status][1]}</span>`;
const kindPill = (k) => k ? `<span class="pill">${esc(k)}</span>` : "";
function latestIssueJob(n, type) { return JOBS.find((j) => j.target === "issue" && j.pr === n && (!type || j.type === type)); }

function renderWork() {
  // Each repository picks its own agent (Projects → Default agent); say which one will run.
  $("#agent-line").innerHTML = CFG.agent ? `Agent: <b>${esc(agentName(CFG.agent))}</b> · <a href="#projects">change</a>` : "";
  const active = JOBS.filter((j) => ACTIVE.includes(j.status)).length;
  const drafts = JOBS.filter((j) => j.status === "done").length;
  setBadge("#b-work", active ? `${active} running` : drafts ? `${drafts} draft${drafts > 1 ? "s" : ""}` : "",
    active ? "warn" : drafts ? "ok" : "");
  // Match the server: only a running, drafted, or posted review of this head blocks another; failed ones can retry.
  const blocksReview = (p) => JOBS.some((j) => (j.type || "review") === "review" && j.pr === p.number && j.head === p.head
    && (ACTIVE.includes(j.status) || ["done", "posted"].includes(j.status)));
  const waiting = (SNAP ? SNAP.prs : []).filter((p) => CANDS.includes(p.number) && !blocksReview(p));
  $("#rv-all").textContent = waiting.length ? `Draft reviews for ${waiting.length} waiting PR${waiting.length > 1 ? "s" : ""}` : "No PRs waiting on a review";
  $("#rv-all").disabled = !waiting.length;
  renderIssues();

  // Runs
  $("#runs").innerHTML = JOBS.length ? `<tr><th>Item</th><th>Task</th><th>At</th><th>Status</th><th>Started</th><th>Took</th><th>Cost</th><th>Result</th><th></th></tr>` +
    JOBS.map((j) => `<tr>
      <td><span class="mono">${ghLink(j.pr, j.url)}</span><div class="small muted">${esc(j.title.slice(0, 48))}</div></td>
      <td><span class="pill">${esc(TASK_WORD[j.type || "review"])}</span>${j.agent ? `<div class="small muted">${esc(agentName(j.agent))}</div>` : ""}</td>
      <td class="mono small">${j.head ? j.head.slice(0, 9) : ""}</td>
      <td>${jobPill(j)}</td>
      <td class="small">${j.started ? ago(j.started) : ago(j.created)}</td>
      <td class="small mono">${dur(j.started, j.finished)}</td>
      <td class="small mono">${j.costUsd != null ? "$" + j.costUsd.toFixed(2) : ""}</td>
      <td class="small">${j.decision ? `<span class="pill ${j.decision === "COMMENT" ? "info" : "bad"}">${j.decision === "COMMENT" ? "comment" : "request changes"}</span> ` : ""}${esc(j.summary || j.error || "")}
        ${j.posted ? `<div><a href="${esc(j.posted.url)}" target="_blank" rel="noopener">posted ${ago(j.posted.at)}</a> · ${esc(j.posted.actions.join(", "))}</div>` : ""}</td>
      <td style="white-space:nowrap">${["done", "posted", "stopped"].includes(j.status) ? `<button class="small" data-open="${j.id}">${j.status === "done" ? "Open draft" : j.status === "stopped" ? "Read why" : "View"}</button>` : ""}
        ${ACTIVE.includes(j.status) ? `<button class="small" data-cancel="${j.id}">Cancel</button>` : `<button class="small" data-dismiss="${j.id}" title="Hide from this list">✕</button>`}</td>
    </tr>`).join("") : `<tr><td class="empty">No runs yet.</td></tr>`;
  if (OPEN_JOB) renderDraft(JOBS.find((j) => j.id === OPEN_JOB));
}

const stageTask = (r) => SNAP?.issues.stages.find((s) => s.key === r.stage)?.task || null;
function taskEligible(r, task) {
  const mine = !r.assignees.length || r.assignees.some(authoredByUs);
  return Boolean(task) && !["approve", "land"].includes(task)
    && !(["design", "implement"].includes(task) && !mine)
    && !(task === "implement" && (!r.designApproved || r.prs.length));
}

async function startTask(task, nums) {
  if (!nums.length) return showErr("Nothing eligible to run.");
  try {
    const r = await api("/api/jobs", { task, issues: nums });
    reportStarted(r, task);
    await loadJobs();
  } catch (e) { showErr(`Could not start ${task}: ${e.message}`); }
}

function renderDraft(j) {
  const el = $("#draft");
  if (!j) { el.hidden = true; OPEN_JOB = null; return; }
  if (el.dataset.job === j.id && el.dataset.status === j.status && !el.hidden) return;  // keep edits
  el.dataset.job = j.id; el.dataset.status = j.status; el.hidden = false;
  if (j.type === "implement") return renderImpl(j, el);
  const posted = j.status === "posted", issue = j.target === "issue", type = j.type || "review";
  const title = { review: "review", triage: "triage", scope: "scope recommendation", design: "design proposal" }[type];
  const postedNote = posted ? `<div class="note" style="margin-top:8px">Posted ${ago(j.posted.at)} by ${esc(j.posted.by)}: ${esc(j.posted.actions.join(", "))}. <a href="${esc(j.posted.url)}" target="_blank" rel="noopener">Open on GitHub</a></div>` : "";
  const waiting = statusLabel("waiting-on-author");
  const designReview = statusLabel("design-review");
  const decisionLabel = specialLabel("maintainer_decision");
  const claimLabel = specialLabel("claimed");
  let controls = "";
  if (!posted && !issue) controls = `
      <label>Decision <select id="dr-decision">
        <option value="COMMENT" ${j.decision === "COMMENT" ? "selected" : ""}>Comment (no blocking findings)</option>
        <option value="REQUEST_CHANGES" ${j.decision === "REQUEST_CHANGES" ? "selected" : ""}>Request changes (blocking findings)</option></select></label>
      ${waiting ? `<label class="small"><input type="checkbox" id="dr-label" checked> on Request changes, set <code>${esc(waiting)}</code></label>` : ""}`;
  if (!posted && type === "triage") controls = `
      <label class="small">Add labels <input id="dr-add" size="34" value="${esc((j.labelsAdd || []).join(", "))}"></label>
      <label class="small">Remove labels <input id="dr-rem" size="24" value="${esc((j.labelsRemove || []).join(", "))}"></label>`;
  if (!posted && type === "scope") controls = `
      ${j.recommendStatus ? `<label class="small"><input type="checkbox" id="dr-apply"> set <code>${esc(j.recommendStatus)}</code></label>` : ""}
      ${decisionLabel ? `<label class="small"><input type="checkbox" id="dr-decided"> decision made (remove <code>${esc(decisionLabel)}</code>)</label>` : ""}`;
  if (!posted && type === "design") controls = `
      ${designReview ? `<span class="small">sets <code>${esc(designReview)}</code></span>` : ""}
      <label class="small"><input type="checkbox" id="dr-claim" checked> assign me${claimLabel ? ` and add <code>${esc(claimLabel)}</code>` : ""}</label>`;
  const note = issue
    ? `Posting re-checks that #${j.pr} is open and its status has not changed since the draft, then comments under your account${type === "triage" ? " and applies the label changes you confirm" : ""}.`
    : `Posting re-checks that #${j.pr} is still at <code>${j.head.slice(0, 9)}</code>, then submits under your GitHub account. The dashboard posts comments and change requests.`;
  el.innerHTML = `<h2>${posted ? "Posted" : "Draft"} ${title} ${ghLink(j.pr, j.url)} <small>${j.head ? "at <code>" + j.head.slice(0, 9) + "</code> · " : ""}${esc(j.summary || "")}</small>
      <span class="toolbar"><button class="small" id="dr-close">Close</button></span></h2>
    <div class="pad">
      ${mdEditor(j.body, posted)}
      ${posted ? postedNote : `<div class="draft-bar">${controls}<span style="flex:1"></span>
        <button id="dr-copy">Copy</button><button class="primary" id="dr-post">Post to GitHub</button></div>
      <div class="note" style="margin-top:8px">${note}</div>`}
    </div>`;
  $("#dr-close").onclick = () => { OPEN_JOB = null; el.hidden = true; };
  wireEditor(el);
  if (posted) return;
  $("#dr-copy").onclick = () => navigator.clipboard.writeText($("#dr-body").value);
  $("#dr-post").onclick = async () => {
    const body = $("#dr-body").value;
    let payload, what;
    const list = (id) => $(id).value.split(",").map((s) => s.trim()).filter(Boolean);
    if (!issue) {
      const decision = $("#dr-decision").value, setLabel = !!$("#dr-label")?.checked;
      payload = { decision, body, setLabel };
      what = (decision === "COMMENT" ? "a Comment review" : "a Request changes review" + (setLabel ? " and set " + waiting : "")) + ` on PR #${j.pr} (head ${j.head.slice(0, 9)})`;
    } else {
      const opts = type === "triage" ? { labelsAdd: list("#dr-add"), labelsRemove: list("#dr-rem") }
        : type === "scope" ? { applyStatus: !!$("#dr-apply")?.checked, decisionMade: !!$("#dr-decided")?.checked }
        : { claim: $("#dr-claim").checked };
      payload = { body, opts };
      const parts = [body.trim() ? "a comment" : null,
        opts.labelsAdd && opts.labelsAdd.length ? "add " + opts.labelsAdd.join(", ") : null,
        opts.labelsRemove && opts.labelsRemove.length ? "remove " + opts.labelsRemove.join(", ") : null,
        opts.applyStatus ? "status → " + j.recommendStatus : null, opts.decisionMade ? "remove " + decisionLabel : null,
        type === "design" && body.trim() && designReview ? "status → " + designReview : null,
        opts.claim ? "assign you" + (claimLabel ? " and add " + claimLabel : "") : null].filter(Boolean);
      what = `${parts.join("; ")} on issue #${j.pr}`;
    }
    if (!confirm(`Post ${what} under your GitHub account?`)) return;
    const b = $("#dr-post"); b.disabled = true; b.textContent = "Posting…";
    try { await api(`/api/jobs/${j.id}/post`, payload); showErr(""); await loadJobs(); }
    catch (e) { showErr("Post failed: " + e.message); b.disabled = false; b.textContent = "Post to GitHub"; }
  };
}
