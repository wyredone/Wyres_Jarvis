import assert from "node:assert/strict";
import test from "node:test";
import type { ContextMenuParams } from "electron";
import { buildContextMenuTemplate } from "./context-menu.js";

function params(
  isEditable: boolean,
  selectionText: string,
  editFlags: Partial<ContextMenuParams["editFlags"]>,
): ContextMenuParams {
  return {
    isEditable,
    selectionText,
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: false,
      canDelete: false,
      canSelectAll: false,
      canEditRichly: false,
      ...editFlags,
    },
  } as unknown as ContextMenuParams;
}

test("editable fields expose all eight entries with enabled paste", () => {
  const template = buildContextMenuTemplate(params(true, "selected", {
    canPaste: true,
    canSelectAll: true,
  }));

  assert.equal(template.length, 8);
  assert.deepEqual(template.find((item) => item.role === "paste"), { role: "paste", enabled: true });
});

test("editable fields keep paste visible when it is disabled", () => {
  const template = buildContextMenuTemplate(params(true, "", { canPaste: false }));

  assert.deepEqual(template.find((item) => item.role === "paste"), { role: "paste", enabled: false });
});

test("non-editable content with no selection has no context menu", () => {
  assert.deepEqual(buildContextMenuTemplate(params(false, "", {})), []);
});

test("non-editable selected content exposes copy and select all but not paste", () => {
  const template = buildContextMenuTemplate(params(false, "selected", {
    canCopy: true,
    canSelectAll: true,
  }));

  assert.equal(template.some((item) => item.role === "copy"), true);
  assert.equal(template.some((item) => item.role === "selectAll"), true);
  assert.equal(template.some((item) => item.role === "paste"), false);
});

test("password fields disable cut and copy while leaving paste enabled", () => {
  const template = buildContextMenuTemplate(params(true, "selected", {
    canCut: false,
    canCopy: false,
    canPaste: true,
  }));

  assert.deepEqual(template.find((item) => item.role === "cut"), { role: "cut", enabled: false });
  assert.deepEqual(template.find((item) => item.role === "copy"), { role: "copy", enabled: false });
  assert.deepEqual(template.find((item) => item.role === "paste"), { role: "paste", enabled: true });
});
