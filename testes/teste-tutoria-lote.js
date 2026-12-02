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
  await p.route(/gstatic\.com|googleapis\.com|accounts\.google\.com|jsdelivr|cdnjs/, r => r.abort());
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
      agendamentos: [ { id:1, data:'2026-11-12', inicio:'10:00', fim:'10:20', tutoradoId:3 } ],
      horariosAulas: [],
      // evento da gestão na agenda
      eventosEscola: [ { id:'ev1', data:'2026-11-04', titulo:'Tutoria coletiva - Eleição de líderes', descricao:'Conversa com os tutorados sobre a eleição de líderes de turma.' },
                       { id:'ev2', data:'2026-11-03', titulo:'Reunião de pais', descricao:'' } ]
    });
    getTodayString = () => '2026-11-13';
    const store = {
      'app_data/app_data_school_77_gestor': { configBimestres: [ { bim:4, inicio:'2026-11-02', fim:'2026-12-20' } ],
         gradeHoraria: [ { id:'g1', diaSemana:4, inicio:'10:00', fim:'10:50', tipo:'tutoria' } ],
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
  ok('dias de tutoria vêm da grade (quinta)', r2.dias.join() === '4', r2.dias.join());
  const col = r2.itens.filter(i => i.tipo === 'coletivo');
  ok('coletivas nos dias que o sistema indica: agenda (04), mesmo tema p/ 3 (06), coletiva dos colegas (10)', col.map(i => i.data).join() === '2026-11-04,2026-11-06,2026-11-10', JSON.stringify(col.map(i => i.data)));
  const c10 = col.find(i => i.data === '2026-11-10');
  ok('coletiva só para quem ainda não tem registro no dia', c10 && c10.ids.join() === '1,2');
  ok('Manuela marcada como ausente na coletiva (falta na chamada)', c10 && c10.faltas.join() === '1');
  ok('dia 09 (mesmo tema só para 2) não virou coletiva; reunião de pais também não', !col.some(i => i.data === '2026-11-09' || i.data === '2026-11-03'));
  const ind = r2.itens.filter(i => i.tipo === 'individual');
  ok('individuais nas quintas (05 e 12/11), 2 por dia', ind.length === 4 && ind.every(i => i.data === '2026-11-05' || i.data === '2026-11-12'), JSON.stringify(ind.map(i => i.data + ':' + i.ids)));
  ok('no dia 12 a agendada (Carla) vem primeiro', ind.filter(i => i.data === '2026-11-12')[0].ids[0] === 3);
  const bruno12 = ind.find(i => i.data === '2026-11-12' && i.ids[0] === 2);
  ok('Bruno faltou no dia 12 (chamada de colega)', !bruno12 || bruno12.faltas.join() === '2', JSON.stringify(bruno12));
  ok('lista com cartões editáveis', r2.cards === r2.itens.length);
  ok('a IA escreveu os textos (automático)', r2.itens.every(i => /^Tema IA/.test(i.tema)) && /A IA escreveu/.test(r2.aviso), r2.aviso);

  // ===== 3. pedido à IA =====
  const prompt = await p.evaluate(() => window.__prompts.join('\n'));
  ok('pedido sem nomes de estudantes', !/Manuela|Veronez|Bruno|Lima|Carla|Joana|Prado/.test(prompt), prompt.slice(0, 1500));
  ok('pedido traz o que os colegas registraram na coletiva', prompt.indexOf('"Projeto de vida": Dinâmica sobre metas com um(a) estudante e a turma.') !== -1);
  ok('pedido traz a ocorrência (sem repetir a do recorte da escola)', (prompt.match(/05\/11 \(disciplinar\)/g) || []).length >= 1
     && prompt.indexOf('um(a) estudante discutiu com um(a) estudante no intervalo') !== -1, prompt);
  ok('pedido traz projeto de vida', prompt.indexOf('projeto de vida: Quer ser veterinária') !== -1);

  // ===== 4. sem IA: textos prontos =====
  const r4 = await p.evaluate(() => {
    const itens = _tl.itens.map(i => Object.assign({}, i, { tema: '', resumo: '' }));
    tlTextosPadrao(itens, { anon: _tl.anon, ocorrenciasDe: _tl.ocorrenciasDe });
    return itens.map(i => ({ tipo: i.tipo, tema: i.tema, resumo: i.resumo, ids: i.tutoradoIds, data: i.data }));
  });
  ok('sem IA, a coletiva usa o tema mais registrado pelos colegas', r4.find(i => i.data === '2026-11-10').tema === 'Projeto de vida');
  ok('sem IA, coletiva lançada uma a uma usa o tema do colega', r4.find(i => i.data === '2026-11-06').tema === 'Semana de provas');
  ok('sem IA, coletiva da agenda usa o título/descrição do evento', r4.find(i => i.data === '2026-11-04').tema === 'Eleição de líderes' && /eleição de líderes/.test(r4.find(i => i.data === '2026-11-04').resumo), JSON.stringify(r4.find(i => i.data === '2026-11-04')));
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
  ok('salvou 11 registros (3+3+2 das coletivas + 3 individuais)', r5.regs.length === 11, JSON.stringify(r5.regs));
  const ausente = r5.regs.find(e => e.tutoradoId === 1 && e.data === '2026-11-10');
  ok('Manuela: registro de ausência na coletiva', ausente && ausente.faltou === true && ausente.coletiva === true && /ausente/.test(ausente.resumo));
  const presente = r5.regs.find(e => e.tutoradoId === 2 && e.data === '2026-11-10');
  ok('Bruno: registro coletivo com o texto da IA', presente && !presente.faltou && presente.coletiva && /^Resumo IA/.test(presente.resumo));
  ok('ids numéricos e únicos', r5.regs.every(e => typeof e.id === 'number') && new Set(r5.regs.map(e => e.id)).size === 11);
  ok('espelhado no histórico da escola (com faltou)', r5.shared.length === 12 && r5.shared.some(h => h.faltou));
  ok('registro antigo não foi mexido', (await p.evaluate(() => data.encontros.find(e => e.id === 77).tema)) === 'Já feito');

  // ===== 6. desfazer =====
  const r6 = await p.evaluate(async () => {
    await abrirTutoriaLote();
    const vis = document.getElementById('tlBtnDesfazer').style.display !== 'none';
    await tlDesfazerUltimoLote();
    return { vis, restam: data.encontros.length, shared: window.__store['app_data/app_data_school_77_tutoria'].historico.filter(h => h.autorUid === 'p1').length };
  });
  ok('"Desfazer último lote" aparece e apaga só o lote', r6.vis && r6.restam === 1 && r6.shared === 1, JSON.stringify(r6));

  if (process.env.PROFSIS_PRINTS) {
    await p.evaluate(async () => { closeModal('modalTutoriaLote'); await abrirTutoriaLote(); await tlMontar(); });
    await p.waitForTimeout(400);
    await p.screenshot({ path: process.env.PROFSIS_PRINTS + '/tutoria-lote-computador.png' });
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(300);
    await p.screenshot({ path: process.env.PROFSIS_PRINTS + '/tutoria-lote-celular.png' });
  }

  ok('sem erros na página', erros.length === 0, erros.join(' | '));
  await b.close();
  console.log(falhas.length ? `\n${falhas.length} FALHA(S)` : '\nTudo certo.');
  process.exit(falhas.length ? 1 : 0);
})();
