---
title: "Windows: ilha como pílula flutuante arrastável"
author: Walison
date: 2026-11-03
branch: main
cost: { minutes: 1, tokens: 1300 }
id: l-9f8baefb
scope: repo
status: active
src: agent
---

Opção Settings → Geral → Island style ("top" padrão | "floating", só Windows). Settings novos: islandStyle, islandMove ("drag" | "modifier" = Ctrl | "menu" = bandeja "Move the island"), islandSpot (dono é o Rust, como desktopMochi; save_settings ignora o que o webview manda).

Como funciona:
- islandSpot = centro da pílula compacta (288×32 lógico) em pixels físicos do desktop virtual. Metade de cima do monitor abre para baixo; metade de baixo abre para cima (o lado de onde ela abre fica fixo ao soltar: spot_from_drop).
- A janela continua 720×320 aberta / do tamanho da pílula fechada. O painel aberto é preso dentro do monitor, e a ilha se desloca DENTRO da janela: o Rust emite `island-layout` {floating, up, cx}; a página desenha via islandBox (src/island/floating.ts). Não centralizar mais com translateX(-50%).
- Arraste: a página só detecta o início (passou de DRAG_THRESHOLD) e chama island_drag_begin; uma thread no Rust move a janela seguindo GetCursorPos até o botão soltar, salva o spot e emite `island-moved`. Mesma técnica do Mochi da área de trabalho.
- O clique que abre a ilha agora é decidido no mouseup quando a pressão pode virar arraste (antes era no mousedown).
- No modo flutuante, closedIsland "hidden" vira "empty" (floatingClosed): sem borda de tela não haveria como acordá-la.
- Descartado: o PR #1032 (só topo/base, colado na borda) não cobria posição livre.

## Coluna nas laterais (adicionado depois)

- Pílula no terço esquerdo ou direito do monitor (opens_as_column): o painel aberto passa de 720×320 para 720×560 (COLUMN_H) e o layout ganha `column` e `edge` (linha de onde a ilha abre, medida do topo da janela). A janela é presa ao monitor também na vertical; a página usa `edge` para manter a ilha no lugar certo dentro dela.
- Só as telas principais têm coluna (hasColumnLayout em src/island/floating.ts): overview, empty, approval, question, error, finished, confused, note, prompt, searching, result. As outras (upload, mail, recap, wardrobe, update, whatsNew, greeting) abrem largas, alinhadas à borda da pílula.
- Em coluna: largura 340, altura por tela (COLUMN_CARD), Mochi centralizado no topo do card (columnBot) e a classe `#island.column` em style.css troca o padding esquerdo de 108–118 px (espaço do Mochi) por padding no topo. Cards montados com stack() têm padding inline: as regras de coluna usam !important.
- Antes da coluna, o bug era a ilha aberta (640 px) centralizada na pílula colada na borda: metade saía da tela. islandBox agora prende a ilha dentro da janela (SIDE_GAP 12).
- Prévia sem o app: `npm run dev` + http://localhost:1420/dev/island-preview.html; simular com window.__emit("island-layout", {floating:true, up:false, column:true, cx:156, edge:16}) e eventos "hook" (PermissionRequest, Stop…).

## Pílula em pé nas laterais

- No terço esquerdo/direito a própria pílula fica em pé: compacta 52×168 (V_PILL_W/V_PILL_H, iguais em island.rs e floating.ts), fechada CLOSED_H × closedW (texto com writing-mode vertical). Classe `#island.vertical`.
- O Rust usa pill_for(x) em clamp_spot, floating_place, spot_from_drop e grid_spot: nas colunas laterais da grade a margem é calculada com a pílula em pé. A coluna aberta parte da ponta de cima (ou de baixo, quando `up`) da pílula em pé.
- Compacta em pé: Mochi no topo (standingBot), só a hora (sem a data), o percentual do plano sem a bolinha, a grade de agentes embaixo.
- Prévia com o painel do navegador oculto: requestAnimationFrame fica pausado; para testar, sobrescrever com setTimeout antes de carregar main.ts.
- Pílula fechada em pé: o comprimento vem de scrollHeight (closedTextLength), não de scrollWidth — com writing-mode vertical o scrollWidth é a espessura e a pílula ficava curta, cortando o texto. Ao trocar de orientação, applyGeometry roda antes de medir (a classe .vertical precisa estar aplicada) e closedKey é zerado.
- Compacta em pé: dia da semana, data em números (ordem do idioma) e hora em três linhas, centralizados com o plano entre o Mochi e a grade (standingMiddle).
- A tela da engrenagem (view "settings") também tem coluna.
- Pílula fechada em pé: o usuário pediu texto legível (sem girar). Ficou com 40 px de largura (STANDING_CLOSED_W) e linhas curtas empilhadas, como a compacta (standingClosedText): data e hora em 3 linhas, plano só com o percentual, música com as letras em pé (text-orientation: upright). Texto girado (writing-mode sem upright) foi descartado por ser difícil de ler.
- A classe `.vertical` tem que estar na ilha antes de medir a pílula fechada (updateClosed aplica ela também): sem isso, ao fechar a ilha, o texto era medido deitado, numa linha, e a pílula em pé ficava no tamanho mínimo (o título da música cortava em 80 px).
- Com o PR #1026 (Tocando agora), a pílula fechada no estilo música lê State.playingTrack (Spotify primeiro, depois Tocando agora), não só o Spotify.
