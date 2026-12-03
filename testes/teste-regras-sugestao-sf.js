// REGRAS DA SUGESTÃO DE NOTAS (aba Trabalhos → 💡 Sugestão → ⚙ Ajustar regras).
//
// O professor escolhe quantas notas, o arredondamento, o tipo de nota (inteira, meio
// ponto, uma casa), a nota mínima e a máxima, e a coluna de cada atividade. Cobre: sem
// configuração vale o padrão de sempre; salvar pela janela grava em
// data.configNotasSalaFuturo (camada da nuvem, sem dado de estudante) e redesenha;
// colunas escolhidas; "Voltar ao padrão"; e uma varredura de configurações ao acaso.
// Uso: python3 -m http.server 8877 --bind 127.0.0.1  (na raiz) e depois
//      PROFSIS_CHROMIUM=/opt/pw-browsers/chromium NODE_PATH=$(npm root -g) node testes/teste-regras-sugestao-sf.js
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

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  const p = await ctx.newPage();
  p.on('dialog', async d => await d.accept());
  await p.route(/gstatic\.com/, r => r.abort());
  await p.addInitScript(FAKE);
  await p.goto(URL, { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(1800);

  await p.evaluate(() => {
    window.__gravacoes = 0;
    persistirDados = async () => { window.__gravacoes++; };
    data = Object.assign(getInitialData(), {
      turmas: [ { id:500, nome:'1A', disciplina:'Matematica' } ],
      configBimestres: [1,2,3,4].map(n => ({ bim:n, inicio:'2026-0'+(n*2-1)+'-01', fim:'2026-0'+(n*2)+'-28' })),
      estudantes: [ { id:1, id_turma:500, nome_completo:'Ana Paula', status:'Ativo' },
                    { id:2, id_turma:500, nome_completo:'Bruno Silva', status:'Ativo' } ],
      trabalhos: ['Prova','Pesquisa','Caderno','Seminário','Simulado'].map((nome, k) => ({ id:11+k, id_turma:500, titulo:nome, tipo:'comum', peso: k===4 ? 20 : 10, rubricas:[], bimestre:1 })),
      notas: [ ['8,5',7,6,9,5.5], ['3',4,'2,5',6,4] ]
        .flatMap((vs, ei) => vs.map((v, k) => ({ id:'n'+ei+k, id_trabalho:11+k, id_estudante:ei+1, valor:String(v) }))) });
    turmaAtual = 500;
    currentBimestreTrabalhos = 1;
    mostrarSugestaoSalaFuturo = true;
    // mostra a aba (fica escondida fora da tela da turma)
    document.getElementById('appContainer') && (document.getElementById('appContainer').style.display = 'block');
    renderTrabalhos();
    for (let el = document.getElementById('tabTrabalhos'); el && el !== document.body; el = el.parentElement) el.style.display = 'block';
  });

  const tabela = () => p.evaluate(() => ({
    cab: [...document.querySelectorAll('#painelSugestaoSalaFuturo thead th')].map(th => th.querySelector('span') ? th.querySelector('span').textContent : th.childNodes[0].textContent.trim()),
    linhas: [...document.querySelectorAll('#painelSugestaoSalaFuturo tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent.trim())),
    rotulo: document.getElementById('chaveSugestaoSalaFuturo').parentElement.textContent.trim(),
    frase: document.querySelector('#painelSugestaoSalaFuturo p').textContent
  }));
  const r = {};
  r.padrao = await tabela();

  // Abre a janela e escolhe: 4 notas, meio ponto, mais próximo, de 1 a 10, eu escolho as colunas
  await p.click('#btnRegrasSalaFuturo');
  r.janelaAberta = await p.isVisible('#cfgSfColunas');
  r.listaEscondidaAntes = !(await p.isVisible('#cfgSfListaAtividades'));
  await p.selectOption('#cfgSfColunas', '4');
  await p.selectOption('#cfgSfArredondar', 'proximo');
  await p.selectOption('#cfgSfPasso', '0.5');
  await p.fill('#cfgSfMinimo', '1');
  await p.selectOption('#cfgSfDivisao', 'escolher');
  r.qtdSelects = await p.locator('.cfgSfColunaAtividade').count();
  r.opcoesSelect = await p.locator('.cfgSfColunaAtividade').first().locator('option').count();
  // Prova → coluna 4, Simulado → coluna 1; as outras ficam automáticas
  await p.selectOption('.cfgSfColunaAtividade[data-id="11"]', '3');
  await p.selectOption('.cfgSfColunaAtividade[data-id="15"]', '0');
  // mudar o número de colunas e voltar não perde o que foi escolhido
  await p.selectOption('#cfgSfColunas', '5');
  await p.selectOption('#cfgSfColunas', '4');
  r.escolhaMantida = await p.inputValue('.cfgSfColunaAtividade[data-id="11"]');
  if (FOTOS) await p.locator('#modalNovoTrabalho .modal-content').screenshot({ path: FOTOS + '/regras-janela.png' });
  await p.click('#btnSalvarRegrasSalaFuturo');
  await p.waitForTimeout(100);

  r.depois = await p.evaluate(() => ({
    cfg: data.configNotasSalaFuturo,
    colunas: data.trabalhos.map(t => t.colunaSalaFuturo),
    gravou: window.__gravacoes,
    naNuvem: dividirDados(data).nuvem.configNotasSalaFuturo,
    pessoalTem: 'configNotasSalaFuturo' in dividirDados(data).local,
    janelaFechada: !document.getElementById('modalNovoTrabalho').classList.contains('active'),
    copiaCol1: textoNotasSugestaoSalaFuturo(0),
    copiaMedia: textoNotasSugestaoSalaFuturo('media')
  }));
  r.tabelaNova = await tabela();
  if (FOTOS) await p.locator('#painelSugestaoSalaFuturo').screenshot({ path: FOTOS + '/regras-tabela.png' });

  // Nota mínima maior que a máxima: não salva e avisa
  await p.click('#btnRegrasSalaFuturo');
  await p.fill('#cfgSfMinimo', '8'); await p.fill('#cfgSfMaximo', '6');
  await p.click('#btnSalvarRegrasSalaFuturo');
  r.erroFaixa = await p.isVisible('#cfgSfErro');
  r.cfgIntacta = await p.evaluate(() => data.configNotasSalaFuturo.minimo === 1 && data.configNotasSalaFuturo.maximo === 10);
  // Voltar ao padrão
  await p.click('text=Voltar ao padrão');
  await p.waitForTimeout(100);
  r.voltou = await p.evaluate(() => data.configNotasSalaFuturo === undefined);
  r.tabelaVolta = await tabela();

  // Salvar sem mexer em nada não cria configuração
  await p.click('#btnRegrasSalaFuturo');
  await p.click('#btnSalvarRegrasSalaFuturo');
  r.semMexer = await p.evaluate(() => data.configNotasSalaFuturo === undefined);

  // Varredura: configurações ao acaso. A média das notas = média arredondada do jeito escolhido,
  // todas dentro da faixa e múltiplas do passo.
  r.varredura = await p.evaluate(() => {
    let falhas = [], casos = 0;
    const modos = ['cima','proximo','baixo'], passos = [1, 0.5, 0.1];
    for (let i = 0; i < 3000; i++) {
      const cfg = { colunas: 1 + Math.floor(Math.random()*6), arredondar: modos[i%3], passo: passos[Math.floor(Math.random()*3)],
                    minimo: [0,0,1,2][i%4], maximo: [10,10,10,9][Math.floor(i/4)%4] };
      const n = 1 + Math.floor(Math.random()*8);
      const its = Array.from({ length:n }, () => ({ valor: Math.round(Math.random()*100)/10, peso: 1 + Math.floor(Math.random()*10) }));
      const x = sugerirNotasSalaFuturo(its, cfg); casos++;
      const c = configNotasSalaFuturo(cfg), pp = c.passo;
      const u = v => Math.round(v / pp);
      const esperado = Math.min(Math.floor(c.maximo/pp+1e-9), Math.max(Math.ceil(c.minimo/pp-1e-9), arredondarNotaSF(x.media / pp, c.arredondar)));
      const ruim = x.notas.length !== c.colunas
        || x.notas.some(v => v < c.minimo - 1e-9 || v > c.maximo + 1e-9 || Math.abs(v/pp - u(v)) > 1e-6)
        || x.notas.reduce((a,v)=>a+u(v),0) !== u(x.alvo) * c.colunas
        || u(x.alvo) !== esperado;
      if (ruim && falhas.length < 3) falhas.push({ cfg, its, x });
      if (ruim) falhas.n = (falhas.n||0)+1;
    }
    // padrão explícito = sem configuração (mesmos números)
    let difPadrao = 0;
    for (let i = 0; i < 500; i++) {
      const its = Array.from({ length: 1 + (i%7) }, () => ({ valor: Math.round(Math.random()*100)/10, peso: 1 + Math.floor(Math.random()*10) }));
      if (JSON.stringify(sugerirNotasSalaFuturo(its)) !== JSON.stringify(sugerirNotasSalaFuturo(its, CONFIG_NOTAS_SF_PADRAO))) difPadrao++;
    }
    // configuração estragada volta ao padrão
    const estragada = configNotasSalaFuturo({ colunas: 99, arredondar: 'x', passo: 3, minimo: -1, maximo: 50, divisao: 'y' });
    return { casos, falhas: falhas.n || 0, exemplos: falhas, difPadrao, estragadaPadrao: configNotasSalaFuturoEhPadrao(estragada) };
  });
  await b.close();

  const ok = [];
  const chk = (c, m) => { ok.push(c); console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); };
  chk(r.padrao.cab.length === 6 && r.padrao.rotulo.includes('(3 atividades)'), 'sem configuração: 3 colunas, como sempre ' + JSON.stringify(r.padrao.cab));
  chk(r.padrao.frase.startsWith('Três notas inteiras cuja média é a média do bimestre arredondada para cima.'), 'texto de sempre no padrão');
  const ana0 = r.padrao.linhas.find(l => l[0] === 'Ana Paula');
  chk(ana0 && ana0[5] === '7', 'padrão: Ana com Média SF 7 ' + JSON.stringify(ana0));
  chk(r.janelaAberta && r.listaEscondidaAntes, '⚙ Ajustar regras abre a janela; lista de atividades só aparece em "Eu escolho"');
  chk(r.qtdSelects === 5 && r.opcoesSelect === 5, 'uma escolha de coluna por atividade (Automática + 4 colunas)');
  chk(r.escolhaMantida === '3', 'mudar o número de colunas não perde a coluna escolhida');
  chk(JSON.stringify(r.depois.cfg) === JSON.stringify({ colunas:4, arredondar:'proximo', passo:0.5, minimo:1, maximo:10, divisao:'escolher' }), 'configuração salva ' + JSON.stringify(r.depois.cfg));
  chk(JSON.stringify(r.depois.colunas) === '[3,null,null,null,0]'.replace(/null/g, 'undefined') || JSON.stringify(r.depois.colunas) === '[3,null,null,null,0]', 'coluna escolhida gravada na atividade ' + JSON.stringify(r.depois.colunas));
  chk(r.depois.gravou >= 1 && r.depois.janelaFechada, 'salvar grava e fecha a janela');
  chk(r.depois.naNuvem && !r.depois.pessoalTem, 'configuração vai no documento em claro (não é dado de estudante)');
  // colunas: Simulado | (auto) | (auto) | Prova ; as automáticas vão, na ordem, para as colunas livres
  chk(JSON.stringify(r.tabelaNova.cab.slice(1, 5)) === JSON.stringify(['Simulado', 'Pesquisa + Caderno', 'Seminário', 'Prova']), 'colunas seguem a escolha ' + JSON.stringify(r.tabelaNova.cab));
  chk(r.tabelaNova.rotulo.includes('(4 atividades)') && r.tabelaNova.frase.startsWith('Quatro notas com meio ponto entre 1 e 10 cuja média é a média do bimestre arredondada para o mais próximo.'), 'rótulo e texto seguem as regras: ' + r.tabelaNova.frase.slice(0, 110));
  // Ana: 415/60 = 6,92 → mais próximo de meio em meio = 7 ; Bruno 3,92 → 4
  const ana = r.tabelaNova.linhas.find(l => l[0] === 'Ana Paula');
  const soma = l => l.slice(1, 5).reduce((a, v) => a + parseFloat(v.replace(',', '.')), 0);
  chk(ana && ana[6] === '7' && Math.abs(soma(ana) - 28) < 1e-9, 'Ana: 4 notas somam 28 (média 7) ' + JSON.stringify(ana));
  chk(r.depois.copiaMedia === '7\n4', 'copiar Média SF ' + JSON.stringify(r.depois.copiaMedia));
  chk(r.depois.copiaCol1.split('\n').length === 2 && !r.depois.copiaCol1.includes('.'), 'copiar coluna usa vírgula ' + JSON.stringify(r.depois.copiaCol1));
  chk(r.erroFaixa && r.cfgIntacta, 'mínima maior que a máxima: avisa e não salva');
  chk(r.voltou && r.tabelaVolta.cab.length === 6 && JSON.stringify(r.tabelaVolta.linhas) === JSON.stringify(r.padrao.linhas), 'Voltar ao padrão devolve a tabela de antes');
  chk(r.semMexer, 'salvar sem mexer não cria configuração');
  chk(r.varredura.falhas === 0, `varredura de ${r.varredura.casos} configurações ao acaso ` + JSON.stringify(r.varredura.exemplos).slice(0, 300));
  chk(r.varredura.difPadrao === 0, 'padrão explícito dá os mesmos números que sem configuração');
  chk(r.varredura.estragadaPadrao, 'configuração estragada volta ao padrão');
  process.exit(ok.every(Boolean) ? 0 : 1);
})();
