// Run with: node --test. Audits the fixture site in headless Chrome; skipped when Chrome is missing.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { findChrome } = require("../action/chrome.js");
const { auditPages } = require("../action/audit.js");

let chrome = "";
try { chrome = findChrome(); } catch { /* skipped below */ }

test("audits pages from disk with the extension's checks", { skip: !chrome && "Chrome not found", timeout: 120000 }, async () => {
  const result = await auditPages({
    root: path.join(__dirname, "fixtures/site"), siteUrl: "https://example.com", pages: ["index.html", "blog/post.html"], ignore: ["srcset"]
  });
  const [home, post] = result.pages;
  assert.equal(home.url, "https://example.com/");
  assert.deepEqual(home.rows.filter(r => r.status === "fix").map(r => r.id), []);
  assert.equal(home.eligible, true);
  assert.deepEqual(post.rows.filter(r => r.status === "fix").map(r => r.id).sort(), ["description", "emptyAnchors", "fakeButtons", "images"]);
  assert.ok(!post.rows.some(r => r.id === "srcset"), "ignored checks are left out");
  // robots.txt and the sitemap come from the fixture, so the page is found in it.
  assert.equal(post.rows.find(r => r.id === "sitemapInclusion").status, "pass");
  assert.equal(result.site.rows.find(r => r.id === "robotsFile").status, "pass");
  assert.match(post.prompt, /Add alt text to the following images[\s\S]*Img src = https:\/\/example\.com\/starter\.png/);
  assert.match(post.prompt, /fixtures\/site\/blog\/post\.html in this repository/);
});
