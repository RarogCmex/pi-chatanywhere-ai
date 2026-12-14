/**
 * Provider wiring: auth resolution, the zero-inference login probe, the picker
 * gate, and the built provider's shape.
 */

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { describe } from "node:test";
import type { Credential } from "@earendil-works/pi-ai";
import { CATALOG } from "../catalog.ts";
import { recordGrantSet, fingerprintKey } from "../grants.ts";
import {
  buildChatAnywhereProvider,
  chatAnywhereApiKeyAuth,
  classifyKeyProbeStatus,
  gateModelsByGrants,
  providerModelIds,
  providerSurface,
  resolveEffectiveKey,
  validateApiKey,
} from "../provider.ts";
import { buildModels } from "../models.ts";
import { TEST_BASE_URL, TEST_RATE, testModel } from "./helpers.ts";

const credential = (key?: string): Credential => ({ type: "api_key", key }) as Credential;
const NOW = () => new Date("2026-12-14T12:00:00Z");
const freshGrantsFile = () => join(mkdtempSync(join(tmpdir(), "chatanywhere provider ")), "grants.json");

describe("effective key", () => {
  test("stored wins over env, and both are trimmed", () => {
    assert.equal(resolveEffectiveKey(credential(" sk-stored\n"), () => "sk-env"), "sk-stored");
    assert.equal(resolveEffectiveKey(undefined, () => " sk-env\n"), "sk-env");
    // A blank stored credential must not shadow the env var into "" (A4).
    assert.equal(resolveEffectiveKey(credential("   "), () => "sk-env"), "sk-env");
    assert.equal(resolveEffectiveKey(credential(""), () => undefined), undefined);
    assert.equal(resolveEffectiveKey({ type: "oauth" } as Credential, () => undefined), undefined);
  });
});

describe("login probe classification", () => {
  test("401 is the only credential verdict; 403 is an entitlement verdict", () => {
    // Measured on 2026-12-14: 401 `wrong api key` vs 403 `免费API仅可使用…`.
    assert.equal(classifyKeyProbeStatus(401), "invalid");
    assert.equal(classifyKeyProbeStatus(403), "valid");
    assert.equal(classifyKeyProbeStatus(200), "valid");
    for (const status of [500, 503, 429, 404, 0]) assert.equal(classifyKeyProbeStatus(status), "unknown");
  });

  test("the probe is bounded: an impossible id and max_tokens 1", async () => {
    let sent: { url: string; body: any } | undefined;
    const result = await validateApiKey("sk-test", TEST_BASE_URL, (async (url: any, init: any) => {
      sent = { url: String(url), body: JSON.parse(init.body) };
      return new Response('{"error":{"message":"ApiKey错误"}}', { status: 401 });
    }) as unknown as typeof fetch);
    assert.equal(result.valid, false);
    assert.match(result.detail, /HTTP 401/);
    assert.equal(sent?.url, `${TEST_BASE_URL}/chat/completions`);
    assert.equal(sent?.body.max_tokens, 1, "the probe must be bounded even if it is accepted");
    assert.match(sent?.body.model ?? "", /no-such-model/);
  });

  test("a 403 plan gate accepts the key", async () => {
    const result = await validateApiKey("sk-test", TEST_BASE_URL, (async () =>
      new Response('{"error":{"message":"免费API仅可使用免费模型目录中的模型"}}', { status: 403 })) as unknown as typeof fetch);
    assert.equal(result.valid, true);
  });

  test("a transport failure is reported, not swallowed", async () => {
    const result = await validateApiKey("sk-test", TEST_BASE_URL, (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch);
    assert.equal(result.valid, false);
    assert.match(result.detail, /could not reach/);
  });
});

describe("auth object", () => {
  test("resolve trims the stored key", async () => {
    const auth = chatAnywhereApiKeyAuth(TEST_BASE_URL);
    const base = await auth.resolve({ credential: credential(" sk-abc \n"), signal: new AbortController().signal } as never);
    assert.equal(base?.auth.apiKey, "sk-abc");
  });

  test("a blank credential does not resolve to an empty string", async () => {
    const auth = chatAnywhereApiKeyAuth(TEST_BASE_URL);
    const resolved = await auth.resolve({ credential: credential("   "), signal: new AbortController().signal } as never);
    assert.equal(resolved?.auth.apiKey ?? "", "", "blank ⇒ no key, not an empty one");
  });
});

describe("picker gate", () => {
  const models = buildModels(TEST_BASE_URL, TEST_RATE, "openai-completions");

  test("fails open with no credential, no record, or a disabled gate", () => {
    const file = freshGrantsFile();
    assert.equal(gateModelsByGrants(models, undefined, { baseUrl: TEST_BASE_URL, env: () => undefined, grantsFile: file }).length, models.length);
    assert.equal(
      gateModelsByGrants(models, credential("sk-unknown"), { baseUrl: TEST_BASE_URL, env: () => undefined, grantsFile: file }).length,
      models.length,
    );
    recordGrantSet(fingerprintKey("sk-live"), ["gpt-4o-mini"], TEST_BASE_URL, { file, now: NOW });
    const gated = gateModelsByGrants(models, credential("sk-live"), {
      baseUrl: TEST_BASE_URL,
      env: (name) => (name === "CHATANYWHERE_GATE" ? "off" : undefined),
      grantsFile: file,
      now: NOW,
    });
    assert.equal(gated.length, models.length, "the escape hatch must disable the filter");
  });

  test("fails closed on a fresh record", () => {
    const file = freshGrantsFile();
    recordGrantSet(fingerprintKey("sk-live"), ["gpt-4o-mini", "deepseek-chat"], TEST_BASE_URL, { file, now: NOW });
    const gated = gateModelsByGrants(models, credential("sk-live"), {
      baseUrl: TEST_BASE_URL,
      env: () => undefined,
      grantsFile: file,
      now: NOW,
    });
    assert.deepEqual(gated.map((model) => model.id).sort(), ["deepseek-chat", "gpt-4o-mini"]);
  });

  test("an env-only setup still filters (credential is undefined there)", () => {
    const file = freshGrantsFile();
    recordGrantSet(fingerprintKey("sk-env"), ["gpt-5"], TEST_BASE_URL, { file, now: NOW });
    const gated = gateModelsByGrants(models, undefined, {
      baseUrl: TEST_BASE_URL,
      env: (name) => (name === "CHATANYWHERE_API_KEY" ? "sk-env" : undefined),
      grantsFile: file,
      now: NOW,
    });
    assert.deepEqual(gated.map((model) => model.id), ["gpt-5"]);
  });

  test("a record from another host does not hide anything", () => {
    const file = freshGrantsFile();
    recordGrantSet(fingerprintKey("sk-live"), ["gpt-5"], "https://api.chatanywhere.tech/v1", { file, now: NOW });
    const gated = gateModelsByGrants(models, credential("sk-live"), {
      baseUrl: TEST_BASE_URL,
      env: () => undefined,
      grantsFile: file,
      now: NOW,
    });
    assert.equal(gated.length, models.length);
  });
});

describe("built provider", () => {
  const streams = { stream: () => { throw new Error("unused"); }, streamSimple: () => { throw new Error("unused"); } } as never;

  test("registers the whole catalog on the selected surface", () => {
    const chat = buildChatAnywhereProvider(streams, {
      baseUrl: TEST_BASE_URL,
      surface: { value: "openai-completions", recognized: true },
      applyGrantFilter: false,
      env: () => undefined,
    });
    assert.equal(chat.id, "chatanywhere");
    assert.equal(chat.name, "ChatAnywhere");
    assert.equal(providerModelIds(chat).length, CATALOG.length);
    assert.equal(providerSurface(chat), "openai-completions");

    const responses = buildChatAnywhereProvider(streams, {
      baseUrl: TEST_BASE_URL,
      surface: { value: "openai-responses", recognized: true },
      applyGrantFilter: false,
      env: () => undefined,
    });
    assert.equal(providerSurface(responses), "openai-responses");
  });

  test("the provider exposes stream/streamSimple and getModels, not its internals", () => {
    const provider = buildChatAnywhereProvider(streams, { baseUrl: TEST_BASE_URL, applyGrantFilter: false, env: () => undefined });
    assert.equal(typeof provider.stream, "function");
    assert.equal(typeof provider.streamSimple, "function");
    assert.equal(typeof provider.getModels, "function");
    // createProvider captures `api`/`fetchModels` in a closure (P7) — asserting on
    // them would be asserting on an implementation detail that does not exist.
    assert.equal((provider as unknown as { api?: unknown }).api, undefined);
  });

  test("models carry the configured base URL", () => {
    const provider = buildChatAnywhereProvider(streams, {
      baseUrl: "http://127.0.0.1:9/v1",
      applyGrantFilter: false,
      env: () => undefined,
    });
    for (const model of provider.getModels()) assert.equal(model.baseUrl, "http://127.0.0.1:9/v1");
    assert.equal(testModel("gpt-4o-mini").baseUrl, TEST_BASE_URL);
  });
});
