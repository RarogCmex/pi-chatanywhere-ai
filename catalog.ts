/**
 * Curated ChatAnywhere catalog — GENERATED, do not hand-edit.
 *
 *   node scripts/gen-catalog.mjs
 *
 * Sources (both archived in `research/`):
 *   prices      docs.chatanywhere.tech "费用标准及模型列表", archived 2026-12-14
 *               (CNY per 1K tokens, converted to CNY per 1M here);
 *   availability GET https://api.chatanywhere.org/v1/models with the free key,
 *               archived 2026-12-14 — `freeCatalog` marks the ids that
 *               listing returned, i.e. what a FREE key may run.
 *
 * Prices are the docs' published numbers: never invented, and an id the docs do
 * not price is published at zero with a `priceNote` (C7) rather than at a
 * plausible-looking guess. Windows and output ceilings are NOT published per id
 * by this gateway — `GET /v1/models/{id}` is a 404 and the absurd-`max_tokens`
 * cap oracle is dead here (503, no ceiling disclosed, probed 2026-12-14) —
 * so every window below is a *family-informed estimate*, marked "est" per row
 * and "†" in the README. Family extraction/compaction behaviour is what makes
 * the estimate safe: it fires early rather than late.
 *
 * Thinking: this gateway has NO usable thinking control. Measured 2026-12-14:
 *   - `reasoning_effort` is accepted (HTTP 200) on gpt-5/gpt-6 ids and produces
 *     no observable reasoning-token change (0 across every cell; free keys are
 *     documented to cap "思考强度" anyway);
 *   - sending `reasoning_effort` (chat) or `reasoning:{effort}` (responses) to a
 *     NON-reasoning id such as gpt-4o-mini is a reproducible HTTP 503
 *     "模型无返回结果" — the request dies rather than being ignored;
 *   - `reasoning_tokens` is reported inconsistently (0 on gpt-5-mini at 64
 *     tokens, 8/8 on gpt-5-nano at 8, 4/4 on deepseek-chat).
 * So every model publishes `reasoning: false` and the conversion omits
 * `thinkingLevelMap` entirely: pi offers no thinking levels and never sends a
 * thinking field (asserted across the whole catalog × all levels in
 * `test/wire-format.test.ts`). pi still *displays* `reasoning_content` if the
 * upstream emits it — the T27 rule that `reasoning: false` hides the switch,
 * not the model's reasoning.
 */

import type { ThinkingLevelMap } from "@earendil-works/pi-ai";

/**
 * Wire surface this catalog is served on. Both surfaces answer every chat id we
 * probed (2026-12-14: chat + responses for gpt-4o-mini, gpt-5-mini,
 * deepseek-v4.1-flash; tools, streaming and usage all work on both), so the
 * matrix is uniform and `CHATANYWHERE_SURFACE` selects one surface for the whole
 * catalog instead of pinning per model.
 */
export type GatewayApi = "openai-responses" | "openai-completions";

/** Chinese yuan per 1M tokens — the unit the account is billed in. */
export interface CnyPrice {
  input: number;
  output: number;
  /** No separate cache-hit or cache-write price is published; kept at 0. */
  cacheRead: number;
  cacheWrite: number;
}

/** pi applies the highest matching `inputTokensAbove` to the whole request. */
export interface CnyTier {
  inputTokensAbove: number;
  input: number;
  output: number;
}

export interface CatalogEntry {
  /** Exact gateway id, case-sensitive. */
  id: string;
  /** Display name; a foreign reroute is appended as `[→ id]` (C27). */
  name: string;
  contextWindow: number;
  maxTokens: number;
  input: ("text" | "image")[];
  /** No thinking control on this gateway — always false (see the header). */
  thinking: { kind: "none" };
  cny: CnyPrice;
  tiers?: CnyTier[];
  priceNote?: string;
  /** Present when the gateway answered as a different model than the id sent. */
  answeredAs?: string;
  /** False when a `max_tokens` cap was measured to be accepted and ignored. */
  capHonored: boolean;
  /** A dated measurement that belongs next to the price. */
  measuredNote?: string;
  /** True when a free key's `GET /v1/models` listing contained this id. */
  freeCatalog: boolean;
}

/**
 * Currency. `ModelCost` is USD per million and has no currency field, so the
 * catalog keeps CNY and converts at a documented, overridable rate: a stale
 * hard-coded rate is a silently wrong cost report.
 *
 * House convention: every CNY-billed plugin shares ONE rate and date
 * (`DEFAULT_CNY_PER_USD = 6.7252`, 2026-09-15, see pi-bigmodel/models.ts),
 * so cost reports stay comparable across siblings. Override per session with
 * `CHATANYWHERE_CNY_PER_USD`.
 */
export const DEFAULT_CNY_PER_USD = 6.7252;

/** Where keys are created and balances/usage live. */
export const API_KEYS_URL = "https://chatanywhere.tech";
export const DOCS_URL = "https://docs.chatanywhere.tech";

export const CATALOG: readonly CatalogEntry[] = [
  {
    id: "claude-fable-5",
    name: "claude-fable-5",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 50/250 per 1K × 1000.
    cny: { input: 50, output: 250, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-fable-5-1",
    name: "claude-fable-5-1",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 50/250 per 1K × 1000.
    cny: { input: 50, output: 250, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-fable-5-2",
    name: "claude-fable-5-2",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 40/200 per 1K × 1000.
    cny: { input: 40, output: 200, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-haiku-4-5-20251001",
    name: "claude-haiku-4-5-20251001",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 5/25 per 1K × 1000.
    cny: { input: 5, output: 25, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-haiku-5-5",
    name: "claude-haiku-5-5",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.5/2.5 per 1K × 1000.
    cny: { input: 0.5, output: 2.5, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 100000, input: 2.5, output: 12.5 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-opus-4-5-20251101",
    name: "claude-opus-4-5-20251101",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 25/125 per 1K × 1000.
    cny: { input: 25, output: 125, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-opus-4-6",
    name: "claude-opus-4-6",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 25/125 per 1K × 1000.
    cny: { input: 25, output: 125, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-opus-4-7",
    name: "claude-opus-4-7",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 25/125 per 1K × 1000.
    cny: { input: 25, output: 125, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-opus-4-8",
    name: "claude-opus-4-8",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 25/125 per 1K × 1000.
    cny: { input: 25, output: 125, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-opus-5",
    name: "claude-opus-5",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 25/125 per 1K × 1000.
    cny: { input: 25, output: 125, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-opus-5-5",
    name: "claude-opus-5-5",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 20/100 per 1K × 1000.
    cny: { input: 20, output: 100, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-sonnet-4-5-20250929",
    name: "claude-sonnet-4-5-20250929",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 15/75 per 1K × 1000.
    cny: { input: 15, output: 75, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-sonnet-4-6",
    name: "claude-sonnet-4-6",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 15/75 per 1K × 1000.
    cny: { input: 15, output: 75, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-sonnet-5",
    name: "claude-sonnet-5",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 10/50 per 1K × 1000.
    cny: { input: 10, output: 50, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "claude-sonnet-5-5",
    name: "claude-sonnet-5-5",
    // est 200K-class Claude family — no per-id source on this gateway (see header).
    contextWindow: 200000,
    maxTokens: 32000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 10/50 per 1K × 1000.
    cny: { input: 10, output: 50, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "deepseek-chat",
    name: "deepseek-chat [→ deepseek-v4-flash-0731]",
    // est DeepSeek: 128K in / 8K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.2/1.8 per 1K × 1000.
    cny: { input: 1.2, output: 1.8, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was deepseek-v4-flash-0731.
    answeredAs: "deepseek-v4-flash-0731",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "deepseek-r1",
    name: "deepseek-r1",
    // est DeepSeek: 128K in / 8K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 2.4/9.6 per 1K × 1000.
    cny: { input: 2.4, output: 9.6, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "deepseek-reasoner",
    name: "deepseek-reasoner",
    // est DeepSeek: 128K in / 8K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 2.4/9.6 per 1K × 1000.
    cny: { input: 2.4, output: 9.6, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "deepseek-v3.2",
    name: "deepseek-v3.2",
    // est DeepSeek: 128K in / 8K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.2/1.8 per 1K × 1000.
    cny: { input: 1.2, output: 1.8, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "deepseek-v4-pro",
    name: "deepseek-v4-pro",
    // est DeepSeek: 128K in / 8K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 4.5/13.5 per 1K × 1000.
    cny: { input: 4.5, output: 13.5, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was vanchin/deepseek-v4-pro-0813.
    answeredAs: "vanchin/deepseek-v4-pro-0813",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "deepseek-v4.1-flash",
    name: "deepseek-v4.1-flash",
    // est DeepSeek: 128K in / 8K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.8/3.2 per 1K × 1000.
    cny: { input: 0.8, output: 3.2, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "deepseek-v4.1-flash-1017",
    name: "deepseek-v4.1-flash-1017",
    // est DeepSeek: 128K in / 8K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.8/3.2 per 1K × 1000.
    cny: { input: 0.8, output: 3.2, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gemini-2.5-flash",
    name: "gemini-2.5-flash",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.2/10 per 1K × 1000.
    cny: { input: 1.2, output: 10, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-2.5-flash-lite",
    name: "gemini-2.5-flash-lite",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.4/1.6 per 1K × 1000.
    cny: { input: 0.4, output: 1.6, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3-flash-preview",
    name: "gemini-3-flash-preview",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 2/12 per 1K × 1000.
    cny: { input: 2, output: 12, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3-pro-preview",
    name: "gemini-3-pro-preview",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 8/48 per 1K × 1000.
    cny: { input: 8, output: 48, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3.1-flash-lite-preview",
    name: "gemini-3.1-flash-lite-preview",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1/6 per 1K × 1000.
    cny: { input: 1, output: 6, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3.1-pro-preview",
    name: "gemini-3.1-pro-preview",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 8/48 per 1K × 1000.
    cny: { input: 8, output: 48, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3.5-flash",
    name: "gemini-3.5-flash",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 7.5/45 per 1K × 1000.
    cny: { input: 7.5, output: 45, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3.5-flash-lite",
    name: "gemini-3.5-flash-lite",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.2/10 per 1K × 1000.
    cny: { input: 1.2, output: 10, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3.6-flash",
    name: "gemini-3.6-flash",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 6/30 per 1K × 1000.
    cny: { input: 6, output: 30, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3.7-flash",
    name: "gemini-3.7-flash",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 3/15 per 1K × 1000.
    cny: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gemini-3.8-flash",
    name: "gemini-3.8-flash",
    // est 1M-class Gemini family — no per-id source on this gateway (see header).
    contextWindow: 1000000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 3/15 per 1K × 1000.
    cny: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "glm-4",
    name: "glm-4",
    // est GLM family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 6.4/22.4 per 1K × 1000.
    cny: { input: 6.4, output: 22.4, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "glm-5.1",
    name: "glm-5.1",
    // est GLM family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 3.6/14.4 per 1K × 1000.
    cny: { input: 3.6, output: 14.4, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "glm-5.2",
    name: "glm-5.2",
    // est GLM family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 6.4/22.4 per 1K × 1000.
    cny: { input: 6.4, output: 22.4, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "glm-5.3",
    name: "glm-5.3",
    // est GLM family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 6.4/22.4 per 1K × 1000.
    cny: { input: 6.4, output: 22.4, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "glm-5.3-flash",
    name: "glm-5.3-flash",
    // est GLM family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.7200000000000001/2.52 per 1K × 1000.
    cny: { input: 0.7200000000000001, output: 2.52, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-4.1",
    name: "gpt-4.1",
    // est docs: 1M in / 32K out — no per-id source on this gateway (see header).
    contextWindow: 1047576,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 14/56 per 1K × 1000.
    cny: { input: 14, output: 56, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-4.1-2025-04-14.
    answeredAs: "gpt-4.1-2025-04-14",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-4.1-2025-04-14",
    name: "gpt-4.1-2025-04-14",
    // est docs: 1M in / 32K out — no per-id source on this gateway (see header).
    contextWindow: 1047576,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 14/56 per 1K × 1000.
    cny: { input: 14, output: 56, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-4.1-mini",
    name: "gpt-4.1-mini",
    // est docs: 1M in / 32K out — no per-id source on this gateway (see header).
    contextWindow: 1047576,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 2.8/11.2 per 1K × 1000.
    cny: { input: 2.8, output: 11.2, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-4.1-mini-2025-04-14.
    answeredAs: "gpt-4.1-mini-2025-04-14",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-4.1-mini-2025-04-14",
    name: "gpt-4.1-mini-2025-04-14",
    // est docs: 1M in / 32K out — no per-id source on this gateway (see header).
    contextWindow: 1047576,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 2.8/11.2 per 1K × 1000.
    cny: { input: 2.8, output: 11.2, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-4o",
    name: "gpt-4o",
    // est OpenAI: 128K in / 16K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 16384,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 17.5/70 per 1K × 1000.
    cny: { input: 17.5, output: 70, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-4o-2024-11-20.
    answeredAs: "gpt-4o-2024-11-20",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-4o-2024-11-20",
    name: "gpt-4o-2024-11-20",
    // est OpenAI: 128K in / 16K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 16384,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 17.5/70 per 1K × 1000.
    cny: { input: 17.5, output: 70, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-4o-mini",
    name: "gpt-4o-mini",
    // est OpenAI: 128K in / 16K out — no per-id source on this gateway (see header).
    contextWindow: 128000,
    maxTokens: 16384,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.05/4.2 per 1K × 1000.
    cny: { input: 1.05, output: 4.2, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-4o-mini-2024-07-18.
    answeredAs: "gpt-4o-mini-2024-07-18",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5",
    name: "gpt-5",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 8.75/70 per 1K × 1000.
    cny: { input: 8.75, output: 70, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-5-2025-08-07.
    answeredAs: "gpt-5-2025-08-07",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5-mini",
    name: "gpt-5-mini",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.75/14 per 1K × 1000.
    cny: { input: 1.75, output: 14, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-5-mini-2025-08-07.
    answeredAs: "gpt-5-mini-2025-08-07",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5-nano",
    name: "gpt-5-nano",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.35/2.8 per 1K × 1000.
    cny: { input: 0.35, output: 2.8, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-5-nano-2025-08-07.
    answeredAs: "gpt-5-nano-2025-08-07",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5.1",
    name: "gpt-5.1",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 8.75/70 per 1K × 1000.
    cny: { input: 8.75, output: 70, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-5.1-2025-11-13.
    answeredAs: "gpt-5.1-2025-11-13",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5.1-2025-11-13",
    name: "gpt-5.1-2025-11-13",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 8.75/70 per 1K × 1000.
    cny: { input: 8.75, output: 70, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-5.2",
    name: "gpt-5.2",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 12.25/98 per 1K × 1000.
    cny: { input: 12.25, output: 98, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    measuredNote: "503 on 4/4 probes 2026-12-14 (three in the sweep + one control) — channel appears down, entry kept until it is confirmed dead (C23)",
    freeCatalog: true,
  },
  {
    id: "gpt-5.2-2025-12-11",
    name: "gpt-5.2-2025-12-11",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 12.25/98 per 1K × 1000.
    cny: { input: 12.25, output: 98, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-5.2-pro",
    name: "gpt-5.2-pro",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 147/1176 per 1K × 1000.
    cny: { input: 147, output: 1176, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-5.2-pro-2025-12-11",
    name: "gpt-5.2-pro-2025-12-11",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 147/1176 per 1K × 1000.
    cny: { input: 147, output: 1176, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-5.4",
    name: "gpt-5.4",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 17.5/105 per 1K × 1000.
    cny: { input: 17.5, output: 105, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 35, output: 157.5 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: the echoed `model` was gpt-5.4-2026-03-05.
    answeredAs: "gpt-5.4-2026-03-05",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5.4-2026-03-05",
    name: "gpt-5.4-2026-03-05",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 17.5/105 per 1K × 1000.
    cny: { input: 17.5, output: 105, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-5.4-mini",
    name: "gpt-5.4-mini",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 5.25/31.5 per 1K × 1000.
    cny: { input: 5.25, output: 31.5, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-5.4-mini-2026-03-17.
    answeredAs: "gpt-5.4-mini-2026-03-17",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5.4-mini-2026-03-17",
    name: "gpt-5.4-mini-2026-03-17",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 5.25/31.5 per 1K × 1000.
    cny: { input: 5.25, output: 31.5, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-5.4-nano",
    name: "gpt-5.4-nano",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.4/8.75 per 1K × 1000.
    cny: { input: 1.4, output: 8.75, cacheRead: 0, cacheWrite: 0 },
    // measured 2026-12-14: the echoed `model` was gpt-5.4-nano-2026-03-17.
    answeredAs: "gpt-5.4-nano-2026-03-17",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5.4-nano-2026-03-17",
    name: "gpt-5.4-nano-2026-03-17",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.4/8.75 per 1K × 1000.
    cny: { input: 1.4, output: 8.75, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-5.5",
    name: "gpt-5.5",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 35/210 per 1K × 1000.
    cny: { input: 35, output: 210, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 70, output: 315 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: the echoed `model` was gpt-5.5-2026-04-24.
    answeredAs: "gpt-5.5-2026-04-24",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5.6-luna",
    name: "gpt-5.6-luna",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.4/8.4 per 1K × 1000.
    cny: { input: 1.4, output: 8.4, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 2.8, output: 12.6 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: the echoed `model` was gpt-5.6-luna-2026-07-09.
    answeredAs: "gpt-5.6-luna-2026-07-09",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-5.6-sol",
    name: "gpt-5.6-sol",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 35/210 per 1K × 1000.
    cny: { input: 35, output: 210, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 70, output: 315 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.
    capHonored: false,
    freeCatalog: true,
  },
  {
    id: "gpt-5.6-terra",
    name: "gpt-5.6-terra",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 14/84 per 1K × 1000.
    cny: { input: 14, output: 84, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 28, output: 126 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: the echoed `model` was gpt-5.6-terra-2026-07-09.
    answeredAs: "gpt-5.6-terra-2026-07-09",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-6-astra",
    name: "gpt-6-astra",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 70/350 per 1K × 1000.
    cny: { input: 70, output: 350, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 140, output: 525 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.
    capHonored: false,
    freeCatalog: true,
  },
  {
    id: "gpt-6-luna",
    name: "gpt-6-luna",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.7/3.5 per 1K × 1000.
    cny: { input: 0.7, output: 3.5, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 1.4, output: 5.25 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: the echoed `model` was gpt-6-luna-2026-09-22.
    answeredAs: "gpt-6-luna-2026-09-22",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-6-sol",
    name: "gpt-6-sol",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 14/70 per 1K × 1000.
    cny: { input: 14, output: 70, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 28, output: 105 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.
    capHonored: false,
    freeCatalog: true,
  },
  {
    id: "gpt-6.1-sol",
    name: "gpt-6.1-sol",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 14/70 per 1K × 1000.
    cny: { input: 14, output: 70, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 28, output: 105 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.
    capHonored: false,
    freeCatalog: true,
  },
  {
    id: "gpt-6.1-terra",
    name: "gpt-6.1-terra",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 7/35 per 1K × 1000.
    cny: { input: 7, output: 35, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 14, output: 52.5 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    capHonored: true,
    measuredNote: "billed 4090 prompt tokens for a 1-token prompt: this backend injects a hidden ~4K-token preset prefix (3968 cached)",
    freeCatalog: true,
  },
  {
    id: "gpt-6.2-astra",
    name: "gpt-6.2-astra",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 56/280 per 1K × 1000.
    cny: { input: 56, output: 280, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 112, output: 420 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.
    capHonored: false,
    freeCatalog: true,
  },
  {
    id: "gpt-6.2-sol",
    name: "gpt-6.2-sol",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 14/70 per 1K × 1000.
    cny: { input: 14, output: 70, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 272000, input: 28, output: 105 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.
    capHonored: false,
    freeCatalog: true,
  },
  {
    id: "gpt-oss-120b",
    name: "gpt-oss-120b",
    // est open-weights family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 4.4/17.6 per 1K × 1000.
    cny: { input: 4.4, output: 17.6, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-oss-20b",
    name: "gpt-oss-20b",
    // est open-weights family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.8/3.2 per 1K × 1000.
    cny: { input: 0.8, output: 3.2, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "hy4-preview",
    name: "hy4-preview",
    // est Hunyuan family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 8192,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 6/18 per 1K × 1000.
    cny: { input: 6, output: 18, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "kimi-k3",
    name: "kimi-k3",
    // est Kimi family — no per-id source on this gateway (see header).
    contextWindow: 262144,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 14/70 per 1K × 1000.
    cny: { input: 14, output: 70, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "kimi-k3.1-pro",
    name: "kimi-k3.1-pro",
    // est Kimi family — no per-id source on this gateway (see header).
    contextWindow: 262144,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 9.1/47.6 per 1K × 1000.
    cny: { input: 9.1, output: 47.6, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "minimax-m3",
    name: "minimax-m3",
    // est MiniMax family — no per-id source on this gateway (see header).
    contextWindow: 204800,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 1.6800000000000002/6.720000000000001 per 1K × 1000.
    cny: { input: 1.6800000000000002, output: 6.720000000000001, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "qwen3.5-397b-a17b",
    name: "qwen3.5-397b-a17b",
    // est Qwen family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.8400000000000001/5.04 per 1K × 1000.
    cny: { input: 0.8400000000000001, output: 5.04, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 128000, input: 2.1, output: 12.6 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "qwen3.5-plus",
    name: "qwen3.5-plus",
    // est Qwen family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 0.5599999999999999/3.3600000000000003 per 1K × 1000.
    cny: { input: 0.5599999999999999, output: 3.3600000000000003, cacheRead: 0, cacheWrite: 0 },
    tiers: [
      { inputTokensAbove: 128000, input: 1.4, output: 8.4 },
      { inputTokensAbove: 256000, input: 2.8, output: 16.8 },
    ],
    priceNote: "tiered input pricing; the highest matching band applies to the whole request",
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "qwen3.8-max",
    name: "qwen3.8-max",
    // est Qwen family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 10.8/32.4 per 1K × 1000.
    cny: { input: 10.8, output: 32.4, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "qwen4-max",
    name: "qwen4-max",
    // est Qwen family — no per-id source on this gateway (see header).
    contextWindow: 131072,
    maxTokens: 16384,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: 8/24 per 1K × 1000.
    cny: { input: 8, output: 24, cacheRead: 0, cacheWrite: 0 },
    capHonored: true,
    freeCatalog: false,
  },
  {
    id: "gpt-3.5-turbo",
    name: "gpt-3.5-turbo [→ gpt-4o-mini-2024-07-18]",
    // est OpenAI: 16K in / 4K out — no per-id source on this gateway (see header).
    contextWindow: 16385,
    maxTokens: 4096,
    input: ["text"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: NOT PRICED (zero + note).
    cny: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    priceNote: "not priced by the 2026-12-14 price page — pi shows $0.00 rather than an invented number",
    // measured 2026-12-14: the echoed `model` was gpt-4o-mini-2024-07-18.
    answeredAs: "gpt-4o-mini-2024-07-18",
    capHonored: true,
    freeCatalog: true,
  },
  {
    id: "gpt-6.3-astra",
    name: "gpt-6.3-astra",
    // est 400K-class family (docs price a 272K band boundary) — no per-id source on this gateway (see header).
    contextWindow: 400000,
    maxTokens: 32768,
    input: ["text", "image"],
    thinking: { kind: "none" },
    // CNY/1M from the 2026-12-14 price page: NOT PRICED (zero + note).
    cny: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    priceNote: "not priced by the 2026-12-14 price page — pi shows $0.00 rather than an invented number",
    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.
    capHonored: false,
    freeCatalog: true,
  },
];

export const CATALOG_BY_ID: ReadonlyMap<string, CatalogEntry> = new Map(
  CATALOG.map((entry) => [entry.id, entry]),
);

/**
 * Ids deliberately NOT registered, with the reason. This is the second half of
 * "known = registered ∪ excluded" (C28): without it, a listing refresh re-adds
 * an id we already decided against as if it were new.
 */
export const EXCLUDED_IDS: ReadonlySet<string> = new Set(["gemini-2.5-flash-image-preview","gemini-3.1-flash-image-preview","gpt-4.1-ca","gpt-4.1-mini-ca","gpt-4o-ca","gpt-4o-mini-ca","gpt-5-ca","gpt-5-mini-ca","gpt-5-nano-ca","gpt-5-search-api","gpt-5.2-ca","gpt-5.4-ca","gpt-5.4-mini-ca","gpt-5.4-nano-ca","gpt-5.5-ca","gpt-5.6-luna-ca","gpt-5.6-sol-ca","gpt-5.6-terra-ca","gpt-6-astra-ca","gpt-6-luna-ca","gpt-6-sol-ca","gpt-6.1-sol-ca","gpt-6.2-astra-ca","gpt-6.2-sol-ca","o3","o3-mini","o4-mini","text-embedding-3-small","text-embedding-ada-002","text-embedding-3-large"]);

/**
 * The pattern form of the same decisions, for the discovery overlay: an id the
 * listing does not contain today must never sneak back in under a new suffix.
 */
export const EXCLUDED_PATTERNS: readonly { source: string; reason: string }[] = [
    {
      "source": "(embed|rerank|tts|whisper|transcri|speech|\\baudio\\b|image|nano-banana|seedream|sora|veo|kling|ocr|moderation|guard|vision-ocr)",
      "reason": "non-chat modality (embeddings, TTS/STT, image gen, OCR, rerank)"
    },
    {
      "source": "^gpt-5-search-api$",
      "reason": "search model — billed per search on top of tokens; not a chat model"
    },
    {
      "source": "^o3$|^o3-mini$|^o4-mini$",
      "reason": "o-series: not probed for max_tokens vs max_completion_tokens; the wrong field 400s on real o-series"
    },
    {
      "source": "-ca$",
      "reason": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it"
    }
  ];

/** Why, in one line per id, for the README's "not registered" table. */
export const EXCLUSION_REASONS: Readonly<Record<string, string>> = {
  "gemini-2.5-flash-image-preview": "non-chat modality (regex)",
  "gemini-3.1-flash-image-preview": "non-chat modality (regex)",
  "gpt-4.1-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-4.1-mini-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-4o-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-4o-mini-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5-mini-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5-nano-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5-search-api": "search model — billed per search on top of tokens; not a chat model",
  "gpt-5.2-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5.4-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5.4-mini-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5.4-nano-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5.5-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5.6-luna-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5.6-sol-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-5.6-terra-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-6-astra-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-6-luna-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-6-sol-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-6.1-sol-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-6.2-astra-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "gpt-6.2-sol-ca": "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it",
  "o3": "o-series: not probed for max_tokens vs max_completion_tokens; the wrong field 400s on real o-series",
  "o3-mini": "o-series: not probed for max_tokens vs max_completion_tokens; the wrong field 400s on real o-series",
  "o4-mini": "o-series: not probed for max_tokens vs max_completion_tokens; the wrong field 400s on real o-series",
  "text-embedding-3-small": "non-chat modality (regex, from the live listing)",
  "text-embedding-ada-002": "non-chat modality (regex, from the live listing)",
  "text-embedding-3-large": "non-chat modality (regex, from the live listing)",
};

/** Ids a free key could run on 2026-12-14 (the live listing). */
export const FREE_CATALOG_IDS: readonly string[] = ["deepseek-chat","deepseek-v3.2","deepseek-v4-pro","deepseek-v4.1-flash","deepseek-v4.1-flash-1017","gpt-4.1","gpt-4.1-mini","gpt-4o","gpt-4o-mini","gpt-5","gpt-5-mini","gpt-5-nano","gpt-5.1","gpt-5.2","gpt-5.4","gpt-5.4-mini","gpt-5.4-nano","gpt-5.5","gpt-5.6-luna","gpt-5.6-sol","gpt-5.6-terra","gpt-6-astra","gpt-6-luna","gpt-6-sol","gpt-6.1-sol","gpt-6.1-terra","gpt-6.2-astra","gpt-6.2-sol","gpt-3.5-turbo","gpt-6.3-astra"];

/**
 * No thinking control on this gateway, and no level map: a map next to
 * `reasoning: false` is a claim that contradicts itself (C28). Kept exported so
 * the invariant test can assert "no model declares one".
 */
export const NO_THINKING_MAP: ThinkingLevelMap | undefined = undefined;
