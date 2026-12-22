//------------------------------------------------------------------//
// One page of the site report: a tab per category (picked by the URL
// hash) and previous/next through the pages, worst first. The same
// file runs as page.html?p=<slug> in the extension and as
// pages/<slug>.html in the downloaded ZIP (data inline as window.PAGE).
//------------------------------------------------------------------//
(async () => {
const ZIP = !!window.PAGE;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mark = { fix: "!", note: "i", pass: "✓" };
const svg = body => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

let P = window.PAGE;
if (!ZIP) {
  const slug = new URLSearchParams(location.search).get("p");
  const scan = await loadLastScan();
  const prepared = scan && prepareReport(scan);
  const index = prepared ? prepared.pages.findIndex(p => p.slug === slug) : -1;
  if (index < 0) {
    document.body.innerHTML = `<main class="main"><header class="top"><div><h1>Page not found</h1><p class="sub">It is not in the last site scan. <a href="report.html">Open the site report</a></p></div></header></main>`;
    return;
  }
  P = reportPageData(scan, prepared, index, "ext");
}

const home = ZIP ? "../index.html" : "report.html";
const assets = ZIP ? "../assets/" : "";
const pageLink = slug => ZIP ? `${slug}.html` : `page.html?p=${encodeURIComponent(slug)}`;
const fixes = P.rows.filter(r => r.status === "fix");
// A Robots issue to fix means Google cannot crawl or index the page.
const blockers = fixes.filter(r => r.cat === "robots");
document.title = `${P.title || P.path} · Site report: ${P.host}`;
document.body.innerHTML = `
  <aside class="side">
    <div class="brand"><span class="mark"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="square" aria-hidden="true"><path d="M4 13l5 5L20 7"/></svg></span>SEO Auditor</div>
    <div class="site-card"><span class="eyebrow">Site report</span><a class="host" href="${home}">${esc(P.host)}</a></div>
    <nav class="nav" aria-label="Report">
      <a href="${home}#/">${svg(`<path d="M3 3h7v7H3zM14 3h7v4h-7zM14 11h7v10h-7zM3 14h7v7H3z"/>`)}<span>Overview</span></a>
      <a href="${home}#/pages" aria-current="true">${svg(`<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>`)}<span>All pages</span></a>
      <a href="${home}#/downloads">${svg(`<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15"/>`)}<span>CSV files</span></a>
    </nav>
    <a class="credit" href="https://plainsignal.com/?utm_source=seo_auditor_chrome_extension&utm_medium=chrome_extension&utm_campaign=site_report" target="_blank" rel="noopener"><span>Developed by</span><img src="${assets}icons/plainsignal.png" alt="">PlainSignal</a>
  </aside>
  <main class="main" id="view"></main>
  <div class="sheet" id="sheet" hidden>
    <div class="sheet-scrim" data-close></div>
    <div class="sheet-card" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <header><div><span class="eyebrow">AI fix prompt</span><h3 id="sheet-title">Every issue to fix on this page</h3></div><button type="button" data-close aria-label="Close">×</button></header>
      <textarea id="sheet-text" spellcheck="false" aria-label="Prompt text, which you can edit before copying"></textarea>
      <footer><span>Paste it into an AI agent that can edit this site's code, such as Claude Code.</span><button type="button" class="btn primary" id="sheet-copy">Copy prompt</button></footer>
    </div>
  </div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

function tabs(current) {
  const count = id => P.rows.filter(r => (id === "todo" || r.cat === id) && r.status === "fix").length;
  const notes = id => P.rows.filter(r => r.cat === id && r.status === "note").length;
  const tab = (id, label) => {
    const n = count(id), m = id === "todo" ? 0 : notes(id);
    return `<a href="#${id}" aria-current="${current === id}"><span>${label}</span><span class="count ${n ? "fix" : ""}">${n ? n : m ? `${m} note${m > 1 ? "s" : ""}` : "✓"}</span></a>`;
  };
  return `<nav class="card tabs">${tab("todo", "To fix")}${P.cats.map(c => tab(c.id, c.label)).join("")}</nav>`;
}

function row(r) {
  const todo = r.fix ? `<div class="todo"><b>${esc(r.fix.task.replace(/ in page \S+$/, ""))}</b>${r.fix.how ? `<p>${esc(r.fix.how)}</p>` : ""}${r.fix.items.length ? `<ul>${r.fix.items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}</div>` : "";
  return `<div class="check"><span class="status ${r.status}">${mark[r.status]}</span>
    <div class="label">${esc(r.label)} <a href="${esc(r.link)}" target="_blank" rel="noopener">Docs ↗</a></div>
    <div><div class="value">${esc(r.value)}</div>${r.reason ? `<p class="reason ${r.status}">${esc(r.reason)}</p>` : ""}${todo}</div></div>`;
}

function render() {
  const current = location.hash.slice(1) || (fixes.length ? "todo" : P.cats[0].id);
  const order = { fix: 0, note: 1, pass: 2 };
  const rows = current === "todo" ? fixes : P.rows.filter(r => r.cat === current).sort((a, b) => order[a.status] - order[b.status]);
  const cat = P.cats.find(c => c.id === current) || { label: "" };
  const nav = (p, label) => p ? `<a class="btn" href="${pageLink(p[0])}" title="${esc(p[1])}">${label}</a>` : `<span class="btn" aria-disabled="true">${label}</span>`;
  const body = P.error
    ? `<section class="card"><p style="padding:18px;color:var(--fix)">This page could not be audited: ${esc(P.error)}</p></section>`
    : `<div class="page-grid fit">${tabs(current)}
      <section class="card">${current === "todo" ? `<div class="cathead eyebrow">Every issue to fix on this page</div>` : `<div class="cathead eyebrow">${esc(cat.label)}</div>`}
        ${rows.map(row).join("") || `<p style="padding:18px;color:var(--muted)">Nothing to fix on this page.</p>`}</section></div>`;
  $("view").innerHTML = `
    <div class="pagebar"><a class="back" href="${home}#/pages">← All pages</a><span class="crumbs" style="margin:0"><a href="${home}#/">Overview</a> / <a href="${home}#/pages">Pages</a> / ${esc(P.path)}</span>
      <span class="pos">Page ${P.rank} of ${P.total.toLocaleString("en-US")}, worst first</span>${nav(P.prev, "‹ Previous")}${nav(P.next, "Next ›")}</div>
    <header class="top"><div><h1>${esc(P.title || P.path)}${blockers.length ? `<a class="flag" href="#robots" title="${esc(blockers.map(r => `${r.label}: ${r.value}`).join("\n"))}">Not indexable</a>` : ""}</h1><p class="sub"><a href="${esc(P.url)}" target="_blank" rel="noopener">${esc(P.url)} ↗</a></p></div>
      <div class="actions">${fixes.length ? `<button type="button" class="btn primary" data-prompt>${svg(`<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>`)}Fix ${fixes.length} with AI</button>` : P.error ? "" : `<span class="btn" style="color:var(--pass)">✓ Nothing to fix</span>`}</div></header>
    ${body}`;
}
addEventListener("hashchange", render);
render();

document.addEventListener("click", e => {
  if (e.target.closest("[data-prompt]")) { $("sheet-text").value = P.prompt; $("sheet").hidden = false; $("sheet-text").focus(); }
  if (e.target.closest("[data-close]")) $("sheet").hidden = true;
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") $("sheet").hidden = true;
  if (!$("sheet").hidden || e.target.matches("input, textarea") || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowRight" && P.next) location.href = pageLink(P.next[0]);
  if (e.key === "ArrowLeft" && P.prev) location.href = pageLink(P.prev[0]);
});
$("sheet-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("sheet-text").value);
  const t = $("toast"); t.textContent = "Prompt copied"; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 1600);
});
})();
