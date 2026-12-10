// EdiProf para Windows: o mesmo app do APK Android, no computador.
//  - Janela principal = o site ao vivo (ediprof.vercel.app), com a ponte window.EdiProfApp.
//  - Robô da Sala do Futuro em segundo plano (roboServico), login gov.br e Mapear (salaFuturo).
//  - Fica na bandeja (perto do relógio) ao fechar a janela e abre com o Windows, escondido,
//    para o robô lançar no horário mesmo sem o EdiProf aberto na tela.
//  - Atualiza sozinho (atualizacao.js) a partir do mesmo site que distribui o APK.
'use strict';
const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, powerMonitor, nativeImage } = require('electron');

const SITE = 'https://ediprof.vercel.app/';
const APP_ID = 'com.profsis3.ediprof';
const icone = path.join(__dirname, '..', 'build', 'icon.png');

// Só para os testes (app não empacotado): pasta de dados separada e telas simuladas.
const TESTE = !app.isPackaged && process.env.EDIPROF_TESTE ? process.env.EDIPROF_TESTE : null;
if (TESTE && process.env.EDIPROF_DADOS) app.setPath('userData', process.env.EDIPROF_DADOS);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId(APP_ID);

const prefs = require('./prefs');
const robo = require('./robo');
const sync = require('./roboSync');
const servico = require('./roboServico');
const salaFuturo = require('./salaFuturo');
const atualizacao = require('./atualizacao');
const avisos = require('./avisos');

let janela = null;
let bandeja = null;
app.isQuitting = false;

// ------------------------------------------------------------------ ponte do site (AppBridge)
const ponte = {
  versao: () => app.getVersion(),
  plataforma: () => 'windows',
  verificarAtualizacao: () => { setImmediate(() => atualizacao.verificarManual()); },
  abrirSalaFuturo: () => { setImmediate(() => salaFuturo.abrir({})); },
  estadoSalaFuturo: () => salaFuturo.estado(),
  mapasSalaFuturo: () => salaFuturo.mapas(),
  confirmarMapasSalaFuturo: (enviados) => salaFuturo.confirmarMapas(String(enviados)),
  agendarRoboSalaFuturo: (json) => robo.agendar(String(json)),
  estadoRoboSalaFuturo: () => robo.estado(),
  rodarRoboSalaFuturo: () => { setImmediate(() => servico.iniciar()); },
  pausarRoboSalaFuturo: (sim) => robo.pausar(!!sim),
  cancelarRodadaSalaFuturo: () => servico.cancelar(),
  recomecarRoboSalaFuturo: () => { robo.recomecarHoje(); sync.sincronizarTudo(); },
  refazerRoboSalaFuturo: (id, parte) => { robo.refazer(String(id), String(parte)); sync.sincronizarTudo(); },
  limparLogRoboSalaFuturo: () => robo.limparVisao(),
  logRoboSalaFuturo: (todas) => robo.logPainel(!!todas),
  marcarFeitoRoboSalaFuturo: (id, parte) => {
    robo.concluir(String(id), String(parte));
    robo.log('✔ Professor marcou ' + parte + ' da aula ' + id + ' como já lançada.');
    sync.sincronizarTudo();
  },
  permitirPuxarAtualizar: () => { },
  liberarRoboSalaFuturo: (data, turmaId) => { robo.liberar(String(data), String(turmaId)); setImmediate(() => robo.disparar()); },
  pedirNotasSalaFuturo: (json) => { robo.pedirNotas(String(json)); setImmediate(() => robo.disparar()); },
  resultadosNotasSalaFuturo: () => robo.resultadosNotas(),
  apagarResultadoNotasSalaFuturo: (id) => robo.apagarResultadoNotas(String(id)),
  cancelarNotasSalaFuturo: () => robo.cancelarNotas(),
  configurarSyncRobo: (json) => { sync.configurar(String(json)); sync.sincronizarTudo(); },
  infoSyncRobo: () => sync.info(),
  sincronizarRobo: () => sync.sincronizarTudo(),
  diagnosticosRoboSalaFuturo: () => robo.diagnosticos(),
  abrirColaNotasSalaFuturo: (json) => { setImmediate(() => salaFuturo.abrir({ cola: String(json) })); },
};

ipcMain.on('edi-metodos', (e) => { e.returnValue = janela && e.sender === janela.webContents ? Object.keys(ponte) : []; });
ipcMain.on('edi', (e, nome, args) => {
  let r = null;
  try {
    if (janela && e.sender === janela.webContents && typeof ponte[nome] === 'function') r = ponte[nome](...(Array.isArray(args) ? args : []));
  } catch (err) { console.error('EdiProfApp.' + nome, err); }
  e.returnValue = r === undefined ? null : r;
});

// ------------------------------------------------------------------ janela principal
// O site confere a fila de mapas, resultados de notas e o estado do robô quando a página "volta
// a aparecer" (visibilitychange), como no celular ao sair da tela da Sala do Futuro.
let ultimoAviso = 0;
function avisarSiteQueVoltou(forcar) {
  if (!janela || janela.isDestroyed()) return;
  if (!forcar && Date.now() - ultimoAviso < 20000) return;
  ultimoAviso = Date.now();
  janela.webContents.executeJavaScript("document.hidden || document.dispatchEvent(new Event('visibilitychange'))", true).catch(() => { });
}

function criarJanela(oculta) {
  const w = new BrowserWindow({
    width: 1300, height: 880, minWidth: 380, minHeight: 500, show: false, icon: icone,
    title: 'EdiProf', autoHideMenuBar: true, backgroundColor: '#141417',
    webPreferences: { preload: path.join(__dirname, 'preload-edi.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: true },
  });
  janela = w;
  // O site reconhece o app por aqui (mesmo marcador do APK) e troca "Instalar app" por
  // "Verificar atualização".
  w.webContents.setUserAgent(w.webContents.getUserAgent() + ' EdiProfApp/' + app.getVersion() + ' EdiProfWindows');
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) || /^(blob|about):/i.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: icone, webPreferences: { sandbox: true, contextIsolation: true } } };
    }
    shell.openExternal(url).catch(() => { });
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => { if (!/^https?:/i.test(url)) { e.preventDefault(); shell.openExternal(url).catch(() => { }); } });
  w.webContents.on('render-process-gone', () => { setTimeout(() => { if (!w.isDestroyed()) w.loadURL(SITE); }, 1000); });
  w.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) { w.webContents.reload(); e.preventDefault(); }
    else if (input.alt && input.key === 'ArrowLeft' && w.webContents.canGoBack()) { w.webContents.goBack(); e.preventDefault(); }
    else if (input.control && input.shift && input.key.toLowerCase() === 'i') { w.webContents.toggleDevTools(); e.preventDefault(); }
  });
  w.webContents.on('did-fail-load', (e, codigo, descricao, url, principal) => {
    if (!principal || codigo === -3) return;
    // Sem internet: mostra um aviso simples e tenta de novo em 20 s.
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<body style="font:16px Segoe UI;background:#141417;color:#eee;padding:40px">' +
      '<h2>Sem conexão com o EdiProf</h2><p>Confira a internet. Tentando de novo em 20 segundos…</p></body>'));
    setTimeout(() => { if (!w.isDestroyed()) w.loadURL(SITE); }, 20000);
  });
  w.once('ready-to-show', () => { if (!oculta) w.show(); });
  w.on('show', () => avisarSiteQueVoltou(false));
  w.on('focus', () => avisarSiteQueVoltou(false));
  w.on('close', (e) => {
    if (app.isQuitting) return;
    // Fechar = esconder na bandeja: o robô continua lançando no horário.
    e.preventDefault();
    w.hide();
    if (!prefs('app').get('avisouBandeja', false)) {
      prefs('app').set({ avisouBandeja: true });
      avisos.avisar('O EdiProf continua ligado', 'O robô segue lançando no horário. Para abrir de novo, clique no ícone do EdiProf perto do relógio. Para sair de vez: botão direito no ícone › Sair.', mostrar);
    }
  });
  w.loadURL(SITE);
}

function mostrar() {
  if (!janela || janela.isDestroyed()) { criarJanela(false); return; }
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

function janelaVisivel() { return !!(janela && !janela.isDestroyed() && janela.isVisible() && !janela.isMinimized()); }

// ------------------------------------------------------------------ bandeja
function montarMenu() {
  if (!bandeja) return;
  const st = servico.estado;
  const linha = st.rodando ? '🔄 ' + (st.ultimaAcao || 'Robô lançando…').slice(0, 60) : (robo.pausado() ? '⏸ Robô pausado' : '🟢 Robô ativo');
  bandeja.setToolTip(('EdiProf — ' + linha).slice(0, 127));
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir o EdiProf', click: mostrar },
    { label: 'Abrir a Sala do Futuro (login / Mapear)', click: () => salaFuturo.abrir({}) },
    { type: 'separator' },
    { label: linha, enabled: false },
    st.rodando ? { label: '⛔ Parar o robô agora', click: () => servico.parar() } : { label: '🤖 Lançar agora as aulas que já terminaram', click: () => servico.iniciar() },
    robo.pausado() ? { label: '▶️ Retomar o robô', click: () => { robo.pausar(false); montarMenu(); } } : { label: '⏸ Pausar o robô', click: () => { robo.pausar(true); montarMenu(); } },
    { type: 'separator' },
    { label: 'Verificar atualização (versão ' + app.getVersion() + ')', click: () => atualizacao.verificarManual() },
    { label: 'Abrir com o Windows', type: 'checkbox', checked: abreComWindows(), click: (i) => definirAbrirComWindows(i.checked) },
    { label: 'Sair (o robô para)', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

function abreComWindows() { return prefs('app').get('abrirComWindows', true) !== false; }
function definirAbrirComWindows(sim) {
  prefs('app').set({ abrirComWindows: !!sim });
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!sim, args: ['--oculto'] });
}

// ------------------------------------------------------------------ início
app.on('second-instance', () => mostrar());

app.whenReady().then(() => {
  if (TESTE) require(path.resolve(TESTE))({ robo, sync, servico, salaFuturo, janela: () => janela });
  const oculta = process.argv.includes('--oculto') || atualizacao.abrirOcultoDepoisDeAtualizar();
  definirAbrirComWindows(abreComWindows());
  criarJanela(oculta);

  bandeja = new Tray(nativeImage.createFromPath(icone).resize({ width: 16, height: 16 }));
  bandeja.on('click', mostrar);
  montarMenu();
  servico.quandoMudar(() => montarMenu());
  salaFuturo.quandoFechar(() => avisarSiteQueVoltou(true));

  // "Alarmes" do robô: confere a cada 20 s e ao acordar o computador.
  robo.agendarProximo();
  setInterval(() => robo.conferirAlarmes(), 20000);
  powerMonitor.on('resume', () => setTimeout(() => { robo.conferirAlarmes(); sync.sincronizarTudo(); }, 15000));
  sync.sincronizarTudo();

  atualizacao.iniciar({ ocupado: () => servico.estado.rodando || salaFuturo.aberta(), janelaVisivel });
});

// Janela fechada não encerra o app (fica na bandeja).
app.on('window-all-closed', () => { });
app.on('before-quit', () => { app.isQuitting = true; });
