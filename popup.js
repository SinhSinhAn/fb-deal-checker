/* ============================================================
   Popup Script
   Toggle on/off and show session stats.
   ============================================================ */

const toggle = document.getElementById("enabled-toggle");
const statCount = document.getElementById("stat-count");

// Load saved state
chrome.storage.local.get({ enabled: true }, (prefs) => {
  toggle.checked = prefs.enabled;
});

// Toggle handler
toggle.addEventListener("change", () => {
  chrome.storage.local.set({ enabled: toggle.checked });
});

// Fetch session stats from background worker
chrome.runtime.sendMessage({ type: "getStats" }, (stats) => {
  if (stats && typeof stats.analyzed === "number") {
    statCount.textContent = stats.analyzed;
  }
});
