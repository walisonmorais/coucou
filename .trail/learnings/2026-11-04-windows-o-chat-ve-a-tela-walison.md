---
title: "Windows: o chat vê a tela mandando a captura como imagem anexada, em qualquer mensagem"
author: Walison
date: 2026-11-04
branch: windows
cost: { minutes: 131, tokens: 637884 }
id: l-77b4cddd
scope: repo
status: active
src: agent
touches:
  - windows/src/core/state.ts
  - windows/src/island/floating.ts
  - windows/src/island/island.ts
  - windows/src/style.css
  - windows/src/views/views.ts
  - windows/src/views/whatsapp.ts
  - windows/tests/whatsapp.test.mjs
  - windows/src-tauri/src/desktop.rs
  - windows/src-tauri/src/island.rs
  - windows/src/core/layout.ts
---

## Decided
- "Ver tela" in the chat takes a picture of one display when a question is sent (switch off at launch). The picture goes out as a dropped picture does: ChatContext::Screen is turned into a File by chat::for_turn, so every provider's existing image path sends it. Unlike a dropped file, it rides with any turn, not only the first.
- Coucou's own windows (island, dictation pill, desktop Mochi) are left out with SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) for the capture, then put back.
- Shrunk to 1568 px on the long side and saved as PNG in the inbox (only the newest kept). PNG is written by hand with miniz_oxide, already a dependency: no png crate.
- Subscription CLIs (Antigravity, Gemini CLI, Codex) get a copy as attached.<ext> in their working folder: Antigravity is told to open it (tested: it read text from an image), Gemini gets @attached.png, Codex --image. Local servers (Ollama, LM Studio) get an image_url part; their history keeps the text only.
- The user picks the display as small icons (pointer, then numbered screens left to right); picking one shows its number large on it for 1.6 s (identify.html window). The pick folds to the chosen one when the text field takes focus.

## Tried and ruled out
- A <select> for the display: the user found it unreadable; numbered screen icons instead.

## Watch out
- Cursor and Copilot CLIs can't see the picture. Local models need a vision model (the user's Ollama server has gemma3:4b).
- identify.html loads its number from an initialization script; the page's script is a module file because the CSP forbids inline scripts.

In the code: windows/src-tauri/src/screen.rs, chat.rs (for_turn, Screen), cli_relay.rs (attach_image, image_note), local_chat.rs (image_part), lib.rs (chat_capture_screen, chat_screen_monitors, chat_screen_identify), windows/src/views/chat.ts (ScreenChat, monitorPick), windows/identify.html.
