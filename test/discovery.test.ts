/**
 * Discovery-overlay tests against the *archived* listing and a stub `fetch`.
 *
 * The archived body is the real `GET /v1/models` answer for a free key on
 * 2026-12-14 — so a curated-catalog regression against reality fails here, in
 * CI, with no key and no network.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { describe } from "node:test";
import type { RefreshModelsContext } from "@earendil-works/pi-ai";
import { CATALOG_BY_ID, FREE_CATALOG_IDS } from "../catalog.ts";
import { buildOverlay, fetchChatAnywhereModels, isExcludedId, parseModelIds, resolveDiscoveryKey } from "../discovery.ts";
import { fingerprintKey, lookupGrantSet } from "../grants.ts";
import { TEST_BASE_URL } from "./helpers.ts";

const archived = JSON.parse(readFileSync(new URL("../research/models-2026-12-14.json", import.meta.url), "utf8"));
const NOW = () => new Date("2026-12-14T12:00:00Z");

function context(overrides: Partial<RefreshModelsContext> = {}): RefreshModelsContext {
  return {
    allowNetwork: true,
    signal: new AbortController().signal,
    publish: async () => true,
    ...overrides,
  } as RefreshModelsContext;
}

describe("parseModelIds", () => {
  test("the archived listing yields exactly the free chat catalogue", () => {
    const ids = parseModelIds(archived);
    assert.deepEqual([...ids].sort(), [...FREE_CATALOG_IDS].sort());
    assert.equal(ids.length, 30);
  });

  test("non-chat ids are dropped, however they are spelled", () => {
    assert.equal(parseModelIds(archived).includes("text-embedding-3-small"), false);
    const synthetic = {
      data: ["text-embedding-3-large", "whisper-1", "gpt-image-2.5-flare", "gemini-nano-banana-3", "gpt-4o-mini-ca", "o3"].map(
        (id) => ({ id }),
      ),
    };
    assert.deepEqual(parseModelIds(synthetic), []);
  });

  test("exclusions include the vendor's own tier-duplicate channel", () => {
    assert.equal(isExcludedId("gpt-5-ca"), true);
    assert.equal(isExcludedId("o4-mini"), true);
    assert.equal(isExcludedId("gpt-5-search-api"), true);
    assert.equal(isExcludedId("gpt-5"), false);
    assert.equal(isExcludedId("deepseek-chat"), false);
  });

  test("malformed payloads are empty, not fatal", () => {
    for (const payload of [null, 42, {}, { data: "x" }, { data: [null, 3, { id: "" }] }]) {
      assert.deepEqual(parseModelIds(payload), []);
    }
    assert.deepEqual(parseModelIds({ data: [{ id: " gpt-4o " }, { id: "gpt-4o" }] }), ["gpt-4o"]);
  });
});

describe("overlay", () => {
  test("only ids the catalog does not know are emitted", () => {
    const overlay = buildOverlay(["gpt-4o-mini", "brand-new-model"], TEST_BASE_URL, "openai-completions");
    assert.equal(overlay.length, 1);
    assert.equal(overlay[0].id, "brand-new-model");
    assert.equal(overlay[0].api, "openai-completions");
    assert.deepEqual(overlay[0].cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, "no invented price");
  });

  test("the overlay never emits an excluded id", () => {
    const overlay = buildOverlay(["gpt-5-ca", "text-embedding-3-small"], TEST_BASE_URL, "openai-completions");
    assert.deepEqual(overlay, []);
  });

  test("the overlay stamps the active surface", () => {
    const overlay = buildOverlay(["brand-new-model"], TEST_BASE_URL, "openai-responses");
    assert.equal(overlay[0].api, "openai-responses");
  });
});

describe("fetchModels", () => {
  const listingBody = JSON.stringify(archived);

  test("records the listing against the key fingerprint and returns the overlay", async () => {
    const grantsFile = join(mkdtempSync(join(tmpdir(), "chatanywhere discovery ")), "grants.json");
    const models = await fetchChatAnywhereModels(TEST_BASE_URL, context({ credential: { type: "api_key", key: "sk-live" } as never }), {
      fetchImpl: (async () => new Response(listingBody, { status: 200 })) as unknown as typeof fetch,
      grantsFile,
      now: NOW,
    });
    // A free key's listing == the curated baseline, so there is nothing to add —
    // and that is the honest result, not an empty provider.
    assert.deepEqual(models, []);
    const record = lookupGrantSet(fingerprintKey("sk-live"), TEST_BASE_URL, { file: grantsFile, now: NOW });
    assert.equal(record?.ids.length, 30);
  });

  test("a new id from the listing becomes an overlay model", async () => {
    const body = JSON.stringify({ object: "list", data: [{ id: "gpt-4o-mini" }, { id: "gpt-7-omega" }] });
    const models = await fetchChatAnywhereModels(TEST_BASE_URL, context(), {
      fetchImpl: (async () => new Response(body, { status: 200 })) as unknown as typeof fetch,
      grantsFile: join(mkdtempSync(join(tmpdir(), "chatanywhere discovery ")), "grants.json"),
      now: NOW,
    });
    assert.deepEqual(models.map((model) => model.id), ["gpt-7-omega"]);
    assert.equal(CATALOG_BY_ID.has("gpt-7-omega"), false);
  });

  test("allowNetwork:false short-circuits before any socket", async () => {
    let called = false;
    const models = await fetchChatAnywhereModels(TEST_BASE_URL, context({ allowNetwork: false }), {
      fetchImpl: (async () => {
        called = true;
        return new Response(listingBody, { status: 200 });
      }) as unknown as typeof fetch,
    });
    assert.deepEqual(models, []);
    assert.equal(called, false, "a network fetch happened during an offline refresh");
  });

  test("failures degrade to the baseline instead of throwing", async () => {
    const grantsFile = join(mkdtempSync(join(tmpdir(), "chatanywhere discovery ")), "grants.json");
    const cases: ((() => Promise<Response>) | Error)[] = [
      () => Promise.resolve(new Response('{"error":"nope"}', { status: 401 })),
      () => Promise.resolve(new Response("not json", { status: 200 })),
      () => Promise.resolve(new Response('{"data":[]}', { status: 200 })),
      new Error("ECONNRESET"),
    ];
    for (const behaviour of cases) {
      const models = await fetchChatAnywhereModels(TEST_BASE_URL, context(), {
        fetchImpl: (async () => {
          if (behaviour instanceof Error) throw behaviour;
          return behaviour();
        }) as unknown as typeof fetch,
        grantsFile,
        now: NOW,
      });
      assert.deepEqual(models, []);
    }
    // No record was written by any of the failed passes.
    assert.equal(lookupGrantSet(fingerprintKey("sk-live"), TEST_BASE_URL, { file: grantsFile, now: NOW }), undefined);
  });

  test("an aborted signal is honoured", async () => {
    const controller = new AbortController();
    controller.abort();
    const models = await fetchChatAnywhereModels(TEST_BASE_URL, context({ signal: controller.signal }), {
      fetchImpl: (async () => {
        throw new Error("must not be called");
      }) as unknown as typeof fetch,
    });
    assert.deepEqual(models, []);
  });
});

describe("key resolution for discovery", () => {
  test("prefers pi's credential, then the env var, and trims both", () => {
    assert.equal(resolveDiscoveryKey({ type: "api_key", key: " sk-cred " }, () => "sk-env"), "sk-cred");
    assert.equal(resolveDiscoveryKey(undefined, () => " sk-env "), "sk-env");
    assert.equal(resolveDiscoveryKey({ type: "api_key", key: "   " }, () => "sk-env"), "sk-env");
    assert.equal(resolveDiscoveryKey(undefined, () => undefined), undefined);
  });
});
