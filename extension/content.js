// An element as a short opening tag plus the start of its text, e.g. <button class="buy"> "Add to cart".
function describeElement(el) {
  const cut = (text, max) => text.length > max ? text.slice(0, max - 1) + "…" : text;
  const attrs = ["id", "class", "name", "type", "role", "href", "src", "placeholder", "aria-label"]
    .filter(name => el.hasAttribute(name) && el.getAttribute(name).trim())
    .map(name => `${name}="${cut(el.getAttribute(name).trim().replace(/\s+/g, " "), 60)}"`);
  if (el.hasAttribute("onclick")) attrs.push("onclick");
  const text = cut((el.textContent || "").replace(/\s+/g, " ").trim(), 40);
  return `<${el.tagName.toLowerCase()}${attrs.map(a => " " + a).join("")}>` + (text ? ` "${text}"` : "");
}

// Only function declarations at the top level: this file is injected again on every audit.
function describeAll(elements) {
  return elements.slice(0, 25).map(describeElement);
}

// The robots meta tags: the generic one and those of the crawlers that the Robots tab knows.
// Also used on the HTML as served (DOMParser), by the popup, the site scan and the GitHub Action.
function robotsMetaTags(doc) {
  return Array.from(doc.querySelectorAll("meta[name]"))
    .filter(tag => /^(robots|googlebot|bingbot|applebot|duckduckbot|yandex)$/i.test(tag.getAttribute("name").trim()))
    .map(tag => ({ name: tag.getAttribute("name").trim(), content: tag.getAttribute("content") || "" }));
}

// doc and pageUrl let the site scan audit HTML fetched without opening it (DOMParser).
// Such a document has no layout, so rendered is false: sizes cannot be measured.
function scrapePage(doc = document, pageUrl = location.href, rendered = true) {
  const meta = {};

  // Title & Description
  meta.title = doc.title || "";
  const description = doc.querySelector('meta[name="description"]');
  meta.description = description ? description.content : "";

  // Canonical
  const canonicals = Array.from(doc.querySelectorAll('link[rel="canonical"]'));
  const canonical = canonicals[0];
  meta.canonical = canonical ? canonical.href : "";
  meta.canonicalRaw = canonical ? canonical.getAttribute("href") || "" : "";
  meta.canonicalCount = new Set(canonicals.map(c => c.href)).size;
  meta.canonicalInHead = canonicals.every(c => doc.head.contains(c));
  meta.canonicalList = [...new Set(canonicals.map(c => c.getAttribute("href") || ""))];

  // Favicon
  const favicon = doc.querySelector('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]');
  meta.favicon = favicon ? favicon.href : "";

  // Robots meta
  meta.robotsTags = robotsMetaTags(doc);

  // Viewport & charset
  const viewport = doc.querySelector('meta[name="viewport"]');
  meta.viewport = viewport ? viewport.content : "";

  const charset = doc.querySelector('meta[charset]');
  meta.charset = charset ? charset.getAttribute('charset') : "";

  // Open Graph
  meta.og = {};
  doc.querySelectorAll('meta[property^="og:"]').forEach(tag => {
    meta.og[tag.getAttribute('property')] = tag.content;
  });

  // Twitter Cards
  meta.twitter = {};
  doc.querySelectorAll('meta[name^="twitter:"]').forEach(tag => {
    meta.twitter[tag.getAttribute('name')] = tag.content;
  });

  // JSON-LD
  meta.jsonld = [];
  meta.jsonldErrors = 0;
  doc.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
    try {
      meta.jsonld.push(JSON.parse(script.textContent));
    } catch (e) {
      meta.jsonldErrors++;
    }
  });

  meta.microdataTypes = [...new Set(Array.from(doc.querySelectorAll('[itemtype*="schema.org/"]'))
    .map(el => el.getAttribute("itemtype").trim().split("/").pop()))];

  // Hreflang
  meta.hreflang = [];
  doc.querySelectorAll('link[rel="alternate"][hreflang]').forEach(link => {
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
  doc.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach(h => {
    const tagName = h.tagName; // e.g., 'H1'
    headings[tagName]++; //
    headingContents[tagName].push(h.textContent.trim()); //
    headingElements.push({ // NEW: Add each heading with its tag and text to the ordered list
      tag: tagName, //
      text: h.textContent.trim() //
    });
  });

  // Images extraction (fully compatible)
  const imageNodes = Array.from(doc.querySelectorAll("img"));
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
  const links = Array.from(doc.querySelectorAll("a[href]"));
  const fullLinks = [];
  let internal = 0, external = 0, nofollow = 0, blank = 0, emptyText = 0, shortText = 0;
  const currentHost = new URL(pageUrl).hostname;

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
  const lang = doc.documentElement.lang || "";

  // Word count extraction
  const mainContent = doc.querySelector('main') || doc.body || doc.documentElement;
  // Without layout, innerText is textContent, which would count script and style text too.
  if (!rendered) mainContent.querySelectorAll("script, style, noscript, template").forEach(el => el.remove());
  let text = mainContent.innerText || '';
  text = text.replace(/\s+/g, ' ').trim();
  const wordCount = text.length > 0 ? text.split(' ').length : 0;
  const charCount = text.length;

  // Signals used by Google's crawlers and by AI agents
  const size = el => el.getBoundingClientRect();
  const hasName = el => !!((el.textContent || "").trim() || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") ||
    el.title || el.value || el.alt || el.querySelector('img[alt]:not([alt=""]), svg title, [aria-label]'));
  // Without layout, only what is hidden in the HTML itself counts as hidden.
  const visible = el => rendered ? size(el).width > 0 && size(el).height > 0 : !el.closest("[hidden], [aria-hidden='true']");
  const fields = Array.from(doc.querySelectorAll("input, select, textarea"))
    .filter(el => !["hidden", "submit", "button", "reset", "image"].includes(el.type) && visible(el));
  const buttons = Array.from(doc.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"], input[type="image"]'))
    .filter(visible);
  const nosnippet = Array.from(doc.querySelectorAll("[data-nosnippet]"));
  const nosnippetValid = nosnippet.filter(el => ["SPAN", "DIV", "SECTION"].includes(el.tagName));
  const uncrawlable = Array.from(doc.querySelectorAll('a[href^="javascript:" i], a[onclick]:not([href]), a[routerlink]:not([href])'));
  const unlabelled = fields.filter(el => !(el.labels && el.labels.length) && !el.getAttribute("aria-label") &&
    !el.getAttribute("aria-labelledby") && !el.title);
  // A submit input without a value still gets a default name from the browser.
  const unnamed = buttons.filter(el => el.type !== "submit" || el.tagName !== "INPUT").filter(el => !hasName(el));
  const fake = Array.from(doc.querySelectorAll("div[onclick]:not([role][tabindex]), span[onclick]:not([role][tabindex])"));
  // 1px boxes are text hidden for screen readers, not real controls.
  const tiny = !rendered ? [] : [...buttons, ...fields].filter(el => {
    const { width, height } = size(el);
    return Math.min(width, height) > 1 && Math.min(width, height) <= 8;
  });
  const nosnippetOther = nosnippet.filter(el => !nosnippetValid.includes(el));
  const agent = {
    nosnippet: nosnippetValid.length,
    nosnippetInvalid: nosnippetOther.length,
    uncrawlableLinks: uncrawlable.length,
    fields: fields.length,
    unlabelledFields: unlabelled.length,
    buttons: buttons.length,
    unnamedButtons: unnamed.length,
    fakeButtons: fake.length,
    tinyControls: tiny.length,
    measured: rendered,
    // Short descriptions of the elements, so a fix prompt can point at them.
    elements: {
      nosnippetInvalid: describeAll(nosnippetOther),
      uncrawlableLinks: describeAll(uncrawlable),
      unlabelledFields: describeAll(unlabelled),
      unnamedButtons: describeAll(unnamed),
      fakeButtons: describeAll(fake),
      tinyControls: describeAll(tiny)
    }
  };

  return {
    url: pageUrl,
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