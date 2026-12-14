/**
 * Catalog data invariants — the tests that catch a bad row rather than a bad
 * function. A hand-edited price, a window smaller than its output cap, a
 * non-chat id that slipped in through a refresh, or a reroute recorded for the
 * wrong id all fail here, offline, before any live call.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import {
  CATALOG,
  CATALOG_BY_ID,
  EXCLUDED_IDS,
  EXCLUDED_PATTERNS,
  EXCLUSION_REASONS,
  FREE_CATALOG_IDS,
} from "../catalog.ts";

const listing = JSON.parse(readFileSync(new URL("../research/models-2026-12-14.json", import.meta.url), "utf8")) as {
  data: { id: string }[];
};
const listingIds = listing.data.map((entry) => entry.id);

describe("catalog invariants", () => {
  test("ids are unique and non-empty", () => {
    const ids = CATALOG.map((entry) => entry.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, /^[a-z0-9][a-z0-9._-]*$/i);
  });

  test("the window always accommodates the published output cap", () => {
    for (const entry of CATALOG) {
      assert.ok(
        entry.contextWindow >= entry.maxTokens,
        `${entry.id}: contextWindow ${entry.contextWindow} < maxTokens ${entry.maxTokens}`,
      );
      // pi compacts at contextWindow − reserveTokens (16 384 by default); an
      // output cap above the window would let pi request more than it may send.
      assert.ok(entry.contextWindow > 0 && entry.maxTokens > 0, `${entry.id}: zero limits`);
    }
  });

  test("prices are positive, except a named exemption carrying a priceNote", () => {
    const unpriced = CATALOG.filter((entry) => entry.cny.input === 0 || entry.cny.output === 0);
    for (const entry of unpriced) {
      assert.ok(entry.priceNote, `${entry.id} is unpriced without a priceNote`);
      assert.equal(entry.cny.input, 0, `${entry.id}: half-priced rows are ambiguous — publish 0/0`);
      assert.equal(entry.cny.output, 0, `${entry.id}: half-priced rows are ambiguous — publish 0/0`);
    }
    // The gap between "free" (no note) and "unpriced" (note) is the whole point.
    for (const entry of CATALOG) {
      if (entry.cny.input > 0) assert.doesNotMatch(entry.priceNote ?? "", /not priced/i, `${entry.id} priced but noted unpriced`);
    }
    assert.deepEqual(
      unpriced.map((entry) => entry.id),
      ["gpt-3.5-turbo", "gpt-6.3-astra"],
      "the unpriced set moved — update the README's provenance table with the new ids",
    );
  });

  test("cache tiers are sorted, start above zero and never undercut the base rate", () => {
    for (const entry of CATALOG.filter((row) => row.tiers?.length)) {
      const tiers = entry.tiers!;
      for (let i = 1; i < tiers.length; i++) {
        assert.ok(tiers[i].inputTokensAbove > tiers[i - 1].inputTokensAbove, `${entry.id}: tiers unsorted`);
      }
      assert.ok(tiers[0].inputTokensAbove > 0, `${entry.id}: first band must be a real input threshold`);
      // The docs' second band is at least as expensive as the first.
      assert.ok(tiers[0].input >= entry.cny.input, `${entry.id}: tier cheaper than base`);
      assert.ok(tiers[0].output >= entry.cny.output, `${entry.id}: tier output cheaper than base`);
    }
  });

  test("no cache-hit price is invented", () => {
    // No cache column is published for this gateway; a non-zero cacheRead would
    // under-report cost on every cached prompt forever.
    for (const entry of CATALOG) {
      assert.equal(entry.cny.cacheRead, 0, `${entry.id}: cacheRead must stay 0`);
      assert.equal(entry.cny.cacheWrite, 0, `${entry.id}: cacheWrite must stay 0`);
      assert.ok(entry.cny.output >= entry.cny.input * 0.5, `${entry.id}: suspicious input/output ratio`);
    }
  });

  test("no model claims a thinking control", () => {
    for (const entry of CATALOG) assert.equal(entry.thinking.kind, "none", `${entry.id}`);
  });

  test("no non-chat modality is registered", () => {
    for (const entry of CATALOG) {
      for (const { source } of EXCLUDED_PATTERNS) {
        assert.equal(
          new RegExp(source, "i").test(entry.id),
          false,
          `${entry.id} matches the exclusion pattern ${source}`,
        );
      }
    }
  });

  test("the free catalogue's chat ids are all registered and marked", () => {
    const registered = new Set(CATALOG.map((entry) => entry.id));
    const freeChat = listingIds.filter((id) => registered.has(id));
    assert.deepEqual([...freeChat].sort(), [...FREE_CATALOG_IDS].sort());
    for (const id of FREE_CATALOG_IDS) {
      assert.equal(CATALOG_BY_ID.get(id)?.freeCatalog, true, `${id} is free but not marked`);
    }
    // Embedding ids are in the listing and must be excluded, not registered.
    assert.ok(listingIds.includes("text-embedding-3-small"));
    assert.equal(registered.has("text-embedding-3-small"), false);
  });

  test('"known" means "decided": every listing id is registered or explicitly excluded', () => {
    const known = new Set([...CATALOG.map((entry) => entry.id), ...EXCLUDED_IDS]);
    for (const id of listingIds) {
      const excluded =
        known.has(id) || EXCLUDED_PATTERNS.some(({ source }) => new RegExp(source, "i").test(id));
      assert.ok(excluded, `${id} is in neither the catalog nor the exclusion list — a refresh would re-add it`);
    }
  });

  test("every exclusion has a human-readable reason", () => {
    for (const id of EXCLUDED_IDS) assert.ok(EXCLUSION_REASONS[id], `${id} has no reason`);
    for (const [id, reason] of Object.entries(EXCLUSION_REASONS)) assert.ok(reason.length > 10, `${id}: reason too thin`);
  });

  test("the sweep's measured answers are recorded, and only foreign reroutes ride the display name", () => {
    const sweep = JSON.parse(
      readFileSync(new URL("../research/sweep-free-2026-12-14.json", import.meta.url), "utf8"),
    ) as { rows: { id: string; status: number; answeredAs?: string }[] };

    // Every id that answered in the 2026-12-14 free-catalogue sweep and echoed a
    // different model must be recorded here — that is the drift gate (C27).
    for (const row of sweep.rows.filter((entry) => entry.status === 200 && entry.answeredAs && entry.answeredAs !== entry.id)) {
      assert.equal(
        CATALOG_BY_ID.get(row.id)?.answeredAs,
        row.answeredAs,
        `${row.id}: sweep answered as ${row.answeredAs}, catalog records ${CATALOG_BY_ID.get(row.id)?.answeredAs}`,
      );
    }

    // The display name is the only place a *foreign* reroute can ride: a dated
    // snapshot of the same family is noise, not a warning.
    const displayed = CATALOG.filter((entry) => entry.name.includes("[→")).map((entry) => entry.id).sort();
    assert.deepEqual(displayed, ["deepseek-chat", "gpt-3.5-turbo"]);
    assert.equal(CATALOG_BY_ID.get("deepseek-chat")?.name, "deepseek-chat [→ deepseek-v4-flash-0731]");
    assert.equal(CATALOG_BY_ID.get("gpt-3.5-turbo")?.name, "gpt-3.5-turbo [→ gpt-4o-mini-2024-07-18]");
    assert.equal(CATALOG_BY_ID.get("gpt-4.1")?.name, "gpt-4.1", "a snapshot alias is not a reroute");
    assert.equal(CATALOG_BY_ID.get("gpt-4.1")?.answeredAs, "gpt-4.1-2025-04-14", "but it is recorded");
  });

  test("cap enforcement measured by the sweep matches the catalog flag", () => {
    const sweep = JSON.parse(
      readFileSync(new URL("../research/sweep-free-2026-12-14.json", import.meta.url), "utf8"),
    ) as { cap: number; rows: { id: string; status: number; completionTokens?: number }[] };
    const overCap = sweep.rows
      .filter((row) => row.status === 200 && (row.completionTokens ?? 0) > sweep.cap)
      .map((row) => row.id)
      .sort();
    const flagged = CATALOG.filter((entry) => !entry.capHonored).map((entry) => entry.id).sort();
    assert.deepEqual(flagged, overCap, "capHonored disagrees with the sweep that measured it");
    assert.ok(flagged.length > 0, "the sweep found ids whose cap is ignored — keep them flagged");
  });

  test("dated measured caveats stay next to the rows they describe", () => {
    assert.match(CATALOG_BY_ID.get("gpt-5.2")?.measuredNote ?? "", /503 on 4\/4 probes/);
    assert.match(CATALOG_BY_ID.get("gpt-6.1-terra")?.measuredNote ?? "", /4090 prompt tokens/);
  });

  test("flagship rows match the published price table", () => {
    // CNY per 1M, from the 2026-12-14 page: gpt-4o-mini 0.00105/0.0042 per 1K.
    assert.deepEqual(CATALOG_BY_ID.get("gpt-4o-mini")?.cny, { input: 1.05, output: 4.2, cacheRead: 0, cacheWrite: 0 });
    assert.deepEqual(CATALOG_BY_ID.get("gpt-5-nano")?.cny, { input: 0.35, output: 2.8, cacheRead: 0, cacheWrite: 0 });
    assert.deepEqual(CATALOG_BY_ID.get("deepseek-chat")?.cny, { input: 1.2, output: 1.8, cacheRead: 0, cacheWrite: 0 });
    // A tiered row: base band 0.056/0.28, second band 0.112/0.42 per 1K.
    assert.deepEqual(CATALOG_BY_ID.get("gpt-6.2-astra")?.tiers, [
      { inputTokensAbove: 272_000, input: 112, output: 420 },
    ]);
  });
});
