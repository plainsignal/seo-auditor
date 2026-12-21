//--------------------------------------//
// SEO Auditor v1.0.5 full final complete
//--------------------------------------//

let currentUrl = "";

// Inject content.js and scrape page
chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  currentUrl = tab.url;
  chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['content.js']
  }, () => {
    void chrome.runtime.lastError; // checked by the next call
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => scrapePage()
    }, results => {
      // Chrome gives no results, and sets lastError, on pages extensions cannot read.
      const result = !chrome.runtime.lastError && results && results[0];
      if (!result || !result.result) {
        document.querySelectorAll(".panel").forEach(p => {
          if (p.id !== "tools" && p.id !== "about" && p.id !== "site") renderPanel(p.id, empty("This page can't be audited. Chrome doesn't let extensions read its own pages or the Web Store."));
        });
        renderSite(null);
        renderTools();
        renderAbout();
        return;
      }
      analyzePage(result.result);
    });
  });
});

// Requests run without cookies, so they see what a signed-out crawler sees.
async function fetchFile(url) {
  try {
    const res = await fetch(url, { credentials: "omit" });
    let body = res.body;
    const gzip = /\.gz($|\?)/.test(url) && !res.headers.get("content-encoding");
    if (gzip && res.ok) body = body.pipeThrough(new DecompressionStream("gzip"));
    return {
      status: res.status,
      text: await new Response(body).text(),
      contentType: res.headers.get("content-type") || "",
      xRobotsTag: res.headers.get("x-robots-tag") || "",
      link: res.headers.get("link") || "",
      redirected: res.redirected,
      finalUrl: res.url
    };
  } catch {
    return { status: 0, text: "", contentType: "", xRobotsTag: "", link: "", redirected: false, finalUrl: url };
  }
}

// The robots meta tags of the HTML as served, before JavaScript changes it.
function servedRobotsTags(html) {
  return robotsMetaTags(new DOMParser().parseFromString(html, "text/html"));
}

// The checks themselves are in page-checks.js, which the GitHub Action shares.
let audit = {};

async function analyzePage(data) {
  await completeAudit(data, { fetchFile, robotsTagsOf: servedRobotsTags });
  audit = data.audit;
  renderAll(data);
}

//------------------------------------//
// SHARED UI
//------------------------------------//

const svg = (body, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const ICONS = {
  chevron: `<path d="M9 6l6 6-6 6"/>`,
  arrow: `<path d="M5 12h14M13 6l6 6-6 6"/>`,
  external: `<path d="M7 17L17 7M9 7h8v8"/>`,
  sparkle: `<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>`,
  copy: `<path d="M9 9h11v11H9z"/><path d="M5 15H4V4h11v1"/>`,
  check: `<path d="M5 13l4 4L19 7"/>`
};

const TABS = [
  { id: "overview", label: "Overview", icon: `<path d="M3 3h7v7H3zM14 3h7v4h-7zM14 11h7v10h-7zM3 14h7v7H3z"/>` },
  { id: "meta", label: "Meta", icon: `<path d="M4 5h16M4 12h16M4 19h10"/>` },
  { id: "headings", label: "Headings", icon: `<path d="M6 5v14M18 5v14M6 12h12"/>` },
  { id: "links", label: "Links", icon: `<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19"/>` },
  { id: "images", label: "Images", icon: `<rect x="3" y="3" width="18" height="18"/><path d="M3 16l5-5 4 4 3-3 6 6"/>` },
  { id: "robots", label: "Robots", icon: `<rect x="4" y="8" width="16" height="12"/><path d="M12 4v4M9 13v2M15 13v2"/>` },
  { id: "indexing", label: "Indexing", icon: `<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5"/>` },
  { id: "ai", label: "AI", icon: `<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>` },
  { id: "site", label: "Whole site", badge: "New", icon: `<path d="M12 3v5M5 16v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2M12 8v8"/><rect x="9.5" y="3" width="5" height="5"/><rect x="2.5" y="16" width="5" height="5"/><rect x="9.5" y="16" width="5" height="5"/><rect x="16.5" y="16" width="5" height="5"/>` },
  { id: "tools", label: "Tools", icon: `<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4L15 12l-3-3z"/>` },
  { id: "about", label: "About", icon: `<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>` }
];

const nav = document.getElementById("nav");
nav.innerHTML = TABS.map(t =>
  `<button class="nav-item" data-tab="${t.id}">${svg(t.icon)}<span>${t.label}</span>${t.badge ? `<span class="nav-badge">${t.badge}</span>` : ""}<span class="count" hidden></span></button>`).join("");

const panel = id => document.getElementById(id);
const empty = text => `<p class="empty">${text}</p>`;

// Every tab has the same frame: a head that stays put, then a body that scrolls.
// With `issues`, the head offers one prompt that fixes everything on the tab.
function headHtml(id, meta, issues = []) {
  const tab = TABS.find(t => t.id === id);
  const button = issues.length ? `
    <button type="button" class="head-ai" data-preview="${promptKey(issues, `${tab.label}: ${plural(issues.length, "issue")} to fix`)}" title="Open one prompt that fixes everything to fix on this tab">
      ${svg(ICONS.sparkle, 14)}Fix with AI<span>${issues.length}</span>
    </button>` : "";
  return `<header class="head"><h2>${tab.label}</h2><span class="head-meta">${meta}</span>${button}</header>`;
}

function renderPanel(id, body, meta = "", issues = []) {
  panel(id).innerHTML = `${headHtml(id, meta, issues)}<div class="panel-body">${body}</div>`;
}

TABS.forEach(t => renderPanel(t.id, `<p class="loading">Auditing this page</p>`));

function showTab(id) {
  nav.querySelectorAll(".nav-item").forEach(b => b.setAttribute("aria-current", b.dataset.tab === id));
  document.querySelectorAll(".panel").forEach(p => { p.hidden = p.id !== id; });
  panel(id).querySelectorAll(".panel-body").forEach(b => { b.scrollTop = 0; });
}
nav.addEventListener("click", e => {
  const item = e.target.closest(".nav-item");
  if (item) showTab(item.dataset.tab);
});
showTab("overview");

function setCount(id, count) {
  const badge = nav.querySelector(`[data-tab="${id}"] .count`);
  badge.hidden = count === 0;
  badge.textContent = count;
  badge.title = `${count} to fix`;
}

// Everything read from the audited page must go through this before innerHTML.
function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Links from the page: only web addresses become clickable.
function pageLink(url) {
  return /^https?:\/\//i.test(url)
    ? `<a href="${escapeHtml(url)}" target="_blank">${escapeHtml(url)}</a>`
    : `<span>${escapeHtml(url)}</span>`;
}

// Images that fail to load become a plain box. "error" does not bubble, so capture it.
document.getElementById("content").addEventListener("error", e => {
  if (e.target.tagName !== "IMG") return;
  const box = document.createElement("span");
  box.className = e.target.closest(".preview") ? "preview-icon" : "thumb";
  e.target.replaceWith(box);
}, true);

const statusOf = result => !result.ok ? "fix" : (result.info ? "note" : "pass");
const STATUS_ICONS = {
  fix: `<path d="M12 4L2.5 20h19zM12 10v4M12 17h.01"/>`,
  note: `<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>`,
  pass: `<path d="M5 13l4 4L19 7"/>`
};
const STATUS_NAMES = { fix: "To fix", note: "Note", pass: "Passed" };

//------------------------------------//
// AI FIX PROMPTS: one per row, per section and per tab
//------------------------------------//

let pageData = null;
const PROMPTS = new Map();

// Buttons carry a key to their prompt, never the text itself.
function promptKey(issues, title) {
  const key = String(PROMPTS.size + 1);
  PROMPTS.set(key, { text: promptText(issues, pageData.url), title });
  return key;
}

// Rows of crawlers other than Googlebot ("bingbot:crawl") show what was found, without a prompt.
const issueOf = row => pageData && !row.id?.includes(":") ? issueForRow(pageData, row) : null;
const issuesOf = rows => rows.map(issueOf).filter(Boolean);
const fixIssues = rows => issuesOf(rows.filter(r => !r.result.ok));
const noteIssues = rows => issuesOf(rows.filter(r => r.result.ok && r.result.info));

// A small sparkle button that copies the prompt for one row or one item.
const copyButton = (key, what) =>
  `<button type="button" class="ai-copy" data-copy="${key}" title="${escapeHtml(`Copy a prompt that fixes ${what} with an AI agent`)}" aria-label="Copy AI fix prompt">${svg(ICONS.sparkle, 14)}</button>`;

// The bar at the top of a section: what one prompt would fix, with Preview and Copy.
function fixBar(issues, title, tone = "fix") {
  if (!issues.length) return "";
  const key = promptKey(issues, title);
  const task = issue => issue.task.replace("{page}", "this page");
  const what = escapeHtml(issues.length === 1 ? task(issues[0]) : issues.map(i => i.label || task(i)).join(" · "));
  return `
    <div class="fixbar ${tone}">
      <span class="fixbar-icon">${svg(ICONS.sparkle, 16)}</span>
      <div class="fixbar-text"><b>${tone === "fix" ? "Fix this section with AI" : "Suggestions for an AI agent"}</b><span title="${what}">${what}</span></div>
      <button type="button" class="btn ghost" data-preview="${key}">Preview</button>
      <button type="button" class="btn primary" data-copy="${key}">${svg(ICONS.copy, 14)}Copy prompt</button>
    </div>`;
}

// The fix issues of a section, or else its notes, so a section is never empty-handed.
function sectionBar(rows, title) {
  const fixes = fixIssues(rows);
  return fixes.length ? fixBar(fixes, title) : fixBar(noteIssues(rows), title, "note");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}

const toast = document.getElementById("toast");
let toastTimer;
function showToast(text) {
  toast.innerHTML = `${svg(ICONS.check, 16)}<span>${escapeHtml(text)}</span>`;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

// The button shows a tick for a moment, so the copy is confirmed where the eye is.
function confirmCopied(button) {
  if (button.dataset.copied) return;
  const html = button.innerHTML;
  button.dataset.copied = "true";
  button.innerHTML = button.classList.contains("ai-copy") ? svg(ICONS.check, 14) : `${svg(ICONS.check, 14)}Copied`;
  setTimeout(() => { button.innerHTML = html; delete button.dataset.copied; }, 1600);
}

const sheet = document.getElementById("sheet");
const sheetText = document.getElementById("sheet-text");
const sheetCopy = document.getElementById("sheet-copy");
const COPY_LABEL = `${svg(ICONS.copy, 14)}Copy prompt`;
let sheetOpener = null;

function openSheet(key, opener) {
  const prompt = PROMPTS.get(key);
  document.getElementById("sheet-title").textContent = prompt.title;
  sheetText.value = prompt.text;
  sheetCopy.innerHTML = COPY_LABEL;
  sheetOpener = opener;
  sheet.hidden = false;
  sheetText.scrollTop = 0;
  sheetCopy.focus();
}

function closeSheet() {
  sheet.hidden = true;
  sheetOpener?.focus();
}

sheet.addEventListener("click", e => { if (e.target.closest("[data-close]")) closeSheet(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });
// After an edit, the button offers to copy again.
sheetText.addEventListener("input", () => { sheetCopy.innerHTML = COPY_LABEL; });
sheetCopy.addEventListener("click", async () => {
  await copyText(sheetText.value);
  // The button itself confirms it: a toast would cover the sheet's footer.
  sheetCopy.innerHTML = `${svg(ICONS.check, 14)}Copied`;
});

document.getElementById("content").addEventListener("click", async e => {
  const copy = e.target.closest("[data-copy]");
  const preview = e.target.closest("[data-preview]");
  if (!copy && !preview) return;
  // Buttons sit inside <summary>; a click must not also open or close the row.
  e.preventDefault();
  if (preview) return openSheet(preview.dataset.preview, preview);
  await copyText(PROMPTS.get(copy.dataset.copy).text);
  confirmCopied(copy);
  showToast("Prompt copied. Paste it into your AI agent.");
});

// A one-line check that opens for the reason, the full value, the fix prompt and the documentation.
function renderRow(row) {
  const { label, value = "", result, link, about } = row;
  const status = statusOf(result);
  const text = String(value);
  const issue = issueOf(row);
  const key = issue && promptKey([issue], `${label}: ${issue.task.replace("{page}", "this page")}`);
  const parts = [];
  if (result.reason) parts.push(`<p class="reason">${escapeHtml(result.reason)}</p>`);
  if (text.length > 40 || text.includes("\n")) parts.push(`<p class="full">${escapeHtml(text)}</p>`);
  if (about) parts.push(`<p class="explain">${escapeHtml(about)}</p>`);
  if (issue) parts.push(`
    <div class="prompt">
      <div class="prompt-head"><span>${svg(ICONS.sparkle, 12)}AI fix prompt</span><button type="button" class="btn small" data-copy="${key}">${svg(ICONS.copy, 13)}Copy</button></div>
      <pre>${escapeHtml(PROMPTS.get(key).text)}</pre>
    </div>`);
  parts.push(`<a class="more" href="${link}" target="_blank">Read the documentation</a>`);
  return `
    <details class="check ${status}">
      <summary>
        <span class="status" title="${STATUS_NAMES[status]}">${svg(STATUS_ICONS[status], 16)}</span>
        <span class="label">${escapeHtml(label)}</span>
        <span class="value">${escapeHtml(text.split("\n")[0])}</span>
        ${issue ? copyButton(key, `"${label}"`) : `<span class="ai-space"></span>`}
        <span class="chevron">${svg(ICONS.chevron, 14)}</span>
      </summary>
      <div class="detail">${parts.join("")}</div>
    </details>`;
}

const renderRows = rows => rows.map(renderRow).join("");
const countFixes = rows => rows.filter(r => !r.result.ok).length;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const summary = rows => {
  const fixes = countFixes(rows);
  return plural(rows.length, "check") + (fixes ? ` · <span class="fix">${fixes} to fix</span>` : "");
};

// Switchable sections under the head: [{ name, count, fix, html(), after(body) }]. `count` is shown after the name.
// Returns show(index), which also draws the shown section again.
function renderSegments(id, meta, segments, issues = []) {
  const root = panel(id);
  root.innerHTML = `
    ${headHtml(id, meta, issues)}
    <div class="segments">${segments.map(s => `<button class="segment">${s.name}${s.count === undefined ? "" : `<span class="segment-count ${s.fix ? "fix" : ""}">${s.count}</span>`}</button>`).join("")}</div>
    <div class="panel-body"></div>`;
  const buttons = root.querySelectorAll(".segment");
  const body = root.querySelector(".panel-body");
  const show = index => {
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", i === index));
    body.innerHTML = segments[index].html();
    body.scrollTop = 0;
    segments[index].after?.(body);
  };
  buttons.forEach((b, i) => b.addEventListener("click", () => show(i)));
  show(0);
  return show;
}

//------------------------------------//
// TABS
//------------------------------------//

const GROUP_NAMES = { fix: "To fix", note: "Notes", pass: "Passed" };
const GROUP_EMPTY = { fix: "Nothing to fix on this page.", note: "No notes for this page.", pass: "No checks passed yet." };

function renderOverview(data, rows) {
  const url = new URL(data.url);
  const groups = { fix: [], note: [], pass: [] };
  rows.forEach(r => groups[statusOf(r.result)].push(r));
  const fixes = groups.fix.length;
  const eligible = data.google.eligible;

  panel("overview").innerHTML = `
    ${headHtml("overview", `<span title="${escapeHtml(data.url)}">${escapeHtml(url.host + url.pathname)}</span>`, fixIssues(rows))}
    <div class="hero">
      <h1>${fixes ? plural(fixes, "thing") : "Nothing"}<em>to fix.</em></h1>
      <div class="verdict">
        <p>${svg(STATUS_ICONS[eligible ? "pass" : "fix"], 16)}<span>${eligible ? "No blockers for Google Search or its AI features." : "Blocked from Google Search or its AI features."}</span></p>
        ${eligible ? "" : `<button type="button" data-tab="ai">See why ${svg(ICONS.arrow, 14)}</button>`}
      </div>
      <div class="facts">${Object.keys(groups).map(key =>
        `<button class="fact ${key}" data-group="${key}"><b>${groups[key].length}</b><span>${GROUP_NAMES[key]}</span></button>`).join("")}</div>
    </div>
    <div class="panel-body"></div>`;

  const root = panel("overview");
  const body = root.querySelector(".panel-body");
  const show = key => {
    root.querySelectorAll(".fact").forEach(b => b.setAttribute("aria-pressed", b.dataset.group === key));
    const bar = key === "fix" ? fixBar(fixIssues(groups.fix), `All ${plural(fixes, "issue")} to fix on this page`)
      : key === "note" ? fixBar(noteIssues(groups.note), "Suggestions from the notes", "note") : "";
    body.innerHTML = groups[key].length ? bar + renderRows(groups[key]) : empty(GROUP_EMPTY[key]);
    body.scrollTop = 0;
  };
  root.querySelector(".facts").addEventListener("click", e => {
    const fact = e.target.closest(".fact");
    if (fact) show(fact.dataset.group);
  });
  root.querySelector(".verdict button")?.addEventListener("click", () => showTab("ai"));
  show(Object.keys(groups).find(key => groups[key].length) || "fix");
}

function searchPreview(data) {
  const { meta } = data;
  const url = new URL(data.url);
  const crumbs = [url.origin, ...url.pathname.split("/").filter(Boolean)].join(" › ");
  return `
    <figure class="preview">
      <figcaption><b>Search result preview</b>Google may choose different text</figcaption>
      <div class="serp">
        <div class="preview-site">
          ${/^https?:/i.test(meta.favicon) ? `<img class="preview-icon" src="${escapeHtml(meta.favicon)}" alt="" width="26" height="26">` : `<span class="preview-icon"></span>`}
          <div><div>${escapeHtml(meta.og["og:site_name"] || url.hostname)}</div><div class="preview-url">${escapeHtml(crumbs)}</div></div>
        </div>
        <div class="preview-title">${escapeHtml(meta.title || "No title")}</div>
        <div class="preview-text">${escapeHtml(meta.description || "No description. Google will pick text from the page.")}</div>
      </div>
    </figure>`;
}

function tagList(tags) {
  const entries = Object.entries(tags);
  return entries.length
    ? `<dl class="tags">${entries.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join("")}</dl>`
    : empty("None on this page.");
}

function renderMeta(data, rows) {
  const { meta } = data;
  const url = encodeURIComponent(currentUrl);
  const button = (href, text) => `<a class="button" href="${href}" target="_blank">${text}${svg(ICONS.external, 14)}</a>`;
  const only = id => rows.filter(r => r.id === id);
  renderSegments("meta", summary(rows), [
    { name: "Checks", count: countFixes(rows) || undefined, fix: true, html: () => sectionBar(rows, "Meta checks") + searchPreview(data) + `<div class="rows">${renderRows(rows)}</div>` },
    { name: "Open Graph", count: Object.keys(meta.og).length, html: () => sectionBar(only("opengraph"), "Open Graph") + tagList(meta.og) },
    { name: "Twitter", count: Object.keys(meta.twitter).length, html: () => tagList(meta.twitter) },
    { name: "JSON-LD", count: meta.jsonld.length, html: () => sectionBar(only("jsonld"), "Structured data") + (meta.jsonld.length
      ? `<div class="actions">${button(`https://search.google.com/test/rich-results?url=${url}`, "Test rich results")}${button(`https://validator.schema.org/#url=${url}`, "Validate schema")}</div>` +
        meta.jsonld.map(j => `<pre>${escapeHtml(JSON.stringify(j, null, 2))}</pre>`).join("")
      : empty("No JSON-LD on this page.")) }
  ], fixIssues(rows));
}

function renderHeadings(data, rows) {
  const { headings, headingElements } = data.content;
  const list = items => items.length
    ? `<div class="outline">${items.map(h => `<div class="${h.tag.toLowerCase()}" style="padding-left:calc(var(--pad) + ${(Number(h.tag[1]) - 1) * 20}px)"><span class="tag">${h.tag}</span><span>${escapeHtml(h.text) || `<span class="missing">Empty</span>`}</span></div>`).join("")}</div>`
    : empty("No headings here.");
  const bar = () => sectionBar(rows, "Main heading");
  renderSegments("headings", plural(headingElements.length, "heading"), [
    { name: "Outline", count: headingElements.length, html: () => bar() + list(headingElements) },
    ...Object.keys(headings).filter(tag => headings[tag]).map(tag =>
      ({ name: tag, count: headings[tag], html: () => (tag === "H1" ? bar() : "") + list(headingElements.filter(h => h.tag === tag)) }))
  ], fixIssues(rows));
}

// A list row from the page, with a copy button when one prompt can fix it.
const itemRow = (media, title, url, issues, what) => `
  <div class="item">
    ${media}
    <div class="item-main">
      <div class="item-title">${title}</div>
      <div class="item-url">${url}</div>
    </div>
    ${issues.length ? copyButton(promptKey(issues, what), what.toLowerCase()) : ""}
  </div>`;

function renderLinks(data, rows) {
  const { links } = data.content;
  const host = new URL(data.url).hostname;
  const isInternal = l => { try { return new URL(l.href).hostname === host; } catch { return false; } };
  const noText = l => l.text === "";
  const shortText = l => l.text.length > 0 && l.text.length < 3;
  const linkIssues = l => noText(l) ? [linkTextIssue([l])] : (shortText(l) ? [shortLinkIssue([l])] : []);
  const list = items => items.length
    ? items.map(l => itemRow("",
        `${escapeHtml(l.text) || `<span class="missing">No link text</span>`}${l.rel ? `<span class="tag">${escapeHtml(l.rel)}</span>` : ""}`,
        pageLink(l.href), linkIssues(l), noText(l) ? "This link's missing text" : "This link's short text")).join("")
    : empty("No links here.");
  const segment = (name, test, fix, bar = () => "") => {
    const items = links.fullList.filter(test);
    return { name, count: items.length, fix: fix && items.length > 0, html: () => bar(items) + list(items) };
  };
  renderSegments("links", plural(links.fullList.length, "link"), [
    segment("All", () => true, false, () => fixBar(fixIssues(rows), "Links")),
    segment("Internal", isInternal, false, () => fixBar(fixIssues(rows.filter(r => r.id === "internalLinks")), "Internal links")),
    segment("External", l => !isInternal(l)),
    segment("Nofollow", l => l.rel.toLowerCase().includes("nofollow")),
    segment("No text", noText, true, items => items.length ? fixBar([linkTextIssue(items)], "Links without text") : ""),
    segment("Short text", shortText, true, items => items.length ? fixBar([shortLinkIssue(items)], "Links with very short text") : "")
  ], fixIssues(rows));
}

function renderImages(data, rows) {
  const { images } = data.content;
  const noSrcset = new Set(images.listWithoutSrcset);
  const bySrc = new Map();
  [...images.listWithAlt, ...images.listWithoutAlt.map(src => ({ src, alt: "" }))].forEach(i => { if (!bySrc.has(i.src)) bySrc.set(i.src, i); });
  const all = [...bySrc.values()];
  const srcsetFails = !audit.srcset.ok;
  const imageIssues = i => [...(i.alt ? [] : [altIssue([i.src])]), ...(noSrcset.has(i.src) ? [srcsetIssue([i.src])] : [])];
  const list = items => items.length
    ? items.map(i => itemRow(
        /^(https?:|data:image\/)/i.test(i.src) ? `<img src="${escapeHtml(i.src)}" alt="" loading="lazy">` : `<span class="thumb"></span>`,
        `${escapeHtml(i.alt) || `<span class="missing">No alt text</span>`}${noSrcset.has(i.src) ? `<span class="tag">no srcset</span>` : ""}`,
        pageLink(i.src.length > 300 ? i.src.slice(0, 80) + "…" : i.src), imageIssues(i), "This image")).join("")
    : empty("No images here.");
  const segment = (name, test, fix, bar = () => "") => {
    const items = all.filter(test);
    return { name, count: items.length, fix: fix && items.length > 0, html: () => bar(items) + list(items) };
  };
  renderSegments("images", plural(all.length, "image"), [
    segment("All", () => true, false, () => sectionBar(rows, "Images")),
    segment("No alt text", i => !i.alt, true, items => items.length ? fixBar([altIssue(items.map(i => i.src))], "Images without alt text") : ""),
    segment("With alt text", i => i.alt),
    segment("No srcset", i => noSrcset.has(i.src), srcsetFails,
      items => items.length ? fixBar([srcsetIssue(items.map(i => i.src))], "Images without srcset", srcsetFails ? "fix" : "note") : "")
  ], fixIssues(rows));
}

function renderIndexing(data) {
  const { wellKnown } = data.google;
  renderPanel("indexing", sectionBar(wellKnown, "Well-known paths") + renderRows(wellKnown), summary(wellKnown), fixIssues(wellKnown));
}

//------------------------------------//
// ROBOTS: what keeps each crawler out of this page, like a robots exclusion checker
//------------------------------------//

const ROBOTS_LINES = 1500;
const STATE_NAMES = { allowed: "Allowed", warning: "Warning", blocked: "Blocked" };

function robotsHeadline(result) {
  const { crawler, verdict } = result;
  const what = crawler.names.length ? "crawl and index" : "crawl";
  if (verdict.state === "blocked") return { title: `${crawler.name} is kept out of this page`, text: verdict.reasons.join(" · ") };
  if (verdict.state === "warning") return { title: `${crawler.name} can ${what} this page, with warnings`, text: verdict.reasons.join(" · ") };
  return { title: `${crawler.name} can ${what} this page`,
    text: crawler.names.length ? "Nothing in robots.txt, the robots meta tag or the X-Robots-Tag header keeps it out." : "robots.txt allows it. Only robots.txt is checked for this crawler." };
}

function renderRobots(data) {
  const { robots, wellKnown } = data.google;
  const results = CRAWLERS.map(c => c.id === "googlebot" ? robots : evaluateRobotsExclusion(data, c));
  const rows = robots.rows;
  let current = robots;
  let shown = 0;

  const select = () => `
    <label class="rx-pick" title="The crawler to check this page for">${svg(TABS.find(t => t.id === "robots").icon, 16)}<select data-crawler-select aria-label="Crawler">${["search", "ai"].map(kind =>
      `<optgroup label="${kind === "search" ? "Search engines" : "AI crawlers"}">${CRAWLERS.filter(c => c.kind === kind).map(c =>
        `<option value="${c.id}" ${c.id === current.crawler.id ? "selected" : ""}>${c.name}</option>`).join("")}</optgroup>`).join("")}</select></label>`;
  const stateIcon = state => svg(STATUS_ICONS[state === "allowed" ? "pass" : state === "warning" ? "note" : "fix"], 18);

  const pageView = () => {
    shown = 0;
    const head = robotsHeadline(current);
    const google = current === robots;
    return `
      <div class="rx-verdict ${current.verdict.state}">
        <span class="rx-icon">${stateIcon(current.verdict.state)}</span>
        <div class="rx-text"><b>${escapeHtml(head.title)}</b><span title="${escapeHtml(head.text)}">${escapeHtml(head.text)}</span></div>
      </div>
      ${google ? sectionBar(rows, "Robots exclusion") : `<p class="rx-note">For reference: only Googlebot's checks count as issues and get fix prompts.</p>`}
      ${renderRows(current.rows)}`;
  };

  const crawlersView = () => {
    shown = 1;
    const robotsCell = r => { const row = r.rows.find(x => x.id.endsWith("crawl")); return `<span class="rx-cell ${statusOf(row.result)}" title="${escapeHtml(row.value)}">${row.result.ok ? "Allowed" : "Blocked"}</span>`; };
    const rulesCell = r => {
      if (!r.crawler.names.length) return `<span class="rx-cell muted">Not checked</span>`;
      const noindex = r.rows.filter(x => /(metaRobots|xRobotsTag)$/.test(x.id) && !x.result.ok);
      return `<span class="rx-cell ${noindex.length ? "fix" : "pass"}">${noindex.length ? "noindex" : "index"}</span>`;
    };
    const line = r => `
      <tr data-crawler="${r.crawler.id}" tabindex="0" ${r === current ? `aria-current="true"` : ""}>
        <td><b>${escapeHtml(r.crawler.name)}</b><small>${escapeHtml(r.crawler.engine || "AI crawler")}</small></td>
        <td>${robotsCell(r)}</td><td>${rulesCell(r)}</td>
        <td><span class="rx-state ${r.verdict.state}">${STATE_NAMES[r.verdict.state]}</span><small title="${escapeHtml(r.verdict.reasons.join(", "))}">${escapeHtml(r.verdict.reasons.join(", "))}</small></td>
        <td class="rx-go">${svg(ICONS.chevron, 14)}</td>
      </tr>`;
    const group = (kind, label) => `<tr class="rx-group"><th colspan="5">${label}</th></tr>${results.filter(r => r.crawler.kind === kind).map(line).join("")}`;
    return `
      <table class="rx-table">
        <thead><tr><th>Crawler</th><th>robots.txt</th><th>Meta &amp; header</th><th>Result</th><th></th></tr></thead>
        <tbody>${group("search", "Search engines")}${group("ai", "AI crawlers")}</tbody>
      </table>
      <p class="rx-foot">Open a crawler to see each rule. Blocking AI crawlers is a choice: Google-Extended does not affect Google Search.</p>`;
  };

  const fileView = () => {
    shown = 2;
    const file = data.files.robots;
    const fileRows = [...rows, ...wellKnown].filter(r => r.id === "crawl" || r.id === "robotsFile");
    if (file.status !== 200 || looksLikeHtml(file)) return sectionBar(fileRows, "robots.txt") + empty(file.status >= 400 && file.status < 500
      ? `No robots.txt (HTTP ${file.status}). Every crawler may crawl the whole site.` : "No readable robots.txt.");
    const { rule } = current;
    const lines = file.text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
    const match = rule.line
      ? `<b>${escapeHtml(current.crawler.name)}</b>: line ${rule.line}, <code>${escapeHtml(rule.rule)}</code> in the <code>user-agent: ${escapeHtml(rule.group)}</code> group`
      : `<b>${escapeHtml(current.crawler.name)}</b>: no rule matches this URL, so it is allowed`;
    return `${sectionBar(fileRows, "robots.txt")}
      <div class="rx-match ${rule.line ? (rule.allowed ? "pass" : "fix") : "pass"}">${match}</div>
      <div class="rx-file">${lines.slice(0, ROBOTS_LINES).map((text, i) =>
        `<div class="${i + 1 === rule.line ? `hit ${rule.allowed ? "allow" : "block"}` : ""}"><span>${i + 1}</span><code>${escapeHtml(text) || " "}</code></div>`).join("")}
        ${lines.length > ROBOTS_LINES ? `<p class="rx-foot">…and ${(lines.length - ROBOTS_LINES).toLocaleString("en-US")} more lines.</p>` : ""}</div>`;
  };

  const blockedCount = results.filter(r => r.verdict.state === "blocked").length;
  const show = renderSegments("robots", `<span class="${robots.verdict.state === "blocked" ? "fix" : ""}">Googlebot: ${STATE_NAMES[robots.verdict.state].toLowerCase()}</span>`, [
    { name: "This page", count: countFixes(rows) || undefined, fix: true, html: pageView },
    { name: "Crawlers", count: blockedCount ? `${blockedCount} blocked` : `${results.length}`, html: crawlersView },
    { name: "robots.txt", html: fileView, after: body => body.querySelector(".rx-file .hit")?.scrollIntoView({ block: "center" }) }
  ], fixIssues(rows));

  // The crawler picker sits in the segment strip: it applies to This page and robots.txt.
  const root = panel("robots");
  root.querySelector(".segments").insertAdjacentHTML("beforeend", select());
  const pick = id => {
    current = results.find(r => r.crawler.id === id) || robots;
    root.querySelector("[data-crawler-select]").value = current.crawler.id;
  };
  root.addEventListener("change", e => {
    if (!e.target.matches("[data-crawler-select]")) return;
    pick(e.target.value);
    // From the Crawlers table, a pick opens that crawler's page.
    show(shown === 1 ? 0 : shown);
  });
  const open = row => { pick(row.dataset.crawler); show(0); };
  root.addEventListener("click", e => { const row = e.target.closest("tr[data-crawler]"); if (row) open(row); });
  root.addEventListener("keydown", e => { const row = e.target.closest("tr[data-crawler]"); if (row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(row); } });
}

function renderAi(data) {
  const { eligibility, controls, agents } = data.google;
  // The first eligibility row sums up the others, so it is not counted.
  const segment = (name, rows, counted = rows) => ({ name, count: countFixes(counted) || undefined, fix: true, html: () => sectionBar(counted, name) + renderRows(rows) });
  renderSegments("ai", summary([...eligibility.slice(1), ...agents]), [
    segment("Google AI features", eligibility, eligibility.slice(1)), segment("Usage controls", controls), segment("AI agents", agents)
  ], fixIssues([...eligibility.slice(1), ...agents]));
}

//------------------------------------//
// WHOLE SITE: starts a scan of every page in the sitemap, in its own tab (scan.html)
//------------------------------------//

function renderSite(data) {
  let origin = "";
  try { origin = new URL(data ? data.url : currentUrl).origin; } catch { /* not a web page */ }
  if (!/^https?:/.test(origin)) origin = "";
  const files = data ? data.sitemaps.files : [];
  const first = files[0];
  const sitemap = first ? first.url : (origin ? origin + "/sitemap.xml" : "");
  const locs = [...new Set(files.filter(f => f.parsed && f.parsed.type !== "index").flatMap(f => f.parsed.locs))];
  const complete = data && data.sitemaps.complete;
  const count = locs.length ? `${locs.length.toLocaleString("en-US")}${complete ? "" : "+"}` : "";
  const section = data ? sectionOf(data.url) : "";
  const inSection = section ? locs.filter(u => { try { return new URL(u).pathname.startsWith(section); } catch { return false; } }).length : 0;
  const hint = !data ? "" : first && first.parsed
    ? (data.sitemaps.inRobots ? "Found in robots.txt" : "Found at the usual address")
    : "No sitemap found here. Enter your sitemap's address.";
  const hintClass = first && first.parsed ? "" : " missing";
  const choice = (scope, label, detail, checked) =>
    `<button type="button" role="radio" aria-checked="${checked}" data-scope="${scope}">${label}<span>${escapeHtml(detail)}</span></button>`;

  renderPanel("site", `
    <p class="ws-intro">Audit every page in the sitemap, not only this one. You get a site report with the biggest bottlenecks, a report for each page, and CSV files to give an AI agent.</p>
    <div class="ws-row">
      <label for="ws-sitemap">Sitemap</label>
      <div>
        <div class="ws-field"><input id="ws-sitemap" type="url" spellcheck="false" placeholder="https://example.com/sitemap.xml" value="${escapeHtml(sitemap)}"></div>
        ${hint ? `<p class="ws-hint${hintClass}" id="ws-hint">${hint}</p>` : ""}
      </div>
    </div>
    <div class="ws-row">
      <span class="ws-label">Pages</span>
      <div class="ws-choice" role="radiogroup" aria-label="Pages to audit">
        ${choice("all", "All", count ? `${count} pages` : "every page", true)}
        ${section && inSection && inSection < locs.length ? choice(`section:${section}`, "This section", `${section} · ${inSection.toLocaleString("en-US")}`, false) : ""}
        ${choice("sample", "A sample", `first ${SCAN_SAMPLE}`, false)}
      </div>
    </div>
    <div class="ws-row">
      <span class="ws-label">Read pages</span>
      <div class="ws-modes" role="radiogroup" aria-label="How to read pages">
        <button type="button" role="radio" aria-checked="true" data-mode="served" data-rate="15">
          <b>As served</b><span class="ws-time"></span>
          <small>The HTML your server sends. Fast, and what Googlebot reads first.</small>
        </button>
        <button type="button" role="radio" aria-checked="false" data-mode="rendered" data-rate="3">
          <b>As rendered</b><span class="ws-time"></span>
          <small>Runs JavaScript in a minimized window, like this page's audit. For apps built in the browser.</small>
        </button>
      </div>
    </div>
    <div class="ws-start">
      <button type="button" class="btn primary ws-go" id="ws-go">${svg(ICONS.arrow, 16)}<span id="ws-go-label">Audit the site</span></button>
      <p>Opens in its own tab, so you can close this popup. The report opens there when the scan ends, and you can download it as a ZIP.</p>
    </div>
    <div class="ws-last" id="ws-last" hidden></div>`, origin ? `${new URL(origin).host}${count ? ` · ${count} pages in the sitemap` : ""}` : "");

  const root = panel("site");
  const pagesFor = scope => scope === "all" ? locs.length : scope === "sample" ? Math.min(SCAN_SAMPLE, locs.length || SCAN_SAMPLE) : inSection;
  const picked = sel => root.querySelector(`${sel} [aria-checked="true"]`);
  const edited = () => root.querySelector("#ws-sitemap").value.trim() !== sitemap;
  const update = () => {
    const pages = edited() ? 0 : pagesFor(picked(".ws-choice").dataset.scope);
    root.querySelectorAll(".ws-modes button").forEach(b => {
      const minutes = pages / Number(b.dataset.rate) / 60;
      b.querySelector(".ws-time").textContent = !pages ? "" : minutes < 1 ? "under 1 min" : `about ${Math.round(minutes)} min`;
    });
    root.querySelector("#ws-go-label").textContent = pages ? `Audit ${pages.toLocaleString("en-US")} pages` : "Audit the site";
  };
  root.addEventListener("click", e => {
    const option = e.target.closest("[role=radio]");
    if (option) {
      option.parentElement.querySelectorAll("[role=radio]").forEach(b => b.setAttribute("aria-checked", b === option));
      update();
    }
    if (e.target.closest("#ws-go")) {
      const input = root.querySelector("#ws-sitemap");
      let url;
      try { url = new URL(input.value.trim()); } catch { /* checked below */ }
      if (!url || !/^https?:$/.test(url.protocol)) { input.focus(); return showToast("Enter the full address of your sitemap, starting with https://"); }
      const query = new URLSearchParams({ sitemap: url.href, scope: picked(".ws-choice").dataset.scope, mode: picked(".ws-modes").dataset.mode });
      chrome.tabs.create({ url: chrome.runtime.getURL(`scan.html?${query}`) });
      window.close();
    }
  });
  root.querySelector("#ws-sitemap").addEventListener("input", update);
  update();

  loadLastScanSummary().then(last => {
    if (!last) return;
    const box = root.querySelector("#ws-last");
    const when = new Date(last.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    box.innerHTML = `<span class="ws-last-label">Last scan</span><span class="ws-last-text">${escapeHtml(new URL(last.siteUrl).host)} · ${when} · ${last.pages.toLocaleString("en-US")} pages · <b>${last.pagesToFix.toLocaleString("en-US")} to fix</b></span><button type="button" class="btn small" id="ws-open">Open report</button>`;
    box.hidden = false;
    box.querySelector("#ws-open").addEventListener("click", () => { chrome.tabs.create({ url: chrome.runtime.getURL("report.html") }); window.close(); });
  }).catch(() => { /* no scan yet */ });
}

function renderTools() {
  const url = encodeURIComponent(currentUrl);
  const tools = [
    ["PageSpeed Insights", "Speed and accessibility on mobile and desktop", `https://pagespeed.web.dev/report?url=${url}`],
    ["Rich Results Test", "Which Google rich results the page can get", `https://search.google.com/test/rich-results?url=${url}`],
    ["Schema.org Validator", "Checks structured data", `https://validator.schema.org/#url=${url}`],
    ["W3C Validator", "Checks HTML syntax", `https://validator.w3.org/nu/?doc=${url}`],
    ["LLMs.txt Generator", "For AI services that read llms.txt. Google Search ignores it", "https://chromewebstore.google.com/detail/llmstxt-generator/hkfhiobimmpeimihkebmpmppjlkofjie"]
  ];
  renderPanel("tools", `<div class="tools">${tools.map(([name, text, href]) =>
    `<a class="tool" href="${href}" target="_blank"><b>${name}</b>${text}${svg(ICONS.external, 16)}</a>`).join("")}</div>
    <p class="tools-note">Each tool opens with this page's address filled in.</p>`, "Opens in a new tab");
}

function renderAbout() {
  const version = chrome.runtime.getManifest().version;
  renderPanel("about", `
    <div class="about">
      <span class="eyebrow">SEO Auditor ${version}</span>
      <h3>Checks this page against <em>Google's Search documentation.</em></h3>
      <p>It runs in your browser and only contacts the site you are auditing.</p>
    </div>
    <div class="links">
      <a href="https://github.com/plainsignal/seo-auditor" target="_blank">Source code <span>GitHub →</span></a>
      <a href="https://plainsignal.com/?utm_source=seo_auditor_chrome_extension&utm_medium=chrome_extension&utm_campaign=tools" target="_blank">PlainSignal, privacy-focused website analytics <span>plainsignal.com →</span></a>
    </div>`, `v${version}`);
}

function renderAll(data) {
  pageData = data;
  const checks = pageChecks(data, audit);
  const { eligibility, agents, wellKnown } = data.google;

  // The first eligibility row sums up the others; the overview shows it as the verdict.
  const all = overviewChecks(data, checks);
  renderOverview(data, all);
  renderMeta(data, checks.meta);
  renderHeadings(data, checks.headings);
  renderLinks(data, checks.links);
  renderImages(data, checks.images);
  renderRobots(data);
  renderIndexing(data);
  renderAi(data);
  renderSite(data);
  renderTools();
  renderAbout();

  setCount("overview", countFixes(all));
  setCount("meta", countFixes(checks.meta));
  setCount("headings", countFixes(checks.headings));
  setCount("links", countFixes(checks.links));
  setCount("images", countFixes(checks.images));
  setCount("robots", countFixes(data.google.robots.rows));
  setCount("indexing", countFixes(wellKnown));
  setCount("ai", countFixes(eligibility.slice(1)) + countFixes(agents));
}
