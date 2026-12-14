/**
 * Offline helpers shared by the test files — a recorded-body conversation and an
 * `AssistantMessage` builder. Nothing here touches the network: every request is
 * served by a stub `fetch` that returns a body we archived in `research/`.
 */

import { readFileSync } from "node:fs";
import {
  normalizeContext,
  openAICompletionsApi,
  openAIResponsesApi,
  type AssistantMessage,
  type Model,
  type TranscriptContext,
  type Usage,
} from "@earendil-works/pi-ai";
import { CATALOG_BY_ID } from "../catalog.ts";
import { entryToModel, type GatewayApi } from "../models.ts";

export const TEST_BASE_URL = "https://api.chatanywhere.org/v1";
/** The house CNY rate, pinned so cost assertions do not follow the process env. */
export const TEST_RATE = 6.7252;

export const ZERO_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

export function testModel(id: string, api: GatewayApi = "openai-completions"): Model<GatewayApi> {
  const entry = CATALOG_BY_ID.get(id);
  if (!entry) throw new Error(`${id} is not in the catalog`);
  return entryToModel(entry, TEST_BASE_URL, TEST_RATE, api);
}

export function transcript(overrides: Record<string, unknown> = {}): TranscriptContext {
  return normalizeContext({
    systemPrompt: "You are pi, a coding agent.",
    messages: [{ role: "user", content: "Say hi.", timestamp: 1 }],
    ...overrides,
  } as never);
}

export function assistantError(errorMessage: string): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: "openai-completions",
    provider: "chatanywhere",
    model: "gpt-4o-mini",
    usage: ZERO_USAGE,
    stopReason: "error",
    errorMessage,
    timestamp: 0,
  } as AssistantMessage;
}

/**
 * Drive pi-ai's *real* adapter against a recorded HTTP body and return the
 * `errorMessage` pi composes. This is the "print what pi composes" step the
 * skill demands before writing any rewrite: the composed string is the only
 * thing the classifiers and the user ever see.
 */
export async function composeRecordedError(
  status: number,
  body: string,
  api: GatewayApi = "openai-completions",
): Promise<string> {
  const factory = api === "openai-responses" ? openAIResponsesApi() : openAICompletionsApi();
  const model = testModel("gpt-4o-mini", api);
  const stream = factory.streamSimple(model, transcript(), {
    apiKey: "sk-test",
    fetch: (async () => new Response(body, { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch,
  });
  let composed = "";
  for await (const event of stream) {
    if (event.type === "error") composed = event.error.errorMessage ?? "";
    if (event.type === "done") composed = event.message.errorMessage ?? "";
  }
  return composed;
}

/**
 * A recorded row from a probe ledger: the body is byte-for-byte what the gateway
 * sent, with the probe that produced it named in the fixture (never re-typed —
 * two of the worst false claims in the sibling builds came from a synthetic
 * fixture standing in for a recorded one).
 */
export function recordedRow(ledgerFile: "ledger-2026-12-14.json" | "ledger2-2026-12-14.json", probe: string) {
  const path = new URL(`../research/${ledgerFile}`, import.meta.url);
  const ledger = JSON.parse(readFileSync(path, "utf8")) as {
    rows: { probe: string; status: number; resp: string }[];
  };
  const row = ledger.rows.find((entry) => entry.probe === probe);
  if (!row) throw new Error(`probe "${probe}" is not in ${ledgerFile}`);
  return row;
}
