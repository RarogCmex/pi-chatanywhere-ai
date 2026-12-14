/**
 * Error-message rewrites for the ChatAnywhere gateway.
 *
 * Every matcher below is derived from a **recorded** response body (archived
 * verbatim in `research/ledger-2026-12-14.json` / `ledger2-2026-12-14.json`,
 * probed 2026-12-14), never from an imagined dialect. pi-ai flattens an
 * OpenAI-shaped error to `<status>: <inner error json>`, so each match runs
 * against a string that already carries the status *and* the vendor's own
 * sentence.
 *
 * Design rules, each earned somewhere in the house history:
 *
 *  - **Prefix, never replace.** pi retries by matching *text* (`429|500|502|503|…`
 *    and wording like `rate.?limit`), so a rewrite that drops the status token
 *    silently changes retryability (pitfalls S33). Every rewrite below appends
 *    `Original message: …` and keeps the raw text, which also keeps the vendor's
 *    masked key / request hint available for support.
 *  - **Classify from the quoted original, so `turn_end` still works.** pi applies
 *    a `message_end` replacement *in place* on the message agent-core stored, so
 *    the later hook sees the rewritten text (P51). Matching on the preserved
 *    original makes classification order-independent instead of fragile.
 *  - **No overflow normalization — deliberately.** This gateway does not speak an
 *    overflow dialect: an oversized `max_tokens` and a non-reasoning id given a
 *    reasoning field both come back as the same generic
 *    `503 模型无返回结果，可能是内容违规、输入过长、输入格式有误或负载较高`, which names
 *    four different causes and no ceiling. Tagging that sentence as
 *    `context_length_exceeded` would compact healthy sessions every time the
 *    gateway was merely busy (the S2 failure) — while a *real* upstream
 *    `context_length_exceeded` already matches pi's own pattern. So the correct
 *    amount of overflow code here is none, and
 *    `test/errors.test.ts` asserts the recorded 503 does not trigger `isContextOverflow`
 *    before or after our rewrite.
 *  - **No 403 balance rewrite.** The vendor documents "403 = 余额不足", but no
 *    balance 403 was observable on a funded free key, so its exact body is
 *    unknown. The one 403 this build measured is the free-catalogue gate, which
 *    is unmistakable; a generic 403 is left exactly as pi produced it rather
 *    than being guessed at.
 */

import { API_KEYS_URL, DOCS_URL, HOSTS, PROVIDER_ID, PROVIDER_NAME } from "./models.ts";

/** Marker every rewrite starts with; also the idempotence guard. */
export const REWRITE_PREFIX = `${PROVIDER_NAME}: `;

/** Never treat a throttle as anything but a throttle. */
const RATE_LIMIT_RE = /rate.?limit|too many requests|(?<![a-z0-9])(?:429)(?![a-z0-9])|RPM|TPM|RPD|quota/i;

/**
 * Bad / missing key. Measured body (401, archived):
 * `{"message":"ApiKey错误(当前请求使用的ApiKey: sk-de****000)。wrong api key【…】",
 *   "type":"chatanywhere_error","code":"401 UNAUTHORIZED"}`
 */
const AUTH_FAILURE_RE = /wrong api key|ApiKey错误|API ?key错误/i;

/**
 * The exit is banned, not the key. Measured body (401, archived):
 * `{"message":"请求客户端IP已被封禁，请勿使用代理或公用服务器访问本服务。(当前请求使用的ApiKey: sk-tq****yfe)…"}`
 * The same key and body answered HTTP 200 on the other host in the same minute.
 */
const IP_BANNED_RE = /请求客户端\s*IP\s*已被封禁|IP\s*已被封禁|client IP.{0,20}banned/i;

/**
 * Free-tier plan gate. Measured body (403, archived, on both wire surfaces, for
 * a paid id *and* for an id that cannot exist — so it is an entitlement verdict,
 * never a "model does not exist" fact, pitfalls A24/L52):
 * `{"message":"免费API仅可使用免费模型目录中的模型，请通过 /models 接口查看当前可用模型。…"}`
 */
const PLAN_GATE_RE = /免费\s*API\s*仅可使用免费模型目录|Free API keys may only use models in the free model catalog/i;

/** Wrong base URL: the route itself is absent. Measured (404, archived). */
const ROUTE_MISSING_RE = /接口不存在|URL\s*路径配置有误|check the URL path|path is incorrect/i;

/** The route exists but not for that model (e.g. an OpenAI id on /v1/messages). */
const MODEL_NOT_ON_INTERFACE_RE = /该接口接口暂不支持该模型调用|The interface does not currently support this model/i;

/**
 * The gateway's catch-all upstream failure. Measured (503, archived): returned
 * for an oversized `max_tokens`, for a non-reasoning id given `reasoning_effort`,
 * and for plain upstream wobble — one sentence, four causes, no ceiling.
 */
const NO_RESPONSE_RE = /模型无返回结果|No response, please try again/i;

export type ErrorKind = "auth" | "ip-banned" | "plan-gate" | "route" | "interface";

/** Classify a (raw or already-rewritten) pi error message. */
export function classifyError(errorMessage: string): ErrorKind | undefined {
  if (!errorMessage) return undefined;
  // A throttle can never be reclassified into a credential/billing claim.
  if (RATE_LIMIT_RE.test(errorMessage) && !AUTH_FAILURE_RE.test(errorMessage)) return undefined;
  if (IP_BANNED_RE.test(errorMessage)) return "ip-banned";
  if (AUTH_FAILURE_RE.test(errorMessage)) return "auth";
  if (PLAN_GATE_RE.test(errorMessage)) return "plan-gate";
  if (ROUTE_MISSING_RE.test(errorMessage)) return "route";
  if (MODEL_NOT_ON_INTERFACE_RE.test(errorMessage)) return "interface";
  return undefined;
}

/** True when the message is this gateway's generic upstream 503. */
export function isUpstreamNoResponse(errorMessage: string): boolean {
  return NO_RESPONSE_RE.test(errorMessage ?? "");
}

const withOriginal = (explanation: string, raw: string) => `${REWRITE_PREFIX}${explanation} Original message: ${raw}`;

/**
 * Rewrite a raw error text into an actionable sentence, or return undefined when
 * there is nothing useful to add. Pure, idempotent, provider-agnostic (the caller
 * guards on the provider id).
 */
export function rewriteError(errorMessage: string): { kind: ErrorKind; message: string } | undefined {
  const raw = errorMessage.trim();
  if (!raw) return undefined;
  if (raw.startsWith(REWRITE_PREFIX)) return undefined; // idempotent
  const kind = classifyError(raw);
  if (!kind) return undefined;

  switch (kind) {
    case "ip-banned":
      return {
        kind,
        message: withOriginal(
          "the gateway refused this request because the **client IP is banned** — the API key is not the " +
            "problem. The vendor blocks proxies, VPNs, shared servers and datacenter exits " +
            `(measured 2026-12-14: the same key answered 200 on ${new URL(HOSTS.org).host} in the same minute this ` +
            `host refused it). Run pi from a residential connection, or switch host with ` +
            `\`CHATANYWHERE_HOST=org\` / \`tech\` or a full \`CHATANYWHERE_BASE_URL\`. Note the vendor masks the key ` +
            "it saw inside the message below — compare it with yours to rule out a stale env var.",
          raw,
        ),
      };
    case "auth":
      return {
        kind,
        message: withOriginal(
          "the API key was rejected (HTTP 401 " +
            "`wrong api key`). The vendor prints the *masked* key it received in the message below — if it is not " +
            `the key you expect, a stale \`CHATANYWHERE_API_KEY\` is still exported by this shell. Create or copy a key at ` +
            `${API_KEYS_URL}, then run \`/login ${PROVIDER_ID}\` or update the env var. A trailing newline is also ` +
            "enough to fail this way (the key is trimmed on both paths, so a paste with whitespace still works).",
          raw,
        ),
      };
    case "plan-gate":
      return {
        kind,
        message: withOriginal(
          "this model is **not in your plan's catalogue** — the key itself was accepted. A free ChatAnywhere key " +
            "may only call the ids its own listing returns (30 chat ids on 2026-12-14); every other id, including " +
            "an impossible one, answers this same 403, so it is an entitlement verdict and not a statement " +
            "about the model. Run `GET /v1/models` with this key (the plugin's discovery does it on refresh and " +
            "hides the rest from the picker) or buy a paid key at " + `${API_KEYS_URL}. Rotating the key will not ` +
            "help.",
          raw,
        ),
      };
    case "route":
      return {
        kind,
        message: withOriginal(
          "that route does not exist on this gateway — this is a **configuration** error, not a credential or " +
            "billing one. The OpenAI-compatible base ends in `/v1` " +
            `(\`${HOSTS.org}\` or \`${HOSTS.tech}\`, docs ${DOCS_URL}) and the chat route is ` +
            "`/v1/chat/completions`; the Responses route is `/v1/responses`. A base URL with a trailing path " +
            "segment, or the Anthropic base (`/v1` omitted there), produces exactly this 404.",
          raw,
        ),
      };
    case "interface":
      return {
        kind,
        message: withOriginal(
          "the gateway serves that interface but not for this model. On 2026-12-14 `/v1/messages` " +
            "(Anthropic shape) answered this for an OpenAI id while `/v1/chat/completions` and `/v1/responses` " +
            "served it normally, and a free key answers it for every non-OpenAI/non-DeepSeek id. Use the " +
            "OpenAI-compatible surfaces (`CHATANYWHERE_SURFACE=chat|responses`) or a model your key may run.",
          raw,
        ),
      };
  }
}

/**
 * The persistent-TUI help entry for a clarified error, or undefined when the
 * error kind does not deserve one. Transient upstream noise deliberately has
 * none: a note that survives scrolling should be an *action*, not a sympathy
 * message for a 503.
 */
export function persistentHelp(kind: ErrorKind): string | undefined {
  switch (kind) {
    case "auth":
      return (
        `${PROVIDER_NAME}: the API key is invalid or missing. Fix it at ${API_KEYS_URL}, then run ` +
        `\`/login ${PROVIDER_ID}\` — or update \`CHATANYWHERE_API_KEY\`. The error message shows the masked key the ` +
        "gateway received, which is the fastest way to spot a stale env var in this shell."
      );
    case "ip-banned":
      return (
        `${PROVIDER_NAME}: the gateway banned this machine's exit IP (proxy/VPN/datacenter). The key is fine. ` +
        `Switch host (\`CHATANYWHERE_HOST=org\` or \`tech\`), set \`CHATANYWHERE_BASE_URL\`, or run pi from a ` +
        "residential connection."
      );
    case "plan-gate":
      return (
        `${PROVIDER_NAME}: this id is outside your plan's catalogue. A free key may only run the ids its own ` +
        "`GET /v1/models` listing returns — the plugin hides the rest from the picker once it has seen a listing. " +
        `Paid keys at ${API_KEYS_URL} serve the full catalogue.`
      );
    case "route":
      return (
        `${PROVIDER_NAME}: wrong base URL — the OpenAI-compatible base ends in \`/v1\`. See ${DOCS_URL}.`
      );
    case "interface":
      return (
        `${PROVIDER_NAME}: that interface does not serve this model; use \`CHATANYWHERE_SURFACE=chat\` or ` +
        "`responses`, and a model your plan includes."
      );
  }
}
