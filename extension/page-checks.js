//------------------------------------------------------------------//
// The page checks of the Meta, Headings, Links and Images tabs.
// Pure functions only (no DOM, no chrome.*), so the popup and the
// GitHub Action (action/) run the same checks.
//------------------------------------------------------------------//

// The helpers come from google-criteria.js: globals in the popup, a module under node.
// Read inside a function, so this file declares no top-level name that google-criteria.js already has.
function pageCheckHelpers() {
  return typeof module !== "undefined" ? require("./google-criteria.js")
    : { pass, warn, info, DOCS, stripHash, looksLikeHtml, parseRobotsTxt, parseSitemap, evaluateGoogleCriteria };
}

const MAX_SITEMAPS = 10;

// Reads the sitemaps in robots.txt (or /sitemap.xml) and, for an index, its children.
async function readSitemaps(origin, robotsFile, fetchFile) {
  const { parseRobotsTxt, parseSitemap } = pageCheckHelpers();
  const listed = robotsFile.status === 200 ? parseRobotsTxt(robotsFile.text).sitemaps : [];
  const start = listed.length ? listed : [origin + "/sitemap.xml"];
  const read = async urls => Promise.all(urls.map(async url => ({ url, parsed: parseSitemap(await fetchFile(url)) })));

  const top = await read(start.slice(0, MAX_SITEMAPS));
  const children = top.filter(f => f.parsed && f.parsed.type === "index").flatMap(f => f.parsed.locs);
  const room = MAX_SITEMAPS - top.length;
  const nested = await read(children.slice(0, room));
  return {
    files: [...top, ...nested],
    complete: start.length <= MAX_SITEMAPS && children.length <= room,
    inRobots: listed.length > 0
  };
}

// Adds to the scraped page (content.js) what the checks also need, then runs them all.
// fetchFile(url) gives { status, text, contentType, xRobotsTag, redirected, finalUrl }, status 0 on failure.
// robotsTagsOf(html) gives the robots meta tags of the HTML as served. `sitemaps` caches readSitemaps by origin.
async function completeAudit(data, { fetchFile, robotsTagsOf, sitemaps = new Map() }) {
  const { looksLikeHtml, evaluateGoogleCriteria } = pageCheckHelpers();
  const origin = new URL(data.url).origin;
  const [page, robots, llms, llmsFull, ucp, assetLinks] = await Promise.all([
    data.url, origin + "/robots.txt", origin + "/llms.txt", origin + "/llms-full.txt",
    origin + "/.well-known/ucp", origin + "/.well-known/assetlinks.json"
  ].map(fetchFile));

  page.rawRobotsTags = await robotsTagsOf(page.status === 200 && looksLikeHtml(page) ? page.text : "");
  data.page = page;
  data.files = { robots, llms, llmsFull, ucp, assetLinks };
  if (!sitemaps.has(origin)) sitemaps.set(origin, readSitemaps(origin, robots, fetchFile));
  data.sitemaps = await sitemaps.get(origin);
  data.google = evaluateGoogleCriteria(data);
  data.indexable = data.google.indexable;
  data.audit = evaluatePageChecks(data);
  return data;
}

// One result per check id, from the scraped page and evaluateGoogleCriteria().
function evaluatePageChecks(data) {
  const { pass, warn, info, stripHash } = pageCheckHelpers();
  const { meta, content, google } = data;
  const audit = {};

  // Google sets no length limit for either; it cuts long ones to fit the screen.
  const titleLen = (meta.title || "").trim().length;
  audit.title = titleLen === 0 ? warn("Title missing") :
    (titleLen > 70 ? info("Long titles may be cut off in search results. Google sets no limit.") : pass());

  const descLen = (meta.description || "").trim().length;
  audit.description = descLen === 0 ? warn("Meta description missing") :
    (descLen > 160 ? info("Long descriptions may be cut off in search results. Google sets no limit.") : pass());

  if (!meta.canonical) audit.canonical = warn("Canonical missing. Google recommends one even on the canonical page itself.");
  else if (meta.canonicalCount > 1) audit.canonical = warn("Several different canonical URLs are set. Use only one.");
  else if (!meta.canonicalInHead) audit.canonical = warn("The canonical link must be inside <head>.");
  else if (meta.canonicalRaw.includes("#")) audit.canonical = warn("Canonical should not contain a # fragment.");
  else if (stripHash(meta.canonical) !== stripHash(data.url)) audit.canonical = warn("Canonical points to a different URL, so Google is asked to index that one instead.");
  else if (!/^https?:\/\//i.test(meta.canonicalRaw)) audit.canonical = info("Canonical is a relative URL. Google recommends absolute URLs.");
  else audit.canonical = pass();

  audit.robots = (meta.robotsTags.length || data.page.xRobotsTag) ? pass() : info("None set. Google's default is to index the page and follow its links.");
  audit.indexable = google.indexable ? pass() : warn("Google cannot index this page. See the AI tab for the reason.");
  audit.sitemap = google.sitemap.file;
  audit.words = data.wordCount === 0 ? warn("No text found") : info("Google has no minimum or ideal word count.");

  audit.h1 = content.headings.H1 === 0 ? warn("No H1 found") :
    (content.headings.H1 > 1 ? info("Several H1 tags. This is allowed, but make the main title stand out so Google picks the right one.") : pass());

  audit.images = content.images.withoutAlt > 0 ? warn(`${content.images.withoutAlt} images missing alt`) : pass();
  // With no images, 0 / 0 is NaN, which is not below 0.5.
  audit.srcset = content.images.withSrcset / content.images.total < 0.5
    ? warn("Less than 50% images have srcset for responsive loading") : pass();

  audit.internalLinks = content.links.internal < 3 ? warn("Too few internal links") : pass();
  audit.emptyAnchors = content.links.emptyText > 0 ? warn(`${content.links.emptyText} links with empty text`) : pass();
  audit.shortAnchors = content.links.shortText > 0 ? warn(`${content.links.shortText} links too short`) : pass();

  audit.language = data.accessibility.lang ? pass() : warn("HTML lang missing");
  audit.favicon = meta.favicon
    ? (/\.svg($|\?)/i.test(meta.favicon) ? info("Google's supported favicon formats do not include SVG. Also offer a PNG or ICO.") : pass())
    : warn("Favicon missing");
  audit.opengraph = Object.keys(meta.og).length > 0 ? pass() : warn("No Open Graph");
  audit.jsonld = google.structuredData.result;
  audit.viewport = meta.viewport ? pass() : warn("Viewport meta missing");
  audit.charset = meta.charset ? pass() : warn("Charset meta missing");
  audit.hreflang = google.hreflang;
  return audit;
}

// The rows of each tab: { id, label, value, link, about, result }.
function pageChecks(data, audit) {
  const { DOCS } = pageCheckHelpers();
  const GOOGLE = "https://developers.google.com/search/docs/";
  const { meta, content, accessibility, google } = data;
  const { links, images, headings } = content;
  const robotsRules = meta.robotsTags.map(t => `${t.name}: ${t.content}`);
  if (data.page.xRobotsTag) robotsRules.push(`X-Robots-Tag: ${data.page.xRobotsTag}`);
  const row = (key, label, value, link, about) => ({ id: key, label, value, link, about, result: audit[key] });

  return {
    meta: [
      row("title", "Title", meta.title || "Missing", GOOGLE + "appearance/title-link", `${meta.title.length} characters. Google usually uses it as the headline in search results.`),
      row("description", "Description", meta.description || "Missing", GOOGLE + "appearance/snippet", `${meta.description.length} characters. Google may show it under the headline.`),
      row("canonical", "Canonical", meta.canonical || "Missing", GOOGLE + "crawling-indexing/consolidate-duplicate-urls", "Tells search engines which URL to index when several show the same content."),
      row("robots", "Robots rules", robotsRules.join("\n") || "Not set", DOCS.robotsMeta, "Controls indexing and how much of the page can be shown."),
      row("jsonld", "Structured data", google.structuredData.types.join(", ") || "None", DOCS.structuredData, "Can make the page eligible for rich results."),
      row("hreflang", "Hreflang", meta.hreflang.length ? `${meta.hreflang.length} version(s)\n` + meta.hreflang.map(h => `${h.lang}: ${h.href}`).join("\n") : "None", GOOGLE + "specialty/international/localized-versions", "Points to other language or region versions."),
      row("opengraph", "Open Graph", Object.keys(meta.og).length ? `${Object.keys(meta.og).length} tag(s)` : "Missing", "https://ogp.me/", "Controls the preview when the page is shared."),
      row("language", "Language", accessibility.lang || "Missing", "https://www.w3.org/International/questions/qa-html-language-declarations", "Helps screen readers and browsers. Google detects language from the text itself."),
      row("viewport", "Viewport", meta.viewport || "Missing", "https://developer.mozilla.org/en-US/docs/Web/HTML/Viewport_meta_tag", "Needed for the page to fit mobile screens."),
      row("charset", "Charset", meta.charset || "Missing", "https://www.w3.org/International/questions/qa-html-encoding-declarations", "Makes sure text is displayed correctly."),
      row("favicon", "Favicon", meta.favicon || "Missing", GOOGLE + "appearance/favicon-in-search", "Shown next to your site in search results. Google reads it from the home page.")
    ],
    headings: [row("h1", "Main heading", `${headings.H1} H1`, GOOGLE + "appearance/title-link", "Google may use the main heading as the search headline.")],
    words: [row("words", "Text", `${data.wordCount} words`, GOOGLE + "fundamentals/creating-helpful-content", `${data.charCount} characters.`)],
    links: [
      row("internalLinks", "Internal links", `${links.internal}`, DOCS.links, "Help people and Google find your other pages."),
      row("emptyAnchors", "Links without text", `${links.emptyText}`, DOCS.links, "Link text tells people and Google what the linked page is about."),
      row("shortAnchors", "Very short link text", `${links.shortText}`, DOCS.links, "One or two characters rarely describe the linked page.")
    ],
    images: [
      row("images", "Image alt text", `${images.withAlt} of ${images.total}`, GOOGLE + "appearance/google-images", "Describes the image to screen readers and to Google. Decorative images can have an empty alt."),
      row("srcset", "Responsive images", `${images.withSrcset} of ${images.total}`, GOOGLE + "appearance/google-images", "srcset lets phones download smaller images.")
    ]
  };
}

// The Robots tab's rows that say whether Google can index the page. They replace the eligibility
// rows that sum them up. Its other rows (canonical, nofollow, other search engines) are notes for the tab only.
const ROBOTS_INDEX_IDS = ["status", "crawl", "metaRobots", "xRobotsTag"];
const ROBOTS_SHARED_IDS = ["status", "crawl", "index"];

// Every check of the Overview tab. The first eligibility row sums up the others, so it is left out.
function overviewChecks(data, checks) {
  const { eligibility, agents, controls, wellKnown, robots } = data.google;
  return [...robots.rows.filter(r => ROBOTS_INDEX_IDS.includes(r.id)), ...eligibility.slice(1).filter(r => !ROBOTS_SHARED_IDS.includes(r.id)), ...checks.meta, ...checks.headings, ...checks.words, ...checks.links, ...checks.images, ...wellKnown, ...agents, ...controls];
}

if (typeof module !== "undefined") {
  module.exports = { completeAudit, readSitemaps, evaluatePageChecks, pageChecks, overviewChecks };
}
