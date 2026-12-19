//------------------------------------------------------------------//
// One audited page as a report entry: its rows, with the fix of each
// row to fix, and its prompt. Shared by the whole-site scan (scan.html)
// and the GitHub Action (action/), so both write the same report.
//------------------------------------------------------------------//

// Checks of site files: the same answer on every page, so they are reported once.
const SITE_CHECK_IDS = ["robotsFile", "sitemap", "ucp", "assetLinks", "llms", "llmsFull"];
// Choices, not problems, and one of them can only be checked in Search Console.
const SKIPPED_CHECK_IDS = ["googleExtended", "googleOther", "trainingSignal", "searchConsole"];

function siteAuditHelpers() {
  if (typeof module !== "undefined") {
    return { ...require("./page-checks.js"), ...require("./prompts.js") };
  }
  return { pageChecks, overviewChecks, issueForRow, promptText };
}

function rowStatus(result) {
  return !result.ok ? "fix" : (result.info ? "note" : "pass");
}

// The issues of the rows to fix, with the prompt text that lists them.
function promptFor(data, rows) {
  const { issueForRow, promptText } = siteAuditHelpers();
  const issues = rows.filter(r => !r.result.ok).map(r => issueForRow(data, r)).filter(Boolean);
  return { issues, text: issues.length ? promptText(issues, data.url) : "" };
}

// data is a completed audit (completeAudit in page-checks.js).
// options: { ignore: check ids to leave out, source: how the page prompt names the page's file, or "" }.
// Returns { page: { url, title, eligible, rows, prompt }, site: { rows, prompt } }.
// A row to fix carries `fix`: { task, items, how, docs } from prompts.js.
function auditEntry(data, options = {}) {
  const { pageChecks, overviewChecks } = siteAuditHelpers();
  const ignore = new Set(options.ignore || []);
  const rows = overviewChecks(data, pageChecks(data, data.audit))
    .filter(r => !SKIPPED_CHECK_IDS.includes(r.id) && !ignore.has(r.id));
  const pageRows = rows.filter(r => !SITE_CHECK_IDS.includes(r.id));
  const siteRows = rows.filter(r => SITE_CHECK_IDS.includes(r.id));

  const out = (list, issues) => list.map(row => {
    const entry = {
      id: row.id, label: row.label, value: String(row.value ?? ""), status: rowStatus(row.result),
      reason: row.result.reason || "", link: row.link
    };
    const issue = entry.status === "fix" && issues.find(i => i.id === row.id);
    if (issue) entry.fix = { task: issue.task.replace("{page}", data.url), items: issue.items || [], how: issue.how || "", docs: issue.docs || row.link };
    return entry;
  });

  const pagePrompt = promptFor(data, pageRows);
  const sitePrompt = promptFor(data, siteRows);
  const prompt = pagePrompt.text && options.source
    ? `${pagePrompt.text}\n\nThe page is ${options.source} in this repository. If that file is generated, change its source instead.`
    : pagePrompt.text;
  return {
    page: { url: data.url, title: data.meta.title, eligible: data.google.eligible, rows: out(pageRows, pagePrompt.issues), prompt },
    site: { rows: out(siteRows, sitePrompt.issues), prompt: sitePrompt.text }
  };
}

if (typeof module !== "undefined") {
  module.exports = { auditEntry, rowStatus, SITE_CHECK_IDS, SKIPPED_CHECK_IDS };
}
