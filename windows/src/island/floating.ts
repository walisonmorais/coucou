// The floating pill (Settings → General → Island style): where the island is
// drawn inside its window, its shape, and when a press may move it. Rust
// (island.rs) places the window and says where the island sits in it
// (`island-layout`); this decides the rest. No DOM here.

import { closedIsland, type ClosedIsland } from "../core/closed";
import { CHAT_MAX_H, chatPromptHeight, type IslandViewName } from "../core/layout";

/** Where Rust put the island in its window (island.rs IslandLayout). */
export interface IslandLayout {
  /** The island is a floating pill rather than hanging from the top edge. */
  floating: boolean;
  /** Below the middle of its display: the island opens upwards. */
  up: boolean;
  /** Near a side of the screen: the island opens as a narrow column. */
  column?: boolean;
  /** The island's centre from the window's left edge, in CSS px. */
  cx: number;
  /** The line the island opens from (its top edge, or bottom edge when `up`), from the window's top. */
  edge?: number;
}

export const TOP_LAYOUT: IslandLayout = { floating: false, up: false, column: false, cx: -1, edge: 0 };

// ── Standing pill ─────────────────────────────────────────────────────────────
//
// Near a side of the screen the pill itself stands up: the compact island is
// narrow and tall (Mochi on top, the time, the plan, the agents' grid below),
// and the closed island turns its line on its side (style.css, #island.vertical).
// Same sizes as island.rs V_PILL_W / V_PILL_H.

export const V_PILL_W = 52;
export const V_PILL_H = 168;

/** The pill stands up: near a side of the screen, while it is closed or compact. */
export function standingPill(layout: IslandLayout, mode: "hidden" | "compact" | "expanded"): boolean {
  return !!layout.column && mode !== "expanded";
}

/** Mochi in the standing compact pill: at its top, as small as in the row. */
export function standingBot(w: number): { cx: number; cy: number; diameter: number } {
  return { cx: w / 2, cy: 24, diameter: 22 };
}

/** The date and time block (three lines) and the plan gauge under it, in CSS px. */
export const STANDING_CLOCK_H = 45;
const STANDING_PLAN_H = 18;
const STANDING_GAP = 6;
/** Mochi's bottom and the agents' grid top, from the top and the bottom of the pill. */
const STANDING_TOP = 38;
const STANDING_BOTTOM = 42;

/**
 * Where the date and time (and the plan gauge, when it shows) sit in the
 * standing pill: centred together between Mochi and the agents' grid.
 */
export function standingMiddle(h: number, clock: boolean, plan: boolean): { clock: number; plan: number } {
  const block = (clock ? STANDING_CLOCK_H : 0) + (plan ? STANDING_PLAN_H : 0) + (clock && plan ? STANDING_GAP : 0);
  const room = h - STANDING_TOP - STANDING_BOTTOM;
  const top = STANDING_TOP + Math.max(0, (room - block) / 2);
  return { clock: top, plan: clock ? top + STANDING_CLOCK_H + STANDING_GAP : top };
}

/**
 * The closed pill's length: across when it lies, down when it stands (its
 * lines stacked). scrollWidth rounds the text's width to a whole pixel, and a
 * line a fraction of a pixel wider than its room ends in "…" (the time cut to
 * "15:…"): one pixel more makes sure it fits.
 */
export function closedTextLength(standing: boolean, el: { scrollWidth: number; scrollHeight: number }): number {
  const length = standing ? el.scrollHeight : el.scrollWidth;
  return length > 0 ? length + 1 : 0;
}

/** The standing closed pill's width: room for "15:58" upright. */
export const STANDING_CLOSED_W = 40;

/**
 * The closed pill's line, standing: short upright lines one under another, as
 * in the standing compact pill — the weekday, the date in figures and the
 * time; the plan's percentage alone under its dot. A song keeps its title,
 * its letters upright one under another (style.css .upright).
 */
export function standingClosedText(
  style: ClosedIsland,
  content: { text: string; dot: string | null; note: boolean },
  now: Date,
  locale?: string,
): string {
  if (style === "datetime") {
    return [
      now.toLocaleDateString(locale, { weekday: "short" }),
      now.toLocaleDateString(locale, { day: "2-digit", month: "2-digit" }),
      now.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
    ].join("\n");
  }
  if (style === "claude" && content.dot) return content.text.replace(/^Claude\s+/, "");
  return content.text;
}

// ── Column ────────────────────────────────────────────────────────────────────
//
// Near a side of the screen the open island is a column: narrow and tall, Mochi
// at the top of the card and its content stacked under him (style.css,
// #island.column). Only these views have a column layout; the others (mail,
// recap, wardrobe, updates, the file drop) open wide, lined up with the pill.

export const COLUMN_W = 340;
/** Where the views start under the header (8 px inset + 34 px header). */
const CONTENT_TOP = 42;
const BOTTOM = 10;

/** Each column view's card height, without the header. */
const COLUMN_CARD: Partial<Record<IslandViewName, number>> = {
  overview: 268,
  empty: 196,
  approval: 212,
  question: 252,
  error: 248,
  finished: 222,
  confused: 176,
  note: 160,
  settings: 178,
  searching: 160,
  result: 160,
};

/** The question with options to pick from: room for its rows of choices. */
const QUESTION_PICKER_CARD = 272;

export function hasColumnLayout(view: IslandViewName): boolean {
  return view === "prompt" || COLUMN_CARD[view] != null;
}

/** The open island's size as a column. */
export function columnSize(view: IslandViewName, chatCount: number, picker: boolean): { w: number; h: number } {
  let card = COLUMN_CARD[view] ?? 200;
  if (view === "question" && picker) card = QUESTION_PICKER_CARD;
  // The chat: Mochi above the conversation, which grows as it does in a row.
  // `picker` there is its model list.
  if (view === "prompt") card = chatPromptHeight(chatCount, picker) + 76;
  // The overview with a WhatsApp conversation open (`picker`): the card alone, tall.
  if (view === "overview" && picker) card = CHAT_MAX_H + 20;
  return { w: COLUMN_W, h: CONTENT_TOP + card + BOTTOM };
}

/** Mochi's diameter at the top of a column card: a little smaller than in a row. */
const COLUMN_BOT_D = 46;

/** Mochi in a column: centred at the top of the (first) card. */
export function columnBot(w: number): { cx: number; cy: number; diameter: number } {
  return { cx: w / 2, cy: CONTENT_TOP + 12 + COLUMN_BOT_D / 2, diameter: COLUMN_BOT_D };
}

export type IslandStyle = "top" | "floating";
export type IslandMove = "drag" | "modifier" | "menu";

const MOVES: readonly IslandMove[] = ["drag", "modifier", "menu"];

/** A value this build doesn't know reads as the island at the top. */
export function islandStyle(value: unknown): IslandStyle {
  return value === "floating" ? "floating" : "top";
}

/** A value this build doesn't know reads as press and drag. */
export function islandMove(value: unknown): IslandMove {
  return MOVES.includes(value as IslandMove) ? (value as IslandMove) : "drag";
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Room a floating island keeps from the side of its window (and of the screen). */
export const SIDE_GAP = 12;

/**
 * The island's rectangle in its window. At the top of the screen it hangs from
 * the window's top centre, as it shipped; a floating pill is centred on `cx`
 * and, opening upwards, stands on the window's bottom edge. Near a side of the
 * screen Rust holds the window against that side, and the island, too wide to
 * stay centred on the pill, lines up with it there and grows down or up
 * instead of running off the screen.
 */
export function islandBox(layout: IslandLayout, viewport: { w: number; h: number }, w: number, h: number): Box {
  if (!layout.floating) return { x: (viewport.w - w) / 2, y: 0, w, h };
  const cx = layout.cx >= 0 ? layout.cx : viewport.w / 2;
  const room = viewport.w - w;
  const lo = Math.max(0, Math.min(SIDE_GAP, room / 2));
  const hi = Math.max(lo, room - lo);
  const x = Math.min(Math.max(cx - w / 2, lo), hi);
  // From the line it opens from; a panel held on the screen keeps it inside.
  const edge = layout.edge ?? (layout.up ? viewport.h : 0);
  const y = Math.min(Math.max(layout.up ? edge - h : edge, 0), Math.max(0, viewport.h - h));
  return { x, y, w, h };
}

/** CSS border-radius: the top edge keeps its square top corners, a pill has none. */
export function islandCorners(floating: boolean, r: number): string {
  return floating ? `${r}px` : `0 0 ${r}px ${r}px`;
}

/** A closed or compact floating island is a pill: its ends fully round, lying or standing. */
export function pillRadius(floating: boolean, h: number, otherwise: number, w = Infinity): number {
  return floating ? Math.min(w, h) / 2 : otherwise;
}

/**
 * Floating, there is no top edge to wake a hidden island from: "Hide the
 * island" keeps the bare pill instead, or it could never be found again.
 */
export function floatingClosed(value: unknown, floating: boolean): ClosedIsland {
  const style = closedIsland(value);
  return floating && style === "hidden" ? "empty" : style;
}

/**
 * Whether a press on the folded or compact pill may move it: always after Move
 * the island in the tray, with Ctrl held unless only the menu moves it, and
 * with a plain press in "drag" mode except on Mochi, whose drag puts him on
 * the desktop.
 */
export function canStartMove(move: IslandMove, ctrl: boolean, armed: boolean, onMochi: boolean): boolean {
  if (armed) return true;
  switch (move) {
    case "menu":
      return false;
    case "modifier":
      return ctrl;
    case "drag":
      return ctrl || !onMochi;
  }
}
