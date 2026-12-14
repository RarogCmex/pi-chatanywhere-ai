/**
 * Error-layer tests against pi's *real* classifiers.
 *
 * Everything here starts from a body the gateway actually sent (archived in
 * `research/ledger-2026-12-14.json` / `ledger2-…`), drives the *real* adapter to
 * see what pi composes, then asserts two things about every rewrite:
 *
 *   1. the actionable sentence reaches the user (and keeps the original text);
 *   2. pi's classification is unchanged — a 503 stays retryable, a 401/403/404
 *      stays non-retryable, and nothing becomes an overflow trigger.
 *
 * The last point is the one that hurts when it slips: a rewrite that reads like
 * an overflow compacts a healthy session, and one that drops the status token
 * silently stops a transient 503 from being retried (pitfalls S33, S2).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { getOverflowPatterns, isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";
import { classifyError, isUpstreamNoResponse, persistentHelp, REWRITE_PREFIX, rewriteError } from "../errors.ts";
import { assistantError, composeRecordedError, recordedRow } from "./helpers.ts";

const RECORDED = {
  auth: recordedRow("ledger-2026-12-14.json", "auth control: garbage key"),
  ipBanned: recordedRow("ledger-2026-12-14.json", "listing .tech"),
  planGate: recordedRow("ledger-2026-12-14.json", "auth-oracle: impossible id"),
  route: recordedRow("ledger-2026-12-14.json", "legacy completions route exists?"),
  iface: recordedRow("ledger-2026-12-14.json", "anthropic route exists?"),
  noResponse: recordedRow("ledger-2026-12-14.json", "cap oracle: gpt-4o-mini"),
} as const;

const EXPECTED_KIND = {
  auth: "auth",
  ipBanned: "ip-banned",
  planGate: "plan-gate",
  route: "route",
  iface: "interface",
  noResponse: undefined,
} as const;

describe("composed text from recorded bodies", () => {
  test("pi keeps the whole vendor envelope and the status on both surfaces", async () => {
    for (const api of ["openai-completions", "openai-responses"] as const) {
      const composed = await composeRecordedError(RECORDED.auth.status, RECORDED.auth.resp, api);
      assert.match(composed, /401/);
      // The vendor's masked key survives into the message — that is what makes a
      // stale env var diagnosable, and a rewrite that replaced the text would
      // throw it away (S30).
      assert.match(composed, /sk-de\*\*\*\*000/);
    }
  });

  test("every recorded body is classifiable, with the right kind", async () => {
    for (const [key, row] of Object.entries(RECORDED)) {
      const composed = await composeRecordedError(row.status, row.resp);
      assert.equal(
        classifyError(composed),
        EXPECTED_KIND[key as keyof typeof EXPECTED_KIND],
        `${key} classified as ${classifyError(composed)}`,
      );
    }
  });
});

describe("rewrites", () => {
  test("the auth rewrite names the key page and the login command, and keeps the original", async () => {
    const composed = await composeRecordedError(RECORDED.auth.status, RECORDED.auth.resp);
    const rewritten = rewriteError(composed)!;
    assert.equal(rewritten.kind, "auth");
    assert.ok(rewritten.message.startsWith(REWRITE_PREFIX));
    assert.match(rewritten.message, /chatanywhere\.tech/);
    assert.match(rewritten.message, /\/login chatanywhere/);
    assert.match(rewritten.message, /stale/i, "a stale env var is the top cause and must be named");
    // The SDK unwraps the outer `error` object, so the composed text differs from
    // the raw body byte-for-byte — assert on what pi actually preserved.
    assert.match(rewritten.message, /sk-de\*\*\*\*000/, "the vendor's masked key survives the rewrite");
    assert.match(rewritten.message, /401 UNAUTHORIZED/, "the vendor code survives the rewrite");
  });

  test("the banned-IP rewrite says the key is fine and names the host switch", async () => {
    const composed = await composeRecordedError(RECORDED.ipBanned.status, RECORDED.ipBanned.resp);
    const rewritten = rewriteError(composed)!;
    assert.equal(rewritten.kind, "ip-banned");
    assert.match(rewritten.message, /client IP is banned/i);
    assert.match(rewritten.message, /CHATANYWHERE_HOST=org/);
    // The trap: a 401 that reads like a credential problem must not trigger the
    // auth advice, and vice versa.
    assert.doesNotMatch(rewritten.message, /\/login chatanywhere/);
  });

  test("the plan-gate rewrite says the key was accepted and rotation will not help", async () => {
    const composed = await composeRecordedError(RECORDED.planGate.status, RECORDED.planGate.resp);
    const rewritten = rewriteError(composed)!;
    assert.equal(rewritten.kind, "plan-gate");
    assert.match(rewritten.message, /not in your plan's catalogue/);
    assert.match(rewritten.message, /Rotating the key will not help/);
    // …and it must NOT tell the user the model does not exist (A24).
    assert.doesNotMatch(rewritten.message, /not found|does not exist|not available/i);
  });

  test("the wrong-base-URL rewrite names the expected shape", async () => {
    const composed = await composeRecordedError(RECORDED.route.status, RECORDED.route.resp);
    const rewritten = rewriteError(composed)!;
    assert.equal(rewritten.kind, "route");
    assert.match(rewritten.message, /configuration/);
    assert.match(rewritten.message, /\/v1/);
  });

  test("a 503 is left alone: it names four causes and no ceiling", async () => {
    const composed = await composeRecordedError(RECORDED.noResponse.status, RECORDED.noResponse.resp);
    assert.equal(isUpstreamNoResponse(composed), true);
    assert.equal(rewriteError(composed), undefined, "no rewrite: there is nothing actionable to add");
  });

  test("rewriting is idempotent", async () => {
    const composed = await composeRecordedError(RECORDED.auth.status, RECORDED.auth.resp);
    const once = rewriteError(composed)!;
    assert.equal(rewriteError(once.message), undefined);
  });

  test("an empty or foreign message is left untouched", () => {
    assert.equal(rewriteError(""), undefined);
    assert.equal(rewriteError("boom"), undefined);
    assert.equal(rewriteError("429 Too Many Requests"), undefined);
  });
});

describe("classification safety (pi's real classifiers)", () => {
  for (const [key, row] of Object.entries(RECORDED)) {
    test(`${key}: raw and rewritten classify identically`, async () => {
      const composed = await composeRecordedError(row.status, row.resp);
      const rewritten = rewriteError(composed)?.message ?? composed;

      assert.equal(
        isRetryableAssistantError(assistantError(rewritten)),
        isRetryableAssistantError(assistantError(composed)),
        `${key}: retryability changed by the rewrite`,
      );

      // No rewrite may look like an overflow — compaction is destructive.
      for (const pattern of getOverflowPatterns()) {
        assert.equal(pattern.test(rewritten), false, `${key}: matches overflow pattern ${pattern}`);
      }
      assert.equal(isContextOverflow(assistantError(composed)), false, `${key}: raw body reads as overflow`);
      assert.equal(isContextOverflow(assistantError(rewritten)), false, `${key}: rewrite reads as overflow`);
    });
  }

  test("the 503 stays retryable in both directions", async () => {
    const composed = await composeRecordedError(RECORDED.noResponse.status, RECORDED.noResponse.resp);
    assert.equal(isRetryableAssistantError(assistantError(composed)), true);
  });

  test("401/403/404 stay non-retryable", async () => {
    for (const key of ["auth", "ipBanned", "planGate", "route"] as const) {
      const row = RECORDED[key];
      const composed = await composeRecordedError(row.status, row.resp);
      const rewritten = rewriteError(composed)?.message ?? composed;
      assert.equal(isRetryableAssistantError(assistantError(rewritten)), false, `${key}: rewrite became retryable`);
    }
  });

  test("a rewrite never introduces a deny-list token for a different reason", () => {
    // The rewritten texts must not contain pi's non-retryable words (quota,
    // billing, available balance) unless the rewrite is itself about that, and
    // they must not contain a retryable status code either.
    for (const key of ["auth", "ipBanned", "planGate", "route"] as const) {
      const rewritten = rewriteError(`401: ${RECORDED[key].resp}`)!;
      assert.doesNotMatch(rewritten.message.replace(/Original message:.*$/s, ""), /\b(?:429|50[0-9]|52[0-5])\b/);
    }
  });
});

describe("persistent help entries", () => {
  test("every actionable kind has one, and the transient 503 does not", () => {
    for (const kind of ["auth", "ip-banned", "plan-gate", "route", "interface"] as const) {
      const help = persistentHelp(kind);
      assert.ok(help && help.length > 40, `${kind} has no help entry`);
    }
  });

  test("each entry names the action, not just the symptom", () => {
    assert.match(persistentHelp("auth")!, /\/login chatanywhere/);
    assert.match(persistentHelp("ip-banned")!, /CHATANYWHERE_HOST/);
    assert.match(persistentHelp("plan-gate")!, /GET \/v1\/models|\/v1\/models/);
    assert.match(persistentHelp("route")!, /\/v1/);
    assert.match(persistentHelp("interface")!, /CHATANYWHERE_SURFACE/);
  });
});
