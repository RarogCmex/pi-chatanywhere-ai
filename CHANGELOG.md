# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Dates are the days the measurements behind a change were taken, not the day the
commit landed. Every number in this file was measured against the live gateway
unless it says `est`.

## [Unreleased]

Nothing yet.

## [0.1.0] — 2026-12-14

First release: `chatanywhere` as a first-class pi provider.

### Added

- **Curated catalog, generated.** 83 chat ids with prices from the vendor's
  2026-12-14 price page (CNY per 1M), 15 of them carrying the published input
  bands as pi cost tiers. `npm run catalog` regenerates `catalog.ts` *and* the
  README model table from archived evidence; `--check` fails on a stale table.
- **Currency.** The account bills in CNY; conversion happens at the shared,
  dated house rate `6.7252` (2026-09-15), overridable with
  `CHATANYWHERE_CNY_PER_USD`. No cache price is invented: `cacheRead`/
  `cacheWrite` stay 0 because the vendor publishes no cache column.
- **Two wire surfaces, one registered.** `/v1/responses` (default) and
  `/v1/chat/completions` both serve the whole free catalogue with tools,
  streaming, usage and images (measured 2026-12-14), so the matrix is uniform and
  `CHATANYWHERE_SURFACE=responses|chat` selects the single registered surface. An
  unrecognized value falls back to the default **and warns** from `session_start`.
- **Hosts.** `CHATANYWHERE_HOST=org|tech` and a full `CHATANYWHERE_BASE_URL`
  override. `.org` is the default because the `.tech` host answers
  `401 请求客户端IP已被封禁` for every request from a datacenter exit while `.org`
  serves the same key normally.
- **`/login` with a zero-inference key probe.** An impossible model id
  distinguishes a rejected key (`401 wrong api key`) from an entitlement refusal
  (`403`, key accepted), costs no tokens, and the key is trimmed on both the
  login and the resolve path.
- **Live discovery + free-tier picker filter.** `GET /v1/models` is per-key on
  this gateway, so the same response is both the additive/unknowns-only overlay
  and the grant oracle. The listing is recorded against a `sha256(key)[:32]`
  fingerprint (mode 0600, atomic, 7-day TTL) and replayed synchronously by
  `filterModels`. Fails open on anything unmeasured; `CHATANYWHERE_GATE=off`
  disables it.
- **Five error rewrites**, each derived from a recorded body: banned exit IP, bad
  key, plan gate, wrong base URL, wrong interface. All prefix an explanation and
  preserve the original text so pi's retry/compaction classifiers are unchanged.
- **Two deliberate silences:** no overflow normalizer (the gateway folds every
  oversize into the same generic 503 it uses for "busy", so tagging it would
  compact healthy sessions) and no 403-balance rewrite (that body was never
  observable).
- **No `before_provider_request` hook** — asserted by a test, because every shape
  pi 1.10.0 sends was accepted live on both surfaces, including the two Responses
  fields no compat flag can suppress.

### Measured

- Free key: 33 listed ids, 30 of them chat. A 30-id sweep (`max_tokens: 4`,
  ~¥0.02) found 28 answering, 18 echoing a different `model` (15 benign dated
  snapshots, 3 real reroutes recorded in the display name), and `max_tokens`
  accepted **and ignored** on 7 ids (`gpt-5.6-sol` returned 89 tokens for a cap of
  4) — now a `capHonored` catalog field and a README table column.
- `reasoning_effort` on a non-reasoning id is a reproducible `503`; on the
  gpt-5/gpt-6 family it is accepted with no observable effect. Every model
  therefore publishes `reasoning: false` with no `thinkingLevelMap`, and a
  wire-format test asserts no thinking field is ever sent across 83 models ×
  7 levels × 2 surfaces, with a positive control.
- Vision proven by understanding, not acceptance: a generated 64×64 green PNG on
  both surfaces ("Green.", 8521 prompt tokens) against a text-only control (21).
- `gpt-5.2` answered 503 on 4/4 probes (channel down); `gpt-6.1-terra` was a
  transient 503 and bills a hidden ~4K-token preset prefix (4090 prompt tokens
  for a one-token prompt).

### Notes

- Context windows and output ceilings are **family-informed estimates** (`est` in
  the catalog, `†` in the README): `GET /v1/models/{id}` is a 404 and the
  absurd-`max_tokens` cap oracle is dead here (a 503 that discloses no number).
- `/v1/completions`, `GET /v1/models/{id}` and an overflow dialect are recorded as
  checked-and-absent; `/v1/messages` (Anthropic shape), embeddings, image
  generation and speech are recorded as existing-but-not-added; balance APIs and
  cache behaviour are recorded as not investigated. See the README's
  three-state table.

[Unreleased]: https://github.com/RarogCmex/pi-chatanywhere-ai/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/RarogCmex/pi-chatanywhere-ai/releases/tag/v0.1.0
