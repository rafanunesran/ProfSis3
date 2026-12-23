// Robô em SEGUNDO PLANO (cópia de RoboServico.kt): abre a Sala do Futuro numa janela invisível,
// com a mesma sessão (cookies) do login feito na janela da Sala do Futuro, e roda o script do
// robô (sala-futuro-acoes.js). O professor pode usar o computador normalmente. Se a Sala do
// Futuro pedir login, a rodada para e a janela de login abre; depois do login o robô recomeça.
// Parada: menu da bandeja (⛔ Parar). Sem tempo máximo por rodada (o pente fino passa de 20 min).
// Travou (SEM_AVANCO_MS sem sinal do script)? Recarrega, depois recria a janela, continuando de
// onde parou; se nada adiantar, encerra e agenda outra rodada sozinha (robo.agendarRetomada).
'use strict';
const path = require('path');
const { BrowserWindow, powerSaveBlocker } = require('electron');
const robo = require('./robo');
const sync = require('./roboSync');
const roboScript = require('./roboScript');
const avisos = require('./avisos');
const pontes = require('./pontes');

const INICIO = 'https://saladofuturoprofessor.educacao.sp.gov.br/';
const SEM_AVANCO_MS = 3 * 60 * 1000;
const MAX_RECUPERACOES = 3;
let recuperacoes = 0, retomando = false;
const VIGIA_MS = 60 * 1000;
let ultimoAvanco = 0;
function avancou() { ultimoAvanco = Date.now(); recuperacoes = 0; }

const estado = { rodando: false, ultimaAcao: '' };
let janela = null;
let preparando = false, preparandoDesde = 0;
let temTrava = false, soNotas = false, injetado = false;
let bloqueio = null;
let timers = [];
let geracao = 0, recargas = 0;
let aoMudar = () => { };

function quandoMudar(fn) { aoMudar = fn; }
function mudou(texto) { if (texto) estado.ultimaAcao = texto; try { aoMudar(estado); } catch (e) { } }
function depois(ms, fn) { const t = setTimeout(fn, ms); timers.push(t); return t; }
function limparTimers() { timers.forEach(clearTimeout); timers = []; }

function iniciar() {
  if (preparando && Date.now() - preparandoDesde > 90000) { robo.log('Preparação anterior travou; recomeçando.'); preparando = false; }
  if (janela || preparando) { robo.log('Robô já está rodando neste aparelho; o pedido novo entra nesta rodada.'); if (janela && soNotas) assumirAulas(); return; }
  robo.parar(false);
  if (robo.pausado()) { encerrar('⏸ Robô pausado. Retome no painel do robô (Perfil do EdiProf).'); return; }
  estado.rodando = true;
  preparando = true;
  preparandoDesde = Date.now();
  mudou('Conferindo os outros aparelhos…');
  (async () => {
    try { await roboScript.atualizar(); } catch (e) { }
    try { await sync.sincronizarFeitos(); } catch (e) { }
    const temNotas = robo.notasPendentes().length > 0;
    const outro = sync.outroLanca();
    const temAulas = robo.pendentes().length > 0;
    if (outro != null && temAulas) robo.log('As aulas estão com o aparelho ' + outro + ' (escolhido no painel do robô). Este só acompanha.');
    let vez = null;
    if (temAulas && outro == null) { try { vez = await sync.pegarTrava(); } catch (e) { vez = { tipo: 'semSync', motivo: e.name }; } }
    preparando = false;
    comecar(vez, temNotas);
  })();
}

// Rodada que começou só com pedidos de notas e chegou uma aula (professor salvou a chamada):
// pega a vez agora e o script passa a ver as aulas, sem esperar os pedidos acabarem.
let pegandoVez = false;
async function assumirAulas() {
  if (pegandoVez) return;
  pegandoVez = true;
  let vez = null;
  try {
    if (sync.outroLanca() == null) {
      try { await sync.sincronizarFeitos(); } catch (e) { }
      if (robo.pendentes().length > 0) { try { vez = await sync.pegarTrava(); } catch (e) { vez = { tipo: 'semSync', motivo: e.name }; } }
    }
  } finally { pegandoVez = false; }
  if (!vez) return;
  if (!estado.rodando || !soNotas) { if (vez.tipo === 'minha' && !temTrava) sync.soltarTrava().catch(() => { }); return; }
  if (vez.tipo === 'ocupada') { robo.esperarOutro(vez.nome, vez.ate + 30000); return; }
  soNotas = false;
  if (vez.tipo === 'minha') { temTrava = true; robo.limparEspera(); depois(sync.RENOVA_MS, renovar); }
}

function comecar(vez, temNotas) {
  if (!estado.rodando) return;
  soNotas = false;
  if (vez == null) {
    if (!temNotas) { encerrar(null); return; }
    soNotas = true;
  } else if (vez.tipo === 'ocupada') {
    const ate = vez.ate + 30000;
    const hora = new Date(ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    robo.esperarOutro(vez.nome, ate);
    if (!temNotas) { encerrar('⏳ O aparelho ' + vez.nome + ' está lançando as aulas agora. Este espera e confere de novo às ' + hora + '; se o outro parar, este assume.'); return; }
    robo.log('O aparelho ' + vez.nome + ' está lançando as aulas; este faz agora só os pedidos de notas.');
    soNotas = true;
  } else if (vez.tipo === 'semSync') {
    robo.log('Lançando sem conferir os outros aparelhos (' + vez.motivo + '). Abra o EdiProf neste computador para ligar a sincronização.');
  } else if (vez.tipo === 'minha') {
    temTrava = true;
    if (vez.assumiuDe) {
      const txt = 'O robô no aparelho ' + vez.assumiuDe + ' parou no meio da rodada; este aparelho (' + sync.nome() + ') assumiu.';
      robo.log('⚠️ ' + txt);
      avisos.avisar('Robô: este aparelho assumiu', txt);
    }
  }
  if (!soNotas) robo.limparEspera();
  sync.situacao(soNotas ? '🔄 Fazendo pedidos de notas' : '🔄 Lançando agora', true).catch(() => { });
  if (temTrava) depois(sync.RENOVA_MS, renovar);
  mudou('Abrindo a Sala do Futuro…');
  try { bloqueio = powerSaveBlocker.start('prevent-app-suspension'); } catch (e) { bloqueio = null; }
  avancou();
  retomando = robo.ehRetomada();
  if (!retomando) robo.guardarEstadoScript('');
  depois(VIGIA_MS, vigia);
  criarJanela();
}

// Antes: limite fixo de 20 min por rodada (cortava o pente fino). Agora só para se travar.
function vigia() {
  if (!estado.rodando) return;
  if (Date.now() - ultimoAvanco > SEM_AVANCO_MS) {
    const min = SEM_AVANCO_MS / 60000;
    if (recuperacoes < MAX_RECUPERACOES) {
      recuperacoes++;
      ultimoAvanco = Date.now();
      robo.log('↻ Robô sem resposta há ' + min + ' min ("' + estado.ultimaAcao + '"); ' + (recuperacoes === 1 ? 'recarregando a Sala do Futuro' : 'reabrindo a janela do robô') + ' e continuando de onde parou (' + recuperacoes + '/' + MAX_RECUPERACOES + ').');
      if (recuperacoes === 1 && janela && !janela.isDestroyed()) janela.loadURL(INICIO.replace(/\/$/, '') + '/diario-classe__home');
      else recriarJanela();
    } else {
      const quando = robo.agendarRetomada(5);
      sync.guardarErro('Robô travado neste aparelho mesmo depois de recarregar ' + MAX_RECUPERACOES + ' vezes');
      if (quando) encerrar('O robô travou ("' + estado.ultimaAcao + '") e não voltou nem recarregando. Começa outra rodada sozinho às ' + new Date(quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ', de onde parou.');
      else encerrar('O robô travou ("' + estado.ultimaAcao + '") de novo, já depois de 3 novas rodadas em 2 h. A Sala do Futuro pode estar fora do ar; o que faltou fica para a próxima aula.');
      return;
    }
  }
  depois(VIGIA_MS, vigia);
}

async function renovar() {
  if (!estado.rodando) return;
  let ok = true;
  try { ok = await sync.renovarTrava(); } catch (e) { ok = true; }
  try { await sync.enviarFeitos(); await sync.situacao('🔄 Lançando: ' + estado.ultimaAcao, true); } catch (e) { }
  if (!ok) { temTrava = false; encerrar('Outro aparelho assumiu os lançamentos; este parou.'); }
  else if (estado.rodando) depois(sync.RENOVA_MS, renovar);
}

function avisarParte(id, parte, motivo) {
  const aula = robo.descreverAula(id);
  const nomeParte = parte === 'chamada' ? 'Chamada' : 'Registro de aula';
  avisos.avisar(motivo == null ? '✅ ' + nomeParte + ' lançado: ' + aula : '❌ ' + nomeParte + ' não lançado: ' + aula,
    motivo == null ? 'Lançado na Sala do Futuro pelo aparelho ' + sync.nome() + '.' : motivo);
}

function recriarJanela() {
  const w = janela;
  janela = null;
  if (w && !w.isDestroyed()) { pontes.remover(w.webContents); try { w.destroy(); } catch (e) { } }
  retomando = true;
  criarJanela();
}

function criarJanela() {
  injetado = false;
  geracao = 0; recargas = 0;
  // Tamanho de celular: as telas do robô foram calibradas no app Android (layout de celular).
  const w = new BrowserWindow({
    show: false, width: 420, height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload-robo.js'),
      contextIsolation: true, sandbox: true, backgroundThrottling: false,
    },
  });
  janela = w;
  pontes.registrar(w.webContents, ponte, { silencioso: true });
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) w.loadURL(url); return { action: 'deny' }; });
  w.webContents.on('did-finish-load', () => aoCarregar());
  w.webContents.on('render-process-gone', () => {
    if (janela !== w) return;
    // Antes encerrava a rodada; agora reabre a janela e continua de onde parou (até 3 vezes).
    if (recuperacoes < MAX_RECUPERACOES) { recuperacoes++; robo.log('↻ A janela do robô fechou sozinha (falta de memória?); reabrindo e continuando de onde parou (' + recuperacoes + '/' + MAX_RECUPERACOES + ').'); ultimoAvanco = Date.now(); setTimeout(recriarJanela, 0); }
    else encerrar('A janela do robô fechou sozinha várias vezes (falta de memória?). O que faltou fica para a próxima.');
  });
  w.on('closed', () => { if (janela === w) janela = null; });
  w.loadURL(INICIO.replace(/\/$/, '') + '/diario-classe__home');
}

function aoCarregar() {
  if (!janela) return;
  let host = '';
  try { host = new URL(janela.webContents.getURL()).host; } catch (e) { }
  if (!host.includes('saladofuturoprofessor') && !host.includes('acesso.gov.br')) return;
  verificar(++geracao, 0);
}

async function verificar(minha, tentativa) {
  const w = janela;
  if (!w || minha !== geracao) return;
  const url = w.webContents.getURL() || '';
  let host = ''; try { host = new URL(url).host; } catch (e) { }
  const naoDaParaChecar = host.includes('acesso.gov.br') || url.toLowerCase().includes('login');
  const js = "!!(document.querySelector('a.nav-link[class*=sair]') || document.querySelector('.card-diario-home, a.item, .card_aluno1, textarea[name=\"o.Descricao\"], .ui-datepicker-calendar'))" +
    " && !document.querySelector('input[type=password]')";
  let dentro = false;
  if (!naoDaParaChecar) { try { dentro = (await w.webContents.executeJavaScript(js, true)) === true; } catch (e) { dentro = false; } }
  if (minha !== geracao || janela !== w) return;
  if (dentro && !naoDaParaChecar) {
    recargas = 0;
    const script = roboScript.ler('sala-futuro-acoes.js');
    if (!script) { encerrar('Script do robô não encontrado no app.'); return; }
    if (!injetado) robo.log('Robô em segundo plano: sessão da Sala do Futuro ativa.');
    injetado = true;
    w.webContents.executeJavaScript(script, true).catch(() => { });
  } else if (tentativa < 5) {
    depois(5000, () => verificar(minha, tentativa + 1));
  } else if (recargas < 2) {
    recargas++;
    robo.log('Sala do Futuro sem resposta; recarregando o Diário (' + recargas + '/2).');
    w.loadURL(INICIO.replace(/\/$/, '') + '/diario-classe__home');
  } else pedirLogin();
}

function pedirLogin() {
  sync.guardarErro('A Sala do Futuro pediu login no aparelho ' + sync.nome());
  robo.log('A Sala do Futuro pediu login. Abrindo a tela para entrar; depois o robô continua sozinho.');
  const sf = require('./salaFuturo');
  try { sf.abrir({ continuar: true }); } catch (e) { }
  avisos.avisar('Robô da Sala do Futuro: entre com o gov.br', 'Clique para abrir a Sala do Futuro; se já estiver logado, o robô continua sozinho.', () => sf.abrir({ continuar: true }));
  encerrar(null);
}

function encerrar(aviso) {
  if (soNotas && robo.pendentes().length > 0) robo.esperarOutro('', Date.now() + 60000);
  soNotas = false;
  const estavaRodando = estado.rodando;
  estado.rodando = false;
  preparando = false;
  limparTimers();
  const w = janela;
  janela = null;
  if (w && !w.isDestroyed()) {
    pontes.remover(w.webContents);
    w.webContents.executeJavaScript('window.__roboSF=true;', true).catch(() => { }).finally(() => { if (!w.isDestroyed()) w.destroy(); });
  }
  if (estavaRodando) {
    const soltar = temTrava;
    temTrava = false;
    (async () => {
      try {
        await sync.enviarFeitos();
        if (soltar) await sync.soltarTrava();
        await sync.situacao(aviso || (robo.pausado() ? '⏸ Pausado' : '🟢 Ativo'), false, sync.ultimoErro());
        await sync.enviarLog();
      } catch (e) { }
      sync.estado.perdeuTrava = false;
    })();
  }
  if (bloqueio != null) { try { powerSaveBlocker.stop(bloqueio); } catch (e) { } bloqueio = null; }
  if (aviso != null) { robo.log(aviso); avisos.avisar('Robô da Sala do Futuro', aviso); }
  mudou(aviso || '');
  robo.agendarProximo();
}

/** ⛔ Parar (bandeja ou pausa do painel). */
function parar() {
  if (!estado.rodando) return;
  robo.parar(true);
  robo.log('Parado pelo professor.');
  encerrar('⛔ Robô parado.');
}

/** ⏹ Cancelar só a rodada em andamento (o robô segue ativo). */
function cancelar() {
  if (!estado.rodando) return;
  robo.parar(true);
  encerrar('⏹ Rodada cancelada pelo professor. O robô continua ativo para as próximas aulas.');
}

// Ponte do script (window.RoboApp), chamada de forma síncrona pela página do robô.
const ponte = {
  tarefas: () => soNotas ? '[]' : JSON.stringify(robo.pendentes()),
  parado: () => { ultimoAvanco = Date.now(); return robo.parado(); }, // sinal de vida a cada passo
  guardarEstado: (json) => robo.guardarEstadoScript(json),
  lerEstado: () => retomando ? robo.lerEstadoScript() : '',
  log: (texto) => { if (/^(Robô ativo nesta página|Continuando de onde)/.test(String(texto))) ultimoAvanco = Date.now(); else avancou(); robo.log(texto); mudou(String(texto).slice(0, 150)); },
  concluir: (id, parte) => { avancou(); robo.concluir(id, parte); avisarParte(id, parte, null); },
  falhou: (id, parte, motivo) => { avancou(); avisarParte(id, parte, motivo); robo.log('FALHA ' + parte + ' ' + id + ': ' + motivo); sync.guardarErro(parte + ' (' + id + '): ' + motivo); },
  diagnostico: (texto) => robo.diagnostico(texto),
  notas: () => JSON.stringify(robo.notasPendentes()),
  marcarNotas: (id, indice, campo) => { avancou(); return robo.marcarNotas(id, indice, campo); },
  concluirNotas: (id, resultado) => robo.concluirNotas(id, resultado),
  terminou: (resumo) => {
    resumo = String(resumo || '');
    if (resumo.startsWith('✅')) sync.guardarErro(null);
    else if (resumo.includes('uma sessão por vez')) sync.guardarErro('Sala do Futuro sem a lista de turmas neste aparelho (a sessão do gov.br parece estar no outro aparelho)');
    setTimeout(() => encerrar(resumo.trim() ? resumo : 'Rodada terminou.'), 0);
  },
};

module.exports = { estado, iniciar, parar, cancelar, quandoMudar, INICIO };
