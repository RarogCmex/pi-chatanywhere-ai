#!/usr/bin/env node
/**
 * Generate `catalog.ts` from archived evidence — never hand-edit numbers.
 *
 * Inputs (both archived in `research/`, dated):
 *   1. `research/doc-doc-2694962.md`      ChatAnywhere's "费用标准及模型列表" page
 *                                         (prices in CNY per 1K tokens, plus the
 *                                         per-model tier tables).
 *   2. `research/models-2026-12-14.json`  `GET /v1/models` as answered by a FREE
 *                                         key on 2026-12-14 — i.e. the free
 *                                         catalogue the gateway enforces.
 *
 * Output:
 *   `catalog.ts` — the curated baseline in the *provider's* vocabulary, one row
 *   per chat id, with per-row provenance comments, the measured reroute map, and
 *   the exclusion list (so "known" can mean "decided", pitfalls C28).
 *
 * Why generated: two of the ten worst false claims in the sibling builds came
 * from hand-edited numbers and hand-typed recorded bodies, and a blind
 * `sed 's/37/42/'` once rewrote recorded measurements (L19/L22). A generator
 * makes a refresh one command and keeps reality and the catalog in one place.
 *
 * Usage: node scripts/gen-catalog.mjs
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOC = join(ROOT, "research", "doc-doc-2694962.md");
const LISTING = join(ROOT, "research", "models-2026-12-14.json");
const OUT = join(ROOT, "catalog.ts");
const PRICING_JSON = join(ROOT, "research", "pricing-2026-12-14.json");

const DOC_DATE = "2026-12-14";
const LISTING_DATE = "2026-12-14";
/** House convention: one shared CNY→USD rate across every CNY-billed plugin. */
const CNY_RATE_DATE = "2026-09-15";

// ---------------------------------------------------------------- family table
/**
 * Capability data the gateway does not publish. `GET /v1/models/{id}` is a 404
 * on this gateway (probed 2026-12-14), the absurd-`max_tokens` cap oracle is
 * dead (it answers HTTP 503 with a generic sentence, never a ceiling), and no
 * per-id docs page exists — so windows and output ceilings are *family-informed
 * estimates*, marked `est` in every generated row and `†` in the README. They
 * are deliberately conservative on the output side: pi uses `maxTokens` as a
 * clamp ceiling and a UI figure, and an overstated window delays compaction
 * until the request is already impossible.
 *
 * Order matters: first match wins, most specific first.
 */
const FAMILIES = [
  // ---- OpenAI, measured/known
  [/^gpt-4o-mini(-\d{4}-\d{2}-\d{2})?$/, { context: 128_000, max: 16_384, image: true, note: "OpenAI: 128K in / 16K out" }],
  [/^gpt-4o(-\d{4}-\d{2}-\d{2})?$/, { context: 128_000, max: 16_384, image: true, note: "OpenAI: 128K in / 16K out" }],
  [/^gpt-4\.1-mini(-\d{4}-\d{2}-\d{2})?$/, { context: 1_047_576, max: 32_768, image: true, note: "docs: 1M in / 32K out" }],
  [/^gpt-4\.1(-\d{4}-\d{2}-\d{2})?$/, { context: 1_047_576, max: 32_768, image: true, note: "docs: 1M in / 32K out" }],
  [/^gpt-3\.5-turbo/, { context: 16_385, max: 4_096, image: false, note: "OpenAI: 16K in / 4K out" }],
  [/^gpt-oss-/, { context: 131_072, max: 16_384, image: false, note: "open-weights family" }],
  // ---- gpt-5 / gpt-6: one 400K-class family, priced in 272K bands by the docs
  [/^gpt-5|^gpt-6/, { context: 400_000, max: 32_768, image: true, note: "400K-class family (docs price a 272K band boundary)" }],
  // ---- DeepSeek
  [/^deepseek-/, { context: 128_000, max: 8_192, image: false, note: "DeepSeek: 128K in / 8K out" }],
  // ---- Anthropic / Google / others behind the relay
  [/^claude-/, { context: 200_000, max: 32_000, image: true, note: "200K-class Claude family" }],
  [/^gemini-/, { context: 1_000_000, max: 32_768, image: true, note: "1M-class Gemini family" }],
  [/^qwen/, { context: 131_072, max: 16_384, image: false, note: "Qwen family" }],
  [/^glm-/, { context: 131_072, max: 16_384, image: false, note: "GLM family" }],
  [/^kimi-/, { context: 262_144, max: 16_384, image: false, note: "Kimi family" }],
  [/^minimax-/, { context: 204_800, max: 16_384, image: false, note: "MiniMax family" }],
  [/^hy4/, { context: 131_072, max: 8_192, image: false, note: "Hunyuan family" }],
];

/** Fallback for a family nobody has looked at. Small on purpose (C12). */
const UNKNOWN_FAMILY = { context: 32_768, max: 4_096, image: false, note: "unverified family — conservative defaults" };

/**
 * Non-chat endpoints that must never enter the picker (C13). Also used by the
 * discovery overlay, so an id can be excluded from both places by one rule.
 */
const EXCLUDED_RE =
  /(embed|rerank|tts|whisper|transcri|speech|\baudio\b|image|nano-banana|seedream|sora|veo|kling|ocr|moderation|guard|vision-ocr)/i;

/**
 * Ids excluded for reasons no regex can express. Each carries its reason into
 * the generated file so a later agent does not helpfully re-add it (C28).
 */
const EXCLUDED_IDS = [
  ["/^gpt-5-search-api$/", "search model — billed per search on top of tokens; not a chat model"],
  ["/^o3$|^o3-mini$|^o4-mini$/", "o-series: not probed for max_tokens vs max_completion_tokens; the wrong field 400s on real o-series"],
  ["/-ca$/", "duplicate channel of the same model at ~half price (third-party line); excluded to keep the picker meaningful — pass the id explicitly with --model if you want it"],
];

/**
 * Measured answer-vs-request mismatches (echoed `model` field), from the
 * 30-id free-catalogue sweep of 2026-12-14 (`research/sweep-free-2026-12-14.json`).
 *
 * Two kinds, and only one of them is a warning (C27):
 *   - a dated snapshot / vendor-prefixed spelling of the same model
 *     (gpt-4.1 → gpt-4.1-2025-04-14) — benign, recorded for provenance only;
 *   - a genuinely different model (deepseek-chat → deepseek-v4-flash-0731,
 *     gpt-3.5-turbo → gpt-4o-mini-2024-07-18) — rendered in the display name.
 */
const REROUTES = {
  "deepseek-chat": "deepseek-v4-flash-0731",
  "deepseek-v4-pro": "vanchin/deepseek-v4-pro-0813",
  "gpt-3.5-turbo": "gpt-4o-mini-2024-07-18",
  "gpt-4.1": "gpt-4.1-2025-04-14",
  "gpt-4.1-mini": "gpt-4.1-mini-2025-04-14",
  "gpt-4o": "gpt-4o-2024-11-20",
  "gpt-4o-mini": "gpt-4o-mini-2024-07-18",
  "gpt-5": "gpt-5-2025-08-07",
  "gpt-5-mini": "gpt-5-mini-2025-08-07",
  "gpt-5-nano": "gpt-5-nano-2025-08-07",
  "gpt-5.1": "gpt-5.1-2025-11-13",
  "gpt-5.4": "gpt-5.4-2026-03-05",
  "gpt-5.4-mini": "gpt-5.4-mini-2026-03-17",
  "gpt-5.4-nano": "gpt-5.4-nano-2026-03-17",
  "gpt-5.5": "gpt-5.5-2026-04-24",
  "gpt-5.6-luna": "gpt-5.6-luna-2026-07-09",
  "gpt-5.6-terra": "gpt-5.6-terra-2026-07-09",
  "gpt-6-luna": "gpt-6-luna-2026-09-22",
};

/**
 * Ids where a `max_tokens: 4` probe came back with MORE than 4 completion
 * tokens — the cap is accepted and ignored on that backend (pitfalls L4/L53:
 * "a field the gateway validates is not the same as a field it enforces").
 * Measured 2026-12-14: 7 of 28 answering free ids.
 */
const CAP_IGNORED = new Set([
  "gpt-5.6-sol",
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6.1-sol",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
  "gpt-6.3-astra",
]);

/** Per-id caveats measured on 2026-12-14 that belong next to the price. */
const NOTES = {
  "gpt-5.2": "503 on 4/4 probes 2026-12-14 (three in the sweep + one control) — channel appears down, entry kept until it is confirmed dead (C23)",
  "gpt-6.1-terra": "billed 4090 prompt tokens for a 1-token prompt: this backend injects a hidden ~4K-token preset prefix (3968 cached)",
};

// --------------------------------------------------------------------- parsing
const num = (s) => {
  const m = String(s).match(/-?\d+(?:\.\d+)?/);
  return m ? Number.parseFloat(m[0]) : undefined;
};

/** "0 - 272K" | "> 272K" | ">32K" | "128K - 256K" → threshold in tokens. */
const bandThreshold = (s) => {
  const t = String(s).trim();
  const m = t.match(/([\d.]+)\s*([KM]?)/);
  if (!m) return undefined;
  return Math.round(Number.parseFloat(m[1]) * (m[2] === "K" ? 1_000 : m[2] === "M" ? 1_000_000 : 1));
};

function parseDoc(md) {
  /** id → {input, output, note} in CNY per 1K */
  const base = new Map();
  for (const line of md.split("\n")) {
    if (!line.startsWith("| ")) continue;
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 5) continue;
    const [, id, inputCell, outputCell, supported, ...rest] = cells;
    if (!id || supported !== "支持") continue;
    if (!/1K Tokens/i.test(inputCell) || !/1K Tokens/i.test(outputCell)) continue;
    if (/minute|characters|一张图/i.test(inputCell + outputCell)) continue;
    const input = num(inputCell);
    const output = num(outputCell);
    if (input === undefined || output === undefined) continue;
    const extra = cells.slice(4).join(" ").replace(/^支持\s*/, "").trim();
    base.set(id, { input, output, note: extra });
  }

  /** id → [{above, input, output}] in CNY per 1K for bands above the base */
  const tiers = new Map();
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].match(/^>\s*\*\*(.+?)\*\*\s*$/);
    if (!head) continue;
    const id = head[1].trim();
    const bands = [];
    for (let j = i + 1; j < lines.length && lines[j].startsWith("> |"); j++) {
      const cells = lines[j].replace(/^>\s*/, "").split("|").map((c) => c.trim());
      if (cells.length < 4) continue;
      const [, range, inputCell, outputCell] = cells;
      if (!/1K Tokens/i.test(inputCell)) continue;
      const above = bandThreshold(range);
      const input = num(inputCell);
      const output = num(outputCell);
      if (above === undefined || input === undefined || output === undefined) continue;
      bands.push({ above, input, output });
    }
    if (bands.length) {
      // The first band starts at 0 and is the base price; later bands become
      // pi cost tiers (pi applies the highest matching `inputTokensAbove`).
      tiers.set(id, bands.filter((b) => b.above > 0).sort((a, b) => a.above - b.above));
    }
  }
  return { base, tiers };
}

function familyFor(id) {
  for (const [re, caps] of FAMILIES) if (re.test(id)) return caps;
  return UNKNOWN_FAMILY;
}

/**
 * Is the answered id just a dated snapshot / vendor-prefixed spelling of the id
 * we asked for? Those are benign (gpt-4o-mini → gpt-4o-mini-2024-07-18) and do
 * not belong in the display name. Anything else is a real reroute and does
 * (C27: "Qwen3.8 [→ qwen3.8-max]").
 */
const isBenignAlias = (requested, answered) => {
  const normalized = answered
    .replace(/^-?\d{4}-\d{2}-\d{2}$/, "")
    .replace(/-\d{4}-\d{2}-\d{2}$/, "")
    .replace(/^[^/]+\//, "");
  return normalized === requested || normalized.startsWith(`${requested}-`);
};

// ----------------------------------------------------------------------- build
const md = readFileSync(DOC, "utf8");
const { base, tiers } = parseDoc(md);
const listing = JSON.parse(readFileSync(LISTING, "utf8"));
const freeIds = listing.data.map((m) => m.id);
const freeSet = new Set(freeIds);

const excluded = [];
const rows = [];
for (const [id, price] of [...base.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  if (EXCLUDED_RE.test(id)) {
    excluded.push({ id, reason: "non-chat modality (regex)" });
    continue;
  }
  const skip = EXCLUDED_IDS.find(([re]) => new RegExp(re.slice(1, -1)).test(id));
  if (skip) {
    excluded.push({ id, reason: skip[1] });
    continue;
  }
  const caps = familyFor(id);
  // A tiered id's base row is its first band; the published bands above it
  // become pi cost tiers.
  const bands = tiers.get(id) ?? [];
  rows.push({
    id,
    name: id,
    context: caps.context,
    max: caps.max,
    image: caps.image,
    capsNote: caps.note,
    cnyInput: price.input * 1000,
    cnyOutput: price.output * 1000,
    tiers: bands.map((b) => ({ above: b.above, input: b.input * 1000, output: b.output * 1000 })),
    free: freeSet.has(id),
    answeredAs: REROUTES[id],
    capHonored: !CAP_IGNORED.has(id),
    measuredNote: NOTES[id],
    docNote: price.note.replace(/\s+/g, " ").slice(0, 200),
  });
}

// Ids the live listing exposes that the price page does not carry: register them
// (they answer, so a user can run them) but publish zero price + a note.
for (const id of freeIds) {
  if (rows.some((r) => r.id === id)) continue;
  if (EXCLUDED_RE.test(id)) {
    excluded.push({ id, reason: "non-chat modality (regex, from the live listing)" });
    continue;
  }
  if (EXCLUDED_IDS.some(([re]) => new RegExp(re.slice(1, -1)).test(id))) continue;
  const caps = familyFor(id);
  rows.push({
    id,
    name: id,
    context: caps.context,
    max: caps.max,
    image: caps.image,
    capsNote: caps.note,
    cnyInput: 0,
    cnyOutput: 0,
    tiers: [],
    free: true,
    answeredAs: REROUTES[id],
    capHonored: !CAP_IGNORED.has(id),
    measuredNote: NOTES[id],
    docNote: "",
  });
}

writeFileSync(PRICING_JSON, JSON.stringify({ docDate: DOC_DATE, listingDate: LISTING_DATE, rows, excluded }, null, 2) + "\n");

// --------------------------------------------------------------- README table
/**
 * The README's model table is a *generated* marker region, so it can never drift
 * from the catalog or rot into stale hand-kept counts. `--check` fails if it is
 * stale, which is what makes "take the table from the catalog" a gate instead of
 * a good intention.
 */
const cny = (n) => (n === 0 ? "—" : String(n));
const tableRows = rows.map((row) => {
  const name = row.answeredAs && !isBenignAlias(row.id, row.answeredAs) ? `${row.id} → \`${row.answeredAs}\`` : row.id;
  const lim = `${Math.round(row.context / 1000)}K / ${Math.round(row.max / 1000)}K`;
  return `| \`${name}\` | ${lim} † | ${row.image ? "text+image" : "text"} | ${cny(row.cnyInput)} → ${cny(row.cnyOutput)} | ${row.tiers.length ? "tiered" : "flat"} | ${row.capHonored ? "yes" : "**no**"} | ${row.free ? "yes" : "—"} |`;
});
const table = [
  "<!-- catalog-table:start — generated by scripts/gen-catalog.mjs, do not edit -->",
  `| id | context / max out † | input | CNY per 1M in → out | bands | cap honoured | free key |`,
  `|---|---|---|---|---|---|---|`,
  ...tableRows,
  "<!-- catalog-table:end -->",
].join("\n");

const readmePath = join(ROOT, "README.md");
const README_START = "<!-- catalog-table:start";
const README_END = "<!-- catalog-table:end -->";
if (existsSync(readmePath)) {
  const current = readFileSync(readmePath, "utf8");
  const start = current.indexOf(README_START);
  const end = current.indexOf(README_END);
  if (start !== -1 && end !== -1) {
    const next = current.slice(0, start) + table + current.slice(end + README_END.length);
    if (process.argv.includes("--check")) {
      if (next !== current) {
        console.error(
          "gen-catalog --check: the README model table is stale. Run `npm run catalog` and commit the result.",
        );
        process.exit(1);
      }
    } else if (next !== current) {
      writeFileSync(readmePath, next);
      console.error("gen-catalog: refreshed the README model table");
    }
  } else if (process.argv.includes("--check")) {
    console.error("gen-catalog --check: the README has no catalog-table marker region.");
    process.exit(1);
  }
}

// ------------------------------------------------------------------ emit TS
const q = (s) => JSON.stringify(s);
const lines = [];
lines.push(`/**
 * Curated ChatAnywhere catalog — GENERATED, do not hand-edit.
 *
 *   node scripts/gen-catalog.mjs
 *
 * Sources (both archived in \`research/\`):
 *   prices      docs.chatanywhere.tech "费用标准及模型列表", archived ${DOC_DATE}
 *               (CNY per 1K tokens, converted to CNY per 1M here);
 *   availability GET https://api.chatanywhere.org/v1/models with the free key,
 *               archived ${LISTING_DATE} — \`freeCatalog\` marks the ids that
 *               listing returned, i.e. what a FREE key may run.
 *
 * Prices are the docs' published numbers: never invented, and an id the docs do
 * not price is published at zero with a \`priceNote\` (C7) rather than at a
 * plausible-looking guess. Windows and output ceilings are NOT published per id
 * by this gateway — \`GET /v1/models/{id}\` is a 404 and the absurd-\`max_tokens\`
 * cap oracle is dead here (503, no ceiling disclosed, probed ${LISTING_DATE}) —
 * so every window below is a *family-informed estimate*, marked "est" per row
 * and "†" in the README. Family extraction/compaction behaviour is what makes
 * the estimate safe: it fires early rather than late.
 *
 * Thinking: this gateway has NO usable thinking control. Measured ${LISTING_DATE}:
 *   - \`reasoning_effort\` is accepted (HTTP 200) on gpt-5/gpt-6 ids and produces
 *     no observable reasoning-token change (0 across every cell; free keys are
 *     documented to cap "思考强度" anyway);
 *   - sending \`reasoning_effort\` (chat) or \`reasoning:{effort}\` (responses) to a
 *     NON-reasoning id such as gpt-4o-mini is a reproducible HTTP 503
 *     "模型无返回结果" — the request dies rather than being ignored;
 *   - \`reasoning_tokens\` is reported inconsistently (0 on gpt-5-mini at 64
 *     tokens, 8/8 on gpt-5-nano at 8, 4/4 on deepseek-chat).
 * So every model publishes \`reasoning: false\` and the conversion omits
 * \`thinkingLevelMap\` entirely: pi offers no thinking levels and never sends a
 * thinking field (asserted across the whole catalog × all levels in
 * \`test/wire-format.test.ts\`). pi still *displays* \`reasoning_content\` if the
 * upstream emits it — the T27 rule that \`reasoning: false\` hides the switch,
 * not the model's reasoning.
 */

import type { ThinkingLevelMap } from "@earendil-works/pi-ai";

/**
 * Wire surface this catalog is served on. Both surfaces answer every chat id we
 * probed (2026-12-14: chat + responses for gpt-4o-mini, gpt-5-mini,
 * deepseek-v4.1-flash; tools, streaming and usage all work on both), so the
 * matrix is uniform and \`CHATANYWHERE_SURFACE\` selects one surface for the whole
 * catalog instead of pinning per model.
 */
export type GatewayApi = "openai-responses" | "openai-completions";

/** Chinese yuan per 1M tokens — the unit the account is billed in. */
export interface CnyPrice {
  input: number;
  output: number;
  /** No separate cache-hit or cache-write price is published; kept at 0. */
  cacheRead: number;
  cacheWrite: number;
}

/** pi applies the highest matching \`inputTokensAbove\` to the whole request. */
export interface CnyTier {
  inputTokensAbove: number;
  input: number;
  output: number;
}

export interface CatalogEntry {
  /** Exact gateway id, case-sensitive. */
  id: string;
  /** Display name; a foreign reroute is appended as \`[→ id]\` (C27). */
  name: string;
  contextWindow: number;
  maxTokens: number;
  input: ("text" | "image")[];
  /** No thinking control on this gateway — always false (see the header). */
  thinking: { kind: "none" };
  cny: CnyPrice;
  tiers?: CnyTier[];
  priceNote?: string;
  /** Present when the gateway answered as a different model than the id sent. */
  answeredAs?: string;
  /** False when a \`max_tokens\` cap was measured to be accepted and ignored. */
  capHonored: boolean;
  /** A dated measurement that belongs next to the price. */
  measuredNote?: string;
  /** True when a free key's \`GET /v1/models\` listing contained this id. */
  freeCatalog: boolean;
}

/**
 * Currency. \`ModelCost\` is USD per million and has no currency field, so the
 * catalog keeps CNY and converts at a documented, overridable rate: a stale
 * hard-coded rate is a silently wrong cost report.
 *
 * House convention: every CNY-billed plugin shares ONE rate and date
 * (\`DEFAULT_CNY_PER_USD = 6.7252\`, ${CNY_RATE_DATE}, see pi-bigmodel/models.ts),
 * so cost reports stay comparable across siblings. Override per session with
 * \`CHATANYWHERE_CNY_PER_USD\`.
 */
export const DEFAULT_CNY_PER_USD = 6.7252;

/** Where keys are created and balances/usage live. */
export const API_KEYS_URL = "https://chatanywhere.tech";
export const DOCS_URL = "https://docs.chatanywhere.tech";

export const CATALOG: readonly CatalogEntry[] = [`);

for (const r of rows) {
  const name = r.answeredAs && !isBenignAlias(r.id, r.answeredAs) ? `${r.id} [→ ${r.answeredAs}]` : r.id;
  lines.push(`  {`);
  lines.push(`    id: ${q(r.id)},`);
  lines.push(`    name: ${q(name)},`);
  lines.push(`    // est ${r.capsNote} — no per-id source on this gateway (see header).`);
  lines.push(`    contextWindow: ${r.context},`);
  lines.push(`    maxTokens: ${r.max},`);
  lines.push(`    input: ${r.image ? '["text", "image"]' : '["text"]'},`);
  lines.push(`    thinking: { kind: "none" },`);
  lines.push(`    // CNY/1M from the ${DOC_DATE} price page: ${r.cnyInput === 0 ? "NOT PRICED (zero + note)" : `${r.cnyInput}/${r.cnyOutput} per 1K × 1000`}.`);
  lines.push(`    cny: { input: ${r.cnyInput}, output: ${r.cnyOutput}, cacheRead: 0, cacheWrite: 0 },`);
  if (r.tiers.length) {
    lines.push(`    tiers: [`);
    for (const t of r.tiers) {
      lines.push(`      { inputTokensAbove: ${t.above}, input: ${t.input}, output: ${t.output} },`);
    }
    lines.push(`    ],`);
  }
  if (r.cnyInput === 0) {
    lines.push(`    priceNote: "not priced by the ${DOC_DATE} price page — pi shows $0.00 rather than an invented number",`);
  } else if (r.tiers.length) {
    lines.push(`    priceNote: "tiered input pricing; the highest matching band applies to the whole request",`);
  }
  if (r.answeredAs) lines.push(`    // measured ${LISTING_DATE}: the echoed \`model\` was ${r.answeredAs}.`);
  if (r.answeredAs) lines.push(`    answeredAs: ${q(r.answeredAs)},`);
  if (!r.capHonored) lines.push(`    // measured 2026-12-14: max_tokens: 4 returned more than 4 completion tokens.`);
  lines.push(`    capHonored: ${r.capHonored},`);
  if (r.measuredNote) lines.push(`    measuredNote: ${q(r.measuredNote)},`);
  lines.push(`    freeCatalog: ${r.free},`);
  lines.push(`  },`);
}

lines.push(`];`);
lines.push(`
export const CATALOG_BY_ID: ReadonlyMap<string, CatalogEntry> = new Map(
  CATALOG.map((entry) => [entry.id, entry]),
);

/**
 * Ids deliberately NOT registered, with the reason. This is the second half of
 * "known = registered ∪ excluded" (C28): without it, a listing refresh re-adds
 * an id we already decided against as if it were new.
 */
export const EXCLUDED_IDS: ReadonlySet<string> = new Set(${q(excluded.map((e) => e.id))});

/**
 * The pattern form of the same decisions, for the discovery overlay: an id the
 * listing does not contain today must never sneak back in under a new suffix.
 */
export const EXCLUDED_PATTERNS: readonly { source: string; reason: string }[] = ${JSON.stringify(
  [
    { source: EXCLUDED_RE.source, reason: "non-chat modality (embeddings, TTS/STT, image gen, OCR, rerank)" },
    ...EXCLUDED_IDS.map(([re, reason]) => ({ source: re.slice(1, -1), reason })),
  ],
  null,
  2,
).replace(/\n/g, "\n  ")};

/** Why, in one line per id, for the README's "not registered" table. */
export const EXCLUSION_REASONS: Readonly<Record<string, string>> = {${[
  ...excluded.map((e) => `\n  ${q(e.id)}: ${q(e.reason)},`),
].join("")}
};

/** Ids a free key could run on ${LISTING_DATE} (the live listing). */
export const FREE_CATALOG_IDS: readonly string[] = ${q(rows.filter((r) => r.free).map((r) => r.id))};

/**
 * No thinking control on this gateway, and no level map: a map next to
 * \`reasoning: false\` is a claim that contradicts itself (C28). Kept exported so
 * the invariant test can assert "no model declares one".
 */
export const NO_THINKING_MAP: ThinkingLevelMap | undefined = undefined;
`);

writeFileSync(OUT, lines.join("\n"));

const freeChat = rows.filter((r) => r.free).length;
console.error(
  `gen-catalog: ${rows.length} chat ids (${freeChat} in the free catalogue), ` +
    `${excluded.length} excluded, ${rows.filter((r) => r.tiers.length).length} tiered, ` +
    `${rows.filter((r) => r.cnyInput === 0).length} unpriced → ${OUT.replace(ROOT + "/", "")}`,
);
