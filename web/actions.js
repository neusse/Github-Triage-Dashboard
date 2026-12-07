// Buttons that start jobs or change GitHub, and their confirmations.

async function startReviews(body) {
  try {
    const r = await api("/api/jobs", body);
    reportStarted(r, "review");
    await loadJobs();
  } catch (e) { showErr("Could not start reviews: " + e.message); }
}
$("#rv-all").onclick = () => {
  if (confirm(`Draft reviews for every PR waiting on a review of its current head? They run one at a time, ${CFG.agent === "claude" ? `up to $${CFG.max_budget_usd} each` : "using Codex"}. Nothing is posted.`))
    startReviews({ allWaiting: true });
};
document.addEventListener("click", async (e) => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.review) { startReviews({ prs: [+t.dataset.review] }); }
  else if (t.dataset.itask) {
    e.preventDefault();
    if (t.dataset.itask === "implement" && !confirm(`Implement issue #${t.dataset.num} from its approved design?\n\nAn agent edits code on a local branch (${ICFG.agent === "claude" ? `up to $${ICFG.max_budget_usd}, ` : ""}${ICFG.timeout_min} min), then the full local gate runs. This can take an hour or more. Nothing is pushed until you publish.`)) return;
    startTask(t.dataset.itask, [+t.dataset.num]);
  }
  else if (t.dataset.land) {
    e.preventDefault();
    const n = t.dataset.land, h = t.dataset.head;
    if (!confirm(`Land PR #${n} at ${h}?

The gates are re-checked live first; if the head moved, nothing happens.` +
      (t.dataset.auth && SNAP.workflow.postAuthorizationComment ? "\n\nThis posts your authorization on the PR." : "") +
      `

Merge into ${SNAP.baseBranch} using ${SNAP.rules.merge_method}, pinned to this commit.`)) return;
    t.disabled = true; t.textContent = "Landing…";
    try {
      const r = await api(`/api/prs/${n}/land`, { head: h });
      const iss = Object.entries(r.issues || {}).map(([k, v]) => `#${k} ${v}`).join(", ");
      showErr("");
      showPrResult(r.queued ? `#${n} is queued on GitHub.` : `#${n} merged as ${r.merge.slice(0, 7)}.${iss ? " Issues: " + iss + "." : ""}`);
      await refresh();
    } catch (er) { showErr("Land failed: " + er.message); t.disabled = false; t.textContent = `Land @${h.slice(0, 7)}`; }
  }
  else if (t.dataset.selectLanding) {
    e.preventDefault();
    const n = t.dataset.selectLanding, label = t.textContent;
    if (!confirm(`Select PR #${n} for landing?

This adds the landing:next label to #${n} on GitHub under your account. Everyone using this repository sees it as the next PR to update and land. Review, CI and authorization gates still apply.`)) return;
    t.disabled = true; t.textContent = "Selecting…";
    try {
      await api(`/api/prs/${n}/select-landing`);
      showErr("");
      showPrResult(`#${n} is selected for landing. Rechecking the queue…`);
      await recheckQueue();
    } catch (er) { showErr("Select failed: " + er.message); t.disabled = false; t.textContent = label; }
  }
  else if (t.dataset.ready || t.dataset.rebase) {
    e.preventDefault();
    const rebase = !!t.dataset.rebase, n = +(t.dataset.rebase || t.dataset.ready), h = t.dataset.head, label = t.textContent;
    if (rebase && branchUpdates.has(n)) return;
    if (!confirm(rebase
      ? `Update PR #${n} by rebasing head ${h.slice(0, 9)} onto ${SNAP.baseBranch}?\n\nGitHub checks the confirmed head before updating. Checks and review may be needed on the new commit.`
      : `Mark PR #${n} ready for review (head ${h.slice(0, 9)})?\n\nIt stops being a draft, under your GitHub account. Refused if the head moved.`)) return;
    if (rebase) branchUpdates.set(n, { head: h, until: Date.now() + 60000 });
    t.disabled = true; t.textContent = rebase ? "Updating branch…" : "Marking…";
    try {
      const r = await api(`/api/prs/${n}/${rebase ? "rebase" : "ready"}`, { head: h });
      showErr("");
      showPrResult(rebase ? r.pending
        ? `GitHub accepted the branch update for #${n}. Recheck the queue to see the new commit.`
        : `#${n} updated to ${r.head.slice(0, 9)}. Check the new commit before landing.`
        : `#${n} is ready for review.`);
      await refresh();
    } catch (er) {
      branchUpdates.delete(n);
      showErr((rebase ? "Branch update" : "Mark ready") + " failed: " + er.message);
      t.disabled = false; t.textContent = label;
      if (!t.isConnected && SNAP) render(SNAP);
    }
  }
  else if (t.hasAttribute("data-pr-recheck")) { await recheckQueue(); }
  else if (t.dataset.design) { e.preventDefault(); openDesign(+t.dataset.design); }
  else if (t.dataset.open) { OPEN_JOB = t.dataset.open; $("#draft").dataset.job = ""; renderDraft(JOBS.find((j) => j.id === OPEN_JOB)); $("#draft").scrollIntoView({ behavior: "smooth" }); }
  else if (t.dataset.cancel) { try { await api(`/api/jobs/${t.dataset.cancel}/cancel`); await loadJobs(); } catch (er) { showErr(er.message); } }
  else if (t.dataset.dismiss) { try { await api(`/api/jobs/${t.dataset.dismiss}/dismiss`); await loadJobs(); } catch (er) { showErr(er.message); } }
});
