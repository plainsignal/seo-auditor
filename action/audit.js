// Audits pages on disk in headless Chrome with the extension's own code:
// content.js scrapes each page, page-checks.js and google-criteria.js judge it,
// prompts.js writes the fix prompts.
const fs = require("node:fs");
const path = require("node:path");
const { Browser, findChrome } = require("./chrome.js");
const site = require("./site.js");
const { completeAudit } = require("../extension/page-checks.js");
const { auditEntry, SITE_CHECK_IDS, SKIPPED_CHECK_IDS } = require("../extension/site-audit.js");

const CONTENT_JS = fs.readFileSync(path.join(__dirname, "../extension/content.js"), "utf8");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function evaluate(tab, expression) {
  const { result, exceptionDetails } = await tab.send("Runtime.evaluate", { expression, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}

// Requests to the site are answered from disk. Others are blocked unless allowExternal,
// so third-party analytics never counts the audit as a visit.
function answerRequests(browser, tab, options) {
  return browser.on(tab.sessionId, "Fetch.requestPaused", ({ requestId, request }) => {
    const reply = site.serve(options.root, options.base, request.url);
    const call = reply.status
      ? tab.send("Fetch.fulfillRequest", {
          requestId, responseCode: reply.status, body: reply.body.toString("base64"),
          responseHeaders: [{ name: "Content-Type", value: reply.contentType }]
        })
      : options.allowExternal
        ? tab.send("Fetch.continueRequest", { requestId })
        : tab.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
    call.catch(() => { /* the page moved on */ });
  });
}

// A page that hangs Chrome fails on its own instead of stopping the job.
function withDeadline(promise, ms, url) {
  let timer;
  const deadline = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`Timed out auditing ${url}`)), ms); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

async function scrape(browser, url, options) {
  const tab = await browser.newPage();
  const stops = [answerRequests(browser, tab, options)];
  try {
    await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    await tab.send("Page.enable");
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    const loaded = new Promise(resolve => stops.push(browser.on(tab.sessionId, "Page.loadEventFired", resolve)));
    const { errorText } = await tab.send("Page.navigate", { url });
    if (errorText) throw new Error(`Chrome could not open ${url}: ${errorText}`);
    // A page that never finishes loading is audited as it stands.
    await Promise.race([loaded, sleep(options.timeout)]);
    const data = await evaluate(tab, `${CONTENT_JS}\n;scrapePage()`);
    // The HTML as served is parsed by the same page, as the popup parses it with DOMParser.
    const robotsTagsOf = html => evaluate(tab, `(() => {
      const served = new DOMParser().parseFromString(${JSON.stringify(html)}, "text/html");
      return Array.from(served.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]'))
        .map(tag => ({ name: tag.getAttribute("name"), content: tag.getAttribute("content") || "" }));
    })()`);
    return await completeAudit(data, { fetchFile: options.fetchFile, robotsTagsOf, sitemaps: options.sitemaps });
  } finally {
    stops.forEach(stop => stop());
    await browser.send("Target.closeTarget", { targetId: tab.targetId }).catch(() => {});
  }
}

// options: { root, source, siteUrl, pages, cleanUrls, allowExternal, ignore, chromePath, concurrency, timeout, onPage }.
// root is the site's folder; pages are paths relative to it. source(file) names a page in the prompts,
// such as its path in the repository.
async function auditPages(options) {
  const base = site.siteBase(options.siteUrl);
  const source = options.source || (file => site.toPosix(path.join(options.root, file)));
  const shared = {
    root: options.root, base, allowExternal: !!options.allowExternal, timeout: options.timeout || 20000,
    fetchFile: site.diskFetcher(options.root, base), sitemaps: new Map()
  };
  const browser = await Browser.launch(findChrome(options.chromePath));
  const pages = [];
  let siteChecks = null;
  try {
    const queue = options.pages.map((file, index) => ({ file, index }));
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const url = site.pageUrl(base, job.file, options.cleanUrls);
        let result;
        try {
          const data = await withDeadline(scrape(browser, url, shared), shared.timeout * 3, url);
          const entry = auditEntry(data, { ignore: options.ignore, source: source(job.file) });
          if (!siteChecks) siteChecks = entry.site;
          result = { file: job.file, ...entry.page, url };
        } catch (error) {
          result = { file: job.file, url, error: error.message, rows: [], prompt: "" };
        }
        pages[job.index] = result;
        if (options.onPage) options.onPage(result);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, options.concurrency || 4) }, worker));
  } finally {
    await browser.close();
  }
  return { siteUrl: base, pages, site: siteChecks || { rows: [], prompt: "" } };
}

module.exports = { auditPages, SITE_CHECKS: SITE_CHECK_IDS, SKIPPED: SKIPPED_CHECK_IDS };
