// VÁRIOS COMANDOS DE UMA VEZ (23/12/2026), uma sessão só: o robô reveza. Junta as cópias das
// telas dos outros testes (pente fino, chamada, notas). Não precisa de servidor nem de internet.
// Cobre: pente fino em andamento + chega uma chamada e um cadastro de atividades → o robô pausa
// o pente entre duas semanas, faz a chamada, cadastra, e continua o pente sem repetir semana;
// um cadastro já começado não é interrompido pela chamada.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ler = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const telas = (f, ini, fim) => { const s = ler(f); return new Function(s.slice(s.indexOf(ini), s.indexOf(fim)) + '; return paginas;')(); };
const PENTE = telas('teste-robo-pente-telas.js', 'const ORIG', 'const roboApp');
const CHAMADA = telas('teste-robo-chamada-telas.js', 'const ORIG', 'const roboApp');
const NOTAS = telas('teste-robo-notas-telas.js', 'const ALUNOS', 'const roboApp');
const cardsNotas = NOTAS['/diario-classe__home'];
const paginas = Object.assign({}, PENTE, CHAMADA, NOTAS, { '/diario-classe__home': cardsNotas.replace('</body>', CHAMADA['/diario-classe__home'].replace(/^.*<body>|<\/body>.*$/g, '') + '</body>') });
const SCRIPT = ler('../app-android/android/app/src/main/assets/robo/sala-futuro-acoes.js').replace('var PASSO_MS = 3500', 'var PASSO_MS = 150');
const ORIG = 'https://sf.test';
const roboApp = `window.RoboApp={
 _g(k,d){return JSON.parse(localStorage.getItem(k)||d)},_s(k,v){localStorage.setItem(k,JSON.stringify(v))},
 tarefas(){return JSON.stringify(this._g('tarefas','[]'))}, notas(){return JSON.stringify(this._g('pedidos','[]'))}, parado(){return false},
 log(t){var l=this._g('log','[]');l.push(t);this._s('log',l)}, diagnostico(){},
 marcarNotas(id,i,c){var p=this._g('pedidos','[]');p.forEach(x=>{if(x.id===id)x.atividades[i][c]=true});this._s('pedidos',p)},
 concluirNotas(id,r){this._s('pedidos',this._g('pedidos','[]').filter(x=>x.id!==id));var R=this._g('res','{}');R[id]=JSON.parse(r);this._s('res',R);var o=this._g('ordem','[]');o.push(id);this._s('ordem',o)},
 concluir(id,parte){this._s('tarefas',this._g('tarefas','[]').filter(t=>t.id!==id));var o=this._g('ordem','[]');o.push(id+':'+parte);this._s('ordem',o)},
 falhou(id,parte,m){var l=this._g('falhas','[]');l.push(parte+' '+id+': '+m);this._s('falhas',l)}, terminou(r){this._s('fim',r||'fim')},
 guardarEstado(){}, lerEstado(){return ''} };`;
const aula = { id: 'A1', data: '2026-12-15', inicio: '07:00', fim: '', bimestre: 4, turmaId: '9', turma: '8º D', disciplina: 'Tec', faltosos: ['Ana Souza'], registro: 'x', feito: { registro: true } };
const lancar = { id: 'L1', tipo: 'lancar', data: '2026-12-08', turmaId: '9', turma: '8º C', disciplina: 'EMA', bimestre: 4, atividades: [{ nome: 'Seminário', tipo: 'Atividade', peso: 50, notas: [] }, { nome: 'Prova', tipo: 'Atividade', peso: 50, notas: [] }] };
const pente = { id: 'P1', tipo: 'pente', turmaId: 'pente', turma: 'Pente fino', disciplina: '', bimestre: '', datas: ['2026-12-04', '2026-12-09'] };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium' });
  const pg = await b.newPage({ viewport: { width: 1080, height: 1600 } });
  await pg.route(ORIG + '/**', r => { const u = new URL(r.request().url()); r.fulfill({ contentType: 'text/html', body: paginas[u.pathname] || '<html><body>nada</body></html>' }); });
  await pg.addInitScript(roboApp);
  pg.on('load', () => pg.evaluate(SCRIPT).catch(() => {}));
  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHOU') + ' ' + m); if (!c) process.exitCode = 1; };
  const ate = async f => { for (let i = 0; i < 400; i++) { if (await pg.evaluate(f).catch(() => null)) return true; await pg.waitForTimeout(100); } return false; };
  const rodar = async (pedidos, quando, chega) => {
    await pg.goto(ORIG + '/diario-classe__home');
    await pg.evaluate(p => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('pedidos', JSON.stringify(p)); }, pedidos);
    await pg.reload();
    ok(await ate(quando), 'chegou ao ponto de mandar os outros comandos');
    await pg.evaluate(c => { const p = JSON.parse(localStorage.getItem('pedidos')); localStorage.setItem('pedidos', JSON.stringify(p.concat(c.pedidos))); localStorage.setItem('tarefas', JSON.stringify(c.tarefas)); }, chega);
    await ate(() => localStorage.getItem('fim'));
    const o = await pg.evaluate(() => { const g = (k, d) => JSON.parse(localStorage.getItem(k) || d); return { fim: g('fim', '""'), ordem: g('ordem', '[]'), res: g('res', '{}'), falhas: g('falhas', '[]'), log: g('log', '[]'), gerados: localStorage.getItem('gerados'), salvou: localStorage.getItem('salvou') }; });
    if (process.env.VERBOSE) console.log(o.log.join('\n'));
    return o;
  };

  let o = await rodar([pente], () => (localStorage.getItem('gerados') || '').length > 0, { pedidos: [lancar], tarefas: [aula] });
  ok(o.ordem.join(',') === 'A1:chamada,L1,P1', 'chamada, depois cadastro, depois o pente: ' + o.ordem.join(','));
  ok(o.gerados === '0@2026-12-04;0@2026-12-09;1@2026-12-04;1@2026-12-09;', 'pente continuou sem repetir semana: ' + o.gerados);
  ok(o.res.P1 && o.res.P1.ok && o.res.P1.pente.turmas.every(t => t.semanas.length === 2 && t.semanas.every(x => !x.erro)), 'resultado do pente completo');
  ok(o.res.L1 && o.res.L1.ok, 'cadastro concluído: ' + JSON.stringify(o.res.L1));
  ok(o.salvou === '07:00;' && !o.falhas.length, 'chamada salva uma vez, sem falhas: ' + o.salvou + ' ' + o.falhas.join('|'));
  ok(o.log.some(l => /em pausa/.test(l)) && o.log.some(l => /Continuando o pente fino/.test(l)) && /^✅/.test(o.fim), 'log mostra a pausa e a volta');

  o = await rodar([lancar], () => /nome = /.test(localStorage.getItem('log') || ''), { pedidos: [], tarefas: [aula] });
  ok(o.ordem.join(',') === 'L1,A1:chamada' && o.res.L1.ok && !o.falhas.length, 'cadastro no meio não é interrompido: ' + o.ordem.join(',') + ' ' + JSON.stringify(o.res.L1));
  await b.close();
})();
