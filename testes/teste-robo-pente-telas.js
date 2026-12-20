// PENTE FINO (app Android, assets/robo/sala-futuro-acoes.js, pedido "pente") numa cópia
// simplificada do relatório "Frequência e Registro de Aulas" da Sala do Futuro (mapas de
// 09/12/2026). Não precisa de servidor nem de internet. Os marcadores das células são um
// palpite (o mapa não guarda o miolo das células): verde/check = lançado, vermelho/x = falta.
// Cobre: lê a lista de turmas, abre cada uma, gera o relatório de cada semana (Data Base),
// lê o resumo por disciplina e a grade (chamada = 1º marcador, registro = 2º) e não escreve nada.
const { chromium } = require('playwright');
const fs = require('fs');
const SCRIPT = fs.readFileSync(require('path').join(__dirname, '../app-android/android/app/src/main/assets/robo/sala-futuro-acoes.js'), 'utf8').replace('var PASSO_MS = 3500', 'var PASSO_MS = 150');
const ORIG = 'https://sf.test';
const head = `<html><head><meta charset="utf-8"><style>.ok{color:rgb(25,135,84)}.no{color:rgb(220,53,69)}</style></head><body>`;
const TURMAS = ['8° Ano C Integral 9H Anual Ensino Fundamental de 9', '9° Ano A Integral 9H Anual Ensino Fundamental de 9'];
const paginas = {
  '/DiarioClasse/Relatorio/Frequencia-RegistroAula': `${head}<label class="form-label-dropdown">Tipo de Ensino</label><input class="form-control" value="Selecione">
    ${TURMAS.map((t, i) => `<a class="item" href="javascript:void(0)" onclick="sessionStorage.setItem('t','${i}');location.href='/DiarioClasse/Relatorio/diario-classe__Frequencia-RegistroAula-Detalhes'">${t}</a>`).join('')}</body></html>`,
  '/DiarioClasse/Relatorio/diario-classe__Frequencia-RegistroAula-Detalhes': `${head}<label class="form-label-dropdown">Data Base</label><input type="date" class="form-control" value="2026-12-09">
    <button class="btn btn-primary botao-filtro" onclick="gerar()">Gerar Relatório</button><div id="out"></div>
    <script>
    var marc = (c, r) => '<span class="' + (c ? 'ok' : 'no') + '"><i class="bi ' + (c ? 'bi-check-circle-fill' : 'bi-x-circle-fill') + '"></i></span> <span class="' + (r ? 'ok' : 'no') + '"><i class="bi ' + (r ? 'bi-check-circle-fill' : 'bi-x-circle-fill') + '"></i></span>';
    function gerar() {
      setTimeout(function () {
        var t = sessionStorage.getItem('t'); var base = document.querySelector('input[type=date]').value;
        localStorage.setItem('gerados', (localStorage.getItem('gerados') || '') + t + '@' + base + ';');
        var d = new Date(base + 'T12:00:00'); var dow = d.getDay() || 7; var dias = [];
        for (var k = 1; k <= Math.min(dow, 5); k++) { var x = new Date(d); x.setDate(d.getDate() - (dow - k)); dias.push(x); }
        var nomes = ['', 'SEG', 'TER', 'QUA', 'QUI', 'SEX'];
        var br = x => String(x.getDate()).padStart(2, '0') + '/' + String(x.getMonth() + 1).padStart(2, '0') + '/' + x.getFullYear();
        // 8C: Arte na 1ª aula de cada dia; na TER 08/12 a chamada falta; na QUA 09/12 o registro falta.
        var cel = (x, h) => {
          if (t === '0' && h === 0) { var dd = br(x); return 'Arte ' + marc(dd !== '08/12/2026', dd !== '09/12/2026'); }
          if (t === '1' && h === 1) return 'Tecnologia ' + marc(true, true);
          return '';
        };
        document.getElementById('out').innerHTML =
          '<table class="bb-table table table-hover table-bordered table-striped"><thead><tr><th class="text-start">Disciplina</th><th class="text-start">Aulas na Semana</th><th class="text-start">Frequências Lançadas</th><th class="text-start">Registros Lançados</th></tr></thead><tbody>' +
          (t === '0' ? '<tr><td>Arte</td><td>' + dias.length + '</td><td>' + (dias.length - (base >= '2026-12-08' ? 1 : 0)) + '</td><td>' + (dias.length - (base >= '2026-12-09' ? 1 : 0)) + '</td></tr>'
                     : '<tr><td>Tecnologia</td><td>' + dias.length + '</td><td>' + dias.length + '</td><td>' + dias.length + '</td></tr>') + '</tbody></table>' +
          '<table class="bb-table display table-diariodeclasse"><thead><tr><th class="text-center">Horários</th>' + dias.map(x => '<th class="text-center">' + nomes[x.getDay()] + ' - ' + br(x) + '</th>').join('') + '</tr></thead><tbody>' +
          ['07:00 - 07:50', '07:50 - 08:40'].map((h, i) => '<tr><td>' + h + '</td>' + dias.map(x => '<td>' + cel(x, i) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
      }, 300);
    }</script></body></html>`,
  '/diario-classe__home': `${head}home</body></html>`,
};
const roboApp = `window.RoboApp={
 _g(k,d){return JSON.parse(localStorage.getItem(k)||d)},_s(k,v){localStorage.setItem(k,JSON.stringify(v))},
 tarefas(){return '[]'}, parado(){return false}, log(t){var l=this._g('log','[]');l.push(t);this._s('log',l)}, diagnostico(t){this._s('diag',t)},
 notas(){return JSON.stringify(this._g('pedidos','[]'))},
 concluirNotas(id,r){var p=this._g('pedidos','[]');this._s('pedidos',p.filter(x=>x.id!==id));var R=this._g('res','{}');R[id]=JSON.parse(r);this._s('res',R)},
 concluir(){},falhou(){},terminou(r){this._s('fim',r)},
 guardarEstado(j){localStorage.setItem('nativo',j)}, lerEstado(){return localStorage.getItem('retomando')?(localStorage.getItem('nativo')||''):''} };`;

(async () => {
  const b = await chromium.launch({ executablePath: process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium' });
  const ctx = await b.newContext({ viewport: { width: 1080, height: 1600 } });
  const pg = await ctx.newPage();
  await pg.route(ORIG + '/**', r => { const u = new URL(r.request().url()); r.fulfill({ contentType: 'text/html', body: paginas[u.pathname] || head + 'nada</body></html>' }); });
  await pg.addInitScript(roboApp);
  pg.on('load', () => pg.evaluate(SCRIPT).catch(() => {}));
  await pg.goto(ORIG + '/diario-classe__home');
  await pg.evaluate(() => localStorage.setItem('pedidos', JSON.stringify([{ id: 'P1', tipo: 'pente', turmaId: 'pente', turma: 'Pente fino', disciplina: '', bimestre: '', datas: ['2026-12-04', '2026-12-09'] }])));
  await pg.reload();
  for (let i = 0; i < 240; i++) { await pg.waitForTimeout(400); const f = await pg.evaluate(() => localStorage.getItem('fim')).catch(() => null); if (f) break; }
  const out = await pg.evaluate(() => ({ fim: localStorage.getItem('fim'), res: JSON.parse(localStorage.getItem('res') || '{}'), log: JSON.parse(localStorage.getItem('log') || '[]'), gerados: localStorage.getItem('gerados'), diag: localStorage.getItem('diag') }));
  if (process.env.VERBOSE) console.log(out.log.join('\n'));
  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHOU') + ' ' + m); if (!c) process.exitCode = 1; };
  const p = out.res.P1 && out.res.P1.pente;
  ok(out.res.P1 && out.res.P1.ok && p, 'pedido concluído com o resultado do pente');
  ok(out.gerados === '0@2026-12-04;0@2026-12-09;1@2026-12-04;1@2026-12-09;', 'gerou o relatório das 2 semanas de cada turma: ' + out.gerados);
  ok(p && p.turmas.length === 2 && p.turmas[0].nome === TURMAS[0], 'lista de turmas do relatório');
  const s8 = p && p.turmas[0].semanas[1];
  ok(s8 && JSON.stringify(s8.resumo) === '[{"disciplina":"Arte","aulas":3,"frequencias":2,"registros":2}]', 'resumo por disciplina: ' + JSON.stringify(s8 && s8.resumo));
  ok(s8 && s8.dias.join(',') === '2026-12-07,2026-12-08,2026-12-09', 'dias da semana pela Data Base');
  const cel = s8 && s8.linhas[0].celulas.map(c => c.data.slice(8) + ':' + c.chamada + '/' + c.registro + ':' + c.texto);
  ok(cel && cel.join('|') === '07:true/true:Arte|08:false/true:Arte|09:true/false:Arte', 'grade: chamada é o 1º marcador e registro o 2º: ' + (cel && cel.join('|')));
  ok(s8 && s8.linhas[0].horario === '07:00 - 07:50' && s8.linhas[1].celulas.length === 0, 'horário da linha; célula vazia não vira aula');
  ok(p && p.amostras && p.amostras.length && /bi-check/.test(p.amostras[0]) && /amostra das células/.test(out.diag || ''), 'guarda amostras das células para calibrar');
  ok(/Pente fino lido \(2 turma/.test(out.log.join('\n')) && /Lançamentos concluídos/.test(out.fim || ''), 'log e fim da rodada');

  // RETOMAR (20/12): a página do robô morre depois da 1ª turma; o app abre outra (aba nova =
  // sessionStorage vazio) e o robô continua da 2ª turma pelo estado guardado no app.
  await pg.evaluate(() => { localStorage.clear(); localStorage.setItem('pedidos', JSON.stringify([{ id: 'P2', tipo: 'pente', turmaId: 'pente', turma: 'Pente fino', disciplina: '', bimestre: '', datas: ['2026-12-04', '2026-12-09'] }])); sessionStorage.clear(); });
  await pg.reload();
  for (let i = 0; i < 240; i++) { await pg.waitForTimeout(200); const g = await pg.evaluate(() => localStorage.getItem('gerados') || '').catch(() => ''); if (g.indexOf('0@2026-12-09') >= 0) break; }
  await pg.waitForTimeout(400);
  const pg2 = await ctx.newPage(); // mesmo localStorage ("o app"), sessionStorage novo
  await pg.evaluate(() => { window.RoboApp = null; document.body.innerHTML = 'morta'; }).catch(() => {});
  await pg.goto('about:blank');
  await pg2.route(ORIG + '/**', r => { const u = new URL(r.request().url()); r.fulfill({ contentType: 'text/html', body: paginas[u.pathname] || head + 'nada</body></html>' }); });
  await pg2.addInitScript(roboApp);
  pg2.on('load', () => pg2.evaluate(SCRIPT).catch(() => {}));
  await pg2.goto(ORIG + '/diario-classe__home');
  await pg2.evaluate(() => localStorage.setItem('retomando', '1'));
  await pg2.reload();
  for (let i = 0; i < 240; i++) { await pg2.waitForTimeout(400); const f = await pg2.evaluate(() => localStorage.getItem('fim')).catch(() => null); if (f) break; }
  const o2 = await pg2.evaluate(() => ({ res: JSON.parse(localStorage.getItem('res') || '{}'), log: JSON.parse(localStorage.getItem('log') || '[]'), gerados: localStorage.getItem('gerados') || '', nativo: localStorage.getItem('nativo') }));
  const p2 = o2.res.P2 && o2.res.P2.pente;
  ok(/Continuando de onde o robô parou/.test(o2.log.join('\n')), 'página nova continua pelo estado guardado no app');
  ok((o2.gerados.match(/0@/g) || []).length === 2 && (o2.gerados.match(/1@/g) || []).length === 2, 'não refaz a 1ª turma, só segue para a 2ª: ' + o2.gerados);
  ok(p2 && p2.turmas.length === 2 && p2.turmas[0].semanas.length === 2 && p2.turmas[1].semanas.length === 2, 'resultado final tem as 2 turmas completas');
  ok(o2.nativo === '', 'no fim o estado guardado no app é apagado');
  await b.close();
})();
