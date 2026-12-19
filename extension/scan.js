//------------------------------------------------------------------//
// The whole-site scan, in its own tab so closing the popup does not
// stop it. Reads the sitemap, audits each page (as served: the HTML
// parsed here; as rendered: opened in a minimized window), keeps the
// result in IndexedDB, then opens the report in this tab.
// scan.html?sitemap=<url>&scope=all|sample|section:/folder/&mode=served|rendered
//------------------------------------------------------------------//
(() => {
const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString("en-US");
const params = new URLSearchParams(location.search);
const sitemapUrl = params.get("sitemap") || "";
const scope = params.get("scope") || "all";
const rendered = params.get("mode") === "rendered";
const concurrency = rendered ? 3 : 6;

// ---------- fetching ----------
// Requests run without cookies, so they see what a signed-out crawler sees.
async function fetchFile(url) {
  try {
    const res = await fetch(url, { credentials: "omit", cache: "no-store" });
    let body = res.body;
    const gzip = /\.gz($|\?)/.test(url) && !res.headers.get("content-encoding");
    if (gzip && res.ok) body = body.pipeThrough(new DecompressionStream("gzip"));
    return {
      status: res.status, text: await new Response(body).text(), contentType: res.headers.get("content-type") || "",
      xRobotsTag: res.headers.get("x-robots-tag") || "", redirected: res.redirected, finalUrl: res.url
    };
  } catch {
    return { status: 0, text: "", contentType: "", xRobotsTag: "", redirected: false, finalUrl: url };
  }
}

// robots.txt, llms.txt and the other site files are the same for every page: fetch them once.
// A page's own HTML is kept only until its audit ends.
const cache = new Map();
const cachedFetch = url => {
  if (!cache.has(url)) cache.set(url, fetchFile(url));
  return cache.get(url);
};
const sitemaps = new Map();

function servedRobotsTags(html) {
  const served = new DOMParser().parseFromString(html, "text/html");
  return Array.from(served.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]'))
    .map(tag => ({ name: tag.getAttribute("name"), content: tag.getAttribute("content") || "" }));
}

// ---------- as served ----------
async function auditServed(url) {
  try {
    const res = await cachedFetch(url);
    if (res.status === 0) throw new Error("The page could not be fetched");
    if (!looksLikeHtml(res)) throw new Error(`Not an HTML page (${res.contentType.split(";")[0] || "unknown type"})`);
    const doc = new DOMParser().parseFromString(res.text, "text/html");
    // Relative links and images resolve against the page, not this tab.
    const baseHref = new URL(doc.querySelector("base[href]")?.getAttribute("href") || "", res.finalUrl || url).href;
    const base = doc.querySelector("base[href]") || doc.head.insertBefore(doc.createElement("base"), doc.head.firstChild);
    base.setAttribute("href", baseHref);
    const data = scrapePage(doc, url, false);
    await completeAudit(data, { fetchFile: cachedFetch, robotsTagsOf: servedRobotsTags, sitemaps });
    return auditEntry(data);
  } finally {
    cache.delete(url);
  }
}

// ---------- as rendered ----------
let renderWindow = null;
const freeTabs = [];

async function renderWindowId() {
  if (renderWindow) {
    try { await chrome.windows.get(renderWindow); return renderWindow; } catch { renderWindow = null; freeTabs.length = 0; }
  }
  const win = await chrome.windows.create({ state: "minimized", url: "about:blank" });
  renderWindow = win.id;
  return renderWindow;
}

function loaded(tabId, ms) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(listen); clearTimeout(timer); resolve(); };
    const listen = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const timer = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(listen);
  });
}

async function auditRendered(url) {
  const windowId = await renderWindowId();
  let tabId = freeTabs.pop();
  try {
    const wait = tabId => loaded(tabId, 30000);
    if (tabId === undefined) {
      const tab = await chrome.tabs.create({ windowId, url, active: false });
      tabId = tab.id;
      await wait(tabId);
    } else {
      const ready = wait(tabId);
      await chrome.tabs.update(tabId, { url });
      await ready;
    }
    // Content added by scripts right after load is included.
    await new Promise(resolve => setTimeout(resolve, 500));
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func: () => scrapePage() });
    if (!injection || !injection.result) throw new Error("Chrome did not let the extension read this page");
    const data = injection.result;
    await completeAudit(data, { fetchFile: cachedFetch, robotsTagsOf: servedRobotsTags, sitemaps });
    freeTabs.push(tabId);
    return auditEntry(data);
  } catch (error) {
    if (tabId !== undefined) chrome.tabs.remove(tabId).catch(() => {});
    throw error;
  }
}

function closeRenderWindow() {
  if (renderWindow) chrome.windows.remove(renderWindow).catch(() => {});
  renderWindow = null;
}
addEventListener("pagehide", closeRenderWindow);

// ---------- screen ----------
let paused = false, stopped = false, total = 0, done = 0, pagesToFix = 0, issues = 0, started = 0;
let siteChecks = null;
const counts = new Map();
const labels = new Map();

function setStatus(text, state = "") {
  $("status").className = "status-line" + (state ? " " + state : "");
  $("status-text").textContent = text;
}

function renderTop() {
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  if (!top.length) return;
  $("top").replaceChildren(...top.map(([id, n], i) => {
    const pct = Math.round(n / done * 100);
    const li = document.createElement("li");
    li.innerHTML = `<div><span class="rank">${String(i + 1).padStart(2, "0")}</span><span class="b-label"></span>
      <div class="meter"><div class="figures"><span><b>${fmt(n)}</b> ${n === 1 ? "page" : "pages"}</span><span>${pct}%</span></div><div class="bar"><i style="width:${pct}%"></i></div></div></div>`;
    li.querySelector(".b-label").textContent = labels.get(id);
    return li;
  }));
}

function addLog(page) {
  const fixes = page.rows.filter(r => r.status === "fix").length;
  const li = document.createElement("li");
  const path = document.createElement("span");
  try { path.textContent = new URL(page.url).pathname; } catch { path.textContent = page.url; }
  const state = document.createElement("span");
  if (page.error) { state.className = "e"; state.textContent = "not audited"; state.title = page.error; }
  else if (fixes) { state.className = "f"; state.textContent = `${fixes} to fix`; }
  else { state.className = "p"; state.textContent = "✓ nothing to fix"; }
  li.append(path, state);
  $("log").prepend(li);
  while ($("log").children.length > 30) $("log").lastChild.remove();
}

function renderProgress() {
  const pct = total ? Math.floor(done / total * 100) : 0;
  $("k-done").textContent = fmt(done);
  $("k-pages").textContent = fmt(pagesToFix);
  $("k-issues").textContent = fmt(issues);
  const seconds = (Date.now() - started) / 1000;
  if (done >= concurrency && seconds > 2) {
    const rate = done / seconds;
    const left = (total - done) / rate;
    $("k-left").textContent = left < 60 ? `${Math.ceil(left)} s` : `${Math.ceil(left / 60)} min`;
    $("k-rate").textContent = `About ${rate >= 10 ? Math.round(rate) : rate.toFixed(1)} pages a second`;
  }
  $("bar").firstElementChild.style.width = pct + "%";
  $("nav-pct").textContent = pct + "%";
  document.title = `${pct}% · Scanning ${$("host").textContent}`;
}

function onPage(entry) {
  done++;
  const page = entry.page;
  if (entry.site && !siteChecks) siteChecks = entry.site;
  const fixes = page.rows.filter(r => r.status === "fix");
  if (fixes.length) pagesToFix++;
  issues += fixes.length;
  fixes.forEach(r => { counts.set(r.id, (counts.get(r.id) || 0) + 1); labels.set(r.id, r.label); });
  addLog(page);
  if (!paused) setStatus(`Audited ${page.url}`);
  renderProgress();
  renderTop();
}

$("pause").addEventListener("click", () => {
  paused = !paused;
  $("pause").textContent = paused ? "Resume" : "Pause";
  if (paused) setStatus(`Paused at ${fmt(done)} of ${fmt(total)}. The pages being audited finish first.`, "paused");
  else setStatus("Resuming");
});
$("stop").addEventListener("click", () => {
  stopped = true;
  $("pause").disabled = $("stop").disabled = true;
  setStatus("Stopping: the pages being audited finish first");
});

function fail(message) {
  $("title").textContent = "The scan could not start";
  setStatus(message, "failed");
  $("k-left").textContent = "–";
}

async function main() {
  let site;
  try { site = new URL(sitemapUrl); } catch { return fail("The sitemap address is not a valid URL. Open the popup's Whole site tab and check it."); }
  $("host").textContent = site.host;
  $("when").textContent = `Started ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  const how = rendered ? "As rendered" : "As served";
  const what = scope === "sample" ? "a sample of " : scope.startsWith("section:") ? `${scope.slice(8)} · ` : "";
  $("sub").textContent = `${how} · ${sitemapUrl}`;

  const found = await sitemapPageUrls(sitemapUrl, fetchFile);
  const urls = scopeUrls(found.urls, scope);
  if (!urls.length) {
    return fail(found.failed.includes(sitemapUrl)
      ? `${sitemapUrl} could not be read as a sitemap.`
      : `The sitemap lists no pages${scope.startsWith("section:") ? ` in ${scope.slice(8)}` : ""}.`);
  }
  total = urls.length;
  $("title").textContent = `Auditing ${site.host}`;
  $("sub").textContent = `${how} · ${what}${fmt(total)} pages from ${sitemapUrl}`;
  $("k-of").textContent = `of ${fmt(total)}${found.truncated || found.urls.length > urls.length && scope === "all" ? " (limit reached)" : ""}`;
  $("workers").textContent = `${concurrency} at a time`;
  $("pause").disabled = $("stop").disabled = false;
  setStatus("Starting");
  started = Date.now();

  const results = await runScanQueue(urls, {
    concurrency, audit: rendered ? auditRendered : auditServed, onPage,
    control: { paused: () => paused, stopped: () => stopped }
  });
  closeRenderWindow();
  $("pause").disabled = $("stop").disabled = true;
  if (!results.length) return fail("Stopped before any page was audited.");

  setStatus("Building the report", "done");
  $("bar").classList.add("done");
  $("title").textContent = "Scan finished";
  const scan = {
    siteUrl: new URL(results[0].page.url).origin + "/", date: new Date().toISOString(),
    mode: rendered ? "rendered" : "served", scope, sitemap: sitemapUrl,
    seconds: (Date.now() - started) / 1000, stopped,
    pages: results.map(r => r.page), site: siteChecks || { rows: [], prompt: "" }
  };
  await saveLastScan(scan);
  location.replace("report.html?finished");
}

main().catch(error => fail(`The scan stopped: ${error.message}`));
})();
