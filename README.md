# Tether v1.0.0

**Tether any AI web chat to your local terminal, files, skills, and MCP servers.**

Tether pairs a Chrome/Edge Manifest V3 extension with a local FastAPI bridge (`127.0.0.1:8765`) so free browser-based AI chats can inspect files, run commands, load local `SKILL.md` skills, and invoke stdio MCP servers — inspired by [ZeroScript-Free](https://github.com/sebattfg/ZeroScript-Free).

> **Website:** [tether-bridge.netlify.app](https://tether-bridge.netlify.app)

---

## Features

- **Built-in Local PC Tools:** `run_command`, `read_file`, `write_file`, `edit_file`, `list_dir`, `search_files`, `list_skills`, `load_skill`, and `list_mcp_tools`.
- **Native MCP Server Host:** Connects to standard stdio MCP servers configured in `bridge/mcp_config.json` (same JSON format as Claude Desktop, Cursor, and Antigravity).
- **Cross-Agent Skills:** Automatically scans local `SKILL.md` folders (`./skills`, `~/.claude/skills`, `~/.cursor/skills`, `~/.gemini/antigravity/skills`) and loads instructions on demand.
- **Per-Chat Isolation:** Each chat URL keeps its own active session, Auto-Run flag, and approval queue so switching conversations never mixes tool calls.
- **Safe by Default:** Auto-Run is **off** by default — every command, file write, or MCP call waits for explicit **Run** or **Deny** approval.
- **14+ Supported Platforms:** Google Gemini, Google AI Studio, ChatGPT, Claude, DeepSeek, Grok, Perplexity, Qwen, Kimi, Mistral Le Chat, Poe, Microsoft Copilot, Meta AI, OpenRouter, Duck.ai, You.com, and Infinall AI (plus a universal fallback).
- **Toolbar Popup Controls:** Click the Tether extension icon to check live bridge status and toggle the Floating Bar, Mini Sponsor Card, or Default Auto-Run.

---

## 3-Minute Setup

### 1. Clone the repository

```powershell
git clone https://github.com/wrecked-crab/tether-bridge.git
cd tether-bridge/bridge
```

### 2. Install dependencies and start the bridge

```powershell
pip install -r requirements.txt
python bridge.py
```

The bridge binds strictly to `http://127.0.0.1:8765` and displays the **TETHER v1.0** banner along with loaded skills and MCP tool counts.

### 3. Load the browser extension

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder.
4. Open any supported AI chat website, confirm the status dot is green, and click **Start Session**.

---

## Configuring MCP Servers

Edit `bridge/mcp_config.json` and restart `bridge.py`:

```json
{
  "workspace_root": "",
  "skill_dirs": [
    "./skills",
    "~/.claude/skills",
    "~/.cursor/skills",
    "~/.gemini/antigravity/skills"
  ],
  "mcpServers": {
    "rea": {
      "enabled": true,
      "command": "rea-agents.cmd",
      "args": ["mcp"],
      "env": {
        "REA_MCP_INPUT_SCHEMA_PROFILE": "compact",
        "REA_LOG_LEVEL": "silent"
      }
    }
  }
}
```

> **Windows tip:** Use `npx.cmd` or a globally installed `.cmd` binary for stdio MCP servers.

---

## Privacy & Optional Sponsor Card

- The Python bridge listens only on **`127.0.0.1:8765`**. Your files, commands, and MCP data never leave your PC through Tether.
- To help keep the project free, Tether includes an optional mini sponsor card (`extension/ad.html`) designed for pure-HTML [A-ADS](https://aads.com) iframe banners. It appears only in the empty right margin on wide viewports (`>= 1280px`), injects **no** third-party scripts into AI chat pages, and can be **turned off permanently** in one click from the Tether toolbar popup menu.
- See [privacy.html](privacy.html) for full details.

---

## Troubleshooting

- **0 MCP tools loaded on Windows:** Confirm the server CLI runs cleanly in PowerShell (use `.cmd` wrappers for Node CLIs) and that `mcp>=1.2.0` is installed in the same Python environment running `bridge.py`.
- **Prompt pastes but does not send:** Web chat DOM selectors change occasionally — update `getSiteAdapter()` in `extension/content.js`.
- **Extension bar missing:** Hard-refresh the chat tab (`Ctrl + Shift + R`) and verify **Floating Bar** is enabled in the toolbar popup.
