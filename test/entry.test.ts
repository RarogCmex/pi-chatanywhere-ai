/**
 * Fake-pi entry test: import the real extension with a stubbed `ExtensionAPI`,
 * assert the wiring, then drive the hooks in **pi's order**.
 *
 * The ordering matters: pi applies a `message_end` replacement *in place* on the
 * object agent-core already stored, so the later `turn_end` hook sees the
 * rewritten text, not the gateway's (P51). A stub that hands `turn_end` the raw
 * message passes on a dead code path, so `runTurn` below mutates the same object
 * exactly as pi does.
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import chatAnywhereExtension from "../index.ts";

type Handler = (event: any, context?: any) => any;

interface FakePi {
  pi: ExtensionAPI;
  handlers: Map<string, Handler[]>;
  providers: any[];
  emits: (event: string, payload: any, context?: any) => any;
}

function fakePi(): FakePi {
  const handlers = new Map<string, Handler[]>();
  const providers: any[] = [];
  const pi = {
    on: (event: string, handler: Handler) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    registerProvider: (provider: any) => {
      providers.push(provider);
    },
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  return {
    pi,
    handlers,
    providers,
    emits(event, payload, context) {
      let result: any;
      for (const handler of handlers.get(event) ?? []) result = handler(payload, context) ?? result;
      return result;
    },
  };
}

/** pi's `_replaceMessageInPlace`: mutate the stored object, keep its identity. */
function replaceInPlace(target: Record<string, unknown>, replacement: Record<string, unknown>): void {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, replacement);
}

const RAW_AUTH = '401: {"message":"ApiKey错误(当前请求使用的ApiKey: sk-de****000)。wrong api key","type":"chatanywhere_error","code":"401 UNAUTHORIZED"}';
const RAW_PLAN = '403: {"message":"免费API仅可使用免费模型目录中的模型…","type":"chatanywhere_error","code":"403 FORBIDDEN"}';
const RAW_IP = '401: {"message":"请求客户端IP已被封禁，请勿使用代理或公用服务器访问本服务。"}';
const RAW_503 = '503: {"message":"模型无返回结果，可能是内容违规、输入过长、输入格式有误或负载较高，请再试。"}';

function runTurn(fake: FakePi, rawErrorMessage: string, options: { hasUI?: boolean; provider?: string; entries?: unknown[] } = {}) {
  const message = {
    role: "assistant",
    stopReason: "error",
    provider: options.provider ?? "chatanywhere",
    errorMessage: rawErrorMessage,
  } as unknown as Record<string, unknown>;
  const endResult = fake.emits("message_end", { message });
  if (endResult?.message) replaceInPlace(message, endResult.message as Record<string, unknown>);
  const turnResult = fake.emits("turn_end", { outcome: "error", message, entries: options.entries ?? [] }, { hasUI: options.hasUI ?? true });
  return { message, turnResult, endResult };
}

describe("wiring", () => {
  test("registers the provider, three hooks, and NO request-payload hook", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    assert.equal(fake.providers.length, 1);
    assert.equal(fake.providers[0].id, "chatanywhere");
    assert.deepEqual([...fake.handlers.keys()].sort(), ["message_end", "session_start", "turn_end"]);
    // The absence is a measured result (every pi 1.10 shape was accepted live on
    // 2026-12-14). If a hook ever becomes necessary, this test is the tripwire:
    // it fails, and the README's three-state table must be updated with it.
    assert.equal(fake.handlers.has("before_provider_request"), false);
  });

  test("registers the whole catalog and no model claims reasoning", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const models = fake.providers[0].getModels();
    assert.ok(models.length > 80);
    for (const model of models) {
      assert.equal(model.reasoning, false, model.id);
      assert.equal(model.thinkingLevelMap, undefined, model.id);
    }
  });

  test("the duplicate-install guard is fatal, and has an escape hatch", () => {
    const first = fakePi();
    chatAnywhereExtension(first.pi);
    // The same copy reloading is fine…
    assert.doesNotThrow(() => chatAnywhereExtension(fakePi().pi));
    // …a second copy is not.
    const loaded = (globalThis as Record<symbol, unknown>)[Symbol.for("pi-chatanywhere-ai.loaded")];
    (globalThis as Record<symbol, unknown>)[Symbol.for("pi-chatanywhere-ai.loaded")] = "/somewhere/else/index.ts";
    assert.throws(() => chatAnywhereExtension(fakePi().pi), /loaded twice/);
    process.env.CHATANYWHERE_ALLOW_DUPLICATE = "1";
    assert.doesNotThrow(() => chatAnywhereExtension(fakePi().pi));
    delete process.env.CHATANYWHERE_ALLOW_DUPLICATE;
    (globalThis as Record<symbol, unknown>)[Symbol.for("pi-chatanywhere-ai.loaded")] = loaded;
  });
});

describe("message_end", () => {
  test("rewrites a recorded auth failure so the user gets an action", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const result = fake.emits("message_end", {
      message: { role: "assistant", stopReason: "error", provider: "chatanywhere", errorMessage: RAW_AUTH },
    });
    assert.match(result.message.errorMessage, /^ChatAnywhere: /);
    assert.match(result.message.errorMessage, /\/login chatanywhere/);
  });

  test("leaves another provider's message alone", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const result = fake.emits("message_end", {
      message: { role: "assistant", stopReason: "error", provider: "openai", errorMessage: RAW_AUTH },
    });
    assert.equal(result, undefined);
  });

  test("leaves successful turns and the generic 503 alone", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    assert.equal(
      fake.emits("message_end", { message: { role: "assistant", stopReason: "stop", provider: "chatanywhere" } }),
      undefined,
    );
    assert.equal(
      fake.emits("message_end", {
        message: { role: "assistant", stopReason: "error", provider: "chatanywhere", errorMessage: RAW_503 },
      }),
      undefined,
    );
  });

  test("is idempotent: a second pass does not stack prefixes", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const first = runTurn(fake, RAW_AUTH);
    const second = fake.emits("message_end", { message: first.message });
    assert.equal(second, undefined);
  });
});

describe("turn_end (in pi's real order)", () => {
  test("each actionable kind gets its persistent entry, reachable after the rewrite", () => {
    // The P51 failure mode: `turn_end` sees the rewritten text, so a classifier
    // keyed on the raw gateway body would return undefined here and the entry
    // would never appear. All three of these have their own customType.
    for (const [raw, customType] of [
      [RAW_AUTH, "chatanywhere-help-auth"],
      [RAW_PLAN, "chatanywhere-help-plan-gate"],
      [RAW_IP, "chatanywhere-help-ip-banned"],
    ] as const) {
      const fake = fakePi();
      chatAnywhereExtension(fake.pi);
      const { message, turnResult } = runTurn(fake, raw);
      assert.match(String(message.errorMessage), /^ChatAnywhere: /, `${customType}: bubble not rewritten`);
      const entry = (turnResult?.entries ?? []).find((item: any) => item.customType === customType);
      assert.ok(entry, `${customType}: persistent entry unreachable`);
      assert.equal(entry.display, true);
    }
  });

  test("dedupes a re-fired turn", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const { turnResult } = runTurn(fake, RAW_AUTH);
    const again = fake.emits(
      "turn_end",
      { outcome: "error", message: { role: "assistant", provider: "chatanywhere", errorMessage: turnResult.entries[0].content }, entries: turnResult.entries },
      { hasUI: true },
    );
    assert.equal(again, undefined);
  });

  test("print/json mode gets no entry (pi -p would print nothing)", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const { turnResult } = runTurn(fake, RAW_AUTH, { hasUI: false });
    assert.equal(turnResult, undefined);
  });

  test("a transient 503, a success and a foreign provider produce no entry", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    assert.equal(runTurn(fake, RAW_503).turnResult, undefined);
    assert.equal(fake.emits("turn_end", { outcome: "success", message: { role: "assistant" } }, { hasUI: true }), undefined);
    assert.equal(runTurn(fake, RAW_AUTH, { provider: "openai" }).turnResult, undefined);
  });

  test("a turn_end handed a different object with the rewritten text still classifies", () => {
    // The identity map cannot answer for a fresh object, so the text fallback
    // needs its own test.
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const rewritten = fake.emits("message_end", {
      message: { role: "assistant", stopReason: "error", provider: "chatanywhere", errorMessage: RAW_AUTH },
    }).message.errorMessage;
    const result = fake.emits(
      "turn_end",
      { outcome: "error", message: { role: "assistant", provider: "chatanywhere", errorMessage: rewritten }, entries: [] },
      { hasUI: true },
    );
    assert.ok(result?.entries?.some((entry: any) => entry.customType === "chatanywhere-help-auth"));
  });
});

describe("session_start", () => {
  test("warns about an unrecognized surface value, once, in the UI only", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const notifications: string[] = [];
    const ctx = {
      hasUI: true,
      ui: { notify: (message: string) => notifications.push(message) },
    };
    process.env.CHATANYWHERE_SURFACE = "responsez";
    process.env.CHATANYWHERE_HOST = "tehc";
    fake.emits("session_start", {}, ctx);
    delete process.env.CHATANYWHERE_SURFACE;
    delete process.env.CHATANYWHERE_HOST;
    assert.equal(notifications.length, 2);
    assert.match(notifications[0], /CHATANYWHERE_SURFACE=responsez/);
    assert.match(notifications[1], /CHATANYWHERE_HOST=tehc/);
    assert.ok(notifications.every((message) => /Accepted values/.test(message)));
  });

  test("kicks one bounded networked refresh so the listing and the grant cache fill", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const calls: any[] = [];
    const ctx = {
      hasUI: true,
      ui: { notify: () => {} },
      modelRegistry: {
        refresh: async (options: any) => {
          calls.push(options);
          return { aborted: false, errors: new Map() };
        },
      },
    };
    fake.emits("session_start", {}, ctx);
    fake.emits("session_start", {}, ctx);
    assert.equal(calls.length, 1, "the 4h cooldown must collapse repeat events into one refresh");
    assert.equal(calls[0].allowNetwork, true);
    assert.deepEqual(calls[0].providers, ["chatanywhere"]);
  });

  test("print mode never refreshes the registry", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    let refreshed = 0;
    fake.emits("session_start", {}, { hasUI: false, ui: { notify: () => {} }, modelRegistry: { refresh: async () => refreshed++ } });
    assert.equal(refreshed, 0);
  });

  test("a refresh failure is swallowed", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    const ctx = {
      hasUI: true,
      ui: { notify: () => {} },
      modelRegistry: { refresh: async () => Promise.reject(new Error("offline")) },
    };
    assert.doesNotThrow(() => fake.emits("session_start", {}, ctx));
  });

  test("stays silent in print mode and when nothing is misconfigured", () => {
    const fake = fakePi();
    chatAnywhereExtension(fake.pi);
    let notified = 0;
    const ui = { notify: () => notified++ };
    fake.emits("session_start", {}, { hasUI: false, ui });
    fake.emits("session_start", {}, { hasUI: true, ui });
    assert.equal(notified, 0);
  });
});
