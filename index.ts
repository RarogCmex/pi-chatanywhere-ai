/**
 * ChatAnywhere provider for pi.
 *
 * Registers `chatanywhere` as a first-class pi-ai provider: an 83-id curated
 * catalog (CNY → USD pricing, 15 ids with the vendor's tier bands), `/login`
 * with a zero-inference key probe, a live `/v1/models` overlay that also feeds
 * the free-tier picker filter, and four actionable error rewrites (banned exit,
 * bad key, plan gate, wrong base URL, wrong interface).
 *
 * What this build deliberately does NOT do — each absence is a measured result,
 * asserted in the test suite so adding it later is a deliberate act:
 *
 *  - **No `before_provider_request` hook.** Every shape pi 1.10.0 sends was
 *    accepted by both wire surfaces on 2026-12-14, including the two Responses
 *    fields no compat flag can suppress (`store: false`, `prompt_cache_key`) and
 *    a strict tool schema. `test/entry.test.ts` asserts no hook is registered and
 *    `test/wire-format.test.ts` pins the bytes.
 *  - **No overflow normalizer.** This gateway answers an oversized request with
 *    the same generic `503 模型无返回结果…` it uses for a busy upstream, so
 *    tagging it `context_length_exceeded` would compact healthy sessions (S2).
 *  - **No thinking control** (see catalog.ts): every model is `reasoning: false`
 *    with no level map, and the wire test proves no thinking field is ever sent.
 *  - **No transport/undici layer**: connect errors are not the failure mode here
 *    (a wrong host answers 401 in ~700 ms), and nothing needs retrying below pi.
 *
 * pi 1.10.0 boundaries: the two hooks below (`message_end`, `turn_end`) use the
 * same contracts the sibling plugins verify on this host; `ctx.hasUI` gates the
 * persistent entry so `pi -p` still prints the error bubble (P23).
 */

// NOTE on this import: pi's extension loader aliases the bare
// "@earendil-works/pi-ai" specifier to pi-ai's `compat` entrypoint, a strict
// superset of the core one that re-exports the protocol adapters. Subpaths other
// than /compat, /oauth and /providers/all are NOT aliased, and `tsc` needs the
// `paths` block in tsconfig.json to see the same module pi does. This is the only
// pi-runtime-coupled import in the package; everything else lives in modules
// plain Node can load, which is what makes the offline suite possible.
import { openAICompletionsApi, openAIResponsesApi } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { classifyError, persistentHelp, rewriteError } from "./errors.ts";
import { HOST_ENV_VAR, PROVIDER_ID, resolveHost, resolveSurface, SURFACE_ENV_VAR } from "./models.ts";
import { buildChatAnywhereProvider } from "./provider.ts";

/**
 * Discovery cadence. pi's registration-time refresh runs with `allowNetwork:
 * false`, so a *new* id from the listing only appears once something asks for a
 * networked refresh — and the picker filter's grant cache is written by that same
 * `fetchModels`. One bounded kick per interactive session fills both; four hours
 * between attempts keeps a failing gateway from being hammered, and the attempt
 * stamp is set *before* the await so a burst of events cannot retrigger it
 * (pitfalls P14).
 */
const DISCOVERY_COOLDOWN_MS = 4 * 60 * 60 * 1000;
let lastDiscoveryKick = 0;

/** Duplicate-install guard: two copies load, the last registration wins, silently. */
const LOADED = Symbol.for("pi-chatanywhere-ai.loaded");
const DUPLICATE_GUARD_ENV = "CHATANYWHERE_ALLOW_DUPLICATE";
const OWN_PATH = new URL("./index.ts", import.meta.url).pathname;

interface TurnEndMessage {
  role?: string;
  stopReason?: string;
  provider?: string;
  errorMessage?: string;
}

/**
 * Warn once per session about a capability switch whose value was not
 * recognized (P52). There is no notify at registration time — `pi` exposes only
 * methods, and `ctx.ui.notify` lives on the handler context — so this rides
 * `session_start` and stays silent in print/json mode.
 */
function warnAboutSwitches(ctx: ExtensionContext): void {
  if (!ctx.hasUI) return;
  const messages: string[] = [];
  const surface = resolveSurface();
  if (surface.requested !== undefined && !surface.recognized) {
    messages.push(
      `chatanywhere: ${SURFACE_ENV_VAR}=${surface.requested} is not a surface I know — using ` +
        `"responses". Accepted values: "responses" (default) or "chat".`,
    );
  }
  const host = resolveHost();
  if (host.requested !== undefined && !host.recognized) {
    messages.push(
      `chatanywhere: ${HOST_ENV_VAR}=${host.requested} is not a host I know — using "org". ` +
        `Accepted values: "org" (default) or "tech".`,
    );
  }
  for (const message of messages) ctx.ui.notify(message, "warning");
}

export default function chatAnywhereExtension(pi: ExtensionAPI): void {
  // Two copies of one plugin both load and the last registration wins, silently
  // (pi dedupes by package identity, so a local path and an npm copy are
  // distinct). The observed symptom in a sibling repo was answers truncated at
  // 1024 tokens from an unrelated session (P28). Fatal on purpose — but with an
  // escape hatch, and only when the *paths* differ, so a reload of the same copy
  // is fine.
  const previous = (globalThis as Record<symbol, unknown>)[LOADED] as string | undefined;
  if (previous && previous !== OWN_PATH && process.env[DUPLICATE_GUARD_ENV] !== "1") {
    throw new Error(
      `chatanywhere is loaded twice (${previous} and ${OWN_PATH}). Two copies register the same ` +
        "provider id and the last one wins silently, which is how a stale catalog ends up changing " +
        "costs and behaviour mid-session. Remove one with `pi remove <package>` (or set " +
        `${DUPLICATE_GUARD_ENV}=1 to bypass).`,
    );
  }
  (globalThis as Record<symbol, unknown>)[LOADED] = OWN_PATH;

  const surface = resolveSurface();
  const streams = surface.value === "openai-responses" ? openAIResponsesApi() : openAICompletionsApi();
  pi.registerProvider(buildChatAnywhereProvider(streams, { surface }));

  pi.on("session_start", (_event, ctx) => {
    warnAboutSwitches(ctx);
    // Print/json mode has no picker to filter and must not gain startup latency.
    if (!ctx.hasUI) return;
    const registry = ctx.modelRegistry;
    if (typeof registry?.refresh !== "function") return;
    if (Date.now() - lastDiscoveryKick < DISCOVERY_COOLDOWN_MS) return;
    lastDiscoveryKick = Date.now();
    void registry.refresh({ allowNetwork: true, providers: [PROVIDER_ID] }).catch(() => {
      // A failed refresh degrades to the curated baseline; never break a session.
    });
  });

  // Rewrite the error bubble so the human reads a cause and an action. Guarded on
  // the *message's* provider (not `ctx.model`, which can be stale) and on the
  // assistant error stop reason; `rewriteError` is idempotent, so a re-emit is a
  // no-op, and it classifies from the preserved original text — which is what
  // keeps `turn_end` (which sees this very rewrite, P51) working.
  pi.on("message_end", (event) => {
    const message = event.message as TurnEndMessage & { role: string };
    if (message.role !== "assistant") return;
    if (message.stopReason !== "error") return;
    if (message.provider !== PROVIDER_ID) return;
    const rewritten = rewriteError(message.errorMessage ?? "");
    if (!rewritten) return;
    return { message: { ...event.message, errorMessage: rewritten.message } };
  });

  // Persistent help entry, TUI only. `pi -p` reads the last message and needs
  // `role === "assistant"`, so an entry appended after an errored message makes
  // print mode print nothing at all (P23) — hence the `ctx.hasUI` gate. Deduped
  // per error kind via a `customType` sentinel because `turn_end` can re-fire.
  pi.on("turn_end", (event, ctx) => {
    if (!ctx.hasUI) return;
    if (event.outcome !== "error") return;
    const message = event.message as TurnEndMessage;
    if (message.provider !== PROVIDER_ID) return;
    const kind = classifyError(message.errorMessage ?? "");
    if (!kind) return;
    const help = persistentHelp(kind);
    if (!help) return;
    const customType = `chatanywhere-help-${kind}`;
    const entries = event.entries ?? [];
    if (entries.some((entry) => (entry as { customType?: string }).customType === customType)) return;
    return {
      entries: [...entries, { type: "custom_message", customType, content: help, display: true }],
    };
  });
}
