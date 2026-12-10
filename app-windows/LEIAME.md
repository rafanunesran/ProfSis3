# EdiProf para Windows

O mesmo app do APK Android, no computador (Electron). Abre o site ao vivo
(ediprof.vercel.app) com a ponte `window.EdiProfApp` igual à do APK, e roda o robô da Sala do
Futuro em segundo plano numa janela invisível, com `window.RoboApp` síncrono.

| APK (Kotlin) | Windows (src/) |
|---|---|
| MainActivity + AppBridge | main.js (ponte `edi`) + preload-edi.js |
| RoboSalaFuturo | robo.js (alarmes viram um relógio de 20 s, que também dispara ao acordar o PC) |
| RoboServico | roboServico.js (janela invisível 420x900, layout de celular) |
| RoboSync | roboSync.js (mesmos documentos do Firestore: o PC é mais um aparelho) |
| RoboScript | roboScript.js (scripts do robô vêm do site a cada rodada) |
| SalaFuturoActivity | salaFuturo.js + barra.html (login gov.br, Mapear, digitar notas) |
| UpdateChecker | atualizacao.js (electron-updater, instala sozinho quando a janela está escondida) |

- Fechar a janela = fica na bandeja; abre com o Windows escondido (`--oculto`).
- Instalador: `.github/workflows/deploy.yml`, job `windows` (só recompila quando `app-windows/`
  muda). Sai em `app-windows/dist/` junto com o site e a Vercel copia do github.io.
- Versão: `1.0.(10000 + commits até o último que mexeu em app-windows/)`.

Teste (Linux, sem internet, telas simuladas):

```bash
cd app-windows && npm ci && npm run copiar-robo
EDIPROF_TESTE=testes/teste-robo-electron.js EDIPROF_DADOS=$(mktemp -d) xvfb-run -a npx electron . --no-sandbox
```
