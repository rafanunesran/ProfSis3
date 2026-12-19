// ABA "PENTE DIÁRIO" da página Controle (controle_pente.js), lado do EdiProf.
//
// Ponte do app simulada. Cobre: a frequência dispara o pente sozinho (um pedido "pente" com
// uma Data Base por semana); o resultado do robô vira o relatório por turma; o que falta numa
// aula da grade do Edi é mandado lançar (refazer só a parte que falta) e as outras aulas dos
// mesmos dias ficam marcadas como feitas (o robô não lança às cegas); disciplina que não
// está na agenda do professor fica fora do relatório; célula ilegível aparece e não é lançada.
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
  p.on('pageerror', e => console.log('ERRO NA PÁGINA:', e.message, (e.stack||'').split('\n').slice(1,3).join(' ')));
  await p.addInitScript(`(${FAKE_SRC})()`);
  await p.addInitScript(() => {
    window.__chamadas = [];
    const extra = {
      refazerRoboSalaFuturo: (id, parte) => window.__chamadas.push('refazer ' + id + ' ' + parte),
      marcarFeitoRoboSalaFuturo: (id, parte) => window.__chamadas.push('feito ' + id + ' ' + parte),
      rodarRoboSalaFuturo: () => window.__chamadas.push('rodar'),
      agendarRoboSalaFuturo: (j) => { window.__agendadas = JSON.parse(j); },
      estadoRoboSalaFuturo: () => '{}', configurarSyncRobo: () => {},
    };
    const espera = setInterval(() => { if (window.EdiProfApp) { Object.assign(window.EdiProfApp, extra); clearInterval(espera); } }, 1);
  });
  await p.goto(URL, { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(1800);

  const r = await p.evaluate(async () => {
    persistirDados = async () => {};
    window.dadosCarregados = true;
    configurarSyncRoboApp = () => {};
    data = Object.assign(getInitialData(), {
      turmas: [ { id:500, nome:'8º C', disciplina:'Arte' }, { id:501, nome:'8º C', disciplina:'Tecnologia' } ],
      configBimestres: [{ bim:4, inicio:'2026-01-01', fim:'2030-12-31' }],
      estudantes: [ { id:1, id_turma:500, nome_completo:'Ana Souza', status:'Ativo' } ],
      schoolGrade: [1,2,3,4,5].flatMap(d => [{ id:'a'+d, diaSemana:d, inicio:'07:00', fim:'07:50' }, { id:'b'+d, diaSemana:d, inicio:'07:50', fim:'08:40' }]),
      horariosAulas: [1,2,3,4,5].flatMap(d => [{ id_bloco:'a'+d, id_turma:500, tipo:'aula' }, { id_bloco:'b'+d, id_turma:501, tipo:'aula' }]),
      controleAgenda: { checagemNotas: { datas: [], feitas: {}, bimestre: 'auto' }, pente: { ativo:true, horarios:[{ dia: new Date().getDay(), hora:'00:00' }], dias:7, lancar:true } } });
    currentUser = { uid:'p1', roboSalaFuturo:true };
    renderProfessorPanel();
    const out = {};
    // horário marcado agora, para uma hora que já passou nesta semana: não dispara na hora
    const cfg0 = data.controleAgenda.pente;
    const salva = JSON.stringify(cfg0);
    cfg0.horarios = []; cfg0.desde = 0;
    localStorage.setItem('controle_aba', 'penteFino'); showScreen('controle');
    document.getElementById('penteDiaSemana').value = String(new Date().getDay()); document.getElementById('penteHora').value = '00:00';
    await adicionarHorarioPente();
    await verificarAgendaControle();
    out.naoDisparaNaHora = !window.__pedidos.some(x => x.tipo === 'pente');
    out.proximo = /Próximo: \S+, \d\d\/\d\d às 00:00/.test(document.getElementById('controle').innerText);
    Object.assign(data.controleAgenda.pente, JSON.parse(salva)); delete data.controleAgenda.pente.desde;
    const per = periodoPente(7);
    out.dias = per.dias;

    await verificarAgendaControle();
    const ped = window.__pedidos.find(x => x.tipo === 'pente');
    out.pedido = ped && { datas: ped.datas, bases: per.bases };
    out.ultima = data.controleAgenda.pente.ultima === getTodayString();
    // mesmo horário não roda duas vezes
    const n0 = window.__pedidos.length; data.controlePente.fim = Date.now();
    await verificarAgendaControle();
    out.umaVez = window.__pedidos.length === n0; data.controlePente.fim = null;
    localStorage.setItem('controle_aba', 'penteFino');
    showScreen('controle');
    out.lendo = /lendo o relatório/.test(document.getElementById('controle').innerText);

    // Resultado do robô: 8° C, uma semana. Últimos dias do período: no penúltimo falta o
    // registro de Arte, no último a chamada. Tecnologia sempre em dia. 7° B Geografia não existe
    // no Edi. Uma célula sem marcador legível.
    const d = per.dias, ult = d[d.length - 1], pen = d[d.length - 2], ant = d[d.length - 3];
    const linhaArte = { horario:'07:00 - 07:50', celulas: d.map(x => ({ data:x, texto:'Arte', chamada: x !== ult, registro: x !== pen })) };
    const linhaTec = { horario:'07:50 - 08:40', celulas: d.map(x => ({ data:x, texto:'Tecnologia', chamada: x === ant ? null : true, registro: x === ant ? null : true })) };
    const res = { turmas: [
      { nome:'8° Ano C Integral 9H Anual Ensino Fundamental de 9', semanas: [{ base: ult, dias: d,
        resumo: [{ disciplina:'Arte', aulas:d.length, frequencias:d.length - 1, registros:d.length - 1 }, { disciplina:'Tecnologia', aulas:d.length, frequencias:d.length - 1, registros:d.length - 1 }],
        linhas: [linhaArte, linhaTec] }] },
      { nome:'7° Ano B Integral 9H Anual Ensino Fundamental de 9', semanas: [{ base: ult, dias: d,
        resumo: [{ disciplina:'Geografia', aulas:1, frequencias:0, registros:0 }],
        linhas: [{ horario:'09:00 - 09:50', celulas: [{ data: ult, texto:'Geografia', chamada:false, registro:false }] }] }] } ] };
    window.__pedidos = [];
    window.__resultados[ped.id] = { ok:true, pedido: ped, pente: res };
    await verificarResultadosNotasSF();
    await new Promise(r => setTimeout(r, 600));
    const an = data.controlePente.analise;
    out.total = an.aulas.length;
    out.faltasEdi = an.aulas.filter(a => a.edi && (a.chamada === false || a.registro === false)).map(a => a.data + ':' + a.edi.id + ':' + a.chamada + '/' + a.registro);
    out.ocultas = an.ocultas; out.semEdi = an.aulas.filter(a => !a.edi).length;
    out.conferir = an.aulas.filter(a => a.chamada === null).map(a => a.data + ':' + a.disciplina);
    out.chamadas = window.__chamadas.slice();
    out.diasExtras = _roboDiasExtras().sort();
    out.texto = document.getElementById('controle').innerText;
    out.d = { ult, pen, ant };
    return out;
  });

  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHOU') + ' ' + m); if (!c) process.exitCode = 1; };
  const { ult, pen, ant } = r.d;
  const idA = x => `${x}_a${new Date(x + 'T12:00:00').getDay()}_500`, idB = x => `${x}_b${new Date(x + 'T12:00:00').getDay()}_501`;
  ok(r.pedido && JSON.stringify(r.pedido.datas) === JSON.stringify(r.pedido.bases) && r.pedido.datas.length >= 1 && r.ultima, 'horário semanal (dia + hora) dispara o pente com uma Data Base por semana: ' + (r.pedido && r.pedido.datas));
  ok(r.lendo, 'aba mostra o robô lendo');
  ok(r.naoDisparaNaHora && r.proximo, 'horário semanal novo não dispara por hora já passada; mostra o próximo (dia e hora)');
  ok(r.umaVez, 'cada horário roda uma vez só');
  ok(r.total === r.dias.length * 2, 'uma linha por aula da agenda do professor (outras ficam fora): ' + r.total);
  ok(JSON.stringify(r.faltasEdi) === JSON.stringify([`${pen}:${idA(pen)}:true/false`, `${ult}:${idA(ult)}:false/true`]), 'faltas casadas com a aula do Edi (dia, horário, turma): ' + r.faltasEdi);
  ok(r.ocultas === 1 && r.semEdi === 0, 'aula fora da agenda (Geografia de outro professor) não entra no relatório: ' + r.ocultas);
  ok(r.conferir.length === 1 && r.conferir[0] === ant + ':Tecnologia', 'célula ilegível fica para conferir: ' + r.conferir);
  const esperado = [`refazer ${idA(pen)} registro`, `refazer ${idA(ult)} chamada`];
  ok(esperado.every(x => r.chamadas.includes(x)) && r.chamadas.filter(x => /^refazer/.test(x)).length === 2, 'refaz só as partes que faltam: ' + r.chamadas.filter(x => /^refazer/.test(x)));
  ok([`feito ${idA(pen)} chamada`, `feito ${idA(ult)} registro`, `feito ${idB(pen)} chamada`, `feito ${idB(ult)} registro`].every(x => r.chamadas.includes(x)), 'as outras aulas desses dias ficam marcadas como feitas');
  ok(!r.chamadas.some(x => x.includes(ant)), 'dia sem falta confirmada não é tocado (nem a célula ilegível)');
  ok(r.chamadas[r.chamadas.length - 1] === 'rodar' && JSON.stringify(r.diasExtras) === JSON.stringify([pen, ult].sort()), 'dias entram na fila do robô e ele roda');
  ok(/2 sendo lançada\(s\) pelo robô/.test(r.texto) && /1 aula\(s\) de outros professores/.test(r.texto) && !/Geografia/.test(r.texto) && !/7° Ano B/.test(r.texto), 'relatório na aba');
  ok(dialogos.some(d => /Pente fino terminou/.test(d) && /o robô vai lançar/.test(d)), 'aviso no fim: ' + JSON.stringify(dialogos));
  await b.close();
})();
