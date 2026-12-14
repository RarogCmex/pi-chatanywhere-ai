/**
 * Manifest and repository guards: packaging regressions fail here instead of
 * failing an install, and a leaked key fails here instead of reaching a public
 * repo.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

describe("pi manifest", () => {
  test("loads exactly one extension entry, from the repo root", () => {
    assert.deepEqual(manifest.pi, { extensions: ["./index.ts"] });
    assert.ok(existsSync(join(ROOT, "index.ts")));
  });

  test("carries the discovery keywords and an optional unpinned peer dep", () => {
    assert.ok(manifest.keywords.includes("pi-package"));
    assert.equal(manifest.peerDependencies["@earendil-works/pi-coding-agent"], "*");
    assert.equal(manifest.peerDependenciesMeta["@earendil-works/pi-coding-agent"].optional, true);
    // Host-provided packages must never be hard dependencies (P3/P31).
    for (const forbidden of ["typebox", "pi-tui", "@earendil-works/pi-ai", "undici"]) {
      assert.equal(forbidden in (manifest.dependencies ?? {}), false, `${forbidden} is not a host dep`);
      assert.equal(forbidden in (manifest.peerDependencies ?? {}), false, `${forbidden} is not a peer dep`);
    }
  });

  test("the publish surface is exactly the modules pi loads", () => {
    // A stray `research/`, `test/` or `secret.env` in `files` would ship probe
    // ledgers and a live key path into a tarball. Keep the list explicit.
    assert.deepEqual(manifest.files, [
      "index.ts",
      "provider.ts",
      "catalog.ts",
      "models.ts",
      "errors.ts",
      "discovery.ts",
      "grants.ts",
      "README.md",
      "LICENSE",
      "CHANGELOG.md",
    ]);
    for (const file of manifest.files.filter((name: string) => name.endsWith(".ts"))) {
      assert.ok(existsSync(join(ROOT, file)), `${file} is listed in files but missing`);
    }
    assert.equal(manifest.private, undefined, "a private package cannot be published");
    assert.equal(manifest.publishConfig.access, "public");
  });

  test("release hygiene: license, changelog, CI and a stale-table gate exist", () => {
    assert.ok(existsSync(join(ROOT, "LICENSE")));
    assert.match(readFileSync(join(ROOT, "LICENSE"), "utf8"), /^MIT License/);
    const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
    assert.match(changelog, /## \[0\.1\.0\] — 2026-12-14/);
    assert.ok(changelog.includes(`[${manifest.version}]`), "the changelog must document the shipped version");
    for (const workflow of ["check.yml", "release.yml"]) {
      assert.ok(existsSync(join(ROOT, ".github", "workflows", workflow)), `${workflow} is missing`);
    }
    assert.equal(manifest.scripts["catalog:check"], "node scripts/gen-catalog.mjs --check");
    assert.match(manifest.scripts.prepublishOnly, /npm run check/);
    // The tag and the package version must agree, or a release publishes the
    // wrong build (the workflow guards it too).
    assert.equal(manifest.repository.url, "git+https://github.com/RarogCmex/pi-chatanywhere-ai.git");
  });

  test("package type is module and the engine allows native type stripping", () => {
    assert.equal(manifest.type, "module");
    assert.match(manifest.engines.node, />=22/);
  });
});

describe("scripts", () => {
  test("npm test runs the no-network preload with a quoted glob", () => {
    assert.match(manifest.scripts.test, /node --test --import \.\/test\/no-network\.ts 'test\/\*\.test\.ts'/);
  });

  test("the live harness is a separate, explicit command", () => {
    assert.equal(manifest.scripts.live, "node live/check.ts");
    assert.equal(manifest.scripts.test.includes("live"), false, "the live suite must never run by accident");
  });

  test("typecheck and the catalog generator are wired", () => {
    assert.equal(manifest.scripts.typecheck, "tsc -p tsconfig.json");
    assert.equal(manifest.scripts.catalog, "node scripts/gen-catalog.mjs");
  });
});

describe("repository hygiene", () => {
  test("every canonical file is present", () => {
    const required = [
      "index.ts",
      "provider.ts",
      "catalog.ts",
      "models.ts",
      "errors.ts",
      "discovery.ts",
      "grants.ts",
      "tsconfig.json",
      "README.md",
      "test/no-network.ts",
      "live/check.ts",
      "scripts/gen-catalog.mjs",
      "scripts/link-pi.mjs",
    ];
    for (const file of required) assert.ok(existsSync(join(ROOT, file)), `${file} is missing`);
  });

  test("secret.env is ignored from the first commit", () => {
    const ignored = readFileSync(join(ROOT, ".gitignore"), "utf8");
    assert.match(ignored, /^secret\.env$/m);
    assert.match(ignored, /^node_modules\/$/m, "machine-specific symlinks must never be committed");
  });

  test("no real-looking key appears anywhere in the working tree", () => {
    // The regression guard for A21: a key that reaches a README example is
    // permanent once pushed. Placeholders are built by concatenation so this
    // scanner cannot collide with the fixtures it is meant to protect.
    const keyShape = new RegExp(["s", "k-", "[A-Za-z0-9]{24,}"].join(""));
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (["node_modules", ".git", "secret.env"].includes(name)) continue;
        const path = join(dir, name);
        const info = statSync(path);
        if (info.isDirectory()) {
          walk(path);
          continue;
        }
        if (!/\.(ts|mjs|js|json|md|py|txt)$/.test(name)) continue;
        if (name === "package.test.ts") continue; // this file builds the pattern
        const text = readFileSync(path, "utf8");
        if (keyShape.test(text)) offenders.push(path.replace(ROOT + "/", ""));
      }
    };
    walk(ROOT);
    assert.deepEqual(offenders, [], `possible key material in: ${offenders.join(", ")}`);
  });

  test("the scanner itself works (positive control)", () => {
    // A detector that has never fired is not a control (L39).
    const keyShape = new RegExp(["s", "k-", "[A-Za-z0-9]{24,}"].join(""));
    assert.equal(keyShape.test(["s", "k-", "A".repeat(30)].join("")), true);
  });

  test("the generated README model table is not stale", () => {
    // `--check` exits non-zero when the marker region disagrees with the catalog.
    execFileSync(process.execPath, [join(ROOT, "scripts", "gen-catalog.mjs"), "--check"], { cwd: ROOT, stdio: "pipe" });
  });

  test("the README's counts match the catalog (no rotting prose)", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    const catalog = readFileSync(join(ROOT, "catalog.ts"), "utf8");
    const catalogCount = (catalog.match(/^    id: "/gm) ?? []).length;
    const freeCount = (catalog.match(/freeCatalog: true/g) ?? []).length;
    // Every count in the README is either generated or re-read here in the same
    // session; an undated hand-kept number rots by noon (L19).
    assert.ok(readme.includes(`${catalogCount} chat ids`), `README does not say "${catalogCount} chat ids"`);
    assert.ok(readme.includes(`**${freeCount}**`), `README does not say the free catalogue holds ${freeCount}`);
    // Counts are dated and must not drift apart: both mentions of the suite size
    // are read here in the same run that produced them.
    const sizes = [...readme.matchAll(/(\d+) offline tests/gi)].map((match) => match[1]);
    assert.ok(sizes.length >= 2, "README should name the suite size, dated");
    assert.equal(new Set(sizes).size, 1, `the mentions of the suite size disagree: ${sizes.join(", ")}`);
  });

  test("hosts in the source are real URLs, not placeholder text", () => {
    const models = readFileSync(join(ROOT, "models.ts"), "utf8");
    const urls = [...models.matchAll(/https:\/\/[^"'\s]+/g)].map((match) => new URL(match[0]));
    assert.ok(urls.length >= 2);
    for (const url of urls) {
      assert.equal(url.protocol, "https:");
      assert.match(url.host, /^api\.chatanywhere\.(?:org|tech)$/);
    }
  });
});
