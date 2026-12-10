// IMPORTAR PLANILHA DE NOTAS (uma aba por turma).
//
// Monta um .xlsx no formato "6A | INGLÊS • FECHAMENTO" (título, Aluno + atividades, Pesos,
// um aluno por linha, coluna de média com fórmula) e confere: cada aba cai na turma certa
// (pelo código e pelos nomes, mesmo com aba fora de ordem e nome de turma escrito diferente
// no EdiProf), atividades criadas no bimestre do título com peso 0,3 -> 30, média ignorada,
// nome com acento/caixa diferente achado, aluno de fora ignorado, atividade já existente
// reaproveitada (nota trocada, sem duplicar) e importar de novo não cria nada.
//
// Precisa da SheetJS local (sem internet): XLSX_LOCAL=/caminho/xlsx.full.min.js
// (padrão /tmp/xl/node_modules/xlsx/dist/xlsx.full.min.js — `npm i xlsx@0.18.5` em /tmp/xl).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');

const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || undefined;
const XLSX_LOCAL = process.env.XLSX_LOCAL || '/tmp/xl/node_modules/xlsx/dist/xlsx.full.min.js';
const XLSX = require(XLSX_LOCAL.replace(/dist\/xlsx\.full\.min\.js$/, ''));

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

function montarArquivo() {
  const wb = XLSX.utils.book_new();
  const aba = (titulo, cab, pesos, alunos) => {
    const ws = XLSX.utils.aoa_to_sheet([[titulo], ['Aluno', ...cab, 'Média 4º bim.'], ['Pesos', ...pesos, null], ...alunos.map(a => [...a, null])]);
    alunos.forEach((a, i) => { ws[XLSX.utils.encode_cell({ r: 3 + i, c: cab.length + 1 })] = { t: 'n', f: 'SUM(B4:C4)', v: 99 }; });
    return ws;
  };
  // aba 6B vem primeiro e com nome "Plan1": tem que achar a turma pelo título/nomes
  XLSX.utils.book_append_sheet(wb, aba('6B  |  INGLÊS  •  FECHAMENTO 2026', ['Saresp', 'Trabalho'], [0.6, 0.4], [
    ['CARLA DIAS', 7, 8], ['DANIEL ROCHA', 5.5, 10] ]), 'Plan1');
  XLSX.utils.book_append_sheet(wb, aba('6A  |  INGLÊS  •  FECHAMENTO 2026', ['Saresp', 'Trabalho', 'Participação'], [0.3, 0.5, 0.2], [
    ['ANA SOUZA', 7.5, 9.38, 10], ['BRUNO LIMA', 0, 10, 10], ['FULANO DE OUTRA ESCOLA', 3, 3, 3], ['JOÃO SEM NOTA', null, null, null] ]), '6A');
  // 7A: turma ligada à lista da escola e nunca aberta (nenhum aluno na base do professor)
  XLSX.utils.book_append_sheet(wb, aba('7A  |  INGLÊS  •  FECHAMENTO 2026', ['Saresp'], [1], [
    ['EVA MOURA', 8], ['FABIO REIS', 6] ]), '7A');
  const f = path.join(os.tmpdir(), 'teste-planilha-notas.xlsx');
  XLSX.writeFile(wb, f);
  return f;
}

(async () => {
  const arquivo = montarArquivo();
  const b = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
  const p = await (await b.newContext()).newPage();
  p.on('dialog', async d => await d.accept());
  await p.route(/cdnjs\.cloudflare\.com\/ajax\/libs\/xlsx\//, r => r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(XLSX_LOCAL, 'utf8') }));
  await p.addInitScript(FAKE);
  await p.goto(URL, { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(1800);

  await p.evaluate(() => {
    window.__salvou = 0;
    persistirDados = async () => { window.__salvou++; };
    data = Object.assign(getInitialData(), {
      turmas: [ { id:10, nome:'6º Ano A', disciplina:'Inglês' }, { id:11, nome:'6º Ano B', disciplina:'Inglês' },
                { id:12, nome:'6º Ano A', disciplina:'Matemática' }, { id:13, nome:'7A', disciplina:'Inglês', masterId:'m7a' } ],
      estudantes: [
        { id:1, id_turma:10, nome_completo:'Ana Souza', status:'Ativo' },
        { id:2, id_turma:10, nome_completo:'Bruno Lima', status:'Ativo' },
        { id:3, id_turma:10, nome_completo:'João Sem Nota', status:'Ativo' },
        { id:4, id_turma:11, nome_completo:'Carla Dias', status:'Ativo' },
        { id:5, id_turma:11, nome_completo:'Daniel Rocha', status:'Ativo' },
        { id:6, id_turma:12, nome_completo:'Ana Souza', status:'Ativo' },
        { id:7, id_turma:12, nome_completo:'Bruno Lima', status:'Ativo' } ],
      // "Trabalho" já existe na 6A, 4º bim, com nota antiga da Ana
      trabalhos: [ { id:900, id_turma:10, titulo:'trabalho', tipo:'comum', peso:10, rubricas:[], bimestre:4 } ],
      notas: [ { id:'n1', id_trabalho:900, id_estudante:1, valor:'5' } ] });
    currentUser = Object.assign({}, currentUser || {}, { uid:'p1', schoolId:'esc1', role:'professor' });
    currentViewMode = 'professor';
    obterDadosGestor = async () => ({ estudantes: [
      { id:'g1', id_turma:'m7a', nome_completo:'Eva Moura', status:'Ativo' },
      { id:'g2', id_turma:'m7a', nome_completo:'Fábio Reis', status:'Ativo' },
      { id:'g3', id_turma:'outra', nome_completo:'Ana Souza', status:'Ativo' } ] });
    abrirModalImportarPlanilhaNotas();
  });
  await p.setInputFiles('#impNotasArquivo', arquivo);
  await p.waitForSelector('#impNotasPrevia select', { timeout: 10000 });
  const previa = await p.evaluate(() => ({
    texto: document.getElementById('impNotasPrevia').innerText,
    turmas: _impNotas.escolhas.map(e => e.turmaId), bim: _impNotas.bimestre }));
  await p.evaluate(() => aplicarImportarPlanilhaNotas());
  const r1 = await p.evaluate(() => JSON.parse(JSON.stringify({ trabalhos: data.trabalhos, notas: data.notas, salvou: window.__salvou, estudantes: data.estudantes })));

  // importar o mesmo arquivo de novo: nada muda
  await p.evaluate(() => abrirModalImportarPlanilhaNotas());
  await p.setInputFiles('#impNotasArquivo', arquivo);
  await p.waitForSelector('#impNotasPrevia select', { timeout: 10000 });
  const botao2 = await p.evaluate(() => document.querySelector('#impNotasPrevia .btn-primary').innerText);
  await p.evaluate(() => aplicarImportarPlanilhaNotas());
  const r2 = await p.evaluate(() => ({ t: data.trabalhos.length, n: data.notas.length }));
  await b.close();

  const tr = (turma, titulo) => r1.trabalhos.find(t => t.id_turma == turma && t.titulo.toLowerCase() === titulo.toLowerCase());
  const nota = (turma, titulo, est) => { const t = tr(turma, titulo); const n = t && r1.notas.find(x => x.id_trabalho == t.id && x.id_estudante == est); return n && n.valor; };
  const ok = [
    ['aba "Plan1" (6B) -> 6º Ano B; aba 6A -> 6º Ano A Inglês (não Matemática)', previa.turmas[0] == 11 && previa.turmas[1] == 10],
    ['bimestre lido do título (4º)', previa.bim === 4],
    ['prévia mostra aluno de fora', /1 nome\(s\) da planilha não estão/.test(previa.texto)],
    ['prévia mostra a nota trocada', /1 trocada/.test(previa.texto)],
    ['coluna de média ignorada', !r1.trabalhos.some(t => /m[eé]dia/i.test(t.titulo))],
    ['atividades novas com peso 0,3 -> 30', tr(10, 'Saresp') && tr(10, 'Saresp').peso === 30 && tr(10, 'Participação').peso === 20 && tr(11, 'Saresp').peso === 60],
    ['criadas no 4º bimestre', tr(10, 'Saresp').bimestre === 4 && tr(11, 'Trabalho').bimestre === 4],
    ['"Trabalho" existente reaproveitado (sem duplicar) e peso atualizado', r1.trabalhos.filter(t => t.id_turma == 10 && /trabalho/i.test(t.titulo)).length === 1 && tr(10, 'trabalho').id === 900 && tr(10, 'trabalho').peso === 50],
    ['nota antiga trocada pela da planilha (9,38)', nota(10, 'trabalho', 1) === '9,38' && r1.notas.filter(n => n.id_trabalho == 900 && n.id_estudante == 1).length === 1],
    ['zero lançado', nota(10, 'Saresp', 2) === '0'],
    ['notas da 6B', nota(11, 'Saresp', 4) === '7' && nota(11, 'Saresp', 5) === '5,5' && nota(11, 'Trabalho', 5) === '10'],
    ['aluno sem nota na planilha fica sem nota', nota(10, 'Saresp', 3) === undefined],
    ['turma de Matemática intocada', !r1.trabalhos.some(t => t.id_turma == 12)],
    ['turma da lista da escola nunca aberta: alunos achados pela gestão', previa.turmas[2] == 13 && nota(13, 'Saresp', 'g1') === '8' && nota(13, 'Saresp', 'g2') === '6'],
    ['esses alunos entram na base do professor', r1.estudantes.filter(e => e.id_turma == 13).length === 2 && !r1.estudantes.some(e => e._daGestao)],
    ['gravou na nuvem (persistirDados)', r1.salvou >= 1],
    ['reimportar: botão mostra 0 notas e nada duplica', /Lançar 0 nota/.test(botao2) && r2.t === r1.trabalhos.length && r2.n === r1.notas.length],
  ];
  let falhou = 0;
  ok.forEach(([n, v]) => { console.log((v ? 'OK   ' : 'FALHA') + ' ' + n); if (!v) falhou++; });
  if (falhou) { console.log(JSON.stringify(previa, null, 1)); console.log(JSON.stringify(r1.trabalhos, null, 1)); }
  process.exit(falhou ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
