/* ============================================================
   Content Script
   Detects Facebook Marketplace listing links, triggers eBay
   price lookups, and injects compact glass badges next to
   each listing's price text.
   ============================================================ */

(() => {
  "use strict";

  const processed = new Map();
  let enabled = true;

  // --- Initialize ---

  chrome.storage.local.get({ enabled: true }, (prefs) => {
    enabled = prefs.enabled;
    if (enabled) boot();
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) {
      enabled = changes.enabled.newValue;
      if (enabled) {
        boot();
      } else {
        teardown();
      }
    }
  });

  function boot() {
    setTimeout(() => {
      scanLinks();
      setupObservers();
    }, 2000);
  }

  // --- DOM observation ---

  let mutationObserver = null;

  function setupObservers() {
    mutationObserver = new MutationObserver(() => {
      clearTimeout(mutationObserver._t);
      mutationObserver._t = setTimeout(scanLinks, 500);
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true });
  }

  // --- Find marketplace links and attach badges ---

  function scanLinks() {
    if (!enabled) return;
    const links = document.querySelectorAll('a[href*="/marketplace/item/"]');

    for (const link of links) {
      const match = link.href.match(/\/marketplace\/item\/(\d+)/);
      if (!match) continue;
      const id = match[1];
      if (processed.has(id)) continue;
      if (link.offsetWidth < 100 || link.offsetHeight < 100) continue;

      processed.set(id, true);

      // Find the price span inside this link
      const priceSpan = findPriceSpan(link);
      if (!priceSpan) continue;

      const price = parsePrice(priceSpan.textContent);
      const title = findTitle(link);
      if (!title) continue;

      // Skip free items
      if (price <= 0) continue;

      // Price gate: allow collectibles at any price, block vehicles/large items,
      // cap everything else at $3,000
      if (isAlwaysSkip(title)) continue;
      if (price > 3000 && !isCollectible(title)) continue;

      // Inject a compact badge right next to the price
      const badge = createBadge();
      priceSpan.parentElement.style.position = "relative";
      priceSpan.parentElement.appendChild(badge);

      // Fetch price data
      fetchDealData(title, price, badge);
    }
  }

  function findPriceSpan(link) {
    const spans = link.querySelectorAll("span");
    const seen = new Set();
    for (const span of spans) {
      const text = span.textContent.trim();
      if (seen.has(text)) continue;
      seen.add(text);
      if (/^\$[0-9,]+(\.\d{2})?$/.test(text)) {
        // Return the innermost span with just the price text
        // (avoid parent spans that contain price + other text)
        if (span.children.length === 0 || span.querySelector("span") === null) {
          return span;
        }
      }
    }
    // Fallback: try any span starting with $
    for (const span of spans) {
      const text = span.textContent.trim();
      if (/^\$\d/.test(text) && span.children.length === 0) {
        return span;
      }
    }
    return null;
  }

  function findTitle(link) {
    const spans = link.querySelectorAll("span");
    const seen = new Set();
    for (const span of spans) {
      const text = span.textContent.trim();
      if (seen.has(text)) continue;
      seen.add(text);
      if (
        text.length > 3 &&
        !text.startsWith("$") &&
        text !== "Free" &&
        text !== "FREE" &&
        !/^.+,\s*[A-Z]{2}$/.test(text) &&
        !text.includes("Ships to") &&
        !text.includes("miles") &&
        !text.includes("Just listed")
      ) {
        return text;
      }
    }
    return null;
  }

  function parsePrice(text) {
    const match = text.match(/\$([0-9,]+(?:\.\d{2})?)/);
    if (!match) return null;
    return parseFloat(match[1].replace(/,/g, ""));
  }

  // --- Category detection ---
  // Items that should ALWAYS be skipped (eBay comparisons are meaningless)
  const ALWAYS_SKIP_PATTERNS = /\b(car|truck|suv|van|sedan|coupe|convertible|minivan|pickup|vehicle|automobile|motorcycle|atv|boat|trailer|rv|camper|motorhome|jet ski|tractor|forklift|excavator|bulldozer|house|condo|apartment|townhouse|land|acre|property|rent|lease|mobile home|manufactured home|tiny home)\b/i;

  // Items that are collectibles (allow at any price)
  const COLLECTIBLE_PATTERNS = /\b(pokemon|charizard|pikachu|yugioh|yu-gi-oh|magic the gathering|mtg|trading card|tcg|baseball card|sports card|topps|panini|graded|psa|bgs|cgc|beckett|holographic|holo|first edition|1st edition|shadowless|vintage|antique|collectible|collector|figurine|action figure|hot wheels|lego|funko|pop vinyl|comic book|comics|marvel|dc comics|star wars|lightsaber|prop replica|signed|autograph|autographed|memorabilia|coin|coins|numismatic|stamp|stamps|vinyl record|rare|limited edition|sealed|mint condition|sword|katana|dagger|blade|medieval|samurai|armor|helmet|shield|fossil|mineral|crystal|gemstone|gem|diamond|ruby|sapphire|emerald|gold bar|silver bar|bullion|rolex|omega|patek|cartier|watch|watches|timepiece|jewelry|necklace|bracelet|ring|pendant|art print|painting|sculpture|lithograph|original art|sneakers|jordan|yeezy|nike dunk|off-white|supreme|bape|designer|louis vuitton|gucci|hermes|chanel|prada|jersey|game worn|game used|rookie card|refractor|prizm|optic|mosaic|obsidian)\b/i;

  function isAlwaysSkip(title) {
    // Check for vehicle-specific patterns (year + make patterns like "2015 Honda")
    if (/\b(19|20)\d{2}\s+(honda|toyota|ford|chevy|chevrolet|dodge|ram|jeep|bmw|mercedes|audi|lexus|nissan|hyundai|kia|subaru|mazda|volkswagen|vw|volvo|tesla|gmc|buick|cadillac|chrysler|lincoln|acura|infiniti|porsche|ferrari|lamborghini|corvette|mustang|camaro|civic|accord|camry|tacoma|f-150|f150|silverado|wrangler)\b/i.test(title)) {
      return true;
    }
    return ALWAYS_SKIP_PATTERNS.test(title);
  }

  function isCollectible(title) {
    return COLLECTIBLE_PATTERNS.test(title);
  }

  // --- Badge creation ---

  function createBadge() {
    const badge = document.createElement("span");
    badge.className = "dc-badge dc-loading " + detectTheme();
    badge.innerHTML = '<span class="dc-pulse"></span>';
    return badge;
  }

  // --- Fetch and update badge ---

  async function fetchDealData(title, price, badge) {
    try {
      const result = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { type: "lookup", title },
          (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(response);
            }
          }
        );
      });

      if (!result || result.error || result.insufficient) {
        badge.className = "dc-badge dc-nodata " + detectTheme();
        badge.textContent = "No data";
        return;
      }

      // Condition-aware: detect damaged/broken items
      const condition = detectCondition(title);

      const ratio = price / result.median;
      const deal = scoreDeal(ratio);
      const diff = price - result.median;
      const lowConfidence = result.sampleCount < 5;

      badge.className = `dc-badge ${deal.className} dc-clickable ${detectTheme()}`;
      if (lowConfidence) badge.classList.add("dc-low-conf");
      if (condition) badge.classList.add("dc-condition-warn");

      const savingsText = diff <= 0
        ? `Save $${Math.abs(Math.round(diff))}`
        : `+$${Math.round(diff)}`;

      // Build badge content
      let conditionTag = "";
      if (condition) {
        conditionTag = `<span class="dc-cond">${condition}</span><span class="dc-sep">|</span>`;
      }

      let confIndicator = "";
      if (lowConfidence) {
        confIndicator = `<span class="dc-low-tag" title="Based on only ${result.sampleCount} sales">~</span>`;
      }

      badge.innerHTML = `
        ${confIndicator}<span class="dc-dot"></span>
        <span class="dc-label">${deal.short}</span>
        <span class="dc-sep">|</span>
        ${conditionTag}
        <span class="dc-fair">~$${Math.round(result.median)}</span>
        <span class="dc-sep">|</span>
        <span class="dc-diff ${diff <= 0 ? "dc-pos" : "dc-neg"}">${savingsText}</span>
      `;

      // All badges with data are clickable to view eBay sold listings
      const ebayUrl = buildEbayUrl(title);
      let tooltipText = diff <= 0
        ? "Click to compare prices on eBay"
        : "Click to find better prices on eBay";
      if (lowConfidence) {
        tooltipText += ` (low confidence: only ${result.sampleCount} sales found)`;
      }
      if (condition) {
        tooltipText += ` | Note: listing may be ${condition}`;
      }
      badge.title = tooltipText;
      badge.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.open(ebayUrl, "_blank");
      });
    } catch (err) {
      badge.className = "dc-badge dc-nodata " + detectTheme();
      badge.textContent = "Error";
    }
  }

  function buildEbayUrl(title) {
    const query = title
      .replace(/[^a-zA-Z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .slice(0, 6)
      .join(" ");

    return (
      "https://www.ebay.com/sch/i.html?" +
      new URLSearchParams({
        _nkw: query,
        LH_Complete: "1",
        LH_Sold: "1",
        _sop: "13",
      }).toString()
    );
  }

  // --- Condition detection ---
  // Flags items that are damaged, broken, or for parts so the deal
  // score doesn't mislead users into thinking it's a steal.

  function detectCondition(title) {
    const t = title.toLowerCase();

    // Broken / non-functional
    if (/\b(broken|doesn'?t work|not working|non.?working|non.?functional|dead|bricked|defective|faulty|damaged|smashed|shattered)\b/.test(t)) {
      return "broken";
    }

    // For parts / repair
    if (/\b(for parts|parts only|for repair|needs repair|needs fix|as.?is|salvage|project)\b/.test(t)) {
      return "parts only";
    }

    // Screen damage (electronics)
    if (/\b(cracked screen|cracked glass|screen crack|broken screen|screen damage|lcd damage|dead pixel|burn.?in)\b/.test(t)) {
      return "screen damaged";
    }

    // Cosmetic damage
    if (/\b(scratched|dented|chipped|scuffed|worn|stained|faded|rusted|rusty|corroded|water damage|water.?damaged|flood)\b/.test(t)) {
      return "cosmetic damage";
    }

    // Missing parts
    if (/\b(missing|no charger|no remote|no cable|no box|incomplete|no accessories|no controller)\b/.test(t)) {
      return "incomplete";
    }

    return null;
  }

  function scoreDeal(ratio) {
    if (ratio <= 0.7) return { short: "Great Deal", className: "dc-great" };
    if (ratio <= 0.9) return { short: "Good Deal", className: "dc-good" };
    if (ratio <= 1.1) return { short: "Fair", className: "dc-fair-deal" };
    if (ratio <= 1.3) return { short: "High", className: "dc-over" };
    return { short: "Overpriced", className: "dc-bad" };
  }

  // --- Theme detection ---

  function detectTheme() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (!m) return "dc-light";
    const lum = (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
    return lum > 0.5 ? "dc-light" : "dc-dark";
  }

  // --- Cleanup ---

  function teardown() {
    const badges = document.querySelectorAll(".dc-badge");
    for (const b of badges) b.remove();
    processed.clear();
    if (mutationObserver) mutationObserver.disconnect();
  }
})();
