/**
 * Provider assembly.
 *
 * Split out from `index.ts` so this module loads under plain Node (and
 * `node --test`): everything here resolves through pi-ai's *core* entrypoint.
 * The two symbols that do not — `openAIResponsesApi` / `openAICompletionsApi`,
 * which pi's loader serves from the `compat` entrypoint — are injected by
 * `index.ts` instead of imported here.
 */

import {
  createProvider,
  envApiKeyAuth,
  type ApiKeyAuth,
  type ApiKeyCredential,
  type Credential,
  type Model,
  type Provider,
  type ProviderStreams,
} from "@earendil-works/pi-ai";
import { fetchChatAnywhereModels, resolveDiscoveryKey } from "./discovery.ts";
import { fingerprintKey, gatingDisabled, grantsPath, lookupGrantSet } from "./grants.ts";
import {
  API_KEYS_URL,
  BASE_URL_ENV_VAR,
  buildModels,
  DEFAULT_BASE_URL,
  HOST_ENV_VAR,
  PROVIDER_ID,
  PROVIDER_NAME,
  resolveBaseUrl,
  resolveSurface,
  type GatewayApi,
  type HostChoice,
  type Resolved,
} from "./models.ts";

export { API_KEYS_URL };

export const API_KEY_AUTH_NAME = "ChatAnywhere API key";
export const API_KEY_ENV_VAR = "CHATANYWHERE_API_KEY";

type EnvReader = (name: string) => string | undefined;
const processEnv: EnvReader = (name) =>
  typeof process !== "undefined" ? process.env?.[name] : undefined;

/**
 * Trim on both paths. A key pasted with a trailing newline is rejected with the
 * exact same `401 wrong api key` as a revoked key — the message even shows the
 * masked key, so the stray character is invisible (A4).
 */
export function resolveEffectiveKey(
  credential: Credential | undefined,
  env: EnvReader = processEnv,
): string | undefined {
  const stored = credential?.type === "api_key" ? credential.key?.trim() : undefined;
  if (stored) return stored;
  const fromEnv = env(API_KEY_ENV_VAR)?.trim();
  return fromEnv || undefined;
}

/** Status of the zero-inference login probe, as classified on 2026-12-14. */
export type KeyProbeResult = "valid" | "invalid";

/**
 * Classify a key probe. The vendor's own responses, measured:
 *
 *   401 `wrong api key`                      → the credential is rejected
 *   403 `免费API仅可使用免费模型目录中的模型`   → the key was **accepted**; only the id
 *                                              is outside the plan (A24/L52 shape)
 *   200                                       → accepted
 *
 * That makes an id which cannot exist the cheapest credential oracle, and it is
 * pre-inference: the 401/403 both arrive in ~450 ms with no tokens billed
 * (recorded in `research/ledger-2026-12-14.json`). A *free catalogue* key cannot
 * use the plain "empty body" recipe here at all — `{}` answers `500 系统繁忙`,
 * which says nothing about the credential.
 */
export function classifyKeyProbeStatus(status: number): KeyProbeResult | "unknown" {
  if (status === 200) return "valid";
  if (status === 401) return "invalid";
  if (status === 403) return "valid";
  return "unknown";
}

export interface KeyValidation {
  valid: boolean;
  /** The gateway's own words, for the login prompt on failure. */
  detail: string;
}

/**
 * `/login` validation: one POST with an impossible model id and `max_tokens: 1`.
 * Bounded on purpose — if a future gateway accepted the request instead of
 * rejecting it, it would generate at most one token.
 */
export async function validateApiKey(
  key: string,
  baseUrl: string = resolveBaseUrl(),
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<KeyValidation> {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key.trim()}` },
      body: JSON.stringify({
        model: "chatanywhere-key-probe-no-such-model",
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
      }),
      signal: controller.signal,
    });
    const body = await response.text();
    const verdict = classifyKeyProbeStatus(response.status);
    if (verdict === "valid") return { valid: true, detail: `HTTP ${response.status}` };
    if (verdict === "invalid") {
      return { valid: false, detail: `HTTP 401 — ${body.slice(0, 240)}` };
    }
    return { valid: false, detail: `unexpected HTTP ${response.status} — ${body.slice(0, 240)}` };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { valid: false, detail: `could not reach ${url} (${reason})` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Standard stored-key-then-env auth with three ChatAnywhere touches: the key
 * page first, whitespace trimming on both paths, and a zero-inference probe
 * before a bad key is persisted (A3 — a saved bad key fails much later, far from
 * the mistake).
 */
export function chatAnywhereApiKeyAuth(
  baseUrl: string = resolveBaseUrl(),
  fetchImpl?: typeof fetch,
): ApiKeyAuth {
  const base = envApiKeyAuth(API_KEY_AUTH_NAME, [API_KEY_ENV_VAR]);
  return {
    ...base,

    async login(interaction) {
      interaction.signal.throwIfAborted();
      interaction.notify({
        type: "info",
        message:
          "ChatAnywhere keys are created in the web console (free tier: GitHub-bound key, " +
          "weekly points + a daily request cap).",
        links: [{ url: API_KEYS_URL, label: "ChatAnywhere console" }],
      });
      const entered = await interaction.prompt({
        type: "secret",
        message: `${API_KEY_AUTH_NAME} (sk-…)`,
        placeholder: "sk-…",
      });
      interaction.signal.throwIfAborted();
      const key = entered.trim();
      if (!key) throw new Error("No API key entered.");
      if (!key.startsWith("sk-")) {
        // Warn, never reject: rejecting on shape locks users out the day the
        // vendor changes its key format (A6).
        interaction.notify({
          type: "info",
          message: "That does not look like a ChatAnywhere key (expected sk-…). Saving it regardless.",
        });
      }
      const verdict = await validateApiKey(key, baseUrl, fetchImpl ?? fetch);
      if (!verdict.valid) {
        throw new Error(
          `ChatAnywhere rejected that key: ${verdict.detail}. Check the key at ${API_KEYS_URL}.`,
        );
      }
      return { type: "api_key", key };
    },

    async resolve(input) {
      const resolved = await base.resolve(input);
      const key = resolved?.auth.apiKey?.trim();
      if (!resolved || !key) return undefined;
      return { ...resolved, auth: { ...resolved.auth, apiKey: key } };
    },
  };
}

export interface GrantGateOptions {
  baseUrl: string;
  env?: EnvReader;
  grantsFile?: string;
  now?: () => Date;
}

/**
 * Picker filter: hide the ids this key's own listing did not contain.
 *
 * This is the house rule "filter paid models on free tiers" implemented from a
 * *measurement* rather than a guess — and every failure mode fails open:
 * no key, no recorded listing, a listing from another host, an expired record, a
 * corrupt file, or `CHATANYWHERE_GATE=off` all return the full list. Only a
 * fresh, non-empty record filters (C17/C18). Note `credential` is the *stored*
 * credential and is `undefined` for env-only setups, so the effective key is
 * resolved through the same helper discovery uses.
 */
export function gateModelsByGrants<T extends Model<GatewayApi>>(
  models: readonly T[],
  credential: Credential | undefined,
  options: GrantGateOptions,
): readonly T[] {
  const env = options.env ?? processEnv;
  if (gatingDisabled(env)) return models;
  const key = resolveEffectiveKey(credential, env);
  if (!key) return models;
  const record = lookupGrantSet(fingerprintKey(key), options.baseUrl, {
    file: options.grantsFile ?? grantsPath(),
    now: options.now,
  });
  if (!record) return models;
  const allowed = new Set(record.ids);
  return models.filter((model) => allowed.has(model.id));
}

export interface BuildOptions {
  baseUrl?: string;
  surface?: Resolved<GatewayApi>;
  host?: Resolved<HostChoice>;
  fetchImpl?: typeof fetch;
  env?: EnvReader;
  grantsFile?: string;
  /** Set false in tests that must not read the developer's grant cache. */
  applyGrantFilter?: boolean;
}

/**
 * Build the `chatanywhere` provider.
 *
 * `models` is the curated baseline (83 chat ids, 30 of them in the free
 * catalogue), always present and never network-dependent. `fetchModels` layers
 * live discovery on top: pi merges the overlay per id, persists it through its
 * own `ModelsStore` and restores it offline, so a model the vendor adds shows up
 * without a plugin release while a failed listing degrades to the baseline.
 *
 * Exactly **one** surface is registered — the active one — because the support
 * matrix measured on 2026-12-14 is uniform (both surfaces served every probed
 * chat id). A model therefore cannot point at an adapter that was never
 * constructed, and the picker shows one row per id instead of two.
 */
export function buildChatAnywhereProvider(
  api: ProviderStreams,
  options: BuildOptions = {},
): Provider<GatewayApi> {
  const env = options.env ?? processEnv;
  const baseUrl = options.baseUrl ?? resolveBaseUrl(env);
  const surface = options.surface ?? resolveSurface(env);
  const applyGrantFilter = options.applyGrantFilter ?? true;

  return createProvider<GatewayApi>({
    id: PROVIDER_ID,
    name: PROVIDER_NAME,
    baseUrl,
    auth: { apiKey: chatAnywhereApiKeyAuth(baseUrl, options.fetchImpl) },
    models: buildModels(baseUrl, undefined, surface.value),
    fetchModels: (context) =>
      fetchChatAnywhereModels(baseUrl, context, {
        env,
        fetchImpl: options.fetchImpl,
        grantsFile: options.grantsFile,
      }),
    ...(applyGrantFilter
      ? {
          filterModels: (models, credential) =>
            gateModelsByGrants(models, credential, {
              baseUrl,
              env,
              grantsFile: options.grantsFile,
            }),
        }
      : {}),
    api: { [surface.value]: api } as Partial<Record<GatewayApi, ProviderStreams>>,
  });
}

/** Re-exported for `index.ts`'s warning path and for tests. */
export { BASE_URL_ENV_VAR, HOST_ENV_VAR };

/** Narrowing helper so tests can read a built provider's models. */
export function providerModelIds(provider: Provider<GatewayApi>): string[] {
  return provider.getModels().map((model) => model.id);
}

/** Convenience for the entry test: the provider's registered surface. */
export function providerSurface(provider: Provider<GatewayApi>): GatewayApi | undefined {
  return (provider.getModels()[0] as Model<GatewayApi> | undefined)?.api;
}

export type { ApiKeyCredential };
