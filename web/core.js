// Shared state, helpers, theme, and view switching.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let SNAP = null;
// The active repository. Today can switch it in place, so read it at call time.
let PROJECT_ROUTE = location.pathname.match(/^\/p\/[^/]+\/[^/]+/)?.[0] || "";
const pageParams = new URLSearchParams(location.search);
const projectFetch = (url, options) => fetch(PROJECT_ROUTE + url, options);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } },
                set(k, v) { try { localStorage.setItem(k, v); } catch {} } };

// Theme
if (store.get("triage-theme")) document.documentElement.dataset.theme = store.get("triage-theme");
$("#theme").onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next; store.set("triage-theme", next);
};

// Views
const TABS = ["inbox", "overview", "prs", "issues", "work", "activity", "reports", "projects"];
// Older links name views that are now sections of Activity, or that Today replaced.
const VIEW_ALIASES = { changes: "activity", alerts: "activity", ci: "activity", decisions: "inbox" };
const VIEW_TITLES = { inbox: "Today", overview: "Overview", prs: "PR queue", issues: "Issues", work: "Agent runs",
  activity: "Activity", reports: "Triage reports", projects: "Projects" };
function showTab(t, push = true) {
  let sub = null;
  if (t && t.includes(":")) { [t, sub] = t.split(":"); }
  if (t === "work" && sub && sub !== "runs") t = sub;  // older links: #work:prs, #work:issues
  const section = VIEW_ALIASES[t] === "activity" ? $("#act-" + t) : null;
  t = VIEW_ALIASES[t] || t;
  if (!PROJECT_ROUTE && t !== "inbox") t = "projects";
  else if (!TABS.includes(t)) t = "overview";
  TABS.forEach((x) => { $("#p-" + x).hidden = x !== t; });
  // One draft editor is shared: it sits in Today's detail pane or at the top of Work.
  const draft = $("#draft");
  if (t === "inbox") $("#today-detail").append(draft);
  else if (["work", "prs", "issues"].includes(t) && draft.parentElement !== $("#p-" + t)) $("#p-" + t).prepend(draft);
  document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === t));
  store.set("triage-tab-v2", t);
  if (t === "inbox") setTimeout(() => window.openInbox?.());
  if (t === "projects") setTimeout(() => window.loadProjectsPanel?.());
  if (t === "overview") setTimeout(() => loadPinnedIssues());
  if (t === "reports") setTimeout(() => loadReports());  // deferred: the renderer is defined later in this script
  document.body.dataset.view = t;
  $("#view-title").textContent = VIEW_TITLES[t];
  document.title = VIEW_TITLES[t] + " · GitHub triage";
  if (push && location.hash !== "#" + t) history.replaceState(null, "", "#" + t);
  if (section) setTimeout(() => section.scrollIntoView());
  else window.scrollTo(0, 0);
}
document.querySelectorAll("[data-tab]").forEach((b) => b.onclick = () => showTab(b.dataset.tab));

const VERDICT = {
  "ready": ["ok", "Ready (standing auth)", "var(--ok)"],
  "needs-auth": ["ok", "Ready, needs your OK", "var(--ok)"],
  "refresh": ["info", "Branch update needed", "var(--info)"],
  "review": ["warn", "Needs attention", "var(--warn)"],
  "author": ["bad", "Waiting on author", "var(--bad)"],
  "parked": ["", "Parked", "var(--muted)"],
};
const GATE_NAMES = { draft: "Draft", base: "Base", uptodate: "Branch", checks: "Checks", review: "Review", threads: "Threads", selection: "Landing selection" };

function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 90) return "just now";
  if (s < 5400) return Math.round(s / 60) + " min ago";
  if (s < 129600) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " d ago";
}
// GitHub status values such as in_progress, shown as words.
const AGENT_NAMES = { codex: "Codex", claude: "Claude Code" };
const agentName = (agent) => AGENT_NAMES[agent] || agent || "the configured agent";
const humanize = (value) => String(value ?? "").replace(/_/g, " ");
const days = (d) => d == null ? "" : d < 1 ? "<1d" : Math.floor(d) + "d";
const statusLabel = (role) => SNAP?.workflow?.statuses?.[role] || "";
const specialLabel = (role) => SNAP?.workflow?.labels?.[role] || "";
const authoredByUs = (author) => [VIEWER, ICFG.bot_login].filter(Boolean).some((name) => name.toLowerCase() === author.toLowerCase());
const branchUpdates = new Map();

function prBranchState(p) {
  if (p.branchState) return p.branchState;
  const text = p.gates.uptodate.text;
  if (text === "conflicting") return "conflict";
  if (text.includes("unknown")) return "unknown";
  return (p.behindBy > 0 || p.verdict === "refresh" || text.includes("behind")) ? "behind" : "current";
}

function canUpdateBranch(p) {
  if (p.gates.selection?.ok === false) return false;
  return (SNAP.canLand && (!p.crossRepository || p.maintainerCanModify)) ||
    Boolean(VIEWER && VIEWER.toLowerCase() === p.author.toLowerCase());
}

const fixBtns = (p) => [
  p.draft && authoredByUs(p.author) ? `<button type="button" class="small" data-ready="${p.number}" data-head="${p.head}">Mark ready</button>` : "",
  p.gates.base.ok && prBranchState(p) === "behind" && canUpdateBranch(p)
    ? `<button type="button" class="small" data-rebase="${p.number}" data-head="${p.head}"${branchUpdates.has(p.number) ? " disabled" : ""}>${branchUpdates.has(p.number) ? "Updating branch…" : "Update branch"}</button>` : "",
].filter(Boolean).join(" ");
// No open PR holds landing:next, so every PR is parked; selecting one lets it update and land.
const selectBtn = (p, primary = false) => SNAP.canLand && p.gates.selection?.selectable
  ? `<button type="button" class="small${primary ? " primary" : ""}" data-select-landing="${p.number}">Select for landing</button>` : "";
const landBtn = (p) => SNAP.canLand ? `<button class="small primary" data-land="${p.number}" data-head="${p.head}" data-auth="${p.verdict === "needs-auth" ? 1 : ""}">Land @${p.head.slice(0, 7)}</button>` : "";
const ghLink = (n, url) => `<a href="${esc(url)}" target="_blank" rel="noopener">#${n}</a>`;
const verdictPill = (p, lg) => `<span class="pill ${VERDICT[p.verdict][0]} ${lg ? "lg" : ""}">${VERDICT[p.verdict][1]}</span>`;
const prioPill = (p, rank) => p ? `<span class="pill ${rank === 0 ? "bad" : rank === 1 ? "warn" : ""}">${esc(p)}</span>` : "";
const setBadge = (id, n, cls) => { const b = $(id); b.textContent = n; b.className = "badge " + (cls || ""); };
