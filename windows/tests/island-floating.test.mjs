// The floating pill (src/island/floating.ts): where the island sits in its
// window, its shape, and which presses move it.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TOP_LAYOUT, canStartMove, floatingClosed, islandBox, islandCorners, islandMove, islandStyle, pillRadius,
} from "../src/island/floating.ts";

const PANEL = { w: 720, h: 320 };

test("unknown values read as the island at the top, moved by press and drag", () => {
  assert.equal(islandStyle(undefined), "top");
  assert.equal(islandStyle("sideways"), "top");
  assert.equal(islandStyle("floating"), "floating");
  assert.equal(islandMove(undefined), "drag");
  assert.equal(islandMove("telepathy"), "drag");
  for (const m of ["drag", "modifier", "menu"]) assert.equal(islandMove(m), m);
});

test("at the top, the island hangs from the window's top centre as it shipped", () => {
  assert.deepEqual(islandBox(TOP_LAYOUT, PANEL, 288, 32), { x: 216, y: 0, w: 288, h: 32 });
  assert.equal(islandCorners(false, 14), "0 0 14px 14px");
});

test("a floating island is centred where Rust says, opening down or up", () => {
  const down = { floating: true, up: false, cx: 200 };
  assert.deepEqual(islandBox(down, PANEL, 288, 32), { x: 56, y: 0, w: 288, h: 32 });
  const up = { floating: true, up: true, cx: 360 };
  assert.deepEqual(islandBox(up, PANEL, 640, 160), { x: 40, y: 160, w: 640, h: 160 });
});

test("at the left side, the open island lines up with the pill instead of leaving the screen", () => {
  // Grid point middle left: the window against the screen's left edge, the pill at 156.
  const left = { floating: true, up: false, cx: 156 };
  const pill = islandBox(left, PANEL, 288, 32);
  assert.equal(pill.x, 12);
  const open = islandBox(left, PANEL, 640, 160);
  assert.equal(open.x, 12, "same left edge as the pill");
  assert.ok(open.x >= 0 && open.x + open.w <= PANEL.w, "whole inside the window");
});

test("at the right side, the open island lines up with the pill's right edge", () => {
  // Grid point middle right on 1920 px: the window at 1200, the pill at 1764 → 564 in it.
  const right = { floating: true, up: false, cx: 564 };
  const pill = islandBox(right, PANEL, 288, 32);
  assert.equal(pill.x + pill.w, 708);
  const open = islandBox(right, PANEL, 640, 160);
  assert.equal(open.x + open.w, 708, "same right edge as the pill");
});

test("an island as wide as its window is centred in it", () => {
  const left = { floating: true, up: false, cx: 0 };
  assert.equal(islandBox(left, { w: 650, h: 320 }, 640, 160).x, 5);
});

test("before Rust says where, a floating island is centred", () => {
  assert.deepEqual(islandBox({ floating: true, up: false, cx: -1 }, PANEL, 288, 32).x, 216);
});

test("closed and compact, the floating island is a pill with round ends", () => {
  assert.equal(pillRadius(true, 32, 14), 16);
  assert.equal(pillRadius(true, 24, 10), 12);
  assert.equal(pillRadius(false, 32, 14), 14);
  assert.equal(islandCorners(true, 16), "16px");
});

test("a floating island never hides: nothing would wake it", () => {
  assert.equal(floatingClosed("hidden", true), "empty");
  assert.equal(floatingClosed("hidden", false), "hidden");
  assert.equal(floatingClosed("time", true), "time");
  assert.equal(floatingClosed("nonsense", true), "mochi");
});

test("press and drag moves the pill, except a press on Mochi without Ctrl", () => {
  assert.equal(canStartMove("drag", false, false, false), true);
  assert.equal(canStartMove("drag", false, false, true), false);
  assert.equal(canStartMove("drag", true, false, true), true);
});

test("with the modifier, only Ctrl + drag moves it", () => {
  assert.equal(canStartMove("modifier", false, false, false), false);
  assert.equal(canStartMove("modifier", true, false, true), true);
});

test("from the menu, only Move the island in the tray lets a press move it", () => {
  assert.equal(canStartMove("menu", true, false, false), false);
  assert.equal(canStartMove("menu", false, true, true), true);
  // The tray works whatever the mode.
  assert.equal(canStartMove("modifier", false, true, false), true);
});

// ── Column ────────────────────────────────────────────────────────────────────

const { COLUMN_W, columnBot, columnSize, hasColumnLayout } = await import("../src/island/floating.ts");

test("the main views have a column layout; the drop, mail and recap stay rows", () => {
  for (const v of ["overview", "empty", "approval", "question", "error", "finished", "prompt"]) {
    assert.equal(hasColumnLayout(v), true, v);
  }
  for (const v of ["upload", "uploading", "choose", "mail", "recap", "wardrobe", "update", "whatsNew", "greeting"]) {
    assert.equal(hasColumnLayout(v), false, v);
  }
});

test("a column is narrow and taller than its row, and fits the 560 px panel", () => {
  for (const v of ["overview", "approval", "question", "finished", "prompt"]) {
    const { w, h } = columnSize(v, 0, false);
    assert.equal(w, COLUMN_W);
    assert.ok(h > 200 && h <= 560, `${v}: ${h}`);
  }
  // A question with options to pick from gets more room.
  assert.ok(columnSize("question", 0, true).h > columnSize("question", 0, false).h);
  // The chat grows with the conversation, never past the panel.
  assert.ok(columnSize("prompt", 30, false).h > columnSize("prompt", 0, false).h);
  assert.ok(columnSize("prompt", 30, false).h <= 560);
});

test("in a column Mochi is centred at the top of the card", () => {
  const bot = columnBot(COLUMN_W);
  assert.equal(bot.cx, COLUMN_W / 2);
  assert.ok(bot.cy - bot.diameter / 2 >= 42, "under the header");
});

test("a column opening up stands on the line Rust gives, and stays in the window", () => {
  const up = { floating: true, up: true, column: true, cx: 564, edge: 544 };
  const box = islandBox(up, { w: 720, h: 560 }, 340, 320);
  assert.equal(box.y + box.h, 544);
  assert.equal(box.x + box.w, 708, "lined up with the pill's right edge");
  // A panel held on the screen: the line is lower than the window allows, the island stays in.
  const low = islandBox({ floating: true, up: false, column: true, cx: 156, edge: 400 }, { w: 720, h: 560 }, 340, 320);
  assert.equal(low.y, 240);
});

// ── Standing pill ─────────────────────────────────────────────────────────────

const floatingMod = await import("../src/island/floating.ts");
const { V_PILL_H, V_PILL_W, standingBot, standingPill } = floatingMod;

test("near a side the closed and compact pill stands up; open, it is a column", () => {
  const side = { floating: true, up: false, column: true, cx: 34, edge: 16 };
  assert.equal(standingPill(side, "hidden"), true);
  assert.equal(standingPill(side, "compact"), true);
  assert.equal(standingPill(side, "expanded"), false);
  assert.equal(standingPill({ ...side, column: false }, "compact"), false);
  assert.equal(standingPill(TOP_LAYOUT, "compact"), false);
});

test("the standing pill is narrow and tall, with round ends and Mochi on top", () => {
  assert.ok(V_PILL_H > V_PILL_W * 2);
  assert.equal(pillRadius(true, V_PILL_H, 14, V_PILL_W), V_PILL_W / 2);
  const bot = standingBot(V_PILL_W);
  assert.equal(bot.cx, V_PILL_W / 2);
  assert.ok(bot.cy + bot.diameter / 2 < 40, "above the time");
});

test("standing, the closed pill reads upright: short lines one under another", () => {
  const { standingClosedText } = floatingMod;
  const now = new Date(2026, 10, 3, 15, 58);
  const plain = (text) => ({ text, dot: null, note: false });
  const dt = standingClosedText("datetime", plain("ignored"), now, "pt-BR").split("\n");
  assert.equal(dt.length, 3);
  assert.equal(dt[1], "03/11");
  assert.equal(dt[2], "15:58");
  assert.equal(standingClosedText("time", plain("15:58"), now, "pt-BR"), "15:58");
  // The plan: its percentage alone, under the dot.
  assert.equal(standingClosedText("claude", { text: "Claude 42%", dot: "#22C55E", note: false }, now), "42%");
  // A song keeps its title (its letters stand upright in CSS).
  assert.equal(standingClosedText("music", { text: "Song · Artist", dot: null, note: true }, now), "Song · Artist");
});

test("the chat's model list takes the tallest chat, in a row and in a column", async () => {
  const { chatPromptHeight, islandSize, PANEL_H } = await import("../src/core/layout.ts");
  assert.ok(chatPromptHeight(0, true) > chatPromptHeight(0));
  assert.equal(chatPromptHeight(0, true), chatPromptHeight(30));
  assert.ok(islandSize("expanded", "prompt", 0, true).h <= PANEL_H);
  assert.ok(columnSize("prompt", 0, true).h > columnSize("prompt", 0, false).h);
  assert.ok(columnSize("prompt", 0, true).h <= 560);
});

test("the closed pill leaves a pixel more than the rounded text width, so the time is never cut", async () => {
  const { closedTextLength } = await import("../src/island/floating.ts");
  assert.equal(closedTextLength(false, { scrollWidth: 114, scrollHeight: 14 }), 115);
  assert.equal(closedTextLength(true, { scrollWidth: 30, scrollHeight: 60 }), 61);
  assert.equal(closedTextLength(false, { scrollWidth: 0, scrollHeight: 0 }), 0);
});
