//------------------------------------------------------------------//
// Whole-site scan: the pages to audit, from the sitemap, and a queue
// that audits them a few at a time. No DOM and no chrome.*: scan.js
// gives it the functions that fetch and audit, so node tests it.
//------------------------------------------------------------------//

const SCAN_MAX_PAGES = 10000;   // a ZIP without ZIP64 holds 65,535 files
const SCAN_MAX_SITEMAPS = 200;
const SCAN_SAMPLE = 100;

function siteScanHelpers() {
  return typeof module !== "undefined" ? require("./google-criteria.js") : { parseSitemap };
}

// Every page URL of a sitemap, following sitemap indexes (and .gz files, which fetchFile unpacks).
// Returns { urls, sitemaps, failed: [sitemap URLs that could not be read], truncated }.
async function sitemapPageUrls(start, fetchFile) {
  const { parseSitemap } = siteScanHelpers();
  const seen = new Set(), urls = new Set(), failed = [];
  let queue = [start], sitemaps = 0, truncated = false;
  while (queue.length && sitemaps < SCAN_MAX_SITEMAPS) {
    const batch = [...new Set(queue.filter(u => !seen.has(u)))].slice(0, SCAN_MAX_SITEMAPS - sitemaps);
    queue = queue.filter(u => !batch.includes(u) && !seen.has(u));
    batch.forEach(u => seen.add(u));
    const files = await Promise.all(batch.map(async url => ({ url, parsed: parseSitemap(await fetchFile(url)) })));
    for (const { url, parsed } of files) {
      sitemaps++;
      if (!parsed) { failed.push(url); continue; }
      if (parsed.type === "index") queue.push(...parsed.locs);
      else parsed.locs.filter(l => /^https?:\/\//i.test(l)).forEach(l => urls.add(l.trim()));
    }
  }
  if (queue.some(u => !seen.has(u))) truncated = true;
  return { urls: [...urls], sitemaps, failed, truncated };
}

// The folder of a page, such as /glossary/ for /glossary/ctr; "" for a page at the top.
function sectionOf(pageUrl) {
  try {
    const parts = new URL(pageUrl).pathname.split("/").filter(Boolean);
    return parts.length >= 2 ? `/${parts[0]}/` : "";
  } catch {
    return "";
  }
}

// scope: "all", "sample", or "section:/folder/".
function scopeUrls(urls, scope) {
  let picked = urls;
  if (scope === "sample") picked = urls.slice(0, SCAN_SAMPLE);
  else if (scope.startsWith("section:")) {
    const folder = scope.slice(8);
    picked = urls.filter(u => { try { return new URL(u).pathname.startsWith(folder); } catch { return false; } });
  }
  return picked.slice(0, SCAN_MAX_PAGES);
}

// Audits urls with `concurrency` workers. audit(url) gives a report entry or throws.
// control: { paused(), stopped() } is checked between pages; onPage(entry, done) after each one.
async function runScanQueue(urls, { concurrency, audit, onPage, control }) {
  const results = new Array(urls.length);
  let next = 0, done = 0;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const worker = async () => {
    while (next < urls.length && !control.stopped()) {
      if (control.paused()) { await wait(200); continue; }
      const index = next++;
      let entry;
      try {
        entry = await audit(urls[index]);
      } catch (error) {
        entry = { page: { url: urls[index], title: "", rows: [], prompt: "", error: error.message || String(error) }, site: null };
      }
      results[index] = entry;
      done++;
      onPage(entry, done);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return results.filter(Boolean);
}

if (typeof module !== "undefined") {
  module.exports = { sitemapPageUrls, sectionOf, scopeUrls, runScanQueue, SCAN_MAX_PAGES, SCAN_SAMPLE };
}
