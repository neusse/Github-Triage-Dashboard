// Status messages, loading and refreshing snapshots, switching repositories, and startup.

function updateStamp() { if (SNAP) $("#stamp").textContent = `snapshot ${ago(SNAP.generatedAt)} · ${new Date(SNAP.generatedAt).toLocaleTimeString()}`; }
function showErr(msg) { const e = $("#err"); e.textContent = msg; e.style.display = msg ? "block" : "none"; }

function showPrResult(message) {
  $("#pr-queue-status").textContent = message;
  if ($("#p-prs").hidden) toast(message);
}

// Report what a start request queued: a toast when something started, the error banner when nothing did.
function reportStarted(result, task) {
  const skipped = result.skipped.map((s) => `#${s.pr}: ${s.reason}`).join("; ");
  const started = result.created.length;
  if (!started) return showErr(`Nothing started${skipped ? ". Skipped " + skipped : "."}`);
  showErr("");
  toast(`Started ${started} ${task}${started > 1 ? "s" : ""} with ${agentName(CFG.agent)}. Follow ${started > 1 ? "them" : "it"} under Agent runs.${skipped ? " Skipped " + skipped + "." : ""}`);
}

let toastTimer;
function toast(message) {
  const el = $("#toast");
  el.textContent = message; el.hidden = !message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

async function load() {
  const route = PROJECT_ROUTE;
  try {
    const r = await projectFetch("/api/snapshot", { cache: "no-store" });
    if (route !== PROJECT_ROUTE) return;
    if (r.status === 404) return refresh();
    if (!r.ok) throw new Error(await r.text());
    const snap = await r.json();
    if (route !== PROJECT_ROUTE) return;  // the user switched repositories meanwhile
    render(snap); showErr(""); loadChanges();
  } catch (e) { showErr("Could not load snapshot: " + e.message); }
}
// One refresh at a time per repository. A refresh started for another repository is not reused,
// and its result is dropped if the user has switched away by the time it finishes.
let refreshRequest = null, refreshRoute = "";
function refresh() {
  if (!refreshRequest || refreshRoute !== PROJECT_ROUTE) {
    refreshRoute = PROJECT_ROUTE;
    const request = refreshSnapshot(PROJECT_ROUTE).finally(() => { if (refreshRequest === request) refreshRequest = null; });
    refreshRequest = request;
  }
  return refreshRequest;
}

async function refreshSnapshot(route) {
  const controls = [[$("#refresh"), "Refresh"], [$("#pr-recheck"), "Recheck queue"]];
  const previous = SNAP?.file;
  for (const [button] of controls) { button.disabled = true; button.textContent = "Refreshing…"; }
  try {
    const r = await fetch(route + "/api/refresh", { method: "POST", headers: { "X-Triage": "1" } });
    let body = await r.json();
    if (r.status === 409 && body.error === "refresh already running") {
      // A GitHub write starts a background refresh. Reuse it if it won the race.
      for (let attempt = 0; attempt < 15; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const snapshot = await fetch(route + "/api/snapshot", { cache: "no-store" });
        if (!snapshot.ok) continue;
        const latest = await snapshot.json();
        if (latest.file && latest.file !== previous) { body = latest; break; }
      }
      if (body.error) throw new Error("A refresh is still running. Recheck in a moment.");
    } else if (!r.ok) throw new Error(body.error || r.statusText);
    if (route !== PROJECT_ROUTE) return false;  // the user switched repositories meanwhile
    render(body); showErr(""); loadChanges();
    if (!$("#p-overview").hidden) loadPinnedIssues(true);
    return true;
  } catch (e) { if (route === PROJECT_ROUTE) showErr("Refresh failed; showing the previous snapshot. " + e.message); }
  finally {
    for (const [button, label] of controls) { button.disabled = false; button.textContent = label; }
  }
  return false;
}

async function recheckQueue() {
  if (await refresh()) $("#pr-queue-status").textContent = "Queue rechecked against GitHub.";
}
// Switch the active repository without reloading the page. Today uses this when you select
// an item from another repository, and so does the header selector.
async function switchProject(repo) {
  if (!repo || PROJECT_ROUTE.slice(3).toLowerCase() === repo.toLowerCase()) return;
  PROJECT_ROUTE = "/p/" + repo;
  history.replaceState(null, "", PROJECT_ROUTE + "/" + location.hash);
  clearTimeout(POLL);
  REPORTS_LOADED_AT = 0;
  window.projectSwitched?.();
  await load();
  if (PROJECT_ROUTE === "/p/" + repo) await loadJobs();
}

$("#refresh").onclick = refresh;
$("#pr-recheck").onclick = recheckQueue;
setInterval(updateStamp, 30000);
if (PROJECT_ROUTE) load().then(loadJobs);

// Open the first view last: it schedules work defined in the files above.
window.addEventListener("hashchange", () => showTab(location.hash.slice(1), false));
showTab(location.hash.slice(1) || store.get("triage-tab-v2") || "inbox", false);
