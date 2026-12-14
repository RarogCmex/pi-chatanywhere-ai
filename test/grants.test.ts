/**
 * Grant-cache tests: the file that lets a synchronous picker filter replay an
 * asynchronous listing. Every failure mode must fail **open** — an unmeasured
 * account is never "denied".
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { describe } from "node:test";
import {
  agentDir,
  fingerprintKey,
  gatingDisabled,
  grantsPath,
  GRANT_TTL_MS,
  lookupGrantSet,
  parseGrants,
  recordGrantSet,
} from "../grants.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "chatanywhere grants "));
const NOW = () => new Date("2026-12-14T12:00:00Z");

describe("fingerprints", () => {
  test("are stable, short and one-way", () => {
    const fp = fingerprintKey("sk-abcdef123456");
    assert.match(fp, /^[0-9a-f]{32}$/);
    assert.equal(fp, fingerprintKey("  sk-abcdef123456  "), "whitespace is trimmed before hashing");
    assert.notEqual(fp, fingerprintKey("sk-abcdef123457"));
    assert.equal(fp.includes("abcdef"), false, "the raw key must not survive");
  });
});

describe("agent dir", () => {
  test("honours pi's override, expandable and resolved per call", () => {
    assert.equal(agentDir((n) => (n === "PI_CODING_AGENT_DIR" ? "/tmp/agent dir" : undefined)), "/tmp/agent dir");
    assert.match(agentDir((n) => (n === "PI_CODING_AGENT_DIR" ? "~/pi-agent" : undefined)), /pi-agent$/);
    assert.match(agentDir(() => undefined), /\.pi\/agent$/);
    assert.equal(grantsPath("/tmp/x").endsWith("chatanywhere-grants.json"), true);
  });
});

describe("file parsing", () => {
  test("drops garbage entries individually and keeps good ones", () => {
    const good = fingerprintKey("sk-good");
    const parsed = parseGrants(
      JSON.stringify({
        version: 1,
        keys: {
          [good]: { ids: ["gpt-4o-mini", "gpt-4o-mini"], at: "2026-12-14T00:00:00Z", host: "h" },
          [fingerprintKey("sk-bad-ids")]: { ids: [1, 2], at: "x", host: "h" },
          [fingerprintKey("sk-bad-at")]: { ids: ["a"], at: 5, host: "h" },
          "not-a-fingerprint": { ids: ["a"], at: "x", host: "h" },
        },
      }),
    );
    assert.deepEqual(Object.keys(parsed.keys), [good]);
    assert.deepEqual(parsed.keys[good].ids, ["gpt-4o-mini"], "ids are de-duplicated");
  });

  test("a corrupt file is an empty store, not a crash", () => {
    assert.deepEqual(parseGrants("{").keys, {});
    assert.deepEqual(parseGrants("null").keys, {});
    assert.deepEqual(parseGrants('{"version":1}').keys, {});
  });
});

describe("record and lookup", () => {
  test("writes at mode 0600 and reads back", () => {
    const file = join(tmp(), "grants.json");
    const fp = fingerprintKey("sk-live");
    recordGrantSet(fp, ["b", "a", "a"], "https://api.chatanywhere.org/v1", { file, now: NOW });
    const record = lookupGrantSet(fp, "https://api.chatanywhere.org/v1", { file, now: NOW });
    assert.deepEqual(record?.ids, ["a", "b"], "sorted and de-duplicated");
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    const onDisk = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(JSON.stringify(onDisk).includes("sk-live"), false, "the raw key never touches disk");
  });

  test("an unchanged listing is not rewritten", () => {
    const file = join(tmp(), "grants.json");
    const fp = fingerprintKey("sk-live");
    recordGrantSet(fp, ["a"], "h", { file, now: NOW });
    const before = statSync(file).mtimeMs;
    recordGrantSet(fp, ["a"], "h", { file, now: () => new Date("2026-12-15T12:00:00Z") });
    assert.equal(statSync(file).mtimeMs, before, "same ids + fresh record ⇒ no write churn");
  });

  test("a stale record, a foreign host and an empty set all fail open", () => {
    const file = join(tmp(), "grants.json");
    const fp = fingerprintKey("sk-live");
    recordGrantSet(fp, ["a"], "https://host/one", { file, now: NOW });
    const later = () => new Date(Date.parse(NOW().toISOString()) + GRANT_TTL_MS + 1000);
    assert.equal(lookupGrantSet(fp, "https://host/one", { file, now: later }), undefined, "stale");
    assert.equal(lookupGrantSet(fp, "https://host/two", { file, now: NOW }), undefined, "foreign host");
    assert.equal(lookupGrantSet(fingerprintKey("sk-other"), "https://host/one", { file, now: NOW }), undefined);
    recordGrantSet(fingerprintKey("sk-empty"), [], "https://host/one", { file, now: NOW });
    assert.equal(lookupGrantSet(fingerprintKey("sk-empty"), "https://host/one", { file, now: NOW }), undefined);
  });

  test("an unwritable path is swallowed, never thrown into pi", () => {
    const file = join(tmp(), "nope", "deeper", "grants.json");
    assert.doesNotThrow(() => recordGrantSet(fingerprintKey("sk-x"), ["a"], "h", { file, now: NOW }));
  });

  test("a broken file on disk does not nuke the account state of others", () => {
    const dir = tmp();
    const file = join(dir, "grants.json");
    writeFileSync(file, "{broken");
    assert.equal(lookupGrantSet(fingerprintKey("sk-x"), "h", { file, now: NOW }), undefined);
  });
});

describe("escape hatch", () => {
  test("CHATANYWHERE_GATE=off (and friends) disables filtering", () => {
    for (const value of ["off", "  OFF ", "0", "false", "disabled"]) {
      assert.equal(gatingDisabled((n) => (n === "CHATANYWHERE_GATE" ? value : undefined)), true, value);
    }
    assert.equal(gatingDisabled(() => undefined), false);
    assert.equal(gatingDisabled((n) => (n === "CHATANYWHERE_GATE" ? "on" : undefined)), false);
  });
});
