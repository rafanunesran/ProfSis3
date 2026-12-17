// Robô SF só lança em dia letivo (app.js, _motivoSemAulaRobo). Pedido de 16/12/2026 (virada do ano).
//  - fora dos bimestres (férias, recesso) não gera tarefa;
//  - ano novo sem bimestres cadastrados não gera tarefa e o painel diz por quê;
//  - feriado nacional e feriado cadastrado pela gestão não geram tarefa;
//  - exceção de grade com aulas vale mesmo em feriado;
//  - sem bimestre nenhum cadastrado, segue só a grade (como antes).
const { chromium } = require('playwright');
const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium';

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await b.newPage();
  p.on('dialog', d => d.accept());
  p.on('pageerror', e => console.log('ERRO NA PÁGINA:', e.message));
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1800);
  const r = await p.evaluate(async () => {
    persistirDados = async () => {};
    const grade = [1, 2, 3, 4, 5].map(d => ({ id: 'b' + d, diaSemana: d, inicio: '07:00', fim: '07:50' }));
    data = Object.assign(getInitialData(), {
      turmas: [{ id: 500, nome: '8º C', disciplina: 'Arte' }],
      configBimestres: [{ bim: 3, inicio: '2026-07-27', fim: '2026-10-02' }, { bim: 4, inicio: '2026-10-05', fim: '2026-12-18' }],
      schoolGrade: grade,
      horariosAulas: grade.map(g => ({ id_bloco: g.id, id_turma: 500, tipo: 'aula' }))
    });
    const n = d => tarefasRoboSalaFuturo(d).length;
    const out = {};
    out.letivo = n('2026-12-16');
    out.bimestre = (tarefasRoboSalaFuturo('2026-12-16')[0] || {}).bimestre;
    out.ferias = n('2026-12-21');
    out.motivoFerias = _motivoSemAulaRobo('2026-12-21');
    out.anoNovo = n('2027-02-03');
    out.motivoAnoNovo = _motivoSemAulaRobo('2027-02-03');
    out.consciencia = n('2026-11-20');
    data.feriadosEscolares = [{ data: '2026-12-17', nome: 'Aniversário da cidade' }];
    out.feriadoGestao = n('2026-12-17');
    data.schoolExceptions = [{ data: '2026-12-17', blocos: [grade[3]] }];
    out.excecaoEmFeriado = n('2026-12-17');
    data.configBimestres = [];
    out.semBimestres = n('2027-02-03');

    // 17/12/2026: a gestão corrige o fim do 4º bimestre e o professor só abre o painel
    // (sem abrir turma). O robô tem de ver a data nova.
    data.schoolExceptions = [];
    data.configBimestres = [{ bim: 4, inicio: '2026-10-05', fim: '2026-12-17' }];
    out.antesDaCorrecao = n('2026-12-18');
    currentViewMode = 'professor';
    currentUser = { uid: 'p1', nome: 'Prof', schoolId: 'esc1' };
    obterDadosGestor = async () => ({ gradeHoraria: grade, gradeHorariaExcecoes: [], configBimestres: [{ bim: 4, inicio: '2026-10-05', fim: '2026-12-18' }], feriadosEscolares: [] });
    try { await renderDashboard(); } catch (e) { out.erroDash = e.message; }
    out.depoisDoPainel = n('2026-12-18');
    return out;
  });
  await b.close();
  let falhas = 0;
  const cobrar = (ok, t) => { console.log((ok ? '   OK   ' : '   *** FALHOU *** ') + t); if (!ok) falhas++; };
  cobrar(r.letivo === 1 && r.bimestre === 4, 'dia letivo gera a tarefa com o bimestre');
  cobrar(r.ferias === 0 && /férias/.test(r.motivoFerias), 'férias de dezembro: nada (' + r.motivoFerias + ')');
  cobrar(r.anoNovo === 0 && /2027/.test(r.motivoAnoNovo), 'fevereiro sem bimestres de 2027: nada (' + r.motivoAnoNovo + ')');
  cobrar(r.consciencia === 0, 'feriado nacional: nada');
  cobrar(r.feriadoGestao === 0, 'feriado cadastrado pela gestão: nada');
  cobrar(r.excecaoEmFeriado === 1, 'exceção de grade com aula vale mesmo em feriado');
  cobrar(r.antesDaCorrecao === 0 && r.depoisDoPainel === 1, 'fim do 4º bimestre corrigido pela gestão chega ao robô só abrindo o painel' + (r.erroDash ? ' (erro: ' + r.erroDash + ')' : ''));
  cobrar(r.semBimestres === 1, 'sem bimestres cadastrados segue a grade, como antes');
  console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTudo certo.');
  process.exit(falhas ? 1 : 0);
})();
