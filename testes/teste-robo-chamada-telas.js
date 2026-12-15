// CHAMADA do robô (app Android, assets/robo/sala-futuro-acoes.js) numa cópia simplificada da
// tela de Frequência da Sala do Futuro (mapas de 08/12/2026). Não precisa de servidor.
// Cobre (pedido de 15/12/2026):
//  - DOBRADINHA: a tela traz os dois horários do dia marcados; o robô deixa só o da aula e
//    grava uma chamada para cada horário (antes a 2ª aula via o "Excluir" da 1ª e não lançava);
//  - CORREÇÃO: a aula volta para a fila com outros faltosos; a chamada já gravada (Excluir) é
//    ajustada e salva de novo; se já está igual, o robô não mexe.
const { chromium } = require('playwright');
const fs = require('fs');
const SCRIPT = fs.readFileSync(require('path').join(__dirname, '../app-android/android/app/src/main/assets/robo/sala-futuro-acoes.js'), 'utf8').replace('var PASSO_MS = 3500', 'var PASSO_MS = 120');
const ORIG = 'https://sf.test';
const head = `<html><head><meta charset="utf-8"></head><body>`;
const ALUNOS = ['ANA SOUZA', 'BIA LIMA', 'CAIO REIS'];
const paginas = {
  '/diario-classe__home': `${head}<div class="card-diario-home"><div class="card-diario-titulo">Frequência</div><a href="/diario-classe__frequencia___lancamento">Lançamento</a></div></body></html>`,
  '/diario-classe__frequencia___lancamento': `${head}<a class="item" href="/diario-classe__frequencia___lancamentoDetalhes">8° Ano D Integral 9H Anual 8466 - Tecnologia e Inovacao Ensino Fundamental</a></body></html>`,
  '/diario-classe__frequencia___lancamentoDetalhes': `${head}
    <div class="ui-datepicker-calendar"><a class="ui-state-default" href="#" id="d15">15</a></div>
    <div id="horas"></div><div class="listagem-alunos" id="lista"></div>
    <script>
    var HORAS = ['07:00', '07:50'];
    var gravadas = () => JSON.parse(localStorage.getItem('gravadas') || '{}');
    document.getElementById('d15').onclick = function (e) {
      e.preventDefault(); this.className = 'ui-state-default ui-state-active';
      // Como na Sala do Futuro em dobradinha: os dois horários do dia já vêm marcados.
      document.getElementById('horas').innerHTML = HORAS.map((h, i) => '<label class="multi-select-menuitem"><input type="checkbox" id="inputAula_' + i + '" checked> ' + (i + 1) + 'ª aula - ' + h + '</label>').join('');
      document.querySelectorAll('#horas input').forEach(c => c.addEventListener('change', alunos));
      alunos();
    };
    function marcados() { return HORAS.filter((h, i) => document.getElementById('inputAula_' + i).checked); }
    function alunos() {
      var m = marcados(), g = gravadas();
      var ja = m.length && g[m[0]];
      document.getElementById('lista').innerHTML = !m.length ? '' :
        (ja ? '<button class="btn btn-danger">Excluir</button>' : '') +
        ${JSON.stringify(ALUNOS)}.map((n, i) => '<div class="card_aluno1"><p class="nome_aluno">' + (i + 1) + ' - ' + n + '</p><div class="card_aluno__falta"><input type="checkbox"' + ((ja ? ja[n] : true) ? ' checked' : '') + '></div></div>').join('') +
        '<button class="btn btn-primary" id="salvar">Salvar</button><div id="msg"></div>';
      var s = document.getElementById('salvar');
      if (s) s.onclick = function () {
        var g2 = gravadas(), pres = {};
        document.querySelectorAll('.card_aluno1').forEach(c => { pres[c.querySelector('.nome_aluno').textContent.replace(/^\\d+ - /, '')] = c.querySelector('input').checked; });
        marcados().forEach(h => { g2[h] = pres; });
        localStorage.setItem('gravadas', JSON.stringify(g2));
        localStorage.setItem('salvou', (localStorage.getItem('salvou') || '') + marcados().join('+') + ';');
        document.getElementById('msg').innerHTML = '<h4>Frequência salva com sucesso</h4>';
      };
    }
    </script></body></html>`,
};
const roboApp = `window.RoboApp={
 _g(k,d){return JSON.parse(localStorage.getItem(k)||d)},_s(k,v){localStorage.setItem(k,JSON.stringify(v))},
 tarefas(){return JSON.stringify(this._g('tarefas','[]'))}, parado(){return false},
 log(t){var l=this._g('log','[]');l.push(t);this._s('log',l)}, diagnostico(t){this._s('diag',t)},
 notas(){return '[]'}, concluirNotas(){},
 concluir(id,parte){var T=this._g('tarefas','[]');T.forEach(t=>{if(t.id===id){t.feito=t.feito||{};t.feito[parte]=true}});this._s('tarefas',T.filter(t=>!(t.feito.chamada&&t.feito.registro)))},
 falhou(id,parte,m){var l=this._g('falhas','[]');l.push(parte+' '+id+': '+m);this._s('falhas',l)},terminou(r){this._s('fim',r||'fim')} };`;

const tarefa = (id, inicio, faltosos) => ({ id, data: '2026-12-15', inicio, fim: '', bimestre: 4, turmaId: '9', turma: '8º D', disciplina: 'Tec', faltosos, registro: 'x', origemRegistro: 'dia', feito: { registro: true } });

(async () => {
  const b = await chromium.launch({ executablePath: process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium' });
  const pg = await b.newPage({ viewport: { width: 1080, height: 1600 } });
  await pg.route(ORIG + '/**', r => { const u = new URL(r.request().url()); r.fulfill({ contentType: 'text/html', body: paginas[u.pathname] || head + 'nada</body></html>' }); });
  await pg.addInitScript(roboApp);
  pg.on('load', () => pg.evaluate(SCRIPT).catch(() => {}));
  const rodar = async (tarefas) => {
    await pg.goto(ORIG + '/diario-classe__home');
    await pg.evaluate(t => { localStorage.setItem('tarefas', JSON.stringify(t)); localStorage.removeItem('fim'); localStorage.removeItem('log'); localStorage.removeItem('salvou'); sessionStorage.clear(); }, tarefas);
    await pg.reload();
    for (let i = 0; i < 300; i++) { await pg.waitForTimeout(300); const f = await pg.evaluate(() => localStorage.getItem('fim')).catch(() => null); if (f) break; }
    return pg.evaluate(() => ({ fim: localStorage.getItem('fim'), log: JSON.parse(localStorage.getItem('log') || '[]'), falhas: JSON.parse(localStorage.getItem('falhas') || '[]'), gravadas: JSON.parse(localStorage.getItem('gravadas') || '{}'), salvou: localStorage.getItem('salvou') || '', resta: JSON.parse(localStorage.getItem('tarefas') || '[]') }));
  };
  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHOU') + ' ' + m); if (!c) process.exitCode = 1; };

  // 1) Dobradinha: duas aulas da 8D (07:00 e 07:50), mesma lista de faltosos.
  let o = await rodar([tarefa('A1', '07:00', ['Ana Souza']), tarefa('A2', '07:50', ['Ana Souza'])]);
  if (process.env.VERBOSE) console.log(o.log.join('\n'));
  ok(o.falhas.length === 0, 'sem falhas: ' + o.falhas.join(' | '));
  ok(o.salvou === '07:00;07:50;', 'uma chamada salva para cada horário, cada uma com só o seu horário: ' + o.salvou);
  ok(o.gravadas['07:00'] && o.gravadas['07:50'] && o.gravadas['07:50']['ANA SOUZA'] === false && o.gravadas['07:50']['BIA LIMA'] === true, 'a 2ª aula tem chamada própria com o faltoso');
  ok(o.log.some(l => /desmarcou o outro horário/.test(l)), 'log: desmarcou o outro horário');
  ok(o.resta.length === 0, 'as duas aulas concluídas');

  // 2) Correção: a aula das 07:00 volta com outro faltoso (Bia); a das 07:50 volta igual.
  o = await rodar([tarefa('A1', '07:00', ['Ana Souza', 'Bia Lima']), tarefa('A2', '07:50', ['Ana Souza'])]);
  if (process.env.VERBOSE) console.log(o.log.join('\n'));
  ok(o.falhas.length === 0, 'correção sem falhas: ' + o.falhas.join(' | '));
  ok(o.gravadas['07:00']['BIA LIMA'] === false && o.gravadas['07:00']['ANA SOUZA'] === false && o.gravadas['07:00']['CAIO REIS'] === true, 'chamada já gravada foi corrigida para os novos faltosos');
  ok(o.salvou === '07:00;', 'só a aula que mudou foi salva de novo: ' + o.salvou);
  ok(o.log.some(l => /marcação\(ões\) diferente/.test(l)) && o.log.some(l => /igual aos faltosos do Edi; não mexi/.test(l)), 'log: corrigindo uma, não mexeu na que já estava igual');
  ok(o.gravadas['07:50']['BIA LIMA'] === true, 'a 2ª aula ficou como estava');
  await b.close();
})();
