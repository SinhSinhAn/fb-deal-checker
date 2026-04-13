/* ============================================================
   Background Service Worker
   Opens eBay searches in hidden tabs to bypass bot detection.

   Accuracy: runs TWO searches per item (full title + extracted
   key terms), merges results, and filters outliers.

   Speed: processes 2 lookups in parallel via concurrent workers.
   ============================================================ */

const priceCache = new Map();
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes
const CONCURRENT_WORKERS = 2;
let sessionStats = { analyzed: 0 };
let lookupQueue = [];
let activeWorkers = 0;

// --- Message router ---

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "lookup") {
    queueLookup(msg.title).then(sendResponse);
    return true;
  }
  if (msg.type === "getStats") {
    sendResponse(sessionStats);
    return false;
  }
});

// --- Queue system (2 concurrent workers) ---

function queueLookup(title) {
  return new Promise((resolve) => {
    const key = normalizeTitle(title);
    const cached = priceCache.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      resolve(cached.data);
      return;
    }
    lookupQueue.push({ title, key, resolve });
    drainQueue();
  });
}

function drainQueue() {
  while (activeWorkers < CONCURRENT_WORKERS && lookupQueue.length > 0) {
    const job = lookupQueue.shift();
    activeWorkers++;
    processJob(job).finally(() => {
      activeWorkers--;
      drainQueue();
    });
  }
}

async function processJob({ title, key, resolve }) {
  // Double-check cache
  const cached = priceCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) {
    resolve(cached.data);
    return;
  }

  try {
    const data = await dualSearch(title);
    priceCache.set(key, { data, ts: Date.now() });
    sessionStats.analyzed++;
    resolve(data);
  } catch (err) {
    console.error("[DealChecker] lookup failed:", err.message);
    resolve({ error: true, message: err.message });
  }
}

// --- Dual search for accuracy ---
// Search 1: cleaned full title (specific match)
// Search 2: extracted key terms only (broader match)
// Merge both result sets, remove outliers, calculate stats.

async function dualSearch(title) {
  const fullQuery = cleanTitle(title);
  const keyTerms = extractKeyTerms(title);

  // Run both searches in parallel (each opens its own tab)
  const [prices1, prices2] = await Promise.all([
    fetchViaBrowserTab(fullQuery),
    keyTerms !== fullQuery ? fetchViaBrowserTab(keyTerms) : Promise.resolve([]),
  ]);

  // Merge and deduplicate
  const merged = [...new Set([...prices1, ...prices2])];
  return calculateStats(merged);
}

// --- Query building ---

// Noise words that pollute eBay searches
const NOISE_WORDS = new Set([
  "like", "new", "used", "obo", "firm", "price", "great", "good",
  "condition", "excellent", "perfect", "works", "working", "broken",
  "for", "sale", "the", "and", "with", "set", "lot", "pick", "up",
  "pickup", "only", "must", "sell", "need", "gone", "asap", "free",
  "delivery", "local", "shipping", "shipped", "brand", "original",
  "authentic", "genuine", "real", "custom", "vintage", "retro",
  "rare", "limited", "edition", "special", "bundle", "combo",
  "extra", "included", "included", "everything", "all", "comes",
]);

function cleanTitle(title) {
  return title
    .replace(/[^a-zA-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 8)
    .join(" ");
}

function extractKeyTerms(title) {
  const words = title
    .replace(/[^a-zA-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w.length > 1 && !NOISE_WORDS.has(w.toLowerCase()));

  // Take the most meaningful words (first 5 non-noise words)
  return words.slice(0, 5).join(" ");
}

// --- Fetch via hidden browser tab ---

async function fetchViaBrowserTab(query) {
  if (!query || query.trim().length < 3) return [];

  const url =
    "https://www.ebay.com/sch/i.html?" +
    new URLSearchParams({
      _nkw: query,
      LH_Complete: "1",
      LH_Sold: "1",
      _sop: "13",
    }).toString();

  const tab = await chrome.tabs.create({ url, active: false });

  try {
    await waitForTabLoad(tab.id, 12000);
    await sleep(1500);

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeEbayPrices,
    });

    return results?.[0]?.result || [];
  } catch (err) {
    console.error("[DealChecker] tab scrape error:", err.message);
    return [];
  } finally {
    try { await chrome.tabs.remove(tab.id); } catch (_) {}
  }
}

// This function runs inside the eBay tab
function scrapeEbayPrices() {
  const prices = [];
  const seen = new Set();

  // Try all known eBay price selectors
  const selectors = [
    ".s-card__price",
    ".s-item__price",
    "[class*='s-card__price']",
    "[class*='s-item__price']",
  ];

  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    for (const el of els) {
      const text = el.textContent.trim();
      const match = text.match(/\$([0-9,]+\.\d{2})/);
      if (match) {
        const val = parseFloat(match[1].replace(/,/g, ""));
        const key = val.toFixed(2);
        if (val > 0 && val < 100000 && !seen.has(key)) {
          seen.add(key);
          prices.push(val);
        }
      }
    }
  }

  // Fallback: scan all leaf spans for dollar amounts
  if (prices.length === 0) {
    const spans = document.querySelectorAll("span");
    for (const span of spans) {
      if (span.children.length > 0) continue;
      const text = span.textContent.trim();
      if (/^\$[0-9,]+\.\d{2}$/.test(text)) {
        const val = parseFloat(text.slice(1).replace(/,/g, ""));
        if (val > 0 && val < 100000) {
          prices.push(val);
        }
      }
    }
  }

  return prices;
}

// --- Stats calculation with outlier removal ---

function calculateStats(prices) {
  if (prices.length < 3) {
    return { insufficient: true, sampleCount: prices.length };
  }

  prices.sort((a, b) => a - b);

  // IQR-based outlier removal for better accuracy
  const q1 = prices[Math.floor(prices.length * 0.25)];
  const q3 = prices[Math.floor(prices.length * 0.75)];
  const iqr = q3 - q1;
  const lowerBound = q1 - 1.5 * iqr;
  const upperBound = q3 + 1.5 * iqr;

  const filtered = prices.filter((p) => p >= lowerBound && p <= upperBound);
  const values = filtered.length >= 3 ? filtered : prices;

  values.sort((a, b) => a - b);
  const median = calcMedian(values);
  const low = values[0];
  const high = values[values.length - 1];

  return {
    median: Math.round(median * 100) / 100,
    low: Math.round(low * 100) / 100,
    high: Math.round(high * 100) / 100,
    sampleCount: prices.length,
    insufficient: false,
  };
}

// --- Helpers ---

function waitForTabLoad(tabId, timeout) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeout);

    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
  });
}

function calcMedian(sorted) {
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function normalizeTitle(title) {
  return title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 80);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
