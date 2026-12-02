// DASHBOARD MOSTRA SÓ FALTOSOS ATIVOS.
//   1. Início do professor: esconde quem a gestão marcou como inativo (mesmo com a lista do
//      professor dizendo "Ativo"), cópia inativa na turma (mesmo id em turmas ligadas) e
//      remanejado (id_estudante_origem inativo). Ativos continuam aparecendo.
//   2. Dashboard da Turma: mesma regra.
//   3. Dashboard da gestão: o número do card "Administrativo" não conta inativos.
// Rodar: python3 -m http.server 8877 --bind 127.0.0.1  (na raiz) e depois
//        PROFSIS_CHROMIUM=/opt/pw-browsers/chromium NODE_PATH=$(npm root -g) node testes/teste-faltosos-ativos.js
const { chromium } = require('playwright');
const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium';
let falhas = 0;
const ok = (cond, msg, extra) => { console.log((cond ? '  ok     ' : '  FALHOU ') + msg + (extra !== undefined ? '  — ' + extra : '')); if (!cond) falhas++; };

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await (await b.newContext()).newPage();
  p.on('dialog', d => d.accept());
  await p.route(/gstatic\.com/, r => r.abort());
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);

  const base = () => {
    window.dadosCarregados = false;
    // Lista do professor (turma 10 e turma 11 ligadas à mesma turma da escola, masterId 500)
    const est = [
      { id: 1, id_turma: 10, nome_completo: 'Ana Ativa', status: 'Ativo' },
      { id: 2, id_turma: 10, nome_completo: 'Beto Transferido', status: 'Ativo' }, // gestão diz Transferido
      { id: 3, id_turma: 10, nome_completo: 'Caio Copia', status: 'Transferido' }, // cópia inativa nesta turma
      { id: 3, id_turma: 99, nome_completo: 'Caio Copia', status: 'Ativo' },        // cópia ativa em outra turma (vem antes? não)
      { id: 4, id_turma: 10, nome_completo: 'Duda Remanejada', status: 'Ativo', id_estudante_origem: 40 },
      { id: 40, id_turma: 77, nome_completo: 'Duda Remanejada', status: 'Remanejado' },
      { id: 5, id_turma: 10, nome_completo: 'Eva Abandono', status: 'Abandono' }
    ];
    // Põe a cópia ativa do Caio PRIMEIRO, como acontecia (find pegava a ativa)
    est.unshift(est.splice(3, 1)[0]);
    const estGestor = [
      { id: 1, id_turma: 500, nome_completo: 'Ana Ativa', status: 'Ativo' },
      { id: 2, id_turma: 500, nome_completo: 'Beto Transferido', status: 'Transferido' },
      { id: 3, id_turma: 500, nome_completo: 'Caio Copia', status: 'Transferido' },
      { id: 4, id_turma: 500, nome_completo: 'Duda Remanejada', status: 'Ativo' },
      { id: 5, id_turma: 500, nome_completo: 'Eva Abandono', status: 'Abandono' }
    ];
    const regs = [1, 2, 3, 4, 5].map(i => ({ id: 100 + i, tipo: 'Faltoso', estudanteId: i, turmaId: 500, data: '2026-03-02' }));
    return { est, estGestor, regs };
  };
  const tela = (id) => `let el = document.getElementById('${id}'); if (!el) { el = document.createElement('div'); el.id = '${id}'; el.className = 'screen'; document.body.appendChild(el); }`;
  const esconde = ['Beto Transferido', 'Caio Copia', 'Duda Remanejada', 'Eva Abandono'];

  console.log('1. Início do professor');
  const di = await p.evaluate(`(async () => { const base = ${base}; const { est, estGestor, regs } = base();
    currentUser = { id: 'p1', nome: 'P', role: 'professor' }; currentViewMode = 'professor';
    data = Object.assign(getInitialData(), { estudantes: est, turmas: [{ id: 10, nome: '2º A', disciplina: 'Mat', masterId: 500 }] });
    data.registrosAdministrativos = enriquecerRegistrosComNome(regs, estGestor);
    ${tela('dashboard')}
    try { await renderDashboard(); } catch (e) { return 'ERRO ' + e.message; }
    const av = document.getElementById('avisosGerais'); return av ? av.innerText : 'sem avisosGerais'; })()`);
  ok(di.includes('Ana Ativa'), 'estudante ativo aparece', di.replace(/\n/g, ' | ').slice(0, 200));
  esconde.forEach(n => ok(!di.includes(n), n + ' não aparece'));

  console.log('2. Dashboard da Turma');
  const dt = await p.evaluate(`(async () => { const base = ${base}; const { est, estGestor, regs } = base();
    currentUser = { id: 'p1', nome: 'P', role: 'professor' }; currentViewMode = 'professor';
    data = Object.assign(getInitialData(), { estudantes: est, turmas: [{ id: 10, nome: '2º A', disciplina: 'Mat', masterId: 500 }] });
    data.registrosAdministrativos = enriquecerRegistrosComNome(regs, estGestor);
    turmaAtual = 10;
    ${tela('tabEstudantes')}
    await renderEstudantes();
    const card = Array.from(el.querySelectorAll('.card')).find(c => /Dashboard da Turma/.test(c.innerText));
    return card ? card.innerText : ''; })()`);
  ok(dt.includes('Ana Ativa') && /Faltosos \\(1\\)|Faltosos \(1\)/.test(dt), 'só 1 faltoso (o ativo)', dt.replace(/\n/g, ' | ').slice(0, 200));
  esconde.forEach(n => ok(!dt.includes(n), n + ' não aparece'));

  console.log('3. Marca some quando a gestão reativa');
  const re = await p.evaluate(`(() => { const base = ${base}; const { estGestor, regs } = base();
    const r1 = enriquecerRegistrosComNome(regs, estGestor);
    estGestor[1].status = 'Ativo';
    const r2 = enriquecerRegistrosComNome(r1, estGestor);
    return [r1.find(r => r.estudanteId === 2).estudanteInativo, r2.find(r => r.estudanteId === 2).estudanteInativo, r1.find(r => r.estudanteId === 1).estudanteInativo]; })()`);
  ok(re[0] === true && re[1] === undefined && re[2] === undefined, 'estudanteInativo liga e desliga', JSON.stringify(re));

  console.log('4. Dashboard da gestão');
  const dg = await p.evaluate(`(async () => { const base = ${base}; const { estGestor, regs } = base();
    currentUser = { id: 'g1', nome: 'G', role: 'gestor' }; currentViewMode = 'gestor';
    data = Object.assign(getInitialData(), { estudantes: estGestor, registrosAdministrativos: regs, turmas: [{ id: 500, nome: '2º A' }] });
    ${tela('dashboard')}
    try { await renderDashboard(); } catch (e) { return 'ERRO ' + e.message; }
    const card = Array.from(el.querySelectorAll('.card')).find(c => /Administrativo/.test(c.innerText));
    return card ? card.innerText : el.innerText.slice(0, 300); })()`);
  ok(/\b2\s*registros/.test(dg), 'card conta só os 2 ativos (Ana e Duda)', dg.replace(/\n/g, ' | ').slice(0, 120));

  await b.close();
  console.log(falhas ? `\n*** ${falhas} FALHA(S) ***` : '\nTudo certo.');
  process.exit(falhas ? 1 : 0);
})();
