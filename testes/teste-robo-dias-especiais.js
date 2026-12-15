// Tarefas do robô (app.js, tarefasRoboSalaFuturo) e aba "Dias especiais" da página Controle
// (controle_dias.js). Pedido de 15/12/2026. Cobre:
//  - cada tarefa leva "libera" = início + 2 min e as assinaturas de faltosos/registro (sem nomes);
//  - dobradinha: uma tarefa por horário;
//  - a assinatura da chamada muda quando um faltoso ganha presença no Edi; registro genérico não tem;
//  - sábado letivo: o sábado segue a grade do dia escolhido (adicionado pela aba);
//  - registro igual: o mesmo texto em todas as aulas do dia (adicionado pela aba).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const URL = (process.env.PROFSIS_URL || 'http://localhost:8877') + '/index.html';
const CHROME = process.env.PROFSIS_CHROMIUM || '/opt/pw-browsers/chromium';
const FAKE_SRC = fs.readFileSync(path.join(__dirname, 'teste-robo-notas-sf.js'), 'utf8').match(/const FAKE = (\(\) => \{[\s\S]*?\n\};)/)[1].replace(/;$/, '');

(async () => {
  const b = await chromium.launch({ executablePath: CHROME });
  const p = await b.newPage();
  p.on('dialog', d => d.accept());
  p.on('pageerror', e => console.log('ERRO NA PÁGINA:', e.message));
  await p.addInitScript(`(${FAKE_SRC})()`);
  await p.addInitScript(() => {
    const extra = { agendarRoboSalaFuturo: (j) => { window.__agendadas = JSON.parse(j); }, estadoRoboSalaFuturo: () => '{}', configurarSyncRobo: () => {} };
    const espera = setInterval(() => { if (window.EdiProfApp) { Object.assign(window.EdiProfApp, extra); clearInterval(espera); } }, 1);
  });
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1800);
  const r = await p.evaluate(async () => {
    persistirDados = async () => {};
    window.dadosCarregados = true;
    configurarSyncRoboApp = () => {};
    // Quarta 16/12/2026: 8C Arte em dobradinha (07:00 e 07:50) e 9A Tec às 08:40.
    data = Object.assign(getInitialData(), {
      turmas: [{ id: 500, nome: '8º C', disciplina: 'Arte' }, { id: 501, nome: '9º A', disciplina: 'Tecnologia' }],
      configBimestres: [{ bim: 4, inicio: '2026-01-01', fim: '2030-12-31' }],
      estudantes: [{ id: 1, id_turma: 500, nome_completo: 'Ana Souza', status: 'Ativo' }, { id: 2, id_turma: 500, nome_completo: 'Bia Lima', status: 'Ativo' }],
      registrosAdministrativos: [{ tipo: 'Faltoso', estudanteId: 1 }, { tipo: 'Faltoso', estudanteId: 2 }],
      schoolGrade: [{ id: 'q1', diaSemana: 3, inicio: '07:00', fim: '07:50' }, { id: 'q2', diaSemana: 3, inicio: '07:50', fim: '08:40' }, { id: 'q3', diaSemana: 3, inicio: '08:40', fim: '09:30' }],
      horariosAulas: [{ id_bloco: 'q1', id_turma: 500, tipo: 'aula' }, { id_bloco: 'q2', id_turma: 500, tipo: 'aula' }, { id_bloco: 'q3', id_turma: 501, tipo: 'aula' }],
      controleAgenda: {}
    });
    currentUser = { uid: 'p1', roboSalaFuturo: true };
    renderProfessorPanel();
    const out = {};
    let t = tarefasRoboSalaFuturo('2026-12-16');
    out.n = t.length;
    out.libera = t.map(x => x.libera).join(',');
    out.dobradinha = t.filter(x => x.turmaId === '500').map(x => x.inicio).join(',');
    out.assinSemNome = t.every(x => /^[0-9a-f]{16}$/.test(x.assinChamada)) && !JSON.stringify(t.map(x => x.assinChamada)).includes('ANA');
    out.regGenericoSemAssin = t[0].origemRegistro === 'generico' && t[0].assinRegistro === '';
    const a0 = t[0].assinChamada;
    data.presencas = [{ id_estudante: 2, data: '2026-12-16', status: 'presente' }];
    t = tarefasRoboSalaFuturo('2026-12-16');
    out.assinMudou = t[0].assinChamada !== a0 && t[0].faltosos.join() === 'Ana Souza';
    data.registrosAula = [{ id_turma: 500, data: '2026-12-16', conteudo: 'Teatro de sombras' }];
    t = tarefasRoboSalaFuturo('2026-12-16');
    out.regDiaComAssin = /^[0-9a-f]{16}$/.test(t[0].assinRegistro);

    // Aba Dias especiais
    out.sabadoAntes = tarefasRoboSalaFuturo('2026-12-19').length;
    localStorage.setItem('controle_aba', 'diasEspeciais'); showScreen('controle');
    out.aba = /Sábado letivo/.test(document.getElementById('controle').innerText) && /Registro igual/.test(document.getElementById('controle').innerText);
    document.getElementById('sabadoLetivoData').value = '2026-12-18'; // sexta: recusa
    document.getElementById('sabadoLetivoSegue').value = '3';
    await adicionarSabadoLetivo();
    out.recusaSexta = !(data.controleAgenda.diasEspeciais.sabados || []).length;
    document.getElementById('sabadoLetivoData').value = '2026-12-19';
    document.getElementById('sabadoLetivoSegue').value = '3';
    await adicionarSabadoLetivo();
    t = tarefasRoboSalaFuturo('2026-12-19');
    out.sabado = t.length === 3 && t.every(x => x.data === '2026-12-19') && t[0].id.startsWith('2026-12-19_');
    out.sabadoNaLista = /19\/12\/2026 segue a grade de Quarta · 3 aula/.test(document.getElementById('controle').innerText);
    out.enviou = Array.isArray(window.__agendadas);
    document.getElementById('registroIgualData').value = '2026-12-16';
    document.getElementById('registroIgualTexto').value = 'Aplicação do SARESP.';
    await adicionarRegistroIgual();
    t = tarefasRoboSalaFuturo('2026-12-16');
    out.igual = t.every(x => x.registro === 'Aplicação do SARESP.' && x.origemRegistro === 'igual' && x.assinRegistro);
    await removerSabadoLetivo('2026-12-19');
    out.removeu = tarefasRoboSalaFuturo('2026-12-19').length === 0;
    return out;
  });
  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHOU') + ' ' + m); if (!c) process.exitCode = 1; };
  ok(r.n === 3 && r.dobradinha === '07:00,07:50', 'dobradinha: uma tarefa por horário (' + r.dobradinha + ')');
  ok(r.libera === '07:02,07:52,08:42', 'libera = início + 2 min: ' + r.libera);
  ok(r.assinSemNome, 'assinatura da chamada é um código curto, sem nomes');
  ok(r.regGenericoSemAssin, 'registro genérico não tem assinatura (não relança sozinho)');
  ok(r.assinMudou, 'faltoso com presença no Edi muda a assinatura da chamada');
  ok(r.regDiaComAssin, 'registro escrito no Edi tem assinatura');
  ok(r.sabadoAntes === 0, 'sábado sem marcação não tem aula');
  ok(r.aba, 'aba Dias especiais aparece no Controle');
  ok(r.recusaSexta, 'não aceita data que não é sábado');
  ok(r.sabado && r.sabadoNaLista, 'sábado letivo segue a grade da quarta');
  ok(r.enviou, 'tarefas mandadas ao app depois de salvar');
  ok(r.igual, 'registro igual em todas as aulas do dia');
  ok(r.removeu, 'tirar o sábado tira as aulas');
  await b.close();
})();
