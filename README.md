# pi-chatanywhere-ai

[![check](https://github.com/RarogCmex/pi-chatanywhere-ai/actions/workflows/check.yml/badge.svg)](https://github.com/RarogCmex/pi-chatanywhere-ai/actions/workflows/check.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.19-brightgreen.svg)](package.json)
[![pi](https://img.shields.io/badge/pi-1.10.0-informational.svg)](package.json)

A [pi](https://pi.dev) provider plugin for **ChatAnywhere** — the Chinese
OpenAI-compatible relay (`api.chatanywhere.tech` / `api.chatanywhere.org`) that
serves GPT, DeepSeek, Claude, Gemini, Qwen, GLM, Kimi and MiniMax ids on one key,
with a free tier bound to a GitHub account.

It registers `chatanywhere` as a first-class provider: **83 chat ids** priced
from the vendor's own CNY price list (**30** of them are in the free key's
catalogue), `/login` with a zero-inference key probe, live per-key catalogue
discovery, a free-tier picker filter, and five error rewrites that turn the
gateway's Chinese envelopes into a cause plus an action.

```bash
# from the release tag (verified end to end: install → 83 ids → a real turn):
pi install git:github.com/RarogCmex/pi-chatanywhere-ai@v0.1.0
# or from npm, once the first npm release is published (see "Releasing"):
pi install npm:@rarogcmex/pi-chatanywhere-ai
# or a local checkout, which is what development uses:
pi install /path/to/pi-chatanywhere-ai

export CHATANYWHERE_API_KEY=sk-…               # or run /login chatanywhere
pi --list-models | grep chatanywhere           # 83 ids (30 on a free key, after a refresh)
pi -p --model chatanywhere/gpt-4o-mini "say ok"
```

## What it does, and why each piece exists

| Piece | Rationale |
|---|---|
| `catalog.ts` (**generated**) | 83 chat ids with prices from the vendor's price page and CNY→USD conversion. Regenerate with `npm run catalog` — never hand-edit. |
| `models.ts` | Catalog → pi `Model`: currency, the pinned compat block, the surface, family guesses for unknown ids. |
| `provider.ts` | `createProvider` assembly: host/surface resolution, `/login` + key probe, `filterModels` gate. |
| `grants.ts` | Per-key fingerprint cache of the last `/v1/models` listing — what makes a **synchronous** picker filter able to replay an **asynchronous** fact. |
| `discovery.ts` | Additive, unknowns-only overlay from `GET /v1/models`, which on this gateway is per-key. |
| `errors.ts` | Five rewrites: banned exit, bad key, plan gate, wrong base URL, wrong interface. |
| `index.ts` | The only pi-runtime-coupled file: registry + three hooks. |

### Surfaces: Responses by default, chat as the escape hatch

`/v1/chat/completions` and `/v1/responses` both serve the whole free catalogue,
with tools, streaming, usage accounting and images working on both (measured
2026-12-14). The support matrix is therefore **uniform**, so one switch selects
one registered surface instead of pinning per model:

```bash
CHATANYWHERE_SURFACE=responses   # default (house priority)
CHATANYWHERE_SURFACE=chat        # downgrade; also accepts "completions"
```

`CHATANYWHERE_SURFACE=chatx` falls back to the default **and warns once** from
`session_start` (`ctx.hasUI` only) — a typo in a capability switch changes
billing behaviour and must not be silent.

### Hosts: `.org` by default

```bash
CHATANYWHERE_HOST=org            # default
CHATANYWHERE_HOST=tech           # the vendor's China line (lower latency there)
CHATANYWHERE_BASE_URL=https://…  # full override, e.g. a mirror
```

`.org` is the default because from a datacenter/datacenter-adjacent exit the
`.tech` host answers **`401 请求客户端IP已被封禁`** ("client IP banned — do not use a
proxy or a shared server") for *every* request while `.org` serves the same key
normally (measured 2026-12-14, same minute). pi is routinely run from servers and
CI, so the host whose behaviour does not depend on the exit is the honest
default. The rewrite for that 401 says exactly this and names both switches.

### Thinking: there is no usable control, so none is offered

Measured 2026-12-14, each cell one variable:

- `reasoning_effort` on a **non-reasoning** id (`gpt-4o-mini`) is a reproducible
  **HTTP 503 `模型无返回结果`** — the request dies rather than being ignored. Same
  on `/v1/responses` with `reasoning:{effort:…}`.
- On the gpt-5/gpt-6 family the field is **accepted with no observable effect**:
  `reasoning_tokens` stayed 0 across every cell, while the vendor documents a
  cap on "思考强度" for free keys.
- `reasoning_tokens` is reported inconsistently at all (`0` on `gpt-5-mini` at 64
  tokens; `8/8` on `gpt-5-nano` at 8; `4/4` on `deepseek-chat`, which then had no
  visible answer left).
- `/v1/responses` + `deepseek-v4.1-flash` with `max_output_tokens: 16` came back
  `status: incomplete` with only a `reasoning` item — a forced thinker eating the
  cap.

So every model publishes `reasoning: false` **and no `thinkingLevelMap`**
(`supportsReasoningEffort: false` is pinned as a second lock). pi offers no
thinking levels and never sends a thinking field — asserted across the whole
catalog × all seven levels × both surfaces, with a positive control proving the
level would reach the wire if a map existed. pi still *displays*
`reasoning_content` when the upstream emits it: `reasoning: false` hides the
switch, not the model's reasoning.

### Pricing: CNY, the house rate, and no invented numbers

The account is billed in Chinese yuan (`单位(CA币)：元`). pi's `ModelCost` is USD
per million and has no currency field, so the catalog keeps CNY and converts at
the **shared house rate** `6.7252` (2026-09-15, same as every other CNY-billed
plugin here), overridable with `CHATANYWHERE_CNY_PER_USD`.

- Tiered rows (15 of them) map the vendor's input bands onto pi's
  `cost.tiers[].inputTokensAbove` (272K for the GPT families, 128K/256K/512K/32K
  elsewhere).
- `cacheRead`/`cacheWrite` stay 0: the vendor publishes no cache column, and a
  guessed one would misprice every cached prompt forever.
- Two ids the price page does not carry (`gpt-3.5-turbo`, `gpt-6.3-astra`) are
  published at **0 + a `priceNote`**, never at a plausible-looking guess.
- `promptCache` is never declared, so pi's cache warmer can never bill an extra
  request here.

### Free tier: the picker filters itself from your own listing

A free key may only run the ids its own `GET /v1/models` returns; anything else
— including an id that cannot exist — answers **403 `免费API仅可使用免费模型目录中的模型`**
(a plan-gate verdict, *not* "model not found"). The plugin records that listing
against a `sha256(key)[:32]` fingerprint (`~/.pi/agent/chatanywhere-grants.json`,
mode 0600, atomic write, 7-day TTL) and the picker shows only what the key can
run:

- **fail open** with no key, no record, a stale record, a record from another
  host, a corrupt file, or `CHATANYWHERE_GATE=off`;
- **fail closed** only on a fresh, non-empty record.

`--model chatanywhere/<gated-id>` still reaches the gateway (a custom id is not
a picker entry) and gets the pre-billing 403, which is why no transport preflight
is needed here: the refusal costs nothing.

### Errors: five rewrites, and two deliberate silences

Every matcher comes from a **recorded** body (`research/ledger-2026-12-14.json`),
and the test suite drives pi's real adapters against those bodies. Rewrites
prefix an explanation and keep the original text — pi retries by matching
strings, so dropping the status token silently changes retryability.

| Recorded shape | Rewrite says |
|---|---|
| `401 wrong api key` (+ the masked key the gateway saw) | the credential was rejected; a **stale env var** is the top cause; `/login chatanywhere` |
| `401 请求客户端IP已被封禁` | the **exit IP** is banned, the key is fine; switch host |
| `403 免费API仅可使用免费模型目录中的模型` | not in your plan's catalogue; rotating the key will not help; the listing is the source of truth |
| `404 接口不存在，可能是URL路径配置有误` | wrong **base URL** (the OpenAI-compatible base ends in `/v1`) |
| `404 该接口接口暂不支持该模型调用` | that interface does not serve this model; use `chat`/`responses` |

Two silences, both measured results rather than omissions:

- **No overflow normalizer.** The gateway folds oversized requests into the same
  generic `503 模型无返回结果，可能是内容违规、输入过长、输入格式有误或负载较高`.
  Tagging that `context_length_exceeded` would compact a healthy session every
  time the gateway was merely busy; a real upstream overflow already matches pi's
  own pattern. A test asserts the recorded 503 triggers neither retry-suppression
  nor compaction.
- **No 403 balance rewrite.** The vendor documents "403 = 余额不足", but no balance
  403 was observable on a funded free key, so its body is unknown — a generic 403
  is left exactly as pi produced it rather than guessed at.

### No `before_provider_request` hook (asserted)

Every shape pi 1.10.0 sends was accepted live on both surfaces: tool results,
strict tool schemas, image parts in each surface's own shape, and the two
Responses fields **no compat flag can suppress** (`store: false`,
`prompt_cache_key`). So the plugin registers no payload hook, and
`test/entry.test.ts` fails if one is added without a decision, while
`test/wire-format.test.ts` pins the bytes across the whole catalog.

## Verified live, and how

All on 2026-12-14, free key, `api.chatanywhere.org`, pi 1.10.0 / pi-ai 1.10.0,
Node v26.10.0. Cost class in brackets — *free* means **rejected before
inference**, which is the only class that is free in the house sense.

| Claim | Method | Class |
|---|---|---|
| 33 ids listed, 30 of them chat (3 embeddings) | `GET /v1/models` | free |
| The key is valid; a bad key is distinguishable | impossible-id → 403 plan-gate; garbage key → 401 `wrong api key` | free |
| The `.tech` host bans this exit | same key, both hosts, same minute (`401` vs `200`) | free |
| The cap oracle is dead here | `max_tokens: 99999999` → 503, no ceiling in the sentence | unverified |
| `max_tokens` is honoured | cap 2 → exactly 2 tokens, `finish_reason: length` | billed |
| Streaming usage works | `stream_options.include_usage` → a `usage` chunk before `[DONE]` | billed |
| Tools round-trip on chat + Responses | `finish_reason: tool_calls` / `function_call` item | billed |
| Vision works on **both** surfaces | generated 64×64 green PNG, "name the colour" → "Green.", prompt tokens 8521 vs 21 for the text-only control | billed |
| Responses surface is usable as default | `store:false` + `prompt_cache_key` accepted, 200 `completed` | billed |
| Reroutes: `deepseek-chat`→`deepseek-v4-flash-0731`, `gpt-3.5-turbo`→`gpt-4o-mini-2024-07-18` | echoed `model` on a real generation, rendered in the display name | billed |
| `reasoning_effort` on a non-reasoner is poison | 503 twice with a 200 control in the same run | unverified |
| **All 30 free ids** answer, and which model answers | free-catalogue sweep `research/sweep-free-2026-12-14.ts`: `max_tokens: 4`, "hi", 2.2 s pacing — 28/30 answered, 18 echoed a different id (15 benign dated snapshots + 3 recorded reroutes), 2 × 503 | billed (~¥0.02) |
| `max_tokens` is **not** enforced on 7 ids | the same sweep: `gpt-5.6-sol` returned 89 tokens for a cap of 4; the `gpt-6-*` astra/sol family returned 7–11 | billed |
| `gpt-5.2` channel is down; `gpt-6.1-terra` was a transient 503 | 503 on 4/4 probes for `gpt-5.2`; `gpt-6.1-terra` 200 on 2/2 re-probes | unverified |
| `gpt-6.1-terra` bills a hidden 4K prefix | 4090 prompt tokens for a 1-token prompt, 3968 cached | billed |

`npm run live` re-runs the free half; `npm run live -- --billed` adds the accepted
calls (~17K prompt + 30 completion tokens on `gpt-4o-mini`-class ids ≈ **¥0.02**,
itemised per row in the ledger it prints).

Real-pi pass (isolated `HOME` + `PI_CODING_AGENT_DIR`): `pi install` → 83 rows in
`--list-models`; a live refresh → exactly **30** rows (the free catalogue) via
`filterModels`; `pi -p --model chatanywhere/gpt-4o-mini` → `ok`; a dead key in
**print mode** prints the rewritten 401 (no `turn_end` entry, so `pi -p` is not
blanked); `--thinking off` and `--thinking high` both run (no thinking field is
sent either way).

## Three states, never two

**Checked and absent as of 2026-12-14**

- `/v1/completions` — plain-text `404 接口不存在` (route miss, not the JSON model
  middleware).
- `GET /v1/models/{id}` — same route-miss 404, so there is no free per-id
  contract oracle (hence the estimated windows below).
- An overflow dialect: no wording with a ceiling was observable (see above).

**Exists but deliberately not added**

- `/v1/messages` (Anthropic shape): the route answers `404 该接口接口暂不支持该模型`
  for a GPT id and the vendor documents Claude over the Anthropic protocol, so it
  exists. Not registered: a third surface costs a second auth header, a second
  error envelope and a second streaming dialect for no capability this catalog
  needs — and a free key carries no Claude ids, so it could not be verified.
- Embeddings (`text-embedding-3-*`, in the listing), image generation
  (`gpt-image-*`, `gemini-*-image`, `nano-banana`, `seedream`), speech
  (`tts-1`, `whisper`, `gpt-4o-transcribe`): non-chat modalities; a coding agent
  cannot use them. They are excluded by pattern, not forgotten.
- The `-ca` channel duplicates (`gpt-6-luna-ca`, …): the same model on a cheaper
  third-party line. Excluded to keep the picker meaningful; pass the id
  explicitly with `--model` if you want that channel.
- `o3`/`o3-mini`/`o4-mini`, `gpt-5-search-api`: the o-series was not probed for
  `max_tokens` vs `max_completion_tokens` (the wrong field 400s on real o-series),
  and the search model bills per search on top of tokens.

**Deliberately not investigated**

- Balance/quota APIs. The vendor's balance page is the web console; no
  model-key-reachable endpoint was looked for. A quota refusal therefore names the
  console rather than a number.
- Cache behaviour. The vendor publishes no cache column and pi's cache warmer is
  never enabled here, so nothing about it is claimed.
- Streaming edge cases beyond usage accounting (in-band errors, truncated
  streams): nothing in the recorded evidence suggested them, and both surfaces'
  error paths are status-keyed and proper.

## Estimated data, marked

`GET /v1/models/{id}` does not exist and the cap oracle is dead, so **context
windows and output ceilings are family-informed estimates** (`est` in every
generated catalog row). They are conservative on the output side, which is what
makes an estimate safe: pi compacts early rather than late, and `maxTokens` is a
clamp ceiling and a UI figure, not a field pi sends by itself. Family sources:
OpenAI's published 128K/16K (4o) and 1M/32K (4.1), a 400K-class guess for the
gpt-5/gpt-6 families (the vendor prices a 272K band boundary), 128K/8K for
DeepSeek, 200K for Claude, 1M for Gemini. A refresh that measures them should
overwrite the generator's family table and drop the `est` marker.

## Free key: what you can actually run (30 ids, 2026-12-14)

The free key's own `GET /v1/models` answers **33 ids**; 3 are embeddings
(`text-embedding-*`) and are not chat models, so the picker shows **30**:

- **DeepSeek (5):** `deepseek-chat`, `deepseek-v3.2`, `deepseek-v4-pro`,
  `deepseek-v4.1-flash`, `deepseek-v4.1-flash-1017`
- **GPT-4 / 4.1 (5):** `gpt-4o`, `gpt-4o-mini`, `gpt-4.1`, `gpt-4.1-mini`,
  `gpt-3.5-turbo`
- **GPT-5 (12):** `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-5.1`, `gpt-5.2`,
  `gpt-5.4`, `gpt-5.4-mini`, `gpt-5.4-nano`, `gpt-5.5`, `gpt-5.6-luna`,
  `gpt-5.6-sol`, `gpt-5.6-terra`
- **GPT-6 (8):** `gpt-6-astra`, `gpt-6-luna`, `gpt-6-sol`, `gpt-6.1-sol`,
  `gpt-6.1-terra`, `gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6.3-astra`

Everything else on the price list (Claude, Gemini, Qwen, GLM, Kimi, MiniMax,
Hunyuan — 53 more ids) is **paid only**: on a free key those ids answer
`403 免费API仅可使用免费模型目录中的模型`, and so does an id that cannot exist —
which is why the plugin hides them from the picker once it has seen a listing.

What the 2026-12-14 sweep (`research/sweep-free-2026-12-14.ts`, one `max_tokens: 4`
"hi" per id, ~¥0.02 total) found inside that set:

- **28 of 30 answered.** `gpt-5.2` was 503 on 4/4 probes (channel down, entry
  kept until confirmed dead); `gpt-6.1-terra` was a transient 503 and answered
  200 on both re-probes.
- **18 ids echoed a different `model`** than the id sent: 15 are benign dated
  snapshots of the same family (`gpt-4.1` → `gpt-4.1-2025-04-14`,
  `gpt-6-luna` → `gpt-6-luna-2026-09-22`, …) and 3 are real reroutes —
  `deepseek-chat` → `deepseek-v4-flash-0731`, `gpt-3.5-turbo` →
  `gpt-4o-mini-2024-07-18` (both shown in the display name) and
  `deepseek-v4-pro` → `vanchin/deepseek-v4-pro-0813`.
- **`max_tokens` is accepted and ignored on 7 ids**: `gpt-5.6-sol` returned 89
  tokens for a cap of 4, and the `gpt-6-*` astra/sol ids returned 7–11. Flagged
  as `capHonored: false` in the catalog (and `**no**` in the table below) — do
  not size a probe or a cost estimate on that field there.
- **`gpt-5.6-sol` and the `gpt-5.5`/`gpt-6` families reason before answering**:
  at `max_tokens: 4` `gpt-5`, `gpt-5-mini` and `gpt-5-nano` spent all 4 tokens
  on `reasoning_tokens` and returned an empty answer — plan a real cap.
- **`gpt-6.1-terra` bills a hidden ~4K-token preset prefix**: 4090 prompt tokens
  for a 1-token prompt (3968 cached).

## Model table

Generated from the catalog (`npm run catalog`); CNY per 1M as published on
2026-12-14, converted to USD at the house rate. † = family-informed estimate —
this gateway exposes no per-id limits (see "Estimated data" below).

<!-- catalog-table:start — generated by scripts/gen-catalog.mjs, do not edit -->
| id | context / max out † | input | CNY per 1M in → out | bands | cap honoured | free key |
|---|---|---|---|---|---|---|
| `claude-fable-5` | 200K / 32K † | text+image | 50 → 250 | flat | yes | — |
| `claude-fable-5-1` | 200K / 32K † | text+image | 50 → 250 | flat | yes | — |
| `claude-fable-5-2` | 200K / 32K † | text+image | 40 → 200 | flat | yes | — |
| `claude-haiku-4-5-20251001` | 200K / 32K † | text+image | 5 → 25 | flat | yes | — |
| `claude-haiku-5-5` | 200K / 32K † | text+image | 0.5 → 2.5 | tiered | yes | — |
| `claude-opus-4-5-20251101` | 200K / 32K † | text+image | 25 → 125 | flat | yes | — |
| `claude-opus-4-6` | 200K / 32K † | text+image | 25 → 125 | flat | yes | — |
| `claude-opus-4-7` | 200K / 32K † | text+image | 25 → 125 | flat | yes | — |
| `claude-opus-4-8` | 200K / 32K † | text+image | 25 → 125 | flat | yes | — |
| `claude-opus-5` | 200K / 32K † | text+image | 25 → 125 | flat | yes | — |
| `claude-opus-5-5` | 200K / 32K † | text+image | 20 → 100 | flat | yes | — |
| `claude-sonnet-4-5-20250929` | 200K / 32K † | text+image | 15 → 75 | flat | yes | — |
| `claude-sonnet-4-6` | 200K / 32K † | text+image | 15 → 75 | flat | yes | — |
| `claude-sonnet-5` | 200K / 32K † | text+image | 10 → 50 | flat | yes | — |
| `claude-sonnet-5-5` | 200K / 32K † | text+image | 10 → 50 | flat | yes | — |
| `deepseek-chat → `deepseek-v4-flash-0731`` | 128K / 8K † | text | 1.2 → 1.8 | flat | yes | yes |
| `deepseek-r1` | 128K / 8K † | text | 2.4 → 9.6 | flat | yes | — |
| `deepseek-reasoner` | 128K / 8K † | text | 2.4 → 9.6 | flat | yes | — |
| `deepseek-v3.2` | 128K / 8K † | text | 1.2 → 1.8 | flat | yes | yes |
| `deepseek-v4-pro` | 128K / 8K † | text | 4.5 → 13.5 | flat | yes | yes |
| `deepseek-v4.1-flash` | 128K / 8K † | text | 0.8 → 3.2 | flat | yes | yes |
| `deepseek-v4.1-flash-1017` | 128K / 8K † | text | 0.8 → 3.2 | flat | yes | yes |
| `gemini-2.5-flash` | 1000K / 33K † | text+image | 1.2 → 10 | flat | yes | — |
| `gemini-2.5-flash-lite` | 1000K / 33K † | text+image | 0.4 → 1.6 | flat | yes | — |
| `gemini-3-flash-preview` | 1000K / 33K † | text+image | 2 → 12 | flat | yes | — |
| `gemini-3-pro-preview` | 1000K / 33K † | text+image | 8 → 48 | flat | yes | — |
| `gemini-3.1-flash-lite-preview` | 1000K / 33K † | text+image | 1 → 6 | flat | yes | — |
| `gemini-3.1-pro-preview` | 1000K / 33K † | text+image | 8 → 48 | flat | yes | — |
| `gemini-3.5-flash` | 1000K / 33K † | text+image | 7.5 → 45 | flat | yes | — |
| `gemini-3.5-flash-lite` | 1000K / 33K † | text+image | 1.2 → 10 | flat | yes | — |
| `gemini-3.6-flash` | 1000K / 33K † | text+image | 6 → 30 | flat | yes | — |
| `gemini-3.7-flash` | 1000K / 33K † | text+image | 3 → 15 | flat | yes | — |
| `gemini-3.8-flash` | 1000K / 33K † | text+image | 3 → 15 | flat | yes | — |
| `glm-4` | 131K / 16K † | text | 6.4 → 22.4 | flat | yes | — |
| `glm-5.1` | 131K / 16K † | text | 3.6 → 14.4 | flat | yes | — |
| `glm-5.2` | 131K / 16K † | text | 6.4 → 22.4 | flat | yes | — |
| `glm-5.3` | 131K / 16K † | text | 6.4 → 22.4 | flat | yes | — |
| `glm-5.3-flash` | 131K / 16K † | text | 0.7200000000000001 → 2.52 | flat | yes | — |
| `gpt-4.1` | 1048K / 33K † | text+image | 14 → 56 | flat | yes | yes |
| `gpt-4.1-2025-04-14` | 1048K / 33K † | text+image | 14 → 56 | flat | yes | — |
| `gpt-4.1-mini` | 1048K / 33K † | text+image | 2.8 → 11.2 | flat | yes | yes |
| `gpt-4.1-mini-2025-04-14` | 1048K / 33K † | text+image | 2.8 → 11.2 | flat | yes | — |
| `gpt-4o` | 128K / 16K † | text+image | 17.5 → 70 | flat | yes | yes |
| `gpt-4o-2024-11-20` | 128K / 16K † | text+image | 17.5 → 70 | flat | yes | — |
| `gpt-4o-mini` | 128K / 16K † | text+image | 1.05 → 4.2 | flat | yes | yes |
| `gpt-5` | 400K / 33K † | text+image | 8.75 → 70 | flat | yes | yes |
| `gpt-5-mini` | 400K / 33K † | text+image | 1.75 → 14 | flat | yes | yes |
| `gpt-5-nano` | 400K / 33K † | text+image | 0.35 → 2.8 | flat | yes | yes |
| `gpt-5.1` | 400K / 33K † | text+image | 8.75 → 70 | flat | yes | yes |
| `gpt-5.1-2025-11-13` | 400K / 33K † | text+image | 8.75 → 70 | flat | yes | — |
| `gpt-5.2` | 400K / 33K † | text+image | 12.25 → 98 | flat | yes | yes |
| `gpt-5.2-2025-12-11` | 400K / 33K † | text+image | 12.25 → 98 | flat | yes | — |
| `gpt-5.2-pro` | 400K / 33K † | text+image | 147 → 1176 | flat | yes | — |
| `gpt-5.2-pro-2025-12-11` | 400K / 33K † | text+image | 147 → 1176 | flat | yes | — |
| `gpt-5.4` | 400K / 33K † | text+image | 17.5 → 105 | tiered | yes | yes |
| `gpt-5.4-2026-03-05` | 400K / 33K † | text+image | 17.5 → 105 | flat | yes | — |
| `gpt-5.4-mini` | 400K / 33K † | text+image | 5.25 → 31.5 | flat | yes | yes |
| `gpt-5.4-mini-2026-03-17` | 400K / 33K † | text+image | 5.25 → 31.5 | flat | yes | — |
| `gpt-5.4-nano` | 400K / 33K † | text+image | 1.4 → 8.75 | flat | yes | yes |
| `gpt-5.4-nano-2026-03-17` | 400K / 33K † | text+image | 1.4 → 8.75 | flat | yes | — |
| `gpt-5.5` | 400K / 33K † | text+image | 35 → 210 | tiered | yes | yes |
| `gpt-5.6-luna` | 400K / 33K † | text+image | 1.4 → 8.4 | tiered | yes | yes |
| `gpt-5.6-sol` | 400K / 33K † | text+image | 35 → 210 | tiered | **no** | yes |
| `gpt-5.6-terra` | 400K / 33K † | text+image | 14 → 84 | tiered | yes | yes |
| `gpt-6-astra` | 400K / 33K † | text+image | 70 → 350 | tiered | **no** | yes |
| `gpt-6-luna` | 400K / 33K † | text+image | 0.7 → 3.5 | tiered | yes | yes |
| `gpt-6-sol` | 400K / 33K † | text+image | 14 → 70 | tiered | **no** | yes |
| `gpt-6.1-sol` | 400K / 33K † | text+image | 14 → 70 | tiered | **no** | yes |
| `gpt-6.1-terra` | 400K / 33K † | text+image | 7 → 35 | tiered | yes | yes |
| `gpt-6.2-astra` | 400K / 33K † | text+image | 56 → 280 | tiered | **no** | yes |
| `gpt-6.2-sol` | 400K / 33K † | text+image | 14 → 70 | tiered | **no** | yes |
| `gpt-oss-120b` | 131K / 16K † | text | 4.4 → 17.6 | flat | yes | — |
| `gpt-oss-20b` | 131K / 16K † | text | 0.8 → 3.2 | flat | yes | — |
| `hy4-preview` | 131K / 8K † | text | 6 → 18 | flat | yes | — |
| `kimi-k3` | 262K / 16K † | text | 14 → 70 | flat | yes | — |
| `kimi-k3.1-pro` | 262K / 16K † | text | 9.1 → 47.6 | flat | yes | — |
| `minimax-m3` | 205K / 16K † | text | 1.6800000000000002 → 6.720000000000001 | flat | yes | — |
| `qwen3.5-397b-a17b` | 131K / 16K † | text | 0.8400000000000001 → 5.04 | tiered | yes | — |
| `qwen3.5-plus` | 131K / 16K † | text | 0.5599999999999999 → 3.3600000000000003 | tiered | yes | — |
| `qwen3.8-max` | 131K / 16K † | text | 10.8 → 32.4 | flat | yes | — |
| `qwen4-max` | 131K / 16K † | text | 8 → 24 | flat | yes | — |
| `gpt-3.5-turbo → `gpt-4o-mini-2024-07-18`` | 16K / 4K † | text | — → — | flat | yes | yes |
| `gpt-6.3-astra` | 400K / 33K † | text+image | — → — | flat | **no** | yes |
<!-- catalog-table:end -->

## Not registered — and why

See `catalog.ts` → `EXCLUSION_REASONS` (generated, one line per id) and
`EXCLUDED_PATTERNS` (the same decisions in pattern form, used by the discovery
overlay so a refresh cannot re-add something we decided against).

## Repository

```
package.json  tsconfig.json  .gitignore
index.ts  provider.ts  catalog.ts (generated)  models.ts  errors.ts
discovery.ts  grants.ts
test/*.test.ts        offline suite (node --test), no-network preload
live/check.ts         explicit live harness, cost-classed ledger
scripts/gen-catalog.mjs   catalog.ts from archived evidence
scripts/link-pi.mjs       links the global pi install for typecheck/tests
research/             archived docs, probe scripts, ledgers, composed-error evidence
```

```bash
node scripts/link-pi.mjs      # once: link pi's packages (gitignored)
npm run typecheck && npm test # the definition of done (133 offline tests, 2026-12-14)
npm run catalog               # regenerate catalog.ts from research/
npm run live [-- --billed]    # live verification
```

The offline suite includes the no-network guard (a preload that makes
`globalThis.fetch` throw), the wire-format matrix, negative-safety tests against
pi's real `isRetryableAssistantError` / `isContextOverflow` / `getOverflowPatterns`,
fake-pi entry tests that drive the hooks in pi's real order (`message_end` →
in-place replacement → `turn_end`), and a manifest/secret scanner.

`secret.env` is gitignored from the first commit; a test fails if anything shaped
like a real key appears in the working tree, and the scanner carries a positive
control so it cannot pass by being broken.

## Releasing

`package.json` is unpinned on purpose (`peerDependencies: "*"`, optional) and
`files` keeps the publish surface to the modules pi actually loads — the test
suite asserts both, so a stray `research/` or `secret.env` entry cannot ship.

```bash
npm run catalog:check            # generated catalog + README table are not stale
npm run typecheck && npm test    # 133 offline tests
git tag v0.1.0 && git push origin v0.1.0
```

The tag push runs `.github/workflows/release.yml`, which re-runs the suite, checks
that the tag matches `package.json`, prints the tarball (`npm pack --dry-run`) and
publishes with provenance.

Two things must exist once, in the repository settings: an `NPM_TOKEN` secret
and **Actions enabled** — a fork or a freshly-transferred repo has automatic
workflow events disabled, so a green badge there means nothing until that switch
is on. Without `NPM_TOKEN` the release run still validates the tag, the suite and
the tarball, and *warns* instead of publishing — so `pi install npm:…` works only
after that secret is added and a tag is pushed again.

GitHub Releases are attached to the tag (`gh release create v0.1.0 --notes-file …`);
the notes are the "what and how it was verified" summary, not a copy of this
README.

Commits are logical units with the evidence in the body; `CHANGELOG.md` is
hand-written and dated by measurement, not by commit date.

## License

MIT (see [LICENSE](LICENSE)). This is an independent client for the ChatAnywhere
API — not affiliated with or supported by the vendor, and shipping no vendor
code. The key, the account, its quota and the vendor's terms of service are the
user's responsibility; the vendor documents its free tier as personal,
educational and non-commercial use only.

## Compatibility

Written against pi **1.10.0** / pi-ai **1.10.0** (typecheck + 133 offline tests +
the real-pi pass above). `peerDependencies` is `*` and optional on purpose:
compatibility is measured by typecheck and the suite against the installed host,
not by a range that breaks on every minor. Re-derive the `detectCompat`
assumptions on each bump — this plugin's `compat` block corrects the
auto-detected defaults for an *unknown* OpenAI host, and a host that learns to
recognize `api.chatanywhere.*` would turn some of those flags into no-ops.
