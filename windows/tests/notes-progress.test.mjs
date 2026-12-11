// A call's transcript being written shows how far it is, in the list and under Mochi.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import ts from "typescript";
import { installFakeDom } from "./fakedom.mjs";
import { emit, internals } from "./tauri.mjs";

const { root } = installFakeDom();
// The page imports the real animated hero, whose parameter property needs a
// TypeScript transform rather than Node's built-in type stripping.
registerHooks({ load(url, context, nextLoad) {
  const loaded = nextLoad(url, context);
  if (!url.endsWith("/src/hub/hero.ts")) return loaded;
  return { ...loaded, format: "module", source: ts.transpileModule(String(loaded.source), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText };
} });
document.addEventListener = () => {};
window.addEventListener ??= () => {};
document.documentElement = { lang: "en" };
document.visibilityState = "hidden";
globalThis.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
Object.getPrototypeOf(root()).prepend = function (...nodes) {
  for (const node of nodes) node.parentNode = this;
  this.childNodes.unshift(...nodes);
};
const { notesPage } = await import("../src/hub/pages/notes.ts");
const originalInvoke = internals.invoke;

test("the transcript's percentage shows in the list and under Mochi, and follows Rust", async (t) => {
  t.mock.method(globalThis, "setInterval", () => 1);
  t.mock.method(globalThis, "clearInterval", () => {});
  const note = { id: "call", title: "Call · 12-11 09:25", start: Date.now() - 60_000,
    status: "processing", speakers: [], lines: [], summary: null, keyPoints: [], todos: [] };
  t.mock.method(internals, "invoke", async (cmd, args) => {
    if (cmd === "notes_state") return { notes: [note], recording: null, working: ["call"], progress: { call: 12 } };
    return originalInvoke(cmd, args);
  });
  const page = root();
  const ctx = { hero: () => root(), status: { models: { parakeet: { state: "ready" } } } };
  await notesPage(page, ctx);
  t.after(() => ctx.onLeave());

  assert.match(page.textContent, /writing… 12%/);
  assert.match(page.textContent, /person by person… 12%/);

  emit("notes-progress", { id: "call", percent: 57 });
  assert.match(page.textContent, /writing… 57%/);
  assert.match(page.textContent, /person by person… 57%/);
  assert.doesNotMatch(page.textContent, /12%/);
});
