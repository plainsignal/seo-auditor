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
- ✅ Light and dark mode
- ✅ Fully client-side, no servers, no tracking, no data collection
- ✅ Chrome Manifest v3 compliant

---

## 📦 Repository Structure

```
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
│ ├── popup.css
│ ├── popup.html
│ ├── popup.js
│ ├── prompts.js          # Fix prompts for AI agents, built from the audit
│ └── rings.svg
├── test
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

Run the tests with `node --test` (no dependencies).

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
