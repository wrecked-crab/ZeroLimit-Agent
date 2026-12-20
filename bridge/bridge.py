import asyncio
import json
import os
import re
import subprocess
import sys
from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

try:
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client
    MCP_AVAILABLE = True
except ImportError:
    MCP_AVAILABLE = False

BASE_DIR = Path(__file__).parent.resolve()
CONFIG_PATH = BASE_DIR / "mcp_config.json"
MAX_OUTPUT_CHARS = 8000
APP_VERSION = "1.0.0"

if os.name == "nt":
    os.system("")  # Enable ANSI colors in Windows PowerShell/CMD

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def print_tether_banner(skills_count: int = 0, mcp_count: int = 0) -> None:
    cyan = "\033[96m"
    green = "\033[92m"
    dim = "\033[90m"
    bold = "\033[1m"
    reset = "\033[0m"

    print(f"""
{cyan}{bold}  ████████╗███████╗████████╗██╗  ██╗███████╗██████╗
  ╚══██╔══╝██╔════╝╚══██╔══╝██║  ██║██╔════╝██╔══██╗
     ██║   █████╗     ██║   ███████║█████╗  ██████╔╝
     ██║   ██╔══╝     ██║   ██╔══██║██╔══╝  ██╔══██╗
     ██║   ███████╗   ██║   ██║  ██║███████╗██║  ██║
     ╚═╝   ╚══════╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝{reset}
  {dim}Local AI & MCP Bridge  •  v1.0{reset}
  {green}● Online:{reset}  http://127.0.0.1:8765
  {cyan}● Loaded:{reset}  {skills_count} Skills  |  {mcp_count} MCP Tools
""")


class ToolRequest(BaseModel):
    tool: str
    args: Dict[str, Any] = {}


class AgentBridgeState:
    def __init__(self) -> None:
        self.config: Dict[str, Any] = {}
        self.workspace_root: Path = Path.home()
        self.skills: Dict[str, Dict[str, str]] = {}
        self.mcp_sessions: Dict[str, Any] = {}
        self.mcp_tools: Dict[str, Dict[str, Any]] = {}
        self.exit_stack = AsyncExitStack()

    def load_config(self) -> None:
        if CONFIG_PATH.exists():
            self.config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        else:
            self.config = {"workspace_root": "", "skill_dirs": ["./skills"], "mcpServers": {}}

        ws = self.config.get("workspace_root", "").strip()
        self.workspace_root = Path(ws).expanduser().resolve() if ws else Path.cwd()

    def scan_skills(self) -> None:
        self.skills.clear()
        skill_dirs = self.config.get("skill_dirs", [])
        for raw_dir in skill_dirs:
            path = Path(raw_dir).expanduser()
            if not path.is_absolute():
                path = (BASE_DIR / path).resolve()
            if not path.exists() or not path.is_dir():
                continue

            for md_file in path.rglob("*.md"):
                if md_file.name.lower() == "skill.md":
                    skill_name = md_file.parent.name
                elif md_file.parent == path:
                    skill_name = md_file.stem
                else:
                    continue

                try:
                    content = md_file.read_text(encoding="utf-8", errors="replace")
                except OSError:
                    continue

                desc = self._extract_description(content)
                self.skills[skill_name] = {
                    "name": skill_name,
                    "path": str(md_file),
                    "description": desc,
                }

    @staticmethod
    def _extract_description(content: str) -> str:
        match = re.search(r"^description:\s*(.+)$", content, re.MULTILINE | re.IGNORECASE)
        if match:
            return match.group(1).strip().strip('"').strip("'")
        for line in content.splitlines():
            clean = line.strip().lstrip("#").strip()
            if clean and not clean.startswith("---"):
                return clean[:120]
        return "Local agent skill."

    async def connect_mcp_servers(self) -> None:
        if not MCP_AVAILABLE:
            print("[MCP] Python mcp package not installed; skipping MCP servers.")
            return

        servers = self.config.get("mcpServers", {})
        for name, cfg in servers.items():
            if not cfg.get("enabled", True):
                continue
            command = cfg.get("command")
            args = cfg.get("args", [])
            env = {**os.environ, **cfg.get("env", {})}
            if not command:
                continue

            try:
                params = StdioServerParameters(command=command, args=args, env=env)
                read_stream, write_stream = await self.exit_stack.enter_async_context(
                    stdio_client(params)
                )
                session = await self.exit_stack.enter_async_context(
                    ClientSession(read_stream, write_stream)
                )
                await session.initialize()
                tools_resp = await session.list_tools()

                self.mcp_sessions[name] = session
                for tool in tools_resp.tools:
                    full_name = f"mcp__{name}__{tool.name}"
                    schema = (
                        getattr(tool, "inputSchema", None)
                        or getattr(tool, "input_schema", None)
                        or {}
                    )
                    self.mcp_tools[full_name] = {
                        "server": name,
                        "tool_name": tool.name,
                        "description": tool.description or "",
                        "schema": schema,
                    }
                print(f"[MCP] Connected to '{name}' ({len(tools_resp.tools)} tools).")
            except Exception as exc:
                print(f"[MCP] Failed to connect to '{name}': {exc}")

    async def shutdown(self) -> None:
        await self.exit_stack.aclose()


state = AgentBridgeState()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    state.load_config()
    state.scan_skills()
    await state.connect_mcp_servers()
    print_tether_banner(len(state.skills), len(state.mcp_tools))
    print(f"[Bridge] Ready. Workspace: {state.workspace_root}")
    yield
    await state.shutdown()


app = FastAPI(title="Tether Local Bridge", version=APP_VERSION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _truncate(text: str) -> str:
    if len(text) <= MAX_OUTPUT_CHARS:
        return text
    return text[:MAX_OUTPUT_CHARS] + f"\n\n...[truncated {len(text) - MAX_OUTPUT_CHARS} chars]"


def _resolve_path(raw_path: str) -> Path:
    p = Path(raw_path).expanduser()
    if not p.is_absolute():
        p = state.workspace_root / p
    return p.resolve()


async def run_builtin_tool(tool: str, args: Dict[str, Any]) -> str:
    if tool == "run_command":
        cmd = args.get("command", "")
        cwd = _resolve_path(args["cwd"]) if args.get("cwd") else state.workspace_root
        timeout = int(args.get("timeout", 60))
        if not cmd:
            return "Error: 'command' is required."

        proc = await asyncio.to_thread(
            subprocess.run,
            cmd,
            shell=True,
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=timeout,
            encoding="utf-8",
            errors="replace",
        )
        out = f"Exit Code: {proc.returncode}\n"
        if proc.stdout:
            out += f"STDOUT:\n{proc.stdout}\n"
        if proc.stderr:
            out += f"STDERR:\n{proc.stderr}\n"
        return _truncate(out.strip())

    if tool == "read_file":
        path = _resolve_path(args["path"])
        if not path.exists():
            return f"Error: File not found: {path}"
        content = path.read_text(encoding="utf-8", errors="replace")
        start = int(args.get("start_line", 1))
        end = args.get("end_line")
        lines = content.splitlines()
        selected = lines[max(0, start - 1) : int(end) if end else None]
        numbered = [f"{i + start}: {line}" for i, line in enumerate(selected)]
        return _truncate("\n".join(numbered))

    if tool == "write_file":
        path = _resolve_path(args["path"])
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(args.get("content", ""), encoding="utf-8")
        return f"Wrote {len(args.get('content', ''))} chars to {path}"

    if tool == "edit_file":
        path = _resolve_path(args["path"])
        if not path.exists():
            return f"Error: File not found: {path}"
        content = path.read_text(encoding="utf-8", errors="replace")
        old_text = args.get("old_text", "")
        new_text = args.get("new_text", "")
        if old_text not in content:
            return "Error: old_text not found in file."
        updated = content.replace(old_text, new_text, 1)
        path.write_text(updated, encoding="utf-8")
        return f"Successfully updated {path}"

    if tool == "list_dir":
        path = _resolve_path(args.get("path", "."))
        if not path.exists():
            return f"Error: Directory not found: {path}"
        entries = []
        for item in sorted(path.iterdir()):
            kind = "DIR " if item.is_dir() else "FILE"
            entries.append(f"[{kind}] {item.name}")
        return _truncate("\n".join(entries) or "(empty directory)")

    if tool == "search_files":
        path = _resolve_path(args.get("path", "."))
        pattern = args.get("pattern", "*")
        matches = [str(p) for p in path.rglob(pattern)][:100]
        return _truncate("\n".join(matches) or "No files matched.")

    if tool == "list_skills":
        state.scan_skills()
        query = args.get("query", "").lower().strip()
        lines = []
        for name, meta in sorted(state.skills.items()):
            if not query or query in name.lower() or query in meta["description"].lower():
                lines.append(f"- {name}: {meta['description']}")
        return _truncate("\n".join(lines) or "No matching skills found.")

    if tool == "load_skill":
        state.scan_skills()
        name = args.get("name", "")
        if name not in state.skills:
            available = ", ".join(sorted(state.skills.keys())) or "none"
            return f"Error: Skill '{name}' not found. Available: {available}"
        skill_path = Path(state.skills[name]["path"])
        return _truncate(skill_path.read_text(encoding="utf-8", errors="replace"))

    if tool == "list_mcp_tools":
        query = args.get("query", "").lower().strip()
        include_schema = bool(args.get("include_schema", False))
        lines = []
        for full_name, meta in sorted(state.mcp_tools.items()):
            if not query or query in full_name.lower() or query in meta["description"].lower():
                if include_schema:
                    schema_str = json.dumps(meta["schema"], separators=(",", ":"))
                    lines.append(f"- {full_name}: {meta['description']} | Schema: {schema_str}")
                else:
                    lines.append(f"- {full_name}: {meta['description'][:120]}")
        return _truncate("\n".join(lines) or "No matching MCP tools found.")

    return f"Error: Unknown tool '{tool}'"


@app.get("/status")
async def get_status():
    state.scan_skills()
    return {
        "status": "online",
        "workspace": str(state.workspace_root),
        "skills": list(state.skills.keys()),
        "mcp_servers": list(state.mcp_sessions.keys()),
        "mcp_tools_count": len(state.mcp_tools),
    }


@app.get("/system-prompt")
async def get_system_prompt():
    state.scan_skills()
    servers = ", ".join(sorted(state.mcp_sessions.keys())) or "none"
    fence = "`" * 3

    prompt = f"""You are connected to my local PC via Tether (browser-to-local bridge).
Workspace: {state.workspace_root}
Available: {len(state.skills)} local skills | MCP servers: {servers} ({len(state.mcp_tools)} tools total)

To run a tool, output ONE fenced code block tagged `tool_call` with valid JSON, then STOP and wait for `[TOOL_RESULT]`.

{fence}tool_call
{{"tool": "TOOL_NAME", "args": {{}}}}
{fence}

Built-in Tools:
- run_command: {{"command": "str", "cwd": "optional str", "timeout": 60}}
- read_file: {{"path": "str", "start_line": 1, "end_line": optional int}}
- write_file: {{"path": "str", "content": "str"}}
- edit_file: {{"path": "str", "old_text": "str", "new_text": "str"}}
- list_dir: {{"path": "str"}}
- search_files: {{"path": "str", "pattern": "*.py"}}
- list_skills: {{"query": "optional keyword"}}
- load_skill: {{"name": "skill_name"}}
- list_mcp_tools: {{"query": "optional keyword", "include_schema": true/false}}

Rules:
1. Before calling an MCP tool, use `list_mcp_tools` with a keyword and `include_schema: true` to check its exact name and arguments.
2. Emit only ONE `tool_call` block per message.
3. When done, reply normally with no `tool_call` block.

Reply with "Tether connected and ready. What should we work on?" to confirm."""

    return {"prompt": prompt}


@app.post("/execute")
async def execute_tool(req: ToolRequest):
    try:
        if req.tool in state.mcp_tools:
            meta = state.mcp_tools[req.tool]
            session = state.mcp_sessions[meta["server"]]
            res = await session.call_tool(meta["tool_name"], arguments=req.args)
            parts: List[str] = []
            for block in res.content:
                if hasattr(block, "text"):
                    parts.append(block.text)
                else:
                    parts.append(str(block))
            return {"ok": True, "output": _truncate("\n".join(parts) or "(empty MCP output)")}

        output = await run_builtin_tool(req.tool, req.args)
        return {"ok": True, "output": output}
    except Exception as exc:
        return {"ok": False, "output": f"Execution error: {exc}"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8765)