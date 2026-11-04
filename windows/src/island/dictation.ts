// Dictation in the island's pill (Dictation settings → Show in the island's
// pill): what the dictation pill draws, drawn in the compact island instead,
// between Mochi and the agents, where the date and time sit. The dots follow
// the voice, a wave while the words are written, the hands-free buttons, a
// call's clock, a short message. Rust sends the same `pill-state` and
// `pill-bands` the pill gets; the dictation pill stays away meanwhile.

import { FlowBridge, clock, type PillState } from "../core/flow";
import { HUB_ICONS } from "../hub/ui";
import { N_, t } from "../i18n/i18n";

export const BANDS = 9;

export type DictationLook =
  | { kind: "live" }
  | { kind: "thinking" }
  | { kind: "handsFree" }
  | { kind: "message"; text: string; failed: boolean }
  | { kind: "announce"; id: number; text: string; tint: string; action: boolean }
  | { kind: "note"; startedAt: number };

/**
 * What the island shows of the dictation, or null when it shows nothing of it
 * (the option is off, or nothing is under way). No DOM, no translation: the
 * message is the English key.
 */
export function dictationLook(s: PillState | null): DictationLook | null {
  if (!s || !s.inIsland) return null;
  switch (s.phase) {
    case "listening":
      return { kind: "live" };
    case "thinking":
      return { kind: "thinking" };
    case "locked":
      return { kind: "handsFree" };
    case "copied":
      return { kind: "message", text: N_("Copied · press Ctrl+V to paste"), failed: false };
    case "failed":
      return { kind: "message", text: N_("Microphone unavailable"), failed: true };
    case "pastedAgain":
      return { kind: "message", text: N_("Last dictation pasted"), failed: false };
  }
  const a = s.announcement;
  if (a) return { kind: "announce", id: a.id, text: a.text, tint: a.tint, action: !!a.actionId };
  if (s.noteStartedAt) return { kind: "note", startedAt: s.noteStartedAt };
  return null;
}

/** Where dot `i` goes: the voice, or a slow wave while the words are written. */
export function dotGoal(kind: DictationLook["kind"], now: number, i: number, voice: readonly number[]): number {
  if (kind === "thinking") return 0.25 + 0.25 * Math.sin(now / 160 - i * 0.7);
  if (kind === "live" || kind === "handsFree") return voice[i] ?? 0;
  return 0;
}

/** Where the dictation starts in the island turned dictation pill: after Mochi (island/island.ts). */
export const DICTATION_LEFT = 42;
/** Mochi's centre there: nearer the end than in the compact island. */
export const DICTATION_BOT_CX = 24;
const DICTATION_RIGHT = 14;
const DICTATION_MIN_W = 104;
const DICTATION_MAX_W = 340;

/** The island's width while it is the dictation pill, for content `content` px wide. */
export function dictationIslandWidth(content: number): number {
  const w = Math.ceil(DICTATION_LEFT + Math.max(0, content) + DICTATION_RIGHT);
  return Math.max(DICTATION_MIN_W, Math.min(DICTATION_MAX_W, w));
}

function svgIcon(name: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", HUB_ICONS[name] ?? "");
  svg.append(path);
  return svg;
}

function span(cls: string, text = ""): HTMLSpanElement {
  const e = document.createElement("span");
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** A press here is the dictation's, not the island's (which would open). */
function keep(e: Event) {
  e.stopPropagation();
}

export class IslandDictation {
  readonly el = document.createElement("div");
  private look: DictationLook | null = null;
  private shown = false;
  private key = "";
  /** What shows, at its own width: the island takes it (see contentWidth). */
  private readonly row = span("row");
  private readonly bars = span("bars");
  private readonly levels = new Array<number>(BANDS).fill(0);
  private readonly voice = new Array<number>(BANDS).fill(0);
  private frame: number | null = null;
  private clockTimer: number | null = null;
  private last = 0;

  constructor() {
    this.el.id = "island-dictation";
    for (let i = 0; i < BANDS; i++) this.bars.append(document.createElement("i"));
    this.el.addEventListener("mousedown", keep);
    this.el.append(this.row);
  }

  /** How wide what shows is, as drawn; 0 when nothing shows. */
  contentWidth(): number {
    return this.shown ? this.row.getBoundingClientRect().width : 0;
  }

  /** Something of the dictation shows in the island right now. */
  get on(): boolean {
    return this.shown;
  }

  /** The voice's nine bands, about 30 times a second while you speak. */
  setBands(bands: readonly number[]) {
    for (let i = 0; i < BANDS; i++) this.voice[i] = bands[i] ?? 0;
    this.wake();
  }

  /** What to show, and whether the island has room for it now (compact). */
  render(look: DictationLook | null, room: boolean, languageKey: string) {
    if (look?.kind === "live" && this.look?.kind !== "live" && this.look?.kind !== "handsFree") this.voice.fill(0);
    this.look = look;
    const shown = room && look != null;
    if (shown !== this.shown) {
      this.shown = shown;
      this.el.classList.toggle("on", shown);
    }
    const key = look ? `${JSON.stringify(look)}|${languageKey}` : "";
    if (key !== this.key) {
      this.key = key;
      this.build();
    }
    this.wake();
  }

  private build() {
    const look = this.look;
    this.row.replaceChildren();
    this.el.className = look ? look.kind : "";
    this.el.title = "";
    this.el.onclick = null;
    if (this.shown) this.el.classList.add("on");
    if (!look) return;
    const button = (icon: string, tip: string, action: string, filled = false) => {
      const b = document.createElement("button");
      b.className = filled ? "dbtn filled" : "dbtn";
      b.title = tip;
      b.setAttribute("aria-label", tip);
      b.append(svgIcon(icon));
      b.addEventListener("mousedown", keep);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        void FlowBridge.pillAction(action);
      });
      return b;
    };
    switch (look.kind) {
      case "live":
      case "thinking":
        this.row.append(this.bars);
        break;
      case "handsFree":
        this.row.append(button("x", t("Cancel"), "cancel"), this.bars, button("check", t("Paste"), "finish", true));
        break;
      case "message": {
        const icon = span("icon");
        icon.append(svgIcon(look.failed ? "mic" : "copy"));
        this.row.append(icon, span("text", t(look.text)));
        break;
      }
      case "announce": {
        const text = span("text", look.text);
        text.style.color = look.tint || "";
        this.row.append(text);
        if (look.action) {
          this.el.classList.add("act");
          this.el.title = look.text;
        }
        this.el.onclick = look.action
          ? (e) => {
            e.stopPropagation();
            void FlowBridge.pillAction("announcement", look.id);
          }
          : null;
        break;
      }
      case "note": {
        const stop = document.createElement("button");
        stop.className = "stop";
        stop.title = t("Stop");
        stop.append(document.createElement("i"));
        stop.addEventListener("mousedown", keep);
        stop.addEventListener("click", (e) => {
          e.stopPropagation();
          void FlowBridge.pillAction("stopNote");
        });
        const c = span("clock");
        c.textContent = clock((Date.now() - look.startedAt) / 1000);
        this.row.append(span("rec"), c, stop);
        break;
      }
    }
  }

  /** Runs the dots only while they move; a call's clock once a second. Nothing otherwise. */
  private wake() {
    const kind = this.shown ? this.look?.kind : undefined;
    const moving = kind === "live" || kind === "thinking" || kind === "handsFree";
    if (moving && this.frame === null) {
      this.last = performance.now();
      this.frame = requestAnimationFrame((now) => this.tick(now));
    }
    const ticking = kind === "note";
    if (ticking && this.clockTimer === null) {
      this.clockTimer = window.setInterval(() => this.tickClock(), 1000);
    } else if (!ticking && this.clockTimer !== null) {
      window.clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  }

  private tickClock() {
    const look = this.look;
    if (look?.kind !== "note") return;
    const c = this.el.querySelector(".clock");
    if (c) c.textContent = clock((Date.now() - look.startedAt) / 1000);
  }

  private tick(now: number) {
    this.frame = null;
    const kind = this.shown ? this.look?.kind : undefined;
    if (kind !== "live" && kind !== "thinking" && kind !== "handsFree") return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const vertical = this.el.parentElement?.classList.contains("vertical") ?? false;
    for (let i = 0; i < BANDS; i++) {
      const goal = dotGoal(kind, now, i, this.voice);
      this.levels[i] += (goal - this.levels[i]) * Math.min(1, dt * 14);
      const bar = this.bars.children[i] as HTMLElement;
      const size = `${3 + 14 * Math.max(0, Math.min(1, this.levels[i]))}px`;
      bar.style.height = vertical ? "3px" : size;
      bar.style.width = vertical ? size : "3px";
    }
    this.frame = requestAnimationFrame((n) => this.tick(n));
  }
}
