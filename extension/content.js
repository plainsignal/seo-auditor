function scrapePage() {
  const meta = {};

  // Title & Description
  meta.title = document.title || "";
  const description = document.querySelector('meta[name="description"]');
  meta.description = description ? description.content : "";

  // Canonical
  const canonicals = Array.from(document.querySelectorAll('link[rel="canonical"]'));
  const canonical = canonicals[0];
  meta.canonical = canonical ? canonical.href : "";
  meta.canonicalRaw = canonical ? canonical.getAttribute("href") || "" : "";
  meta.canonicalCount = new Set(canonicals.map(c => c.href)).size;
  meta.canonicalInHead = canonicals.every(c => document.head.contains(c));

  // Favicon
  const favicon = document.querySelector('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]');
  meta.favicon = favicon ? favicon.href : "";

  // Robots meta
  meta.robotsTags = Array.from(document.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]'))
    .map(tag => ({ name: tag.name, content: tag.content }));

  // Viewport & charset
  const viewport = document.querySelector('meta[name="viewport"]');
  meta.viewport = viewport ? viewport.content : "";

  const charset = document.querySelector('meta[charset]');
  meta.charset = charset ? charset.getAttribute('charset') : "";

  // Open Graph
  meta.og = {};
  document.querySelectorAll('meta[property^="og:"]').forEach(tag => {
    meta.og[tag.getAttribute('property')] = tag.content;
  });

  // Twitter Cards
  meta.twitter = {};
  document.querySelectorAll('meta[name^="twitter:"]').forEach(tag => {
    meta.twitter[tag.getAttribute('name')] = tag.content;
  });

  // JSON-LD
  meta.jsonld = [];
  meta.jsonldErrors = 0;
  document.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
    try {
      meta.jsonld.push(JSON.parse(script.textContent));
    } catch (e) {
      meta.jsonldErrors++;
    }
  });

  meta.microdataTypes = [...new Set(Array.from(document.querySelectorAll('[itemtype*="schema.org/"]'))
    .map(el => el.getAttribute("itemtype").trim().split("/").pop()))];

  // Hreflang
  meta.hreflang = [];
  document.querySelectorAll('link[rel="alternate"][hreflang]').forEach(link => {
    meta.hreflang.push({
      lang: link.getAttribute('hreflang'),
      href: link.href,
      rawHref: link.getAttribute('href') || ""
    });
  });

  // Headings extraction
  const headings = { H1: 0, H2: 0, H3: 0, H4: 0, H5: 0, H6: 0 };
  const headingContents = { H1: [], H2: [], H3: [], H4: [], H5: [], H6: [] };
  const headingElements = []; // NEW: Store all heading elements in order
  document.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach(h => {
    const tagName = h.tagName; // e.g., 'H1'
    headings[tagName]++; //
    headingContents[tagName].push(h.textContent.trim()); //
    headingElements.push({ // NEW: Add each heading with its tag and text to the ordered list
      tag: tagName, //
      text: h.textContent.trim() //
    });
  });

  // Images extraction (fully compatible)
  const imageNodes = Array.from(document.querySelectorAll("img"));
  const imagesWithAltList = imageNodes.filter(img => img.hasAttribute("alt") && img.getAttribute("alt").trim() !== "")
    .map(img => ({ src: img.src || "(no src)", alt: img.getAttribute("alt") }));
  const imagesWithSrcset = imageNodes.filter(img => img.hasAttribute("srcset")).length;

  const imagesWithoutAltList = imageNodes
    .filter(img => !img.hasAttribute("alt") || img.getAttribute("alt").trim() === "")
    .map(img => img.src || "(no src)");

  const imagesWithoutSrcsetList = imageNodes
    .filter(img => !img.hasAttribute("srcset"))
    .map(img => img.src || "(no src)");

  const images = {
    withAlt: imagesWithAltList.length,
    withoutAlt: imagesWithoutAltList.length,
    listWithAlt: imagesWithAltList,
    listWithoutAlt: imagesWithoutAltList,
    withSrcset: imagesWithSrcset,
    listWithoutSrcset: imagesWithoutSrcsetList,
    total: imagesWithAltList.length + imagesWithoutAltList.length,
  };

  // Links extraction (fully expanded)
  const links = Array.from(document.querySelectorAll("a[href]"));
  const fullLinks = [];
  let internal = 0, external = 0, nofollow = 0, blank = 0, emptyText = 0, shortText = 0;
  const currentHost = location.hostname;

  links.forEach(a => {
    try {
      const href = new URL(a.href).href;
      // Google falls back to image alt text, then the title attribute.
      const imageAlt = Array.from(a.querySelectorAll("img[alt]")).map(img => img.alt.trim()).join(" ").trim();
      const text = a.textContent.trim() || imageAlt || (a.title || "").trim();
      fullLinks.push({
        href: href,
        text: text,
        rel: a.getAttribute('rel') || '',
        target: a.getAttribute('target') || ''
      });
      const linkHost = new URL(href).hostname;
      if (linkHost === currentHost) internal++;
      else external++;
      if ((a.getAttribute('rel') || '').toLowerCase().includes('nofollow')) nofollow++;
      if (a.target === "_blank") blank++;

      if (text === "") emptyText++;
      if (text.length > 0 && text.length < 3) shortText++;

    } catch (e) { }
  });

  const uniqueHrefs = [...new Set(fullLinks.map(l => l.href))];

  // Accessibility extraction
  const lang = document.documentElement.lang || "";

  // Word count extraction
  const mainContent = document.querySelector('main') || document.body;
  let text = mainContent.innerText || '';
  text = text.replace(/\s+/g, ' ').trim();
  const wordCount = text.length > 0 ? text.split(' ').length : 0;
  const charCount = text.length;

  // Signals used by Google's crawlers and by AI agents
  const size = el => el.getBoundingClientRect();
  const hasName = el => !!((el.textContent || "").trim() || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") ||
    el.title || el.value || el.alt || el.querySelector('img[alt]:not([alt=""]), svg title, [aria-label]'));
  const visible = el => size(el).width > 0 && size(el).height > 0;
  const fields = Array.from(document.querySelectorAll("input, select, textarea"))
    .filter(el => !["hidden", "submit", "button", "reset", "image"].includes(el.type) && visible(el));
  const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"], input[type="image"]'))
    .filter(visible);
  const nosnippet = Array.from(document.querySelectorAll("[data-nosnippet]"));
  const nosnippetValid = nosnippet.filter(el => ["SPAN", "DIV", "SECTION"].includes(el.tagName));
  const agent = {
    nosnippet: nosnippetValid.length,
    nosnippetInvalid: nosnippet.length - nosnippetValid.length,
    uncrawlableLinks: document.querySelectorAll('a[href^="javascript:" i], a[onclick]:not([href]), a[routerlink]:not([href])').length,
    fields: fields.length,
    unlabelledFields: fields.filter(el => !(el.labels && el.labels.length) && !el.getAttribute("aria-label") &&
      !el.getAttribute("aria-labelledby") && !el.title).length,
    buttons: buttons.length,
    // A submit input without a value still gets a default name from the browser.
    unnamedButtons: buttons.filter(el => el.type !== "submit" || el.tagName !== "INPUT").filter(el => !hasName(el)).length,
    fakeButtons: document.querySelectorAll("div[onclick]:not([role][tabindex]), span[onclick]:not([role][tabindex])").length,
    // 1px boxes are text hidden for screen readers, not real controls.
    tinyControls: [...buttons, ...fields].filter(el => {
      const { width, height } = size(el);
      return Math.min(width, height) > 1 && Math.min(width, height) <= 8;
    }).length
  };

  return {
    url: location.href,
    agent: agent,
    meta: meta,
    wordCount: wordCount,
    charCount: charCount,
    content: {
      headings: headings,
      headingContents: headingContents,
      headingElements: headingElements, // NEW: Include the ordered list of heading elements
      images: images,
      links: {
        internal: internal,
        external: external,
        nofollow: nofollow,
        blank: blank,
        total: links.length,
        uniq: uniqueHrefs.length,
        emptyText: emptyText,
        shortText: shortText,
        fullList: fullLinks
      }
    },
    accessibility: { lang: lang }
  };
}