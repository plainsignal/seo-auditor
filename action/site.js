// The site as files on disk: which files are pages, the URL of each, and what
// the site would answer for a URL. Pure node, so it is tested without Chrome.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8", ".xml": "application/xml", ".json": "application/json",
  ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
  ".webmanifest": "application/manifest+json", ".pdf": "application/pdf", ".gz": "application/gzip", ".wasm": "application/wasm"
};
const contentType = file => TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";

// Google's site verification files are HTML too, but not pages.
const isPage = file => /\.html?$/i.test(file) && !/(^|\/)google[0-9a-f]{16}\.html$/i.test(file);
const toPosix = file => file.split(path.sep).join("/");

// "https://example.com/docs" -> "https://example.com/docs/": the folder the site is served from.
function siteBase(siteUrl) {
  const url = new URL(siteUrl);
  if (!/^https?:$/.test(url.protocol)) throw new Error(`site-url must start with http:// or https://, not ${siteUrl}`);
  url.hash = "";
  url.search = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

// A minimal glob: * stays within a folder, ** crosses folders. Matches paths relative to the site root.
function globToRegExp(glob) {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      source += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") source += "[^/]*";
    else if (c === "?") source += "[^/]";
    else source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

const matcher = globs => {
  const patterns = globs.map(globToRegExp);
  return rel => patterns.some(p => p.test(rel));
};

// Every page under root, as paths relative to it, sorted.
function listPages(root, exclude = []) {
  const excluded = matcher(exclude);
  const out = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const full = path.join(dir, entry.name);
      const rel = toPosix(path.relative(root, full));
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && isPage(rel) && !excluded(rel)) out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}

// public/blog/index.html -> https://example.com/blog/; with cleanUrls, about.html -> /about.
function pageUrl(base, rel, cleanUrls = false) {
  let urlPath = toPosix(rel);
  if (/(^|\/)index\.html?$/i.test(urlPath)) urlPath = urlPath.replace(/index\.html?$/i, "");
  else if (cleanUrls) urlPath = urlPath.replace(/\.html?$/i, "");
  return new URL(urlPath.split("/").map(encodeURIComponent).join("/"), base).href;
}

// The file that answers a URL of the site, or "" when the URL is not on the site or there is none.
function fileForUrl(root, base, url) {
  let pathname;
  try {
    const target = new URL(url);
    const start = new URL(base);
    if (target.origin !== start.origin || !target.pathname.startsWith(start.pathname)) return "";
    pathname = decodeURIComponent(target.pathname.slice(start.pathname.length));
  } catch {
    return "";
  }
  const candidates = pathname === "" || pathname.endsWith("/")
    ? [pathname + "index.html", pathname + "index.htm"]
    : [pathname, pathname + ".html", pathname + "/index.html"];
  const top = path.resolve(root);
  for (const candidate of candidates) {
    const file = path.resolve(top, candidate);
    // Never outside the site, whatever the URL says.
    if (file !== top && !file.startsWith(top + path.sep)) continue;
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch { /* try the next one */ }
  }
  return "";
}

// What the site answers for a URL: { status, body (Buffer), contentType }. status 0 when it is not on the site.
function serve(root, base, url) {
  const file = fileForUrl(root, base, url);
  if (file) return { status: 200, body: fs.readFileSync(file), contentType: contentType(file) };
  try {
    const target = new URL(url);
    if (target.origin !== new URL(base).origin) return { status: 0, body: Buffer.alloc(0), contentType: "" };
  } catch {
    return { status: 0, body: Buffer.alloc(0), contentType: "" };
  }
  const notFound = path.join(root, "404.html");
  return fs.existsSync(notFound)
    ? { status: 404, body: fs.readFileSync(notFound), contentType: TYPES[".html"] }
    : { status: 404, body: Buffer.from("Not found"), contentType: TYPES[".txt"] };
}

// fetchFile for completeAudit() in page-checks.js, read from disk. Other hosts count as unreachable.
function diskFetcher(root, base) {
  const cache = new Map();
  return async url => {
    if (!cache.has(url)) {
      const { status, body, contentType } = serve(root, base, url);
      let text = body.toString("utf8");
      if (status === 200 && /\.gz($|\?)/.test(url)) {
        try { text = zlib.gunzipSync(body).toString("utf8"); } catch { text = ""; }
      }
      cache.set(url, { status, text, contentType, xRobotsTag: "", link: "", redirected: false, finalUrl: url });
    }
    return { ...cache.get(url) };
  };
}

module.exports = { siteBase, globToRegExp, matcher, listPages, isPage, pageUrl, fileForUrl, serve, diskFetcher, toPosix };
