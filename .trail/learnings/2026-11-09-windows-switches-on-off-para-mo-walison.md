---
title: "Windows: switches ON/OFF para módulos Flow, Notch e Mail na sidebar"
author: Walison
date: 2026-11-09
branch: windows
id: l-1fd64c19
scope: repo
status: active
src: agent
touches:
  - windows/src-tauri/src/flow/mod.rs
  - windows/src-tauri/src/island.rs
  - windows/src-tauri/src/lib.rs
  - windows/src-tauri/src/mail/mod.rs
  - windows/src-tauri/src/settings.rs
  - windows/src/core/state.ts
  - windows/src/hub/hub.css
  - windows/src/hub/shell.ts
  - windows/src/island/island.ts
  - windows/src/main.ts
---

Adicionados flowEnabled, notchEnabled e mailEnabled em Settings e nos cabeçalhos da sidebar do Hub (windows/src/hub/shell.ts, windows/src-tauri/src/lib.rs). Quando notchEnabled=false, flow::island_pill em windows/src-tauri/src/flow/mod.rs retorna false because otherwise o modo ditado tentaria renderizar dentro da janela main oculta em vez de abrir a pílula autônoma (pill.html).
