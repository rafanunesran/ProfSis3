// TUTORIA EM LOTE ("⚡ Preencher em lote" na tela Tutoria).
//
// Cobrimos: o botão na tela; o plano montado (coletivas achadas nos registros dos OUTROS
// tutores, individuais nos dias da grade, quem já tem registro fica de fora, quem faltou na
// escola marcado); o pedido à IA sem nomes e com ocorrências; salvar (registros, ausência,
// espelho na escola); desfazer o lote.
//
// Como rodar:
//   python3 -m http.server 8877 --bind 127.0.0.1 &
//   NODE_PATH=$(npm root -g) node testes/teste-tutoria-lote.js
//   (PROFSIS_HTML2PDF=/caminho/html2pdf.bundle.min.js se o Chromium não alcança o cdnjs)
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
    auth:()=>({ currentUser:{uid:'p1',email:'p@e.com'}, onAuthStateChanged:(cb)=>{ setTimeout(()=>cb(null),0); return ()=>{}; }, signOut:async()=>{} }),
    firestore:()=>({ collection:(c)=>({ doc:(i)=>ref(c,String(i)) }) }) };
  window.firebase.firestore.FieldValue = { serverTimestamp:()=>null };
};

const PROF = { id:'p1', uid:'p1', nome:'Professor Teste', email:'p@e.com', role:'professor', schoolId:'77' };
const falhas = [];
const ok = (nome, cond, extra) => { console.log((cond ? '  ok   ' : '  FALHA') + ' - ' + nome); if (!cond) { falhas.push(nome); if (extra) console.log('        ', extra); } };

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await p.route(/gstatic\.com|googleapis\.com|accounts\.google\.com|jsdelivr/, r => r.abort());
  // html2pdf: PROFSIS_HTML2PDF=arquivo local (baixado de cdnjs) evita depender da rede do Chromium.
  if (process.env.PROFSIS_HTML2PDF) await p.route(/html2pdf/, r => r.fulfill({ path: process.env.PROFSIS_HTML2PDF, contentType: 'application/javascript' }));
  const avisos = [];
  p.on('dialog', async d => { avisos.push(d.message()); await d.accept(); });
  const erros = [];
  p.on('pageerror', e => erros.push(e.message));

  await p.addInitScript(FAKE);
  await p.goto(URL, { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(1800);

  await p.evaluate((u) => {
    currentUser = u; currentViewMode = 'professor';
    window.dadosCarregados = true;
    data = Object.assign(getInitialData(), {
      configBimestres: [ { bim:4, inicio:'2026-11-02', fim:'2026-12-20' } ],
      estudantes: [ { id:501, id_turma:1, nome_completo:'Manuela Veronez', status:'Ativo' } ],
      turmas: [ { id:1, nome:'1A', masterId:'T1' } ],
      tutorados: [
        { id:1, nome_estudante:'Manuela Veronez', turma:'1A', id_estudante_origem:501, projeto_vida:'Quer ser veterinária' },
        { id:2, nome_estudante:'Bruno Lima', turma:'1B', id_estudante_origem:502 },
        { id:3, nome_estudante:'Carla Dias', turma:'1B', id_estudante_origem:503 } ],
      // Manuela faltou na minha aula no dia 10 (coletiva)
      presencas: [ { id:1, id_estudante:501, data:'2026-11-10', status:'falta' } ],
      ocorrencias: [ { id:9, id_turma:1, data:'2026-11-05', relato:'Manuela discutiu com Bruno Lima no intervalo.', ids_estudantes:[501,502], tipo:'disciplinar' } ],
      encontros: [ { id:77, tutoradoId:3, data:'2026-11-10', tema:'Já feito', resumo:'x' } ],
      agendamentos: [],
      horariosAulas: [],
      // evento da gestão na agenda
      eventosEscola: [ { id:'ev1', data:'2026-11-04', titulo:'Tutoria coletiva - Eleição de líderes', descricao:'Conversa com os tutorados sobre a eleição de líderes de turma.' },
                       { id:'ev2', data:'2026-11-03', titulo:'Reunião de pais', descricao:'' } ]
    });
    getTodayString = () => '2026-11-13';
    const store = {
      'app_data/app_data_school_77_gestor': { configBimestres: [ { bim:4, inicio:'2026-11-02', fim:'2026-12-20' } ],
         gradeHoraria: [ { id:'g1', diaSemana:4, inicio:'10:00', fim:'10:50', tipo:'tutoria' }, { id:'g2', diaSemana:4, inicio:'10:50', fim:'11:40', tipo:'tutoria' },
                        { id:'g3', diaSemana:2, inicio:'09:00', fim:'09:50', tipo:'tutoria' }, { id:'g4', diaSemana:2, inicio:'08:00', fim:'08:50', tipo:'aula' } ],
         estudantes: [ { id:501, id_turma:'T1', nome_completo:'Manuela Veronez' }, { id:502, id_turma:'T2', nome_completo:'Bruno Lima' }, { id:503, id_turma:'T2', nome_completo:'Carla Dias' }, { id:900, id_turma:'T9', nome_completo:'Joana Prado' } ] },
      'app_data/app_data_school_77_tutoria': { historico: [
         // dois colegas registraram coletiva no dia 10 (cada um para vários tutorados)
         { encontroId:1, autorUid:'p2', id_estudante_origem:900, data:'2026-11-10', tema:'Projeto de vida', resumo:'Dinâmica sobre metas com Joana Prado e a turma.', coletiva:true },
         { encontroId:2, autorUid:'p2', id_estudante_origem:901, data:'2026-11-10', tema:'Projeto de vida', resumo:'Dinâmica sobre metas com Joana Prado e a turma.', coletiva:true },
         { encontroId:3, autorUid:'p3', id_estudante_origem:902, data:'2026-11-10', tema:'Metas do bimestre', resumo:'Conversa sobre metas.', coletiva:true },
         // individual de colega: não vira coletiva
         { encontroId:4, autorUid:'p2', id_estudante_origem:900, data:'2026-11-11', tema:'Conversa', resumo:'x', coletiva:false },
         // coletiva minha: não conta
         { encontroId:5, autorUid:'p1', id_estudante_origem:501, data:'2026-11-03', tema:'Minha', resumo:'x', coletiva:true },
         // p4 lançou o mesmo tema, no mesmo dia, para 3 estudantes (coletiva lançada uma a uma)
         { encontroId:7, autorUid:'p4', id_estudante_origem:910, data:'2026-11-06', tema:'Semana de provas', resumo:'Organização para as provas.', coletiva:false },
         { encontroId:8, autorUid:'p4', id_estudante_origem:911, data:'2026-11-06', tema:'Semana de provas ', resumo:'Organização para as provas.', coletiva:false },
         { encontroId:9, autorUid:'p4', id_estudante_origem:912, data:'2026-11-06', tema:'semana de provas', resumo:'Organização para as provas.', coletiva:false },
         // só 2 estudantes com o mesmo tema: não é coletiva
         { encontroId:10, autorUid:'p4', id_estudante_origem:910, data:'2026-11-09', tema:'Notas', resumo:'x', coletiva:false },
         { encontroId:11, autorUid:'p4', id_estudante_origem:911, data:'2026-11-09', tema:'Notas', resumo:'x', coletiva:false },
         // fora do período
         { encontroId:6, autorUid:'p2', id_estudante_origem:900, data:'2026-10-01', tema:'Antigo', resumo:'x', coletiva:true } ] }
    };
    getData = async (c, k) => { const d = store[c + '/' + k]; return d ? JSON.parse(JSON.stringify(d)) : null; };
    saveData = async (c, k, v) => { store[c + '/' + k] = JSON.parse(JSON.stringify(v)); };
    window.__store = store;
    obterDadosGestor = async () => store['app_data/app_data_school_77_gestor'];
    // Chamada de colega: Bruno faltou no dia 12 (ninguém registrou presença dele)
    lerContribuicoesDaEscola = async () => ({ estado:'ok', falhas:0, lista: [ { autorId:'p2', dados: { faltas: { '2026-11-12': [502] }, chamadas: { T2: ['2026-11-12'] },
        ocorrencias: [ { data:'2026-11-05', relato:'Manuela discutiu com Bruno Lima no intervalo.', ids_estudantes:[501,502], tipo:'disciplinar' } ] } } ] });
    window.__persistiu = 0;
    persistirDados = async () => { window.__persistiu++; };
    window.__prompts = [];
    chamarIAEstruturada = async (prompt) => { window.__prompts.push(prompt);
      const ns = Array.from(prompt.matchAll(/^#(\d+) \|/gm)).map(m => +m[1]);
      return { itens: ns.map(n => ({ n, tema: 'Tema IA ' + n, resumo: 'Resumo IA ' + n + ' sobre [ESTUDANTE].' })) }; };
    showScreen('tutoria');
    renderTutoria();
  }, PROF);

  // ===== 1. botão =====
  const r1 = await p.evaluate(() => { const b = document.getElementById('btnTutoriaLote'); return { tem: !!b, texto: b && b.textContent }; });
  ok('botão "⚡ Preencher em lote" na tela Tutoria', r1.tem && r1.texto.indexOf('Preencher em lote') !== -1);

  // ===== 1b. período pelo calendário da escola =====
  const r1b = await p.evaluate(async () => {
    const guarda = data.configBimestres;
    data.configBimestres = [ { bim:1, inicio:'2026-02-02', fim:'2026-04-24' }, { bim:2, inicio:'2026-04-27', fim:'2026-07-03' },
                             { bim:3, inicio:'2026-07-27', fim:'2026-10-02' }, { bim:4, inicio:'2026-10-05', fim:'2026-12-18' } ];
    await abrirTutoriaLote();
    const sel = document.getElementById('tlPeriodo');
    const r = { opcoes: Array.from(sel.options).map(o => o.value), padrao: sel.value, de: document.getElementById('tlDe').value, ate: document.getElementById('tlAte').value };
    sel.value = 'sem1'; tlAplicarPeriodo();
    r.sem1 = document.getElementById('tlDe').value + '..' + document.getElementById('tlAte').value;
    sel.value = 'bim3'; tlAplicarPeriodo();
    r.bim3 = document.getElementById('tlDe').value + '..' + document.getElementById('tlAte').value;
    closeModal('modalTutoriaLote');
    data.configBimestres = guarda;
    return r;
  });
  ok('período: 1º/2º semestre e cada bimestre, mais "escolher datas"', r1b.opcoes.join() === 'sem1,sem2,bim1,bim2,bim3,bim4,livre', r1b.opcoes.join());
  ok('abre no semestre atual até hoje', r1b.padrao === 'sem2' && r1b.de === '2026-07-27' && r1b.ate === '2026-11-13', JSON.stringify(r1b));
  ok('1º semestre = início do 1º bim ao fim do 2º; 3º bim pelas datas da escola', r1b.sem1 === '2026-02-02..2026-07-03' && r1b.bim3 === '2026-07-27..2026-10-02');

  // ===== 2. abrir e montar =====
  const r2 = await p.evaluate(async () => {
    await abrirTutoriaLote();
    const dias = Array.from(document.querySelectorAll('#tlDias input:checked')).map(c => c.value);
    const r = { de: document.getElementById('tlDe').value, ate: document.getElementById('tlAte').value, dias };
    await tlMontar();
    await new Promise(res => setTimeout(res, 300));
    r.itens = _tl.itens.map(i => ({ data: i.data, tipo: i.tipo, ids: i.tutoradoIds, faltas: i.faltas, tema: i.tema, resumo: i.resumo }));
    r.cards = document.querySelectorAll('#tlPrevia .tl-item').length;
    r.aviso = document.getElementById('tlAviso').textContent;
    return r;
  });
  ok('período padrão: início do bimestre até hoje', r2.de === '2026-11-02' && r2.ate === '2026-11-13', r2.de + ' ' + r2.ate);
  ok('dias de tutoria vêm da grade (terça e quinta)', r2.dias.join() === '2,4', r2.dias.join());
  const col = r2.itens.filter(i => i.tipo === 'coletivo');
  ok('uma coletiva por mês: fica a mais forte (10/11, 2 tutores)', col.map(i => i.data).join() === '2026-11-10', JSON.stringify(col.map(i => i.data)));
  const bruto = await p.evaluate(() => Object.keys(tlDiasColetivos({ historico: window.__store['app_data/app_data_school_77_tutoria'].historico, meuUid: 'p1', de: '2026-11-02', ate: '2026-11-13', meusEncontros: data.encontros, compromissos: data.eventosEscola })));
  ok('registros do sistema apontam: agenda (04), mesmo tema p/ 3 (06), coletiva dos colegas (10)', bruto.join() === '2026-11-04,2026-11-06,2026-11-10', bruto.join());
  const c10 = col.find(i => i.data === '2026-11-10');
  ok('coletiva só para quem ainda não tem registro no dia', c10 && c10.ids.join() === '1,2');
  ok('Manuela marcada como ausente na coletiva (falta na chamada)', c10 && c10.faltas.join() === '1');
  ok('dia 09 (mesmo tema só para 2) não virou coletiva; reunião de pais também não', !col.some(i => i.data === '2026-11-09' || i.data === '2026-11-03'));
  const ind = r2.itens.filter(i => i.tipo === 'individual');
  const porData = {}; ind.forEach(i => { (porData[i.data] = porData[i.data] || []).push(i.ids[0]); });
  ok('sem agenda: 1 estudante por horário da grade (ter 03: 1, qui 05: 2, qui 12: 2)', JSON.stringify(Object.keys(porData).map(d => d + ':' + porData[d].length)) === JSON.stringify(['2026-11-03:1', '2026-11-05:2', '2026-11-12:2']), JSON.stringify(porData));
  ok('dia da coletiva (ter 10) sem individual', !porData['2026-11-10']);
  ok('ninguém duas vezes no mesmo dia; todos atendidos', Object.values(porData).every(l => new Set(l).size === l.length) && new Set(ind.map(i => i.ids[0])).size === 3);
  const bruno12 = ind.find(i => i.data === '2026-11-12' && i.ids[0] === 2);
  ok('Bruno faltou no dia 12 (chamada de colega)', !bruno12 || bruno12.faltas.join() === '2', JSON.stringify(bruno12));
  ok('lista com cartões editáveis', r2.cards === r2.itens.length);
  ok('a IA escreveu os textos (automático)', r2.itens.every(i => /^Tema IA/.test(i.tema)) && /A IA escreveu/.test(r2.aviso), r2.aviso);

  // ===== 2b. com agendamentos: segue a agenda =====
  const r2b = await p.evaluate(async () => {
    const guardaAg = data.agendamentos;
    data.agendamentos = [
      { id:11, data:'2026-11-05', inicio:'10:00', fim:'10:20', tutoradoId:2 },
      { id:12, data:'2026-11-12', inicio:'10:20', fim:'10:40', tutoradoId:3 },
      { id:13, data:'2026-11-12', inicio:'10:00', fim:'10:20', tutoradoId:1 },
      { id:14, data:'2026-11-11', inicio:'10:00', fim:'10:20', tutoradoId:null },   // janela livre
      { id:15, data:'2026-11-19', inicio:'10:00', fim:'10:20', tutoradoId:1 },     // fora do período
      { id:16, data:'2026-11-10', inicio:'09:00', fim:'09:50', tutoradoId:2 } ];   // dia da coletiva: vale a coletiva
    data.encontros.push({ id:78, tutoradoId:1, data:'2026-11-12', tema:'Feito à mão', resumo:'y' });
    const guardaIA = chamarIAEstruturada; chamarIAEstruturada = null;
    await tlMontar();
    chamarIAEstruturada = guardaIA;
    const r = { ind: _tl.itens.filter(i => i.tipo === 'individual').map(i => i.data + ' ' + i.horario + ':' + i.tutoradoIds[0]),
                aviso: document.getElementById('tlAviso').textContent, hora: document.querySelector('#tlPrevia .tl-item:not(.coletivo) strong').textContent };
    data.agendamentos = guardaAg; data.encontros = data.encontros.filter(e => e.id !== 78);
    return r;
  });
  ok('com agenda: individuais exatamente como agendados (Bruno 05, Carla 12); livre, fora do período e dia de coletiva não entram',
     r2b.ind.join('|') === '2026-11-05 10:00:2|2026-11-12 10:20:3', JSON.stringify(r2b.ind));
  ok('com agenda: não sobrepõe o que o professor já registrou (Manuela 12 já tinha)', !r2b.ind.some(x => /:1$/.test(x)));
  ok('aviso diz que seguiu a agenda e mostra o horário', /conforme a sua agenda/.test(r2b.aviso) && /10:00/.test(r2b.hora), r2b.aviso + ' / ' + r2b.hora);
  // ===== 2c. agenda que deixou alguém de fora: entra numa janela livre =====
  const r2c = await p.evaluate(async () => {
    const guardaAg = data.agendamentos;
    data.agendamentos = [
      { id:11, data:'2026-11-05', inicio:'10:00', fim:'10:50', tutoradoId:2 },
      { id:12, data:'2026-11-12', inicio:'10:00', fim:'10:50', tutoradoId:3 },
      { id:14, data:'2026-11-11', inicio:'10:00', fim:'10:20', tutoradoId:null } ];   // janela livre
    const guardaIA = chamarIAEstruturada; chamarIAEstruturada = null;
    await tlMontar();
    chamarIAEstruturada = guardaIA;
    const r = { ind: _tl.itens.filter(i => i.tipo === 'individual').map(i => i.data + ' ' + i.horario + ':' + i.tutoradoIds[0] + (i.extra ? '*' : '')),
                aviso: document.getElementById('tlAviso').textContent };
    // sem nenhuma vaga: avisa quem ficou sem
    data.agendamentos = [ { id:11, data:'2026-11-05', inicio:'10:00', fim:'10:50', tutoradoId:2 }, { id:12, data:'2026-11-05', inicio:'10:50', fim:'11:40', tutoradoId:3 },
      { id:21, data:'2026-11-03', inicio:'09:00', fim:'09:50', tutoradoId:2 }, { id:22, data:'2026-11-12', inicio:'10:00', fim:'10:50', tutoradoId:3 }, { id:23, data:'2026-11-12', inicio:'10:50', fim:'11:40', tutoradoId:2 } ];
    chamarIAEstruturada = null; await tlMontar(); chamarIAEstruturada = guardaIA;
    r.aviso2 = document.getElementById('tlAviso').textContent;
    data.agendamentos = guardaAg;
    return r;
  });
  ok('agenda sem a Manuela: ela entra na 1ª vaga (janela livre de 11/11 ou horário da grade sem agendamento)',
     r2c.ind.filter(x => /:1\*$/.test(x)).length === 1 && r2c.ind.indexOf('2026-11-05 10:00:2') !== -1 && r2c.ind.indexOf('2026-11-12 10:00:3') !== -1, JSON.stringify(r2c.ind));
  ok('sem vaga nenhuma, o aviso diz quem ficou sem individual', /Sem horário livre.*Manuela Veronez/.test(r2c.aviso2), r2c.aviso2);

  // volta ao plano sem agenda para o resto do teste
  await p.evaluate(async () => { await tlMontar(); await new Promise(res => setTimeout(res, 200)); });

  // ===== 3. pedido à IA =====
  const prompt = await p.evaluate(() => window.__prompts.join('\n'));
  ok('pedido sem nomes de estudantes', !/Manuela|Veronez|Bruno|Lima|Carla|Joana|Prado/.test(prompt), prompt.slice(0, 1500));
  ok('pedido traz o que os colegas registraram na coletiva', prompt.indexOf('"Projeto de vida": Dinâmica sobre metas com [COLEGA] e a turma.') !== -1);
  ok('pedido traz a ocorrência (sem repetir a do recorte da escola)', (prompt.match(/05\/11 \(disciplinar\)/g) || []).length >= 1
     && prompt.indexOf('[COLEGA] discutiu com [COLEGA] no intervalo') !== -1, prompt);
  ok('pedido traz projeto de vida', prompt.indexOf('projeto de vida: Quer ser veterinária') !== -1);
  ok('pedido diz o gênero de cada tutorado (pelo nome) e proíbe o(a)', /INDIVIDUAL com E1 \(gênero FEMININO\)/.test(prompt) && /INDIVIDUAL com E2 \(gênero MASCULINO\)/.test(prompt) && /NUNCA use formas como "o\(a\)"/.test(prompt));
  const rg = await p.evaluate(() => ({
    manu: _tl.itens.filter(i => i.tipo === 'individual' && i.tutoradoIds[0] === 1).map(i => i.resumo),
    bruno: _tl.itens.filter(i => i.tipo === 'individual' && i.tutoradoIds[0] === 2).map(i => i.resumo),
    chips: Array.from(document.querySelectorAll('#tlPrevia .tl-genero')).map(b => b.textContent) }));
  ok('texto da IA concorda: Manuela "a estudante", Bruno "o estudante"', rg.manu.length && rg.manu.every(t => /sobre a estudante\.$/.test(t)) && rg.bruno.length && rg.bruno.every(t => /sobre o estudante\.$/.test(t)), JSON.stringify(rg));
  ok('cartão individual mostra o gênero usado (toque troca)', rg.chips.some(c => /feminino/.test(c)) && rg.chips.some(c => /masculino/.test(c)), JSON.stringify(rg.chips));

  // ===== 4. sem IA: textos prontos =====
  const r4 = await p.evaluate(() => {
    const itens = _tl.itens.map(i => Object.assign({}, i, { tema: '', resumo: '' }));
    tlTextosPadrao(itens, { anon: _tl.anon, ocorrenciasDe: _tl.ocorrenciasDe });
    return itens.map(i => ({ tipo: i.tipo, tema: i.tema, resumo: i.resumo, ids: i.tutoradoIds, data: i.data }));
  });
  ok('sem IA, a coletiva usa o tema mais registrado pelos colegas', r4.find(i => i.data === '2026-11-10').tema === 'Projeto de vida');
  const r4b = await p.evaluate(() => {
    const col = tlDiasColetivos({ historico: window.__store['app_data/app_data_school_77_tutoria'].historico, meuUid: 'p1', de: '2026-11-02', ate: '2026-11-13', meusEncontros: [], compromissos: data.eventosEscola });
    const itens = ['2026-11-04', '2026-11-06'].map(d => ({ data: d, tipo: 'coletivo', tutoradoIds: [1], faltas: [], referencia: col[d] }));
    tlTextosPadrao(itens, { anon: (t) => t, ocorrenciasDe: () => [] });
    return itens;
  });
  ok('sem IA, coletiva lançada uma a uma usa o tema do colega', r4b[1].tema === 'Semana de provas');
  ok('sem IA, coletiva da agenda usa o título/descrição do evento', r4b[0].tema === 'Eleição de líderes' && /eleição de líderes/.test(r4b[0].resumo), JSON.stringify(r4b[0]));
  ok('sem IA, textos prontos sem "o(a)" nem "do(a)"', r4.every(i => !/\(a\)/.test(i.tema + i.resumo)), JSON.stringify(r4.map(i => i.resumo)));
  ok('sem IA, individual depois de ocorrência fala dela', r4.filter(i => i.tipo === 'individual' && i.data === '2026-11-05').some(i => /ocorrência de 05\/11/.test(i.resumo)), JSON.stringify(r4));

  // ===== 5. salvar =====
  const r5 = await p.evaluate(async () => {
    // professor desmarca um individual
    const n = _tl.itens.findIndex(i => i.tipo === 'individual');
    tlIncluir(n, false);
    await tlSalvar();
    const regs = data.encontros.filter(e => e.lote);
    return { regs, shared: window.__store['app_data/app_data_school_77_tutoria'].historico.filter(h => h.autorUid === 'p1'),
             aberto: document.getElementById('modalTutoriaLote').style.display, badges: document.getElementById('listaTutorados').innerText };
  });
  ok('salvou 6 registros (2 da coletiva + 4 individuais)', r5.regs.length === 6, JSON.stringify(r5.regs));
  const ausente = r5.regs.find(e => e.tutoradoId === 1 && e.data === '2026-11-10');
  ok('Manuela: registro de ausência na coletiva', ausente && ausente.faltou === true && ausente.coletiva === true && /ausente/.test(ausente.resumo));
  const presente = r5.regs.find(e => e.tutoradoId === 2 && e.data === '2026-11-10');
  ok('Bruno: registro coletivo com o texto da IA', presente && !presente.faltou && presente.coletiva && /^Resumo IA/.test(presente.resumo));
  ok('ids numéricos e únicos', r5.regs.every(e => typeof e.id === 'number') && new Set(r5.regs.map(e => e.id)).size === 6);
  ok('espelhado no histórico da escola (com faltou)', r5.shared.length === 7 && r5.shared.some(h => h.faltou));
  ok('registro antigo não foi mexido', (await p.evaluate(() => data.encontros.find(e => e.id === 77).tema)) === 'Já feito');

  // ===== 6. desfazer (botão na tela, vários lotes, editado fica, não volta de outro aparelho) =====
  const r6 = await p.evaluate(async () => {
    const lote1 = data.encontros.find(e => e.lote).lote;
    // editar um registro do lote à mão: deixa de ser do lote
    const ed = data.encontros.find(e => e.lote && !e.faltou);
    editarEncontro(ed.id);
    document.getElementById('encontroResumo').value = 'Editado pelo professor';
    await salvarEncontro({ preventDefault(){} });
    // um segundo lote
    const reg2 = { id: 999001, tutoradoId: 3, data: '2026-11-06', tema: 'L2', resumo: 'L2', lote: 'lote_2000000000000' };
    data.encontros.push(reg2);
    showScreen('tutoria'); renderTutoria();
    const botao = !!document.getElementById('btnDesfazerLoteTutoria');
    abrirDesfazerLotesTutoria();
    const lotes = document.querySelectorAll('#listaLotesTutoria input[type=checkbox]').length;
    await tlDesfazerLotesMarcados();
    const restam = data.encontros.map(e => e.id);
    // outro aparelho que ainda tinha o lote traz os registros de volta: somem de novo
    data.encontros.push(Object.assign({}, reg2));
    renderTutoria();
    return { botao, lotes, editadoFica: restam.indexOf(ed.id) !== -1, restam: restam.length, desfeitos: data.lotesTutoriaDesfeitos,
             voltou: data.encontros.some(e => e.id === 999001), botaoDepois: !!document.getElementById('btnDesfazerLoteTutoria'),
             shared: window.__store['app_data/app_data_school_77_tutoria'].historico.filter(h => h.autorUid === 'p1').length, lote1 };
  });
  ok('botão "↩ Desfazer lote" aparece na tela Tutoria', r6.botao);
  ok('a janela lista os 2 lotes', r6.lotes === 2, String(r6.lotes));
  ok('desfazer apaga os lotes, mas o registro editado à mão fica', r6.editadoFica && r6.restam === 2, JSON.stringify(r6));
  ok('lotes desfeitos ficam guardados', r6.desfeitos.length === 2 && r6.desfeitos.indexOf(r6.lote1) !== -1);
  ok('registro de lote desfeito que volta de outro aparelho some de novo', !r6.voltou);
  ok('sem lote, o botão some', !r6.botaoDepois);
  ok('histórico da escola só com o antigo e o editado', r6.shared === 2, String(r6.shared));

  // ===== 7. fichas em PDF, cada tutorado em página nova =====
  const r7 = await p.evaluate(async () => {
    data.encontros = [];
    data.encontros.push(
      { id: 5001, tutoradoId: 1, data: '2026-08-10', tema: 'Metas', resumo: 'Texto longo. '.repeat(120) },
      { id: 5002, tutoradoId: 1, data: '2026-09-10', tema: 'Rotina', resumo: 'Outro texto. '.repeat(120) },
      { id: 5003, tutoradoId: 2, data: '2026-08-12', tema: 'Convivência', resumo: 'Curto.' });
    renderTutoria();
    const botao = !!document.getElementById('btnFichasTutoriaPdf');
    abrirFichasTutoriaLote();
    const info = document.getElementById('fichasLoteInfo').textContent;
    const fichas = tlFichasDoLote();
    const html = tlHtmlFichasLote(fichas, 'x');
    let impresso = '';
    window.open = () => ({ document: { open(){}, write(h){ impresso += h; }, close(){} } });
    await tlGerarFichasLote('imprimir');
    document.getElementById('fichasLoteVazios').checked = true;
    const comVazios = tlFichasDoLote().length;
    document.getElementById('fichasLoteVazios').checked = false;
    let erro = '';
    try { await tlGerarFichasLote('pdf'); } catch (e) { erro = String(e); }
    const blob = window.__ultimoPdfFichasTutoria;
    const texto = blob ? await blob.text() : '';
    return { botao, info, nomes: fichas.map(f => f.t.nome_estudante), secoes: (html.match(/class="ficha-tutorado"/g) || []).length,
             quebra: /\.ficha-tutorado \{ page-break-before: always/.test(html), impresso: (impresso.match(/class="ficha-tutorado"/g) || []).length, comVazios,
             paginas: (texto.match(/\/Type\s*\/Page[^s]/g) || []).length, erro, temPdf: !!blob };
  });
  ok('botão "📄 Fichas em PDF" na tela Tutoria', r7.botao);
  ok('2º semestre: 2 fichas (só quem tem registro), por turma e nome', r7.nomes.join('|') === 'Manuela Veronez|Bruno Lima' && /2 ficha/.test(r7.info), JSON.stringify(r7));
  ok('opção inclui tutorados sem registro', r7.comVazios === 3);
  ok('impressão: uma seção por tutorado com quebra de página antes', r7.secoes === 2 && r7.quebra && r7.impresso === 2);
  ok('PDF gerado (html2pdf real) com mais páginas que tutorados: Manuela ocupa 2+, Bruno começa em página nova', r7.temPdf && r7.paginas >= 3, JSON.stringify({ paginas: r7.paginas, erro: r7.erro }));

  // ===== 8. revisar registros já salvos (botão "✍ Revisar textos") =====
  const r8 = await p.evaluate(async () => {
    data.tutorados.push({ id:4, nome_estudante:'Ariel Souza', turma:'1B', id_estudante_origem:504 });
    data.encontros = [
      { id: 6001, tutoradoId: 1, data: '2026-11-03', tema: 'Rotina do(a) estudante', resumo: 'Conversamos com o(a) estudante, que se mostrou dedicado(a). Ele(a) combinou metas.' },
      { id: 6002, tutoradoId: 2, data: '2026-11-03', tema: 'Frequência', resumo: 'Conversamos sobre a frequência do(a) estudante e combinamos melhorar.' },
      { id: 6003, tutoradoId: 4, data: '2026-11-03', tema: 'Emoções', resumo: 'O(a) estudante falou de Manuela. Ele(a) se mostrou motivado(a).' },
      { id: 6004, tutoradoId: 3, data: '2026-11-03', tema: 'Ok', resumo: 'Conversamos sobre a rotina. A estudante está bem.' },
      { id: 6005, tutoradoId: 2, data: '2026-11-04', tema: 'Ausência', resumo: 'Estudante não compareceu.', faltou: true } ];
    renderTutoria();
    const b = document.getElementById('btnRevisarGeneroTutoria');
    const botao = b ? b.textContent : '';
    const pedidos = [];
    const guardaIA = chamarIAEstruturada;
    chamarIAEstruturada = async (prompt) => { pedidos.push(prompt);
      const linhas = Array.from(prompt.matchAll(/^#(\d+) \| gênero: (\S+)[^|]*\| TEMA: (.*) \| RESUMO: (.*)$/gm));
      return { itens: linhas.map(m => m[2] === 'INCERTO' ? { n: +m[1], tema: 'Emoções', resumo: '[ESTUDANTE] falou de [N0] e se mostrou com mais motivação.' }
                                                        : { n: +m[1], tema: m[3], resumo: m[4] }) }; };
    await revisarGeneroTutoria();
    chamarIAEstruturada = guardaIA;
    const e = (id) => data.encontros.find(x => x.id === id);
    renderTutoria();
    return { botao, botaoDepoisTxt: (document.getElementById('btnRevisarGeneroTutoria') || {}).textContent, pedidos, e1: e(6001), e2: e(6002), e3: e(6003), e4: e(6004),
             botaoDepois: !!document.getElementById('btnRevisarGeneroTutoria'),
             shared: window.__store['app_data/app_data_school_77_tutoria'].historico.filter(h => h.encontroId === 6003).map(h => h.resumo) };
  });
  ok('botão "✍ Revisar todos os textos" no grupo "Em lote" com a contagem (4; ausência fica de fora)', /Revisar todos os textos \(4\)/.test(r8.botao), r8.botao);
  ok('Manuela (feminino pelo nome) ajustada sem IA', r8.e1.tema === 'Rotina da estudante' && r8.e1.resumo === 'Conversamos com a estudante, que se mostrou dedicada. Ela combinou metas.', JSON.stringify(r8.e1));
  ok('Bruno (masculino pelo nome) ajustado sem IA', r8.e2.resumo === 'Conversamos sobre a frequência do estudante e combinamos melhorar.', r8.e2.resumo);
  ok('todos vão à IA de uma vez (Ariel como gênero incerto), sem nomes', r8.pedidos.length === 1 && (r8.pedidos[0].match(/^#\d+ \|/gm) || []).length === 4
     && /gênero: INCERTO/.test(r8.pedidos[0]) && !/Ariel|Manuela|Souza/.test(r8.pedidos[0]) && /\[N0\]/.test(r8.pedidos[0]), r8.pedidos.join('\n'));
  ok('texto reescrito sem gênero volta com o primeiro nome e os nomes de volta', r8.e3.resumo === 'Ariel falou de Manuela e se mostrou com mais motivação.', r8.e3.resumo);
  ok('texto anterior guardado; registro certo não mexido, mas marcado como revisado', r8.e1.textoAntesRevisao && /o\(a\)/.test(r8.e1.textoAntesRevisao.resumo) && !r8.e4.textoAntesRevisao && r8.e4.revisaoGenero && r8.e4.resumo === 'Conversamos sobre a rotina. A estudante está bem.');
  ok('registros revisados ganham carimbo (atualizadoEm) para chegar nos outros aparelhos', !!r8.e1.atualizadoEm && !!r8.e3.atualizadoEm && !!r8.e4.atualizadoEm, JSON.stringify([r8.e1.atualizadoEm, r8.e4.atualizadoEm]));
  ok('histórico da escola atualizado e o botão fica com ✓', r8.shared.length === 1 && r8.shared[0] === r8.e3.resumo && /todos os textos ✓/.test(r8.botaoDepoisTxt), JSON.stringify(r8));

  // ===== 9. IA não responde: não marca como revisado e não diz que "estava certo" =====
  const r9 = await p.evaluate(async () => {
    data.encontros = [ { id: 7001, tutoradoId: 4, data: '2026-11-03', tema: 'Frequência', resumo: 'Conversamos sobre a frequência do(a) estudante e ele(a) combinou ajustes.' } ];
    renderTutoria();
    const guardaIA = chamarIAEstruturada;
    chamarIAEstruturada = async () => ({ itens: [] });
    const antes = window.__avisosTeste ? window.__avisosTeste.length : 0;
    window.__avisosTeste = [];
    const oldAlert = window.alert;
    window.alert = (m) => { window.__avisosTeste.push(String(m)); };
    await revisarGeneroTutoria();
    window.alert = oldAlert;
    chamarIAEstruturada = guardaIA;
    const e = data.encontros.find(x => x.id === 7001);
    renderTutoria();
    return { msg: window.__avisosTeste.join(' | '), revisado: !!e.revisaoGenero, resumo: e.resumo, botao: !!document.getElementById('btnRevisarGeneroTutoria') };
  });
  ok('IA sem resposta: não marca como revisado e o pop-up não diz que "já estava certo"', !r9.revisado && !/já estavam certos|nenhum precisava/.test(r9.msg) && r9.botao, JSON.stringify(r9));
  ok('IA sem resposta: fica a marca "ele(a)" (gênero incerto) e o pop-up diz o motivo', /ele\(a\)/.test(r9.resumo) && /ficaram com gênero incerto/.test(r9.msg), r9.resumo + ' / ' + r9.msg);

  if (process.env.PROFSIS_PRINTS) {
    await p.evaluate(async () => { closeModal('modalTutoriaLote'); await abrirTutoriaLote(); await tlMontar(); });
    await p.waitForTimeout(400);
    await p.screenshot({ path: process.env.PROFSIS_PRINTS + '/tutoria-lote-computador.png' });
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(300);
    await p.screenshot({ path: process.env.PROFSIS_PRINTS + '/tutoria-lote-celular.png' });
  }

  if (process.env.PROFSIS_PRINTS) {
    const bytes = await p.evaluate(async () => Array.from(new Uint8Array(await window.__ultimoPdfFichasTutoria.arrayBuffer())));
    require('fs').writeFileSync(process.env.PROFSIS_PRINTS + '/fichas-tutoria.pdf', Buffer.from(bytes));
  }

  ok('sem erros na página', erros.length === 0, erros.join(' | '));
  await b.close();
  console.log(falhas.length ? `\n${falhas.length} FALHA(S)` : '\nTudo certo.');
  process.exit(falhas.length ? 1 : 0);
})();
