#!/usr/bin/env python3
"""Free probes against ChatAnywhere (Phase 0, Lane C) — curl transport.

Why curl and not urllib: api.chatanywhere.org sits behind an edge that answers
python-urllib with Cloudflare `error code: 1010` (browser-integrity block) while
plain curl is served. Same key, same host, same second — that is an edge
artifact, not a credential verdict (pitfalls L1: the harness lied first).

Every probe is designed to be REJECTED before inference (auth oracle, empty
body, bad-key control, missing-field probes, max_tokens cap oracle). Anything
that comes back 2xx is recorded as ACCEPTED-BILLED (L18/L35).

Usage: python3 research/probe-2026-12-14.py
"""
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)


def load_key() -> str:
    for line in open(os.path.join(REPO, "secret.env"), encoding="utf-8"):
        if line.startswith("KEY="):
            return line.strip().split("=", 1)[1]
    raise SystemExit("no KEY= in secret.env")


KEY = load_key()
HOSTS = {
    "tech": "https://api.chatanywhere.tech/v1",
    "org": "https://api.chatanywhere.org/v1",
}
HOST = HOSTS["org"]  # .tech answered 401 "client IP banned" from this exit
LEDGER = []


def call(name, path, body, *, key=KEY, method="POST", host=HOST, timeout=50):
    url = host + path
    cmd = ["curl", "-s", "-m", str(timeout), "-o", "/tmp/ca-probe.out",
           "-w", "%{http_code}", "-X", method, url,
           "-H", "Content-Type: application/json"]
    if key is not None:
        cmd += ["-H", f"Authorization: Bearer {key}"]
    if body is not None:
        cmd += ["-d", json.dumps(body)]
    started = time.time()
    status = subprocess.run(cmd, capture_output=True, text=True).stdout.strip()
    ms = round((time.time() - started) * 1000)
    text = open("/tmp/ca-probe.out", encoding="utf-8", errors="replace").read(8000)
    code = int(status) if status.isdigit() else 0
    row = {
        "probe": name, "method": method, "url": url, "req": body,
        "status": code, "ms": ms, "resp": text[:1500],
        "class": ("FREE-REJECTED" if 400 <= code < 500 and code != 429
                  else "BILLED-ACCEPTED" if code == 200 else "THROTTLE/OTHER"),
    }
    LEDGER.append(row)
    print(f"[{code}] {name} ({ms}ms) {row['class']}\n      {text[:260].replace(chr(10), ' ')}")
    return row


def main():
    # 1. Auth/entitlement oracle: an id that cannot exist.
    call("auth-oracle: impossible id", "/chat/completions",
         {"model": "chatanywhere-probe-no-such-model-xyz", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 1})
    # 1b/1c. Controls for the same body: garbage key, no key (A22 — a helper that
    # always attaches the credential cannot express "no credential").
    call("auth control: garbage key", "/chat/completions",
         {"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 1},
         key="sk-definitely-not-a-real-key-000000000000000000")
    call("auth control: no key", "/chat/completions",
         {"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 1},
         key=None)
    # 2. Empty body: liveness only, never a credential check.
    call("empty body", "/chat/completions", {})
    # 3. Cap oracle on ids this free key may use, driven raw (L49).
    for model in ("gpt-4o-mini", "gpt-4.1-mini", "gpt-5-mini", "deepseek-chat", "gpt-3.5-turbo"):
        call(f"cap oracle: {model}", "/chat/completions",
             {"model": model, "messages": [{"role": "user", "content": "hi"}], "max_tokens": 99999999})
        time.sleep(1)
    # 4. Surface existence with a REAL id: route-present 400 names the field,
    #    a route miss is a plain 404 (L47).
    call("responses route exists?", "/responses",
         {"model": "gpt-4o-mini", "max_output_tokens": 16})
    call("anthropic route exists?", "/messages",
         {"model": "gpt-4o-mini", "max_tokens": 16, "messages": [{"role": "user", "content": "hi"}]})
    call("legacy completions route exists?", "/completions",
         {"model": "gpt-3.5-turbo-instruct", "prompt": "hi", "max_tokens": 1})
    # 5. Paid-catalog ids for this free key: is the refusal a 403 or a 404?
    for model in ("gpt-6.3-astra", "claude-sonnet-5-5", "gemini-4-argon", "qwen4-max",
                  "glm-5.4", "kimi-k3", "minimax-m4", "qwen3.8-max", "text-embedding-3-small"):
        call(f"entitlement: {model}", "/chat/completions",
             {"model": model, "messages": [{"role": "user", "content": "hi"}], "max_tokens": 99999999})
        time.sleep(1)
    # 6. Listing per host (.tech is IP-banned from this exit).
    call("listing .org", "/models", None, method="GET")
    call("listing .tech", "/models", None, method="GET", host=HOSTS["tech"])

    out = os.path.join(HERE, "ledger-2026-12-14.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({
            "date": datetime.now(timezone.utc).isoformat(),
            "key_prefix": KEY[:6] + "…",
            "note": "ACCEPTED rows are billed; REJECTED rows are free by construction. "
                    "Cap oracles were driven with a raw curl body, not pi's adapter (L49).",
            "rows": LEDGER,
        }, fh, ensure_ascii=False, indent=2)
    billed = [r["probe"] for r in LEDGER if r["class"] == "BILLED-ACCEPTED"]
    print(f"\nledger -> {out}\nbilled (accepted) probes: {billed or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
