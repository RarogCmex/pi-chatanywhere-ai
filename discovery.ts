/**
 * Live model discovery — the dynamic half of a semi-dynamic catalog.
 *
 * `GET /v1/models` answers the **per-key** catalogue: for a free key it returns
 * exactly the ids that key may run (30 chat ids + 3 embedding ids on
 * 2026-12-14), which is why the same call is both the discovery overlay and the
 * grant oracle for the picker filter. Verified with a real key and archived at
 * `research/models-2026-12-14.json`.
 *
 * The overlay is **additive and unknowns-only**: known ids keep their curated
 * prices/caps (a live listing does not reprice anything, and re-emitting them
 * would freeze yesterday's numbers over a curated fix — C10), a failed or empty
 * listing leaves the baseline untouched instead of emptying the picker (C30), and
 * an id we deliberately excluded is not re-added (C28).
 */

import type { Model, RefreshModelsContext } from "@earendil-works/pi-ai";
import { CATALOG_BY_ID, EXCLUDED_IDS, EXCLUDED_PATTERNS, type GatewayApi } from "./catalog.ts";
import { fingerprintKey, grantsPath, recordGrantSet } from "./grants.ts";
import { resolveSurface, unknownModelToModel } from "./models.ts";

/** `GET /v1/models` body: {"object":"list","data":[{"id":"gpt-4o-mini",…}]}. */
interface ModelsResponse {
  object?: string;
  data?: { id?: unknown }[];
}

/** Ids we decided against, by pattern (modality regex + explicit decisions). */
export function isExcludedId(id: string): boolean {
  if (EXCLUDED_IDS.has(id)) return true;
  return EXCLUDED_PATTERNS.some(({ source }) => new RegExp(source, "i").test(id));
}

/**
 * Pull chat model ids out of a `/v1/models` body. Pure, so the whole overlay is
 * testable offline against the archived listing.
 */
export function parseModelIds(payload: unknown): string[] {
  if (typeof payload !== "object" || payload === null) return [];
  const data = (payload as ModelsResponse).data;
  if (!Array.isArray(data)) return [];
  const ids: string[] = [];
  for (const entry of data) {
    if (typeof entry !== "object" || entry === null) continue;
    const id = (entry as { id?: unknown }).id;
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (!trimmed) continue;
    if (isExcludedId(trimmed)) continue;
    ids.push(trimmed);
  }
  return [...new Set(ids)];
}

/**
 * Overlay for discovered ids the catalog does not know. Known ids are skipped so
 * a plugin update to curated prices/caps wins without waiting for a refresh.
 */
export function buildOverlay(
  ids: readonly string[],
  baseUrl: string,
  api: GatewayApi,
  known: ReadonlySet<string> = new Set(CATALOG_BY_ID.keys()),
): Model<GatewayApi>[] {
  return ids
    .filter((id) => !known.has(id) && !isExcludedId(id))
    .map((id) => unknownModelToModel(id, baseUrl, api));
}

/** A key for the listing: pi may hand one over, otherwise the env var. */
export function resolveDiscoveryKey(
  credential: unknown,
  env: (name: string) => string | undefined = (n) => process.env?.[n],
): string | undefined {
  // pi's `Credential` is `{ type: "api_key", key? }` (pi-ai auth/types.d.ts:15).
  const fromCredential =
    typeof credential === "object" && credential !== null
      ? (credential as { key?: unknown }).key
      : undefined;
  if (typeof fromCredential === "string" && fromCredential.trim()) return fromCredential.trim();
  const fromEnv = env("CHATANYWHERE_API_KEY")?.trim();
  return fromEnv || undefined;
}

export interface DiscoveryOptions {
  timeoutMs?: number;
  /** Test injectables. */
  fetchImpl?: typeof fetch;
  env?: (name: string) => string | undefined;
  grantsFile?: string;
  now?: () => Date;
}

/**
 * `fetchModels` implementation. Never throws: returning `[]` leaves the curated
 * baseline (and any previously persisted overlay) untouched, so an offline start
 * degrades to "static catalog" instead of "broken provider".
 *
 * `allowNetwork: false` — which is what pi passes for the refresh that
 * registration itself triggers — short-circuits before any socket is opened.
 */
export async function fetchChatAnywhereModels(
  baseUrl: string,
  context: RefreshModelsContext,
  options: DiscoveryOptions = {},
): Promise<Model<GatewayApi>[]> {
  if (!context.allowNetwork || context.signal.aborted) return [];

  const env = options.env ?? ((n: string) => process.env?.[n]);
  const key = resolveDiscoveryKey(context.credential, env);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8_000);
  const onAbort = () => controller.abort();
  context.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const url = `${baseUrl.replace(/\/+$/, "")}/models`;
    const doFetch = options.fetchImpl ?? fetch;
    const response = await doFetch(url, {
      signal: controller.signal,
      headers: key ? { authorization: `Bearer ${key}` } : undefined,
    });
    if (!response.ok) return [];
    const ids = parseModelIds(await response.json());
    if (!ids.length) return [];
    // The listing is authoritative for *this key*: remember it so the (sync)
    // picker filter knows what the account may actually run.
    if (key) {
      recordGrantSet(fingerprintKey(key), ids, baseUrl, {
        file: options.grantsFile ?? grantsPath(),
        now: options.now,
      });
    }
    return buildOverlay(ids, baseUrl, resolveSurface(env).value);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    context.signal.removeEventListener("abort", onAbort);
  }
}
