const DEFAULT_SETTINGS = {
  showBar: true,
  showAds: true,
  defaultAutoRun: false,
};

const dotEl = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");
const statusMeta = document.getElementById("status-meta");
const optBar = document.getElementById("opt-bar");
const optAds = document.getElementById("opt-ads");
const optAuto = document.getElementById("opt-auto");

function loadSettings() {
  chrome.storage.local.get(DEFAULT_SETTINGS, (cfg) => {
    optBar.checked = Boolean(cfg.showBar);
    optAds.checked = Boolean(cfg.showAds);
    optAuto.checked = Boolean(cfg.defaultAutoRun);
  });
}

function saveSettings() {
  chrome.storage.local.set({
    showBar: optBar.checked,
    showAds: optAds.checked,
    defaultAutoRun: optAuto.checked,
  });
}

function checkBridge() {
  statusText.textContent = "Checking bridge...";
  chrome.runtime.sendMessage(
    { type: "BRIDGE_FETCH", path: "/status", method: "GET" },
    (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        dotEl.classList.remove("online");
        statusText.textContent = "Bridge Offline";
        statusMeta.textContent = "Run: python bridge.py";
        return;
      }
      dotEl.classList.add("online");
      statusText.textContent = "Bridge Online";
      statusMeta.textContent =
        `Skills: ${res.data.skills.length} | MCP Tools: ${res.data.mcp_tools_count}\n` +
        `Workspace: ${res.data.workspace}`;
    }
  );
}

optBar.addEventListener("change", saveSettings);
optAds.addEventListener("change", saveSettings);
optAuto.addEventListener("change", saveSettings);
document.getElementById("btn-refresh").addEventListener("click", checkBridge);

loadSettings();
checkBridge();
