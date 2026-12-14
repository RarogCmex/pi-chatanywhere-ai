/**
 * Catalog → `Model` conversion: currency, compat flags, surface wiring, and the
 * overlay's family guesses.
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { Model } from "@earendil-works/pi-ai";
import { CATALOG, CATALOG_BY_ID, DEFAULT_CNY_PER_USD } from "../catalog.ts";
import {
  buildModels,
  cnyPerUsd,
  cnyToUsd,
  CHAT_COMPAT,
  DEFAULT_BASE_URL,
  DEFAULT_HOST,
  entryToModel,
  guessContextWindow,
  guessInput,
  guessMaxTokens,
  HOSTS,
  PROVIDER_ID,
  resolveBaseUrl,
  resolveHost,
  resolveSurface,
  RESPONSES_COMPAT,
  unknownModelToModel,
} from "../models.ts";
import { TEST_BASE_URL, TEST_RATE } from "./helpers.ts";

describe("currency", () => {
  test("the house rate is used by default and is overridable", () => {
    assert.equal(DEFAULT_CNY_PER_USD, 6.7252);
    assert.equal(cnyPerUsd(() => undefined), 6.7252);
    assert.equal(cnyPerUsd((name) => (name === "CHATANYWHERE_CNY_PER_USD" ? "7.1" : undefined)), 7.1);
    // Garbage must not silently become NaN or 0.
    for (const bad of ["", "abc", "0", "-3"]) {
      assert.equal(cnyPerUsd((name) => (name === "CHATANYWHERE_CNY_PER_USD" ? bad : undefined)), 6.7252);
    }
  });

  test("conversion rounds to 6 decimals so a sub-cent rate stays non-zero", () => {
    assert.equal(cnyToUsd(6725.2, 6.7252), 1000);
    assert.equal(cnyToUsd(0.001, 6.7252), 0.000149);
  });

  test("every model carries a USD cost derived from its CNY row", () => {
    const model = entryToModel(CATALOG_BY_ID.get("gpt-4o-mini")!, TEST_BASE_URL, TEST_RATE, "openai-completions");
    assert.deepEqual(model.cost, {
      input: cnyToUsd(1.05, TEST_RATE),
      output: cnyToUsd(4.2, TEST_RATE),
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  test("tiers are converted to USD and stay sorted", () => {
    const model = entryToModel(CATALOG_BY_ID.get("gpt-6.2-astra")!, TEST_BASE_URL, TEST_RATE, "openai-completions");
    assert.ok(model.cost.tiers?.length);
    const [tier] = model.cost.tiers!;
    assert.equal(tier.inputTokensAbove, 272_000);
    assert.equal(tier.input, cnyToUsd(112, TEST_RATE));
    // A cache hit must never cost more than a miss (C9's sibling rule).
    for (const row of CATALOG) assert.ok((row.cny.cacheRead ?? 0) <= row.cny.input);
  });
});

describe("host and surface resolution", () => {
  test("the default host is the one that answered from a datacenter exit", () => {
    assert.equal(DEFAULT_HOST, "org");
    assert.equal(DEFAULT_BASE_URL, "https://api.chatanywhere.org/v1");
    assert.equal(resolveBaseUrl(() => undefined), HOSTS.org);
    assert.equal(resolveHost(() => undefined).recognized, true);
  });

  test("both documented hosts are reachable via the switch", () => {
    assert.equal(resolveBaseUrl((n) => (n === "CHATANYWHERE_HOST" ? "tech" : undefined)), HOSTS.tech);
    assert.equal(resolveBaseUrl((n) => (n === "CHATANYWHERE_HOST" ? " ORG " : undefined)), HOSTS.org);
  });

  test("a full base URL override wins and loses its trailing slash", () => {
    assert.equal(
      resolveBaseUrl((n) => (n === "CHATANYWHERE_BASE_URL" ? "http://127.0.0.1:9/v1/" : undefined)),
      "http://127.0.0.1:9/v1",
    );
  });

  test("a typo is reported, not swallowed (P52)", () => {
    const host = resolveHost((n) => (n === "CHATANYWHERE_HOST" ? "tehc" : undefined));
    assert.deepEqual(host, { value: "org", requested: "tehc", recognized: false });
    const surface = resolveSurface((n) => (n === "CHATANYWHERE_SURFACE" ? "responsez" : undefined));
    assert.equal(surface.value, "openai-responses");
    assert.equal(surface.recognized, false);
    assert.equal(surface.requested, "responsez");
  });

  test("both surfaces resolve, responses by default", () => {
    assert.equal(resolveSurface(() => undefined).value, "openai-responses");
    assert.equal(resolveSurface((n) => (n === "CHATANYWHERE_SURFACE" ? "chat" : undefined)).value, "openai-completions");
    assert.equal(
      resolveSurface((n) => (n === "CHATANYWHERE_SURFACE" ? "completions" : undefined)).value,
      "openai-completions",
    );
  });
});

describe("model conversion", () => {
  test("models are pinned to the requested surface and provider", () => {
    const chat = buildModels(TEST_BASE_URL, TEST_RATE, "openai-completions");
    const responses = buildModels(TEST_BASE_URL, TEST_RATE, "openai-responses");
    assert.equal(chat.length, CATALOG.length);
    assert.equal(responses.length, CATALOG.length);
    for (const model of chat) {
      assert.equal(model.api, "openai-completions");
      assert.equal(model.provider, PROVIDER_ID);
      assert.equal(model.baseUrl, TEST_BASE_URL);
      assert.deepEqual(model.compat, CHAT_COMPAT);
    }
    for (const model of responses) {
      assert.equal(model.api, "openai-responses");
      assert.deepEqual(model.compat, RESPONSES_COMPAT);
    }
  });

  test("no model declares reasoning or a thinking level map", () => {
    for (const model of buildModels(TEST_BASE_URL, TEST_RATE, "openai-completions")) {
      assert.equal(model.reasoning, false, `${model.id}`);
      assert.equal(model.thinkingLevelMap, undefined, `${model.id}`);
      assert.equal(model.promptCache, undefined, `${model.id}: the cache warmer must never fire here (T21)`);
    }
  });

  test("compat flags are pinned, not inherited from auto-detect", () => {
    // Each of these corrects an auto-detected default for an unknown OpenAI host.
    assert.equal(CHAT_COMPAT.maxTokensField, "max_tokens");
    assert.equal(CHAT_COMPAT.supportsReasoningEffort, false);
    assert.equal(CHAT_COMPAT.supportsStore, false);
    assert.equal(CHAT_COMPAT.supportsDeveloperRole, false);
    assert.equal(CHAT_COMPAT.supportsLongCacheRetention, false);
    assert.equal(CHAT_COMPAT.supportsUsageInStreaming, true);
    assert.equal(CHAT_COMPAT.supportsFinishReason, true);
    assert.equal(RESPONSES_COMPAT.supportsMaxOutputTokens, true);
    assert.equal(RESPONSES_COMPAT.supportsToolSearch, false);
    assert.equal(RESPONSES_COMPAT.supportsLongCacheRetention, false);
  });

  test("the display name is the only place a reroute can ride", () => {
    const model = buildModels(TEST_BASE_URL, TEST_RATE, "openai-completions").find((m) => m.id === "deepseek-chat")!;
    assert.equal(model.id, "deepseek-chat", "the id stays the user's handle");
    assert.match(model.name, /deepseek-v4-flash-0731/);
  });

  test("an unknown id gets conservative limits and a zero price", () => {
    const model = unknownModelToModel("gpt-6.4-imaginary", TEST_BASE_URL, "openai-completions");
    assert.equal(model.id, "gpt-6.4-imaginary");
    assert.deepEqual(model.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    assert.equal(model.contextWindow, 400_000, "gpt-5/gpt-6 family guess");
    const nobody = unknownModelToModel("brand-new-lab-flagship", TEST_BASE_URL, "openai-completions");
    assert.equal(nobody.contextWindow, 32_768);
    assert.equal(nobody.maxTokens, 4_096);
    assert.deepEqual(nobody.input, ["text"]);
  });
});

describe("overlay guesses agree with the generated catalog", () => {
  // The family table lives in scripts/gen-catalog.mjs for the baseline and in
  // models.ts for the overlay. The two cannot share a module (the generator runs
  // before catalog.ts exists), so this test is the glue that keeps them equal.
  test("every generated row matches the overlay's guess", () => {
    for (const entry of CATALOG) {
      assert.equal(guessContextWindow(entry.id), entry.contextWindow, `${entry.id}: window drift`);
      assert.equal(guessMaxTokens(entry.id), entry.maxTokens, `${entry.id}: maxTokens drift`);
      assert.deepEqual(guessInput(entry.id), entry.input, `${entry.id}: modality drift`);
    }
  });
});

describe("surface-typed models", () => {
  test("the two surfaces share every invariant field", () => {
    const chat = entryToModel(CATALOG_BY_ID.get("gpt-4.1")!, TEST_BASE_URL, TEST_RATE, "openai-completions");
    const responses = entryToModel(CATALOG_BY_ID.get("gpt-4.1")!, TEST_BASE_URL, TEST_RATE, "openai-responses");
    const shared = ({ api, compat, ...rest }: Model<string>) => rest;
    assert.deepEqual(shared(chat as Model<string>), shared(responses as Model<string>));
  });
});
