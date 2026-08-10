import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeSecret, secretHint } from "./secret-input.js";

const key = `sk-ant-api03-${"A".repeat(95)}`;

test("sanitizeSecret leaves a clean 108-character Anthropic key byte-identical", () => {
  assert.equal(key.length, 108);
  assert.equal(sanitizeSecret(key), key);
});

test("sanitizeSecret strips leading and trailing whitespace", () => {
  assert.equal(sanitizeSecret(`${key}\n`), key);
  assert.equal(sanitizeSecret(`${key}\r\n`), key);
  assert.equal(sanitizeSecret(`  ${key}  `), key);
});

test("sanitizeSecret strips interior spaces and newlines", () => {
  assert.equal(sanitizeSecret("sk-ant api03"), "sk-antapi03");
  assert.equal(sanitizeSecret("sk-ant\napi03"), "sk-antapi03");
});

test("sanitizeSecret strips non-breaking and zero-width characters", () => {
  assert.equal(sanitizeSecret("sk\u00a0-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\u00ad-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\u200b-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\u200e-ant"), "sk-ant");
  assert.equal(sanitizeSecret("sk\ufeff-ant"), "sk-ant");
});

test("sanitizeSecret leaves the empty string empty", () => {
  assert.equal(sanitizeSecret(""), "");
});

test("secretHint leaves an empty value unhinted", () => {
  assert.equal(secretHint(""), "");
});

test("secretHint counts and fingerprints an Anthropic key", () => {
  const hint = secretHint(key);
  assert.equal(hint.startsWith("108 characters captured"), true);
  assert.equal(hint.includes("sk-ant-api03"), true);
});

test("secretHint does not fingerprint a classic OpenAI key", () => {
  const classicOpenAiKey = `sk-${"A".repeat(48)}`;
  assert.equal(secretHint(classicOpenAiKey), "51 characters captured");
});

test("secretHint gives only the count for a five-character value", () => {
  assert.equal(secretHint("abcde"), "5 characters captured");
});

test("secretHint does not fingerprint Slack tokens", () => {
  assert.equal(secretHint("xoxb-team-identifying-real-secret-tail"), "38 characters captured");
});
