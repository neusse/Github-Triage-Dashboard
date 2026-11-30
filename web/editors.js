// Design review, stopped implementation, and implementation publish editors.

let DESIGN_REQUEST = 0;

async function openDesign(n) {
  const el = $("#draft");
  const request = ++DESIGN_REQUEST, job = "design-" + n;
  const issueUrl = SNAP?.issues.rows.find((row) => row.number === n)?.url;
  const toolbar = '<span class="toolbar"><button type="button" class="small" id="dr-close">Close</button></span>';
  const showDesign = (title, body = "") => {
    el.innerHTML = `<h2>${title}${toolbar}</h2>${body}`;
    $("#dr-close").onclick = () => { el.hidden = true; el.dataset.job = ""; };
  };
  const isCurrent = () => request === DESIGN_REQUEST && el.dataset.job === job && !el.hidden;
  OPEN_JOB = null; el.dataset.job = job; el.dataset.status = ""; el.hidden = false;
  showDesign(`Design for #${n} <small>Loading from GitHub…</small>`);
  el.scrollIntoView({ behavior: "smooth" });
  let d;
  try {
    const r = await projectFetch(`/api/issues/${n}/design`, { cache: "no-store" });
    d = await r.json();
    if (!r.ok) throw new Error(d.error || r.statusText);
  } catch (er) {
    if (isCurrent()) showDesign(`Design for ${issueUrl ? ghLink(n, issueUrl) : "#" + n}`,
      `<div class="pad"><div class="note" role="status">Could not load the design. ${esc(er.message)}</div></div>`);
    return;
  }
  if (!isCurrent()) return;
  const g = d.design;
  const after = d.after.length ? `<h3 class="small" style="margin-top:16px">Since it was posted: ${d.after.length} comment(s) <span class="pill warn">read before approving</span></h3>` +
    d.after.map((c) => `<div class="note" style="margin:6px 0"><strong>${esc(c.by)}</strong> · ${ago(c.at)} · <a href="${esc(c.url)}" target="_blank" rel="noopener">link</a>${md(c.body)}</div>`).join("")
    : `<div class="small muted" style="margin-top:12px">No comments since the design was posted.</div>`;
  showDesign(`Design for ${ghLink(n, d.issueUrl)} <small>${esc(d.title)}</small>`, `<div class="pad">
      <div class="small muted">Posted by ${esc(g.by)} ${ago(g.at)}${g.edited ? ' · <span class="pill warn">edited after posting</span>' : ""}${d.earlierDesigns ? ` · revision ${d.earlierDesigns + 1} (${d.earlierDesigns} earlier proposal(s) on the issue)` : ""} ·
        <a href="${esc(g.url)}" target="_blank" rel="noopener">open on GitHub</a> · status ${esc(d.status || "none")}${d.assignees.length ? " · assigned " + esc(d.assignees.join(", ")) : " · unclaimed"}</div>
      <div class="md-tabs">
        <button type="button" class="small" data-ds="local" aria-pressed="true">Rendered</button>
        <button type="button" class="small" data-ds="github" aria-pressed="false" title="Ask GitHub to render it exactly as it appears there">GitHub preview</button>
        <button type="button" class="small" data-ds="source" aria-pressed="false">Source</button>
        <span class="note md-tabnote"></span></div>
      <div class="design-body md-box" id="ds-body">${md(g.body)}</div>
      ${after}
      <div class="draft-bar" style="margin-top:12px"><span style="flex:1"></span>
        ${d.approvable ? `<button class="primary" id="ds-approve">Approve this design</button>`
          : d.implementable ? `<button class="primary" id="ds-implement">Implement this design</button>`
          : `<span class="note">${esc(d.designApproved ? "Implementation unavailable. " + (d.implementReason || "") : (d.approveReason || "Approval is unavailable."))}</span>`}</div>
      ${d.designApproved ? `<div class="small" style="margin-top:8px">${d.staleApproval
        ? '<span class="pill warn">Approval applies to another proposal</span>'
        : d.approval ? `<span class="pill ok">Approved</span> by ${esc(d.approval.by)} ${ago(d.approval.at)} · <a href="${esc(d.approval.url)}" target="_blank" rel="noopener">approval comment</a>`
          : '<span class="pill">Approval label present</span> No approval comment found.'}</div>` : ""}
      ${d.approvable ? `<div class="note" style="margin-top:8px">Approval is pinned to the proposal you read.
        Approving adds <code>${esc(specialLabel("design_approved"))}</code>, updates any configured status, and posts a comment linking to this design.</div>`
        : d.implementable ? `<div class="note" style="margin-top:8px">Implementation uses the proposal you read. The agent works on a local branch, then the dashboard runs the configured checks. Publish the PR from Runs when it is ready.</div>` : ""}
    </div>`);
  let dsSeq = 0;
  el.querySelectorAll("[data-ds]").forEach((b) => b.onclick = async () => {
    const mode = b.dataset.ds, my = ++dsSeq, box = $("#ds-body"), note = el.querySelector(".md-tabnote");
    el.querySelectorAll("[data-ds]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    note.textContent = "";
    if (mode === "local") { box.innerHTML = md(g.body); return; }
    if (mode === "source") { box.innerHTML = `<pre class="small" style="white-space:pre-wrap;margin:0">${esc(g.body)}</pre>`; return; }
    box.innerHTML = `<div class="note"><span class="spin"></span>Asking GitHub to render it…</div>`;
    try { const r = await api("/api/markdown", { text: g.body }); if (isCurrent() && my === dsSeq) { box.innerHTML = ghHtml(r.html); note.textContent = "Rendered by GitHub."; } }
    catch (er) { if (isCurrent() && my === dsSeq) box.innerHTML = `<div class="note">GitHub preview failed: ${esc(er.message)}</div>`; }
  });
  if ($("#ds-implement")) $("#ds-implement").onclick = async () => {
    if (!confirm(`Implement #${n} from the design you just read?`)) return;
    const b = $("#ds-implement"); b.disabled = true; b.textContent = "Queuing…";
    try {
      const r = await api("/api/jobs", { task: "implement", issues: [n], digest: g.digest });
      if (r.skipped.length) throw new Error(r.skipped.map((s) => s.reason).join("; "));
      showErr(""); el.hidden = true; el.dataset.job = ""; showTab("work"); await loadJobs();
    } catch (er) { showErr("Implement failed to start: " + er.message); b.disabled = false; b.textContent = "Implement this design"; }
  };
  if (!d.approvable) return;
  $("#ds-approve").onclick = async () => {
    if (!confirm(`Approve the design on #${n} as you just read it?`)) return;
    const b = $("#ds-approve"); b.disabled = true; b.textContent = "Approving…";
    try { await api(`/api/issues/${n}/approve-design`, { digest: g.digest }); showErr(""); el.hidden = true; el.dataset.job = ""; await refresh(); }
    catch (er) { showErr("Approve failed: " + er.message); b.disabled = false; b.textContent = "Approve this design"; }
  };
}

function renderStopped(j, el) {
  const posted = j.status === "posted";
  el.innerHTML = `<h2>Implementation stopped ${ghLink(j.pr, j.url)} <small>from ${esc(j.base)} <code>${(j.head || "").slice(0, 9)}</code> · no code was written · ${esc(j.summary || "")}</small>
      <span class="toolbar"><button class="small" id="dr-close">Close</button></span></h2>
    <div class="pad">
      ${posted ? `<div class="note">Blocker posted ${ago(j.posted.at)} by ${esc(j.posted.by)}: ${esc(j.posted.actions.join(", "))}. <a href="${esc(j.posted.url)}" target="_blank" rel="noopener">Open on GitHub</a></div>` : ""}
      <h3 class="small">Why the agent stopped</h3>
      <div class="design-body md-box">${md(j.explanation || "")}</div>
      <h3 class="small" style="margin-top:14px">Comment for the issue ${posted ? "" : "(edit before posting)"}</h3>
      ${mdEditor(j.body, posted)}
      ${posted ? "" : `<div class="draft-bar">
        <label class="small">then set <select id="dr-status">
          <option value="">no status change</option>
          ${["needs-information", "waiting-on-dependency", "design-review", "needs-scope-review"].map(statusLabel)
            .filter(Boolean).map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join("")}</select></label>
        <span style="flex:1"></span>
        <button id="dr-discard">Dismiss</button><button class="primary" id="dr-post">Post blocker to issue</button></div>
      <div class="note" style="margin-top:8px">Posting re-checks that #${j.pr} is open and its status is unchanged since the run started, then comments under your account.</div>`}
    </div>`;
  $("#dr-close").onclick = () => { OPEN_JOB = null; el.hidden = true; };
  wireEditor(el);
  if (posted) return;
  $("#dr-discard").onclick = async () => { try { await api(`/api/jobs/${j.id}/dismiss`); OPEN_JOB = null; el.hidden = true; await loadJobs(); } catch (er) { showErr(er.message); } };
  $("#dr-post").onclick = async () => {
    const body = $("#dr-body").value, status = $("#dr-status").value;
    if (!confirm(`Post this blocker on issue #${j.pr}${status ? " and set " + status : ""}?`)) return;
    const b = $("#dr-post"); b.disabled = true; b.textContent = "Posting…";
    try { await api(`/api/jobs/${j.id}/post`, { body, opts: { status } }); showErr(""); await loadJobs(); }
    catch (er) { showErr("Post failed: " + er.message); b.disabled = false; b.textContent = "Post blocker to issue"; }
  };
}

function renderImpl(j, el) {
  if (j.status === "stopped" || (j.status === "posted" && j.explanation)) return renderStopped(j, el);
  const posted = j.status === "posted", b = j.branch || {}, gate = j.gate || [];
  const failed = gate.filter((g) => !g.ok);
  const problems = [...(b.uncommitted && b.uncommitted.length ? [`${b.uncommitted.length} uncommitted change(s)`] : []),
    ...(b.mergeCommits ? [`${b.mergeCommits} merge commit(s)`] : [])];
  const gateRows = gate.map((g) => `<tr><td>${g.ok ? '<span class="pill ok">pass</span>' : '<span class="pill bad">fail</span>'}</td>
      <td class="mono small">${esc(g.cmd)}</td><td class="small mono">${g.sec != null ? g.sec + "s" : ""}</td></tr>
      ${g.ok ? "" : `<tr><td></td><td colspan="2"><pre class="small" style="white-space:pre-wrap;margin:0">${esc(g.tail || "")}</pre></td></tr>`}`).join("");
  el.innerHTML = `<h2>${posted ? "Published" : "Implementation"} ${ghLink(j.pr, j.url)} <small>branch <code>${esc((j.facts || {}).branch || "")}</code> from ${esc(j.base)} <code>${(j.head || "").slice(0, 9)}</code> · ${esc(j.summary || "")}</small>
      <span class="toolbar"><button class="small" id="dr-close">Close</button></span></h2>
    <div class="pad">
      ${posted ? `<div class="note">Published ${ago(j.posted.at)} by ${esc(j.posted.by)}: ${esc(j.posted.actions.join(", "))}. <a href="${esc(j.posted.url)}" target="_blank" rel="noopener">Open the PR</a></div>` : ""}
      <h3 class="small">Local validation ${!gate.length ? '<span class="pill">no commands configured</span>' : j.gateOk ? '<span class="pill ok">all pass</span>' : '<span class="pill bad">not clean</span>'}</h3>
      <table class="small">${gateRows || '<tr><td class="empty">No gate results.</td></tr>'}</table>
      ${problems.length ? `<div class="note"><span class="pill bad">${esc(problems.join(", "))}</span></div>` : ""}
      <h3 class="small">Commits</h3>
      <ul class="small mono">${(b.commits || []).map((c) => `<li>${c.sha.slice(0, 9)} ${esc(c.subject)}</li>`).join("")}</ul>
      <details><summary class="small">Diff stat</summary><pre class="small">${esc(b.diffStat || "")}</pre></details>
      <details id="impl-diff"><summary class="small">Full diff</summary><div class="small" style="margin:4px 0"><a href="${esc(PROJECT_ROUTE + "/api/jobs/" + j.id + "/diff")}" target="_blank" rel="noopener">Open diff in a new tab ↗</a> · long diffs scroll inside this box</div><pre class="small diff-box">loading…</pre></details>
      <label class="small" style="display:block;margin-top:10px">PR title <input id="dr-title" style="width:100%" value="${esc(j.prTitle || "")}" ${posted ? "readonly" : ""}></label>
      ${mdEditor(j.body, posted)}
      ${posted ? "" : `<div class="draft-bar">
        <label class="small"><input type="checkbox" id="dr-draft" checked> open as a draft PR</label>
        ${failed.length || problems.length ? `<label class="small"><input type="checkbox" id="dr-force"> publish despite the failing gate (always as a draft)</label>` : ""}
        <span style="flex:1"></span>
        <button id="dr-discard">Discard</button><button class="primary" id="dr-post">Publish PR</button></div>
      <div class="note" style="margin-top:8px">Publishing rechecks the branch, design approval, and issue ownership. Then it opens the PR ${ICFG.gh_token_env ? "as the configured bot" : "under your GitHub account"}, assigns the issue, and applies any configured labels.</div>`}
    </div>`;
  $("#dr-close").onclick = () => { OPEN_JOB = null; el.hidden = true; };
  $("#impl-diff").addEventListener("toggle", async (ev) => {
    if (!ev.target.open || ev.target.dataset.loaded) return;
    try { const r = await projectFetch(`/api/jobs/${j.id}/diff`, { cache: "no-store" }); ev.target.querySelector("pre").textContent = await r.text(); ev.target.dataset.loaded = 1; }
    catch (er) { ev.target.querySelector("pre").textContent = "Could not load the diff: " + er.message; }
  });
  wireEditor(el);
  if (posted) return;
  $("#dr-discard").onclick = async () => {
    if (!confirm(`Discard the implementation of #${j.pr}? The local branch and worktree are deleted. Nothing was pushed.`)) return;
    try { await api(`/api/jobs/${j.id}/dismiss`); OPEN_JOB = null; el.hidden = true; await loadJobs(); } catch (er) { showErr(er.message); }
  };
  $("#dr-post").onclick = async () => {
    const title = $("#dr-title").value, body = $("#dr-body").value;
    const force = $("#dr-force") ? $("#dr-force").checked : false;
    const draft = $("#dr-draft").checked || force;
    if (!confirm(`Push ${(j.facts || {}).branch} and open ${draft ? "a draft PR" : "a PR"} "${title}" for #${j.pr}, then claim the issue?`)) return;
    const btn = $("#dr-post"); btn.disabled = true; btn.textContent = "Publishing…";
    try { await api(`/api/jobs/${j.id}/post`, { title, body, opts: { draft, allowFailing: force } }); showErr(""); await loadJobs(); }
    catch (er) { showErr("Publish failed: " + er.message); btn.disabled = false; btn.textContent = "Publish PR"; }
  };
}
