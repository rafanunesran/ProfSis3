// Sala do Futuro dentro do app (cópia de SalaFuturoActivity.kt): uma janela comum onde o
// professor entra com o gov.br e resolve o captcha ele mesmo. Barra verde em cima com o aviso e
// os botões Mapear, ?, ←, ↻ e Fechar. Os lançamentos NÃO rodam aqui: rodam em segundo plano
// (roboServico), com a sessão aberta nesta janela. Modo "digitar notas": abre a tela Lançar Nota
// e mostra a nota do EdiProf ao lado de cada campo (só para ler; não preenche nada).
'use strict';
const path = require('path');
const { BaseWindow, WebContentsView, ipcMain, dialog } = require('electron');
const prefs = require('./prefs');
const robo = require('./robo');
const roboScript = require('./roboScript');
const pontes = require('./pontes');
const JS_MAPEAR = require('./mapear');

const INICIO = 'https://saladofuturoprofessor.educacao.sp.gov.br/';
const DOMINIO = 'saladofuturoprofessor.educacao.sp.gov.br';
const ALTURA_BARRA = 64;
const icone = path.join(__dirname, '..', 'build', 'icon.png');

let atual = null; // { win, barra, pagina, opcoes, passouPeloGovBr, erros, ultimaUrl, colaJson, colaAberta }

function teste() { return prefs('sala_futuro_teste2'); }
function mapasP() { return prefs('sala_futuro_mapas'); }

function registrar(estadoEv, host) {
  const c = { ultimo_evento: estadoEv, ultimo_evento_em: Date.now() };
  if (estadoEv === 'logado') { c.logado_em = Date.now(); c.host = host; }
  teste().set(c);
}

function estado() {
  const p = teste();
  return JSON.stringify({ logadoEm: p.get('logado_em', 0), ultimoEvento: p.get('ultimo_evento', ''), ultimoEventoEm: p.get('ultimo_evento_em', 0) });
}

function mapas() { return JSON.stringify(mapasP().getJson('fila', [])); }
function confirmarMapas(enviados) {
  let ok; try { ok = JSON.parse(enviados); } catch (e) { return; }
  const feitos = new Set((ok || []).map(Number));
  mapasP().set({ fila: (mapasP().getJson('fila', []) || []).filter(m => m && !feitos.has(Number(m.mapeadoEm))) });
}
function guardarMapa(texto) {
  const fila = mapasP().getJson('fila', []) || [];
  const item = JSON.parse(texto); item.mapeadoEm = Date.now();
  fila.push(item);
  while (fila.length > 10) fila.shift();
  mapasP().set({ fila });
}

function status(t) { if (atual) atual.barra.webContents.send('status', t); }

let aoFechar = () => { };
function quandoFechar(fn) { aoFechar = fn; }

/** opcoes: { continuar: bool, cola: json-string } */
function abrir(opcoes = {}) {
  roboScript.atualizar().catch(() => { });
  if (atual && !atual.win.isDestroyed()) {
    // Já aberta: só traz para frente (o modo "digitar notas" precisa de janela nova).
    if (!opcoes.cola && !atual.opcoes.cola) {
      if (opcoes.continuar) { atual.opcoes.continuar = true; status('🤖 O robô precisa da Sala do Futuro aberta. Se pedir, entre com o gov.br; depois ele continua sozinho.'); atual.pagina.webContents.loadURL(INICIO.replace(/\/$/, '') + '/diario-classe__home'); }
      if (atual.win.isMinimized()) atual.win.restore();
      atual.win.show(); atual.win.focus();
      return;
    }
    atual.win.close();
  }
  const win = new BaseWindow({ width: 1200, height: 860, title: 'Sala do Futuro — EdiProf', icon: icone, autoHideMenuBar: true });
  const barra = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-barra.js'), contextIsolation: true, sandbox: true } });
  const pagina = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-robo.js'), contextIsolation: true, sandbox: true } });
  win.contentView.addChildView(barra);
  win.contentView.addChildView(pagina);
  const ajustar = () => {
    const b = win.getContentBounds();
    barra.setBounds({ x: 0, y: 0, width: b.width, height: ALTURA_BARRA });
    pagina.setBounds({ x: 0, y: ALTURA_BARRA, width: b.width, height: Math.max(0, b.height - ALTURA_BARRA) });
  };
  ajustar();
  win.on('resize', ajustar);
  const s = { win, barra, pagina, opcoes: Object.assign({}, opcoes), passouPeloGovBr: false, erros: [], ultimaUrl: '', colaJson: null, colaAberta: false };
  atual = s;

  let textoInicial = 'Entre com o gov.br. Esta janela só serve para o login e o Mapear; nada é lançado aqui.';
  if (opcoes.cola) {
    try { s.colaJson = JSON.parse(opcoes.cola); } catch (e) { s.colaJson = null; }
    if (s.colaJson) {
      pontes.registrar(pagina.webContents, ponteCola(s));
      // "__fechamento__" (Controle › Fechamento calculado): só abre Notas e Edição da turma.
      textoInicial = s.colaJson.atividade === '__media__'
        ? '✍️ Abrindo o Fechamento de ' + (s.colaJson.turma || '') + '… Se pedir, entre com o gov.br.'
        : s.colaJson.atividade === '__fechamento__'
        ? '✍️ Abrindo Notas e Edição de ' + (s.colaJson.turma || '') + ' para o fechamento… Se pedir, entre com o gov.br.'
        : '✍️ Abrindo a tela de notas de "' + (s.colaJson.atividade || '') + '"… Se pedir, entre com o gov.br. A nota de cada estudante vai aparecer ao lado do campo dele.';
    }
  }
  if (opcoes.continuar) textoInicial = '🤖 O robô precisa da Sala do Futuro aberta. Se pedir, entre com o gov.br; depois ele continua sozinho.';
  barra.webContents.loadFile(path.join(__dirname, 'barra.html'));
  barra.webContents.once('did-finish-load', () => status(textoInicial));

  const wc = pagina.webContents;
  // O login pode abrir o gov.br em "nova janela": aqui ela abre nesta mesma janela.
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) wc.loadURL(url); return { action: 'deny' }; });
  wc.on('console-message', (e) => {
    if (e.level === 'error') { s.erros.push(String(e.message).slice(0, 200)); while (s.erros.length > 6) s.erros.shift(); }
  });
  wc.on('did-finish-load', () => conferir(s, wc.getURL()));
  win.on('closed', () => {
    if (atual === s) atual = null;
    try { pagina.webContents.close(); barra.webContents.close(); } catch (e) { }
    aoFechar();
  });

  registrar('aberto', '');
  wc.loadURL(opcoes.continuar || s.colaJson ? INICIO.replace(/\/$/, '') + '/diario-classe__home' : INICIO);
}

function ponteCola(s) {
  return {
    tarefas: () => '[]',
    itensCola: () => JSON.stringify((s.colaJson && s.colaJson.itens) || []),
    parado: () => s.colaAberta,
    notas: () => {
      const d = s.colaJson;
      if (!d || s.colaAberta) return '[]';
      return JSON.stringify([{ id: 'abrir', tipo: 'abrir', turma: d.turmaNome || '', disciplina: d.disciplina || '', bimestre: parseInt(d.bimestre, 10) || 0,
        atividades: [{ nome: d.atividade || '', cadastrada: true }] }]);
    },
    log: (t) => robo.log('[✍️] ' + t),
    diagnostico: (t) => robo.diagnostico(t),
    marcarNotas: () => { },
    concluirNotas: (id, resultado) => {
      s.colaAberta = true;
      let ok = true; try { const r = JSON.parse(resultado); ok = r.ok !== false; } catch (e) { }
      if (ok) mostrarEtiquetas(s);
      const fech = s.colaJson && s.colaJson.atividade === '__fechamento__';
      const med = s.colaJson && s.colaJson.atividade === '__media__';
      status(ok && med && Number(s.colaJson.bimestre) === 5 ? '✍️ Pronto: o 5º conceito projetado (média dos 4 bimestres) está ao lado de cada aluno. Confira, lance e clique em Salvar.'
        : ok && med ? '✍️ Pronto: a Média SF do EdiProf está ao lado do campo de cada aluno. Confira, lance e clique em Salvar.'
        : ok && fech ? '✍️ Pronto: clique em Calcular Média. A Média SF do EdiProf aparece ao lado de cada aluno; arredonde e clique em Salvar Média.'
        : ok ? '✍️ Pronto: a nota de cada estudante está ao lado do campo dele. Tab pula para o próximo. No fim, clique em Salvar Notas.'
        : 'Não consegui abrir a tela sozinho. Abra Avaliação › Notas e Edição › atividade › Lançar Nota.');
    },
    concluir: () => { }, falhou: () => { }, terminou: () => { },
  };
}

function mostrarEtiquetas(s) {
  if (!s.colaJson) return;
  const js = roboScript.ler('etiquetas-notas.js');
  if (js) s.pagina.webContents.executeJavaScript(js, true).catch(() => { });
}

function conferir(s, url) {
  s.ultimaUrl = url;
  let host = ''; try { host = new URL(url).host; } catch (e) { }
  if (host.includes('acesso.gov.br')) { s.passouPeloGovBr = true; status('Tela do gov.br: entre e resolva o captcha.'); return; }
  if (!host.includes(DOMINIO) || url.toLowerCase().includes('login')) return;
  if (s.colaJson) mostrarEtiquetas(s);
  checarLogin(s, host, 0);
}

async function checarLogin(s, host, tentativa) {
  if (s.win.isDestroyed()) return;
  let dentro = false;
  try { dentro = (await s.pagina.webContents.executeJavaScript("!!document.querySelector('a.nav-link[class*=sair]') && !document.querySelector('input[type=password]')", true)) === true; } catch (e) { }
  if (s.win.isDestroyed()) return;
  if (!dentro && tentativa < 6) { setTimeout(() => checarLogin(s, host, tentativa + 1), 3000); return; }
  if (dentro) {
    registrar('logado', host);
    if (s.colaJson) {
      // Modo "digitar notas": não liga o robô; só navega até a tela da atividade.
      if (!s.colaAberta && s.colaJson.turma) { const js = roboScript.ler('sala-futuro-acoes.js'); if (js) s.pagina.webContents.executeJavaScript(js, true).catch(() => { }); }
      return;
    }
    if (robo.temTrabalho() && !robo.parado()) {
      status('✅ Logado. O robô começou em segundo plano (acompanhe pelo ícone perto do relógio). Pode fechar esta janela.');
      require('./roboServico').iniciar();
      if (s.opcoes.continuar) setTimeout(() => { if (!s.win.isDestroyed()) s.win.close(); }, 1500);
    } else status('✅ Login aceito! Pode fechar esta janela.');
  } else if (!s.passouPeloGovBr) {
    status('Sala do Futuro aberta. Clique em Entrar/Acessar para ir ao gov.br.');
  }
}

async function mapear() {
  const s = atual; if (!s) return;
  let texto = '';
  try { texto = await s.pagina.webContents.executeJavaScript(JS_MAPEAR, true); } catch (e) { texto = ''; }
  if (!texto || typeof texto !== 'string' || !texto.startsWith('{')) { status('Não consegui ler esta tela.'); return; }
  guardarMapa(texto);
  status('🗺️ Tela mapeada. Será enviada ao EdiProf quando você fechar esta janela.');
}

function diagnostico() {
  const s = atual; if (!s) return;
  const texto = 'Endereço: ' + s.ultimaUrl + '\n\nPassou pelo gov.br: ' + (s.passouPeloGovBr ? 'sim' : 'não') + '\n\nErros da página:\n' +
    (s.erros.length ? s.erros.map(x => '• ' + x).join('\n') : '(nenhum)') + '\n\nNavegador: ' + s.pagina.webContents.getUserAgent();
  dialog.showMessageBox(s.win, { title: 'Diagnóstico', message: 'Diagnóstico', detail: texto, buttons: ['OK'] });
}

ipcMain.on('barra', (e, acao) => {
  const s = atual; if (!s || e.sender !== s.barra.webContents) return;
  const wc = s.pagina.webContents;
  if (acao === 'mapear') mapear();
  else if (acao === 'info') diagnostico();
  else if (acao === 'recarregar') wc.reload();
  else if (acao === 'voltar') { if (wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack()) (wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack()); }
  else if (acao === 'fechar') s.win.close();
});

function aberta() { return !!(atual && !atual.win.isDestroyed()); }

module.exports = { abrir, aberta, estado, mapas, confirmarMapas, quandoFechar, INICIO };
