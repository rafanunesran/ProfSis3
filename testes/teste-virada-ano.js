// Virada do ano letivo do professor (virada_ano.js + funções de ano ativo em shared.js).
// Pedido de 16/12/2026. Cobre:
//  - o botão "Virar para 2027" fica no Perfil, não na aba Turmas (pedido de 16/12/2026);
//  - virar carimba o ano das turmas sem carimbo, arquiva as de 2026 e tira os horários delas da grade;
//  - turma criada depois da virada nasce em 2027 e fica na lista;
//  - nada é apagado (estudantes, notas, presenças continuam em data);
//  - robô e Controle ignoram a turma arquivada; abrir a turma arquivada não puxa a lista da gestão;
//  - ficha do aluno: faltas do ano ativo, e as do ano anterior à parte;
//  - trazer uma turma de volta devolve os horários; desfazer volta tudo.
const { chromium } = require('playwright');
const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium';

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await b.newPage();
  p.on('dialog', d => d.accept());
  p.on('pageerror', e => console.log('ERRO NA PÁGINA:', e.message));
  await p.addInitScript(() => {
    // Hoje = 16/12/2026 (quarta).
    const Real = Date, fixo = new Real('2026-12-16T15:00:00Z').getTime();
    class D extends Real { constructor(...a) { super(...(a.length ? a : [fixo])); } static now() { return fixo; } }
    window.Date = D;
  });
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1800);
  const r = await p.evaluate(async () => {
    persistirDados = async () => {};
    currentViewMode = 'professor';
    currentUser = { uid: 'p1', nome: 'Prof', schoolId: 'esc1', roboSalaFuturo: true };
    let leuGestao = 0;
    obterDadosGestor = async () => { leuGestao++; return { estudantes: [] }; };
    obterTutoradosDaEscola = async () => [];
    const t26 = new Date(2026, 1, 10).getTime();
    const grade = [{ id: 'q1', diaSemana: 3, inicio: '07:00', fim: '07:50' }, { id: 'q2', diaSemana: 3, inicio: '07:50', fim: '08:40' }];
    data = Object.assign(getInitialData(), {
      turmas: [{ id: t26, nome: '8º C', disciplina: 'Arte', masterId: 'm1' }, { id: 501, nome: '9º A', disciplina: 'Arte', anoLetivo: 2026 }],
      configBimestres: [{ bim: 4, inicio: '2026-10-05', fim: '2026-12-18' }],
      estudantes: [{ id: 1, id_turma: t26, nome_completo: 'Ana Souza', status: 'Ativo' }],
      presencas: [{ id_estudante: 1, data: '2026-05-04', status: 'falta' }, { id_estudante: 1, data: '2026-05-05', status: 'falta' }],
      schoolGrade: grade,
      horariosAulas: [{ id_bloco: 'q1', id_turma: t26, tipo: 'aula' }, { id_bloco: 'q2', id_turma: 501, tipo: 'aula' }]
    });
    const out = {};
    document.getElementById('listaTurmas') || document.body.insertAdjacentHTML('beforeend', '<div id="listaTurmas"></div>');
    renderTurmas();
    renderSecaoViradaPerfil();
    out.cartao = /Virar para 2027/.test(document.getElementById('secaoViradaPerfil').innerText)
      && !/Virar para/.test(document.getElementById('listaTurmas').innerText);
    out.roboAntes = tarefasRoboSalaFuturo('2026-12-16').length;

    await virarAnoLetivo();
    out.ativo = data.anoLetivoAtivo;
    out.carimbo = data.turmas[0].anoLetivo;
    out.arquivadas = data.turmas.filter(turmaEstaArquivada).length;
    out.horarios = data.horariosAulas.length;
    out.guardados = (data.turmas[0].horariosArquivados || []).length;
    out.nadaApagado = data.estudantes.length === 1 && data.presencas.length === 2 && data.turmas.length === 2;
    renderTurmas();
    const txt = document.getElementById('listaTurmas').innerText;
    out.listaArquivo = /2026: 2 turma\(s\), só consulta/.test(txt) && !/Virar para/.test(txt)
      && /Ano letivo atual: 2027/.test(document.getElementById('secaoViradaPerfil').innerText)
      && /Desfazer virada/.test(document.getElementById('secaoViradaPerfil').innerText);
    out.robo = tarefasRoboSalaFuturo('2026-12-16').length;
    out.controle = turmasControle().length;

    // turma nova depois da virada
    data.turmas.push({ id: 900, nome: '7º B', disciplina: 'Arte', anoLetivo: anoLetivoDeHoje() });
    out.novaNasce = anoLetivoDeHoje() === 2027 && !turmaEstaArquivada(data.turmas[2]);
    out.doAno = turmasDoAnoAtivo().map(t => t.id).join();

    // abrir turma arquivada não sincroniza
    try { await abrirTurma(t26); } catch (e) { }
    out.semSync = leuGestao === 0;
    out.titulo = /arquivo de 2026/.test(document.getElementById('turmaDetalheTitulo').textContent);

    // ficha do aluno: mesmo nome na turma nova
    data.estudantes.push({ id: 2, id_turma: 900, nome_completo: 'Ana Souza', status: 'Ativo' });
    data.presencas.push({ id_estudante: 2, data: '2027-02-10', status: 'falta' });
    const perf = perfisParaGrupos({ id: 0, bimestre: 1 }, [1]);
    out.perfilSemFalta2026 = perf['1'].faltas === 0;
    try { abrirEstudanteDetalhe(2); } catch (e) { out.erroFicha = e.message; }
    out.ficha = document.getElementById('estudanteGeralFrequencia').innerText;

    // trazer de volta e desfazer
    await trazerTurmaParaAnoAtivo(501);
    out.trazida = !turmaEstaArquivada(data.turmas[1]) && data.horariosAulas.some(h => h.id_bloco === 'q2');
    await desfazerViradaAno();
    out.desfeito = !data.anoLetivoAtivo && data.turmas.filter(turmaEstaArquivada).length === 0 && data.horariosAulas.some(h => h.id_bloco === 'q1');
    return out;
  });
  await b.close();
  let falhas = 0;
  const cobrar = (ok, t) => { console.log((ok ? '   OK   ' : '   *** FALHOU *** ') + t); if (!ok) falhas++; };
  cobrar(r.cartao, 'botão "Virar para 2027" no Perfil, e não na aba Turmas');
  cobrar(r.roboAntes === 2, 'antes da virada o robô vê as 2 aulas');
  cobrar(r.ativo === 2027 && r.carimbo === 2026, 'virou para 2027 e carimbou 2026 na turma sem carimbo');
  cobrar(r.arquivadas === 2 && r.horarios === 0 && r.guardados === 1, 'turmas de 2026 arquivadas, horários guardados nelas');
  cobrar(r.nadaApagado, 'nada foi apagado');
  cobrar(r.listaArquivo, 'aba Turmas: bloco "2026, só consulta"; Perfil: ano 2027 e "Desfazer virada"');
  cobrar(r.robo === 0 && r.controle === 0, 'robô e Controle ignoram as turmas arquivadas');
  cobrar(r.novaNasce && r.doAno === '900', 'turma criada depois da virada é de 2027 e fica na lista');
  cobrar(r.semSync && r.titulo, 'turma arquivada abre para consulta, sem puxar a lista da gestão');
  cobrar(r.perfilSemFalta2026, 'perfil para grupos não conta falta de 2026');
  cobrar(!r.erroFicha && /1 faltas em 2027/.test(r.ficha) && /2026 \(8º C\): 2 falta/.test(r.ficha), 'ficha do aluno: 1 falta em 2027 e as 2 de 2026 à parte (' + (r.erroFicha || r.ficha.replace(/\s+/g, ' ')) + ')');
  cobrar(r.trazida, 'trazer a turma para 2027 devolve o horário');
  cobrar(r.desfeito, 'desfazer volta o ano e os horários');
  console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTudo certo.');
  process.exit(falhas ? 1 : 0);
})();
