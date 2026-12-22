# SEO Auditor Chrome Extension

SEO Auditor is a powerful Chrome Extension that performs instant, full on-page SEO audits directly inside your browser. It analyzes meta tags, headings, images, links, indexing signals, accessibility, structured data, and more — all client-side, privacy-first, and fully open-source.

---

## 🔧 Features

- ✅ Eligibility for Google's AI features (AI Overviews, AI Mode), based on [Google's AI optimization guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
- ✅ AI usage controls (Google-Extended, GoogleOther, shared AI training signal, snippet rules)
- ✅ AI agent readiness (form labels, button names, real buttons and links, control size)
- ✅ Well-known paths (`/robots.txt`, sitemaps, `/.well-known/ucp`, `/.well-known/assetlinks.json`, `/llms.txt`, `/llms-full.txt`)
- ✅ Meta tag audits (title, description, canonical, robots, Open Graph, Twitter, JSON-LD, viewport, charset, language, favicon)
- ✅ Headings structure audit (H1–H6 with hierarchy)
- ✅ Image audits (alt attributes, srcset, missing tags)
- ✅ Link audits (internal, external, nofollow, empty anchor text, short text)
- ✅ Indexability checks (HTTP status, robots.txt rules as Googlebot reads them, robots meta, X-Robots-Tag, sitemap indexes and inclusion)
- ✅ Robots exclusion checker: whether robots.txt, the robots meta tag, the X-Robots-Tag header, the canonical (HTML or Link header), nofollow or the HTTP status keeps a crawler out, for Googlebot, Bingbot, Applebot, DuckDuckBot, YandexBot and AI crawlers (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended, CCBot), with the matching robots.txt line highlighted. The site report flags every page Google cannot crawl or index
- ✅ Accessibility checks (lang attribute, headings, image alt)
- ✅ Word count and character count
- ✅ Technical SEO signals (structured data, charset, viewport, Open Graph completeness)
- ✅ Color-coded audit scores, helpful suggestions, official documentation links
- ✅ Overview that lists what to fix first, with a search result preview
- ✅ AI fix prompts: copy a ready-made prompt for one check, one section or a whole tab, naming the exact images, links and elements to fix, and paste it into an AI coding agent
- ✅ Whole site: audits every page in the sitemap, in its own tab, and builds a site report with the top bottlenecks, a report for each page and one CSV file per category for AI agents. Download it all as a ZIP
- ✅ GitHub Action: audits your site's HTML files on every pull request or push, with the same checks
- ✅ Light and dark mode
- ✅ Fully client-side, no servers, no tracking, no data collection
- ✅ Chrome Manifest v3 compliant

---

## 📦 Repository Structure

```
├── action.yml            # The GitHub Action
├── action
│ ├── audit.js            # Opens each page in headless Chrome and runs the extension's checks
│ ├── chrome.js           # Starts Chrome and speaks the DevTools protocol over a pipe
│ ├── index.js            # Picks the pages, writes the report, sets the job's result
│ ├── report.js           # Job summary, pull request comment and annotations
│ └── site.js             # Serves the site's files from disk at its real address
├── extension
│ ├── background.js
│ ├── content.js
│ ├── fonts               # Instrument Sans and JetBrains Mono (SIL OFL), the fonts of plainsignal.com
│ ├── google-criteria.js
│ ├── icons
│ │ ├── icon128.png
│ │ ├── icon16.png
│ │ ├── icon48.png
│ │ └── plainsignal.png
│ ├── manifest.json
│ ├── page-checks.js      # The page checks, shared by the popup and the GitHub Action
│ ├── page.html / page-view.js     # One page of the site report
│ ├── popup.css
│ ├── popup.html
│ ├── popup.js
│ ├── prompts.js          # Fix prompts for AI agents, built from the audit
│ ├── report.html / report-view.js # The site report: overview, bottlenecks, categories, pages, CSV files
│ ├── report.css          # The site report's look, also used in its ZIP
│ ├── report-store.js     # Keeps the last site scan in IndexedDB
│ ├── rings.svg
│ ├── scan.html / scan.js # The whole-site scan, in its own tab
│ ├── site-audit.js       # One audited page as a report entry, shared with the GitHub Action
│ ├── site-report.js      # Report data, CSV files and the ZIP's files
│ ├── site-scan.js        # Sitemap reading and the scan queue
│ └── zip.js              # A small ZIP writer (CompressionStream)
├── test
│ ├── action-chrome.test.js
│ ├── action.test.js
│ ├── fixtures/site       # A small site for the action's tests
│ ├── google-criteria.test.js
│ ├── prompts.test.js
│ ├── robots-exclusion.test.js # The Robots tab and what the site report flags
│ └── site-scan.test.js   # Sitemap reading, report data, CSV files and the ZIP
├── LICENSE
├── README.md
```

- All extension source files are stored inside the `/extension` folder.
- `seo-auditor-extension.zip` is the ready-to-upload package for Chrome Web Store submission.
- `Makefile` includes optional helper tasks for packaging.

---

## 🌐 Whole site

Open the extension on any page of your site and go to **Whole site**.

1. Check the sitemap. It is filled in from robots.txt, or `/sitemap.xml`.
2. Pick the pages: all of them, the section of the page you are on (such as `/blog/`), or a sample of the first 100.
3. Pick how to read them:
   - **As served** fetches the HTML your server sends and audits it without running JavaScript. It is fast, and it is what Googlebot reads first. Control sizes cannot be measured without layout, so that check is skipped.
   - **As rendered** opens each page in a minimized window, as the popup audits the page you are on. Use it for sites built in the browser.
4. Click **Audit**. The scan runs in its own tab, so you can close the popup. You can pause it, or stop it and get a report of the pages audited so far.

When it ends, the report opens in that tab:

- **Overview**: pages audited, pages to fix, issues to fix, and the top bottlenecks: the checks that fail on the most pages.
- **Categories** and **checks**: how to fix each one and every page it affects.
- **All pages**, worst first, each with its own report and fix prompt. Previous and next (or the ← → keys) walk through them.
- **CSV files for AI agents**: one file per category with only the issues to fix, plus notes, all issues, pages and site files. Each row names the page, the check, what was found, what to change and the exact elements. **Fix with AI** gives a prompt for the whole site, a category, a check or a page.
- **Download ZIP**: the same report as files, to keep or share: `index.html`, `pages/`, `csv/`.

The last report stays in the extension until the next scan. Open it from the popup's **Last scan** line. Up to 10,000 pages are audited per scan.

---

## 🚀 Installation (Developer Mode)

1. Clone this repository.
2. Open `chrome://extensions/` in your Chrome browser.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `/extension` folder.
5. The extension will be loaded for testing and development.

Run the tests with `node --test` (no dependencies). The Chrome test is skipped when Chrome is not installed.

---

## 🤖 GitHub Action

The same audit runs in GitHub Actions on your site's HTML files. It audits the pages a pull request or push changes, or every page of the site. It writes a report to the job summary, marks each page in the pull request's changed files, and fails the job while something is left to fix. Each page with issues gets one fix prompt that names its file, ready to paste into an AI coding agent.

Add `.github/workflows/seo-audit.yml` to your site's repository:

```yaml
name: SEO audit

on:
  pull_request:
  push:
    branches: [main]
  workflow_dispatch: # run by hand to audit every page

permissions:
  contents: read
  pull-requests: write # only for comment: true

jobs:
  seo:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: plainsignal/seo-auditor@v1
        with:
          path: public                  # the folder with your HTML files
          site-url: https://example.com # your site's address
          comment: true                 # also post the report on the pull request
```

On a pull request or push it audits only the changed `.html` files under `path`. When robots.txt, a sitemap or llms.txt changes, it audits the home page so the site checks run. Any other event, such as `workflow_dispatch` or `schedule`, audits every page. Set `scan: full` to always audit every page.

If the site is built in the workflow (Hugo, Jekyll, Astro, Next.js export, ...), build it first and audit the output folder with `scan: full`. Changed files are only known for HTML that is committed to the repository:

```yaml
      - run: npm ci && npm run build
      - uses: plainsignal/seo-auditor@v1
        with:
          path: dist
          site-url: https://example.com
          scan: full
```

How it works: Chrome opens each page at its real address (`site-url` + its path), and every request to the site is answered from the files in `path`. So canonical URLs, internal links, robots.txt and sitemaps are checked as Google would see them after a deploy, before you deploy. Requests to other hosts are blocked by default, so analytics never counts the audit. GitHub's hosted runners already have Chrome. The action has no dependencies.

### Inputs

| Input | Default | What it does |
|---|---|---|
| `path` | `.` | Folder of the site's HTML files, relative to the repository. |
| `site-url` | `CNAME` file in `path` | The site's public address. For a GitHub Pages project site, include the folder: `https://user.github.io/repo/`. |
| `scan` | `auto` | `auto`: the changed pages on a pull request or push, every page otherwise. `changed`: only the changed pages. `full`: every page. |
| `files` | | Pages to audit instead, one per line or comma separated, relative to the repository. For example the output of a changed-files step. |
| `exclude` | `404.html` | Globs relative to `path` to skip, such as `404.html, drafts/**`. Setting it replaces the default. |
| `clean-urls` | `false` | `true` when `about.html` is served at `/about`. |
| `ignore-checks` | | Check ids to leave out, comma separated. See below. |
| `fail-on` | `fix` | `fix`: fail the job when any page has an issue to fix. `never`: only report. |
| `comment` | `false` | `true` to post the report on the pull request and update it on each run. Needs `pull-requests: write`. |
| `allow-external` | `false` | `true` to let pages load files from other hosts, for pages that need them to render. |
| `report` | temporary file | Where to write the full JSON report. |
| `chrome-path` | | Chrome to use, for runners without it. |
| `concurrency` | `4` | Pages audited at once. |

Outputs: `pages`, `fixes`, `notes` and `report` (the JSON report's path, for `actions/upload-artifact`).

### Check ids

| Group | Ids |
|---|---|
| Google Search and AI features | `status`, `crawl`, `index`, `snippet`, `nosnippet`, `crawlLinks`, `unusedRules` |
| Meta | `title`, `description`, `canonical`, `robots`, `jsonld`, `hreflang`, `opengraph`, `language`, `viewport`, `charset`, `favicon` |
| Content | `h1`, `words`, `internalLinks`, `emptyAnchors`, `shortAnchors`, `images`, `srcset` |
| AI agents | `fields`, `buttons`, `fakeButtons`, `tinyControls` |
| Site files (reported once) | `robotsFile`, `sitemap`, `ucp`, `assetLinks`, `llms`, `llmsFull`, and `sitemapInclusion` for each page |

For example, `ignore-checks: srcset, internalLinks` stops responsive images and the internal link count from failing the job.

### Run it on your machine

```
node action/index.js --path public --site-url https://example.com --scan full
```

It prints the report as Markdown. Every input works as a `--flag`.

---

## 🔐 Privacy-First

- 100% client-side execution
- No tracking, no analytics, no data collection
- No external servers involved
- Fully GDPR & CCPA compliant

---

## 🔓 Open Source

This project is fully open-source and community-driven.

- GitHub: [https://github.com/plainsignal/seo-auditor](https://github.com/plainsignal/seo-auditor)

Contributions, bug reports and feature suggestions are welcome.

---

## 📝 License

This project is licensed under the [Apache 2.0 License](LICENSE).

---

Developed by [PlainSignal](https://plainsignal.com/ "privacy-focused simple web analytics").
