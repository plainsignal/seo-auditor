// Turns the audit into a Markdown report (job summary and PR comment) and
// workflow annotations. Pure functions, so they are tested without Chrome.

const ICONS = { fix: "❌", note: "ℹ️", pass: "✅" };
const MARKER = "<!-- plainsignal-seo-auditor -->";

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const fixesOf = page => page.rows.filter(r => r.status === "fix");
const notesOf = page => page.rows.filter(r => r.status === "note");

function totals(result) {
  const pages = result.pages;
  return {
    pages: pages.length,
    failed: pages.filter(p => p.error).length,
    pagesToFix: pages.filter(p => fixesOf(p).length).length,
    fixes: pages.reduce((n, p) => n + fixesOf(p).length, 0) + result.site.rows.filter(r => r.status === "fix").length,
    notes: pages.reduce((n, p) => n + notesOf(p).length, 0) + result.site.rows.filter(r => r.status === "note").length
  };
}

// Text from the page goes into a table cell: one line, no HTML, no column breaks.
function cell(text, max = 120) {
  let value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (value.length > max) value = value.slice(0, max - 1) + "…";
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|") || " ";
}

// A fence longer than any run of backticks in the text.
function codeBlock(text) {
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), m => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

const pathLabel = page => new URL(page.url).pathname;

function checkTable(rows) {
  return [
    "| | Check | Found | Why |",
    "|---|---|---|---|",
    ...rows.map(r => `| ${ICONS[r.status]} | [${cell(r.label)}](${r.link}) | ${cell(r.value, 80)} | ${cell(r.reason, 300)} |`)
  ].join("\n");
}

function promptDetails(prompt, count) {
  return prompt ? `<details><summary>✨ Fix with AI: one prompt for ${plural(count, "issue")}</summary>\n\n${codeBlock(prompt)}\n\n</details>` : "";
}

// options: { root, scan, fileUrl(file) -> link or "", limit (characters) }.
function markdown(result, options = {}) {
  const t = totals(result);
  const limit = options.limit || 900000;
  const fileLink = page => {
    const shown = `\`${cell(options.root && options.root !== "." ? `${options.root}/${page.file}` : page.file)}\``;
    const href = options.fileUrl ? options.fileUrl(page.file) : "";
    return href ? `[${shown}](${href})` : shown;
  };

  const head = [MARKER, "## SEO Auditor", ""];
  if (t.pages === 0) {
    head.push(options.scan === "changed" ? "No changed pages to audit." : "No pages found to audit.");
    return head.join("\n") + "\n";
  }
  const verdict = t.fixes
    ? `**${plural(t.pages, "page")} audited: ${plural(t.fixes, "issue")} to fix${t.pagesToFix ? ` on ${plural(t.pagesToFix, "page")}` : ""}, ${plural(t.notes, "note")}.**`
    : `**${plural(t.pages, "page")} audited: nothing to fix, ${plural(t.notes, "note")}.**`;
  head.push(verdict);
  head.push(`${options.scan === "changed" ? "Changed pages" : "All pages"} of ${result.siteUrl}, checked against Google's Search documentation.`);
  if (t.failed) head.push("", `⚠️ ${plural(t.failed, "page")} could not be audited. See the table below.`);
  head.push("");

  // Pages to fix first, then the rest in path order.
  const order = [...result.pages].sort((a, b) => (!!b.error - !!a.error) || (fixesOf(b).length - fixesOf(a).length) || a.file.localeCompare(b.file));
  const tableRows = order.map(p => p.error
    ? `| ⚠️ | ${cell(pathLabel(p))} | ${fileLink(p)} | – | – | ${cell(p.error, 200)} |`
    : `| ${fixesOf(p).length ? ICONS.fix : ICONS.pass} | ${cell(pathLabel(p))} | ${fileLink(p)} | ${fixesOf(p).length} | ${notesOf(p).length} | ${p.eligible ? "Eligible" : "**Blocked**"} |`);

  const sections = [];
  // Blocks of a section, separated by blank lines so Markdown and HTML both end where they should.
  const blocks = (...parts) => parts.filter(Boolean).join("\n\n") + "\n";
  const notesDetails = notes => notes.length ? `<details><summary>${plural(notes.length, "note")}</summary>\n\n${checkTable(notes)}\n\n</details>` : "";

  // Site files are the same for every page, so they are shown once, and only when something is to fix.
  const siteFixes = result.site.rows.filter(r => r.status === "fix");
  if (siteFixes.length) {
    sections.push(blocks("### Site files", checkTable(siteFixes), notesDetails(result.site.rows.filter(r => r.status === "note")),
      promptDetails(result.site.prompt, siteFixes.length)));
  }
  for (const page of order.filter(p => !p.error && fixesOf(p).length)) {
    sections.push(blocks(
      `### ${ICONS.fix} ${cell(pathLabel(page))}\n${fileLink(page)} · ${plural(fixesOf(page).length, "issue")} to fix`,
      checkTable(fixesOf(page)),
      notesDetails(notesOf(page)),
      promptDetails(page.prompt, fixesOf(page).length)
    ));
  }

  let out = head.join("\n") + "\n";
  // Short runs list every page. Long ones list the pages to fix, and fold the rest away.
  const TABLE_HEAD = "| | Page | File | To fix | Notes | Google AI features |\n|---|---|---|---:|---:|---|";
  const fitTable = (rows, budget) => {
    const shown = [];
    let size = TABLE_HEAD.length;
    for (const row of rows) {
      if (size + row.length > budget) break;
      shown.push(row);
      size += row.length + 1;
    }
    const more = rows.length - shown.length;
    return `${TABLE_HEAD}\n${shown.join("\n")}\n` + (more ? `\n…and ${plural(more, "more page")}, listed in the JSON report.\n` : "");
  };
  const problems = order.filter(p => p.error || fixesOf(p).length).length;
  const fold = t.pages > 20 && problems > 0;
  out += fitTable(fold ? tableRows.slice(0, problems) : tableRows, limit / 4);
  if (fold) {
    out += `\n<details><summary>${plural(t.pages - problems, "page")} with nothing to fix</summary>\n\n${fitTable(tableRows.slice(problems), limit / 8)}\n</details>\n`;
  }

  let shownSections = 0;
  for (const section of sections) {
    if (out.length + section.length + 200 > limit) break;
    out += "\n" + section;
    shownSections++;
  }
  if (shownSections < sections.length) out += `\n…and ${plural(sections.length - shownSections, "more section")}, in the JSON report.\n`;
  out += "\n<sub>[SEO Auditor](https://github.com/plainsignal/seo-auditor) by [PlainSignal](https://plainsignal.com/?utm_source=seo_auditor_github_action&utm_medium=github_action&utm_campaign=tools)</sub>\n";
  return out;
}

// GitHub's workflow command escaping.
const escapeData = text => String(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = text => escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

// One annotation per page, on its file, so it shows in the pull request's changed files.
function annotations(result, repoPath) {
  return result.pages.filter(p => p.error || fixesOf(p).length).map(page => {
    const file = repoPath(page.file);
    if (page.error) return `::error file=${escapeProperty(file)},title=${escapeProperty("SEO Auditor could not audit this page")}::${escapeData(page.error)}`;
    const fixes = fixesOf(page);
    const message = fixes.map(r => `${r.label}: ${r.reason}`).join("\n");
    return `::warning file=${escapeProperty(file)},title=${escapeProperty(`SEO: ${plural(fixes.length, "issue")} to fix`)}::${escapeData(message)}`;
  });
}

// A short plain-text line per page for the log.
function logLine(page) {
  if (page.error) return `⚠ ${page.file}: ${page.error}`;
  const fixes = fixesOf(page);
  return fixes.length ? `✗ ${page.file}: ${fixes.map(r => r.label).join(", ")}` : `✓ ${page.file}`;
}

module.exports = { MARKER, totals, markdown, annotations, logLine, cell, codeBlock };
