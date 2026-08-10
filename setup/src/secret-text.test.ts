import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sanitizeSecret } from "./secret-text.js";

const key = `sk-ant-api03-${"A".repeat(95)}`;

test("the mirrored sanitizer leaves a clean 108-character Anthropic key byte-identical", () => {
  assert.equal(key.length, 108);
  assert.equal(sanitizeSecret(key), key);
});

test("the mirrored sanitizer strips leading and trailing whitespace", () => {
  assert.equal(sanitizeSecret(`${key}\n`), key);
  assert.equal(sanitizeSecret(`${key}\r\n`), key);
  assert.equal(sanitizeSecret(`  ${key}  `), key);
});

test("the mirrored sanitizer strips interior spaces and newlines", () => {
  assert.equal(sanitizeSecret("sk-ant api03"), "sk-antapi03");
  assert.equal(sanitizeSecret("sk-ant\napi03"), "sk-antapi03");
});

test("the mirrored sanitizer strips non-breaking and zero-width characters", () => {
  assert.equal(sanitizeSecret("sk\u00a0-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\u00ad-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\u200b-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\u200e-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\ufeff-ant"), "sk-ant");
});

test("the mirrored sanitizer leaves the empty string empty", () => {
  assert.equal(sanitizeSecret(""), "");
});

test("the setup and HUD sanitizer NOISE regex literals stay identical", async () => {
  const compiledTestDir = path.dirname(fileURLToPath(import.meta.url));
  const setupSource = await readFile(path.resolve(compiledTestDir, "../src/secret-text.ts"), "utf8");
  const hudSource = await readFile(path.resolve(compiledTestDir, "../../hud/src/secret-input.ts"), "utf8");
  const literalPattern = /const\s+NOISE\s*=\s*(\/(?:\\.|[^/\r\n])+\/[a-z]*)\s*;/;
  const setupLiteral = literalPattern.exec(setupSource)?.[1];
  const hudLiteral = literalPattern.exec(hudSource)?.[1];

  assert.ok(setupLiteral, "setup NOISE regex literal was not found");
  assert.ok(hudLiteral, "HUD NOISE regex literal was not found");
  assert.equal(setupLiteral, hudLiteral);
});
