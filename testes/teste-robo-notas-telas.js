// ROBÔ DE NOTAS (app Android, assets/robo/sala-futuro-acoes.js) numa cópia simplificada das telas
// de Avaliação da Sala do Futuro mapeadas em 08/12/2026. Não precisa de servidor nem de internet.
// Cobre: acha a turma certa (Arte x EMA), cadastra só a atividade que falta (confere antes na
// tabela, sem duplicar), lança as notas por nome (sem nota fica em branco) e lê a tabela.
const { chromium } = require('playwright');
const fs = require('fs');
const SCRIPT = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '../app-android/android/app/src/main/assets/robo/sala-futuro-acoes.js'), 'utf8').replace('var PASSO_MS = 3500', 'var PASSO_MS = 150');
const ORIG = 'https://sf.test';
const ALUNOS = ['ANA SOUZA', 'BRUNO LIMA', 'CARLA DIAS'];
const head = `<html><head><meta charset="utf-8"></head><body><a class="nav-link sair.Trim()" href="#">s</a>`;
const cal = `<div class="ui-datepicker-inline"><select class="ui-datepicker-month"><option>Out</option><option>Nov</option><option selected>Dez</option></select><select class="ui-datepicker-year"><option selected>2026</option></select>
<table class="ui-datepicker-calendar"><tr>${[1,2,3,4,7,8,9].map(d=>`<td><a class="ui-state-default" href="#" onclick="document.querySelectorAll('.ui-datepicker-calendar a').forEach(x=>x.classList.remove('ui-state-active'));this.classList.add('ui-state-active');return false;">${d}</a></td>`).join('')}</tr></table></div>`;
const db = `function db(){return JSON.parse(localStorage.getItem('sfdb')||'{"atv":{}}')} function sdb(x){localStorage.setItem('sfdb',JSON.stringify(x))}`;
const paginas = {
 '/diario-classe__home': `${head}<div class="card-diario-home"><span class="card-diario-titulo">Avaliação</span><div><a href="/x">Consulta</a><a href="/diario-classe__avalicao___lancamento">Lançamento</a></div></div></body></html>`,
 '/diario-classe__avalicao___lancamento': `${head}<script>${db}</script>
 ${['8° Ano C Integral 9H Anual 8466 - Arte','8° Ano C Integral 9H Anual 8467 - Esporte-Musica-Arte Ensino Fundamental'].map((t,i)=>`<div class="row"><div class="col"><p>${t}</p></div><div class="col"><button class="btn btn-primary btn-opcoes avalicao" onclick="abrir(${i})">Cadastrar</button><button class="btn btn-outline-primary btn-opcoes" onclick="location.href='/diario-classe__avalicao___consulta-detalhes?t=${i}'">Notas e Edição</button></div></div>`).join('')}
 <div id="modal" style="display:none"><select name="avaliacao.Bimestre"><option>Selecione ...</option><option>3º Bimestre</option><option>4º Bimestre</option></select>
 <input name="avaliacao.DescricaoAtividade" id="InputNome">${cal}
 <select name="avaliacao.TipoAtividadeId"><option>Selecione...</option><option>Avaliação</option><option>Atividade</option><option>Trabalho</option><option>Outros</option></select>
 <input type="number" name="avaliacao.Peso"><button class="btn btn-primary" onclick="salvar()">Salvar</button><button id="btn_proximo" onclick="salvar(true)">Próxima</button></div>
 <h4 class="text-success" id="ok" style="display:none">Avaliação cadastrada com sucesso</h4>
 <script>var turma; function abrir(i){turma=i;document.getElementById('modal').style.display='block'}
 function salvar(prox){var q=s=>document.querySelector(s);var d=db();var dia=q('.ui-datepicker-calendar a.ui-state-active');
  if(!dia||q('[name="avaliacao.Bimestre"]').selectedIndex<1||q('[name="avaliacao.TipoAtividadeId"]').value!=='Atividade'){alert('falta');return}
  d.atv[turma]=d.atv[turma]||[];d.atv[turma].push({nome:q('#InputNome').value,peso:q('[name="avaliacao.Peso"]').value,data:dia.textContent+'/12/2026',notas:{}});sdb(d);
  if(prox){q('#InputNome').value='';q('[name="avaliacao.Peso"]').value='';q('[name="avaliacao.TipoAtividadeId"]').selectedIndex=0;dia.classList.remove('ui-state-active');return}
  q('#modal').style.display='none';q('#ok').style.display='block';}</script></body></html>`,
 '/diario-classe__avalicao___consulta-detalhes': `${head}<script>${db}</script><label class="form-label-dropdown">Bimestre</label><select class="form-select form-control"><option>Selecione...</option><option>3º Bimestre</option><option selected>4º Bimestre</option></select>
 <select id="ddlTipoRelatorio" class="form-select"><option>Exportar</option></select><table id="tableDiarioClasse" class="display table-diariodeclasse-avaliacao"><thead></thead><tbody></tbody></table>
 <div id="modal" style="display:none"><input name="avaliacao.DescricaoAtividade" id="InputNome"><button class="btn btn-outline-danger">Excluir</button><button type="submit" onclick="var d=db();d.atv[T][A].nome=document.getElementById(\'InputNome\').value;sdb(d);location.reload()">Salvar</button><button id="btn_lancar_notas" onclick="location.href='/diario-classe__avalicao___lancamentoDetalhes?t='+T+'&a='+A">Lançar Nota</button></div>
 <script>var T=new URLSearchParams(location.search).get('t'),A;var d=db();var at=(d.atv[T]||[]);
 document.querySelector('thead').innerHTML='<tr><th>N°</th><th>Situação</th><th>Nome</th>'+at.map((a,i)=>'<th><a class="table-link-avaliacao" href="javascript:void(0)" onclick="A='+i+';document.getElementById(\\'InputNome\\').value=\\''+a.nome+'\\';document.getElementById(\\'modal\\').style.display=\\'block\\'">'+a.nome+' '+a.data+' Peso: '+a.peso+'%</a></th>').join('')+(d.med&&d.med[T]?'<th>Média</th>':'')+'</tr>';
 document.querySelector('tbody').innerHTML=${JSON.stringify(ALUNOS)}.map((n,k)=>'<tr><td>'+(k+1)+'</td><td>Ativo</td><td>'+n+'</td>'+at.map(a=>'<td>'+(a.notas[n]!=null?String(a.notas[n]).replace('.',','):'')+'</td>').join('')+(d.med&&d.med[T]?'<td><input type="number" class="form-control nota" name="med.Nota" value="'+(d.med[T][n]!=null?d.med[T][n]:'')+'"></td>':'')+'</tr>').join('');</script></body></html>`,
 '/diario-classe__fechamento___lancamento': `${head}${['8° Ano C Integral 9H Anual 8466 - Arte Ensino Fund','8° Ano C Integral 9H Anual 52003 - Esporte-Musica-Arte Ensino Fundamental'].map((t,i)=>`<a class="item" href="javascript:void(0)" onclick="location.href='/diario-classe__fechamento___lancamentoDetalhes?t=${i}'">${t}</a>`).join('')}</body></html>`,
 '/diario-classe__fechamento___lancamentoDetalhes': `${head}<script>${db}</script><div class="modal show" id="al"><h4 class="text-warning">ALERTA</h4><p>Selecione o tipo de fechamento.</p><button class="btn btn-primary btn-icon" onclick="document.getElementById('al').remove()">OK</button></div>
 <label>Tipo:</label><select class="form-select" onchange="mostrar(this.value)"><option>Selecione...</option><option value="1">Conselho Primeiro Bimestre</option><option value="2">Conselho Segundo Bimestre</option><option value="3">Conselho Terceiro Bimestre</option><option value="4">Conselho Quarto Bimestre</option><option value="5">Conselho Final</option></select>
 <div class="listagem-alunos" id="lista"></div><button id="btnSalvar" class="btn btn-primary btn-opcoes mt-2">Salvar</button>
 <script>var T=new URLSearchParams(location.search).get('t');function mostrar(b){var m=((db().medF||{})[T+'_'+b])||{};document.getElementById('lista').innerHTML=${JSON.stringify(ALUNOS)}.map((n,k)=>'<div class="card_aluno"><div class="card_aluno__numero">'+(k+1)+'</div><div class="card_aluno__infoaluno"><p class="nome_aluno">'+String(k+1).padStart(2,'0')+' - '+n+'</p><span class="tag_aluno aluno_ativo">Ativo</span></div><div class="card_faltas" style="display:grid;grid-template-columns:120px 120px 120px;gap:4px 8px"><label>Nota Recuperação</label><label>Nota</label><label>Faltas</label><input type="number" placeholder="S/N" style="width:100px"><input type="number" style="width:100px" value="'+(m[n]!=null?m[n]:'')+'"><input type="number" style="width:100px" value="2"></div><textarea class="form-control"></textarea></div>').join('')}</script></body></html>`,
 '/diario-classe__avalicao___lancamentoDetalhes': `${head}<script>${db}</script><label>Bimestre:</label><select class="form-select"><option>Selecione...</option><option>1º Bimestre</option><option>4º Bimestre</option></select>
 <h3 class="titulo-tabela">Avaliações e Notas</h3>${ALUNOS.map((n,k)=>`<div class="card_aluno_avaliacao"><div class="card_aluno__numero">${k+1}</div><p class="nome_aluno">${String(k+1).padStart(2,'0')} - ${n}</p><input type="number" class="form-control nota" name="n.NotaAtribuida" onkeyup="this.dataset.digitou=1"></div>`).join('')}
 <button class="btn btn-primary" onclick="document.getElementById('perg').classList.add('show')">Salvar Notas</button><div id="msg"></div>
 <div id="perg" class="modal" style="display:block"><p>Deseja salvar as notas?</p><button onclick="this.parentNode.classList.remove('show')">Cancelar</button><button onclick="this.parentNode.classList.remove('show');sal()">Sim</button></div>
 <script>var p=new URLSearchParams(location.search);function sal(){var d=db();var a=d.atv[p.get('t')][p.get('a')];document.querySelectorAll('.card_aluno_avaliacao').forEach(c=>{var inp=c.querySelector('input'),v=inp.value;if(v!==''&&inp.dataset.digitou)a.notas[c.querySelector('p').textContent.replace(/^\\d+ - /,'')]=parseFloat(v)});sdb(d);document.getElementById('msg').innerHTML='<div class="alert alert-success">Notas salvas com sucesso</div>'}</script></body></html>`,
};
const roboApp = `window.RoboApp={
 _g(k,d){return JSON.parse(localStorage.getItem(k)||d)},_s(k,v){localStorage.setItem(k,JSON.stringify(v))},
 tarefas(){return '[]'}, parado(){return false}, log(t){var l=this._g('log','[]');l.push(t);this._s('log',l)},
 notas(){return JSON.stringify(this._g('pedidos','[]'))},
 marcarNotas(id,i,c){var p=this._g('pedidos','[]');p.forEach(x=>{if(x.id===id)x.atividades[i][c]=true});this._s('pedidos',p)},
 concluirNotas(id,r){var p=this._g('pedidos','[]');this._s('pedidos',p.filter(x=>x.id!==id));var R=this._g('res','{}');R[id]=JSON.parse(r);this._s('res',R)},
 concluir(){},falhou(){},terminou(r){this._s('fim',r)} };`;
(async () => {
  const b = await chromium.launch({ executablePath: process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium' });
  const pg = await b.newPage({ viewport: { width: 1080, height: 2200 } });
  pg.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
  await pg.route(ORIG + '/**', r => { const u = new URL(r.request().url()); r.fulfill({ contentType: 'text/html', body: paginas[u.pathname] || head + 'nada</body></html>' }); });
  await pg.addInitScript(roboApp);
  pg.on('load', () => pg.evaluate(SCRIPT).catch(() => {}));
  await pg.goto(ORIG + '/diario-classe__home');
  const atividades = [
    { nome: 'Pesquisa + Caderno', tipo: 'Atividade', peso: 34, notas: [{ nome: 'Ana Souza', nota: '8' }, { nome: 'Bruno Lima', nota: '6.5' }] },
    { nome: 'Seminário', tipo: 'Atividade', peso: 33, notas: [{ nome: 'Carla Dias', nota: '9' }] },
    { nome: 'Prova', tipo: 'Atividade', peso: 33, notas: [{ nome: 'Ana Souza', nota: '7' }, { nome: 'Bruno Lima', nota: '5' }, { nome: 'Carla Dias', nota: '10' }] },
  ];
  // a 2ª já existe na turma EMA (não pode duplicar)
  await pg.evaluate((a) => { localStorage.setItem('sfdb', JSON.stringify({ atv: { 1: [{ nome: 'Prova', peso: '33', data: '01/12/2026', notas: { 'ANA SOUZA': 2 } }, { nome: 'Tarefa SP 1', peso: '10', data: '02/12/2026', notas: { 'ANA SOUZA': 9.5, 'CARLA DIAS': 4 } }] } }));
    localStorage.setItem('pedidos', JSON.stringify([
      { id: 'L1', tipo: 'lancar', data: '2026-12-08', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4, atividades: a },
      { id: 'R1', tipo: 'ler', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4 }])); }, atividades);
  await pg.reload();
  for (let i = 0; i < 240; i++) { await pg.waitForTimeout(500); const f = await pg.evaluate(() => localStorage.getItem('fim')).catch(() => null); if (f) break; }
  const out = await pg.evaluate(() => ({ fim: localStorage.getItem('fim'), db: JSON.parse(localStorage.getItem('sfdb')), res: JSON.parse(localStorage.getItem('res') || '{}'), log: JSON.parse(localStorage.getItem('log') || '[]') }));
  console.log(out.log.join('\n'));
  console.log('FIM', out.fim);
  console.log('DB', JSON.stringify(out.db));
  console.log('RES', JSON.stringify(out.res));
  const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHOU ') + m); if (!c) process.exitCode = 1; };
  const t1 = out.db.atv[1];
  ok(!out.db.atv[0], 'turma Arte (errada) não foi tocada');
  ok(t1.length === 4, 'cadastrou só as atividades novas (4 na turma)');
  ok(t1.find(a => a.nome === 'Seminário'), 'Próxima: 2ª atividade cadastrada na mesma janela');
  ok(out.log.filter(l => /: Cadastrar$/.test(l)).length === 1 && out.log.some(l => /Próxima$/.test(l)), 'uma janela de cadastro só, com Próxima');
  const pc = t1.find(a => a.nome === 'Pesquisa + Caderno');
  ok(pc && pc.peso === '29' && t1.find(a => a.nome === 'Seminário').peso === '28' && pc.data === '8/12/2026', 'cadastro com data e pesos dividindo o que sobra (100 - 33 - 10 = 57 → 29 + 28)');
  ok(pc && Object.keys(pc.notas).length === 0, 'robô NÃO digita notas (a Sala do Futuro recusa preenchimento automatizado)');
  const pv = t1.find(a => a.nome === 'Prova');
  ok(pv.notas['ANA SOUZA'] === 2 && !('CARLA DIAS' in pv.notas), 'notas já lançadas na Sala do Futuro não são mexidas');
  ok(out.res.L1 && out.res.L1.ok && out.res.L1.soCadastro, 'pedido concluído só com o cadastro');
  const tab = out.res.R1 && out.res.R1.tabela;
  ok(tab && tab.colunas.length === 4 && tab.colunas[1].nome === 'Tarefa SP 1' && tab.colunas[1].peso === 10, 'leitura: colunas com nome e peso');
  ok(tab && tab.alunos.find(a => a.nome === 'ANA SOUZA').notas[1] === 9.5, 'leitura: nota com vírgula vira número');
  // Pedido "abrir" (painel ✍️ do app): só navega até "Lançar Nota" e para, sem digitar nada.
  await pg.evaluate(() => { localStorage.removeItem('fim'); localStorage.setItem('pedidos', JSON.stringify([{ id: 'A1', tipo: 'abrir', turma: '8º C', disciplina: 'EMA', bimestre: 4, atividades: [{ nome: 'Prova', cadastrada: true }] }])); });
  await pg.goto(ORIG + '/diario-classe__home');
  for (let i = 0; i < 120; i++) { await pg.waitForTimeout(500); const f = await pg.evaluate(() => JSON.parse(localStorage.getItem('res') || '{}').A1).catch(() => null); if (f) break; }
  await pg.waitForTimeout(1500);
  const fimAbrir = await pg.evaluate(() => ({ url: location.pathname, res: JSON.parse(localStorage.getItem('res') || '{}').A1, vazios: [...document.querySelectorAll('input.nota')].every(i => i.value === ''), db: JSON.parse(localStorage.getItem('sfdb')) }));
  ok(fimAbrir.res && fimAbrir.res.ok && fimAbrir.url === '/diario-classe__avalicao___lancamentoDetalhes', 'abrir: para na tela "Lançar Nota" da atividade');
  ok(fimAbrir.vazios && fimAbrir.db.atv[1].find(a => a.nome === 'Prova').notas['ANA SOUZA'] === 2, 'abrir: não digita nem salva nada');
  // Etiquetas (assets/robo/etiquetas-notas.js): nota do EdiProf ao lado de cada campo, pelo nome.
  const ETQ = fs.readFileSync(require('path').join(__dirname, '../app-android/android/app/src/main/assets/robo/etiquetas-notas.js'), 'utf8');
  await pg.evaluate((js) => { window.RoboApp.itensCola = () => JSON.stringify([{ numero: 3, nome: 'Carla Dias', nota: '10' }, { numero: 1, nome: 'Ána  Souza', nota: '7' }, { numero: 2, nome: 'Bruno Lima', nota: '' }]); eval(js); }, ETQ);
  await pg.waitForTimeout(700);
  const etq = await pg.evaluate(() => [...document.querySelectorAll('.card_aluno_avaliacao')].map(c => { const r = c.querySelector('input').getBoundingClientRect(); const e = [...document.querySelectorAll('#ediprof-etiquetas > div')].find(d => Math.abs(d.getBoundingClientRect().top + d.offsetHeight / 2 - (r.top + r.height / 2)) < 2); return e ? e.textContent : null; }));
  console.log('ETIQUETAS', JSON.stringify(etq));
  ok(etq[0] === '7' && etq[1] === '—' && etq[2] === '10', 'etiquetas: nota certa na altura do campo de cada estudante (achada pelo nome)');
  await pg.locator('input.nota').first().fill('7');
  await pg.waitForTimeout(700);
  const depois = await pg.evaluate(() => ({ t: document.querySelector('#ediprof-etiquetas > div').textContent, vazios: [...document.querySelectorAll('input.nota')].slice(1).every(i => i.value === ''), pe: getComputedStyle(document.getElementById('ediprof-etiquetas')).pointerEvents }));
  ok(depois.t === '✓ 7' && depois.vazios && depois.pe === 'none', 'etiquetas: ✓ quando o professor digita a nota; não preenche nada e não bloqueia toques');
  // Pedido "renomear" (Controle): nome errado cadastrado antes ("Seminário" → "P.D"). Troca só o
  // nome na janela da atividade; o que não existe lá ou já tem o nome certo fica como está.
  await pg.evaluate(() => { localStorage.removeItem('fim'); localStorage.setItem('pedidos', JSON.stringify([{ id: 'N1', tipo: 'renomear', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4,
    renomear: [{ k: 1, de: 'Seminário', para: 'P.D' }, { k: 2, de: 'Atividade 3', para: 'Aluno Presente' }, { k: 0, de: 'Prova', para: 'Tarefa SP 1' }] }])); });
  await pg.goto(ORIG + '/diario-classe__home');
  for (let i = 0; i < 160; i++) { await pg.waitForTimeout(500); const f = await pg.evaluate(() => JSON.parse(localStorage.getItem('res') || '{}').N1).catch(() => null); if (f) break; }
  const ren = await pg.evaluate(() => ({ res: JSON.parse(localStorage.getItem('res') || '{}').N1, db: JSON.parse(localStorage.getItem('sfdb')), log: JSON.parse(localStorage.getItem('log') || '[]') }));
  console.log(ren.log.filter(l => /Nomes|renome/i.test(l)).join('\n'));
  console.log('REN', JSON.stringify(ren.res && { renomeadas: ren.res.renomeadas, naoAchadas: ren.res.naoAchadas, jaCertas: ren.res.jaCertas }));
  const nomes = ren.db.atv[1].map(a => a.nome);
  ok(ren.res && ren.res.ok && nomes.includes('P.D') && !nomes.includes('Seminário'), 'renomear: "Seminário" virou "P.D" na Sala do Futuro');
  const pd = ren.db.atv[1].find(a => a.nome === 'P.D');
  ok(pd && pd.peso === '28' && nomes.includes('Prova') && nomes.length === 4, 'renomear: peso e outras atividades intactos; não renomeia quando o nome certo já existe');
  ok(ren.res && ren.res.renomeadas.length === 1 && ren.res.naoAchadas.length === 1 && ren.res.jaCertas.length === 1 && ren.res.tabela.colunas.some(c => c.nome === 'P.D'), 'renomear: resultado separa corrigidas / não achadas / já certas e traz a tabela nova');
  // Fechamento: coluna de média (med.Nota) não é atividade; a leitura conta quem tem média.
  await pg.evaluate(() => { const d = JSON.parse(localStorage.getItem('sfdb')); d.med = { 1: { 'ANA SOUZA': 8, 'BRUNO LIMA': 6.5 } }; localStorage.setItem('sfdb', JSON.stringify(d));
    localStorage.setItem('pedidos', JSON.stringify([{ id: 'F1', tipo: 'ler', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4 },
      { id: 'F2', tipo: 'abrir', turma: '8º C', disciplina: 'EMA', bimestre: 4, atividades: [{ nome: '__fechamento__', cadastrada: true }] }])); });
  await pg.goto(ORIG + '/diario-classe__home');
  for (let i = 0; i < 160; i++) { await pg.waitForTimeout(500); const f = await pg.evaluate(() => JSON.parse(localStorage.getItem('res') || '{}').F2).catch(() => null); if (f) break; }
  await pg.waitForTimeout(800);
  const fe = await pg.evaluate(() => ({ r: JSON.parse(localStorage.getItem('res') || '{}'), url: location.pathname }));
  const tf = fe.r.F1 && fe.r.F1.tabela;
  console.log('FECH', JSON.stringify(tf && tf.fechamento), JSON.stringify(tf && tf.alunos.map(a => a.media)));
  ok(tf && tf.colunas.length === 4 && !tf.colunas.some(c => /dia/i.test(c.nome)) && tf.fechamento.coluna && tf.fechamento.comMedia === 2 && tf.fechamento.total === 3, 'fechamento: coluna da média fora das atividades; conta quem tem média');
  ok(fe.r.F2 && fe.r.F2.ok && fe.url === '/diario-classe__avalicao___consulta-detalhes', 'fechamento: ⧉ para em Notas e Edição da turma (onde ficam Calcular/Salvar Média)');
  await pg.evaluate((js) => { window.__ediprofEtiquetas = false; window.RoboApp.itensCola = () => JSON.stringify([{ numero: 1, nome: 'Ana Souza', nota: '8' }, { numero: 3, nome: 'Carla Dias', nota: '9' }]); eval(js); }, ETQ);
  await pg.waitForTimeout(700);
  const etqF = await pg.evaluate(() => [...document.querySelectorAll('input[name="med.Nota"]')].map(inp => { const r = inp.getBoundingClientRect(); const e = [...document.querySelectorAll('#ediprof-etiquetas > div')].find(d => Math.abs(d.getBoundingClientRect().top + d.offsetHeight / 2 - (r.top + r.height / 2)) < 2); return e ? e.textContent : null; }));
  console.log('ETQ FECH', JSON.stringify(etqF));
  ok(etqF[0] === '✓ 8' && etqF[1] === '?' && etqF[2] === '9', 'fechamento: Média SF do EdiProf ao lado de cada campo de média');
  // Média lançada (Diário › Fechamento › Lançamento): só lê; o ⧉ só navega.
  await pg.evaluate(() => { const d = JSON.parse(localStorage.getItem('sfdb')); d.medF = { '1_4': { 'ANA SOUZA': 8, 'CARLA DIAS': 9 } }; localStorage.setItem('sfdb', JSON.stringify(d));
    localStorage.setItem('pedidos', JSON.stringify([{ id: 'M1', tipo: 'media', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4 },
      { id: 'M2', tipo: 'abrir', turma: '8º C', disciplina: 'EMA', bimestre: 4, atividades: [{ nome: '__media__', cadastrada: true }] }])); });
  await pg.goto(ORIG + '/diario-classe__home');
  for (let i = 0; i < 160; i++) { await pg.waitForTimeout(500); const f = await pg.evaluate(() => JSON.parse(localStorage.getItem('res') || '{}').M2).catch(() => null); if (f) break; }
  await pg.waitForTimeout(800);
  const me = await pg.evaluate(() => ({ r: JSON.parse(localStorage.getItem('res') || '{}'), url: location.pathname + location.search, sel: (document.querySelector('select.form-select') || {}).value, log: JSON.parse(localStorage.getItem('log') || '[]').filter(l => /Média|Fechamento/.test(l)) }));
  console.log(me.log.join('\n'));
  console.log('MEDIA', JSON.stringify(me.r.M1));
  const al = me.r.M1 && me.r.M1.media && me.r.M1.media.alunos;
  ok(al && al.length === 3 && al[0].media === 8 && al[1].media === null && al[2].media === 9 && /Quarto/.test(me.r.M1.media.tipo), 'média lançada: lê o campo Nota de cada aluno no Conselho do bimestre (não o de faltas)');
  ok(me.r.M2 && me.r.M2.ok && me.url === '/diario-classe__fechamento___lancamentoDetalhes?t=1' && me.sel === '4', 'média: ⧉ para no Fechamento da turma certa, já no Conselho do bimestre');
  await pg.evaluate((js) => { window.__ediprofEtiquetas = false; window.RoboApp.itensCola = () => JSON.stringify([{ numero: 1, nome: 'Ana Souza', nota: '8', minimo: 'mín 6' }, { numero: 2, nome: 'Bruno Lima', nota: '7' }]); eval(js); }, ETQ);
  await pg.waitForTimeout(700);
  const etqM = await pg.evaluate(() => [...document.querySelectorAll('.card_aluno')].map(c => {
    const nome = c.querySelector('.nome_aluno'); const rg = document.createRange(); rg.selectNodeContents(nome); const r = rg.getBoundingClientRect();
    const e = [...document.querySelectorAll('#ediprof-etiquetas > div')].find(d => Math.abs(d.getBoundingClientRect().top + d.offsetHeight / 2 - (r.top + r.height / 2)) < 2);
    if (!e) return null;
    const re = e.getBoundingClientRect();
    const cobre = [...c.querySelectorAll('input')].some(i => { const ri = i.getBoundingClientRect(); return !(re.right < ri.left || re.left > ri.right || re.bottom < ri.top || re.top > ri.bottom); });
    return e.textContent + (cobre ? ' COBRE' : '') + (re.left > r.right ? '' : ' SOBRE-NOME'); }));
  console.log('ETQ MEDIA', JSON.stringify(etqM));
  ok(etqM[0] === '✓ 8mín 6' && etqM[1] === '7' && etqM[2] === '?', 'média: etiqueta ao lado do NOME (sem cobrir campos), confere o campo "Nota" (não o de recuperação), com a nota mínima embaixo');
  // 5º conceito: bimestre 5 = "Conselho Final".
  await pg.evaluate(() => { const d = JSON.parse(localStorage.getItem('sfdb')); d.medF['1_5'] = { 'ANA SOUZA': 7 }; localStorage.setItem('sfdb', JSON.stringify(d));
    localStorage.setItem('pedidos', JSON.stringify([{ id: 'Q1', tipo: 'media', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 5 }])); });
  await pg.goto(ORIG + '/diario-classe__home');
  for (let i = 0; i < 160; i++) { await pg.waitForTimeout(500); const f = await pg.evaluate(() => JSON.parse(localStorage.getItem('res') || '{}').Q1).catch(() => null); if (f) break; }
  const q5 = await pg.evaluate(() => JSON.parse(localStorage.getItem('res') || '{}').Q1);
  console.log('QUINTO', JSON.stringify(q5));
  ok(q5 && q5.ok && /Final/.test(q5.media.tipo) && q5.media.alunos[0].media === 7 && q5.media.alunos[1].media === null, '5º conceito: escolhe "Conselho Final" e só lê');
  // Modo "atividades como foram criadas": peso proporcional ao do EdiProf no que sobra.
  await pg.evaluate(() => { localStorage.setItem('pedidos', JSON.stringify([{ id: 'P1', tipo: 'lancar', data: '2026-12-08', turmaId: '8', turma: '8º C', disciplina: 'Arte', bimestre: 4, pesoProporcional: true,
    atividades: [{ nome: 'Caderno', tipo: 'Atividade', peso: 10, notas: [] }, { nome: 'Prova bimestral', tipo: 'Atividade', peso: 30, notas: [] }] }])); });
  await pg.goto(ORIG + '/diario-classe__home');
  for (let i = 0; i < 160; i++) { await pg.waitForTimeout(500); const f = await pg.evaluate(() => JSON.parse(localStorage.getItem('res') || '{}').P1).catch(() => null); if (f) break; }
  const prop = await pg.evaluate(() => JSON.parse(localStorage.getItem('sfdb')).atv[0]);
  console.log('PROP', JSON.stringify(prop));
  ok(prop && prop.length === 2 && prop[0].nome === 'Caderno' && prop[0].peso === '25' && prop[1].peso === '75', 'cadastro "como foram criadas": 100% na proporção 10/30 → 25/75');
  await b.close();
})();
