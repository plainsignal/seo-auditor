#!/usr/bin/env node
// The GitHub Action: picks the pages, audits them, reports, and sets the job's result.
// Also runs on its own: node action/index.js --path public --site-url https://example.com --scan full
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const site = require("./site.js");
const report = require("./report.js");
const { auditPages } = require("./audit.js");

// Command line flags stand in for the action's inputs.
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const flag = argv[i].match(/^--([a-z-]+)(?:=(.*))?$/);
  if (!flag) continue;
  const value = flag[2] ?? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true");
  process.env[`INPUT_${flag[1].toUpperCase()}`] = value;
}

const input = (name, fallback = "") => (process.env[`INPUT_${name.toUpperCase()}`] ?? "").trim() || fallback;
const list = text => text.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
const flag = name => /^(true|yes|1)$/i.test(input(name));
const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
const log = text => process.stdout.write(text + "\n");

function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

const git = (...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function hasCommit(sha) {
  try { git("cat-file", "-e", `${sha}^{commit}`); return true; } catch { return false; }
}

// Files changed by the pull request or push, relative to the repository; null when unknown.
function changedFiles() {
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")) : {};
  const base = event.pull_request ? event.pull_request.base.sha : event.before;
  if (!base || /^0+$/.test(base)) return null;
  try {
    if (!hasCommit(base)) git("fetch", "--no-tags", "--depth=1", "origin", base);
    return git("diff", "--name-only", "--diff-filter=ACMR", base, "HEAD").split("\n").filter(Boolean);
  } catch (error) {
    log(`::warning title=SEO Auditor::Could not list the changed files (${error.message.split("\n")[0]}), so every page is audited.`);
    return null;
  }
}

// The site's address: the input, else a CNAME file (GitHub Pages), else a placeholder.
function siteUrl(root) {
  const given = input("site-url");
  if (given) return given;
  try {
    const cname = fs.readFileSync(path.join(root, "CNAME"), "utf8").trim();
    if (cname) return `https://${cname}`;
  } catch { /* no CNAME */ }
  log("::warning title=SEO Auditor::Set site-url to your site's address. Without it, canonical and internal link checks compare against http://localhost/.");
  return "http://localhost/";
}

const SITE_FILES = /^(robots\.txt|sitemap[^/]*\.xml(\.gz)?|llms(-full)?\.txt|\.well-known\/.+)$/;

// The pages to audit, relative to root, and how they were picked.
function pickPages(root, rootRel) {
  const exclude = list(input("exclude", "404.html"));
  const excluded = site.matcher(exclude);
  const inRoot = files => files
    .map(f => site.toPosix(f))
    .filter(f => rootRel === "" || f.startsWith(rootRel + "/"))
    .map(f => rootRel === "" ? f : f.slice(rootRel.length + 1));
  const usable = rel => site.isPage(rel) && !excluded(rel) && fs.existsSync(path.join(root, rel));

  const given = list(input("files"));
  if (given.length) return { scan: "changed", pages: [...new Set(inRoot(given))].filter(usable).sort() };

  const mode = input("scan", "auto");
  if (!["auto", "changed", "full"].includes(mode)) throw new Error(`scan must be auto, changed or full, not ${mode}`);
  const changed = mode === "full" ? null : changedFiles();
  if (!changed) {
    if (mode === "changed") log("No pull request or push to compare with, so every page is audited.");
    return { scan: "full", pages: site.listPages(root, exclude) };
  }
  const files = inRoot(changed);
  const pages = files.filter(usable).sort();
  // A changed robots.txt, sitemap or llms.txt is checked through the home page.
  if (!pages.length && files.some(f => SITE_FILES.test(f)) && usable("index.html")) pages.push("index.html");
  return { scan: "changed", pages };
}

async function comment(body, hasFixes) {
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")) : {};
  const number = event.pull_request?.number;
  const token = input("github-token");
  if (!number || !token) return log("No pull request to comment on.");
  const api = `${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/${process.env.GITHUB_REPOSITORY}`;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "seo-auditor-action" };
  const call = async (url, options = {}) => {
    const res = await fetch(url, { headers, ...options });
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  try {
    let existing = null;
    for (let page = 1; page <= 10 && !existing; page++) {
      const comments = await call(`${api}/issues/${number}/comments?per_page=100&page=${page}`);
      existing = comments.find(c => (c.body || "").includes(report.MARKER));
      if (comments.length < 100) break;
    }
    if (existing) await call(`${api}/issues/comments/${existing.id}`, { method: "PATCH", body: JSON.stringify({ body }) });
    else if (hasFixes) await call(`${api}/issues/${number}/comments`, { method: "POST", body: JSON.stringify({ body }) });
  } catch (error) {
    // Pull requests from forks get a read-only token.
    log(`::warning title=SEO Auditor::Could not comment on the pull request (${error.message}). It needs permissions: pull-requests: write.`);
  }
}

async function main() {
  const rootRel = site.toPosix(path.normalize(input("path", "."))).replace(/^\.\/?|\/$/g, "");
  const root = path.resolve(workspace, rootRel || ".");
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`path ${input("path", ".")} is not a folder in the repository.`);
  const failOn = input("fail-on", "fix");
  if (!["fix", "never"].includes(failOn)) throw new Error(`fail-on must be fix or never, not ${failOn}`);

  const { scan, pages } = pickPages(root, rootRel);
  log(`Auditing ${pages.length} ${scan === "changed" ? "changed " : ""}page(s) in ${rootRel || "."}`);

  const repoPath = file => rootRel ? `${rootRel}/${file}` : file;
  const result = pages.length
    ? await auditPages({
        root, source: repoPath, siteUrl: siteUrl(root), pages, cleanUrls: flag("clean-urls"), allowExternal: flag("allow-external"),
        ignore: list(input("ignore-checks")), chromePath: input("chrome-path"), concurrency: Number(input("concurrency", "4")) || 4,
        onPage: page => log(report.logLine(page))
      })
    : { siteUrl: input("site-url"), pages: [], site: { rows: [], prompt: "" } };

  const server = process.env.GITHUB_SERVER_URL || "https://github.com";
  const sha = process.env.GITHUB_SHA;
  const fileUrl = file => process.env.GITHUB_REPOSITORY && sha ? `${server}/${process.env.GITHUB_REPOSITORY}/blob/${sha}/${repoPath(file).split("/").map(encodeURIComponent).join("/")}` : "";
  const t = report.totals(result);

  report.annotations(result, repoPath).slice(0, 50).forEach(line => log(line));

  const reportFile = path.resolve(workspace, input("report", path.join(process.env.RUNNER_TEMP || require("node:os").tmpdir(), "seo-audit.json")));
  fs.writeFileSync(reportFile, JSON.stringify({ scan, ...result, totals: t }, null, 2));
  setOutput("pages", t.pages);
  setOutput("fixes", t.fixes);
  setOutput("notes", t.notes);
  setOutput("report", reportFile);

  const summary = report.markdown(result, { root: rootRel || ".", scan, fileUrl });
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  else log("\n" + summary);
  if (flag("comment")) await comment(report.markdown(result, { root: rootRel || ".", scan, fileUrl, limit: 60000 }), t.fixes > 0 || t.failed > 0);

  log(`\n${t.pages} page(s) audited: ${t.fixes} to fix, ${t.notes} note(s). Report: ${reportFile}`);
  if (failOn === "fix" && (t.fixes || t.failed)) {
    log(`::error title=SEO Auditor::${t.fixes} issue(s) to fix${t.failed ? `, ${t.failed} page(s) not audited` : ""}. See the job summary. Set fail-on: never to only report.`);
    process.exitCode = 1;
  }
}

main().catch(error => {
  log(`::error title=SEO Auditor::${error.message}`);
  process.exitCode = 1;
});
