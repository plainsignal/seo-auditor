// Run with: node --test
// The Robots tab: what keeps each crawler out of a page, and what the site report flags.
const test = require("node:test");
const assert = require("node:assert/strict");
const g = require("../extension/google-criteria.js");
const checks = require("../extension/page-checks.js");
const p = require("../extension/prompts.js");
const report = require("../extension/site-report.js");

const URL = "https://e.com/blog/post";
const crawler = id => g.CRAWLERS.find(c => c.id === id);
const robotsFile = text => ({ status: 200, text, contentType: "text/plain" });

// A scraped and fetched page, as completeAudit() leaves it.
function page({ robots = "", tags = [], rawTags = tags, header = "", link = "", canonical = URL, status = 200 } = {}) {
  return {
    url: URL,
    page: { status, text: "", contentType: "text/html", xRobotsTag: header, link, redirected: false, finalUrl: URL, rawRobotsTags: rawTags },
    files: { robots: robotsFile(robots), llms: { status: 404 }, llmsFull: { status: 404 }, ucp: { status: 404 }, assetLinks: { status: 404 } },
    sitemaps: { files: [], complete: true, inRobots: false },
    meta: { title: "Post", description: "d", canonical, canonicalRaw: canonical, canonicalCount: canonical ? 1 : 0, canonicalInHead: true, canonicalList: [canonical],
      robotsTags: tags, og: {}, twitter: {}, jsonld: [], jsonldErrors: 0, microdataTypes: [], hreflang: [], favicon: "", viewport: "v", charset: "utf-8" },
    agent: { nosnippet: 0, nosnippetInvalid: 0, uncrawlableLinks: 0, fields: 0, unlabelledFields: 0, buttons: 0, unnamedButtons: 0, fakeButtons: 0, tinyControls: 0, measured: true, elements: {} },
    content: { headings: { H1: 1 }, headingContents: { H1: ["Post"] }, images: { withAlt: 0, withoutAlt: 0, total: 0, withSrcset: 0, listWithoutAlt: [], listWithoutSrcset: [], listWithAlt: [] },
      links: { internal: 5, external: 0, emptyText: 0, shortText: 0, fullList: [] } },
    accessibility: { lang: "en" },
    wordCount: 100, charCount: 500
  };
}
const audited = data => { data.google = g.evaluateGoogleCriteria(data); data.audit = checks.evaluatePageChecks(data); return data; };
const row = (result, id) => result.rows.find(r => r.id === id || r.id.endsWith(":" + id));
const status = r => !r.result.ok ? "fix" : r.result.info ? "note" : "pass";

test("a page with nothing in the way is allowed for every crawler", () => {
  const data = page({ robots: "User-agent: *\nAllow: /" });
  for (const c of g.CRAWLERS) assert.equal(g.evaluateRobotsExclusion(data, c).verdict.state, "allowed", c.id);
});

test("robots.txt: the matching rule and its line, per crawler", () => {
  const data = page({ robots: "User-agent: *\nDisallow: /private\n\nUser-agent: GPTBot\nDisallow: /blog\n\nUser-agent: Googlebot\nDisallow: /blog/post\n" });
  const gpt = g.evaluateRobotsExclusion(data, crawler("gptbot"));
  assert.equal(gpt.verdict.state, "blocked");
  assert.deepEqual([gpt.rule.rule, gpt.rule.line, gpt.rule.group], ["Disallow: /blog", 5, "gptbot"]);
  assert.equal(status(row(gpt, "crawl")), "fix");
  // Applebot follows Googlebot's group when robots.txt does not name it.
  assert.equal(g.evaluateRobotsExclusion(data, crawler("applebot")).rule.group, "googlebot");
  assert.equal(g.evaluateRobotsExclusion(data, crawler("bingbot")).verdict.state, "allowed");
});

test("noindex is reported where it is set, and only for the crawlers it names", () => {
  const header = g.evaluateRobotsExclusion(page({ header: "googlebot: noindex" }));
  assert.deepEqual([status(row(header, "metaRobots")), status(row(header, "xRobotsTag"))], ["pass", "fix"]);
  assert.deepEqual(header.verdict.reasons, ["noindex in X-Robots-Tag"]);

  const bingOnly = page({ tags: [{ name: "bingbot", content: "noindex" }] });
  assert.equal(g.evaluateRobotsExclusion(bingOnly).verdict.state, "allowed");
  assert.equal(g.evaluateRobotsExclusion(bingOnly, crawler("bingbot")).verdict.state, "blocked");
  // AI crawlers are only checked against robots.txt.
  assert.equal(g.evaluateRobotsExclusion(page({ tags: [{ name: "robots", content: "noindex" }] }), crawler("gptbot")).verdict.state, "allowed");

  // Served with noindex, removed by JavaScript.
  const served = g.evaluateRobotsExclusion(page({ tags: [], rawTags: [{ name: "robots", content: "noindex" }] }));
  assert.equal(status(row(served, "metaRobots")), "fix");
});

test("a canonical elsewhere and nofollow are warnings, not blocks", () => {
  const data = page({ canonical: "", link: '<https://e.com/other>; rel="canonical"', tags: [{ name: "robots", content: "nofollow" }] });
  const result = g.evaluateRobotsExclusion(data);
  assert.equal(result.verdict.state, "warning");
  assert.deepEqual(result.verdict.reasons, ["Canonical elsewhere", "nofollow"]);
  assert.equal(row(result, "canonicalTarget").value, "Elsewhere: https://e.com/other (Link header)");
  assert.equal(status(row(result, "follow")), "note");
  assert.equal(g.headerCanonical('<https://e.com/a>; rel="alternate", </b>; rel=canonical', URL), "https://e.com/b");
  assert.equal(g.headerCanonical('<https://e.com/a>; rel="preload"', URL), "");
});

test("the overview and the site report keep only what makes a page not indexable", () => {
  const data = audited(page({ header: "noindex", tags: [{ name: "robots", content: "nofollow" }, { name: "bingbot", content: "noindex" }] }));
  const all = checks.overviewChecks(data, checks.pageChecks(data, data.audit));
  const ids = all.map(r => r.id);
  assert.equal(ids.filter(id => id === "status").length, 1);
  assert.equal(ids.filter(id => id === "crawl").length, 1);
  assert.ok(ids.includes("xRobotsTag") && !ids.includes("index"));
  assert.ok(!ids.includes("follow") && !ids.includes("canonicalTarget") && !ids.includes("otherEngines"));
  assert.match(data.google.robots.rows.find(r => r.id === "otherEngines").value, /Bingbot \(noindex in meta tag\)/);

  assert.equal(report.reportCategoryOf("xRobotsTag"), "robots");
  assert.equal(report.reportCategoryOf("index"), "robots");
  assert.equal(report.reportCategoryOf("someNewCheck"), "indexing");
  const fixes = all.filter(r => !r.result.ok).map(r => r.id);
  assert.deepEqual(fixes.filter(id => report.reportCategoryOf(id) === "robots"), ["xRobotsTag"]);
});

test("fix prompts name the exact tag or header", () => {
  const data = audited(page({ header: "noindex, nofollow", tags: [{ name: "googlebot", content: "noindex" }, { name: "bingbot", content: "noindex" }] }));
  const rows = data.google.robots.rows;
  const meta = p.issueForRow(data, rows.find(r => r.id === "metaRobots"));
  assert.deepEqual(meta.items, ['<meta name="googlebot" content="noindex">']);
  assert.deepEqual(p.issueForRow(data, rows.find(r => r.id === "xRobotsTag")).items, ["X-Robots-Tag: noindex, nofollow"]);
  assert.match(p.issueForRow(data, rows.find(r => r.id === "follow")).task, /Remove nofollow/);
});
