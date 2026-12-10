// Teste do app Windows de ponta a ponta, sem internet: simula o site do EdiProf e as telas de
// Avaliação da Sala do Futuro (as mesmas de testes/teste-robo-notas-telas.js) e confere que
//  1) o site enxerga window.EdiProfApp (versão, pedido de notas, estado do robô);
//  2) o robô roda na janela invisível com window.RoboApp síncrono e conclui os pedidos;
//  3) o modo "digitar notas" abre a janela visível e para na tela Lançar Nota.
// Rodar (Linux): cd app-windows && npm run copiar-robo &&
//   EDIPROF_TESTE=testes/teste-robo-electron.js EDIPROF_DADOS=$(mktemp -d) xvfb-run -a npx electron .
const fs = require('fs');
const path = require('path');
const { app, session, BrowserWindow } = require('electron');

const RAIZ = path.join(__dirname, '..', '..');
const fonte = fs.readFileSync(path.join(RAIZ, 'testes', 'teste-robo-notas-telas.js'), 'utf8');
const trecho = fonte.slice(fonte.indexOf('const ALUNOS'), fonte.indexOf('const roboApp'));
const paginas = new Function(trecho + '; return paginas;')();
const head = new Function(trecho + '; return head;')();
const SCRIPT = fs.readFileSync(path.join(RAIZ, 'app-android/android/app/src/main/assets/robo/sala-futuro-acoes.js'), 'utf8').replace('var PASSO_MS = 3500', 'var PASSO_MS = 300');
const SITE = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><h1>EdiProf (simulado)</h1>
<script>window.__visivel = 0; document.addEventListener('visibilitychange', () => { if (!document.hidden) window.__visivel++; });</script></body></html>`;

module.exports = ({ robo, servico, salaFuturo, janela }) => {
  const ok = (c, m) => { console.log((c ? 'OK     ' : 'FALHOU ') + m); if (!c) process.exitCode = 1; };
  session.defaultSession.protocol.handle('https', (req) => {
    const u = new URL(req.url);
    if (u.host === 'ediprof.vercel.app') {
      if (u.pathname === '/robo/sala-futuro-acoes.js') return new Response(SCRIPT, { headers: { 'content-type': 'text/javascript' } });
      if (u.pathname.startsWith('/robo/')) return new Response(fs.readFileSync(path.join(RAIZ, 'app-android/android/app/src/main/assets', u.pathname)), { headers: { 'content-type': 'text/javascript' } });
      return new Response(SITE, { headers: { 'content-type': 'text/html' } });
    }
    if (u.host === 'saladofuturoprofessor.educacao.sp.gov.br') return new Response(paginas[u.pathname] || head + 'nada</body></html>', { headers: { 'content-type': 'text/html' } });
    return new Response('bloqueado no teste', { status: 404 });
  });
  const espera = ms => new Promise(r => setTimeout(r, ms));
  (async () => {
    try {
      let w; for (let i = 0; i < 50 && !(w = janela()); i++) await espera(200);
      if (w.webContents.isLoading()) await new Promise(r => w.webContents.once('did-finish-load', r));
      console.log('site carregado:', w.webContents.getURL());
      const ex = js => w.webContents.executeJavaScript(js, true);
      const v = await ex('window.EdiProfApp && window.EdiProfApp.versao()');
      ok(typeof v === 'string' && v.length > 0, 'site vê window.EdiProfApp.versao() = ' + v);
      ok(/EdiProfApp\//.test(await ex('navigator.userAgent')), 'user agent tem EdiProfApp/ (o site reconhece o app)');
      // Banco simulado da Sala do Futuro: turma EMA já com 2 atividades (como no teste do APK).
      await ex(`EdiProfApp.pedirNotasSalaFuturo(JSON.stringify({ id: 'L1', tipo: 'lancar', data: '2026-12-08', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4,
        atividades: [{ nome: 'Pesquisa + Caderno', tipo: 'Atividade', peso: 34, notas: [] }, { nome: 'Seminário', tipo: 'Atividade', peso: 33, notas: [] }, { nome: 'Prova', tipo: 'Atividade', peso: 33, notas: [] }] }))`);
      await ex(`EdiProfApp.pedirNotasSalaFuturo(JSON.stringify({ id: 'R1', tipo: 'ler', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4 }))`);
      const est = JSON.parse(await ex('EdiProfApp.estadoRoboSalaFuturo()'));
      ok(est.notasPendentes === 2, 'estado do robô: 2 pedidos de notas na fila');
      // Semeia o banco da Sala do Futuro simulada (localStorage do domínio) antes da rodada.
      let res = null;
      for (let i = 0; i < 400; i++) {
        await espera(500);
        res = JSON.parse(await ex('EdiProfApp.resultadosNotasSalaFuturo()'));
        if (res.pendentes.length === 0 && !servico.estado.rodando) break;
      }
      const r = {}; res.resultados.forEach(x => { r[x.id] = x; });
      console.log('RESULTADOS', JSON.stringify(res).slice(0, 600));
      ok(r.L1 && r.L1.ok, 'pedido "lancar" concluído pelo robô em segundo plano');
      ok(r.R1 && r.R1.tabela && r.R1.tabela.colunas.length >= 3, 'pedido "ler" trouxe a tabela (' + (r.R1 && r.R1.tabela ? r.R1.tabela.colunas.map(c => c.nome).join(', ') : '-') + ')');
      const log = JSON.parse(await ex('EdiProfApp.logRoboSalaFuturo(true)')).map(o => o.t);
      ok(log.some(t => /sessão da Sala do Futuro ativa/.test(t)), 'robô confirmou a sessão e injetou o script');
      ok(BrowserWindow.getAllWindows().length === 1, 'janela invisível do robô fechada no fim da rodada');
      // Modo "digitar notas".
      await ex(`EdiProfApp.abrirColaNotasSalaFuturo(JSON.stringify({ turma: '9', turmaNome: '8º C', disciplina: 'EMA', bimestre: 4, atividade: 'Prova', itens: [{ numero: 1, nome: 'Ana Souza', nota: '7' }] }))`);
      let url = '';
      for (let i = 0; i < 120; i++) { await espera(500); const wins = BrowserWindow.getAllWindows(); url = ''; require('electron').webContents.getAllWebContents().forEach(wc => { const x = wc.getURL(); if (/lancamentoDetalhes/.test(x)) url = x; }); if (url) break; }
      ok(/lancamentoDetalhes/.test(url), 'digitar notas: janela visível chegou à tela Lançar Nota');
      await espera(2500);
      let etq = null;
      for (const wc of require('electron').webContents.getAllWebContents()) if (/lancamentoDetalhes/.test(wc.getURL())) etq = await wc.executeJavaScript("(document.getElementById('ediprof-etiquetas')||{}).textContent || ''", true);
      ok(etq && etq.includes('7'), 'digitar notas: etiqueta com a nota ao lado do campo');
      const antes = await ex('window.__visivel');
      salaFuturo.abrir({}); await espera(800);
      for (const x of BrowserWindow.getAllWindows()) { } // nada
      require('electron').BaseWindow.getAllWindows().forEach(b => { if (b !== w) b.close(); });
      await espera(1000);
      ok((await ex('window.__visivel')) > antes, 'ao fechar a Sala do Futuro o site é avisado (visibilitychange) para buscar mapas/resultados');
      ok(robo.pendentes().length === 0, 'sem aulas pendentes');
    } catch (e) { console.error(e); process.exitCode = 1; }
    console.log(process.exitCode ? 'TESTE FALHOU' : 'TESTE PASSOU');
    app.isQuitting = true; app.exit(process.exitCode || 0);
  })();
};
