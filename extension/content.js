(() => {
  if (document.getElementById("pc-bridge-bar")) return;

  const DEFAULT_SETTINGS = {
    showBar: true,
    showAds: true,
    defaultAutoRun: false,
  };

  const AD_PAGE_URL = chrome.runtime.getURL("ad.html");

  let settings = { ...DEFAULT_SETTINGS };
  const chatSessions = new Map();
  let currentChatKey = getChatKey();
  let lastStatusText = "Checking local bridge...";

  function getChatKey() {
    return `${location.origin}${location.pathname}`;
  }

  function getShortChatLabel(key) {
    const parts = key.split("/").filter(Boolean);
    const last = parts[parts.length - 1] || "new-chat";
    return last.length > 14 ? `${last.slice(0, 14)}...` : last;
  }

  function getSession(key = currentChatKey) {
    if (!chatSessions.has(key)) {
      chatSessions.set(key, {
        active: false,
        autoRun: settings.defaultAutoRun,
        pendingCall: null,
        isExecuting: false,
        lastSeenRaw: "",
        stableTimer: null,
        executedSignatures: new Set(),
      });
    }
    return chatSessions.get(key);
  }

  function bridgeFetch(path, method = "GET", body = null) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: "BRIDGE_FETCH", path, method, body },
          (res) => {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
              return;
            }
            resolve(res || { ok: false, error: "No response from background" });
          }
        );
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });
  }

  function getSiteAdapter() {
    const host = location.hostname;

    if (host.includes("gemini.google.com")) {
      return {
        getInput: () =>
          document.querySelector('div.ql-editor[contenteditable="true"]') ||
          document.querySelector('rich-textarea [contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[aria-label*="Send" i]') ||
          document.querySelector("button.send-button"),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (host.includes("aistudio.google.com")) {
      return {
        getInput: () =>
          document.querySelector("textarea") ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[aria-label*="Run" i]') ||
          document.querySelector("button.run-button"),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (host.includes("chatgpt.com") || host.includes("chat.openai.com")) {
      return {
        getInput: () =>
          document.querySelector("#prompt-textarea") ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[data-testid="send-button"]') ||
          document.querySelector('button[aria-label*="Send" i]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[data-testid="stop-button"]')),
      };
    }

    if (host.includes("claude.ai")) {
      return {
        getInput: () =>
          document.querySelector('div.ProseMirror[contenteditable="true"]') ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[aria-label*="Send Message" i]') ||
          document.querySelector('button[aria-label*="Send" i]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (host.includes("deepseek.com")) {
      return {
        getInput: () =>
          document.querySelector("#chat-input") ||
          document.querySelector("textarea"),
        getSendBtn: () =>
          document.querySelector('div[role="button"][aria-disabled="false"]') ||
          document.querySelector('button[aria-label*="Send" i]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (host.includes("grok.com")) {
      return {
        getInput: () =>
          document.querySelector("textarea") ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[aria-label*="Submit" i]') ||
          document.querySelector('button[type="submit"]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (host.includes("perplexity.ai")) {
      return {
        getInput: () =>
          document.querySelector("textarea") ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[aria-label*="Submit" i]') ||
          document.querySelector('button[aria-label*="Send" i]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (
      host.includes("qwen.ai") ||
      host.includes("kimi.com") ||
      host.includes("mistral.ai")
    ) {
      return {
        getInput: () =>
          document.querySelector("textarea") ||
          document.querySelector('[contenteditable="true"][role="textbox"]') ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[type="submit"]') ||
          document.querySelector('button[aria-label*="Send" i]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (host.includes("poe.com")) {
      return {
        getInput: () =>
          document.querySelector('textarea[class*="TextArea"]') ||
          document.querySelector("textarea"),
        getSendBtn: () =>
          document.querySelector('button[aria-label*="Send message" i]') ||
          document.querySelector('button[class*="SendButton"]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop" i]')),
      };
    }

    if (host.includes("infinall.ai")) {
      return {
        getInput: () =>
          document.querySelector("textarea[placeholder]") ||
          document.querySelector("textarea") ||
          document.querySelector('[contenteditable="true"][role="textbox"]') ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[aria-label*="Send message" i]') ||
          document.querySelector('button[aria-label*="Send" i]') ||
          document.querySelector('button[type="submit"]'),
        isGenerating: () =>
          Boolean(
            document.querySelector('button[aria-label*="Stop generating" i]') ||
              document.querySelector('button[aria-label*="Stop" i]')
          ),
      };
    }

    // Universal fallback (Copilot, Meta AI, OpenRouter, Duck.ai, You.com, etc.)
    return {
      getInput: () =>
        document.querySelector("textarea:not([disabled])") ||
        document.querySelector('[contenteditable="true"][role="textbox"]') ||
        document.querySelector('[contenteditable="true"]'),
      getSendBtn: () =>
        document.querySelector('button[aria-label*="Send" i]') ||
        document.querySelector('button[aria-label*="Submit" i]') ||
        document.querySelector('button[type="submit"]'),
      isGenerating: () =>
        Boolean(document.querySelector('button[aria-label*="Stop" i]')),
    };
  }

  async function sendChatMessage(text) {
    const adapter = getSiteAdapter();
    const input = adapter.getInput();
    if (!input) {
      setLog("Input box not found. Copy/paste manually.");
      return false;
    }

    input.focus();
    if (input.tagName === "TEXTAREA" || input.tagName === "INPUT") {
      const proto =
        input.tagName === "TEXTAREA"
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(input, text);
      else input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      input.textContent = text;
      input.classList.remove("ql-blank");
      input.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text,
        })
      );
    }

    await new Promise((r) => setTimeout(r, 350));
    const sendBtn = adapter.getSendBtn();
    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
      return true;
    }

    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true })
    );
    return true;
  }

  function findLatestToolCall() {
    const codeBlocks = Array.from(document.querySelectorAll("pre code, code"));
    for (let i = codeBlocks.length - 1; i >= 0; i--) {
      const text = (codeBlocks[i].innerText || "").trim();
      if (!text.startsWith("{") || !text.includes('"tool"')) continue;
      try {
        const parsed = JSON.parse(text);
        if (
          parsed &&
          typeof parsed.tool === "string" &&
          parsed.tool !== "TOOL_NAME"
        ) {
          return {
            signature: `${currentChatKey}::${i}::${text}`,
            payload: parsed,
          };
        }
      } catch {
        // Still streaming or invalid JSON
      }
    }
    return null;
  }

  async function runToolCall(chatKey, callObj) {
    const sess = getSession(chatKey);
    sess.isExecuting = true;
    sess.pendingCall = null;
    if (chatKey === currentChatKey) hidePendingUI();
    sess.executedSignatures.add(callObj.signature);
    if (chatKey === currentChatKey) setLog(`Running ${callObj.payload.tool}...`);

    const res = await bridgeFetch("/execute", "POST", {
      tool: callObj.payload.tool,
      args: callObj.payload.args || {},
    });

    const output = res.ok
      ? res.data.output
      : `Bridge error: ${res.error || "failed to execute"}`;

    const fence = "`".repeat(3);
    const reply = `[TOOL_RESULT for ${callObj.payload.tool}]\n${fence}text\n${output}\n${fence}\nContinue with the next tool_call or give the final answer.`;

    // Only send into the chat if the user is still viewing that same chat
    if (getChatKey() === chatKey) {
      setLog(`Sent result for ${callObj.payload.tool}`);
      await sendChatMessage(reply);
    } else {
      setLog("Switched chat before tool finished.");
    }

    setTimeout(() => {
      sess.isExecuting = false;
    }, 1500);
  }

  function scanForToolCalls() {
    const sess = getSession(currentChatKey);
    if (!sess.active || sess.isExecuting || sess.pendingCall) return;
    const adapter = getSiteAdapter();
    if (adapter.isGenerating()) return;

    const latest = findLatestToolCall();
    if (!latest || sess.executedSignatures.has(latest.signature)) return;

    if (latest.signature !== sess.lastSeenRaw) {
      sess.lastSeenRaw = latest.signature;
      clearTimeout(sess.stableTimer);
      sess.stableTimer = setTimeout(scanForToolCalls, 1200);
      return;
    }

    if (sess.autoRun) {
      runToolCall(currentChatKey, latest);
    } else {
      sess.pendingCall = latest;
      showPendingUI(latest.payload);
    }
  }

  // Build Floating Bar
  const bar = document.createElement("div");
  bar.id = "pc-bridge-bar";
  bar.innerHTML = [
    '<div class="bridge-row">',
    '  <div><span id="bridge-dot" class="bridge-dot"></span><span class="tether-logo">TETHER</span></div>',
    '  <span id="bridge-chat-pill" class="bridge-chat-pill"></span>',
    '</div>',
    '<div class="bridge-row">',
    '  <button id="bridge-start">Start Session</button>',
    '  <button id="bridge-stop" class="secondary">Pause</button>',
    '  <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">',
    '    <input type="checkbox" id="bridge-autorun" /> Auto',
    '  </label>',
    '</div>',
    '<div id="bridge-pending">',
    '  <div id="bridge-pending-text" style="margin-bottom:6px;word-break:break-all;"></div>',
    '  <div style="display:flex;gap:6px;">',
    '    <button id="bridge-approve">Run</button>',
    '    <button id="bridge-deny" class="danger">Deny</button>',
    '  </div>',
    '</div>',
    '<div id="bridge-log">Checking local bridge...</div>',
  ].join("\n");
  document.body.appendChild(bar);

  // Build Mini Sponsor / Ad Card (empty right margin only, isolated via ad.html iframe)
  const adCard = document.createElement("div");
  adCard.id = "pc-bridge-ad";
  adCard.innerHTML = [
    '<div class="ad-top">',
    '  <span>Sponsored</span>',
    '  <button id="pc-bridge-ad-close" class="ad-close" title="Hide (disable in extension menu)">&times;</button>',
    '</div>',
    '<iframe class="ad-frame" title="Sponsored ad" loading="lazy"></iframe>',
  ].join("\n");
  document.body.appendChild(adCard);
  const adFrame = adCard.querySelector(".ad-frame");

  const dotEl = bar.querySelector("#bridge-dot");
  const chatPill = bar.querySelector("#bridge-chat-pill");
  const autoCheckbox = bar.querySelector("#bridge-autorun");
  const logEl = bar.querySelector("#bridge-log");
  const pendingBox = bar.querySelector("#bridge-pending");
  const pendingText = bar.querySelector("#bridge-pending-text");

  function setLog(msg) {
    logEl.textContent = msg;
  }

  function showPendingUI(payload) {
    pendingText.textContent = `Tool: ${payload.tool} ${JSON.stringify(payload.args || {})}`;
    pendingBox.style.display = "block";
    setLog("Waiting for your approval...");
  }

  function hidePendingUI() {
    pendingBox.style.display = "none";
  }

  function syncUIForCurrentChat() {
    const sess = getSession(currentChatKey);
    chatPill.textContent = getShortChatLabel(currentChatKey);
    autoCheckbox.checked = sess.autoRun;
    if (sess.pendingCall) {
      showPendingUI(sess.pendingCall.payload);
    } else {
      hidePendingUI();
      setLog(sess.active ? "Session active (this chat)." : lastStatusText);
    }
  }

  function applySettings() {
    bar.style.display = settings.showBar ? "block" : "none";
    if (settings.showAds) {
      adCard.style.display = "block";
      if (adFrame.getAttribute("src") !== AD_PAGE_URL) {
        adFrame.setAttribute("src", AD_PAGE_URL);
      }
    } else {
      adCard.style.display = "none";
      adFrame.removeAttribute("src");
    }
  }

  adCard.querySelector("#pc-bridge-ad-close").addEventListener("click", () => {
    chrome.storage.local.set({ showAds: false });
  });

  autoCheckbox.addEventListener("change", (e) => {
    getSession(currentChatKey).autoRun = e.target.checked;
  });

  bar.querySelector("#bridge-start").addEventListener("click", async () => {
    const sess = getSession(currentChatKey);
    setLog("Loading bridge prompt...");
    const res = await bridgeFetch("/system-prompt");
    if (!res.ok) {
      setLog("Bridge offline. Run bridge.py first.");
      return;
    }
    sess.active = true;
    await sendChatMessage(res.data.prompt);
    setLog("Session active (this chat).");
  });

  bar.querySelector("#bridge-stop").addEventListener("click", () => {
    const sess = getSession(currentChatKey);
    sess.active = false;
    sess.pendingCall = null;
    hidePendingUI();
    setLog("Session paused (this chat).");
  });

  bar.querySelector("#bridge-approve").addEventListener("click", () => {
    const sess = getSession(currentChatKey);
    if (sess.pendingCall) runToolCall(currentChatKey, sess.pendingCall);
  });

  bar.querySelector("#bridge-deny").addEventListener("click", async () => {
    const chatKey = currentChatKey;
    const sess = getSession(chatKey);
    if (!sess.pendingCall) return;
    const denied = sess.pendingCall;
    sess.executedSignatures.add(denied.signature);
    sess.pendingCall = null;
    hidePendingUI();
    if (getChatKey() === chatKey) {
      await sendChatMessage(`[TOOL_RESULT for ${denied.payload.tool}]\nUser denied execution.`);
    }
    setLog("Tool denied.");
  });

  async function checkStatus() {
    const res = await bridgeFetch("/status");
    if (res.ok) {
      dotEl.classList.add("online");
      lastStatusText = `Online | ${res.data.skills.length} skills | ${res.data.mcp_tools_count} MCP tools`;
      const sess = getSession(currentChatKey);
      if (!sess.active && !sess.pendingCall) {
        setLog(lastStatusText);
      }
    } else {
      dotEl.classList.remove("online");
      lastStatusText = "Bridge offline (127.0.0.1:8765)";
      setLog(lastStatusText);
    }
  }

  // Watch for SPA chat switches (Gemini / ChatGPT / Claude URL changes)
  setInterval(() => {
    const nextKey = getChatKey();
    if (nextKey !== currentChatKey) {
      currentChatKey = nextKey;
      syncUIForCurrentChat();
    }
  }, 500);

  chrome.storage.local.get(DEFAULT_SETTINGS, (cfg) => {
    settings = { ...DEFAULT_SETTINGS, ...cfg };
    applySettings();
    syncUIForCurrentChat();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.showBar) settings.showBar = changes.showBar.newValue;
    if (changes.showAds) settings.showAds = changes.showAds.newValue;
    if (changes.defaultAutoRun) settings.defaultAutoRun = changes.defaultAutoRun.newValue;
    applySettings();
  });

  checkStatus();
  setInterval(checkStatus, 8000);
  setInterval(scanForToolCalls, 1000);
})();
