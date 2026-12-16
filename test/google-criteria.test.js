// Run with: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const g = require("../extension/google-criteria.js");

const allowed = (txt, agents, path) => g.robotsVerdict(g.parseRobotsTxt(txt), [].concat(agents), "https://example.com" + path).allowed;

test("robots.txt: Google's documented precedence examples", () => {
  const at = (rules, path) => allowed("user-agent: *\n" + rules, "googlebot", path);
  assert.equal(at("allow: /p\ndisallow: /", "/page"), true);
  assert.equal(at("allow: /folder\ndisallow: /folder", "/folder/page"), true);
  assert.equal(at("allow: /page\ndisallow: /*.htm", "/page.htm"), false);
  assert.equal(at("allow: /page\ndisallow: /*.ph", "/page.php5"), true);
  assert.equal(at("allow: /$\ndisallow: /", "/"), true);
  assert.equal(at("allow: /$\ndisallow: /", "/page.htm"), false);
});

test("robots.txt: wildcards, anchors, case and encoding", () => {
  const blocked = (rule, path) => !allowed(`user-agent: *\ndisallow: ${rule}`, "googlebot", path);
  assert.equal(blocked("/*.php$", "/a/b.php"), true);
  assert.equal(blocked("/*.php$", "/a.php?x=1"), false);
  assert.equal(blocked("/fish*.php", "/fishheads/catfish.php?id=2"), true);
  assert.equal(blocked("/fish", "/Fish.asp"), false);
  assert.equal(blocked("/ab*b$", "/ab"), false);
  assert.equal(blocked("/ツ", "/%e3%83%84"), true);
  assert.equal(blocked("", "/x"), false);
});

test("robots.txt: group selection", () => {
  const txt = "User-agent: *\nDisallow: /\n\nUser-agent: Googlebot/2.1\nSitemap: https://e.com/s.xml\nUser-agent: Other\nDisallow: /a\n\nuser-agent: googlebot\ndisallow: /b # note";
  assert.equal(allowed(txt, "googlebot", "/c"), true);
  assert.equal(allowed(txt, "googlebot", "/a"), false);
  assert.equal(allowed(txt, "googlebot", "/b"), false);
  assert.equal(allowed(txt, "other", "/a"), false);
  assert.equal(allowed(txt, "google-extended", "/c"), false);
  assert.deepEqual(g.parseRobotsTxt(txt).sitemaps, ["https://e.com/s.xml"]);
});

test("robots.txt: status codes", () => {
  const file = (status, text = "", contentType = "text/plain") => g.evaluateRobotsFile({ status, text, contentType });
  assert.equal(file(200).ok, true);
  assert.equal(file(404).info, true);
  assert.equal(file(429).ok, false);
  assert.equal(file(503).ok, false);
  assert.equal(file(0).ok, false);
  assert.equal(file(200, "<!doctype html>", "text/html").ok, false);
});

test("robots rules combine to the most restrictive", () => {
  const meta = content => [{ name: "robots", content }];
  assert.equal(g.combineRobotsRules(meta("index, follow"), "").noindex, false);
  assert.equal(g.combineRobotsRules(meta("none"), "").noindex, true);
  assert.equal(g.combineRobotsRules(meta("max-snippet: 0"), "").nosnippet, true);
  assert.equal(g.combineRobotsRules(meta("max-snippet:-1"), "").maxSnippet, -1);
  assert.equal(g.combineRobotsRules(meta("max-snippet:50"), "max-snippet:20").maxSnippet, 20);
  assert.equal(g.combineRobotsRules([], "otherbot: noindex, nofollow").noindex, false);
  assert.equal(g.combineRobotsRules([], "otherbot: nofollow, googlebot: noindex").noindex, true);
  assert.equal(g.combineRobotsRules(meta("unavailable_after: 2020-01-01"), "").expired, true);
  assert.deepEqual(g.combineRobotsRules(meta("noarchive"), "").unused, ["noarchive"]);
});

test("sitemaps", () => {
  const file = text => ({ status: 200, text, contentType: "application/xml" });
  const ok = g.parseSitemap(file("<urlset><url><loc>https://e.com/?a=1&amp;b=2</loc><lastmod>2026-01-02</lastmod></url></urlset>"));
  assert.deepEqual(ok.locs, ["https://e.com/?a=1&b=2"]);
  assert.deepEqual(ok.issues, []);
  assert.equal(g.parseSitemap(file("<urlset><url><loc>/a</loc><lastmod>2026-01-02T10:00</lastmod></url></urlset>")).issues.length, 2);
  assert.equal(g.parseSitemap(file("<sitemapindex><sitemap><loc>https://e.com/1.xml</loc></sitemap></sitemapindex>")).type, "index");
  assert.equal(g.parseSitemap({ status: 200, text: "<!doctype html><p>", contentType: "text/html" }), null);

  const run = (complete, url) => g.evaluateSitemaps({ files: [{ url: "s", parsed: ok }], complete, inRobots: true }, [url]).inclusion;
  assert.equal(run(true, "https://e.com/?a=1&b=2#top").info, undefined);
  assert.equal(run(true, "https://e.com/x").ok, false);
  assert.equal(run(false, "https://e.com/x").info, true);
});

test("structured data and hreflang", () => {
  const sd = jsonld => g.evaluateStructuredData({ jsonld, jsonldErrors: 0 });
  assert.deepEqual(sd([{ "@graph": [{ "@type": ["Article", "Thing"] }] }]).supported, ["Article"]);
  assert.match(sd([{ "@type": "FAQPage" }]).result.reason, /no longer/);
  assert.equal(sd([]).result.info, true);

  const self = { lang: "en", href: "https://e.com/" };
  assert.equal(g.evaluateHreflang([], ["https://e.com/"]).info, true);
  assert.equal(g.evaluateHreflang([self, { lang: "x-default", href: "https://e.com/x" }], ["https://e.com/"]).ok, true);
  assert.equal(g.evaluateHreflang([{ lang: "en_US", href: "https://e.com/" }], ["https://e.com/"]).ok, false);
  assert.equal(g.evaluateHreflang([self], ["https://e.com/other"]).ok, false);
});
