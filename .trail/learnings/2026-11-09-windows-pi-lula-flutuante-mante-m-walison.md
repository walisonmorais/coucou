---
title: "Windows: pílula flutuante mantém posição no boot, troca de monitores e DPI 125%"
author: Walison
date: 2026-11-09
branch: windows
id: l-a8e942ec
scope: repo
status: active
src: agent
touches:
  - windows/src-tauri/src/island.rs
  - windows/src-tauri/src/lib.rs
  - windows/src-tauri/src/settings.rs
  - windows/src/island/island.ts
  - windows/src/main.ts
---

Causas do bug em que a pílula flutuante voltava para o topo ou aparecia deslocada no meio-esquerda ao iniciar o Windows:
1. Coordenadas virtuais e barra de tarefas no boot: com múltiplos monitores (ex.: tela 125% + TV sem fio 100%), o Windows altera a origem virtual do monitor entre (-1920, 0) e (0, 0), e a barra de tarefas altera work_area após o login. IslandSpot agora persiste cell (0..8), rx/ry (fração da work_area) e display (DisplayId::key()), e resolve_floating_spot recalcula o ponto exato no monitor correto em vez de descartar o spot e cair no fallback do topo central.
2. Corrida de DPR/zoom no WebView2 no boot: em monitores 125% (scale 1.25), o WebView2 reporta window.devicePixelRatio = 1.0 no primeiro frame antes de aplicar o DPI do monitor. fit_zoom(1.0) definia zoom = 1.25, resultando em dpr composto 1.5625 (1.25 * 1.25), reduzindo o viewport CSS de 900x525 para 576x336 (< 640x300) e prendendo a ilha em x=0, y=36 (meio-esquerda). checkZoom em main.ts agora revalida após estabilização do DPR, e main.ts aguarda Bridge.boot() + Bridge.islandLayout() antes de instanciar Island(root, initialLayout).
3. Nota de build no Windows: executar cargo sempre com letra de drive maiúscula (D:\05 - COUCOU) para preservar o hash de fingerprint do Cargo.
