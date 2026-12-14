/**
 * Catalog → pi `Model` conversion, plus the gateway-wide decisions that are not
 * catalog data (host, surface, currency rate).
 *
 * Three things pi cannot infer for ChatAnywhere:
 *
 *  1. Currency. The account is billed in Chinese yuan (the docs call the unit
 *     "CA币：元"), while pi's `ModelCost` is USD per million and has no currency
 *     field. The catalog keeps CNY; conversion happens here at a documented,
 *     overridable rate.
 *
 *  2. Wire surface. This gateway serves both `/v1/chat/completions` and
 *     `/v1/responses` (measured 2026-12-14: every probed chat id answered on
 *     both, with tools, streaming and usage working on both). The house
 *     priority is Responses first, chat as the floor — and because the support
 *     matrix is *uniform*, one env switch (`CHATANYWHERE_SURFACE`) selects the
 *     surface for the whole catalog instead of pinning it per model.
 *
 *  3. Thinking. There is no usable thinking control here (see catalog.ts
 *     header): every model publishes `reasoning: false` and **no**
 *     `thinkingLevelMap`. `supportsReasoningEffort: false` is pinned as
 *     defense-in-depth because sending the field to a non-reasoning id is a
 *     reproducible HTTP 503, not a silent no-op.
 */

import type {
  Model,
  ModelCost,
  ModelInputModality,
  OpenAICompletionsCompat,
  OpenAIResponsesCompat,
} from "@earendil-works/pi-ai";
import { CATALOG, DEFAULT_CNY_PER_USD, type CatalogEntry, type CnyPrice, type CnyTier, type GatewayApi } from "./catalog.ts";

export type { GatewayApi } from "./catalog.ts";
export { API_KEYS_URL, DOCS_URL, EXCLUDED_IDS, EXCLUDED_PATTERNS, FREE_CATALOG_IDS } from "./catalog.ts";

export const PROVIDER_ID = "chatanywhere";
export const PROVIDER_NAME = "ChatAnywhere";

/**
 * Base URLs. Both are the vendor's own documented entrypoints; `/v1` is part of
 * the base because the OpenAI-compatible routes hang off it.
 *
 * The default is `.org` — the vendor's "abroad" host — and *not* `.tech`,
 * because on 2026-12-14 the `.tech` host answered this machine's exit with
 * `401 请求客户端IP已被封禁` ("requesting client IP banned, do not use a proxy or a
 * shared server") for every request while `.org` served the same key normally.
 * pi is routinely run from servers, containers and CI, so the host whose answer
 * does not depend on the exit is the honest default; `CHATANYWHERE_HOST=tech`
 * (or a full `CHATANYWHERE_BASE_URL`) switches it.
 */
export const HOSTS = {
  org: "https://api.chatanywhere.org/v1",
  tech: "https://api.chatanywhere.tech/v1",
} as const;

export type HostChoice = keyof typeof HOSTS;
export const DEFAULT_HOST: HostChoice = "org";
export const DEFAULT_BASE_URL = HOSTS[DEFAULT_HOST];

export const BASE_URL_ENV_VAR = "CHATANYWHERE_BASE_URL";
export const HOST_ENV_VAR = "CHATANYWHERE_HOST";
export const SURFACE_ENV_VAR = "CHATANYWHERE_SURFACE";
export const CNY_RATE_ENV_VAR = "CHATANYWHERE_CNY_PER_USD";

type EnvReader = (name: string) => string | undefined;

export const processEnv: EnvReader = (name) =>
  typeof process !== "undefined" ? process.env?.[name] : undefined;

/**
 * A resolver result carries *both* the value and what the user asked for, so a
 * typo cannot be swallowed silently (pitfalls P52: `CHATANYWHERE_SURFACE=chatx`
 * falling back to the other surface with no message is a billing-relevant
 * change, not a cosmetic one).
 */
export interface Resolved<T> {
  value: T;
  requested?: string;
  recognized: boolean;
}

/** Resolve the host choice (`tech` | `org`). */
export function resolveHost(env: EnvReader = processEnv): Resolved<HostChoice> {
  const requested = env(HOST_ENV_VAR)?.trim().toLowerCase();
  if (!requested) return { value: DEFAULT_HOST, recognized: true };
  if (requested === "tech" || requested === "org") return { value: requested, requested, recognized: true };
  return { value: DEFAULT_HOST, requested, recognized: false };
}

/** Effective base URL: an explicit URL wins over the host switch. */
export function resolveBaseUrl(env: EnvReader = processEnv): string {
  const explicit = env(BASE_URL_ENV_VAR)?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  return HOSTS[resolveHost(env).value];
}

/**
 * Resolve the wire surface. Accepted values: `responses` (default, house
 * priority) and `chat` (floor). Anything else falls back to the default *and*
 * reports `recognized: false` so `index.ts` can warn once from `session_start`.
 */
export function resolveSurface(env: EnvReader = processEnv): Resolved<GatewayApi> {
  const requested = env(SURFACE_ENV_VAR)?.trim().toLowerCase();
  if (!requested) return { value: "openai-responses", recognized: true };
  if (requested === "responses") return { value: "openai-responses", requested, recognized: true };
  if (requested === "chat" || requested === "completions") {
    return { value: "openai-completions", requested, recognized: true };
  }
  return { value: "openai-responses", requested, recognized: false };
}

/** CNY per 1 USD — one shared, dated house rate across every CNY-billed plugin. */
export function cnyPerUsd(env: EnvReader = processEnv): number {
  const raw = env(CNY_RATE_ENV_VAR);
  const parsed = raw === undefined ? Number.NaN : Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CNY_PER_USD;
}

/** Precision so a sub-cent CNY rate stays non-zero after conversion. */
const USD_DECIMALS = 1e6;

export function cnyToUsd(cny: number, rate: number): number {
  return Math.round((cny / rate) * USD_DECIMALS) / USD_DECIMALS;
}

function convertTier(tier: CnyTier, rate: number): ModelCost & { inputTokensAbove: number } {
  return {
    inputTokensAbove: tier.inputTokensAbove,
    input: cnyToUsd(tier.input, rate),
    output: cnyToUsd(tier.output, rate),
    // No cache-hit/cache-write column is published for this gateway.
    cacheRead: 0,
    cacheWrite: 0,
  };
}

function toCost(cny: CnyPrice, tiers: readonly CnyTier[] | undefined, rate: number): ModelCost {
  const cost: ModelCost = {
    input: cnyToUsd(cny.input, rate),
    output: cnyToUsd(cny.output, rate),
    cacheRead: cnyToUsd(cny.cacheRead, rate),
    cacheWrite: cnyToUsd(cny.cacheWrite, rate),
  };
  if (tiers?.length) cost.tiers = tiers.map((tier) => convertTier(tier, rate));
  return cost;
}

/**
 * Chat-completions compat for this gateway. Auto-detection (pi 1.10.0) treats an
 * unknown OpenAI host as vanilla OpenAI, which is wrong here in five places:
 *
 *  - maxTokensField `max_completion_tokens` → pin `max_tokens`. Both fields are
 *    honoured by this gateway (measured: a cap of 2 produced exactly 2 tokens
 *    through either field), but `max_tokens` is the field the vendor documents,
 *    so it is the one we send.
 *  - supportsReasoningEffort true → pin **false**. With `reasoning: false` pi
 *    would not send it anyway; the flag is the second lock on a door that 503s:
 *    `reasoning_effort` on a non-reasoning id is a reproducible
 *    `503 模型无返回结果` (measured twice, 2026-12-14).
 *  - supportsStore true → false: there is no `store` field on this route and
 *    nothing to gain from sending one.
 *  - supportsDeveloperRole: OpenAI-only upstreams accept `developer`, but every
 *    host accepts `system`; pi 1.10 already defaults this to false off
 *    api.openai.com. Pinned so a future default flip cannot change the bytes.
 *  - supportsLongCacheRetention true → false: `prompt_cache_retention` is not
 *    documented, and the default is `true` — sending an unprobed field to a
 *    relay is how a request starts 400ing after a host bump (S31).
 *
 * `supportsUsageInStreaming` and `supportsFinishReason` are true because they
 * were measured (a usage chunk with `data: {"choices":[],"usage":…}` and
 * `finish_reason` both arrive); disabling them would break token accounting.
 * `supportsStrictMode` stays false: a strict tool schema was accepted (200) on
 * both surfaces, but "accepted" is not "honoured", and pi's own `read` tool
 * declares `strict: "prefer"` — sending non-strict bytes is the conservative
 * choice for a relay.
 */
export const CHAT_COMPAT: OpenAICompletionsCompat = {
  maxTokensField: "max_tokens",
  thinkingFormat: "openai",
  supportsReasoningEffort: false,
  supportsDeveloperRole: false,
  supportsStore: false,
  supportsLongCacheRetention: false,
  supportsStrictMode: false,
  supportsUsageInStreaming: true,
  supportsFinishReason: true,
  requiresToolResultName: false,
  requiresAssistantAfterToolResult: false,
  requiresThinkingAsText: false,
  supportsOpenAIGrammarTools: false,
};

/**
 * Responses compat. pi's Responses adapter emits two fields **no flag can
 * suppress** — `store: false` and `prompt_cache_key` (from the session id) — and
 * both were sent to the live route on 2026-12-14 and accepted, so no payload
 * hook is needed (and `test/entry.test.ts` asserts that none is registered).
 * The rest is pinned for the same reasons as the chat block, plus:
 *  - `supportsMaxOutputTokens`: the route honours `max_output_tokens`
 *    (measured: 16 → 3 output tokens on the liveness call), so pi may set it.
 *  - `supportsToolSearch: false`: a relay that accepts and ignores tool-search
 *    items would silently lose tools announced mid-conversation (T15).
 */
export const RESPONSES_COMPAT: OpenAIResponsesCompat = {
  supportsDeveloperRole: false,
  supportsLongCacheRetention: false,
  supportsStrictMode: false,
  supportsMaxOutputTokens: true,
  supportsToolSearch: false,
  supportsOpenAIGrammarTools: false,
};

/** Shared fields, one source of truth for both surfaces (no drift). */
function sharedFields(entry: CatalogEntry, baseUrl: string, rate: number) {
  const input: ModelInputModality[] = [...entry.input];
  return {
    id: entry.id,
    name: entry.name,
    provider: PROVIDER_ID,
    baseUrl,
    input,
    cost: toCost(entry.cny, entry.tiers, rate),
    contextWindow: entry.contextWindow,
    maxTokens: entry.maxTokens,
    // No thinking control on this gateway, and no level map next to a false
    // claim (C28). pi still renders `reasoning_content` when the upstream
    // sends it — the map is about the *request*, not the display (T27).
    reasoning: false,
  } as const;
}

export function entryToModel(
  entry: CatalogEntry,
  baseUrl: string,
  rate: number,
  api: GatewayApi,
): Model<GatewayApi> {
  const shared = sharedFields(entry, baseUrl, rate);
  if (api === "openai-completions") {
    const model: Model<"openai-completions"> = {
      ...shared,
      api: "openai-completions",
      compat: { ...CHAT_COMPAT },
    };
    return model;
  }
  const model: Model<"openai-responses"> = {
    ...shared,
    api: "openai-responses",
    compat: { ...RESPONSES_COMPAT },
  };
  return model;
}

export function buildModels(
  baseUrl: string,
  rate: number = cnyPerUsd(),
  api: GatewayApi = resolveSurface().value,
): Model<GatewayApi>[] {
  return CATALOG.map((entry) => entryToModel(entry, baseUrl, rate, api));
}

// ------------------------------------------------------------ family guesses
/**
 * Conservative shape for an id this build has never seen — a future model
 * surfaced by `GET /v1/models`, which is exactly how the free catalogue grew
 * from 30 to 42 ids in a sibling build. Cost stays zero so pi reports $0.00
 * instead of an invented number, and the window is small enough that compaction
 * fires early.
 *
 * These ladders are the *overlay's* copy of the catalog generator's family
 * table; `test/models.test.ts` asserts they agree for every generated id, which
 * is what keeps the two from drifting without a shared module.
 */
export const UNKNOWN_MODEL_DEFAULTS = {
  contextWindow: 32_768,
  maxTokens: 4_096,
} as const;

const IMAGE_FAMILY_RE = /^(gpt-4o|gpt-4\.1|gpt-5|gpt-6|claude-|gemini-)/;

export function guessContextWindow(id: string): number {
  if (/^gpt-4o-mini(-\d{4}-\d{2}-\d{2})?$|^gpt-4o(-\d{4}-\d{2}-\d{2})?$/.test(id)) return 128_000;
  if (/^gpt-4\.1/.test(id)) return 1_047_576;
  if (/^gpt-3\.5-turbo/.test(id)) return 16_385;
  if (/^gpt-oss-/.test(id)) return 131_072;
  if (/^gpt-5|^gpt-6/.test(id)) return 400_000;
  if (/^deepseek-/.test(id)) return 128_000;
  if (/^claude-/.test(id)) return 200_000;
  if (/^gemini-/.test(id)) return 1_000_000;
  if (/^qwen/.test(id)) return 131_072;
  if (/^glm-/.test(id)) return 131_072;
  if (/^kimi-/.test(id)) return 262_144;
  if (/^minimax-/.test(id)) return 204_800;
  if (/^hy4/.test(id)) return 131_072;
  return UNKNOWN_MODEL_DEFAULTS.contextWindow;
}

export function guessMaxTokens(id: string): number {
  if (/^gpt-4o/.test(id)) return 16_384;
  if (/^gpt-4\.1/.test(id)) return 32_768;
  if (/^gpt-3\.5-turbo/.test(id)) return 4_096;
  if (/^gpt-oss-/.test(id)) return 16_384;
  if (/^gpt-5|^gpt-6/.test(id)) return 32_768;
  if (/^deepseek-/.test(id)) return 8_192;
  if (/^claude-/.test(id)) return 32_000;
  if (/^gemini-/.test(id)) return 32_768;
  if (/^qwen|^glm-|^kimi-|^minimax-/.test(id)) return 16_384;
  if (/^hy4/.test(id)) return 8_192;
  return UNKNOWN_MODEL_DEFAULTS.maxTokens;
}

export function guessInput(id: string): ModelInputModality[] {
  return IMAGE_FAMILY_RE.test(id) ? ["text", "image"] : ["text"];
}

/** Build a pi `Model` for an id the curated catalog does not know. */
export function unknownModelToModel(
  id: string,
  baseUrl: string,
  api: GatewayApi = resolveSurface().value,
): Model<GatewayApi> {
  const entry: CatalogEntry = {
    id,
    name: id,
    contextWindow: guessContextWindow(id),
    maxTokens: guessMaxTokens(id),
    input: guessInput(id) as ("text" | "image")[],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    priceNote: "discovered id — no published price in this build",
    capHonored: true,
    freeCatalog: false,
  };
  return entryToModel(entry, baseUrl, DEFAULT_CNY_PER_USD, api);
}
