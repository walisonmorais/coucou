// The dictation key: the left keys and a shortcut of one's own (src/hub/keys.ts,
// keyLabel in src/hub/ui.ts, flowKeyId in src/core/flow.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { comboFromKeys, knownCode, mouseCode } from "../src/hub/keys.ts";
import { keyLabel } from "../src/hub/ui.ts";
import { flowKeyId } from "../src/core/flow.ts";
import { setLanguage } from "../src/i18n/i18n.ts";

test("the keys held become a shortcut: modifiers first, known keys only, four at most", () => {
  assert.deepEqual(comboFromKeys(["KeyF", "ShiftLeft", "AltLeft"]), ["AltLeft", "ShiftLeft", "KeyF"]);
  assert.deepEqual(comboFromKeys(["ControlLeft"]), ["ControlLeft"]);
  assert.deepEqual(comboFromKeys(["Numpad5", "KeyQ"]), ["Numpad5", "KeyQ"]);
  assert.deepEqual(comboFromKeys(["Escape", "Hyper", "KeyQ"]), ["KeyQ"]);
  assert.deepEqual(comboFromKeys(["ControlLeft", "AltLeft", "ShiftLeft", "MetaLeft", "KeyF"]), ["ControlLeft", "AltLeft", "ShiftLeft", "MetaLeft"]);
  assert.equal(knownCode("F13"), true);
  assert.equal(knownCode("F25"), false);
  assert.equal(knownCode("Enter"), true);
  assert.equal(knownCode("Escape"), false);
  // The mouse's middle and side buttons: "Mouse 5" is the forward one.
  assert.equal(knownCode("MouseForward"), true);
  assert.equal(mouseCode(4), "MouseForward");
  assert.equal(mouseCode(3), "MouseBack");
  assert.equal(mouseCode(0), null);
  assert.equal(mouseCode(2), null);
});

test("a key is written the way it is printed", () => {
  setLanguage("en");
  assert.equal(keyLabel("left_alt"), "Left Alt");
  assert.equal(keyLabel("custom:AltLeft+ShiftLeft+KeyF"), "Alt + Shift + F");
  assert.equal(keyLabel("custom:ControlLeft+MetaLeft", "linux"), "Ctrl + Super");
  assert.equal(keyLabel("custom:AltRight"), "Right Alt");
  assert.equal(keyLabel("custom:F9"), "F9");
  assert.equal(keyLabel("custom:"), "Right Ctrl");
  assert.equal(flowKeyId({ key: "custom", keyCombo: ["AltLeft", "KeyF"] }), "custom:AltLeft+KeyF");
  assert.equal(flowKeyId({ key: "left_shift", keyCombo: [] }), "left_shift");
  setLanguage("fr");
  assert.equal(keyLabel("left_ctrl"), "Ctrl de gauche");
});

test("mapComboToFlowKey maps standard keys and custom keys correctly", async () => {
  const { mapComboToFlowKey } = await import("../src/hub/pages/flowsettings.ts");
  assert.deepEqual(mapComboToFlowKey(["ControlRight"]), { key: "right_ctrl", combo: ["ControlRight"] });
  assert.deepEqual(mapComboToFlowKey(["AltRight"]), { key: "right_alt", combo: ["AltRight"] });
  assert.deepEqual(mapComboToFlowKey(["ShiftRight"]), { key: "right_shift", combo: ["ShiftRight"] });
  assert.deepEqual(mapComboToFlowKey(["ControlLeft"]), { key: "left_ctrl", combo: ["ControlLeft"] });
  assert.deepEqual(mapComboToFlowKey(["AltLeft"]), { key: "left_alt", combo: ["AltLeft"] });
  assert.deepEqual(mapComboToFlowKey(["ShiftLeft"]), { key: "left_shift", combo: ["ShiftLeft"] });
  assert.deepEqual(mapComboToFlowKey(["ControlLeft", "MetaLeft"]), { key: "left_ctrl_super", combo: ["ControlLeft", "MetaLeft"] });
  assert.deepEqual(mapComboToFlowKey(["F8"]), { key: "custom", combo: ["F8"] });
  assert.deepEqual(mapComboToFlowKey(["AltLeft", "KeyD"]), { key: "custom", combo: ["AltLeft", "KeyD"] });
});

test("the mouse's buttons and the other keys have their names", () => {
  setLanguage("en");
  assert.equal(keyLabel("custom:MouseForward"), "Mouse 5");
  assert.equal(keyLabel("custom:ControlLeft+MouseBack"), "Ctrl + Mouse 4");
  assert.equal(keyLabel("custom:Numpad5"), "Num 5");
  assert.equal(keyLabel("custom:ArrowUp"), "↑");
});
