#!/usr/bin/env python3
"""Local test server for Claudia Code.

Serves the test runner and two scripted, OpenAI-compatible mock providers:
/v1 (key test-key-123) and /v2 (key test-key-456), so every feature, including
routing between providers, can be tested without a real key or any spend.
"""
import json
import os
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
LOG = []            # recorded chat requests (no secrets)
KEYS = {"/v1": "Bearer test-key-123", "/v2": "Bearer test-key-456"}
MODELS2 = {"data": [
    {"id": "second/model-x", "display_name": "Second X", "pricing": {"prompt": "0.000001", "completion": "0.000002", "input_cache_read": "0.0000001"}},
    {"id": "second/model-y", "display_name": "Second Y", "pricing": {"prompt": "0.000001", "completion": "0.000002"}},
]}
COUNTERS = {"error": 0}

MODELS = {"data": [
    {"id": "mock/alpha", "name": "Mock Alpha", "context_length": 128000,
     "pricing": {"prompt": "0.000001", "completion": "0.000002"}},
    {"id": "mock/beta-vision", "name": "Mock Beta Vision", "context_length": 200000, "top_provider": {"max_completion_tokens": 128000},
     "pricing": {"prompt": "0.000003", "completion": "0.000015"}},
    {"id": "other/gamma", "name": "Other Gamma", "context_length": 32000, "top_provider": {"max_completion_tokens": 8000},
     "pricing": {"prompt": "0", "completion": "0"}},
]}

MARKDOWN = """# Mock heading

Some **bold**, *italic* and `inline code`, plus the file `notes.txt`.

- first item
- second item

1. one
2. two

> a quote

| Col A | Col B |
|---|---|
| a1 | b1 |

[a link](https://example.com) and <script>window.__xss=1</script> <img src=x onerror="window.__xss=2">

```js
const answer = 42;
```

---
End of mock reply."""


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(p.get("text", "") for p in content if isinstance(p, dict))
    return ""


def tool(name, args, idx=0, raw=None):
    return {"index": idx, "id": "call_%s_%d" % (name, idx), "name": name,
            "arguments": raw if raw is not None else json.dumps(args)}


def plan(body):
    """Return (text, reasoning, tool_calls, delay) for this request."""
    msgs = body.get("messages", [])
    last_user = -1
    for i, m in enumerate(msgs):
        if m.get("role") == "user":
            last_user = i
    user = msgs[last_user] if last_user >= 0 else {}
    utext = text_of(user.get("content")).strip()
    low = utext.lower()
    after = msgs[last_user + 1:] if last_user >= 0 else []
    tool_msgs = [m for m in after if m.get("role") == "tool"]
    step = len([m for m in after if m.get("role") == "assistant"])
    last_tool = text_of(tool_msgs[-1].get("content")) if tool_msgs else ""
    echo = "RESULT: " + last_tool

    if not body.get("tools"):
        return ("SUMMARY: mock summary of the conversation.", None, [], 0.01)

    def two_step(call, final=None):
        if step == 0:
            return ("", None, [call] if not isinstance(call, list) else call, 0.01)
        return (final or echo, None, [], 0.01)

    if low.startswith("hello"):
        return (MARKDOWN, None, [], 0.01)
    if low.startswith("slow"):
        return (" ".join("word%d" % i for i in range(150)), None, [], 0.12)
    if low.startswith("think"):
        return ("Answer after thinking.", "Step one. Step two. Hidden reasoning here.", [], 0.01)
    if low.startswith("write file"):
        return two_step(tool("write_file", {"path": "notes.txt", "content": "line1\nline2\nline3\n"}),
                        "Created `notes.txt`. " + echo)
    if low.startswith("edit file"):
        return two_step(tool("edit_file", {"path": "notes.txt", "old_text": "line2", "new_text": "line two"}))
    if low.startswith("bad edit"):
        return two_step(tool("edit_file", {"path": "notes.txt", "old_text": "NOT-THERE", "new_text": "x"}))
    if low.startswith("read file"):
        return two_step(tool("read_file", {"path": "notes.txt"}))
    if low.startswith("read missing"):
        return two_step(tool("read_file", {"path": "nope.txt"}))
    if low.startswith("list files"):
        return two_step(tool("list_files", {}))
    if low.startswith("search"):
        return two_step(tool("search_files", {"query": "LINE"}))
    if low.startswith("delete file"):
        return two_step(tool("delete_file", {"path": "notes.txt"}))
    if low.startswith("run js"):
        return two_step(tool("run_javascript", {"code": "console.log('hi from sandbox'); 6*7"}))
    if low.startswith("run bad js"):
        return two_step(tool("run_javascript", {"code": "throw new Error('boom')"}))
    if low.startswith("plan") and not low.startswith("plan approved"):
        if step == 0:
            return ("", None, [tool("update_plan", {"items": [
                {"content": "Inspect files", "status": "completed"},
                {"content": "Write code", "status": "in_progress"},
                {"content": "Test it", "status": "pending"}]})], 0.01)
        if step == 1 and "advance" in low:
            return ("", None, [tool("update_plan", {"items": [
                {"content": "Inspect files", "status": "completed"},
                {"content": "Write code", "status": "completed"},
                {"content": "Test it", "status": "in_progress"}]})], 0.01)
        return ("Plan published.", None, [], 0.01)
    if low.startswith("ask"):
        multi = "multi" in low
        return two_step(tool("ask_user", {"question": "Which colour?", "options": ["Red", "Green", "Blue"],
                                          "multi_select": multi}))
    if low.startswith("wrap"):
        return two_step(tool("wrap_up", {"recap": "Two files were changed. Nothing is deployed.",
                                         "ask": "Deploy it now?", "actions": ["Yes, deploy", "Not now"]}),
                        "All finished.")
    if low.startswith("recap only"):
        return two_step(tool("wrap_up", {"recap": "Only a recap, no question."}), "Done quietly.")
    if low.startswith("chapter"):
        return two_step(tool("mark_chapter", {"title": "Implementation phase"}), "Chapter marked.")
    if low.startswith("html"):
        return two_step(tool("write_file", {"path": "page.html",
                                            "content": "<!doctype html><h1 id='ok'>Preview OK</h1>"}),
                        "Wrote `page.html`.")
    if low.startswith("multi"):
        return two_step([tool("write_file", {"path": "a.txt", "content": "AAA\n"}, 0),
                         tool("write_file", {"path": "src/b.txt", "content": "BBB\n"}, 1)],
                        "Both written. " + echo)
    if low.startswith("badjson"):
        return two_step(tool("write_file", None, raw='{"path": "x.txt", "content": '))
    if low.startswith("loop"):
        return ("", None, [tool("list_files", {})], 0.0)
    if low.startswith("image"):
        c = user.get("content")
        n = len([p for p in c if isinstance(p, dict) and p.get("type") == "image_url"]) if isinstance(c, list) else 0
        return ("IMAGES: %d" % n, None, [], 0.01)
    if low.startswith("shell hello"):
        return two_step(tool("run_command", {"command": "echo shell-says-$((6*7))"}))
    if low.startswith("shell fail"):
        return two_step(tool("run_command", {"command": "echo before-fail; exit 3"}))
    if low.startswith("shell make"):
        return two_step(tool("run_command", {"command": "printf 'made by shell' > made.txt && ls"}))
    if low.startswith("bg start"):
        return two_step(tool("run_command", {"command": "echo bg-ready; sleep 60", "background": True}))
    if low.startswith("bg read") or low.startswith("bg stop"):
        seen = " ".join(text_of(m.get("content")) for m in msgs if m.get("role") == "tool")
        ids = re.findall(r"background process (\w+)\.", seen)
        return two_step(tool("process_output" if low.startswith("bg read") else "stop_process", {"id": ids[-1] if ids else "none"}))
    if low.startswith("fetch page"):
        return two_step(tool("fetch_url", {"url": "http://localhost:%d/_page" % PORT}))
    if low.startswith("find files"):
        return two_step(tool("find_files", {"pattern": "*.txt"}))
    if low.startswith("preview url"):
        return two_step(tool("show_preview", {"url": "http://localhost:%d/_page" % PORT}))
    if low.startswith("replace all"):
        return two_step(tool("edit_file", {"path": "notes.txt", "old_text": "line", "new_text": "row", "replace_all": True}))
    if low.startswith("read part"):
        return two_step(tool("read_file", {"path": "notes.txt", "offset": 2, "limit": 1}))
    if low.startswith("plan approved"):
        return two_step(tool("write_file", {"path": "approved.txt", "content": "ok\n"}), "Plan carried out. " + echo)
    effort = (body.get("reasoning") or {}).get("effort")
    sysmsg = text_of(msgs[0].get("content")) if msgs and msgs[0].get("role") == "system" else ""
    return ("ECHO: %s | model=%s | effort=%s | msgs=%d | sys_has_custom=%s" % (
        utext, body.get("model"), effort, len(msgs), "PINEAPPLE" in sysmsg), None, [], 0.01)


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def send_json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.cors()
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/v1/models":
            return self.send_json(200, MODELS)
        if path == "/v2/models":
            if self.headers.get("Authorization") != KEYS["/v2"]:
                return self.send_json(401, {"error": {"message": "Mock: invalid API key"}})
            return self.send_json(200, MODELS2)
        if path == "/v1/_log":
            return self.send_json(200, LOG[-40:])
        if path == "/v1/_reset":
            LOG.clear()
            COUNTERS["error"] = 0
            return self.send_json(200, {"ok": True})
        if path == "/_tests/runner.js":
            data = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "runner.js"), "rb").read()
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        if path == "/_page":
            data = (b"<!doctype html><html><head><title>Mock Page Title</title><meta name='description' content='A page for tests'>"
                    b"<script>var x='SCRIPT-SECRET'</script><style>.a{color:red}</style></head><body><h1>Mock Page Heading</h1>"
                    b"<p>Hello &amp; welcome.</p><a href='/docs'>Docs link</a><img src='/logo.png' alt='Logo'><script>SCRIPT-SECRET</script></body></html>")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return self.send_json(404, {"error": "not found"})

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n)
        prefix = self.path.split("?")[0][:3]
        if self.path.split("?")[0] not in ("/v1/chat/completions", "/v2/chat/completions"):
            return self.send_json(404, {"error": "not found"})
        try:
            body = json.loads(raw or b"{}")
        except Exception:
            return self.send_json(400, {"error": {"message": "bad json"}})
        msgs = body.get("messages", [])
        last_user = next((text_of(m.get("content")) for m in reversed(msgs) if m.get("role") == "user"), "")
        LOG.append({
            "prefix": prefix,
            "auth_ok": self.headers.get("Authorization") == KEYS[prefix],
            "stream_options": body.get("stream_options"),
            "reasoning_effort": body.get("reasoning_effort"),
            "title": self.headers.get("X-Title"),
            "model": body.get("model"), "stream": body.get("stream"), "max_tokens": body.get("max_tokens"),
            "usage_include": (body.get("usage") or {}).get("include"),
            "reasoning": body.get("reasoning"),
            "n_tools": len(body.get("tools") or []),
            "tool_names": sorted(t.get("function", {}).get("name", "") for t in body.get("tools") or []),
            "roles": [m.get("role") for m in msgs],
            "last_user": last_user[:200],
            "system": text_of(msgs[0].get("content"))[:8000] if msgs and msgs[0].get("role") == "system" else None,
            "last_tool": next((text_of(m.get("content"))[:1500] for m in reversed(msgs) if m.get("role") == "tool"), None),
        })
        if self.headers.get("Authorization") != KEYS[prefix]:
            return self.send_json(401, {"error": {"message": "Mock: invalid API key", "code": 401}})
        if last_user.lower().startswith("error"):
            COUNTERS["error"] += 1
            if COUNTERS["error"] % 2 == 1:
                return self.send_json(500, {"error": {"message": "Mock upstream exploded", "code": 500}})
        # a provider that holds back the cost of the longest possible reply: refuses unless max_tokens is small enough
        mt = body.get("max_tokens")
        if last_user.lower().startswith("broke") or (last_user.lower().startswith("pricey") and (mt is None or mt > 20000)):
            return self.send_json(402, {"error": {"message": "This request's maximum cost exceeds your available credits. Add credits, or lower max_tokens or prompt size.", "code": 402}})
        text, reasoning, calls, delay = plan(body)

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.cors()
        self.end_headers()

        def emit(delta=None, finish=None, usage=None):
            obj = {"id": "mock", "object": "chat.completion.chunk", "model": body.get("model"),
                   "choices": [{"index": 0, "delta": delta or {}, "finish_reason": finish}]}
            if usage:
                obj["usage"] = usage
            self.wfile.write(("data: " + json.dumps(obj) + "\n\n").encode())
            self.wfile.flush()

        try:
            self.wfile.write(b": mock keep-alive comment\n\n")
            emit({"role": "assistant", "content": ""})
            if reasoning:
                for w in reasoning.split(" "):
                    emit({"reasoning_content" if prefix == "/v2" else "reasoning": w + " "})
                    time.sleep(0.01)
            if text:
                # deliberately split one event across two TCP writes to test line buffering
                first = True
                for i in range(0, len(text), 7):
                    piece = text[i:i + 7]
                    if first:
                        payload = "data: " + json.dumps({"choices": [{"index": 0, "delta": {"content": piece}}]}) + "\n\n"
                        half = len(payload) // 2
                        self.wfile.write(payload[:half].encode()); self.wfile.flush(); time.sleep(0.02)
                        self.wfile.write(payload[half:].encode()); self.wfile.flush()
                        first = False
                    else:
                        emit({"content": piece})
                    time.sleep(delay)
            for c in calls:
                emit({"tool_calls": [{"index": c["index"], "id": c["id"], "type": "function",
                                      "function": {"name": c["name"], "arguments": ""}}]})
                a = c["arguments"]
                for i in range(0, len(a), 9):
                    emit({"tool_calls": [{"index": c["index"], "function": {"arguments": a[i:i + 9]}}]})
            emit({}, "tool_calls" if calls else "stop")
            usage = {"prompt_tokens": 100, "completion_tokens": 20, "total_tokens": 120}
            if prefix == "/v1":
                usage["cost"] = 0.0012
            else:
                usage["prompt_tokens_details"] = {"cached_tokens": 50}
            emit({}, None, usage)
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        self.close_connection = True


if __name__ == "__main__":
    print("Claudia Code test server on http://localhost:%d" % PORT, flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
