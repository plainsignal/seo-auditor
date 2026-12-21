//------------------------------------------------------------------//
// Checks based on Google's official Search documentation.
// Pure functions only (no DOM, no chrome.*), so they run under node.
//------------------------------------------------------------------//

const DOCS = {
  technical: "https://developers.google.com/search/docs/essentials/technical",
  aiGuide: "https://developers.google.com/search/docs/fundamentals/ai-optimization-guide",
  aiControls: "https://developers.google.com/search/docs/fundamentals/gen-ai-controls",
  googleExtended: "https://developers.google.com/crawling/docs/google-extended",
  trainingSignal: "https://developers.google.com/search/blog/2026/10/ai-training-control",
  searchConsoleAiControl: "https://support.google.com/webmasters/answer/16908024",
  robotsTxt: "https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt",
  robotsMeta: "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag",
  canonical: "https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls",
  sitemap: "https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap",
  structuredData: "https://developers.google.com/search/docs/appearance/structured-data/search-gallery",
  links: "https://developers.google.com/search/docs/crawling-indexing/links-crawlable",
  agents: "https://web.dev/articles/ai-agent-site-ux",
  ucp: "https://developers.google.com/merchant/ucp/guides/ucp-profile",
  assetLinks: "https://developers.google.com/digital-asset-links/v1/getting-started"
};

const ROBOTS_MAX_BYTES = 500 * 1024;
const SITEMAP_MAX_URLS = 50000;

// Audit results. `info` is neutral: worth knowing, not a problem.
const pass = (reason = "") => ({ ok: true, reason });
const warn = reason => ({ ok: false, reason });
const info = reason => ({ ok: true, info: true, reason });

const stripHash = url => (url || "").split("#")[0];

//------------------------------------//
// robots.txt
//------------------------------------//

function parseRobotsTxt(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let lastWasAgent = false;

  const lines = (text || "").replace(/^﻿/, "").split(/\r\n|\r|\n/);
  lines.forEach((raw, index) => {
    const line = raw.split("#")[0].trim();
    const colon = line.indexOf(":");
    if (colon < 1) return;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      // Consecutive user-agent lines share one group.
      if (!lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      // "googlebot/1.2" and "googlebot*" both mean "googlebot".
      const token = value.startsWith("*") ? "*" : (value.match(/^[a-z_-]+/i) || [""])[0].toLowerCase();
      if (token) current.agents.push(token);
      lastWasAgent = true;
    } else if (field === "allow" || field === "disallow") {
      lastWasAgent = false;
      // line counts from 1, so a view can point at the rule in the file.
      if (current && value) current.rules.push({ allow: field === "allow", path: value, line: index + 1 });
    } else if (field === "sitemap" && value) {
      sitemaps.push(value);
    }
    // Any other field is ignored and does not end a group.
  });
  return { groups, sitemaps };
}

// Same form for raw UTF-8 and percent-encoded paths.
function normalizePath(path) {
  return path
    .replace(/[^\x00-\x7F]+/g, chars => encodeURIComponent(chars))
    .replace(/%[0-9a-f]{2}/gi, hex => hex.toUpperCase());
}

function robotsPathMatches(pattern, path) {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  if (parts.length === 1) return !anchored || pos === path.length;

  const last = parts.length - 1;
  for (let i = 1; i <= last; i++) {
    if (i === last && anchored) {
      return path.length - parts[i].length >= pos && path.endsWith(parts[i]);
    }
    const found = path.indexOf(parts[i], pos);
    if (found === -1) return false;
    pos = found + parts[i].length;
  }
  return true;
}

// `agents` runs from most to least specific, e.g. ["googlebot-image", "googlebot"].
// "*" is the fallback. Groups for the same agent are merged.
function robotsVerdict(parsed, agents, url) {
  const { pathname, search } = new URL(url);
  const path = normalizePath(pathname + search);

  for (const agent of [...agents.map(a => a.toLowerCase()), "*"]) {
    const groups = parsed.groups.filter(g => g.agents.includes(agent));
    if (groups.length === 0) continue;

    let best = null;
    for (const rule of groups.flatMap(g => g.rules)) {
      const pattern = normalizePath(rule.path);
      if (!robotsPathMatches(pattern, path)) continue;
      // Longest path wins; on a tie the least restrictive (allow) wins.
      if (!best || pattern.length > best.length || (pattern.length === best.length && rule.allow)) {
        best = { allow: rule.allow, length: pattern.length, path: rule.path, line: rule.line };
      }
    }
    return { allowed: !best || best.allow, group: agent, rule: best ? `${best.allow ? "Allow" : "Disallow"}: ${best.path}` : "", line: best ? best.line || 0 : 0 };
  }
  return { allowed: true, group: "", rule: "", line: 0 };
}

function looksLikeHtml(file) {
  return /text\/html/i.test(file.contentType || "") || /^\s*(<!doctype html|<html)/i.test(file.text || "");
}

// `file` is { status, text, contentType }; status 0 means the request failed.
function evaluateRobotsFile(file) {
  const { status } = file;
  if (status === 0) return warn("robots.txt could not be fetched. Google generally stops crawling while it is unreachable.");
  if (status === 429 || status >= 500) return warn(`robots.txt returned HTTP ${status}. Google stops crawling the site at first when this happens.`);
  if (status >= 400) return info(`No robots.txt (HTTP ${status}). Google treats this as no crawl restrictions.`);
  if (looksLikeHtml(file)) return warn("robots.txt returned an HTML page instead of plain text, so its rules are ignored.");
  if (new TextEncoder().encode(file.text).length > ROBOTS_MAX_BYTES) return warn("robots.txt is over 500 KiB. Google ignores everything after that.");
  return pass();
}

//------------------------------------//
// robots meta tags and X-Robots-Tag
//------------------------------------//

const VALUED_RULES = ["max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"];
const UNUSED_RULES = ["noarchive", "nocache", "nositelinkssearchbox"];

// Rules from an X-Robots-Tag header that apply to Googlebot.
function googlebotHeaderRules(header) {
  return headerRulesFor(header, ["googlebot"]);
}

// Rules from an X-Robots-Tag header for the given user agents. fetch() joins
// repeated headers with ", ", so a user agent prefix lasts until the next one.
function headerRulesFor(header, agents) {
  const wanted = agents.map(a => a.toLowerCase());
  let agent = "";
  const rules = [];
  for (let token of (header || "").split(",")) {
    token = token.trim();
    const prefix = token.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/i);
    if (prefix && !VALUED_RULES.includes(prefix[1].toLowerCase())) {
      agent = prefix[1].toLowerCase();
      token = prefix[2];
    }
    if (token && (agent === "" || wanted.includes(agent))) rules.push(token);
  }
  return rules;
}

// Combines every source. The more restrictive rule wins.
// `names` are the meta tag names a crawler reads; all but "robots" are also its X-Robots-Tag prefixes.
function combineRobotsRules(metaTags, header, now = Date.now(), names = ["robots", "googlebot"]) {
  const tokens = headerRulesFor(header, names.filter(n => n !== "robots"));
  for (const tag of metaTags || []) {
    if (names.includes((tag.name || "").trim().toLowerCase())) tokens.push(...(tag.content || "").split(","));
  }

  const out = { noindex: false, nofollow: false, nosnippet: false, maxSnippet: -1, maxImagePreview: "", expired: false, unused: [] };
  for (const token of tokens) {
    const rule = token.trim().toLowerCase();
    const colon = rule.indexOf(":");
    const name = colon === -1 ? rule : rule.slice(0, colon).trim();
    const value = colon === -1 ? "" : rule.slice(colon + 1).trim();

    if (name === "noindex" || name === "none") out.noindex = true;
    if (name === "nofollow" || name === "none") out.nofollow = true;
    if (name === "nosnippet") out.nosnippet = true;
    if (name === "max-snippet" && /^\d+$/.test(value)) {
      const limit = Number(value);
      out.maxSnippet = out.maxSnippet === -1 ? limit : Math.min(out.maxSnippet, limit);
    }
    if (name === "max-image-preview") {
      const order = ["none", "standard", "large"];
      if (order.includes(value) && (!out.maxImagePreview || order.indexOf(value) < order.indexOf(out.maxImagePreview))) out.maxImagePreview = value;
    }
    if (name === "unavailable_after" && Date.parse(value) < now) out.expired = true;
    if (UNUSED_RULES.includes(name) && !out.unused.includes(name)) out.unused.push(name);
  }
  if (out.maxSnippet === 0) out.nosnippet = true;
  return out;
}

//------------------------------------//
// Sitemaps
//------------------------------------//

const W3C_DATE = /^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?)?)?$/;

const decodeXml = text => text
  .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
  .trim();

const xmlValues = (text, tag) =>
  Array.from(text.matchAll(new RegExp(`<${tag}>\\s*([\\s\\S]*?)\\s*</${tag}>`, "g")), m => decodeXml(m[1]));

// Returns null when the file is not a sitemap.
function parseSitemap(file) {
  const text = file.text || "";
  if (file.status !== 200) return null;
  if (/<sitemapindex[\s>]/.test(text)) return { type: "index", locs: xmlValues(text, "loc"), issues: [], notes: [] };

  if (/<urlset[\s>]/.test(text)) {
    const locs = xmlValues(text, "loc");
    const issues = [];
    const notes = [];
    if (locs.length > SITEMAP_MAX_URLS) issues.push(`${locs.length} URLs; the limit is 50,000 per sitemap`);
    const relative = locs.filter(l => !/^https?:\/\//i.test(l)).length;
    if (relative) issues.push(`${relative} URLs are not absolute`);
    const badDates = xmlValues(text, "lastmod").filter(d => !W3C_DATE.test(d)).length;
    if (badDates) issues.push(`${badDates} invalid <lastmod> dates (use W3C Datetime; a time needs a time zone)`);
    if (/<(priority|changefreq)>/.test(text)) notes.push("Google ignores <priority> and <changefreq>");
    return { type: "urlset", locs, issues, notes };
  }

  if (looksLikeHtml(file)) return null;
  if (/<(rss|feed)[\s>]/.test(text)) return { type: "feed", locs: xmlValues(text, "link"), issues: [], notes: [] };

  const lines = text.split(/\r\n|\r|\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length && lines.every(l => /^https?:\/\//i.test(l))) return { type: "text", locs: lines, issues: [], notes: [] };
  return null;
}

// `files` are the fetched sitemaps as { url, parsed }. `complete` is false when some were not read.
function evaluateSitemaps({ files, complete, inRobots }, pageUrls) {
  const valid = files.filter(f => f.parsed);
  if (valid.length === 0) {
    return {
      file: warn(inRobots ? "The sitemap listed in robots.txt could not be read." : "No sitemap in robots.txt or at /sitemap.xml."),
      inclusion: info("No sitemap to check.")
    };
  }
  const issues = valid.flatMap(f => f.parsed.issues.map(i => `${f.url}: ${i}`));
  files.filter(f => !f.parsed).forEach(f => issues.push(`${f.url} is not a readable sitemap`));
  const notes = [...new Set(valid.flatMap(f => f.parsed.notes))];
  if (!inRobots) notes.push("Not listed in robots.txt. Add a Sitemap: line there, or submit it in Search Console");

  const wanted = pageUrls.filter(Boolean).map(stripHash);
  const found = valid.some(f => f.parsed.type !== "index" && f.parsed.locs.some(l => wanted.includes(stripHash(l))));
  return {
    file: issues.length ? warn(issues.join("\n")) : (notes.length ? info(notes.join(". ") + ".") : pass()),
    inclusion: found ? pass() : (complete
      ? warn("This page is not in the sitemap. List it if you want it in search results.")
      : info("Not found in the sitemaps that were read. Others were skipped to keep the audit fast."))
  };
}

//------------------------------------//
// Structured data
//------------------------------------//

// Types named in Google's search gallery, plus WebSite (site names).
const GOOGLE_TYPES = new Set(["Article", "NewsArticle", "BlogPosting", "BreadcrumbList", "ItemList", "Course", "Dataset",
  "DiscussionForumPosting", "Quiz", "EmployerAggregateRating", "Event", "ImageObject", "JobPosting", "LocalBusiness",
  "MathSolver", "Movie", "Organization", "Product", "ProductGroup", "ProfilePage", "QAPage", "Recipe", "Review",
  "AggregateRating", "SoftwareApplication", "SpeakableSpecification", "VacationRental", "VideoObject", "Book", "WebSite"]);

function collectSchemaTypes(node, types = new Set()) {
  if (Array.isArray(node)) {
    node.forEach(n => collectSchemaTypes(n, types));
  } else if (node && typeof node === "object") {
    [].concat(node["@type"] || []).forEach(t => types.add(String(t).replace(/^(https?:\/\/schema\.org\/|schema:)/, "")));
    Object.values(node).forEach(v => collectSchemaTypes(v, types));
  }
  return types;
}

function evaluateStructuredData(meta) {
  const types = [...collectSchemaTypes(meta.jsonld)];
  (meta.microdataTypes || []).forEach(t => { if (!types.includes(t)) types.push(t); });
  const supported = types.filter(t => GOOGLE_TYPES.has(t));

  let result;
  if (meta.jsonldErrors > 0) result = warn(`${meta.jsonldErrors} JSON-LD block(s) contain invalid JSON and cannot be read.`);
  else if (types.length === 0) result = info("No structured data. It is not required for AI features, but it can make the page eligible for rich results.");
  else if (types.includes("FAQPage")) result = info("Google no longer shows FAQ rich results (since 2026), so FAQPage markup has no visible effect in Search.");
  else if (supported.length === 0) result = info("None of these types is named in Google's rich result gallery. Subtypes may still be eligible; check with the Rich Results Test.");
  else result = pass();
  return { types, supported, result };
}

//------------------------------------//
// Hreflang
//------------------------------------//

function evaluateHreflang(list, pageUrls) {
  if (list.length === 0) return info("None. Only needed when the page has other language or region versions.");
  const issues = [];
  const bad = list.filter(h => !/^(x-default|[a-z]{2}(-[a-z]{4})?(-[a-z]{2})?)$/i.test(h.lang)).map(h => h.lang);
  if (bad.length) issues.push(`Unsupported codes: ${bad.join(", ")}`);
  if (list.some(h => !/^https?:\/\//i.test(h.rawHref || h.href))) issues.push("URLs must be absolute, including https://");
  const wanted = pageUrls.filter(Boolean).map(stripHash);
  if (!list.some(h => wanted.includes(stripHash(h.href)))) issues.push("The page must also list itself");
  return issues.length ? warn(issues.join(". ") + ".") : pass();
}

//------------------------------------//
// Robots exclusion: every way a page can keep a crawler out
//------------------------------------//

// agents: robots.txt user agents, most specific first. names: robots meta tag names,
// which are also X-Robots-Tag prefixes; none means only robots.txt is checked.
const CRAWLERS = [
  { id: "googlebot", name: "Googlebot", kind: "search", engine: "Google Search", agents: ["googlebot"], names: ["robots", "googlebot"], docs: DOCS.robotsTxt },
  { id: "bingbot", name: "Bingbot", kind: "search", engine: "Bing", agents: ["bingbot"], names: ["robots", "bingbot"], docs: "https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0" },
  // Applebot follows the Googlebot rules when robots.txt does not name it.
  { id: "applebot", name: "Applebot", kind: "search", engine: "Apple's search", agents: ["applebot", "googlebot"], names: ["robots", "applebot"], docs: "https://support.apple.com/en-us/119829" },
  { id: "duckduckbot", name: "DuckDuckBot", kind: "search", engine: "DuckDuckGo", agents: ["duckduckbot"], names: ["robots", "duckduckbot"], docs: "https://duckduckgo.com/duckduckgo-help-pages/results/duckduckbot" },
  { id: "yandex", name: "YandexBot", kind: "search", engine: "Yandex", agents: ["yandexbot", "yandex"], names: ["robots", "yandex"], docs: "https://yandex.com/support/webmaster/controlling-robot/robots-txt.html" },
  { id: "google-extended", name: "Google-Extended", kind: "ai", agents: ["google-extended"], names: [], docs: DOCS.googleExtended },
  { id: "gptbot", name: "GPTBot", kind: "ai", agents: ["gptbot"], names: [], docs: "https://platform.openai.com/docs/bots" },
  { id: "oai-searchbot", name: "OAI-SearchBot", kind: "ai", agents: ["oai-searchbot"], names: [], docs: "https://platform.openai.com/docs/bots" },
  { id: "claudebot", name: "ClaudeBot", kind: "ai", agents: ["claudebot"], names: [], docs: "https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler" },
  { id: "perplexitybot", name: "PerplexityBot", kind: "ai", agents: ["perplexitybot"], names: [], docs: "https://docs.perplexity.ai/guides/bots" },
  { id: "ccbot", name: "CCBot", kind: "ai", agents: ["ccbot"], names: [], docs: "https://commoncrawl.org/ccbot" }
];

// The canonical URL of a Link HTTP header, such as: <https://e.com/a>; rel="canonical".
function headerCanonical(header, base) {
  for (const part of (header || "").split(/,(?=\s*<)/)) {
    const m = part.match(/^\s*<([^>]*)>(.*)$/);
    if (m && /;\s*rel\s*=\s*"?([^";]*\s)?canonical(\s[^";]*)?"?\s*(;|$)/i.test(m[2])) {
      try { return new URL(m[1], base).href; } catch { return ""; }
    }
  }
  return "";
}

// What keeps `crawler` from this page. Rows are { id, label, value, result, link, about };
// only Googlebot's carry the check ids that the overview, the prompts and the site report know.
// verdict: { state: "blocked" | "warning" | "allowed", reasons }.
function evaluateRobotsExclusion(data, crawler = CRAWLERS[0], now = Date.now()) {
  const { page, files, meta } = data;
  const google = crawler.id === "googlebot";
  const name = crawler.name;
  const engine = crawler.engine || "search results";
  const robotsOk = files.robots.status === 200 && !looksLikeHtml(files.robots);
  const robots = parseRobotsTxt(robotsOk ? files.robots.text : "");
  const robotsDown = files.robots.status === 0 || files.robots.status === 429 || files.robots.status >= 500;
  const access = robotsVerdict(robots, crawler.agents, data.url);
  const names = crawler.names;
  const checked = names.length > 0;
  const tags = (meta.robotsTags || []).filter(t => names.includes((t.name || "").trim().toLowerCase()));
  const metaRules = combineRobotsRules(tags, "", now, names);
  const rawRules = combineRobotsRules(page.rawRobotsTags, "", now, names);
  const headerRules = checked ? headerRulesFor(page.xRobotsTag, names.filter(n => n !== "robots")) : [];
  const fromHeader = combineRobotsRules([], checked ? page.xRobotsTag : "", now, names);
  const canonical = meta.canonical || headerCanonical(page.link, data.url);
  const canonicalSource = meta.canonical ? "" : (canonical ? " (Link header)" : "");
  const elsewhere = canonical && stripHash(canonical) !== stripHash(data.url);
  const nofollow = checked && (metaRules.nofollow || fromHeader.nofollow);
  const blocked = [], warnings = [];
  const id = key => google ? key : `${crawler.id}:${key}`;

  let status;
  if (page.status === 0) status = info("The page could not be requested without your session, so its public status is unknown.");
  else if (page.status !== 200) { status = warn(`A signed-out request got HTTP ${page.status}. Search engines only index pages that return 200.`); blocked.push(`HTTP ${page.status}`); }
  else if (page.redirected) { status = info(`A signed-out request was redirected to ${page.finalUrl}.`); warnings.push("Redirects"); }
  else status = pass();

  let crawl;
  const rule = access.rule ? `${access.rule} (user-agent: ${access.group}${access.line ? `, line ${access.line}` : ""})` : "";
  if (!access.allowed) { crawl = warn(`robots.txt blocks ${name}, so it cannot read this page or any noindex or snippet rule on it.`); blocked.push("robots.txt"); }
  else if (robotsDown) { crawl = warn(`robots.txt is failing, so ${name} may not crawl this page.`); blocked.push("robots.txt failing"); }
  else crawl = access.rule ? pass(`Allowed by ${rule}.`) : pass(robots.groups.length ? `No rule for ${name} or * matches this URL.` : "No rules apply.");

  const noindexResult = (rules, where) => rules.expired ? warn(`The unavailable_after date in the ${where} has passed, so the page is dropped from results.`)
    : rules.noindex ? warn(`noindex in the ${where} keeps this page out of ${engine}${google ? ", including AI Overviews and AI Mode" : ""}.`) : null;
  let metaResult = !checked ? info(`Only robots.txt is checked for ${name}.`) : noindexResult(metaRules, "robots meta tag");
  if (checked && !metaResult && rawRules.noindex) metaResult = warn("The HTML from the server has noindex and JavaScript removes it. Crawlers may skip rendering and never see the change.");
  if (checked && (metaRules.noindex || metaRules.expired || rawRules.noindex)) blocked.push("noindex in meta tag");
  const headerResult = !checked ? info(`Only robots.txt is checked for ${name}.`) : noindexResult(fromHeader, "X-Robots-Tag header");
  if (checked && (fromHeader.noindex || fromHeader.expired)) blocked.push("noindex in X-Robots-Tag");
  if (elsewhere) warnings.push("Canonical elsewhere");
  if (nofollow) warnings.push("nofollow");

  const tagText = tags.map(t => `${t.name}: ${t.content}`).join("\n");
  const rows = [
    { id: id("crawl"), label: "robots.txt", value: !access.allowed ? `Blocked by ${access.rule}` : robotsDown ? `Failing, HTTP ${files.robots.status || "error"}` : (access.rule ? `Allowed by ${access.rule}` : "Allowed"),
      result: crawl, link: crawler.docs || DOCS.robotsTxt, about: `Applies the ${access.group ? `user-agent: ${access.group}` : "matching"} group to this URL, the way ${name} reads robots.txt.` },
    { id: id("metaRobots"), label: "Robots meta tag", value: checked ? (tagText || "Not set") : "Not checked", result: metaResult || pass(), link: google ? DOCS.robotsMeta : crawler.docs,
      about: checked ? `<meta name="${names.join("\"> or <meta name=\"")}"> in the page. Without one, the page may be indexed and its links followed.` : "" },
    { id: id("xRobotsTag"), label: "X-Robots-Tag header", value: checked ? (headerRules.join(", ") || (page.xRobotsTag ? `Only for other crawlers: ${page.xRobotsTag}` : "Not set")) : "Not checked",
      result: headerResult || pass(), link: google ? DOCS.robotsMeta : crawler.docs, about: checked ? "The same rules as the meta tag, sent as an HTTP header by the server or CDN. It also works for PDFs and images." : "" },
    { id: id("canonicalTarget"), label: "Canonical", value: canonical ? (elsewhere ? `Elsewhere: ${canonical}${canonicalSource}` : `This page${canonicalSource}`) : "Not set",
      result: elsewhere ? info("The canonical points to another URL, so search engines are asked to index that URL instead of this one. A hint, not a block.") : pass(), link: DOCS.canonical,
      about: "A link rel=canonical in the HTML or the Link HTTP header names the URL to index." },
    { id: id("follow"), label: "Links followed", value: !checked ? "Not checked" : nofollow ? "No: nofollow" : "Yes",
      result: nofollow ? info(`nofollow tells ${name} not to follow any link on this page, so it cannot find other pages through it.`) : pass(), link: google ? DOCS.robotsMeta : crawler.docs,
      about: "nofollow in the robots meta tag or the X-Robots-Tag header applies to every link on the page." },
    { id: id("status"), label: "HTTP status", value: page.status ? `HTTP ${page.status}${page.redirected ? `, redirected to ${page.finalUrl}` : ""}` : "Unknown", result: status, link: DOCS.technical,
      about: "Asked without cookies, as a crawler asks." }
  ];
  return { crawler, rows, rule: access, verdict: { state: blocked.length ? "blocked" : warnings.length ? "warning" : "allowed", reasons: blocked.length ? blocked : warnings } };
}

// Other search engines that the page keeps out, for one note in Googlebot's list.
// Reasons that block Googlebot too are left out: its own rows report them.
function otherEnginesRow(data, googlebot) {
  const shared = googlebot.verdict.state === "blocked" ? googlebot.verdict.reasons : [];
  const out = CRAWLERS.filter(c => c.kind === "search" && c.id !== "googlebot")
    .map(c => { const v = evaluateRobotsExclusion(data, c).verdict; return { c, reasons: v.state === "blocked" ? v.reasons.filter(r => !shared.includes(r) && !/^HTTP|failing/.test(r)) : [] }; })
    .filter(x => x.reasons.length);
  return { id: "otherEngines", label: "Other search engines", value: out.length ? `Blocked: ${out.map(x => `${x.c.name} (${x.reasons.join(", ")})`).join(", ")}` : "Allowed",
    result: out.length ? info(`The page is kept out of ${out.map(x => x.c.engine).join(", ")}. Check that this is on purpose.`) : pass(), link: DOCS.robotsTxt,
    about: "Bingbot, Applebot, DuckDuckBot and YandexBot, as robots.txt and the robots rules for each one say." };
}

//------------------------------------//
// Full evaluation
//------------------------------------//

// Rows are { label, value, result, link }.
function evaluateGoogleCriteria(data) {
  const { page, files, sitemaps, meta, agent } = data;
  const robotsOk = files.robots.status === 200 && !looksLikeHtml(files.robots);
  const robots = parseRobotsTxt(robotsOk ? files.robots.text : "");
  const robotsDown = files.robots.status === 0 || files.robots.status === 429 || files.robots.status >= 500;
  const verdict = (...agents) => robotsVerdict(robots, agents, data.url);
  const why = v => v.rule ? `${v.rule} (user-agent: ${v.group})` : "No matching rule";

  const googlebot = verdict("googlebot");
  const rules = combineRobotsRules(meta.robotsTags, page.xRobotsTag);
  const rawRules = combineRobotsRules(page.rawRobotsTags, "");
  const noindex = rules.noindex || rules.expired || rawRules.noindex;
  const pageUrls = [data.url, meta.canonical];

  // --- Eligibility ---
  let statusResult;
  if (page.status === 0) statusResult = info("The page could not be requested without your session, so its public status is unknown.");
  else if (page.status !== 200) statusResult = warn(`A signed-out request got HTTP ${page.status}. Google only indexes pages that return 200.`);
  else if (page.redirected) statusResult = info(`A signed-out request was redirected to ${page.finalUrl}.`);
  else statusResult = pass();

  let crawlResult;
  if (!googlebot.allowed) crawlResult = warn("robots.txt blocks Googlebot, so it cannot read this page or any noindex or snippet rule on it.");
  else if (robotsDown) crawlResult = warn("robots.txt is failing, so Google may not crawl this page.");
  else crawlResult = pass();

  let indexResult;
  if (rules.expired) indexResult = warn("The unavailable_after date has passed, so Google drops the page from results.");
  else if (rules.noindex) indexResult = warn("noindex keeps this page out of Search, including AI Overviews and AI Mode.");
  else if (rawRules.noindex) indexResult = warn("The HTML from the server has noindex and JavaScript removes it. Google may skip rendering and never see the change.");
  else indexResult = pass();

  let snippetResult;
  if (rules.nosnippet) snippetResult = warn("Snippets are blocked. AI Overviews and AI Mode cannot use this page as direct input.");
  else if (rules.maxSnippet > 0) snippetResult = info(`max-snippet:${rules.maxSnippet} also limits how much text AI Overviews and AI Mode can use.`);
  else snippetResult = pass();

  const eligible = googlebot.allowed && !robotsDown && !noindex && !rules.nosnippet && (page.status === 200 || page.status === 0);
  const eligibility = [
    { id: "eligible", label: "Eligible for Google's AI features", value: eligible ? "No blockers found" : "Blocked", link: DOCS.aiGuide,
      result: eligible ? pass() : warn("AI Overviews and AI Mode need a page that is indexed and can show a snippet. See the failed checks below.") },
    { id: "status", label: "Public HTTP status", value: page.status ? `HTTP ${page.status}` : "Unknown", result: statusResult, link: DOCS.technical },
    { id: "crawl", label: "Googlebot access", value: why(googlebot), result: crawlResult, link: DOCS.robotsTxt },
    { id: "index", label: "Indexing allowed", value: noindex ? "No" : "Yes", result: indexResult, link: DOCS.robotsMeta },
    { id: "snippet", label: "Snippet allowed", value: rules.nosnippet ? "No" : "Yes", result: snippetResult, link: DOCS.robotsMeta },
    { id: "nosnippet", label: "data-nosnippet", value: `${agent.nosnippet} section(s) excluded`, link: DOCS.robotsMeta,
      result: agent.nosnippetInvalid ? warn(`${agent.nosnippetInvalid} use(s) on other elements are ignored. It only works on span, div and section.`)
        : (agent.nosnippet ? info("Google leaves this text out of snippets.") : pass()) },
    { id: "crawlLinks", label: "Crawlable links", value: `${agent.uncrawlableLinks} uncrawlable`, link: DOCS.links,
      result: agent.uncrawlableLinks ? warn("These links have no href or use javascript:. Google cannot reliably follow them.") : pass() }
  ];
  if (rules.unused.length) {
    eligibility.push({ id: "unusedRules", label: "Unused robots rules", value: rules.unused.join(", "), result: info("Google no longer uses these rules, so you can remove them."), link: DOCS.robotsMeta });
  }

  // --- Controls: choices, not problems ---
  const extended = verdict("google-extended");
  const other = verdict("googleother");
  const training = robots.groups.some(g => g.agents.includes("__usage_ai-training"));
  const controls = [
    { id: "googleExtended", label: "Google-Extended", value: extended.allowed ? "Allowed" : `Blocked by ${why(extended)}`, link: DOCS.googleExtended,
      result: info(extended.allowed ? "Google may use this page to train its AI models and to ground the Gemini app. Does not affect Search."
        : "Opted out of Gemini training and grounding outside Search. Does not affect Search ranking, AI Overviews or AI Mode.") },
    { id: "googleOther", label: "GoogleOther", value: other.allowed ? "Allowed" : `Blocked by ${why(other)}`, link: DOCS.aiControls,
      result: info("Google's generic crawler for non-Search uses such as research. Does not affect Search.") },
    { id: "trainingSignal", label: "Shared AI training signal", value: training ? "Present in robots.txt" : "Not set", link: DOCS.trainingSignal,
      result: info("The __usage_ai-training user agent is a cross-provider opt-out. Google plans to support it in early 2027.") },
    { id: "searchConsole", label: "Search generative AI control", value: "Check in Search Console", link: DOCS.searchConsoleAiControl,
      result: info("This site setting can exclude you from AI Overviews and AI Mode. It is not visible from outside, so confirm it yourself.") }
  ];

  // --- Agent readiness ---
  const count = (n, reason) => n ? warn(`${n} ${reason}`) : pass();
  const agents = [
    { id: "fields", label: "Form fields with labels", value: `${agent.fields - agent.unlabelledFields} of ${agent.fields}`, link: DOCS.agents,
      result: count(agent.unlabelledFields, "field(s) have no label. Agents use the label to tell what a field is for.") },
    { id: "buttons", label: "Buttons with a name", value: `${agent.buttons - agent.unnamedButtons} of ${agent.buttons}`, link: DOCS.agents,
      result: count(agent.unnamedButtons, "button(s) have no text or accessible name.") },
    { id: "fakeButtons", label: "Real buttons and links", value: `${agent.fakeButtons} clickable div/span`, link: DOCS.agents,
      result: count(agent.fakeButtons, "clickable div or span element(s) lack a role and tabindex. Use <button> or <a>. Only inline onclick handlers are detected.") },
    // A whole-site scan of the HTML as served has no layout to measure (measured: false).
    agent.measured === false
      ? { id: "tinyControls", label: "Control size", value: "Not measured", link: DOCS.agents,
          result: info("Sizes need the page as rendered. Scan with As rendered, or audit the page in the popup.") }
      : { id: "tinyControls", label: "Control size", value: `${agent.tinyControls} too small`, link: DOCS.agents,
          result: count(agent.tinyControls, "visible control(s) are 8px or smaller. Agents may skip them.") }
  ];

  // --- Well-known paths ---
  const isFile = f => f.status === 200 && !looksLikeHtml(f);
  const isJson = f => { try { JSON.parse(f.text); return isFile(f); } catch { return false; } };
  const optionalJson = (f, missing) => isJson(f) ? pass() : (isFile(f) ? warn("The file is not valid JSON.") : info(missing));
  const sitemapResult = evaluateSitemaps(sitemaps, pageUrls);
  const llmsNote = "Optional. Google Search ignores it: it neither helps nor harms visibility. Other AI services may read it.";
  const wellKnown = [
    { id: "robotsFile", label: "/robots.txt", value: isFile(files.robots) ? `Found, ${robots.groups.length} group(s)` : `HTTP ${files.robots.status || "error"}`, result: evaluateRobotsFile(files.robots), link: DOCS.robotsTxt },
    { id: "sitemap", label: "Sitemap", value: sitemaps.files.map(f => f.parsed ? `${f.url} (${f.parsed.type}, ${f.parsed.locs.length} entries)` : `${f.url} (unreadable)`).join("\n"), result: sitemapResult.file, link: DOCS.sitemap },
    { id: "sitemapInclusion", label: "This page in the sitemap", value: sitemapResult.inclusion.ok && !sitemapResult.inclusion.info ? "Found" : "Not found", result: sitemapResult.inclusion, link: DOCS.sitemap },
    { id: "ucp", label: "/.well-known/ucp", value: isJson(files.ucp) ? "Found" : "Not found", link: DOCS.ucp,
      result: optionalJson(files.ucp, "Only for shops that use Universal Commerce Protocol, so AI agents can find their checkout features.") },
    { id: "assetLinks", label: "/.well-known/assetlinks.json", value: isJson(files.assetLinks) ? "Found" : "Not found", link: DOCS.assetLinks,
      result: optionalJson(files.assetLinks, "Only for sites linked to an Android app. Not a ranking factor.") },
    { id: "llms", label: "/llms.txt", value: isFile(files.llms) ? "Found" : "Not found", result: info(llmsNote), link: DOCS.aiGuide },
    { id: "llmsFull", label: "/llms-full.txt", value: isFile(files.llmsFull) ? "Found" : "Not found", result: info(llmsNote), link: DOCS.aiGuide }
  ];

  // The Robots tab: Googlebot's rows, then a note on the other search engines.
  const robotsExclusion = evaluateRobotsExclusion(data);
  return {
    eligible,
    indexable: googlebot.allowed && !noindex && (page.status === 200 || page.status === 0),
    rules, rawRules, googlebot, robotsDown, eligibility, controls, agents, wellKnown,
    robots: { ...robotsExclusion, rows: [...robotsExclusion.rows, otherEnginesRow(data, robotsExclusion)] },
    sitemap: sitemapResult,
    structuredData: evaluateStructuredData(meta),
    hreflang: evaluateHreflang(meta.hreflang, pageUrls)
  };
}

if (typeof module !== "undefined") {
  module.exports = { DOCS, CRAWLERS, pass, warn, info, looksLikeHtml, googlebotHeaderRules, headerRulesFor, headerCanonical, evaluateRobotsExclusion, parseRobotsTxt, robotsVerdict, evaluateRobotsFile, combineRobotsRules, parseSitemap, evaluateSitemaps, evaluateStructuredData, evaluateHreflang, evaluateGoogleCriteria, stripHash };
}
