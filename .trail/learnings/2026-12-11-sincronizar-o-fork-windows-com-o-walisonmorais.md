---
title: "Sincronizar o fork windows com o original: o que fica de cada lado"
author: Walisonmorais
date: 2026-12-11
cost: { minutes: 1, tokens: 1110 }
id: l-e032b43f
scope: repo
status: active
src: agent
touches:
  - windows/src/hub/shell.ts
  - windows/src/settings/phone.ts
  - windows/src/views/focus.ts
  - windows/src/i18n/extra.json
---

## Decided
- Flow: fica o "Keep the pill on screen" (showPill / hide_resting) do fork, que já funciona com a pílula do Mochi; o "Hide the pill until I dictate" (hidePill / hide_idle) do original fazia o mesmo e ficou de fora para não ter dois switches iguais.
- Barra lateral do Hub: vale o desenho novo do original (seções + menu Configurações); os switches Flow/Notch/Mail do fork ficam nas seções Flow e Mail e no grupo General do menu Configurações (Notch).
- Página do celular: vale o layout do Mac do original (Botan no iPhone + Android), sob a âncora de busca "phone.android" do fork.

## Watch out
- O catálogo do Mac traduz "Start" em francês como "Revoir": o botão do timer de foco usa a chave própria "Start focus" em extra.json. extra.json não pode repetir chaves do strings.json (teste i18n).
- O merge foi feito sem cargo nesta máquina: rodar cargo test antes de lançar.

In the code: windows/src-tauri/src/flow/{store,pill,mod}.rs, windows/src/hub/shell.ts (moduleOfSection, toggleModule), windows/src/settings/phone.ts, windows/src/views/focus.ts, windows/src/i18n/extra.json
