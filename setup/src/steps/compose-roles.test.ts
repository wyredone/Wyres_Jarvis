import assert from "node:assert/strict";
import test from "node:test";
import { mergeRoleIntoOperations } from "./compose-roles.js";

test("mergeRoleIntoOperations appends one marked role block under Roles", () => {
  const input = "# Operations\n\n## Roles\n\nExisting text.\n";
  const output = mergeRoleIntoOperations(input, "sarah", "Sarah", "Sarah runs support.");

  assert.match(output, /## Roles\n\nExisting text\.\n\n<!-- jarvis-setup:role:sarah:start -->/);
  assert.equal(count(output, "jarvis-setup:role:sarah:start"), 1);
  assert.equal(count(output, "jarvis-setup:role:sarah:end"), 1);
});

test("mergeRoleIntoOperations is idempotent for the same role", () => {
  const once = mergeRoleIntoOperations("# Operations\n\n## Roles\n", "tom", "Tom", "Tom ships fixes.");
  const twice = mergeRoleIntoOperations(once, "tom", "Tom", "Tom ships fixes.");

  assert.equal(twice, once);
  assert.equal(count(twice, "jarvis-setup:role:tom:start"), 1);
});

test("mergeRoleIntoOperations replaces an existing marked block", () => {
  const once = mergeRoleIntoOperations("# Operations\n\n## Roles\n", "ava", "Ava", "Old copy.");
  const twice = mergeRoleIntoOperations(once, "ava", "Ava", "New copy.");

  assert.match(twice, /New copy\./);
  assert.doesNotMatch(twice, /Old copy\./);
  assert.equal(count(twice, "jarvis-setup:role:ava:start"), 1);
});

test("mergeRoleIntoOperations creates Roles when missing", () => {
  const output = mergeRoleIntoOperations("# Operations\n\n## Boot\n\nStart here.\n", "scout", "Scout", "Scout researches.");

  assert.match(output, /## Roles\n\n<!-- jarvis-setup:role:scout:start -->/);
});

function count(value: string, needle: string): number {
  return value.split(needle).length - 1;
}

