// Renders one repository's snapshot: Overview, PR queue, alerts, CI, and branch rules.

function nextStep(p) {
  if (p.gates.selection?.ok === false) return { text: p.gates.selection.text };
  if (!p.gates.base.ok) return { text: `Check the PR’s target branch. This queue lands into ${SNAP.baseBranch}.` };
  if (prBranchState(p) === "conflict") return { text: `Resolve conflicts with ${p.base} on GitHub or update the PR branch locally. Recheck the queue after pushing the resolution.` };
  if (prBranchState(p) === "unknown") return { text: "Recheck the queue once GitHub has calculated mergeability." };
  if (prBranchState(p) === "behind") return { text: canUpdateBranch(p) ?
    `Update the PR branch onto ${p.base}, then check the new commit.` : `Update the PR branch on GitHub with an account that can write to it.` };
  if (p.verdict === "ready" || p.verdict === "needs-auth") {
    const text = p.verdict === "ready" ? "The configured gates pass. The author has standing authorization."
      : "The configured gates pass. Confirm the current commit before merging.";
    return { text, cmd: `gh pr merge ${p.number} --repo ${SNAP.repo} --${SNAP.rules.merge_method} --match-head-commit ${p.head}` };
  }
  return { text: p.blockers[0] || "Check the pull request on GitHub.",
    cmd: `gh pr view ${p.number} --repo ${SNAP.repo} --web` };
}

function prActions(p, showHelp = true) {
  const state = prBranchState(p);
  const link = (label, suffix = "") => `<a href="${esc(p.url + suffix)}" target="_blank" rel="noopener">${label}</a>`;
  const ready = p.verdict === "ready" || p.verdict === "needs-auth";
  const review = p.gates.base.ok && state === "current" && CANDS.includes(p.number);
  const actions = [
    selectBtn(p, p === SNAP.prs[0]),
    ready ? landBtn(p) : "",
    p.gates.base.ok && state === "conflict" ? link("Resolve conflicts", "/conflicts") : "",
    fixBtns(p),
    link(p.gates.base.ok ? "Open PR" : "Open PR to check base"),
    link("Review files", "/files"),
    !p.gates.checks.ok ? link("View checks", "/checks") : "",
    review ? `<button type="button" class="small" data-review="${p.number}">Draft review</button>` : "",
  ];
  const note = p.gates.base.ok && state === "conflict"
    ? `If the GitHub editor is unavailable, resolve and push on the PR branch, then recheck the queue.
        <a href="https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/resolving-a-merge-conflict-using-the-command-line" target="_blank" rel="noopener">Local instructions</a>`
    : (!p.gates.base.ok || state === "behind" || state === "unknown") ? esc(nextStep(p).text) : "";
  return `<div class="pr-actions">${actions.filter(Boolean).join(" ")}${state === "unknown" ? '<button type="button" class="small" data-pr-recheck>Recheck</button>' : ""}</div>
    ${showHelp && note ? `<div class="small muted pr-action-note">${note}</div>` : ""}`;
}

function prCardHtml(p) {
  const ns = nextStep(p);
  return `
      <div class="cand-head"><span class="num">${ghLink(p.number, p.url)}</span><span class="ttl">${esc(p.title)}</span>${verdictPill(p, true)}</div>
      <div class="cand-meta">by <b>${esc(p.author)}</b>${p.maintainerAuthor ? ' <span class="pill info">maintainer</span>' : ""}
        · ${esc(p.size)} · ${p.commits} commits · head <code>${p.head.slice(0, 9)}</code>
        ${p.closes.length ? "· closes " + p.closes.map((n) => "#" + n).join(", ") : "· no closing issue"}
        · status <b>${esc((p.status || "none"))}</b> for ${days(p.statusAgeDays)} · next actor: <b>${esc(p.nextActor)}</b></div>
      <div class="cand-body">
        <div><div class="h3">Merge gate on the exact head</div><div class="checklist">
          ${Object.entries(p.gates).map(([k, g]) => `<div class="check ${g.ok ? "ok" : "no"}"><span class="ic">${g.ok ? "✓" : "✗"}</span><span class="nm">${esc(GATE_NAMES[k])}</span><span class="tx">${esc(g.text)}</span></div>`).join("")}
        </div>
        ${p.lastReview ? `<div class="small muted" style="margin-top:10px">Last maintainer review: ${esc(p.lastReview.by)} (${esc(p.lastReview.state.toLowerCase())}) on <code>${esc(p.lastReview.commit)}</code>, ${ago(p.lastReview.at)}${p.lastReview.onHead ? ", this head" : ", an older head"}.</div>` : `<div class="small muted" style="margin-top:10px">No maintainer review yet.</div>`}
        </div>
        <div><div class="h3">What it needs</div>
          ${p.blockers.length ? `<ul class="blk">${p.blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : `<div>Nothing: every gate passes.</div>`}
          ${p.mismatch.map((m) => `<div style="margin-top:6px"><span class="pill warn">${esc(m)}</span></div>`).join("")}
          <div class="h3" style="margin-top:14px">Next step</div><div>${esc(ns.text)}</div>
          ${ns.cmd ? `<div class="cmd mono">${esc(ns.cmd)}</div>` : ""}
          <div style="margin-top:8px">${prActions(p, false)}</div>
        </div>
      </div>`;
}

function render(s) {
  if (SNAP && SNAP.repo !== s.repo) {
    BASE = null;
    OPEN_JOB = null;
    JOBS = [];
    CANDS = [];
    $("#draft").hidden = true;
  }
  const snapshotChanged = SNAP?.file !== s.file || SNAP?.repo !== s.repo;
  SNAP = s;
  if (snapshotChanged) setTimeout(() => window.todaySnapshotChanged?.());  // after this render finishes
  if (!$("#p-overview").hidden && pinnedState.repo !== s.repo) loadPinnedIssues();
  for (const [number, update] of branchUpdates) {
    if (!s.prs.some((p) => p.number === number && p.head === update.head) || update.until <= Date.now()) {
      branchUpdates.delete(number);
    }
  }
  $("#repo").innerHTML = `<a href="https://github.com/${esc(s.repo)}" target="_blank" rel="noopener">${esc(s.repo)}</a>`;
  $("#mainsha").innerHTML = s.main.sha
    ? `${esc(s.baseBranch)} <code>${esc(s.main.sha.slice(0, 9))}</code> · ${esc(((m) => m.length > 72 ? m.slice(0, 71).trimEnd() + "…" : m)(s.main.msg.split("\n")[0]))}`
    : "No commits yet";
  $("#ci-heading").textContent = s.baseBranch ? `Workflow runs on ${s.baseBranch}` : "Workflow runs";
  const reportsTab = $('[data-tab="reports"]');
  reportsTab.hidden = !s.workflow.reportsEnabled;
  if (reportsTab.getAttribute("aria-selected") === "true") {
    if (reportsTab.hidden) showTab("overview");
    else loadReports();
  }
  updateStamp();

  const prs = s.prs, iss = s.issues.rows;
  const cnt = (k) => prs.filter((p) => p.verdict === k).length;
  const landable = cnt("ready") + cnt("needs-auth");
  const highestPriority = iss.filter((i) => i.priorityRank === 0).length;
  const dec = iss.filter((i) => i.decision);
  const ciMain = (s.ci.main || [])[0];
  const ciBad = s.ci.error || (ciMain && ciMain.conclusion && ciMain.conclusion !== "success");

  // Tab badges
  setBadge("#b-prs", prs.length, landable ? "ok" : "");
  setBadge("#b-issues", iss.length, highestPriority ? "bad" : "");
  setBadge("#b-alerts", s.alerts.length, s.alerts.length ? "warn" : "ok");
  setBadge("#b-ci", s.ci.error ? "blocked" : ciMain ? humanize(ciMain.conclusion || ciMain.status) : "n/a", ciBad ? "bad" : "ok");

  // Stats
  const order = ["ready", "needs-auth", "refresh", "review", "author", "parked"];
  const stack = order.map((k) => [k, cnt(k)]).filter(([, n]) => n);
  const unownedUrgent = iss.filter((i) => [0, 1].includes(i.priorityRank) && i.statusRole === "ready-for-work" && !i.assignees.length).length;
  $("#stats").innerHTML = [
    `<button class="stat ${landable ? "ok" : ""}" data-go="prs"><div class="big">${landable}</div><div class="lbl">PRs landable now</div>
      <div class="sub">${cnt("refresh")} need a branch update · ${cnt("review")} need attention</div></button>`,
    `<button class="stat" data-go="prs"><div class="big">${prs.length}</div><div class="lbl">Open pull requests</div>
      <div class="stack">${stack.map(([k, n]) => `<span style="width:${(n / prs.length) * 100}%;background:${VERDICT[k][2]}"></span>`).join("")}</div>
      <div class="legend">${stack.map(([k, n]) => `<span><i style="background:${VERDICT[k][2]}"></i>${n} ${esc(VERDICT[k][1].toLowerCase())}</span>`).join("")}</div></button>`,
    `<button class="stat ${highestPriority ? "bad" : ""}" data-go="issues"><div class="big">${iss.length}</div><div class="lbl">Open issues</div>
      <div class="sub">${s.workflow.issuesEnabled ? `${unownedUrgent} urgent and unassigned` : "Issues disabled on GitHub"}</div></button>`,
    `<button class="stat ${dec.length ? "warn" : ""}" data-go="inbox"><div class="big">${dec.length}</div><div class="lbl">Maintainer decisions pending</div>
      <div class="sub">oldest open ${days(Math.max(0, ...dec.map((i) => i.createdAgeDays || 0)))}</div></button>`,
    `<button class="stat ${s.alerts.length ? "warn" : "ok"}" data-go="alerts"><div class="big">${s.alerts.length}</div><div class="lbl">Alerts</div>
      <div class="sub">${[...new Set(s.alerts.map((a) => a.text.replace(/#?\d+/g, "N").replace(/\d+d/, "Nd")))].length} kinds</div></button>`,
    `<button class="stat ${ciBad ? "bad" : "ok"}" data-go="ci"><div class="big word">${esc(s.ci.error ? "Blocked" : ciMain ? humanize(ciMain.conclusion || ciMain.status) : "No runs")}</div><div class="lbl">Latest workflow run</div>
      <div class="sub">${ciMain ? ago(ciMain.createdAt) + " · " : ""}${s.ci.startupFailures || 0} runs failed to start recently</div></button>`,
  ].join("");
  document.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => showTab(b.dataset.go));

  // Top candidate
  const first = prs[0];
  const top = first?.gates.selection?.ok === false ? null : first;
  $("#candidate").innerHTML = top
    ? `<h2>Top candidate to land <small>${top.gates.selection ? "selected on GitHub" : "first in the suggested landing order"}</small></h2>${prCardHtml(top)}`
    : `<h2>Top candidate</h2><div class="empty">${esc(first?.gates.selection?.text || "No open pull requests.")}
        ${first && selectBtn(first) ? `<div style="margin-top:8px">${ghLink(first.number, first.url)} ${esc(first.title)} ${selectBtn(first, true)}</div>` : ""}</div>`;

  // Up next
  $("#upnext").innerHTML = prs.length > (top ? 1 : 0) ? prs.slice(top ? 1 : 0).map((p, i) => `
    <div class="upnext-row" style="cursor:pointer" data-go="prs"><span class="mono muted">${i + (top ? 2 : 1)}.</span><span class="mono">${ghLink(p.number, p.url)}</span>
      <span>${esc(p.title)}<div class="small muted">${esc(p.author)} · ${esc(p.blockers[0] || "no blockers")}${p.blockers.length > 1 ? ` (+${p.blockers.length - 1} more)` : ""}</div></span>
      ${verdictPill(p)}</div>`).join("") : `<div class="empty">Nothing else in the queue.</div>`;
  document.querySelectorAll("#upnext [data-go]").forEach((r) => r.onclick = (e) => { if (e.target.tagName !== "A") showTab("prs"); });

  // PR queue
  $("#prs").innerHTML = `<tr><th>#</th><th>Title</th><th>Verdict</th><th>Gates (exact head)</th><th>What blocks it</th><th>Next action</th></tr>` +
    (prs.length ? prs.map((p, idx) => `<tr>
      <td class="mono">${idx + 1}. ${ghLink(p.number, p.url)}</td>
      <td class="title-cell">${esc(p.title)}<div class="small muted">${esc(p.author)}${p.maintainerAuthor ? ' <span class="pill info">maint</span>' : ""} · ${esc(p.size)} · ${p.commits} commits · head <code>${p.head.slice(0, 9)}</code>${p.closes.length ? " · closes " + p.closes.map((n) => "#" + n).join(", ") : ""}${p.autoMerge ? ' · <span class="pill info">auto-merge armed</span>' : ""}</div>${p.labels.length ? `<div class="small muted">${p.labels.map(esc).join(" · ")}</div>` : ""}</td>
      <td>${verdictPill(p)}${CHG && CHG.touchedPrs.includes(p.number) ? ' <span class="pill warn" title="Changed since your baseline; see Activity">changed</span>' : ""}
        ${latestJobFor(p.number, p.head) ? " " + jobPill(latestJobFor(p.number, p.head)) : ""}
        <div class="small muted">${[p.nextActor === "—" ? "" : esc(p.nextActor), p.status ? esc(p.status) + " " + days(p.statusAgeDays) : ""].filter(Boolean).join(" · ")}</div></td>
      <td><div class="gates">${Object.entries(p.gates).map(([k, g]) => `<span class="gate ${g.ok ? "ok" : "no"}">${g.ok ? "✓" : "✗"} ${esc(GATE_NAMES[k])}: ${esc(g.text)}</span>`).join("")}</div>
        ${p.lastReview ? `<div class="small muted" style="margin-top:4px">last review: ${esc(p.lastReview.by)} ${esc(p.lastReview.state.toLowerCase())} @<code>${esc(p.lastReview.commit)}</code> ${ago(p.lastReview.at)}</div>` : ""}</td>
      <td>${p.blockers.length ? `<ul class="blk">${p.blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : '<span class="muted small">none</span>'}
        ${p.mismatch.map((m) => `<div><span class="pill warn">${esc(m)}</span></div>`).join("")}</td>
      <td>${prActions(p)}</td>
    </tr>`).join("") : '<tr><td colspan="6" class="empty">No open pull requests.</td></tr>');

  // Alerts
  $("#alerts").innerHTML = s.alerts.length ? s.alerts.map((a) =>
    `<div class="row-item"><span class="pill ${a.kind === "ci" ? "bad" : "warn"}">${esc(a.kind)}</span>${a.number ? ghLink(a.number, a.url) : `<a href="${esc(a.url)}" target="_blank" rel="noopener">${a.kind === "ci" ? "actions" : "list"}</a>`}<span>${esc(a.text)}</span></div>`).join("")
    : `<div class="empty">No alerts.</div>`;

  // Issues
  const fill = (sel, values) => {
    const el = $(sel), cur = el.value, first = el.options[0].outerHTML;
    el.innerHTML = first + values.map((x) => `<option ${x === cur ? "selected" : ""}>${esc(x)}</option>`).join("");
  };
  fill("#f-prio", Object.keys(s.issues.byPriority));
  fill("#f-area", Object.keys(s.issues.byArea));
  renderIssues();

  // CI + rules
  $("#ci").innerHTML = s.ci.error ? `<div class="pill bad">BLOCKED: ${esc(s.ci.error)}</div>` :
    `<table>${(s.ci.main || []).map((x) => `<tr><td>${esc(x.workflowName)}</td><td><span class="pill ${x.conclusion === "success" ? "ok" : x.conclusion ? "bad" : "info"}">${esc(humanize(x.conclusion || x.status))}</span></td><td class="mono">${esc(x.headSha.slice(0, 9))}</td><td class="small muted">${esc(x.event)}</td><td class="small"><a href="${esc(x.url)}" target="_blank" rel="noopener">${ago(x.createdAt)}</a></td></tr>`).join("")}</table>
     <div class="small muted" style="margin-top:8px">Last 30 runs on all branches: ${s.ci.recentFailures} failed or cancelled, ${s.ci.startupFailures} failed to start.</div>`;
  const r = s.rules;
  $("#rules").innerHTML = `<div>${r.required_checks.length} required checks · ${r.approvals} required approvals ·
     ${r.strict ? `must include current ${esc(s.baseBranch)}` : "up-to-date not required"} · ${r.thread_resolution ? "threads must be resolved" : "thread resolution not required"} ·
     merge method: <b>${esc(r.merge_method || "unavailable")}</b></div>
     <ul class="blk small" style="margin-top:8px">${r.required_checks.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
     ${r.maintainer_review ? `<div class="small muted">Requires a review of the current commit by: ${s.maintainers.map(esc).join(", ")}</div>` : ""}
     ${s.workflow.standingAuthorization.length ? `<div class="small muted">Standing authorization: ${s.workflow.standingAuthorization.map(esc).join(", ")}</div>` : ""}
     ${r.warnings.map((warning) => `<div class="small muted">${esc(warning)}</div>`).join("")}`;
}
