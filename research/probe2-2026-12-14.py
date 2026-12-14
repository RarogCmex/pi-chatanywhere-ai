#!/usr/bin/env python3
"""Second free/cheap probe batch: field enforcement, thinking, surfaces, tools.

Class per row (house cost classes):
  FREE        rejected before inference (pre-inference 4xx)
  FREE-ID     accepted on a zero-priced id (none here — the free key's catalog
              carries no 0/0/0 row, so accepted calls are BILLED)
  BILLED      accepted on a priced id; every one is itemised with its cap

Bounds: `max_tokens` <= 8 on every content probe, one tool round-trip at 64,
one /v1/responses liveness call at 16. Usage is read from the parsed body
(these are non-streaming calls, so the body *is* JSON — the L42 defect came from
reading usage out of a stream).

Usage: python3 research/probe2-2026-12-14.py
"""
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)


def load_key():
    for line in open(os.path.join(REPO, "secret.env"), encoding="utf-8"):
        if line.startswith("KEY="):
            return line.strip().split("=", 1)[1]
    raise SystemExit("no KEY=")


KEY = load_key()
BASE = "https://api.chatanywhere.org/v1"
ROWS = []


def post(name, path, body, cost_class, timeout=60):
    cmd = ["curl", "-s", "-m", str(timeout), "-o", "/tmp/ca2.out", "-w", "%{http_code}",
           "-X", "POST", BASE + path,
           "-H", "Content-Type: application/json",
           "-H", f"Authorization: Bearer {KEY}",
           "-d", json.dumps(body)]
    t0 = time.time()
    code = subprocess.run(cmd, capture_output=True, text=True).stdout.strip()
    ms = round((time.time() - t0) * 1000)
    raw = open("/tmp/ca2.out", encoding="utf-8", errors="replace").read(60000)
    try:
        parsed = json.loads(raw)
    except Exception:
        parsed = None
    usage = (parsed or {}).get("usage") or {}
    row = {
        "probe": name, "path": path, "status": int(code or 0), "ms": ms,
        "class": cost_class, "req_cap": body.get("max_tokens") or body.get("max_output_tokens"),
        "usage": usage,
        "echo_model": (parsed or {}).get("model"),
        "finish": ((parsed or {}).get("choices") or [{}])[0].get("finish_reason"),
        "content": (((parsed or {}).get("choices") or [{}])[0].get("message") or {}).get("content"),
        "tool_calls": (((parsed or {}).get("choices") or [{}])[0].get("message") or {}).get("tool_calls"),
        "resp_head": raw[:500],
    }
    ROWS.append(row)
    print(json.dumps({k: row[k] for k in ("probe", "status", "ms", "class", "req_cap", "usage", "echo_model", "finish")}, ensure_ascii=False))
    if row["content"]:
        print("     content:", str(row["content"])[:120].replace("\n", " "))
    return row


def main():
    prompt = [{"role": "user", "content": "Count: 1 2 3 4 5 6 7 8 9 10"}]
    # 1. Which max-token field is honoured?  A 2-token cap that produces 2 tokens
    #    proves the field is read; a long answer proves it was ignored (L4/C3).
    post("max_tokens=2 enforced?", "/chat/completions",
         {"model": "gpt-4o-mini", "messages": prompt, "max_tokens": 2}, "BILLED")
    time.sleep(1)
    post("max_completion_tokens=2 enforced?", "/chat/completions",
         {"model": "gpt-4o-mini", "messages": prompt, "max_completion_tokens": 2}, "BILLED")
    time.sleep(1)
    # 2. Streaming usage accounting.
    post("stream include_usage?", "/chat/completions",
         {"model": "gpt-4o-mini", "messages": prompt, "max_tokens": 4,
          "stream": True, "stream_options": {"include_usage": True}}, "BILLED")
    time.sleep(1)
    # 3. Fields pi sends by default on an "unknown OpenAI host": store + developer
    #    role. Acceptance here is observational only (accepted != honoured).
    post("store+developer accepted?", "/chat/completions",
         {"model": "gpt-4o-mini",
          "messages": [{"role": "developer", "content": "Be terse."}] + prompt,
          "max_tokens": 4, "store": True}, "BILLED")
    time.sleep(1)
    # 4. Thinking: does reasoning_effort move the reasoning-token counter on a
    #    gpt-5-family id? Two cells, one variable.
    post("gpt-5-mini reasoning_effort=low", "/chat/completions",
         {"model": "gpt-5-mini", "messages": prompt, "max_tokens": 64,
          "reasoning_effort": "low"}, "BILLED")
    time.sleep(1)
    post("gpt-5-mini no effort field", "/chat/completions",
         {"model": "gpt-5-mini", "messages": prompt, "max_tokens": 64}, "BILLED")
    time.sleep(1)
    post("gpt-4o-mini reasoning_effort=low (non-reasoner)", "/chat/completions",
         {"model": "gpt-4o-mini", "messages": prompt, "max_tokens": 64,
          "reasoning_effort": "low"}, "BILLED")
    time.sleep(1)
    # 5. Tool calling on the free catalog.
    tool = {"type": "function", "function": {
        "name": "get_weather", "description": "Look up the weather for a city.",
        "parameters": {"type": "object", "properties": {"city": {"type": "string"}},
                       "required": ["city"]}}}
    post("tool round-trip (gpt-4o-mini)", "/chat/completions",
         {"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "Weather in Paris? Use the tool."}],
          "tools": [tool], "tool_choice": "auto", "max_tokens": 64}, "BILLED")
    time.sleep(1)
    # 6. Responses surface with a real body.
    post("responses liveness (gpt-4o-mini)", "/responses",
         {"model": "gpt-4o-mini", "input": "say ok", "max_output_tokens": 16}, "BILLED")
    time.sleep(1)
    post("responses liveness (gpt-5-mini)", "/responses",
         {"model": "gpt-5-mini", "input": "say ok", "max_output_tokens": 16}, "BILLED")
    time.sleep(1)
    # 7. Is the free catalogue's gpt-6.3-astra really served, and does it echo?
    post("gpt-6.3-astra echo", "/chat/completions",
         {"model": "gpt-6.3-astra", "messages": prompt, "max_tokens": 4}, "BILLED")
    time.sleep(1)
    # 8. Does a reroute happen on a plain id? (deepseek-chat answered as
    #    deepseek-v4-flash-0731 in batch 1.)
    post("deepseek-chat echo", "/chat/completions",
         {"model": "deepseek-chat", "messages": prompt, "max_tokens": 4}, "BILLED")

    out = os.path.join(HERE, "ledger2-2026-12-14.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({"date": datetime.now(timezone.utc).isoformat(),
                   "note": "Accepted rows are BILLED and itemised with the cap that was asked for.",
                   "rows": ROWS}, fh, ensure_ascii=False, indent=2)
    billed = [r for r in ROWS if r["status"] == 200]
    total_out = sum((r["usage"].get("completion_tokens") or 0) for r in ROWS)
    total_in = sum((r["usage"].get("prompt_tokens") or 0) for r in ROWS)
    print(f"\nledger2 -> {out}\naccepted={len(billed)} rejected={len(ROWS)-len(billed)} "
          f"prompt_tokens={total_in} completion_tokens={total_out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
