---
title: "Windows: o ditado vira a pílula do Mochi quando a ilha é a pílula flutuante"
author: Walison
date: 2026-11-04
branch: windows
cost: { minutes: 51, tokens: 188219 }
id: l-801fc6f9
scope: repo
status: active
src: agent
touches:
  - windows/src-tauri/src/flow/store.rs
  - windows/src-tauri/src/flow/mod.rs
  - windows/src-tauri/src/flow/pill.rs
  - windows/src/island/dictation.ts
  - windows/src/core/flow.ts
  - windows/src/hub/shell.ts
  - windows/src/pill/main.ts
  - windows/src/hub/pages/flowsettings.ts
  - windows/src/island/fsm.ts
  - windows/src/island/island.ts
---

## Decided
- With the island as the floating pill, dictation no longer has a pill of its own: the compact island turns into the dictation pill (Mochi at its start, the 9 dots, hands-free ✕/✓, a call's clock, the messages), narrows to fit, and widens back when it ends. The user asked for the two pills to merge, not to sit side by side.
- On by default, but only in the floating style (at the top nothing overlaps); "Show in Mochi's pill" in Dictation settings turns it off.
- « OK Coucou » keeps the dictation pill window: the spoken answer plays from that page.
- Standing at a side, the pill does not change size; it shows only the dots (the key and Esc finish and cancel).

## Tried and ruled out
- Only replacing the date in the middle of the compact island: the user said it still looked like two pills.

## Watch out
- The effective switch is computed in Rust (prefs.in_island && island floating) and sent as PillState.inIsland; save_settings calls flow::island_style_changed so it follows a style change.
- The island holds compact while a dictation lasts (fsm.hold); an island it brought out folds 2.5 s after.

In the code: windows/src/island/dictation.ts, island.ts (setDictation, updateClock, targetSize), fsm.ts (hold), src-tauri/src/flow/pill.rs (is_visible, in_island), flow/mod.rs (island_pill, island_style_changed).
