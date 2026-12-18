(() => {
  if (document.getElementById("pc-bridge-bar")) return;

  let sessionActive = false;
  let autoRun = false;
  let pendingCall = null;
  let isExecuting = false;
  let lastSeenRaw = "";
  let stableTimer = null;
  const executedSignatures = new Set();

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
          document.querySelector('button[aria-label*="Send"]') ||
          document.querySelector("button.send-button"),
        isGenerating: () =>
          Boolean(document.querySelector('button[aria-label*="Stop"]')),
      };
    }
    if (host.includes("chatgpt.com")) {
      return {
        getInput: () =>
          document.querySelector("#prompt-textarea") ||
          document.querySelector('[contenteditable="true"]'),
        getSendBtn: () =>
          document.querySelector('button[data-testid="send-button"]') ||
          document.querySelector('button[aria-label*="Send"]'),
        isGenerating: () =>
          Boolean(document.querySelector('button[data-testid="stop-button"]')),
      };
    }
    return {
      getInput: () =>
        document.querySelector("textarea") ||
        document.querySelector('[contenteditable="true"]'),
      getSendBtn: () =>
        document.querySelector('button[type="submit"]') ||
        document.querySelector('button[aria-label*="Send"]'),
      isGenerating: () => false,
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
            signature: `${i}:${text}`,
            payload: parsed,
          };
        }
      } catch {
        // Still streaming or invalid JSON
      }
    }
    return null;
  }

  async function runToolCall(callObj) {
    isExecuting = true;
    pendingCall = null;
    hidePendingUI();
    executedSignatures.add(callObj.signature);
    setLog(`Running ${callObj.payload.tool}...`);

    const res = await bridgeFetch("/execute", "POST", {
      tool: callObj.payload.tool,
      args: callObj.payload.args || {},
    });

    const output = res.ok
      ? res.data.output
      : `Bridge error: ${res.error || "failed to execute"}`;

    const fence = "`".repeat(3);
    const reply = `[TOOL_RESULT for ${callObj.payload.tool}]\n${fence}text\n${output}\n${fence}\nContinue with the next tool_call or give the final answer.`;
    setLog(`Sent result for ${callObj.payload.tool}`);
    await sendChatMessage(reply);

    setTimeout(() => {
      isExecuting = false;
    }, 1500);
  }

  function scanForToolCalls() {
    if (!sessionActive || isExecuting || pendingCall) return;
    const adapter = getSiteAdapter();
    if (adapter.isGenerating()) return;

    const latest = findLatestToolCall();
    if (!latest || executedSignatures.has(latest.signature)) return;

    if (latest.signature !== lastSeenRaw) {
      lastSeenRaw = latest.signature;
      clearTimeout(stableTimer);
      stableTimer = setTimeout(scanForToolCalls, 1200);
      return;
    }

    if (autoRun) {
      runToolCall(latest);
    } else {
      pendingCall = latest;
      showPendingUI(latest.payload);
    }
  }

  const bar = document.createElement("div");
  bar.id = "pc-bridge-bar";
  bar.innerHTML = [
    '<div class="bridge-row">',
    '  <div><span id="bridge-dot" class="bridge-dot"></span><strong>PC Agent Bridge</strong></div>',
    '  <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">',
    '    <input type="checkbox" id="bridge-autorun" /> Auto',
    '  </label>',
    '</div>',
    '<div class="bridge-row">',
    '  <button id="bridge-start">Start Session</button>',
    '  <button id="bridge-stop" class="secondary">Pause</button>',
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

  const dotEl = bar.querySelector("#bridge-dot");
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

  bar.querySelector("#bridge-autorun").addEventListener("change", (e) => {
    autoRun = e.target.checked;
  });

  bar.querySelector("#bridge-start").addEventListener("click", async () => {
    setLog("Loading bridge prompt...");
    const res = await bridgeFetch("/system-prompt");
    if (!res.ok) {
      setLog("Bridge offline. Run bridge.py first.");
      return;
    }
    sessionActive = true;
    await sendChatMessage(res.data.prompt);
    setLog("Session active.");
  });

  bar.querySelector("#bridge-stop").addEventListener("click", () => {
    sessionActive = false;
    pendingCall = null;
    hidePendingUI();
    setLog("Session paused.");
  });

  bar.querySelector("#bridge-approve").addEventListener("click", () => {
    if (pendingCall) runToolCall(pendingCall);
  });

  bar.querySelector("#bridge-deny").addEventListener("click", async () => {
    if (!pendingCall) return;
    const denied = pendingCall;
    executedSignatures.add(denied.signature);
    pendingCall = null;
    hidePendingUI();
    await sendChatMessage(`[TOOL_RESULT for ${denied.payload.tool}]\nUser denied execution.`);
    setLog("Tool denied.");
  });

  async function checkStatus() {
    const res = await bridgeFetch("/status");
    if (res.ok) {
      dotEl.classList.add("online");
      if (!sessionActive) {
        setLog(
          `Online | ${res.data.skills.length} skills | ${res.data.mcp_tools_count} MCP tools`
        );
      }
    } else {
      dotEl.classList.remove("online");
      setLog("Bridge offline (127.0.0.1:8765)");
    }
  }

  checkStatus();
  setInterval(checkStatus, 8000);
  setInterval(scanForToolCalls, 1000);
})();