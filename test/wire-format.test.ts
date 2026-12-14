/**
 * Wire-format tests — the single highest-value layer.
 *
 * They drive pi-ai's *real* adapters (the same factories `index.ts` registers),
 * capture the outgoing body through `onPayload`, and stub `fetch` so nothing is
 * sent. Every compat flag in `models.ts` and every catalog row exists to change
 * these bytes, and a wrong guess only fails at runtime against a paid API — this
 * is the only place a compat-flag lie is visible offline.
 *
 * Two guards the house learned the hard way are built in:
 *   - the captured payload is JSON round-tripped, because pi assigns literal
 *     `undefined` to some fields and `key in body` would then lie (L12);
 *   - the thinking matrix passes `{reasoning}` into the adapter *and* carries a
 *     positive control that proves the level reaches the wire — without it a
 *     "no effort field present" assertion passes in the void (L50).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  normalizeContext,
  openAICompletionsApi,
  openAIResponsesApi,
  type AssistantMessage,
  type Context,
  type Model,
  type ThinkingLevel,
  type Tool,
  type ToolResultMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { CATALOG } from "../catalog.ts";
import { CHAT_COMPAT, entryToModel } from "../models.ts";
import { TEST_BASE_URL, TEST_RATE, testModel, transcript, ZERO_USAGE } from "./helpers.ts";


const LEVELS: (ThinkingLevel | undefined)[] = [undefined, "minimal", "low", "medium", "high", "xhigh", "max"];

const weatherTool: Tool = {
  name: "get_weather",
  description: "Look up the weather for a city.",
  parameters: Type.Object({ city: Type.String({ description: "City name" }) }),
};

interface CaptureOptions {
  reasoning?: ThinkingLevel | undefined;
  maxTokens?: number;
  tools?: Tool[];
  userContent?: unknown;
  toolResultText?: string;
  sessionId?: string;
}

interface Captured {
  body: Record<string, any>;
  url: string;
}

let capturedUrl = "";

function toolTranscript(toolResultText: string, tools: Tool[]): TranscriptContext {
  const assistant: AssistantMessage = {
    role: "assistant",
    content: [{ type: "toolCall", id: "call_1", name: "get_weather", arguments: { city: "Paris" } }],
    api: "openai-completions",
    provider: "chatanywhere",
    model: "gpt-4o-mini",
    usage: ZERO_USAGE,
    stopReason: "toolUse",
    timestamp: 2,
  } as AssistantMessage;
  const toolResult: ToolResultMessage = {
    role: "toolResult",
    toolCallId: "call_1",
    toolName: "get_weather",
    content: [{ type: "text", text: toolResultText }],
    isError: false,
    timestamp: 3,
  } as ToolResultMessage;
  return normalizeContext({
    systemPrompt: "You are pi, a coding agent.",
    tools,
    messages: [
      { role: "user", content: "Weather in Paris?", timestamp: 1 },
      assistant,
      toolResult,
      { role: "user", content: "Continue.", timestamp: 4 },
    ],
  } as unknown as Context);
}

async function capture(model: Model<any>, options: CaptureOptions = {}): Promise<Captured> {
  let payload: Record<string, any> | undefined;
  const blocked = new Error("network blocked by test");
  const api = model.api === "openai-responses" ? openAIResponsesApi() : openAICompletionsApi();

  const ctx =
    options.toolResultText !== undefined
      ? toolTranscript(options.toolResultText, options.tools ?? [weatherTool])
      : options.userContent !== undefined
        ? normalizeContext({
            systemPrompt: "You are pi, a coding agent.",
            messages: [{ role: "user", content: options.userContent as any, timestamp: 1 }],
            tools: options.tools,
          } as unknown as Context)
        : transcript({ tools: options.tools });

  const stream = api.streamSimple(model, ctx, {
    apiKey: "sk_test_placeholder",
    // pi derives `prompt_cache_key` on the Responses route from this.
    sessionId: options.sessionId ?? "session-test-123",
    reasoning: options.reasoning,
    maxTokens: options.maxTokens ?? 2048,
    onPayload: (body: unknown) => {
      payload = body as Record<string, any>;
      return undefined;
    },
    fetch: ((url: unknown) => {
      capturedUrl = String(url);
      throw blocked;
    }) as unknown as typeof fetch,
  });
  for await (const event of stream) if (event.type === "error" || event.type === "done") break;

  assert.ok(payload, "the adapter never built a request payload");
  return { body: JSON.parse(JSON.stringify(payload)), url: capturedUrl };
}

describe("chat-completions surface", () => {
  const model = testModel("gpt-4o-mini", "openai-completions");

  test("posts to /v1/chat/completions on the configured base", async () => {
    const { url } = await capture(model);
    assert.equal(url, `${TEST_BASE_URL}/chat/completions`);
  });

  test("sends max_tokens (the field the vendor documents), not max_completion_tokens", async () => {
    const { body } = await capture(model, { maxTokens: 4096 });
    assert.equal(body.max_tokens, 4096);
    assert.equal("max_completion_tokens" in body, false);
  });

  test("asks for streamed usage accounting", async () => {
    const { body } = await capture(model);
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
  });

  test("uses the system role rather than developer", async () => {
    const { body } = await capture(model);
    assert.equal(body.messages[0].role, "system");
    assert.equal(body.messages.some((m: any) => m.role === "developer"), false);
  });

  test("never sends fields the gateway does not document", async () => {
    const { body } = await capture(model, { tools: [weatherTool] });
    for (const field of ["store", "prompt_cache_retention", "prompt_cache_key", "priority", "reasoning"]) {
      assert.equal(field in body, false, `${field} must not be sent`);
    }
    assert.equal("reasoning_effort" in body, false);
  });

  test("tool definitions go out as function wrappers without strict", async () => {
    const { body } = await capture(model, { tools: [weatherTool] });
    assert.equal(body.tools.length, 1);
    assert.equal(body.tools[0].type, "function");
    assert.equal(body.tools[0].function.name, "get_weather");
    assert.equal("strict" in body.tools[0].function, false, "supportsStrictMode is false");
  });

  test("a tool result replays as a role:tool message", async () => {
    const { body } = await capture(model, { toolResultText: "sunny" });
    const toolMessage = body.messages.find((message: any) => message.role === "tool");
    assert.ok(toolMessage, "no role:tool message in the payload");
    assert.equal(toolMessage.content, "sunny");
  });

  test("an image rides in the chat-specific wire shape", async () => {
    const { body } = await capture(model, {
      userContent: [
        { type: "text", text: "What colour is this image?" },
        { type: "image", data: "aGVsbG8=", mimeType: "image/png" },
      ],
    });
    const part = body.messages.at(-1).content.find((piece: any) => piece.type === "image_url");
    assert.ok(part, "no image_url part");
    assert.match(part.image_url.url, /^data:image\/png;base64,aGVsbG8=$/);
  });
});

describe("responses surface", () => {
  const model = testModel("gpt-4o-mini", "openai-responses");

  test("posts to /v1/responses on the configured base", async () => {
    const { url } = await capture(model);
    assert.equal(url, `${TEST_BASE_URL}/responses`);
  });

  test("sends the two fields no compat flag can suppress, and nothing else undocumented", async () => {
    const { body } = await capture(model, { maxTokens: 2048, sessionId: "session-test-123" });
    // pi emits these unconditionally on the Responses route; both were accepted
    // live on 2026-12-14, which is what makes the surface usable with no hook.
    assert.equal(body.store, false);
    assert.equal(body.prompt_cache_key, "session-test-123");
    assert.equal(body.max_output_tokens, 2048);
    for (const field of [
      "reasoning",
      "thinking",
      "traces",
      "previous_response_id",
      "prompt_cache_retention",
      "prompt_cache_options",
    ]) {
      assert.equal(field in body, false, `${field} must not be sent`);
    }
  });

  test("a tiny maxTokens is lifted to the route's floor", async () => {
    const { body } = await capture(model, { maxTokens: 4 });
    assert.equal(body.max_output_tokens, 16, "pi clamps to OPENAI_RESPONSES_MIN_OUTPUT_TOKENS");
  });

  test("tools go out flat, without function wrappers", async () => {
    const { body } = await capture(model, { tools: [weatherTool] });
    assert.equal(body.tools[0].type, "function");
    assert.equal(body.tools[0].name, "get_weather");
  });
});

describe("thinking matrix — no thinking field is ever sent", () => {
  /** Fields that mean "a thinking control was sent". */
  const FORBIDDEN = ["reasoning", "reasoning_effort", "thinking", "thinking_budget", "enable_thinking", "include"];

  test("positive control: a reasoning model DOES emit a thinking field", async () => {
    // Without this control the whole matrix below could pass because the level
    // never reached the adapter (L50 — a false positive measured in a sibling).
    const control = {
      ...testModel("gpt-4o-mini", "openai-completions"),
      id: "control-reasoner",
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: "low", low: "low", medium: "medium", high: "high", xhigh: null, max: null },
      compat: { ...CHAT_COMPAT, supportsReasoningEffort: true, maxTokensField: "max_tokens" },
    } as Model<"openai-completions">;
    const { body } = await capture(control, { reasoning: "medium" });
    assert.equal(body.reasoning_effort, "medium", "the capture helper failed to pass the level through");

    const responsesControl = {
      ...testModel("gpt-4o-mini", "openai-responses"),
      id: "control-reasoner",
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: "low", low: "low", medium: "medium", high: "high", xhigh: null, max: null },
    } as unknown as Model<"openai-responses">;
    const { body: responsesBody } = await capture(responsesControl, { reasoning: "medium" });
    assert.deepEqual(responsesBody.reasoning, { effort: "medium", summary: "auto" });
  });

  test("no catalog model emits a thinking field at any level, on either surface", async () => {
    for (const api of ["openai-completions", "openai-responses"] as const) {
      for (const entry of CATALOG) {
        const model = entryToModel(entry, TEST_BASE_URL, TEST_RATE, api);
        let reference: string | undefined;
        for (const level of LEVELS) {
          const { body } = await capture(model, { reasoning: level });
          for (const field of FORBIDDEN) {
            assert.equal(field in body, false, `${api}/${entry.id} level=${level}: sent ${field}`);
          }
          const serialized = JSON.stringify(body);
          reference ??= serialized;
          assert.equal(serialized, reference, `${api}/${entry.id}: level ${level} changed the body`);
        }
      }
    }
  });
});
