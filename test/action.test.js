// Run with: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const site = require("../action/site.js");
const report = require("../action/report.js");

const ROOT = path.join(__dirname, "fixtures/site");
const BASE = "https://example.com/";

test("pages get the URL the site serves them at", () => {
  assert.equal(site.pageUrl(BASE, "index.html"), "https://example.com/");
  assert.equal(site.pageUrl(BASE, "blog/index.html"), "https://example.com/blog/");
  assert.equal(site.pageUrl(BASE, "blog/post.html"), "https://example.com/blog/post.html");
  assert.equal(site.pageUrl(BASE, "blog/post.html", true), "https://example.com/blog/post");
  assert.equal(site.pageUrl("https://user.github.io/repo/", "a b.html"), "https://user.github.io/repo/a%20b.html");
  assert.equal(site.siteBase("https://user.github.io/repo"), "https://user.github.io/repo/");
  assert.throws(() => site.siteBase("ftp://example.com"));
});

test("URLs of the site are answered from disk, and never from outside it", () => {
  assert.equal(site.fileForUrl(ROOT, BASE, "https://example.com/"), path.join(ROOT, "index.html"));
  assert.equal(site.fileForUrl(ROOT, BASE, "https://example.com/blog/post"), path.join(ROOT, "blog/post.html"));
  assert.equal(site.fileForUrl(ROOT, BASE, "https://example.com/robots.txt?x=1"), path.join(ROOT, "robots.txt"));
  assert.equal(site.fileForUrl(ROOT, BASE, "https://example.com/%2e%2e/action.test.js"), "");
  assert.equal(site.fileForUrl(ROOT, BASE, "https://other.com/"), "");
  assert.equal(site.serve(ROOT, BASE, "https://example.com/missing.png").status, 404);
  assert.equal(site.serve(ROOT, BASE, "https://other.com/x.js").status, 0);
  assert.equal(site.serve(ROOT, BASE, "https://example.com/sitemap.xml").contentType, "application/xml");
});

test("listing pages honours exclude globs", () => {
  assert.deepEqual(site.listPages(ROOT), ["blog/post.html", "index.html"]);
  assert.deepEqual(site.listPages(ROOT, ["blog/**"]), ["index.html"]);
  assert.equal(site.matcher(["**/draft-*.html"])("a/b/draft-1.html"), true);
  assert.equal(site.matcher(["**/draft-*.html"])("draft-1.html"), true);
  assert.equal(site.matcher(["*.html"])("a/b.html"), false);
  assert.equal(site.isPage("google03be0ea23286d04c.html"), false);
  assert.equal(site.isPage("google-analytics.html"), true);
});

const row = (id, status, reason = "") => ({ id, label: id, value: "v", status, reason, link: "https://docs" });
const RESULT = {
  siteUrl: BASE,
  site: { rows: [row("robotsFile", "pass"), row("llms", "note", "Optional")], prompt: "" },
  pages: [
    { file: "index.html", url: BASE, eligible: true, rows: [row("title", "pass"), row("words", "note")], prompt: "" },
    { file: "blog/post.html", url: BASE + "blog/post.html", eligible: false,
      rows: [row("description", "fix", "Meta description missing"), row("images", "fix", "1 | 2 <b>")], prompt: "Fix ```these```" },
    { file: "broken.html", url: BASE + "broken.html", error: "Timed out", rows: [], prompt: "" }
  ]
};

test("the report counts, sorts and escapes", () => {
  assert.deepEqual(report.totals(RESULT), { pages: 3, failed: 1, pagesToFix: 1, fixes: 2, notes: 2 });
  const md = report.markdown(RESULT, { root: "public", scan: "changed" });
  assert.match(md, /^<!-- plainsignal-seo-auditor -->\n## SEO Auditor/);
  assert.match(md, /\*\*3 pages audited: 2 issues to fix on 1 page, 2 notes\.\*\*/);
  // Pages that failed come first, then the ones to fix.
  assert.ok(md.indexOf("broken.html") < md.indexOf("| ❌ | /blog/post.html") && md.indexOf("| ❌ | /blog/post.html") < md.indexOf("| ✅ | / |"));
  assert.match(md, /1 \\\| 2 &lt;b&gt;/);
  assert.match(md, /````text\nFix ```these```\n````/);
  assert.match(md, /`public\/blog\/post\.html`/);
  // Site files without anything to fix are left out.
  assert.doesNotMatch(md, /### Site files/);
  assert.match(report.markdown({ ...RESULT, pages: [] }, { scan: "changed" }), /No changed pages to audit/);
});

test("the report stays under its size limit", () => {
  const pages = Array.from({ length: 400 }, (_, i) => ({ ...RESULT.pages[1], file: `p${i}.html`, url: `${BASE}p${i}.html`, prompt: "x".repeat(2000) }));
  const md = report.markdown({ ...RESULT, pages }, { limit: 60000 });
  assert.ok(md.length < 60000, `${md.length} characters`);
  assert.match(md, /more section/);
});

test("long runs fold the pages with nothing to fix away", () => {
  const clean = Array.from({ length: 30 }, (_, i) => ({ ...RESULT.pages[0], file: `c${i}.html`, url: `${BASE}c${i}.html` }));
  const md = report.markdown({ ...RESULT, pages: [RESULT.pages[1], ...clean] });
  assert.match(md, /<details><summary>30 pages with nothing to fix<\/summary>/);
  assert.ok(md.indexOf("/blog/post.html") < md.indexOf("30 pages with nothing to fix"));
});

test("annotations point at the file and escape GitHub's command syntax", () => {
  const lines = report.annotations(RESULT, file => `public/${file}`);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], "::warning file=public/blog/post.html,title=SEO%3A 2 issues to fix::description: Meta description missing%0Aimages: 1 | 2 <b>");
  assert.match(lines[1], /^::error file=public\/broken\.html,/);
});
