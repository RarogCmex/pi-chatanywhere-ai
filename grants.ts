/**
 * Per-key grant cache: what a key's `GET /v1/models` listing actually answered.
 *
 * Why this exists. A free ChatAnywhere key may only run the ids in the free
 * catalogue; every other id is refused with `403 免费API仅可使用免费模型目录中的模型`
 * (measured 2026-12-14). The listing is the only cheap source of that set, and it
 * is fetched asynchronously, while `filterModels` — the hook pi calls to build
 * the picker — is **synchronous**. So the discovery pass records the listing's
 * id set here and `filterModels` replays it synchronously (the modelverse/xkiro
 * grant-cache shape).
 *
 * Rules that keep it honest (all four are tested):
 *   - **Fingerprint only.** `sha256(key)` truncated to 32 hex chars; the raw key
 *     never touches disk (A21).
 *   - **Fail open on the unknown.** No record, a stale record, an empty id set,
 *     a corrupt file, or an unreadable directory ⇒ return every model. An
 *     unmeasured account is never treated as denied.
 *   - **Fail closed on the known.** A fresh, non-empty record is a measurement:
 *     ids outside it are hidden from the picker.
 *   - **Escape hatch.** `CHATANYWHERE_GATE=off` disables the filter entirely, so
 *     a wrong verdict is a configuration change rather than a bug report.
 *
 * Hiding a model does not block it: `--model chatanywhere/<id>` is accepted as a
 * custom model id and still reaches the gateway, where it gets the free-catalogue
 * 403. That 403 is pre-billing, so the transport layer needs no preflight gate
 * here (unlike a provider whose gated calls burn credits).
 */

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const GATE_ENV_VAR = "CHATANYWHERE_GATE";
export const GRANTS_FILE_NAME = "chatanywhere-grants.json";

/** How long a recorded listing is trusted. A week: long enough to survive a few
 *  sessions, short enough that a paid key is not hidden by an ancient free-tier
 *  listing. */
export const GRANT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface GrantRecord {
  /** Model ids the key's listing returned, verbatim. */
  ids: string[];
  /** ISO timestamp of the listing that produced them. */
  at: string;
  /** Base URL the listing came from, so a host switch invalidates the record. */
  host: string;
}

export interface GrantsFile {
  version: 1;
  keys: Record<string, GrantRecord>;
}

const EMPTY: GrantsFile = { version: 1, keys: {} };

/**
 * pi's agent directory. Mirrors `getAgentDir()` (`dist/config.js:517`, pi 1.10.0)
 * — `PI_CODING_AGENT_DIR` (what `--agent-dir` sets) with `~/` expansion, else
 * `~/.pi/agent` — resolved **per call**, because pi sets the variable after some
 * modules have already loaded (the file's own comment warns about this).
 * Re-implemented rather than imported so every module but `index.ts` stays
 * loadable by plain Node.
 */
export function agentDir(env: (name: string) => string | undefined = (n) => process.env?.[n]): string {
  const override = env("PI_CODING_AGENT_DIR")?.trim();
  if (override) {
    if (override === "~") return homedir();
    if (override.startsWith("~/")) return join(homedir(), override.slice(2));
    return override;
  }
  return join(homedir(), ".pi", "agent");
}

export function grantsPath(dir: string = agentDir()): string {
  return join(dir, GRANTS_FILE_NAME);
}

/** Stable, non-reversible handle for a key. Never the key itself. */
export function fingerprintKey(key: string): string {
  return createHash("sha256").update(key.trim()).digest("hex").slice(0, 32);
}

/** Read a grants file, dropping anything that does not match the shape. */
export function parseGrants(raw: string): GrantsFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...EMPTY, keys: {} };
  }
  if (typeof parsed !== "object" || parsed === null) return { ...EMPTY, keys: {} };
  const keys = (parsed as { keys?: unknown }).keys;
  if (typeof keys !== "object" || keys === null) return { ...EMPTY, keys: {} };
  const clean: Record<string, GrantRecord> = {};
  for (const [fp, value] of Object.entries(keys as Record<string, unknown>)) {
    if (!/^[0-9a-f]{32}$/.test(fp)) continue;
    if (typeof value !== "object" || value === null) continue;
    const { ids, at, host } = value as { ids?: unknown; at?: unknown; host?: unknown };
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) continue;
    if (typeof at !== "string" || typeof host !== "string") continue;
    clean[fp] = { ids: [...new Set(ids as string[])], at, host };
  }
  return { version: 1, keys: clean };
}

function readFile(file: string): GrantsFile {
  try {
    if (!existsSync(file)) return { ...EMPTY, keys: {} };
    return parseGrants(readFileSync(file, "utf8"));
  } catch {
    return { ...EMPTY, keys: {} };
  }
}

/** Write atomically (tmp + rename) at mode 0600. Never throws into pi. */
function writeFileAtomic(file: string, data: GrantsFile): boolean {
  try {
    mkdirSync(join(file, ".."), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, file);
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows: chmod masks are meaningless; the rename already applied. */
    }
    return true;
  } catch {
    return false;
  }
}

// In-memory mirror, so `filterModels` never touches disk twice and a refresh in
// this process is visible immediately. Keyed by path: a single global cache would
// serve one directory's state to another (and to every test).
let cache: { file: string; data: GrantsFile } | undefined;

/** Test hook: forget the in-memory copy (the disk copy is the durable one). */
export function clearGrantsCache(): void {
  cache = undefined;
}

function load(file: string): GrantsFile {
  if (cache?.file !== file) cache = { file, data: readFile(file) };
  return cache.data;
}

export interface RecordOptions {
  /** Injectables for tests: clock and path. */
  now?: () => Date;
  file?: string;
}

/**
 * Record a successful listing against a key fingerprint. Skips the write when
 * nothing changed, so 30 pi instances starting together do not churn the file
 * (C15) — the freshness stamp moves only when the id set or the host changes,
 * except once per TTL, which is what keeps a record from expiring while it is in
 * daily use.
 */
export function recordGrantSet(
  fingerprint: string,
  ids: readonly string[],
  host: string,
  options: RecordOptions = {},
): void {
  const file = options.file ?? grantsPath();
  const now = options.now?.() ?? new Date();
  const unique = [...new Set(ids)].sort();
  const store = load(file);
  const previous = store.keys[fingerprint];
  const sameIds = previous ? previous.ids.length === unique.length && previous.ids.every((id, i) => id === unique[i]) : false;
  const fresh = previous ? now.getTime() - Date.parse(previous.at) < GRANT_TTL_MS : false;
  if (previous && sameIds && previous.host === host && fresh) return;
  store.keys[fingerprint] = { ids: unique, at: now.toISOString(), host };
  writeFileAtomic(file, store);
}

/** Look up a key's recorded listing, or undefined when unknown/stale/foreign. */
export function lookupGrantSet(
  fingerprint: string,
  host: string,
  options: RecordOptions & { ttlMs?: number } = {},
): GrantRecord | undefined {
  const file = options.file ?? grantsPath();
  const now = (options.now?.() ?? new Date()).getTime();
  const ttl = options.ttlMs ?? GRANT_TTL_MS;
  const record = load(file).keys[fingerprint];
  if (!record) return undefined;
  if (record.host !== host) return undefined;
  if (!record.ids.length) return undefined;
  const at = Date.parse(record.at);
  if (!Number.isFinite(at) || now - at > ttl) return undefined;
  return record;
}

/** True when the picker filter is switched off for this session. */
export function gatingDisabled(env: (name: string) => string | undefined = (n) => process.env?.[n]): boolean {
  const raw = env(GATE_ENV_VAR)?.trim().toLowerCase();
  return raw === "off" || raw === "0" || raw === "false" || raw === "disable" || raw === "disabled";
}
