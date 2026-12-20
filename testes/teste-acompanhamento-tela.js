// ACOMPANHAMENTO PEDAGÓGICO (aba 🧭 da turma) no navegador: radar, pré-conselho,
// família e observações, sala de aula, ficha do estudante e cartão do Início.
// Rodar: python3 -m http.server 8877 --bind 127.0.0.1 (na raiz) e
//        PROFSIS_CHROMIUM=/opt/pw-browsers/chromium NODE_PATH=$(npm root -g) node testes/teste-acompanhamento-tela.js
const { chromium } = require('playwright');
const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium';
const FOTOS = process.env.PROFSIS_FOTOS || '';

const FAKE = () => {
  window.__docs = {};
  const ref = (col,id) => ({
    get: async () => { const d = window.__docs[col+'/'+id]; return { exists:!!d, data:()=> d?JSON.parse(JSON.stringify(d)):null }; },
    set: async (o) => { window.__docs[col+'/'+id] = JSON.parse(JSON.stringify(o)); },
    delete: async () => { delete window.__docs[col+'/'+id]; } });
  window.firebase = { initializeApp:()=>{}, analytics:()=>{},
    auth:()=>({ currentUser:{uid:'p1',email:'p@e.com'}, onAuthStateChanged:(cb)=>setTimeout(()=>cb(null),0), signOut:async()=>{} }),
    firestore:()=>({ collection:(c)=>({ doc:(i)=>ref(c,String(i)) }) }) };
  window.firebase.firestore.FieldValue = { serverTimestamp:()=>null };
};

let falhas = 0;
const ok = (c, m, x) => { console.log((c ? '  ok     ' : '  FALHOU ') + m + (x !== undefined ? '  — ' + JSON.stringify(x) : '')); if (!c) falhas++; };

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
  const erros = [];
  p.on('pageerror', e => erros.push(String(e)));
  p.on('dialog', async d => await d.accept());
  await p.addInitScript(FAKE);
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1800);

  const r = await p.evaluate(async () => {
    window.__grav = 0;
    persistirDados = async () => { window.__grav++; };
    getTodayString = () => '2026-11-25';
    currentUser = { uid: 'p1', nome: 'Prof Teste' };
    currentViewMode = 'professor';
    // Segundas e quartas: um bloco de aula da turma 500.
    const dias = [];
    const d = new Date('2026-02-02T12:00:00');
    while (d.toISOString().slice(0, 10) <= '2026-11-25') { const w = d.getDay(); if (w === 1 || w === 3) dias.push(d.toISOString().slice(0, 10)); d.setDate(d.getDate() + 1); }
    const presencas = [];
    let pid = 1;
    dias.forEach((dia, i) => {
      if (i % 3 === 0 || i >= dias.length - 3) presencas.push({ id: pid++, id_estudante: 1, data: dia, status: 'falta' }); // Ana: muito ausente e 3 seguidas no fim
      if (i === dias.length - 5) presencas.push({ id: pid++, id_estudante: 2, data: dia, status: 'falta' });          // Bruno: uma falta
      if (i % 2 === 0) presencas.push({ id: pid++, id_estudante: 9, data: dia, status: 'falta' });                    // outro aluno, só para marcar o dia de chamada
    });
    data = Object.assign(getInitialData(), {
      turmas: [ { id: 500, nome: '8A', disciplina: 'Matemática' } ],
      configBimestres: [ { bim: 1, inicio: '2026-02-02', fim: '2026-04-24' }, { bim: 2, inicio: '2026-04-27', fim: '2026-07-03' }, { bim: 3, inicio: '2026-07-20', fim: '2026-09-30' }, { bim: 4, inicio: '2026-10-01', fim: '2026-12-18' } ],
      schoolGrade: [ { id: 'b1', diaSemana: 1 }, { id: 'b2', diaSemana: 3 } ],
      horariosAulas: [ { id: 'h1', id_bloco: 'b1', tipo: 'aula', id_turma: 500 }, { id: 'h2', id_bloco: 'b2', tipo: 'aula', id_turma: 500 } ],
      estudantes: [
        { id: 1, id_turma: 500, nome_completo: 'ANA CLARA SANTOS', status: 'Ativo' },
        { id: 2, id_turma: 500, nome_completo: 'Bruno Lima', status: 'Ativo' },
        { id: 3, id_turma: 500, nome_completo: 'Carla Dias', status: 'Ativo' },
        { id: 9, id_turma: 500, nome_completo: 'Zeca Transferido', status: 'Transferido' } ],
      presencas,
      trabalhos: [ { id: 11, id_turma: 500, titulo: 'Prova', tipo: 'comum', peso: 5, bimestre: 4 }, { id: 12, id_turma: 500, titulo: 'Lista', tipo: 'comum', peso: 5, bimestre: 4 } ],
      notas: [ { id: 'n1', id_trabalho: 11, id_estudante: 1, valor: '3' }, { id: 'n2', id_trabalho: 11, id_estudante: 2, valor: '9' }, { id: 'n3', id_trabalho: 12, id_estudante: 2, valor: '10' }, { id: 'n4', id_trabalho: 11, id_estudante: 3, valor: '5,5' }, { id: 'n5', id_trabalho: 12, id_estudante: 3, valor: '5,5' } ],
      ocorrencias: [ { id: 'o1', id_turma: 500, data: '2026-10-10', ids_estudantes: [3], tipo: 'disciplinar', relato: 'x', autor: 'Prof Teste' } ]
    });
    window.dadosCarregados = true;
    document.getElementById('authContainer').style.display = 'none';
    document.getElementById('appContainer').style.display = 'block';
    await abrirTurma(500);
    const btn = document.querySelector('#turmaDetalhe nav .turma-nav-btn[data-aba="acompanhamento"]');
    const temBotao = !!btn;
    btn.click();
    const radarTxt = document.getElementById('tabAcompanhamento').innerText;
    const ind = _acIndicadoresTurma(500, 4).linhas.map(l => ({ nome: l.nome, nivel: l.nivel, pres: l.presencaPct === null ? null : Math.round(l.presencaPct), seg: l.faltasConsec, media: l.media, semNota: l.semNota, oc: l.ocorrDisc }));
    return { temBotao, radarTxt, ind, turmaAtual, bimTrab: currentBimestreTrabalhos };
  });
  ok(r.temBotao, 'aba 🧭 Acompanhamento aparece na turma');
  const ana = r.ind.find(x => x.nome.startsWith('ANA')), bruno = r.ind.find(x => x.nome === 'Bruno Lima'), carla = r.ind.find(x => x.nome === 'Carla Dias');
  ok(r.ind.length === 3, 'inativo fora do radar', r.ind.length);
  ok(ana && ana.nivel === 'risco' && ana.seg === 3 && ana.pres < 75 && ana.media === 3 && ana.semNota === 1, 'Ana em risco: presença, 3 seguidas, média 3, 1 sem nota', ana);
  ok(bruno && bruno.nivel === 'ok' && bruno.seg === 0 && Math.abs(bruno.media - 9.5) < 0.01, 'Bruno em dia, média 9,5', bruno);
  ok(carla && carla.nivel === 'atencao' && carla.oc === 1, 'Carla em atenção (média 5,5 e ocorrência)', carla);
  ok(r.ind[0].nome.startsWith('ANA'), 'risco primeiro na lista');
  ok(r.turmaAtual === 500 && r.bimTrab === 1, 'estado global da turma volta como estava', [r.turmaAtual, r.bimTrab]);
  ok(/Risco \(1\)/.test(r.radarTxt) && /Atenção \(1\)/.test(r.radarTxt), 'contadores do radar');
  if (FOTOS) await p.screenshot({ path: FOTOS + '/acomp-radar.png', fullPage: true });

  // Pré-conselho
  const r2 = await p.evaluate(async () => {
    _ac.sub = 'conselho'; renderAcompanhamento();
    const antes = window.__grav;
    sugerirTodosPareceresAcomp();
    const ana = data.preConselho.find(x => x.id_estudante == 1);
    salvarCampoConselhoAcomp(2, 'parecer', 'Participa muito bem.');
    alternarEncaminhamentoAcomp(2, 'elogio', true);
    await new Promise(r => setTimeout(r, 900));
    const bruno = data.preConselho.find(x => x.id_estudante == 2);
    imprimirAtaPreConselhoAcomp();
    const ata = document.getElementById('conteudoRelatorio').innerText;
    const tela = document.getElementById('relatorioImpressao').classList.contains('active');
    showScreen('turmaDetalhe');
    return { ana, bruno, ata, tela, gravou: window.__grav > antes, n: data.preConselho.length };
  });
  ok(r2.n === 3 && r2.ana && /Ana tem \d+% de presença/.test(r2.ana.parecer) && r2.ana.situacao === 'critico', 'parecer sugerido para Ana, situação crítica', r2.ana && r2.ana.parecer);
  ok(r2.ana.encaminhamentos.includes('buscaAtiva') && r2.ana.encaminhamentos.includes('recuperacao'), 'encaminhamentos sugeridos', r2.ana.encaminhamentos);
  ok(r2.bruno.parecer === 'Participa muito bem.' && r2.bruno.encaminhamentos.includes('elogio'), 'edição manual salva');
  ok(r2.tela && /Pré-conselho de classe · 8A · Matemática/.test(r2.ata) && /Participa muito bem/.test(r2.ata), 'ata de pré-conselho imprime');
  ok(r2.gravou, 'gravou os dados');
  if (FOTOS) { await p.evaluate(() => { _ac.sub = 'conselho'; renderAcompanhamento(); }); await p.screenshot({ path: FOTOS + '/acomp-conselho.png', fullPage: false }); }

  // Família e observações
  const r3 = await p.evaluate(async () => {
    novoRegistroAcomp(1);
    const formAberto = !!document.getElementById('acFormRegistro');
    document.getElementById('acRegRelato').value = 'Faltas seguidas; liguei para a mãe.';
    document.getElementById('acRegCombinado').value = 'Família vai acompanhar.';
    document.getElementById('acRegRetomar').value = '2026-11-20';
    await salvarRegistroAcomp();
    const reg = data.acompanhamentos[0];
    const txt = document.getElementById('tabAcompanhamento').innerText;
    imprimirConvocacaoAcomp(reg.id);
    const bilhete = document.getElementById('conteudoRelatorio').innerText;
    showScreen('turmaDetalhe');
    // Ficha do estudante
    abrirEstudanteDetalhe(1);
    const ficha = (document.getElementById('estudanteGeralAcompanhamento') || {}).innerText || '';
    // Início
    showScreen('dashboard');
    await renderDashboard();
    const card = (document.getElementById('cardAcompDashboard') || {}).innerText || '';
    await concluirRetornoAcomp(reg.id);
    const card2 = (document.getElementById('cardAcompDashboard') || {}).innerText || '';
    // Apagar: fica marcado, some da lista
    await abrirTurma(500); showTurmaTab('acompanhamento'); _ac.sub = 'registros';
    await removerRegistroAcomp(reg.id);
    const depois = document.getElementById('tabAcompanhamento').innerText;
    return { formAberto, reg, txt, bilhete, ficha, card, card2, removido: data.acompanhamentos[0].removido, depois };
  });
  ok(r3.formAberto && r3.reg && r3.reg.tipo === 'familia' && r3.reg.autor === 'Prof Teste' && r3.reg.id_estudante == 1, 'registro de família salvo', r3.reg);
  ok(/1 retorno\(s\) para fazer/.test(r3.txt), 'retorno vencido em destaque');
  ok(/Senhores responsáveis por ANA CLARA SANTOS/.test(r3.bilhete) && (r3.bilhete.match(/Convocação/g) || []).length === 2, 'bilhete em duas vias');
  ok(/Acompanhamento/.test(r3.ficha) && /liguei para a mãe/.test(r3.ficha) && /Pré-conselho 4º bim/.test(r3.ficha), 'ficha do estudante mostra registros e parecer', r3.ficha.slice(0, 200));
  ok(/Estudantes em atenção/.test(r3.card) && /Retornos combinados/.test(r3.card) && /1 em risco/.test(r3.card), 'cartão no Início', r3.card.slice(0, 200));
  ok(!/Retornos combinados/.test(r3.card2), 'retorno feito sai do Início');
  ok(r3.removido === true && /Nenhum registro ainda/.test(r3.depois), 'apagar marca removido e some da lista');

  // Sala de aula
  const r4 = await p.evaluate(async () => {
    data.presencas.push({ id: 'hoje', id_estudante: 2, data: '2026-11-25', status: 'falta' });
    _ac.sub = 'sala'; renderAcompanhamento();
    const saidos = new Set();
    const presentes = _acPresentesHoje().map(e => e.id);
    for (let i = 0; i < 2; i++) {
      sortearEstudanteAcomp();
      await new Promise(r => setTimeout(r, 900));
      saidos.add(String(_ac.sorteado));
    }
    abrirTemporizadorAcomp(60);
    const visor = document.getElementById('acTimerVisor').textContent;
    alternarTemporizadorAcomp();
    somarTemporizadorAcomp(60);
    const visor2 = document.getElementById('acTimerVisor').textContent;
    fecharTemporizadorAcomp();
    return { saidos: [...saidos], visor, visor2, fechou: !document.getElementById('acTimerOverlay') };
  });
  ok(r4.saidos.length === 1 && r4.saidos[0] === '3', 'sorteio só com quem está presente hoje (Ana e Bruno faltaram)', r4.saidos);
  ok(r4.visor === '01:00' && /^0[12]:[0-5]\d$/.test(r4.visor2) && r4.fechou, 'temporizador abre, soma minuto e fecha', [r4.visor, r4.visor2]);
  if (FOTOS) { await p.evaluate(() => { _ac.sub = 'sala'; renderAcompanhamento(); }); await p.screenshot({ path: FOTOS + '/acomp-sala.png' }); }

  // Recorte do professor para a escola leva o pré-conselho com a turma da gestão
  const r5 = await p.evaluate(() => {
    data.turmas[0].masterId = 'G500';
    const rec = recorteDoProfessor(data, { id: 'p1', nome: 'Prof Teste' });
    // Limites da gestão chegam ao professor e mudam o radar
    data.limitesRadar = { presencaRisco: 100, presencaAtencao: 100 };
    const nivelBruno = _acIndicadoresTurma(500, 4).linhas.find(l => l.id === 2).nivel;
    data.limitesRadar = null;
    return { pc: rec.preConselho, nivelBruno, vazio: _contribuicaoVazia({ preConselho: [{}] }) };
  });
  ok(r5.pc.length === 3 && r5.pc.every(x => x.id_turma === 'G500' && x.disciplina === 'Matemática') && r5.pc.some(x => x.parecer === 'Participa muito bem.'), 'recorte para a escola leva o pré-conselho', r5.pc.length);
  ok(r5.nivelBruno === 'risco', 'limite da gestão muda o radar do professor', r5.nivelBruno);
  ok(r5.vazio === false, 'recorte só com pré-conselho não conta como vazio');

  // Painel da gestão: limites e conselho de classe
  const r6 = await p.evaluate(async () => {
    const pc = recorteDoProfessor(data, { id: 'p1', nome: 'Prof Teste' }).preConselho;
    currentViewMode = 'gestor';
    data = Object.assign(getInitialData(), {
      turmas: [ { id: 'G500', nome: '8A' } ],
      configBimestres: data.configBimestres,
      estudantes: [ { id: 1, id_turma: 'G500', nome_completo: 'ANA CLARA SANTOS', status: 'Ativo' }, { id: 2, id_turma: 'G500', nome_completo: 'Bruno Lima', status: 'Ativo' }, { id: 3, id_turma: 'G500', nome_completo: 'Carla Dias', status: 'Ativo' } ]
    });
    lerContribuicoesDaEscola = async () => ({ estado: 'ok', falhas: 0, lista: [ { autorId: 'p1', autorNome: 'Prof Teste', dados: { preConselho: pc } } ] });
    if (!document.getElementById('registrosGestor')) { const d = document.createElement('div'); d.id = 'registrosGestor'; d.className = 'screen'; document.querySelector('#appContainer .container').appendChild(d); }
    currentRegistrosTab = 'configuracoes'; renderRegistrosGestor();
    const temSecao = !!document.getElementById('cfgRadar_presencaRisco');
    document.getElementById('cfgRadar_presencaRisco').value = '80';
    document.getElementById('cfgRadar_mediaAtencao').value = '4';
    await salvarLimitesRadar();
    const lim = JSON.parse(JSON.stringify(data.limitesRadar));
    showScreen('registrosGestor');
    currentRegistrosTab = 'conselho'; renderRegistrosGestor();
    await new Promise(r => setTimeout(r, 300));
    const txt = document.getElementById('registrosGestorContent').innerText;
    salvarDecisaoConselhoGestor(1, 'deliberacao', 'Convocar a família e plano de recuperação.');
    salvarDecisaoConselhoGestor(1, 'situacao', 'critico');
    imprimirAtaConselhoGestor();
    const ata = document.getElementById('conteudoRelatorio').innerText;
    document.querySelector('#relatorioImpressao > button.btn-secondary').click();
    const voltou = document.getElementById('registrosGestor').classList.contains('active');
    const botaoRestaurado = document.querySelector('#relatorioImpressao > button.btn-secondary').getAttribute('onclick');
    return { temSecao, lim, txt, ata, voltou, botaoRestaurado, decisoes: data.conselhoClasse.length };
  });
  ok(r6.temSecao && r6.lim.presencaRisco === 80 && r6.lim.mediaAtencao === 5, 'gestão salva os limites (média de atenção ajustada para não ficar abaixo do risco)', r6.lim);
  ok(/Conselho de classe/.test(r6.txt) && /Matemática/.test(r6.txt) && /Participa muito bem/.test(r6.txt) && /1 disciplina/.test(r6.txt), 'conselho consolidado mostra os pareceres', r6.txt.slice(0, 300));
  ok(r6.decisoes === 1 && /Ata do conselho de classe · 8A/.test(r6.ata) && /Convocar a família/.test(r6.ata), 'deliberação salva e sai na ata');
  ok(r6.voltou && /turmaDetalhe/.test(r6.botaoRestaurado), 'voltar da ata leva aos Registros e o botão volta ao normal');
  if (FOTOS) { await p.evaluate(() => { currentRegistrosTab = 'conselho'; renderRegistrosGestor(); }); await p.waitForTimeout(300); await p.screenshot({ path: FOTOS + '/acomp-gestao.png' }); }

  ok(!erros.length, 'sem erro de JavaScript na página', erros);
  await b.close();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo.');
  process.exit(falhas ? 1 : 0);
})();
