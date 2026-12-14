/**
 * Free-catalogue sweep — every id a FREE key may call, one tiny call each.
 *
 * What it buys per id (2026-12-14):
 *   - does the id still answer at all (and with which HTTP status);
 *   - which model actually answered (the echoed `model` field) — the only
 *     warning an aggregator gives about a reroute (C27);
 *   - whether usage is reported and whether the cap is honoured;
 *   - whether the catalogue's recorded reroute is still true.
 *
 * Cost: 30 calls × (≈10 prompt + ≤4 completion tokens). The expensive ids in the
 * free catalogue (gpt-6-astra at ¥70/¥350 per 1M) cost ≈¥0.002 per call at these
 * caps, so the whole sweep is well under ¥0.03.
 *
 * Bounds: `max_tokens: 4`, `"hi"` prompt, 2.2 s pacing (a free key has a daily
 * REQUEST cap — 429 means "stop", not "retry harder"), one 30 s back-off.
 *
 * Usage: node research/sweep-free-2026-12-14.ts
 */

import { writeFileSync } from "node:fs";
import { CATALOG_BY_ID, FREE_CATALOG_IDS } from "../catalog.ts";
import { resolveBaseUrl } from "../models.ts";

const BASE = resolveBaseUrl();
const KEY = process.env.CHATANYWHERE_API_KEY?.trim();
if (!KEY) {
  console.error("set CHATANYWHERE_API_KEY (or source secret.env) first");
  process.exit(1);
}

const PACE_MS = 2200;
const CAP = 4;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Row {
  id: string;
  status: number;
  answeredAs?: string;
  reroute: boolean;
  recordedReroute?: string;
  rerouteDrift?: string;
  finish?: string;
  contentChars?: number;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  ms: number;
  error?: string;
}

const rows: Row[] = [];

async function probe(id: string, attempt = 0): Promise<Row> {
  const started = Date.now();
  try {
    const response = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model: id,
        messages: [{ role: "user", content: "hi" }],
        max_tokens: CAP,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (response.status === 429 && attempt === 0) {
      console.error(`  ${id}: 429 — backing off 30 s (daily/rate cap), retrying once`);
      await sleep(30_000);
      return probe(id, 1);
    }
    const text = await response.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    const choice = json?.choices?.[0];
    const usage = json?.usage;
    const answeredAs: string | undefined = json?.model;
    const recorded = CATALOG_BY_ID.get(id)?.answeredAs;
    const reroute = Boolean(answeredAs && answeredAs !== id);
    // A drift is "the answer changed and the catalogue does not say so". Compare
    // both sides normalized on the id part: a dated snapshot may roll forward
    // without becoming a different model, and a recorded snapshot is still only
    // an alias of the id the user asked for.
    const normalize = (value: string) =>
      value.replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/^[^/]+\//, "");
    const benign = normalize(answeredAs ?? "") === normalize(id);
    const drift = reroute && !benign && (!recorded || normalize(recorded) !== normalize(answeredAs))
        ? `${answeredAs} (catalog says ${recorded ?? "no reroute"})`
        : undefined;
    return {
      id,
      status: response.status,
      answeredAs,
      reroute,
      recordedReroute: recorded,
      rerouteDrift: drift,
      finish: choice?.finish_reason,
      contentChars: typeof choice?.message?.content === "string" ? choice.message.content.length : 0,
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
      reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens,
      ms: Date.now() - started,
      error: response.ok ? undefined : (json?.error?.message ?? text.slice(0, 160)),
    };
  } catch (error) {
    return { id, status: 0, reroute: false, ms: Date.now() - started, error: String(error) };
  }
}

console.log(`sweep: ${FREE_CATALOG_IDS.length} free ids on ${BASE}, cap=${CAP}, pace=${PACE_MS}ms\n`);
for (const id of FREE_CATALOG_IDS) {
  const row = await probe(id);
  rows.push(row);
  const bits = [
    String(row.status).padEnd(3),
    row.answeredAs?.padEnd(28) ?? "-".repeat(28),
    row.reroute ? "REROUTE" : "       ",
    `in=${row.promptTokens ?? "?"} out=${row.completionTokens ?? "?"} rsn=${row.reasoningTokens ?? 0}`,
    `chars=${row.contentChars ?? "?"}`,
    row.ms > 0 ? `${(row.ms / 1000).toFixed(1)}s` : "",
    row.error ? `ERR ${row.error.slice(0, 60)}` : "",
  ];
  console.log(`${id.padEnd(26)} ${bits.join(" ")}`);
  await sleep(PACE_MS);
}

const ok = rows.filter((row) => row.status === 200);
const reroutes = rows.filter((row) => row.reroute);
const drifts = rows.filter((row) => row.rerouteDrift);
const failed = rows.filter((row) => row.status !== 200);
const totalIn = rows.reduce((sum, row) => sum + (row.promptTokens ?? 0), 0);
const totalOut = rows.reduce((sum, row) => sum + (row.completionTokens ?? 0), 0);

console.log(`\nanswered: ${ok.length}/${rows.length}   reroutes: ${reroutes.length}   drift: ${drifts.length}`);
for (const row of reroutes) {
  console.log(`  reroute ${row.id} → ${row.answeredAs}${row.rerouteDrift ? `  ⚠ ${row.rerouteDrift}` : "  (recorded)"}`);
}
for (const row of failed) console.log(`  FAILED ${row.id}: HTTP ${row.status} ${row.error?.slice(0, 120)}`);
console.log(`spent: ${totalIn} prompt + ${totalOut} completion tokens (${rows.length} requests of the free daily cap)`);

writeFileSync(
  new URL("./sweep-free-2026-12-14.json", import.meta.url),
  `${JSON.stringify({ date: new Date().toISOString(), base: BASE, cap: CAP, rows }, null, 2)}\n`,
);
