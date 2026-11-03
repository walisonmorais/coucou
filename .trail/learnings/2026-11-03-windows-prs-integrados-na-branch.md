# Windows: PRs abertos integrados na branch windows

## Decided
- Integrados (cherry-pick com -x, autor original mantido): #1022 (memória dos webviews), #1026 (Tocando agora), #1028 (letra sincronizada), #1029 (Pomodoro), #963, #999, #991, #1010 (parcial), #1027 (fones), #1031, #982, #1006, #1040 (Kimi), #1012 (cripto), #1024, #1009, #1013, #1007.
- PRs com commit "Merge current upstream main": aplicar `git cherry-pick -x -m 2 <merge>` (a diferença em relação à main da época, já reconciliada pelo autor) em vez do commit original, depois os commits seguintes. Corrigir a mensagem, que vem como "Merge current upstream main".
- extra.json em conflito: recriar a partir da nossa versão (HEAD) e acrescentar só as chaves que o PR adicionou; chaves que o PR apagou também precisam sair, senão o teste "every string the code shows is translated" falha por frase sem uso.

## Tried and ruled out
- #1022 sem `--renderer-process-limit=1`: um processo de renderização compartilhado derrubaria todas as janelas juntas.
- #1010 sem a tecla Copilot e o keyboard.rs: foram escritos para as teclas fixas do ditado; a 0.5.9 trocou por atalho próprio (logic.rs Combo). Entraram só a barra do ditado estável e o flow::init/ready.
- #1023 pulado: a main já tem o recurso (da04f8e).
- #1011 (Apple Music) pulado: 31 conflitos com o Tocando agora (#1026), que já mostra e controla o Apple Music.
- #964 trocado pelo #1024 (mesmo recurso, mais novo e testado).
- #971 e #972 pulados: só mexem no app do Mac (e o #971 mudaria Localizable.xcstrings, deixando strings.json desatualizado). #983 (OKX) também só mexe no Mac: ficou fora da branch windows.

## Watch out
- Testes de páginas do hub precisam de `window.addEventListener` no DOM falso (hero.ts) e de chamar `ctx.onLeave()` no fim quando a página liga temporizadores (página do Flow com desempenho do #1009), senão o node:test nunca termina.
- O primeiro commit do #1040 quebra os testes de settings; o segundo (45a991e) corrige.
- O teste Android PillsTest.kt foi resolvido à mão (exclusões de Now Playing, Focus e cripto) e não foi rodado.
- A branch de trabalho do Windows é `windows` (só o que é do Windows; a pasta também se chama windows/, então use refs/heads/windows ou `--` nos comandos git). `windows-pilula-flutuante` ficou como cópia de segurança.
