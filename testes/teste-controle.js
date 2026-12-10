// PÁGINA CONTROLE (controle.js): relatórios e macros do robô da Sala do Futuro.
//
// Ponte do app simulada. Cobre: o botão "Controle" só aparece com a chave 🤖; a data marcada
// dispara a checagem sozinha (uma leitura por turma, sem aviso por turma); terminadas as
// leituras, o robô recebe o cadastro só das colunas que faltam; ao fim, a página mostra o que
// falta lançar com 📋 Copiar e o ícone de digitar, e a coluna sem nota vazia aparece lançada.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');

const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium';
const FAKE_SRC = fs.readFileSync(path.join(__dirname, 'teste-robo-notas-sf.js'), 'utf8').match(/const FAKE = (\(\) => \{[\s\S]*?\n\};)/)[1].replace(/;$/, '');

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await b.newPage();
  const dialogos = [];
  p.on('dialog', async d => { dialogos.push(d.message()); await d.accept(); });
  p.on('pageerror', e => console.log('ERRO NA PÁGINA:', e.message));
  await p.addInitScript(`(${FAKE_SRC})()`);
  await p.goto(URL, { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(1800);

  const r = await p.evaluate(async () => {
    persistirDados = async () => {};
    window.dadosCarregados = true;
    const hoje = getTodayString();
    data = Object.assign(getInitialData(), {
      turmas: [ { id:500, nome:'8º C', disciplina:'EMA' }, { id:600, nome:'9º A', disciplina:'MAT' }, { id:700, nome:'Eletiva X', tipo:'eletiva' },
                { id:800, nome:'1º B', disciplina:'GESTAO' } ],
      configBimestres: [{ bim:4, inicio:'2026-01-01', fim:'2030-12-31' }],
      estudantes: [ { id:1, id_turma:500, nome_completo:'Ana Souza', status:'Ativo' }, { id:2, id_turma:500, nome_completo:'Bruno Lima', status:'Ativo' },
                    { id:3, id_turma:600, nome_completo:'Carla Dias', status:'Ativo' } ],
      trabalhos: [ { id:11, id_turma:500, titulo:'Prova', tipo:'comum', peso:10, rubricas:[], bimestre:4 },
                   { id:12, id_turma:500, titulo:'Caderno', tipo:'comum', peso:10, rubricas:[], bimestre:4 },
                   { id:21, id_turma:600, titulo:'Seminario', tipo:'comum', peso:10, rubricas:[], bimestre:4 } ],
      notas: [ { id:'a', id_trabalho:11, id_estudante:1, valor:'8' }, { id:'b', id_trabalho:12, id_estudante:1, valor:'6' },
               { id:'c', id_trabalho:11, id_estudante:2, valor:'5' }, { id:'d', id_trabalho:21, id_estudante:3, valor:'9' } ],
      configNotasSalaFuturo: { colunas: 2 },
      controleAgenda: { checagemNotas: { datas: [hoje], feitas: {}, bimestre: 'auto', fora: ['800'] } } });
    // 9º A tem uma coluna só
    const out = {};
    currentUser = { uid:'p1', roboSalaFuturo:false };
    out.semChave = botaoNavControleHtml() === '';
    currentUser.roboSalaFuturo = true;
    renderProfessorPanel();
    out.botaoMenu = !!document.querySelector('nav button[onclick*="controle"]');

    await verificarAgendaControle();
    out.leituras = window.__pedidos.filter(x => x.tipo === 'ler').map(x => x.tipo + ':' + x.turmaId + ':' + x.bimestre + ':' + !!x.controle);
    out.pedMedias = window.__pedidos.filter(x => x.tipo === 'media').map(x => x.turmaId).join(',');
    out.feita = !!data.controleAgenda.checagemNotas.feitas[hoje];
    showScreen('controle');
    out.lendo = /lendo as notas: 0 de 2/.test(document.getElementById('controle').innerText);

    // Robô termina as leituras. 8º C: "Prova" está lá com nota só da Ana; "Caderno" não está.
    // 9º A: "Seminario" está lá e todos têm nota.
    const [l500, l600] = window.__pedidos.filter(x => x.tipo === 'ler');
    const [m500, m600] = window.__pedidos.filter(x => x.tipo === 'media'); window.__pedidos = [];
    // Média no Fechamento: 8º C com as duas; 9º A sem a da Carla.
    window.__resultados[m500.id] = { ok:true, pedido:m500, media: { alunos:[ { nome:'ANA SOUZA', media:8, ativo:true }, { nome:'BRUNO LIMA', media:5, ativo:true }, { nome:'FULANO DE OUTRA', media:null, ativo:true } ] } };
    window.__resultados[m600.id] = { ok:true, pedido:m600, media: { alunos:[ { nome:'CARLA DIAS', media:null, ativo:true } ] } };
    window.__resultados[l500.id] = { ok:true, pedido:l500, tabela: { colunas:[ { nome:'Tarefa SP', peso:20 }, { nome:'Prova', peso:40 } ],
      alunos:[ { nome:'ANA SOUZA', notas:[7, 8] }, { nome:'BRUNO LIMA', notas:[6, null] } ] } };
    window.__resultados[l600.id] = { ok:true, pedido:l600, tabela: { colunas:[ { nome:'Seminario', peso:100 } ], alunos:[ { nome:'CARLA DIAS', notas:[9] } ] } };
    await verificarResultadosNotasSF();
    out.cadastro = window.__pedidos.map(x => x.tipo + ':' + x.turmaId + ':' + x.atividades.map(a => a.nome + '=' + a.peso).join(','));
    out.idsColunas = window.__pedidos[0] && window.__pedidos[0].idsColunas;

    // Robô cadastra "Caderno"
    const cad = window.__pedidos[0]; window.__pedidos = [];
    if (cad) window.__resultados[cad.id] = { ok:true, soCadastro:true, pedido:cad };
    await verificarResultadosNotasSF();
    out.fim = !!(data.controleRodada && data.controleRodada.fim);
    const tela = document.getElementById('controle');
    out.texto = tela.innerText;
    out.copiar = tela.querySelectorAll('button[onclick^="copiarColunaControle"]').length;
    out.digitar = tela.querySelectorAll('button[onclick^="digitarColunaControle"]').length;
    out.s500 = situacaoNotasTurma(500, 4).colunas.map(c => c.nome + ':' + c.cadastrada + ':' + c.lancada + ':' + c.faltando);
    out.s600 = situacaoNotasTurma(600, 4).colunas.map(c => c.nome + ':' + c.cadastrada + ':' + c.lancada);
    out.eletivaFora = !/Eletiva X/.test(out.texto);
    out.desmarcada = /1º B GESTAO\s*Fora da checagem/.test(out.texto) && !tela.querySelector('input[onchange*=\'"800"\']').checked;
    await alternarTurmaChecagem('800', true);
    out.remarcada = turmasChecadas().some(t => t.id === 800) && data.controleAgenda.checagemNotas.fora.length === 0;

    // ícone de digitar: abre o Lançar Nota da turma certa sem mexer na turma aberta
    turmaAtual = 999; currentBimestreTrabalhos = 1;
    const bt = tela.querySelector('button[onclick^="digitarColunaControle"]');
    if (bt) bt.click();
    out.cola = window.__cola && (window.__cola.turmaNome + '|' + window.__cola.atividade + '|' + window.__cola.bimestre);
    out.contextoVoltou = turmaAtual === 999 && currentBimestreTrabalhos === 1;

    // "já lancei" marca a coluna
    await marcarColunaLancadaControle(500, 4, 0, true);
    out.manual = situacaoNotasTurma(500, 4).colunas[0].lancada;
    // "lançar de novo": tira o lançada (manual e o da leitura antiga) e volta Copiar/⧉
    window.confirm = () => true;
    await relancarColunaControle(600, 4, 0);
    const s6 = situacaoNotasTurma(600, 4).colunas[0];
    out.relancar = !s6.lancada && s6.reaberta && /lançar de novo/.test(document.getElementById('controle').innerText)
      && document.querySelectorAll('button[onclick^="digitarColunaControle(&quot;600"], button[onclick^=\'digitarColunaControle("600"\']').length === 1;
    data.mediasSalaFuturo['600_4'].em = Date.now() + 1000;
    out.leituraNovaVolta = situacaoNotasTurma(600, 4).colunas[0].lancada;
    // a data não dispara de novo
    window.__pedidos = [];
    await verificarAgendaControle();
    out.naoRepete = window.__pedidos.length === 0;
    // Sincronia entre aparelhos: o andamento e o relatório vão na nuvem; a leitura da Sala do
    // Futuro (pessoal) junta turma por turma e vale a mais nova.
    out.naNuvem = ['controleAgenda', 'controleRodada', 'controlePente', 'notasSFCadastradas', 'notasSFEnviadas'].every(k => CAMPOS_NUVEM.includes(k));
    const alvo = { mediasSalaFuturo: { '500_4': { em: 10 }, '600_4': { em: 50 } } };
    unirCamadaPessoal(alvo, { mediasSalaFuturo: { '500_4': { em: 20 }, '600_4': { em: 40 }, '700_4': { em: 1 } } });
    out.medias = JSON.stringify(alvo.mediasSalaFuturo);

    // Nome errado na Sala do Futuro: o robô cadastrou "Pesquisa" antes de a atividade daqui
    // virar "Seminario". A conferência mostra os dois nomes e pede ao robô para corrigir lá.
    data.notasSFEnviadas['600_4'] = ['Pesquisa'];
    data.notasSFCadastradas['600_4'] = ['Pesquisa'];
    window.__pedidos = [];
    await iniciarChecagemNotas('turma', ['600']);
    const l6 = window.__pedidos.find(x => x.tipo === 'ler'); const m6 = window.__pedidos.find(x => x.tipo === 'media'); window.__pedidos = [];
    window.__resultados[m6.id] = { ok:true, pedido:m6, media: { alunos:[ { nome:'CARLA DIAS', media:null, ativo:true } ] } };
    window.__resultados[l6.id] = { ok:true, pedido:l6, tabela: { colunas:[ { nome:'Pesquisa', peso:100 } ], alunos:[ { nome:'CARLA DIAS', notas:[9] } ] } };
    await verificarResultadosNotasSF();
    const sErr = situacaoNotasTurma(600, 4).colunas[0];
    out.nomeErrado = sErr.nome + '|' + sErr.nomeNaSF + '|' + sErr.cadastrada + '|' + /na SF está "Pesquisa"/.test(document.getElementById('controle').innerText);
    out.pedRen = window.__pedidos.map(x => x.tipo + ':' + JSON.stringify(x.renomear || x.atividades.map(a => a.nome)));
    const pr = window.__pedidos[0]; window.__pedidos = [];
    if (pr) window.__resultados[pr.id] = { ok:true, pedido:pr, renomeadas:[{ i:0, de:'Pesquisa', para:'Seminario' }], naoAchadas:[], jaCertas:[],
      tabela: { colunas:[ { nome:'Seminario', peso:100 } ], alunos:[ { nome:'CARLA DIAS', notas:[9] } ] } };
    await verificarResultadosNotasSF();
    const sOk = situacaoNotasTurma(600, 4).colunas[0];
    out.renomeado = sOk.nome + '|' + sOk.nomeNaSF + '|' + sOk.lancada + '|' + data.notasSFEnviadas['600_4'][0] + '|' + data.notasSFCadastradas['600_4'].join(',')
      + '|' + !!data.controleRodada.fim + '|' + /Nome corrigido na SF: "Pesquisa" → "Seminario"/.test(document.getElementById('controle').innerText)
      + '|' + data.trabalhos.filter(t => t.id_turma === 600).length;

    // Modo "atividades como foram criadas" (sem sugestão): uma coluna por atividade, com o nome,
    // a nota daqui (vazia fica vazia) e o peso proporcional ao daqui.
    data.trabalhos.find(t => t.id === 12).peso = 30;
    showScreen('controle');
    const selModo = [...document.querySelectorAll('#controle select')].find(x => /mudarModoNotasSF/.test(x.getAttribute('onchange') || ''));
    selModo.value = 'cada'; selModo.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 300));
    out.seletorControle = [...document.querySelectorAll('#controle select')].find(x => /mudarModoNotasSF/.test(x.getAttribute('onchange') || '')).value;
    out.modoCfg = data.configNotasSalaFuturo && data.configNotasSalaFuturo.divisao;
    const s5 = situacaoNotasTurma(500, 4).colunas.map(c => c.nome + ':' + c.cadastrada);
    out.cada = s5.join(',');
    out.notasBruno = comTurmaControle(500, 4, () => JSON.stringify(sugestaoSalaFuturoDoEstudante(data.estudantes[1], trabalhosPlanilhaTrabalhos()).notas));
    out.copia = comTurmaControle(500, 4, () => textoNotasSugestaoSalaFuturo(1));
    out.renomeiaNoModo = comTurmaControle(500, 4, () => renomeacoesSF(500, 4, gruposTrabalhosSalaFuturo(trabalhosPlanilhaTrabalhos())).length);
    data.mediasSalaFuturo['500_4'] = { em: Date.now(), colunas: [ { nome:'Tarefa SP', peso:20 } ] };
    data.notasSFCadastradas['500_4'] = [];
    const xc = _pedidoCadastroControle(data.turmas[0], 4, 'rx');
    out.cadCada = xc && xc.pedido.atividades.map(a => a.nome + '=' + a.peso).join(',') + '|' + xc.pedido.pesoProporcional + '|' + JSON.stringify(xc.pedido.atividades[1].notas.map(n => n.nota))
      + '|' + JSON.stringify(data.notasSFEnviadas['500_4_cada']);
    await mudarModoNotasSF('sugestao');
    out.volta = !data.configNotasSalaFuturo || data.configNotasSalaFuturo.divisao !== 'cada';

    // Fechamento calculado: a leitura vê a coluna de média (med.Nota) da Sala do Futuro.
    importarNotasSalaFuturo({ turmaId: '600', bimestre: 4 }, { colunas: [ { nome: 'Seminario', peso: 100 } ], alunos: [ { nome: 'CARLA DIAS', notas: [9], media: null } ],
      fechamento: { coluna: false, comMedia: 0, total: 1 } });
    showScreen('controle');
    const s6f = situacaoNotasTurma(600, 4);
    const linha600 = [...document.querySelectorAll('#controle tr')].find(tr => /9º A/.test(tr.innerText));
    out.fechFalta = s6f.fechamento.feito + '|' + /Fechamento calculado\s*✍️ falta calcular/.test(linha600.innerText) + '|' + !!linha600.querySelector('button[onclick^="abrirFechamentoControle"]');
    window.__cola = null;
    linha600.querySelector('button[onclick^="abrirFechamentoControle"]').click();
    await new Promise(r => setTimeout(r, 1500));
    out.colaFech = window.__cola && (window.__cola.atividade + '|' + window.__cola.turmaNome + '|' + JSON.stringify(window.__cola.itens.map(i => i.nome + '=' + i.nota)));
    importarNotasSalaFuturo({ turmaId: '600', bimestre: 4 }, { colunas: [ { nome: 'Seminario', peso: 100 } ], alunos: [ { nome: 'CARLA DIAS', notas: [9], media: 9.4 } ],
      fechamento: { coluna: true, comMedia: 1, total: 1 } });
    rerenderControle();
    const f2 = situacaoNotasTurma(600, 4).fechamento;
    out.fechFeito = f2.feito + '|' + f2.lido.naoInteiras + '|' + /✓ calculado · ⚠ 1 sem arredondar/.test(document.getElementById('controle').innerText);
    await marcarFechamentoControle(500, 4, true);
    out.fechManual = situacaoNotasTurma(500, 4).fechamento.feito && !!data.controleAgenda.checagemNotas.fechamentoManual['500_4'];
    // Média lançada
    const sm5 = situacaoNotasTurma(500, 4).media, sm6 = situacaoNotasTurma(600, 4).media;
    const l6m = [...document.querySelectorAll('#controle tr')].find(tr => /9º A/.test(tr.innerText));
    out.mediaLida = sm5.feito + '|' + sm6.feito + '|' + sm6.lido.faltando + '|' + /Média lançada\s*✍️ faltam 1 média/.test(l6m.innerText);
    window.__cola = null;
    l6m.querySelector('button[onclick^="abrirMediaControle"]').click();
    await new Promise(r => setTimeout(r, 1500));
    out.colaMedia = window.__cola && window.__cola.atividade + '|' + JSON.stringify(window.__cola.itens.map(i => i.nome + '=' + i.nota + (i.minimo ? '/' + i.minimo : '')));
    await marcarMediaControle(600, 4, true);
    out.mediaManual = situacaoNotasTurma(600, 4).media.feito;
    // 5º conceito: só consulta o Conselho Final e orienta (média dos 4 bimestres).
    obterDadosGestor = async () => ({ notasBimestraisOficiais: [1, 2, 3].map((bi, i) => ({ nome_estudante_norm:'CARLA DIAS', disciplina:'MATEMATICA', bimestre:bi, valor:String([6, 7, 4][i]) })) });
    await mudarBimestreChecagemNotas('5');
    window.__pedidos = []; data.controleRodada = null;
    out.opcao5 = /5º conceito \(final\)/.test(document.getElementById('controle').innerText);
    await iniciarChecagemNotas('manual');
    out.ped5 = window.__pedidos.map(x => x.tipo + ':' + x.turmaId + ':' + x.bimestre).join(',');
    const pm = window.__pedidos.filter(x => x.tipo === 'media'); window.__pedidos = [];
    pm.forEach(x => { window.__resultados[x.id] = { ok:true, pedido:x, media: { alunos: x.turmaId === '600' ? [ { nome:'CARLA DIAS', media:null, ativo:true } ] : [ { nome:'ANA SOUZA', media:7, ativo:true }, { nome:'BRUNO LIMA', media:5, ativo:true } ] } }; });
    await verificarResultadosNotasSF();
    out.fim5 = !!data.controleRodada.fim + '|' + window.__pedidos.length;
    const l6c = [...document.querySelectorAll('#controle tr')].find(tr => /9º A/.test(tr.innerText));
    out.linha5 = /5º conceito lançado\s*✍️ faltam 1 conceito/.test(l6c.innerText) + '|' + !/Fechamento calculado/.test(l6c.innerText);
    window.__cola = null;
    l6c.querySelector('button[onclick^="abrirMediaControle"]').click();
    await new Promise(r => setTimeout(r, 1500));
    out.cola5 = window.__cola && window.__cola.atividade + '|' + window.__cola.bimestre + '|' + JSON.stringify(window.__cola.itens.map(i => i.nome + '=' + i.nota + (i.minimo ? '/' + i.minimo : '')));
    await mudarBimestreChecagemNotas('auto');
    return out;
  });

  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHOU') + ' ' + m); if (!c) process.exitCode = 1; };
  ok(r.semChave && r.botaoMenu, 'botão Controle só com a chave 🤖');
  ok(JSON.stringify(r.leituras) === '["ler:500:4:true","ler:600:4:true"]' && r.feita, 'data marcada dispara uma leitura por turma (sem eletiva): ' + r.leituras);
  ok(r.lendo, 'página mostra o robô lendo');
  ok(r.cadastro.length === 1 && r.cadastro[0] === 'lancar:500:Caderno=40', 'cadastra só a coluna que falta, com o peso que sobra: ' + r.cadastro);
  ok(JSON.stringify(r.idsColunas) === '[[12]]', 'idsColunas da coluna cadastrada');
  ok(r.fim, 'rodada termina depois do cadastro');
  ok(JSON.stringify(r.s500) === '["Prova:true:false:1","Caderno:true:false:null"]', '8º C: Prova falta 1 nota, Caderno cadastrado e a lançar: ' + r.s500);
  ok(JSON.stringify(r.s600) === '["Seminario:true:true"]', '9º A: Seminario lançada: ' + r.s600);
  ok(r.copiar === 2 && r.digitar === 2, 'Copiar e ⧉ só nas colunas a lançar: ' + r.copiar + '/' + r.digitar);
  ok(r.eletivaFora, 'eletiva fora da checagem');
  ok(r.desmarcada && r.remarcada, 'turma desmarcada fica fora (não é lida) e volta ao marcar');
  ok(r.cola === '8º C|Prova|4' && r.contextoVoltou, 'ícone abre o Lançar Nota da turma certa e não mexe na turma aberta: ' + r.cola);
  ok(r.manual, '"já lancei" marca a coluna');
  ok(r.relancar && r.leituraNovaVolta, '"↺ lançar de novo" tira o lançada (volta Copiar e ⧉); leitura nova da SF marca de novo');
  ok(r.naoRepete, 'data já feita não dispara de novo');
  ok(r.naNuvem && r.medias === '{"500_4":{"em":20},"600_4":{"em":50},"700_4":{"em":1}}', 'sincronia: Controle na nuvem; leitura da SF junta por turma, a mais nova vale ' + r.medias);
  ok(!dialogos.some(d => /Notas da Sala do Futuro \(/.test(d)) && dialogos.some(d => /Checagem de notas \(4º bimestre\) terminou/.test(d) && /1 turma\(s\) com notas para você lançar/.test(d)),
    'sem aviso por turma; um resumo no fim: ' + JSON.stringify(dialogos));
  ok(r.nomeErrado === 'Seminario|Pesquisa|true|true', 'nome errado na SF: mostra o nome certo e o de lá: ' + r.nomeErrado);
  ok(JSON.stringify(r.pedRen) === '["renomear:[{\\"k\\":0,\\"de\\":\\"Pesquisa\\",\\"para\\":\\"Seminario\\"}]"]', 'pede ao robô só para renomear (sem cadastrar outra): ' + r.pedRen);
  ok(r.renomeado === 'Seminario|null|true|Seminario|Seminario|true|true|1', 'depois de renomear: coluna pelo nome novo, lançada, rodada fechada, sem atividade 🏫 duplicada: ' + r.renomeado);
  ok(r.seletorControle === 'cada', 'seletor "Lançar:" também no Controle (mesma opção da aba Trabalhos)');
  ok(r.modoCfg === 'cada' && r.cada === 'Prova:true,Caderno:true' && r.notasBruno === '[5,null]' && r.copia === '6\n', 'modo "como foram criadas": uma coluna por atividade, nota daqui (vazia fica vazia): ' + r.cada + ' ' + r.notasBruno + ' ' + JSON.stringify(r.copia));
  ok(r.renomeiaNoModo === 0, 'no modo "como foram criadas" não renomeia por posição');
  ok(r.cadCada === 'Prova=20,Caderno=60|true|["6"]|["Prova","Caderno"]' && r.volta, 'cadastro no modo "como foram criadas": peso proporcional ao daqui no que sobra (80 → 20/60), só notas dadas: ' + r.cadCada);
  ok(r.fechFalta === 'false|true|true', 'fechamento: sem média na SF e notas lançadas → "falta calcular" com ⧉: ' + r.fechFalta);
  ok(r.colaFech === '__fechamento__|9º A|["Carla Dias=9"]' && true, '⧉ do fechamento abre Notas e Edição com a Média SF do EdiProf de cada aluno: ' + r.colaFech);
  ok(r.pedMedias === '500,600', 'checagem também pede a leitura da média no Fechamento de cada turma: ' + r.pedMedias);
  ok(r.mediaLida === 'true|false|1|true', 'média lançada: conta só os alunos daqui; falta → "faltam N média(s)": ' + r.mediaLida);
  ok(r.colaMedia === '__media__|["Carla Dias=9/mín 5"]' && r.mediaManual, '⧉ da média abre o Fechamento com a Média SF ao lado; "já lancei" marca: ' + r.colaMedia);
  ok(r.fechFeito === 'true|1|true' && r.fechManual, 'fechamento calculado (avisa média sem arredondar) e "já fechei": ' + r.fechFeito);
  ok(r.opcao5 && r.ped5 === 'media:500:5,media:600:5,media:800:5' && r.fim5 === 'true|0', '5º conceito: só pede a consulta do Fechamento (nada de ler/cadastrar): ' + r.ped5 + ' ' + r.fim5);
  ok(r.linha5 === 'true|true', '5º conceito: linha "5º conceito lançado" com o que falta: ' + r.linha5);
  ok(r.cola5 === '__media__|5|["Carla Dias=7/média 6,5"]', '⧉ do 5º conceito: média dos 4 bimestres (mapões 6,7,4 + 4º do EdiProf 9): ' + r.cola5);
  await b.close();
})();
