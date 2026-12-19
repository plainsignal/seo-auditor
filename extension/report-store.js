//------------------------------------------------------------------//
// The last whole-site scan, kept in the extension's IndexedDB until
// the next scan replaces it. Used by scan.html, report.html, page.html
// and the popup's Whole site tab.
//------------------------------------------------------------------//

function openReportDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("seo-auditor", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("scans");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function reportDbCall(mode, work) {
  const db = await openReportDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("scans", mode);
      const request = work(tx.objectStore("scans"));
      tx.oncomplete = () => resolve(request && request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// The whole result, and a summary the popup reads without loading every page.
async function saveLastScan(scan) {
  const summary = {
    siteUrl: scan.siteUrl, date: scan.date, pages: scan.pages.length,
    pagesToFix: scan.pages.filter(p => p.rows.some(r => r.status === "fix")).length
  };
  await reportDbCall("readwrite", store => { store.put(scan, "last"); return store.put(summary, "summary"); });
  return summary;
}

function loadLastScan() {
  return reportDbCall("readonly", store => store.get("last"));
}

function loadLastScanSummary() {
  return reportDbCall("readonly", store => store.get("summary"));
}
