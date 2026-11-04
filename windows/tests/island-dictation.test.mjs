// The dictation in the island's pill (src/island/dictation.ts): what it shows.

import { test } from "node:test";
import assert from "node:assert/strict";
import { dictationIslandWidth, dictationLook, dotGoal } from "../src/island/dictation.ts";

const base = { phase: "idle", edge: "bottom", key: "right_ctrl", noteStartedAt: null, announcement: null, enabled: true, voice: null, inIsland: true };

test("nothing shows in the island while the option is off", () => {
  assert.equal(dictationLook(null), null);
  assert.equal(dictationLook({ ...base, inIsland: false, phase: "listening" }), null);
});

test("nothing shows at rest", () => {
  assert.equal(dictationLook(base), null);
});

test("each phase of a dictation has its look", () => {
  assert.deepEqual(dictationLook({ ...base, phase: "listening" }), { kind: "live" });
  assert.deepEqual(dictationLook({ ...base, phase: "thinking" }), { kind: "thinking" });
  assert.deepEqual(dictationLook({ ...base, phase: "locked" }), { kind: "handsFree" });
  assert.equal(dictationLook({ ...base, phase: "failed" }).failed, true);
  assert.equal(dictationLook({ ...base, phase: "copied" }).kind, "message");
});

test("a dictation comes before a call being recorded, a message before the call", () => {
  const call = { ...base, noteStartedAt: 1000 };
  assert.deepEqual(dictationLook(call), { kind: "note", startedAt: 1000 });
  assert.equal(dictationLook({ ...call, phase: "listening" }).kind, "live");
  const a = { id: 3, icon: "check", tint: "#0f0", text: "Saved", action: "Open", actionId: "openNotes" };
  assert.deepEqual(dictationLook({ ...call, announcement: a }), { kind: "announce", id: 3, text: "Saved", tint: "#0f0", action: true });
});

test("the dots follow the voice, and wave while thinking", () => {
  const voice = [0, 0.5, 1];
  assert.equal(dotGoal("live", 0, 1, voice), 0.5);
  assert.equal(dotGoal("handsFree", 0, 2, voice), 1);
  assert.equal(dotGoal("note", 0, 1, voice), 0);
  const w = dotGoal("thinking", 0, 0, voice);
  assert.ok(w >= 0 && w <= 0.5);
});

test("the island turned dictation pill is as wide as what it shows, within bounds", () => {
  assert.equal(dictationIslandWidth(0), 104);
  assert.equal(dictationIslandWidth(100), 156);
  assert.equal(dictationIslandWidth(1000), 340);
});
