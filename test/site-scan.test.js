// Run with: node --test
// The whole-site scan: sitemap reading, the queue, the report data, the CSV files and the ZIP.
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const scan = require("../extension/site-scan.js");
const report = require("../extension/site-report.js");
const { zipFiles, zipCrc32 } = require("../extension/zip.js");

const file = text => ({ status: 200, text, contentType: "application/xml" });
const urlset = urls => file(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${u}</loc></url>`).join("")}</urlset>`);
const index = urls => file(`<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<sitemap><loc>${u}</loc></sitemap>`).join("")}</sitemapindex>`);

test("follows sitemap indexes, keeps each page once and reports sitemaps it could not read", async () => {
  const files = {
    "https://x.com/sitemap.xml": index(["https://x.com/a.xml", "https://x.com/b.xml", "https://x.com/missing.xml", "https://x.com/a.xml"]),
    "https://x.com/a.xml": urlset(["https://x.com/", "https://x.com/blog/one"]),
    "https://x.com/b.xml": urlset(["https://x.com/blog/one", "https://x.com/blog/two", "/relative"])
  };
  const fetched = [];
  const found = await scan.sitemapPageUrls("https://x.com/sitemap.xml", async url => {
    fetched.push(url);
    return files[url] || { status: 404, text: "", contentType: "text/html" };
  });
  assert.deepEqual(found.urls, ["https://x.com/", "https://x.com/blog/one", "https://x.com/blog/two"]);
  assert.deepEqual(found.failed, ["https://x.com/missing.xml"]);
  assert.equal(fetched.filter(u => u === "https://x.com/a.xml").length, 1);
  assert.equal(found.truncated, false);
});

test("picks all pages, a section or a sample", () => {
  const urls = ["https://x.com/", "https://x.com/blog/one", "https://x.com/blog/two", "https://x.com/blogger"];
  assert.equal(scan.sectionOf("https://x.com/blog/one"), "/blog/");
  assert.equal(scan.sectionOf("https://x.com/about"), "");
  assert.deepEqual(scan.scopeUrls(urls, "section:/blog/"), ["https://x.com/blog/one", "https://x.com/blog/two"]);
  assert.equal(scan.scopeUrls(urls, "all").length, 4);
  const many = Array.from({ length: 250 }, (_, i) => `https://x.com/p${i}`);
  assert.equal(scan.scopeUrls(many, "sample").length, scan.SCAN_SAMPLE);
});

test("the queue audits every page, turns errors into entries and stops when asked", async () => {
  const urls = ["a", "b", "c", "d", "e"];
  const seen = [];
  const results = await scan.runScanQueue(urls, {
    concurrency: 2,
    audit: async url => { if (url === "c") throw new Error("boom"); return { page: { url, rows: [] }, site: null }; },
    onPage: entry => seen.push(entry.page.url),
    control: { paused: () => false, stopped: () => false }
  });
  assert.equal(results.length, 5);
  assert.equal(results[2].page.error, "boom");
  assert.equal(seen.length, 5);

  let count = 0;
  const partial = await scan.runScanQueue(urls, {
    concurrency: 1, audit: async url => ({ page: { url, rows: [] } }), onPage: () => count++,
    control: { paused: () => false, stopped: () => count >= 2 }
  });
  assert.equal(partial.length, 2);
});

// A scan result as scan.js saves it.
const row = (id, status, extra = {}) => ({ id, label: id, value: "v", status, reason: status === "pass" ? "" : `${id} reason`, link: `https://docs/${id}`, ...extra });
const fixRow = (id, items = []) => row(id, "fix", { fix: { task: `Fix ${id} in page https://x.com/`, items, how: `How to fix ${id}`, docs: `https://docs/${id}` } });
const result = {
  siteUrl: "https://x.com/", date: "2026-12-19T00:00:00.000Z", mode: "served", scope: "all", seconds: 75, sitemap: "https://x.com/sitemap.xml",
  pages: [
    { url: "https://x.com/", title: "Home", rows: [row("title", "pass"), row("robots", "note"), row("h1", "pass")], prompt: "" },
    { url: "https://x.com/blog/one", title: "=HYPERLINK(\"evil\")", rows: [fixRow("description"), fixRow("images", ["Img src = https://x.com/a.png", "Img src = https://x.com/b.png"]), row("h1", "pass")], prompt: "Fix these 2" },
    { url: "https://x.com/blog/two", title: "Two, with comma", rows: [fixRow("description"), row("robots", "note")], prompt: "Fix one" },
    { url: "https://x.com/broken", title: "", rows: [], prompt: "", error: "The page could not be fetched" }
  ],
  site: { rows: [row("robotsFile", "pass"), row("llms", "note")], prompt: "" }
};

test("pages are sorted worst first with unique file names, and checks count pages", () => {
  const prepared = report.prepareReport(result);
  assert.deepEqual(prepared.pages.map(p => p.slug), ["broken", "blog-one", "blog-two", "home"]);
  const description = prepared.checks.find(c => c.id === "description");
  assert.equal(description.fix, 2);
  assert.equal(description.cat, "meta");
  assert.equal(description.task, "Fix description");

  const data = report.reportIndexData(result, prepared, "ext");
  assert.equal(data.host, "x.com");
  assert.equal(data.categories.find(c => c.id === "meta").csvRows, 2);
  assert.equal(data.categories.find(c => c.id === "images").csvRows, 1);
  assert.equal(data.csv.notes, 2);
  assert.equal(data.pages[0][4], "The page could not be fetched");

  const page = report.reportPageData(result, prepared, 1, "zip");
  assert.equal(page.rank, 2);
  assert.deepEqual(page.prev, ["broken", "/broken"]);
  assert.equal(page.rows.find(r => r.id === "images").cat, "images");
});

test("category CSV files hold only the issues to fix, with the elements, and are safe in spreadsheets", () => {
  const files = report.reportCsvFiles(result, report.prepareReport(result));
  const meta = files["meta.csv"].trim().split("\n");
  assert.equal(meta[0], report.CSV_COLUMNS.map(c => c[0]).join(","));
  assert.equal(meta.length, 3);
  assert.ok(meta.every((line, i) => i === 0 || line.includes(",description,")));
  assert.match(files["meta.csv"], /"Two, with comma"/);
  assert.match(files["meta.csv"], /"'=HYPERLINK\(""evil""\)"/);
  assert.match(files["images.csv"], /Img src = https:\/\/x\.com\/a\.png \| Img src = https:\/\/x\.com\/b\.png/);
  assert.match(files["images.csv"], /pages\/blog-one\.html/);
  assert.equal(files["notes.csv"].trim().split("\n").length, 3);
  assert.equal(files["ai.csv"].trim().split("\n").length, 1);
  assert.match(files["pages.csv"], /https:\/\/x\.com\/broken,,0,0,0,0,0,0,0,0,0,The page could not be fetched,pages\/broken\.html/);
  assert.match(files["site-files.csv"], /^check_id,check,severity,found,problem,fix,docs\nllms,llms,note,/);
});

test("the ZIP's pages carry their data inline, escaped so page text cannot end the script", () => {
  const hostile = { ...result, pages: [{ ...result.pages[1], title: "</script><script>alert(1)</script>" }] };
  const { folder, files } = report.reportZipFiles(hostile, { "report.css": "body{}" });
  assert.equal(folder, "x.com-seo-report");
  assert.equal(report.reportZipFiles({ ...result, siteUrl: "http://127.0.0.1:8130/" }, {}).folder, "127.0.0.1-8130-seo-report");
  const paths = files.map(f => f.path);
  for (const p of ["index.html", "pages/blog-one.html", "csv/meta.csv", "csv/all-issues.csv", "assets/report.css", "README.txt"]) {
    assert.ok(paths.includes(`${folder}/${p}`), p);
  }
  const page = files.find(f => f.path.endsWith("pages/blog-one.html")).data;
  assert.equal((page.match(/<\/script>/g) || []).length, 2);
  assert.match(page, /\\u003c\/script>\\u003cscript>alert\(1\)/);
  assert.match(page, /<title>&lt;\/script&gt;/);
  assert.match(page, /src="\.\.\/assets\/page-view\.js"/);
});

// Reads back a ZIP: the file names and their contents.
function unzip(bytes) {
  const buf = Buffer.from(bytes);
  const out = {};
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const method = buf.readUInt16LE(at + 8), crc = buf.readUInt32LE(at + 14), size = buf.readUInt32LE(at + 18);
    const nameLength = buf.readUInt16LE(at + 26), extra = buf.readUInt16LE(at + 28);
    const name = buf.toString("utf8", at + 30, at + 30 + nameLength);
    const body = buf.subarray(at + 30 + nameLength + extra, at + 30 + nameLength + extra + size);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    assert.equal(zipCrc32(data), crc, name);
    out[name] = data;
    at += 30 + nameLength + extra + size;
  }
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
  assert.equal(buf.readUInt16LE(buf.length - 12), Object.keys(out).length);
  return out;
}

test("the ZIP writer makes an archive that standard tools read", async () => {
  const text = "<p>Grüße</p>".repeat(200);
  const random = Uint8Array.from({ length: 64 }, (_, i) => (i * 97 + 13) % 256);
  const zip = await zipFiles([{ path: "site/index.html", data: text }, { path: "site/font.woff2", data: random }]);
  const files = unzip(zip);
  assert.equal(files["site/index.html"].toString("utf8"), text);
  assert.deepEqual([...files["site/font.woff2"]], [...random]);
  assert.ok(zip.length < text.length);
});
