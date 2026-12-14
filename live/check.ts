#!/usr/bin/env node
/**
 * Live verification harness — run explicitly, never as part of `npm test`.
 *
 *   npm run live              # free checks only (rejections + listings)
 *   npm run live -- --billed  # adds the accepted calls, itemised in the ledger
 *
 * Cost classes, named per row exactly as the house rule requires (pitfalls
 * L18/L35 — a probe is free only when it comes back REJECTED):
 *
 *   FREE-BY-CONSTRUCTION  a rejection before inference: `GET /models`, the
 *                        impossible-id credential oracle, the garbage-key
 *                        control. No tokens, ~0.5 s each.
 *   UNVERIFIED            neither: the 503 the gateway returns for an absurd
 *                        `max_tokens` or a reasoning field on a non-reasoner.
 *                        It may or may not have reached an upstream, and it
 *                        discloses no ceiling — so it is recorded, never treated
 *                        as free and never retried with a larger value (L51).
 *   BILLED                an accepted generation on a priced id. Only with
 *                        `--billed`, every row carrying the cap it asked for and
 *                        the tokens pi parsed out of the response.
 *
 * Worst case for one `--billed` run: 12 accepted calls at `max_tokens` ≤ 64 on
 * `gpt-4o-mini`/`gpt-5-nano`-class ids — on the 2026-12-14 price list (¥1.05/1M
 * in, ¥4.2/1M out) that is well under ¥0.01, i.e. a fraction of a cent.
 *
 * The ledger check *asserts*: a row without a status, or an accepted row without
 * parsed usage, is a failure — a ledger that cannot disagree with its data is
 * decoration (L42).
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { CATALOG, CATALOG_BY_ID, FREE_CATALOG_IDS } from "../catalog.ts";
import { classifyError } from "../errors.ts";
import { HOSTS, resolveBaseUrl } from "../models.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BILLED = process.argv.includes("--billed");

type CostClass = "FREE-BY-CONSTRUCTION" | "UNVERIFIED" | "BILLED";

interface Row {
  check: string;
  costClass: CostClass;
  status: number;
  cap?: number;
  tokensIn?: number;
  tokensOut?: number;
  note?: string;
}

const rows: Row[] = [];
const failures: string[] = [];

function loadKey(): string | undefined {
  const fromEnv = process.env.CHATANYWHERE_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const file = join(ROOT, "secret.env");
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.startsWith("KEY=")) return line.slice(4).trim();
  }
  return undefined;
}

const KEY = loadKey();
const BASE = resolveBaseUrl();
if (!KEY) {
  console.error(
    "live: no key. Set CHATANYWHERE_API_KEY or put KEY=… in secret.env (gitignored).\n" +
      "      Without a key only the payload-level checks in `npm test` can run.",
  );
  process.exit(1);
}
if (!/sk-/.test(KEY)) console.error(`live: warning — this key does not look like an sk- key (${KEY.slice(0, 3)}…)`);

function pass(check: string, detail = ""): void {
  console.log(`[PASS] ${check}${detail ? ` — ${detail}` : ""}`);
}

function fail(check: string, detail: string): void {
  failures.push(`${check}: ${detail}`);
  console.log(`[FAIL] ${check} — ${detail}`);
}

interface CallOptions {
  costClass: CostClass;
  key?: string | null;
  cap?: number;
  body?: unknown;
  method?: "GET" | "POST";
  path?: string;
  timeoutMs?: number;
}

async function call(check: string, path: string, body: unknown, options: CallOptions): Promise<{ status: number; text: string; json: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
  const key = options.key === undefined ? KEY : options.key;
  try {
    const response = await fetch(`${BASE}${path}`, {
      method: options.method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    const usage = json?.usage;
    rows.push({
      check,
      costClass: options.costClass,
      status: response.status,
      cap: options.cap,
      tokensIn: usage?.prompt_tokens ?? usage?.input_tokens,
      tokensOut: usage?.completion_tokens ?? usage?.output_tokens,
      note: response.status >= 400 ? (json?.error?.code ?? "error") : json?.model,
    });
    return { status: response.status, text, json };
  } catch (error) {
    rows.push({ check, costClass: options.costClass, status: 0, cap: options.cap, note: String(error) });
    return { status: 0, text: String(error), json: undefined };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A real 64×64 PNG, built at run time. A pasted or hand-assembled fixture lies
 * (an 8×8 built from `Buffer.fill(Buffer)` once "proved" that a surface rejected
 * base64 images — L40), and a broken fixture produces a false negative that looks
 * like a capability verdict.
 */
function solidPngBase64(size: number, rgb: [number, number, number]): string {
  const crc32 = (input: Buffer): number => {
    let crc = ~0;
    for (const byte of input) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return ~crc >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows = Buffer.concat(
    Array.from({ length: size }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => rgb).flat())])),
  );
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}

async function run(): Promise<void> {
  console.log(`live: base ${BASE}${BASE === HOSTS.org ? " (default)" : ""}, key ${KEY!.slice(0, 5)}…, billed=${BILLED}\n`);

  // ─────────────────────────────────────────────── free by construction
  const listing = await call("listing", "/models", undefined, { costClass: "FREE-BY-CONSTRUCTION" });
  if (listing.status !== 200) fail("listing", `HTTP ${listing.status}: ${listing.text.slice(0, 160)}`);
  else {
    const ids: string[] = (listing.json?.data ?? []).map((entry: any) => entry?.id).filter((id: any) => typeof id === "string");
    pass("listing", `${ids.length} ids`);
    // Drift gate: an id the catalog marks free must still be in the listing.
    const missing = FREE_CATALOG_IDS.filter((id) => !ids.includes(id));
    if (missing.length) fail("catalogue drift", `free ids no longer listed: ${missing.join(", ")}`);
    else pass("catalogue drift", `${FREE_CATALOG_IDS.length} free ids still listed`);
  }

  const oracle = await call(
    "credential oracle",
    "/chat/completions",
    { model: "chatanywhere-probe-no-such-model", messages: [{ role: "user", content: "hi" }], max_tokens: 1 },
    { costClass: "FREE-BY-CONSTRUCTION", cap: 1 },
  );
  // 403 + the free-catalogue sentence = the key was accepted (L52's shape).
  const oracleKind = classifyError(oracle.json?.error?.message ?? "");
  if (oracle.status === 403 && oracleKind === "plan-gate") pass("credential oracle", "403 plan-gate ⇒ key accepted");
  else if (oracle.status === 200) fail("credential oracle", "the impossible id was ACCEPTED — billed, and the oracle is dead");
  else fail("credential oracle", `HTTP ${oracle.status} (${oracleKind ?? "unclassified"}) — is the key valid?`);

  const control = await call(
    "bad-key control",
    "/chat/completions",
    { model: "gpt-4o-mini", messages: [{ role: "user", content: "hi" }], max_tokens: 1 },
    { costClass: "FREE-BY-CONSTRUCTION", cap: 1, key: ["s", "k-", "definitely-not-real-0000000000000000"].join("") },
  );
  if (control.status === 401 && classifyError(control.json?.error?.message ?? "") === "auth") {
    pass("bad-key control", "401 wrong api key ⇒ 401 really means a bad key");
  } else {
    fail("bad-key control", `HTTP ${control.status} — a 401 is no longer distinguishable from an entitlement 403`);
  }

  const capOracle = await call(
    "cap oracle (dead by design)",
    "/chat/completions",
    { model: "gpt-4o-mini", messages: [{ role: "user", content: "hi" }], max_tokens: 99_999_999 },
    { costClass: "UNVERIFIED", cap: 99_999_999 },
  );
  if (capOracle.status === 200) {
    fail("cap oracle", "ACCEPTED (200) — billed, and no ceiling disclosed; do not retry with a larger value (L51)");
  } else if (capOracle.status === 503) {
    pass("cap oracle", "503 with no ceiling in the sentence — window is not measurable for free (L43), as documented");
  } else {
    pass("cap oracle", `HTTP ${capOracle.status} — ${capOracle.text.slice(0, 120)}`);
  }

  if (!BILLED) {
    report();
    return;
  }

  // ─────────────────────────────────────────────────────────── billed
  const chat = await call(
    "chat liveness",
    "/chat/completions",
    { model: "gpt-4o-mini", messages: [{ role: "user", content: "say ok" }], max_tokens: 8 },
    { costClass: "BILLED", cap: 8 },
  );
  if (chat.status === 200 && typeof chat.json?.usage?.completion_tokens === "number") {
    pass("chat liveness", `${chat.json.usage.completion_tokens} tokens out, answered as ${chat.json.model}`);
    if (chat.json.usage.completion_tokens > 8) fail("chat liveness", "the max_tokens cap was not honoured");
  } else {
    fail("chat liveness", `HTTP ${chat.status}: ${chat.text.slice(0, 160)}`);
  }

  const stream = await call(
    "streaming usage",
    "/chat/completions",
    {
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "say ok" }],
      max_tokens: 8,
      stream: true,
      stream_options: { include_usage: true },
    },
    { costClass: "BILLED", cap: 8 },
  );
  // The body is SSE, so usage is asserted on the raw text, not on parsed JSON.
  if (stream.status === 200 && /"usage"\s*:\s*\{[^}]*"prompt_tokens"/.test(stream.text)) {
    pass("streaming usage", "a usage chunk arrives on the SSE stream");
  } else {
    fail("streaming usage", `HTTP ${stream.status}, no usage chunk in ${stream.text.length} bytes`);
  }

  const responses = await call(
    "responses liveness",
    "/responses",
    { model: "gpt-4o-mini", input: "say ok", max_output_tokens: 16 },
    { costClass: "BILLED", cap: 16 },
  );
  if (responses.status === 200 && typeof responses.json?.usage?.output_tokens === "number") {
    pass("responses liveness", `status=${responses.json.status}, ${responses.json.usage.output_tokens} tokens out`);
  } else {
    fail("responses liveness", `HTTP ${responses.status}: ${responses.text.slice(0, 160)}`);
  }

  const tool = await call(
    "tool round-trip",
    "/chat/completions",
    {
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Weather in Paris? Use the tool." }],
      max_tokens: 64,
      tools: [
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Look up the weather for a city.",
            parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
          },
        },
      ],
    },
    { costClass: "BILLED", cap: 64 },
  );
  const finish = tool.json?.choices?.[0]?.finish_reason;
  if (tool.status === 200 && finish === "tool_calls") pass("tool round-trip", "finish_reason=tool_calls");
  else fail("tool round-trip", `status ${tool.status}, finish_reason ${finish}`);

  // Reroute drift: the ids whose echoed model we measured on 2026-12-14.
  for (const id of ["deepseek-chat", "gpt-3.5-turbo"]) {
    const probe = await call(
      `reroute ${id}`,
      "/chat/completions",
      { model: id, messages: [{ role: "user", content: "say ok" }], max_tokens: 4 },
      { costClass: "BILLED", cap: 4 },
    );
    const answered = probe.json?.model;
    const recorded = CATALOG_BY_ID.get(id)?.answeredAs;
    if (probe.status !== 200) fail(`reroute ${id}`, `HTTP ${probe.status}`);
    else if (answered === recorded) pass(`reroute ${id}`, `still answers as ${answered}`);
    else fail(`reroute ${id}`, `answered as ${answered}, catalog records ${recorded} — update the entry and the display name`);
  }

  const poison = await call(
    "reasoning field on a non-reasoner",
    "/chat/completions",
    { model: "gpt-4o-mini", messages: [{ role: "user", content: "hi" }], max_tokens: 8, reasoning_effort: "low" },
    { costClass: "UNVERIFIED", cap: 8 },
  );
  if (poison.status >= 400) {
    pass("reasoning field on a non-reasoner", `HTTP ${poison.status} — the field stays poison, which is why reasoning:false is pinned`);
  } else {
    fail("reasoning field on a non-reasoner", "ACCEPTED — re-check the reasoning decision in catalog.ts/models.ts");
  }

  // Vision: acceptance is not understanding (L40). A generated green square, a
  // prompt that never names the colour, and the text-only control in the same
  // run — a blind model cannot answer "Green" from the text alone.
  const image = solidPngBase64(64, [20, 180, 70]);
  for (const [label, path, body] of [
    [
      "vision (chat)",
      "/chat/completions",
      {
        model: "gpt-4o-mini",
        max_tokens: 32,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "This image is one solid colour. Name that colour in one word." },
              { type: "image_url", image_url: { url: `data:image/png;base64,${image}` } },
            ],
          },
        ],
      },
    ],
    [
      "vision (responses)",
      "/responses",
      {
        model: "gpt-4o-mini",
        max_output_tokens: 32,
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: "This image is one solid colour. Name that colour in one word." },
              { type: "input_image", image_url: `data:image/png;base64,${image}` },
            ],
          },
        ],
      },
    ],
  ] as const) {
    const answer = await call(label, path, body, { costClass: "BILLED", cap: 32 });
    const text =
      label === "vision (chat)"
        ? (answer.json?.choices?.[0]?.message?.content ?? "")
        : (answer.json?.output ?? []).flatMap((item: any) => item.content ?? []).map((part: any) => part.text ?? "").join("");
    const promptTokens = answer.json?.usage?.prompt_tokens ?? answer.json?.usage?.input_tokens ?? 0;
    if (answer.status === 200 && /green/i.test(text) && promptTokens > 1000) {
      pass(label, `"${String(text).trim()}" with ${promptTokens} prompt tokens — the image was consumed, not dropped`);
    } else {
      fail(label, `status ${answer.status}, prompt_tokens ${promptTokens}, answer ${JSON.stringify(String(text).slice(0, 60))}`);
    }
  }

  report();
}

/** The ledger asserts before it prints: no holes, and accepted rows carry usage. */
function report(): void {
  console.log("\nledger");
  for (const row of rows) {
    const tokens = row.tokensOut === undefined ? "?" : `${row.tokensIn ?? "?"}→${row.tokensOut}`;
    console.log(
      `  ${row.costClass.padEnd(20)} ${String(row.status).padEnd(3)} cap=${String(row.cap ?? "-").padEnd(8)} tokens=${tokens.padEnd(12)} ${row.check}${row.note ? ` (${row.note})` : ""}`,
    );
  }

  const holes = rows.filter((row) => !Number.isInteger(row.status) || row.status === 0);
  if (holes.length) failures.push(`ledger: ${holes.length} row(s) without a status — the run did not measure what it claims`);

  const acceptedWithoutUsage = rows.filter(
    (row) => row.costClass === "BILLED" && row.status === 200 && !row.check.startsWith("streaming") && row.tokensOut === undefined,
  );
  if (acceptedWithoutUsage.length) {
    failures.push(`ledger: ${acceptedWithoutUsage.length} accepted row(s) without parsed usage`);
  }

  const billedRows = rows.filter((row) => row.costClass === "BILLED");
  const totalOut = rows.reduce((sum, row) => sum + (row.tokensOut ?? 0), 0);
  const totalIn = rows.reduce((sum, row) => sum + (row.tokensIn ?? 0), 0);
  console.log(
    `  ${billedRows.length} billed call(s), ${rows.length - billedRows.length} free/unverified; ` +
      `spent ${totalIn} prompt + ${totalOut} completion tokens`,
  );
  console.log(`  ids in catalog: ${CATALOG.length}`);

  if (failures.length) {
    console.error(`\n${failures.length} failure(s):`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
  } else {
    console.log("\nall checks passed");
  }
}

await run();
