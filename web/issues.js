// The Issues view: pipeline stages, filters, and each issue's next action.

const STAGE_NOTES = {
  triage: "Draft a classification and suggest changes using existing GitHub labels.",
  scope: "Draft a recommendation for the maintainer's scope decision.",
  "design-needed": "Draft a design proposal for the issue.",
  "design-posted": "Select Review design on an issue to open the proposal and its GitHub discussion.",
  "design-changes": "Draft a revision to the proposal.",
  approved: "Read the approved design to start implementation.",
  implementing: "The issue is in progress.",
  "in-review": "The linked PR or issue is waiting for review.",
  "ready-to-merge": "A linked PR passes the configured gates.",
  "ready-for-human": "This issue is reserved for human implementation.",
  blocked: "Waiting on another item.",
  excluded: "These issues match this project's title exclusion pattern. Refresh to pick up changes made on GitHub.",
  info: "Waiting for more information.",
};

// The next action for one issue, from its pipeline stage.
function issueAction(r) {
  const task = stageTask(r);
  const job = ["approve", "land"].includes(task) ? null : latestIssueJob(r.number, task);
  const ok = taskEligible(r, task);
  const draft = JOBS.find((j) => j.target === "issue" && j.pr === r.number && j.status === "done");
  // A draft for this stage's task is the next step. An older draft (the issue moved on since) stays reachable
  // without hiding the stage's own action, such as Review design.
  const current = draft && draft.type === task;
  const stageAction = current ? `<button type="button" class="small primary" data-open="${draft.id}">Open draft</button>`
    : task === "land"
    ? SNAP.prs.filter((p) => r.prs.includes(p.number) && ["ready", "needs-auth"].includes(p.verdict)).map((p) => `${ghLink(p.number, p.url)} ${landBtn(p)}`).join(" ")
    : r.stage === "design-posted" || task === "implement"
    ? `<button type="button" class="small ${r.stage === "design-posted" || ok ? "primary" : ""}" data-design="${r.number}">Review design</button>`
    : ok && !(job && ACTIVE.includes(job.status)) ? `<button type="button" class="small" data-itask="${task}" data-num="${r.number}">${TASK_BTN[task]}</button>` : "";
  const older = draft && !current ? `<button type="button" class="small" data-open="${draft.id}">Open ${esc(TASK_WORD[draft.type] || "")} draft</button>` : "";
  return { task, ok, job, html: (job && !current ? jobPill(job) + " " : "") + [stageAction, older].filter(Boolean).join(" ") };
}

function renderIssues() {
  if (!SNAP) return;
  const stages = SNAP.issues.stages;
  if (STAGE !== "all" && !stages.some((st) => st.key === STAGE)) STAGE = "all";
  $("#stage-chips").innerHTML = `<button data-stage="all" aria-pressed="${STAGE === "all"}">All ${SNAP.issues.rows.length}</button>` +
    stages.map((st) => `${["approved", "tracker"].includes(st.key) ? '<span class="arrow">│</span>' : '<span class="arrow">›</span>'}<button data-stage="${st.key}" class="${st.count ? "" : "zero"}" aria-pressed="${st.key === STAGE}">${esc(st.label)} ${st.count}</button>`).join("");
  const stage = stages.find((st) => st.key === STAGE);
  const task = stage?.task;
  $("#ip-note").textContent = stage ? (STAGE === "ready" ? (task === "design" ? "Draft a design before starting implementation." : "Ready for a contributor.") : STAGE_NOTES[STAGE] || "") : "";

  const pr = $("#f-prio").value, ar = $("#f-area").value,
    fl = $("#f-flag").checked, tx = $("#f-text").value.trim().toLowerCase().replace(/^#/, "");
  // The snapshot lists issues by configured priority, kind, and age.
  const rows = SNAP.issues.rows.filter((i) => (STAGE === "all" || i.stage === STAGE) &&
    (!pr || (i.priority || "(none)") === pr) &&
    (!ar || (i.areas.length ? i.areas : ["(none)"]).includes(ar)) && (!fl || i.flags.length) &&
    (!tx || i.title.toLowerCase().includes(tx) || String(i.number) === tx));
  $("#issuecount").textContent = `${rows.length} of ${SNAP.issues.rows.length}`;

  // Batch drafting applies to the selected stage only.
  const batch = stage && task && !["approve", "land", "implement"].includes(task);
  const eligible = batch ? rows.filter((r) => taskEligible(r, task)) : [];
  $("#ip-tools").innerHTML = eligible.length
    ? `<button type="button" id="ip-selected">${TASK_BTN[task]}: selected</button><button type="button" id="ip-next">${TASK_BTN[task]}: next 3</button><button type="button" class="primary" id="ip-all">${TASK_BTN[task]}: all ${eligible.length}</button>` : "";
  const checked = new Set([...document.querySelectorAll("#issues input:checked")].map((c) => c.value));
  $("#issues").innerHTML = `<tr><th>${eligible.length ? "" : ""}</th><th>#</th><th>Priority</th><th>Title</th><th>Stage</th><th>Assignees</th><th>Quiet</th><th>Next action</th></tr>` +
    (rows.length ? rows.map((i) => {
      const a = issueAction(i);
      const pick = batch && a.ok ? `<input type="checkbox" value="${i.number}" aria-label="Select #${i.number}" ${checked.has(String(i.number)) ? "checked" : ""} ${a.job && ACTIVE.includes(a.job.status) ? "disabled" : ""}>` : "";
      return `<tr>
      <td>${pick}</td>
      <td class="mono">${ghLink(i.number, i.url)}</td><td>${prioPill(i.priority, i.priorityRank)}</td>
      <td class="title-cell">${esc(i.title)}<div class="small muted">${kindPill(i.kind)} ${i.areas.map(esc).join(" ")}${i.tracker ? " · tracker" : ""}${i.prs.length ? " · PR " + i.prs.map((n) => "#" + n).join(", ") : ""}${i.comments ? " · " + i.comments + " comments" : ""}
        ${i.flags.map((f) => `<span class="pill warn">${esc(f)}</span>`).join(" ")}</div></td>
      <td class="small">${esc(stages.find((st) => st.key === i.stage)?.label || i.status || "none")}</td>
      <td class="small">${esc(i.assignees.join(", ") || "–")}</td>
      <td class="small mono">${days(i.updatedAgeDays)}</td>
      <td class="issue-action">${a.html}</td>
    </tr>`;
    }).join("") : `<tr><td colspan="8" class="empty">No issues match.</td></tr>`);

  if (!eligible.length) return;
  const run = (nums) => startTask(task, nums);
  $("#ip-selected").onclick = () => { const n = [...document.querySelectorAll("#issues input:checked")].map((c) => +c.value); n.length ? run(n) : showErr("Select at least one issue first."); };
  $("#ip-next").onclick = () => run(eligible.filter((r) => !latestIssueJob(r.number, task)).slice(0, 3).map((r) => r.number));
  $("#ip-all").onclick = () => { if (confirm(`Draft ${task} for all ${eligible.length} issue(s) in "${stage.label}"? They run one at a time, ${CFG.agent === "claude" ? `up to $${CFG.max_budget_usd} each` : "using Codex"}. Nothing is posted.`)) run(eligible.map((r) => r.number)); };
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("#stage-chips button");
  if (b) { STAGE = b.dataset.stage; store.set("triage-stage", STAGE); renderIssues(); }
});
["#f-prio", "#f-area", "#f-flag"].forEach((s) => $(s).addEventListener("change", renderIssues));
$("#f-text").addEventListener("input", renderIssues);
