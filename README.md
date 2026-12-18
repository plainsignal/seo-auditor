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
- ✅ Accessibility checks (lang attribute, headings, image alt)
- ✅ Word count and character count
- ✅ Technical SEO signals (structured data, charset, viewport, Open Graph completeness)
- ✅ Color-coded audit scores, helpful suggestions, official documentation links
- ✅ Overview that lists what to fix first, with a search result preview
- ✅ AI fix prompts: copy a ready-made prompt for one check, one section or a whole tab, naming the exact images, links and elements to fix, and paste it into an AI coding agent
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
│ ├── popup.css
│ ├── popup.html
│ ├── popup.js
│ ├── prompts.js          # Fix prompts for AI agents, built from the audit
│ └── rings.svg
├── test
│ ├── action-chrome.test.js
│ ├── action.test.js
│ ├── fixtures/site       # A small site for the action's tests
│ ├── google-criteria.test.js
│ └── prompts.test.js
├── LICENSE
├── README.md
```

- All extension source files are stored inside the `/extension` folder.
- `seo-auditor-extension.zip` is the ready-to-upload package for Chrome Web Store submission.
- `Makefile` includes optional helper tasks for packaging.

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
