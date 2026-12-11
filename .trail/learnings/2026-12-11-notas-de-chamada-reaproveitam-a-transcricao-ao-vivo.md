---
title: "Notas de chamada: a transcrição final reaproveita a ao vivo e só transcreve o que faltou"
author: Walisonmorais
date: 2026-12-11
scope: repo
status: active
touches:
  - windows/src-tauri/src/notes/mod.rs
  - windows/src-tauri/src/speech/mod.rs
  - windows/src/hub/pages/notes.ts
---

## Decided
- O original transcrevia a gravação inteira de novo ao parar a chamada, e isso demorava tanto quanto a própria transcrição. O Walison pediu para aproveitar o texto que já aparece ao vivo.
- Agora cada bloco ao vivo guarda suas palavras, com o tempo de cada uma, num arquivo ao lado do áudio. No fim, só são transcritos os trechos que nenhum bloco cobriu: o final da chamada, ou o começo enquanto o modelo de voz carregava.
- A separação das vozes (diarize) continua rodando sobre o áudio inteiro, porque é ela que faz a transcrição "pessoa por pessoa".
- A página mostra uma porcentagem: 0–90 % sobre o que falta transcrever, depois a separação das vozes.

## Watch out
- Os blocos silenciosos também são guardados, sem palavras. Sem eles, todo silêncio viraria um trecho "faltando" e seria transcrito de novo.
- Um bloco transcrito depois que a gravação parou não é guardado, para não recriar o arquivo depois de apagado.

In the code: windows/src-tauri/src/notes/mod.rs: LivePiece, live_path (mic.live.jsonl, system.live.jsonl), gaps, missing, words_of, spawn_live, transcript. speech::transcribe_with_progress.
