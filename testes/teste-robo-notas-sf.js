// ROBÔ DE NOTAS DA SALA DO FUTURO (lado do EdiProf, aba Trabalhos).
//
// Simula a ponte do app Android (window.EdiProfApp) e cobre: os botões do robô só aparecem
// com o app e a chave do robô; o pedido "lançar" leva as atividades da sugestão (peso
// dividido até 100%, notas com ponto) e marca as colunas como lançadas quando o robô
// termina; o pedido "ler" cria as atividades que faltam (🏫), preenche só as notas
// vazias (nunca troca nota dada no EdiProf), ignora as colunas que o próprio EdiProf lançou,
// guarda a média ponderada da Sala do Futuro e tira as atividades trazidas da sugestão.
const { chromium } = require('playwright');

const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium';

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
  // Ponte do app (AppBridge.kt), em memória
  window.__pedidos = []; window.__resultados = {};
  window.EdiProfApp = {
    pedirNotasSalaFuturo: (j) => { window.__pedidos.push(JSON.parse(j)); },
    resultadosNotasSalaFuturo: () => JSON.stringify({ resultados: Object.keys(window.__resultados).map(k => Object.assign({ id: k }, window.__resultados[k])), pendentes: window.__pedidos }),
    apagarResultadoNotasSalaFuturo: (id) => { delete window.__resultados[id]; },
    cancelarNotasSalaFuturo: () => { window.__pedidos = []; },
    abrirColaNotasSalaFuturo: (j) => { window.__cola = JSON.parse(j); },
  };
};

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await b.newPage();
  const dialogos = [];
  p.on('dialog', async d => { dialogos.push(d.message()); await d.accept(); });
  await p.addInitScript(FAKE);
  await p.goto(URL, { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(1800);

  const r = await p.evaluate(async () => {
    persistirDados = async () => {};
    data = Object.assign(getInitialData(), {
      turmas: [ { id:500, nome:'8º C', disciplina:'EMA' } ],
      configBimestres: [1,2,3,4].map(n => ({ bim:n, inicio:'2026-0'+(n*2-1)+'-01', fim:'2026-0'+(n*2)+'-28' })),
      estudantes: [ { id:1, id_turma:500, nome_completo:'Ana Souza', status:'Ativo' },
                    { id:2, id_turma:500, nome_completo:'Bruno Lima', status:'Ativo' } ],
      trabalhos: [1,2,3].map(k => ({ id:10+k, id_turma:500, titulo:'At'+k, tipo:'comum', peso:10, rubricas:[], bimestre:4 }))
        .concat([{ id:20, id_turma:500, titulo:'Tarefa SP 1', tipo:'comum', peso:10, rubricas:[], bimestre:4, origemSalaFuturo:true }]),
      notas: [ { id:'a', id_trabalho:11, id_estudante:1, valor:'8' }, { id:'b', id_trabalho:12, id_estudante:1, valor:'6' },
               { id:'c', id_trabalho:13, id_estudante:1, valor:'7' }, { id:'d', id_trabalho:11, id_estudante:2, valor:'5' },
               { id:'e', id_trabalho:20, id_estudante:1, valor:'3' } ] });
    turmaAtual = 500; currentBimestreTrabalhos = 4;
    if (!document.getElementById('tabTrabalhos')) { const d = document.createElement('div'); d.id = 'tabTrabalhos'; document.body.appendChild(d); }
    const out = {};
    currentUser = { uid:'p1', roboSalaFuturo:false };
    mostrarSugestaoSalaFuturo = true; renderTrabalhos();
    out.semChave = !document.querySelector('button[onclick="pedirLancamentoNotasSF()"]');
    currentUser.roboSalaFuturo = true; renderTrabalhos();
    out.comChave = !!document.querySelector('button[onclick="pedirLancamentoNotasSF()"]');

    // Trabalho 20 veio da Sala do Futuro numa leitura anterior: fica fora da sugestão
    pedirLancamentoNotasSF();
    const ped = window.__pedidos[0];
    out.pedido = { tipo: ped.tipo, bim: ped.bimestre, nomes: ped.atividades.map(a => a.nome), pesos: ped.atividades.map(a => a.peso),
      notas: ped.atividades.map(a => a.notas.map(n => n.nome + '=' + n.nota).join(',')) };
    out.aguardando = /O robô está cadastrando as atividades/.test(document.getElementById('tabTrabalhos').innerText);
    // robô termina o lançamento
    window.__pedidos = [];
    window.__resultados[ped.id] = { ok: true, pedido: ped };
    await verificarResultadosNotasSF();
    out.marcadas = data.trabalhos.filter(t => t.lancadoSalaFuturo).map(t => t.id).sort();
    out.resultadoApagado = Object.keys(window.__resultados).length === 0;

    // leitura: Tarefa SP 1 já existe (nota da Ana fica), Tarefa SP 2 é nova, e a coluna que o
    // EdiProf lançou não volta.
    const pedLer = { id:'R', tipo:'ler', turmaId:'500', turma:'8º C', disciplina:'EMA', bimestre:4 };
    window.__resultados.R = { ok: true, pedido: pedLer, tabela: {
      colunas: [ { nome:'Tarefa SP 1', data:'01/12/2026', peso:10 }, { nome:'Tarefa SP 2', data:'02/12/2026', peso:20 },
                 { nome: ped.atividades[0].nome, data:'08/12/2026', peso:34 }, { nome:'Vazia', data:'', peso:5 } ],
      alunos: [ { nome:'ANA SOUZA', notas:[9, 10, 8, null] }, { nome:'BRUNO LIMA', notas:[4, null, 5, null] }, { nome:'FULANO NOVO', notas:[1,1,1,null] } ] } };
    await verificarResultadosNotasSF();
    const nota = (t, e) => (data.notas.find(n => n.id_trabalho == t && n.id_estudante == e) || {}).valor;
    const sp2 = data.trabalhos.find(t => t.titulo === 'Tarefa SP 2');
    out.ler = {
      anaSp1: nota(20, 1), brunoSp1: nota(20, 2),
      sp2: sp2 && { peso: sp2.peso, origem: sp2.origemSalaFuturo, bim: sp2.bimestre, ana: nota(sp2.id, 1), bruno: nota(sp2.id, 2) },
      colunaLancadaVoltou: data.trabalhos.filter(t => t.titulo === ped.atividades[0].nome).length !== 1 || nota(11, 2) !== '5',
      vaziaCriada: data.trabalhos.some(t => t.titulo === 'Vazia'),
      media: mediasSalaFuturoDaTurma(500, 4).porEstudante,
    };
    renderTrabalhos();
    const painel = document.getElementById('painelSugestaoSalaFuturo');
    out.colunaMediaSF = /Média na Sala do Futuro/.test(painel.innerText);
    out.avisoOrigem = /trazidas da Sala do Futuro/.test(painel.innerText);
    out.sp2ForaDaSugestao = ![...painel.querySelectorAll('thead th')].some(th => /Tarefa SP 2/.test(th.textContent));
    out.icone = /🏫/.test(document.getElementById('tabTrabalhos').innerHTML);
    out.botaoDigitar = !!painel.querySelector('button[onclick="abrirDigitarNotasSF(0)"]');
    abrirDigitarNotasSF(0);
    out.cola = window.__cola;
    return out;
  });

  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHOU') + ' ' + m); if (!c) process.exitCode = 1; };
  ok(r.semChave && r.comChave, 'botões do robô só com a chave 🤖 do usuário');
  ok(r.pedido.tipo === 'lancar' && r.pedido.bim === 4, 'pedido de lançar no bimestre aberto');
  ok(JSON.stringify(r.pedido.pesos) === '[30,30,30]', 'pesos dividem o que sobra depois da 🏫 de 10%: ' + r.pedido.pesos);
  ok(r.pedido.nomes.length === 3 && r.pedido.nomes.join('|') === 'At1|At2|At3', 'nomes das colunas: ' + r.pedido.nomes.join(' | '));
  ok(r.pedido.notas.every(n => !/,\d/.test(n.replace(/,[A-Z]/g, ''))), 'notas com ponto (campo numérico): ' + r.pedido.notas.join(' / '));
  ok(r.aguardando, 'painel mostra o robô lançando');
  ok(JSON.stringify(r.marcadas) === '[11,12,13]' && r.resultadoApagado, 'ao terminar, colunas marcadas e resultado apagado');
  ok(r.ler.anaSp1 === '3' && r.ler.brunoSp1 === '4', 'nota do EdiProf mantida; vazia preenchida ' + r.ler.anaSp1 + '/' + r.ler.brunoSp1);
  ok(r.ler.sp2 && r.ler.sp2.peso === 20 && r.ler.sp2.origem === true && r.ler.sp2.bim === 4 && r.ler.sp2.ana === '10' && r.ler.sp2.bruno === undefined, 'atividade nova criada com peso da Sala do Futuro');
  ok(!r.ler.colunaLancadaVoltou && !r.ler.vaziaCriada, 'coluna lançada pelo EdiProf e coluna vazia não viram atividade');
  ok(Math.abs(r.ler.media[1] - (9*10+10*20+8*34)/69) < 0.01 && Math.abs(r.ler.media[2] - (4*10+5*34)/69) < 0.01, 'média ponderada da Sala do Futuro ' + JSON.stringify(r.ler.media));
  ok(r.colunaMediaSF && r.avisoOrigem && r.sp2ForaDaSugestao && r.icone, 'painel: coluna da média da SF, aviso e 🏫; trazida fica fora da sugestão');
  ok(dialogos.some(d => /Pode cadastrar\?/.test(d)) && dialogos.some(d => /1 estudante\(s\) da Sala do Futuro sem par/.test(d)), 'confirmação antes de lançar e resumo da importação');
  const c = r.cola;
  ok(r.botaoDigitar && c && c.atividade === 'At1' && c.itens.map(i => i.numero + ':' + i.nome + '=' + i.nota).join('|') === '1:Ana Souza=8|2:Bruno Lima=5|3:FULANO NOVO=',
    'painel de digitar: ordem e nº da Sala do Futuro, aluno sem par sem nota ' + JSON.stringify(c && c.itens));
  await b.close();
})();
