//------------------------------------------------------------------//
// The whole-site report: from the scan's results to the data of the
// report's views, its CSV files and the files of its ZIP.
// Pure functions (no DOM, no chrome.*), so node tests them.
//
// A scan result is { siteUrl, date, mode, scope, seconds, sitemap,
//   pages: [{ url, title, rows, prompt, error }], site: { rows, prompt } },
// where rows come from auditEntry() in site-audit.js.
//------------------------------------------------------------------//

const REPORT_CATEGORIES = [
  // A page with an issue to fix here is not indexable. "index" is the same check in scans made before the Robots tab.
  { id: "robots", label: "Robots", about: "Pages Google cannot crawl or index: an error status, robots.txt, or noindex in the robots meta tag or X-Robots-Tag", checks: ["status", "crawl", "metaRobots", "xRobotsTag", "index"] },
  { id: "indexing", label: "Indexing", about: "Sitemap inclusion, crawlable links and robots rules Google no longer uses", checks: ["crawlLinks", "sitemapInclusion", "unusedRules"] },
  { id: "meta", label: "Meta tags", about: "Title, description, canonical and the other head tags", checks: ["title", "description", "canonical", "robots", "jsonld", "hreflang", "opengraph", "language", "viewport", "charset", "favicon"] },
  { id: "content", label: "Headings & text", about: "Main heading and the amount of text", checks: ["h1", "words"] },
  { id: "links", label: "Links", about: "Internal links and link text", checks: ["internalLinks", "emptyAnchors", "shortAnchors"] },
  { id: "images", label: "Images", about: "Alt text and responsive images", checks: ["images", "srcset"] },
  { id: "ai", label: "AI features", about: "Snippets for AI Overviews and AI Mode, and AI agent readiness", checks: ["snippet", "nosnippet", "fields", "buttons", "fakeButtons", "tinyControls"] }
];

const CSV_COLUMNS = [
  ["url", "The page's address"], ["page_title", "Its <title>"], ["category", "robots, indexing, meta, content, links, images or ai"],
  ["check_id", "The check, such as canonical or images"], ["check", "The check's name"], ["severity", "fix; note only in notes.csv and all-issues.csv"],
  ["found", "What the audit found on the page"], ["problem", "Why it is an issue"], ["fix", "What to change"],
  ["elements", "The exact images, links or controls, separated by |"], ["docs", "Google's documentation"], ["page_report", "The page's report in the ZIP"]
];

// An unknown check goes to Indexing, never to Robots, so it cannot flag a page as not indexable.
function reportCategoryOf(id) {
  const category = REPORT_CATEGORIES.find(c => c.checks.includes(id));
  return category ? category.id : "indexing";
}

const fixTask = fix => fix ? fix.task.replace(/ in page \S+$/, "") : "";

// Pages worst first, each with a file name (slug) that is unique in the report.
function prepareReport(scan) {
  const used = new Set();
  const slugOf = url => {
    let path = url;
    try { path = new URL(url).pathname; } catch { /* keep the text */ }
    const base = (path.replace(/\.html?$/, "").replace(/^\/|\/$/g, "") || "home")
      .replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 80) || "page";
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    return slug;
  };
  const pages = scan.pages.map(p => {
    let path = p.url;
    try { path = new URL(p.url).pathname + new URL(p.url).search; } catch { /* keep the text */ }
    return {
      ...p, path, title: p.title || "",
      fixes: p.rows.filter(r => r.status === "fix"), notes: p.rows.filter(r => r.status === "note")
    };
  });
  pages.sort((a, b) => (b.error ? 1 : 0) - (a.error ? 1 : 0) || b.fixes.length - a.fixes.length ||
    b.notes.length - a.notes.length || a.path.localeCompare(b.path));
  pages.forEach(p => { p.slug = slugOf(p.url); });

  const checks = new Map();
  for (const p of pages) for (const r of p.rows) {
    if (!checks.has(r.id)) checks.set(r.id, { id: r.id, label: r.label, link: r.link, cat: reportCategoryOf(r.id), fix: 0, note: 0, pass: 0, task: "", how: "" });
    const c = checks.get(r.id);
    c[r.status]++;
    if (r.fix && !c.task) { c.task = fixTask(r.fix); c.how = r.fix.how; }
  }
  return { pages, checks: [...checks.values()] };
}

const trimText = (text, max) => {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
};

// What the overview, category, check and page list views need, kept small.
// mode: "zip" for the files of the ZIP, "ext" for the report inside the extension.
function reportIndexData(scan, prepared, mode) {
  const { pages, checks } = prepared;
  const ids = checks.map(c => c.id);
  const csvRows = {};
  for (const c of REPORT_CATEGORIES) csvRows[c.id] = pages.reduce((n, p) => n + p.fixes.filter(r => reportCategoryOf(r.id) === c.id).length, 0);
  const siteUrl = scan.siteUrl.replace(/\/$/, "");
  return {
    mode, site: siteUrl, host: new URL(scan.siteUrl).host, date: scan.date, seconds: scan.seconds || 0,
    scanMode: scan.mode || "", scope: scan.scope || "", sitemap: scan.sitemap || "",
    categories: REPORT_CATEGORIES.map(c => ({ id: c.id, label: c.label, about: c.about, csvRows: csvRows[c.id] })),
    checks,
    site_rows: scan.site.rows.map(r => ({ id: r.id, label: r.label, value: trimText(r.value, 90), status: r.status, reason: r.reason, link: r.link, fix: fixTask(r.fix) })),
    // [path, title, slug, issues: [check index, 1 to fix | 0 note, found, problem, elements], error]
    pages: pages.map(p => [p.path, trimText(p.title, 90), p.slug,
      [...p.fixes, ...p.notes].map(r => [ids.indexOf(r.id), r.status === "fix" ? 1 : 0, trimText(r.value, 140), trimText(r.reason, 160), r.fix ? r.fix.items.length : 0]),
      p.error ? trimText(p.error, 160) : ""]),
    csv: {
      all: pages.reduce((n, p) => n + p.fixes.length + p.notes.length, 0),
      notes: pages.reduce((n, p) => n + p.notes.length, 0),
      site: scan.site.rows.filter(r => r.status !== "pass").length
    }
  };
}

// One page's report, with its neighbours in the worst-first order.
function reportPageData(scan, prepared, index, mode) {
  const { pages } = prepared;
  const p = pages[index];
  const near = q => q ? [q.slug, q.path] : null;
  return {
    mode, host: new URL(scan.siteUrl).host, url: p.url, path: p.path, title: p.title, error: p.error || "",
    rank: index + 1, total: pages.length, prev: near(pages[index - 1]), next: near(pages[index + 1]), prompt: p.prompt,
    cats: REPORT_CATEGORIES.map(c => ({ id: c.id, label: c.label })),
    rows: p.rows.map(r => ({ id: r.id, cat: reportCategoryOf(r.id), label: r.label, value: r.value, status: r.status, reason: r.reason, link: r.link, fix: r.fix || null }))
  };
}

//------------------------------------//
// CSV files
//------------------------------------//

function csvLine(cols) {
  return cols.map(v => {
    // A cell that starts like a formula is quoted with a ' so spreadsheets show it as text.
    let s = String(v ?? "").replace(/\r?\n/g, " ");
    if (/^[=+\-@\t]/.test(s)) s = "'" + s;
    return /[",;]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",");
}

function reportCsvFiles(scan, prepared) {
  const { pages } = prepared;
  const head = csvLine(CSV_COLUMNS.map(c => c[0]));
  const row = (p, r) => csvLine([p.url, p.title, reportCategoryOf(r.id), r.id, r.label, r.status, r.value, r.reason,
    r.fix ? fixTask(r.fix) + (r.fix.how ? ". " + r.fix.how : "") : "", r.fix ? r.fix.items.join(" | ") : "", r.link, `pages/${p.slug}.html`]);
  const file = lines => [head, ...lines].join("\n") + "\n";
  const files = {};
  for (const c of REPORT_CATEGORIES) {
    files[`${c.id}.csv`] = file(pages.flatMap(p => p.fixes.filter(r => reportCategoryOf(r.id) === c.id).map(r => row(p, r))));
  }
  files["notes.csv"] = file(pages.flatMap(p => p.notes.map(r => row(p, r))));
  files["all-issues.csv"] = file(pages.flatMap(p => [...p.fixes, ...p.notes].map(r => row(p, r))));
  files["site-files.csv"] = [csvLine(["check_id", "check", "severity", "found", "problem", "fix", "docs"]),
    ...scan.site.rows.filter(r => r.status !== "pass").map(r => csvLine([r.id, r.label, r.status, r.value, r.reason, r.fix ? fixTask(r.fix) + ". " + r.fix.how : "", r.link]))].join("\n") + "\n";
  files["pages.csv"] = [csvLine(["url", "page_title", "to_fix", "notes", ...REPORT_CATEGORIES.map(c => c.id + "_to_fix"), "error", "page_report"]),
    ...pages.map(p => csvLine([p.url, p.title, p.fixes.length, p.notes.length,
      ...REPORT_CATEGORIES.map(c => p.fixes.filter(r => reportCategoryOf(r.id) === c.id).length), p.error || "", `pages/${p.slug}.html`]))].join("\n") + "\n";
  return files;
}

//------------------------------------//
// ZIP files
//------------------------------------//

const htmlText = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// JSON inside <script>: no "</script>" or "<!--" can end it early.
const scriptJson = value => JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

// The same page as report.html and page.html, with its data inline, for a folder on disk.
function reportHtml({ title, root, data, dataName, script, body = "" }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${htmlText(title)}</title>
  <link rel="icon" href="${root}assets/icons/icon48.png">
  <link rel="stylesheet" href="${root}assets/report.css">
</head>
<body>
${body}
  <script>window.${dataName} = ${scriptJson(data)};</script>
  <script src="${root}assets/${script}"></script>
</body>
</html>
`;
}

// assets: { "report.css": text, "report-view.js": text, "page-view.js": text, "instrument-sans.woff2": bytes, ... }
// Returns [{ path, data }] where data is a string or a Uint8Array, every path inside one folder.
function reportZipFiles(scan, assets) {
  const prepared = prepareReport(scan);
  const index = reportIndexData(scan, prepared, "zip");
  // A port's ":" and other characters Windows refuses in names become "-".
  const folder = `${index.host.replace(/[^a-z0-9.-]+/gi, "-")}-seo-report`;
  const files = [];
  const add = (path, data) => files.push({ path: `${folder}/${path}`, data });

  add("index.html", reportHtml({ title: `Site report: ${index.host} · SEO Auditor`, root: "", data: index, dataName: "REPORT", script: "report-view.js" }));
  prepared.pages.forEach((p, i) => {
    add(`pages/${p.slug}.html`, reportHtml({
      title: `${p.title || p.path} · Site report: ${index.host}`, root: "../",
      data: reportPageData(scan, prepared, i, "zip"), dataName: "PAGE", script: "page-view.js"
    }));
  });
  for (const [name, text] of Object.entries(reportCsvFiles(scan, prepared))) add(`csv/${name}`, text);
  for (const [name, data] of Object.entries(assets)) add(`assets/${name}`, data);
  add("README.txt", `SEO Auditor site report for ${index.host}, ${String(scan.date).slice(0, 10)}

index.html      Open this first: the overview, top bottlenecks, categories, every page.
pages/          One report per page. index.html links to them.
csv/            The issues as CSV files, to attach to an AI agent such as Claude Code:
  ${REPORT_CATEGORIES.map(c => `${c.id}.csv`).join(", ")}: the issues to fix, one file per category.
  notes.csv: optional notes, worth a look. all-issues.csv: both.
  pages.csv: one row per page. site-files.csv: robots.txt, sitemaps, llms.txt.
assets/         Fonts, style and scripts of the report.

Made by SEO Auditor, developed by PlainSignal: https://plainsignal.com/
`);
  return { folder, files };
}

if (typeof module !== "undefined") {
  module.exports = {
    REPORT_CATEGORIES, CSV_COLUMNS, reportCategoryOf, prepareReport, reportIndexData, reportPageData,
    reportCsvFiles, reportZipFiles, csvLine
  };
}
