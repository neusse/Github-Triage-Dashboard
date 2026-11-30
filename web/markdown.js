// GitHub Markdown rendering and the draft Markdown editor.

// GitHub-flavoured Markdown → sanitized HTML. Issue and comment text comes from anyone on GitHub,
// so everything goes through DOMPurify before it reaches the page.
if (window.DOMPurify) DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.tagName === "A" && n.getAttribute("href")) { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer"); }
});
const PURIFY = { FORBID_TAGS: ["style", "form", "button", "textarea", "select"], FORBID_ATTR: ["style"] };
const mdRepo = () => SNAP?.repo;

// Link #123 and @login the way GitHub does, skipping text already inside links and code.
function linkRefs(root) {
  const re = /(^|[^\w\/&#@.-])(?:#(\d+)\b|@([A-Za-z\d](?:[A-Za-z\d]|-(?=[A-Za-z\d])){0,38})(?![\w-]))/g;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => t.parentElement && t.parentElement.closest("a, code, pre") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const t of nodes) {
    const s = t.nodeValue; re.lastIndex = 0; if (!re.test(s)) continue; re.lastIndex = 0;
    const frag = document.createDocumentFragment(); let last = 0, m;
    while ((m = re.exec(s))) {
      if (m[2] && !mdRepo()) continue;
      const start = m.index + m[1].length;
      frag.append(s.slice(last, start));
      const a = document.createElement("a"); a.className = "ref"; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.href = m[2] ? `https://github.com/${mdRepo()}/issues/${m[2]}` : `https://github.com/${m[3]}`;
      a.textContent = m[2] ? "#" + m[2] : "@" + m[3];
      frag.append(a); last = re.lastIndex;
    }
    frag.append(s.slice(last)); t.replaceWith(frag);
  }
}

function md(src) {
  if (!window.marked || !window.DOMPurify) return mdBasic(src);
  try {
    const tpl = document.createElement("template");  // inert: nothing loads or runs while we post-process
    tpl.innerHTML = DOMPurify.sanitize(marked.parse(src || "", { gfm: true, breaks: true }), PURIFY);
    linkRefs(tpl.content);
    return `<div class="md">${tpl.innerHTML}</div>`;
  } catch (e) { console.error("markdown render failed", e); return mdBasic(src); }
}
const ghHtml = (html) => window.DOMPurify ? `<div class="md">${DOMPurify.sanitize(html, PURIFY)}</div>` : `<pre class="small">${esc(html)}</pre>`;

// A Markdown box for drafts: Write (or Source when read-only), Preview (local), GitHub preview (rendered by GitHub, nothing posted).
function mdEditor(body, readonly) {
  return `<div class="md-tabs">
      <button type="button" class="small" data-mdtab="write" aria-pressed="${!readonly}">${readonly ? "Source" : "Write"}</button>
      <button type="button" class="small" data-mdtab="preview" aria-pressed="${!!readonly}">Preview</button>
      <button type="button" class="small" data-mdtab="github" aria-pressed="false" title="Ask GitHub to render it exactly as it will appear there. Nothing is posted.">GitHub preview</button>
      <span class="note md-tabnote"></span></div>
    <textarea id="dr-body" ${readonly ? "readonly hidden" : ""}>${esc(body || "")}</textarea>
    <div class="md-preview md-box" ${readonly ? "" : "hidden"}>${readonly ? md(body) : ""}</div>`;
}
function wireEditor(el) {
  const ta = el.querySelector("#dr-body"), pv = el.querySelector(".md-preview"), note = el.querySelector(".md-tabnote");
  if (!ta || !pv) return;
  // The editor grows with its text, so a long draft is never hidden inside a small scrolling box.
  const fit = () => { if (ta.hidden) return; ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; };
  ta.addEventListener("input", fit);
  // Refit when the width changes (moved between Agent runs and Today, window resized, tab shown): text rewraps.
  let width = -1;
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width !== width) { width = entry.contentRect.width; fit(); }
  }).observe(ta);
  requestAnimationFrame(fit);
  let seq = 0;
  el.querySelectorAll("[data-mdtab]").forEach((b) => b.onclick = async () => {
    const tab = b.dataset.mdtab, my = ++seq;
    el.querySelectorAll("[data-mdtab]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    note.textContent = ""; ta.hidden = tab !== "write"; pv.hidden = tab === "write";
    if (tab === "write") { fit(); return ta.focus(); }
    if (tab === "preview") { pv.innerHTML = md(ta.value); return; }
    pv.innerHTML = `<div class="note"><span class="spin"></span>Asking GitHub to render it…</div>`;
    try {
      const r = await api("/api/markdown", { text: ta.value });
      if (my !== seq) return;
      pv.innerHTML = ghHtml(r.html); note.textContent = "Rendered by GitHub. Nothing was posted.";
    } catch (e) { if (my === seq) pv.innerHTML = `<div class="note">GitHub preview failed: ${esc(e.message)}</div>`; }
  });
}


// Fallback when the vendor libraries did not load: headings, lists, bold, code, links only.
function mdBasic(src) {
  const inline = (x) => esc(x)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https:\/\/github\.com\/[^\s)<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out = []; let list = null, code = null;
  for (const line of (src || "").replace(/\r/g, "").split("\n")) {
    if (code !== null) { if (/^```/.test(line)) { out.push(`<pre class="small">${esc(code)}</pre>`); code = null; } else code += line + "\n"; continue; }
    if (/^```/.test(line)) { if (list) { out.push(`</${list}>`); list = null; } code = ""; continue; }
    const li = line.match(/^\s*([-*]|\d+\.)\s+(.*)/);
    if (li) { const t = /\d/.test(li[1]) ? "ol" : "ul"; if (list !== t) { if (list) out.push(`</${list}>`); out.push(`<${t}>`); list = t; } out.push(`<li>${inline(li[2])}</li>`); continue; }
    if (list) { out.push(`</${list}>`); list = null; }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) out.push(`<h${h[1].length + 2} style="margin:12px 0 4px">${inline(h[2])}</h${h[1].length + 2}>`);
    else if (line.trim()) out.push(`<p style="margin:6px 0">${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  if (code !== null) out.push(`<pre class="small">${esc(code)}</pre>`);
  return out.join("");
}
