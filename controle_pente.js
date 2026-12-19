// controle_pente.js — aba "Pente diário" da página Controle (controle.js).
//
// De tempos em tempos (a cada N dias, escolhido pelo professor), o robô do app abre o
// relatório "Frequência e Registro de Aulas" da Sala do Futuro (Diário de Classe › Relatórios),
// turma por turma e semana por semana, cobrindo os últimos D dias. O relatório mostra, por
// dia e horário, se a chamada (marcador da esquerda) e o registro (da direita) foram feitos,
// e uma tabela-resumo por disciplina (aulas, frequências e registros lançados).
//
// Com isso a aba monta um relatório de todas as turmas que a Sala do Futuro lista e, quando
// algo falta numa aula que existe na grade do EdiProf, manda o robô lançar aquele dia de forma
// retroativa, com a MESMA regra de sempre (faltosos e conteúdo do registro, ver
// tarefasRoboSalaFuturo em app.js). Para não lançar às cegas, as outras aulas desses dias são
// marcadas como já feitas: o robô só mexe no que o relatório confirmou que falta.
//
// Dados:
//   data.controleAgenda.pente (nuvem) { horarios:[{dia,hora}], dias, lancar, ativo, ultima, ultimaEm, desde }
//   horarios: dias da semana e hora em que roda sozinho (ex.: segunda 11:00, terça 15:00).
//   data.controlePente (deste aparelho) { id, aparelho, inicio, fim, bases, resultado, lancados, erro }

const PENTE_MAX_DIAS = 30; // o app guarda as marcas de "feito" por 30 dias

function _cfgPente() {
    _agendaChecagemNotas();
    const a = data.controleAgenda;
    if (!a.pente || typeof a.pente !== 'object') a.pente = {};
    const c = a.pente;
    if (!Array.isArray(c.horarios)) c.horarios = [];
    c.horarios = c.horarios.filter(h => h && h.dia >= 0 && h.dia <= 6 && /^\d{2}:\d{2}$/.test(h.hora));
    c.dias = Math.min(PENTE_MAX_DIAS, Math.max(1, parseInt(c.dias) || 7));
    if (c.lancar === undefined) c.lancar = true;
    if (c.ativo === undefined) c.ativo = false;
    return c;
}

function _isoPente(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Dias úteis de (hoje - D) até ontem, e uma "Data Base" por semana (o último dia da semana
// que cai no período): o relatório mostra a semana até a Data Base.
function periodoPente(dias) {
    const hoje = new Date(_hojeControle() + 'T12:00:00');
    const lista = [];
    for (let k = dias; k >= 1; k--) {
        const d = new Date(hoje); d.setDate(d.getDate() - k);
        if (d.getDay() === 0 || d.getDay() === 6) continue;
        lista.push(_isoPente(d));
    }
    const porSemana = {};
    lista.forEach(d => { porSemana[_inicioDaSemana(d)] = d; });
    return { dias: lista, bases: Object.keys(porSemana).sort().map(k => porSemana[k]) };
}

function rodadaPente() {
    const r = data && data.controlePente;
    return r && typeof r === 'object' && r.id ? r : null;
}
function rodadaPenteAtiva() {
    const r = rodadaPente();
    if (!r || r.fim) return null;
    if (Date.now() - (r.inicio || 0) > RODADA_CONTROLE_VALIDADE) return null;
    return r;
}

async function iniciarPente(origem) {
    if (!controleNoApp()) { if (origem !== 'agendada') alert('O pente fino usa o robô do app do EdiProf no celular. Abra esta página pelo app.'); return false; }
    if (rodadaPenteAtiva()) { if (origem !== 'agendada') alert('O pente fino já está rodando.'); return false; }
    const cfg = _cfgPente();
    const per = periodoPente(cfg.dias);
    if (!per.bases.length) { if (origem !== 'agendada') alert('Não há dias úteis no período escolhido.'); return false; }
    if (origem !== 'agendada' && _roboPausadoControle()) {
        if (!confirm('O robô está PAUSADO neste aparelho, então o pente fino ficaria parado.\n\nRetomar o robô agora?')) return false;
        try { window.EdiProfApp.pausarRoboSalaFuturo(false); } catch (e) { }
    }
    const id = 'pente_' + Date.now();
    const pedido = { id, tipo: 'pente', controle: id, turmaId: 'pente', turma: 'Pente fino', disciplina: '', bimestre: '', datas: per.bases };
    data.controlePente = { id, aparelho: _aparelhoControle(), origem, inicio: Date.now(), fim: null, bases: per.bases, dias: per.dias, lancar: cfg.lancar };
    cfg.ultima = _hojeControle();
    cfg.ultimaEm = Date.now();
    if (!_enviarControle(pedido)) { data.controlePente.fim = Date.now(); data.controlePente.erro = 'O app não aceitou o pedido (atualize o app).'; }
    await persistirDados();
    if (typeof acompanharPedidosNotasSF === 'function') acompanharPedidosNotasSF();
    rerenderControle();
    return true;
}

async function rodarPenteAgora() {
    const cfg = _cfgPente();
    if (!confirm(`O robô vai abrir o relatório de Frequência e Registro de Aulas da Sala do Futuro e conferir os últimos ${cfg.dias} dia(s), turma por turma.${cfg.lancar ? '\n\nO que faltar numa aula da sua grade ele lança, com a regra de sempre.' : ''}\n\nPode começar?`)) return;
    await iniciarPente('manual');
}

// Rodada que ficou presa (o robô parou no meio e o resultado não volta): libera para rodar de
// novo, sem esperar as 3 h de validade.
async function liberarPente() {
    const r = rodadaPenteAtiva();
    if (!r) return rerenderControle();
    if (!confirm('Dar este pente fino por encerrado? Use se o robô parou no meio. Depois é só tocar em ▶ Rodar agora.')) return;
    r.fim = Date.now();
    r.erro = 'Liberado pelo professor (o robô não terminou a leitura).';
    await persistirDados();
    rerenderControle();
}

// Chamado por controleResultadoNotas (controle.js) quando o robô termina o pedido.
function controleResultadoPente(pedido, res) {
    const r = rodadaPente();
    if (!r || r.id !== pedido.controle) return;
    r.fim = Date.now();
    if (!res.ok) { r.erro = res.erro || 'falhou'; return; }
    r.resultado = res.pente || { turmas: [] };
    r.analise = analisarPente(r.resultado, r.dias || []);
    if (r.lancar && r.aparelho === _aparelhoControle()) r.lancados = lancarFaltasPente(r.analise);
    setTimeout(() => avisarFimPente(r), 300);
}

// ---------------------------------------------------------------- análise
// Mesmas regras do robô (sala-futuro-acoes.js) para casar turma e disciplina.
function serieLetraPente(t) {
    const m = _normRobo(t).match(/(\d)\s*[°ºª.]?\s*(?:ANO|SERIE|S|EM)?\s*([A-Z])\b/);
    return m ? m[1] + m[2] : '';
}
const _VAZIAS_PENTE = ['E', 'DE', 'DA', 'DO', 'DAS', 'DOS', 'EM', 'ENSINO', 'FUNDAMENTAL', 'MEDIO', 'ANOS', 'FINAIS', 'INICIAIS'];
function _palavrasPente(t) { return _normRobo(t).split(/[^A-Z0-9]+/).filter(w => w && !_VAZIAS_PENTE.includes(w) && !/^\d+$/.test(w)); }
function pontuarDisciplinaPente(discEdi, textoSed) {
    const sed = _palavrasPente(textoSed), edi = _palavrasPente(discEdi);
    if (!edi.length || !sed.length) return 0;
    let p = 0;
    edi.forEach(w => { if (sed.includes(w)) p += 3; else if (w.length >= 3 && sed.some(x => x.startsWith(w))) p += 2; });
    const sigla = sed.map(x => x[0]).join(''), siglaEdi = edi.join('');
    if (edi.length === 1 && siglaEdi.length >= 2 && siglaEdi.length <= 6 && sigla.startsWith(siglaEdi)) p += 4;
    return p;
}
function _minPente(h) { const m = String(h || '').match(/(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : NaN; }
// Mesmo horário de início, com folga de 10 min (a grade do Edi e a da SF podem diferir um pouco).
function _mesmoInicioPente(a, b) { const x = _minPente(a), y = _minPente(b); return !isNaN(x) && !isNaN(y) && Math.abs(x - y) <= 10; }
function _horaPente(texto) {
    const m = String(texto || '').match(/(\d{1,2})[:h](\d{2})/);
    return m ? m[1].padStart(2, '0') + ':' + m[2] : '';
}

// Uma linha por aula DA AGENDA DO PROFESSOR achada no relatório (pedido de 19/12: o relatório
// da SF traz a turma inteira, com as aulas dos outros professores; essas ficam fora):
// { turmaSF, data, horario, inicio, disciplina, chamada, registro, edi:{id, turma} }
function analisarPente(resultado, diasPeriodo) {
    const aulas = [];
    const foraAgenda = {};
    const hoje = _hojeControle();
    const periodo = new Set(diasPeriodo);
    const tarefasDoDia = {};
    const tarefas = d => tarefasDoDia[d] || (tarefasDoDia[d] = typeof tarefasRoboSalaFuturo === 'function' ? tarefasRoboSalaFuturo(d) : []);
    ((resultado && resultado.turmas) || []).forEach(tsf => {
        const sl = serieLetraPente(tsf.nome);
        (tsf.semanas || []).forEach(sem => {
            if (sem.erro) return;
            // Resumo da semana: disciplina com tudo lançado não precisa de marcador.
            const resumo = sem.resumo || [];
            const tudo = campo => resumo.length > 0 && resumo.every(x => !x || !x.aulas || x[campo] >= x.aulas);
            const completo = (disc, campo) => {
                if (tudo(campo)) return true;
                const r = disc ? resumo.filter(x => x && x.aulas > 0).map(x => ({ x, p: pontuarDisciplinaPente(x.disciplina, disc) })).sort((a, b) => b.p - a.p)[0] : null;
                return !!(r && r.p > 0 && r.x[campo] >= r.x.aulas);
            };
            (sem.linhas || []).forEach(l => {
                (l.celulas || []).forEach(c => {
                    if (!c.data || c.data >= hoje || (periodo.size && !periodo.has(c.data))) return;
                    const inicio = _horaPente(l.horario);
                    const disciplina = String(c.texto || '').replace(/[✓✔✗✘×]/g, '').trim();
                    const chamada = completo(disciplina, 'frequencias') ? true : c.chamada;
                    const registro = completo(disciplina, 'registros') ? true : c.registro;
                    // Aula da agenda do professor no Edi: mesmo dia, mesma série/letra e mesmo horário.
                    // Sem horário legível, só vale se a disciplina bater.
                    let cand = !sl ? [] : tarefas(c.data).filter(t => serieLetraPente(t.turma) === sl &&
                        (inicio ? _mesmoInicioPente(t.inicio, inicio) : (disciplina && pontuarDisciplinaPente(t.disciplina, disciplina) > 0)));
                    if (cand.length > 1 && disciplina) cand = cand.sort((a, b) => pontuarDisciplinaPente(b.disciplina, disciplina) - pontuarDisciplinaPente(a.disciplina, disciplina));
                    const t = cand[0] || null;
                    if (!t) { foraAgenda[tsf.nome] = (foraAgenda[tsf.nome] || 0) + 1; return; }
                    aulas.push({ turmaSF: tsf.nome, data: c.data, horario: l.horario, inicio, disciplina, chamada, registro,
                        edi: { id: t.id, turma: `${t.turma} ${t.disciplina}`.trim() } });
                });
            });
        });
    });
    aulas.sort((a, b) => (a.turmaSF + a.data + a.inicio).localeCompare(b.turmaSF + b.data + b.inicio));
    const ocultas = Object.values(foraAgenda).reduce((a, b) => a + b, 0);
    return { aulas, naoNoEdi: [], ocultas, turmasLidas: ((resultado && resultado.turmas) || []).map(t => ({ nome: t.nome, erro: t.erro || ((t.semanas || []).find(s => s.erro) || {}).erro || '' })) };
}

// Manda o robô lançar as partes que o relatório confirmou que faltam. As outras aulas dos
// mesmos dias ficam marcadas como feitas, para o robô não lançar às cegas.
function lancarFaltasPente(analise) {
    const faltas = analise.aulas.filter(a => a.edi && (a.chamada === false || a.registro === false));
    if (!faltas.length) return [];
    const dias = [...new Set(faltas.map(a => a.data))];
    dias.forEach(d => _roboAdicionarDia(d));
    try { enviarTarefasRoboApp(); } catch (e) { }
    const refazer = {};
    faltas.forEach(a => {
        if (a.chamada === false) refazer[a.edi.id + ':chamada'] = true;
        if (a.registro === false) refazer[a.edi.id + ':registro'] = true;
    });
    const lancados = [];
    dias.forEach(d => (tarefasRoboSalaFuturo(d) || []).forEach(t => ['chamada', 'registro'].forEach(parte => {
        try {
            if (refazer[t.id + ':' + parte]) { window.EdiProfApp.refazerRoboSalaFuturo(t.id, parte); lancados.push(t.id + ':' + parte); }
            else window.EdiProfApp.marcarFeitoRoboSalaFuturo(t.id, parte);
        } catch (e) { }
    })));
    try { window.EdiProfApp.rodarRoboSalaFuturo(); } catch (e) { }
    return lancados;
}

function resumoPente(r) {
    const an = (r && r.analise) || { aulas: [], naoNoEdi: [] };
    const ok = an.aulas.filter(a => a.chamada === true && a.registro === true).length;
    const faltam = an.aulas.filter(a => a.chamada === false || a.registro === false);
    const conferir = an.aulas.filter(a => (a.chamada === null || a.registro === null) && a.chamada !== false && a.registro !== false).length;
    return { total: an.aulas.length, ok, faltam: faltam.length, lancando: faltam.filter(a => a.edi).length, semEdi: faltam.filter(a => !a.edi).length, conferir, ocultas: an.ocultas || 0 };
}

function avisarFimPente(r) {
    if (r.aparelho !== _aparelhoControle()) return;
    rerenderControle();
    if (r.origem === 'agendada' && !r.erro) {
        const s = resumoPente(r);
        if (!s.faltam && !s.conferir) return;
    }
    const s = resumoPente(r);
    const msg = r.erro ? `Pente fino não terminou: ${r.erro}` :
        `Pente fino terminou: ${s.total} aula(s) conferida(s), ${s.ok} em dia.` +
        (s.lancando ? `\n${s.lancando} aula(s) com chamada ou registro faltando: o robô vai lançar.` : '') +
        (s.semEdi ? `\n${s.semEdi} aula(s) faltando que não estão na sua grade do Edi.` : '') +
        (s.conferir ? `\n${s.conferir} aula(s) que não consegui ler: confira no relatório.` : '');
    const naTela = document.getElementById('controle') && document.getElementById('controle').classList.contains('active');
    if (naTela) { alert(msg); return; }
    if (confirm(msg + '\n\nAbrir o Controle?')) { _abaControle = 'penteFino'; showScreen('controle'); }
}

async function verificarAgendaPente() {
    if (!controleDisponivel() || !controleNoApp() || !data || !window.dadosCarregados) return;
    const cfg = _cfgPente();
    if (!cfg.ativo || rodadaPenteAtiva()) return;
    const agora = Date.now();
    const ult = ultimoHorarioPente(cfg, agora);
    // Roda uma vez por horário vencido; o que venceu há mais de um dia (app fechado) não acumula.
    if (!ult || ult <= Math.max(cfg.ultimaEm || 0, cfg.desde || 0) || agora - ult > 24 * 3600 * 1000) return;
    await iniciarPente('agendada');
}

const DIAS_SEMANA_PENTE = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

// Última (ou próxima) vez de cada horário semanal, em ms.
function _ocorrenciaPente(h, agora, proxima) {
    const [hh, mm] = h.hora.split(':').map(Number);
    const d = new Date(agora);
    d.setHours(hh, mm, 0, 0);
    let dif = h.dia - d.getDay();
    if (proxima) { if (dif < 0 || (dif === 0 && d.getTime() <= agora)) dif += 7; }
    else { if (dif > 0 || (dif === 0 && d.getTime() > agora)) dif -= 7; }
    d.setDate(d.getDate() + dif);
    return d.getTime();
}
function ultimoHorarioPente(cfg, agora) {
    return cfg.horarios.length ? Math.max(...cfg.horarios.map(h => _ocorrenciaPente(h, agora, false))) : 0;
}
function proximoHorarioPente(cfg, agora) {
    return cfg.horarios.length ? Math.min(...cfg.horarios.map(h => _ocorrenciaPente(h, agora, true))) : 0;
}

async function adicionarHorarioPente() {
    const dia = parseInt((document.getElementById('penteDiaSemana') || {}).value);
    const hora = (document.getElementById('penteHora') || {}).value;
    if (!(dia >= 0 && dia <= 6) || !/^\d{2}:\d{2}$/.test(hora || '')) return alert('Escolha o dia da semana e a hora.');
    const cfg = _cfgPente();
    if (!cfg.horarios.some(h => h.dia === dia && h.hora === hora)) cfg.horarios.push({ dia, hora });
    cfg.horarios.sort((a, b) => (a.dia - b.dia) || a.hora.localeCompare(b.hora));
    cfg.ativo = true;
    cfg.desde = Date.now(); // não roda na hora por um horário que já passou nesta semana
    await persistirDados();
    rerenderControle();
}

async function removerHorarioPente(i) {
    const cfg = _cfgPente();
    cfg.horarios.splice(i, 1);
    await persistirDados();
    rerenderControle();
}

async function salvarCfgPente() {
    const cfg = _cfgPente();
    const v = id => (document.getElementById(id) || {}).value;
    cfg.dias = Math.min(PENTE_MAX_DIAS, Math.max(1, parseInt(v('penteDias')) || 7));
    cfg.lancar = !!(document.getElementById('penteLancar') || {}).checked;
    const ativo = !!(document.getElementById('penteAtivo') || {}).checked;
    if (ativo && !cfg.ativo) cfg.desde = Date.now();
    cfg.ativo = ativo;
    await persistirDados();
    rerenderControle();
}

let _penteMostrarTudo = false;
function alternarPenteTudo() { _penteMostrarTudo = !_penteMostrarTudo; rerenderControle(); }

function _nomeCurtoPente(n) { return String(n || '').replace(/\s+(Integral|Parcial|Regular|Anual|Ensino|Semestral)\b.*$/i, '').trim() || n; }

function _marcaPente(v) {
    return v === true ? '<span style="color:#276749;" title="Lançado">✓</span>'
        : v === false ? '<span style="color:#c53030; font-weight:bold;" title="Falta">✗</span>'
        : '<span style="color:#b7791f;" title="Não consegui ler">?</span>';
}

function htmlMacroPente() {
    const cfg = _cfgPente();
    const noApp = controleNoApp();
    const r = rodadaPente();
    const ativa = rodadaPenteAtiva();
    const proxima = cfg.ativo && cfg.horarios.length ? new Date(proximoHorarioPente(cfg, Date.now())) : null;
    const textoProxima = proxima ? `${DIAS_SEMANA_PENTE[proxima.getDay()].toLowerCase()}, ${proxima.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${proxima.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : '';
    const chips = cfg.horarios.length
        ? cfg.horarios.map((h, i) => `<span style="${_ESTILO_CHIP_CTL} background:#ebf4ff; color:#2b6cb0; margin:2px;">🕒 ${DIAS_SEMANA_PENTE[h.dia]} ${h.hora} <a href="#" onclick="removerHorarioPente(${i}); return false;" title="Tirar este horário" style="color:inherit; text-decoration:none; margin-left:4px;">✕</a></span>`).join('')
        : '<span style="font-size:12px; color:#7a869a;">Nenhum horário marcado.</span>';

    let estado = '';
    if (ativa) estado = `<div style="padding:8px; background:#fffbeb; border:1px solid #fbd38d; border-radius:8px; font-size:13px; margin:8px 0;">⏳ O robô está lendo o relatório da Sala do Futuro (${ativa.bases.length} semana(s) por turma), desde ${new Date(ativa.inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. ${ativa.aparelho === _aparelhoControle() ? '' : '(em outro aparelho)'}
        <a href="#" onclick="liberarPente(); return false;" style="font-size:12px; white-space:nowrap;">Travou? liberar</a></div>`;
    else if (r && r.erro) estado = `<p style="font-size:12px; color:#c53030; margin:8px 0;">❌ Último pente fino não terminou: ${escapeHtmlColar(r.erro)}</p>`;

    let relatorio = '';
    // Relatório salvo antes de 19/12 (trazia as aulas dos outros professores): refaz a análise.
    if (r && r.analise && r.analise.ocultas === undefined && r.resultado) r.analise = analisarPente(r.resultado, r.dias || []);
    if (r && r.analise && !ativa) {
        const s = resumoPente(r);
        const an = r.analise;
        const porTurma = {};
        an.aulas.forEach(a => { (porTurma[a.turmaSF] || (porTurma[a.turmaSF] = [])).push(a); });
        const lancados = new Set(r.lancados || []);
        const situacao = a => {
            if (a.chamada === true && a.registro === true) return '<span style="color:#276749;" title="Em dia">ok</span>';
            if (a.chamada === false || a.registro === false) {
                const vai = lancados.has(a.edi.id + ':chamada') || lancados.has(a.edi.id + ':registro');
                return vai ? '<span style="color:#2b6cb0;" title="O robô está lançando">🤖</span>' : '<span style="color:#c53030;" title="Falta lançar">falta</span>';
            }
            return '<span style="color:#b7791f;" title="Não consegui ler: confira na Sala do Futuro">?</span>';
        };
        const blocos = Object.keys(porTurma).map(nome => {
            const lista = porTurma[nome];
            const problemas = lista.filter(a => !(a.chamada === true && a.registro === true));
            const mostrar = _penteMostrarTudo ? lista : problemas;
            // Celular: dia e hora juntos, e a disciplina só quando a turma tem mais de uma sua.
            const variasDisc = new Set(lista.map(a => _normRobo(a.disciplina || ''))).size > 1;
            const linhas = mostrar.map(a => `<tr style="border-top:1px solid #edf2f7;">
                <td style="padding:4px 6px; white-space:nowrap;">${_dataBR(a.data).slice(0, 5)} <span style="color:#7a869a;">${escapeHtmlColar(a.inicio || a.horario)}</span>${variasDisc ? `<div style="font-size:11px; color:#5f6b7f; white-space:normal;">${escapeHtmlColar(a.disciplina || '-')}</div>` : ''}</td>
                <td style="padding:4px 6px; text-align:center;">${_marcaPente(a.chamada)}</td>
                <td style="padding:4px 6px; text-align:center;">${_marcaPente(a.registro)}</td>
                <td style="padding:4px 6px; font-size:12px; text-align:right;">${situacao(a)}</td></tr>`).join('');
            const turmaErro = (an.turmasLidas || []).find(t => t.nome === nome && t.erro);
            return `<div style="margin:10px 0;">
                <div style="font-weight:bold; font-size:13px;">${problemas.length ? '⚠️' : '✅'} ${escapeHtmlColar(_nomeCurtoPente(nome))} <span style="font-weight:normal; color:#7a869a; font-size:12px;">${lista.length - problemas.length}/${lista.length} aula(s) em dia</span></div>
                ${turmaErro ? `<div style="font-size:11px; color:#c53030;">❌ ${escapeHtmlColar(turmaErro.erro)}</div>` : ''}
                ${linhas ? `<div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; font-size:12px;"><thead><tr style="color:#5f6b7f;"><th style="text-align:left; padding:4px 6px;">Aula</th><th style="padding:4px 6px;">Chamada</th><th style="padding:4px 6px;">Registro</th><th style="text-align:left; padding:4px 6px;"></th></tr></thead><tbody>${linhas}</tbody></table></div>` : ''}
            </div>`;
        }).join('');
        // Turma sem aula da agenda no período só aparece se deu erro na leitura.
        const semAula = (an.turmasLidas || []).filter(t => !porTurma[t.nome] && t.erro).map(t => `<div style="font-size:12px; color:#c53030; margin:4px 0;">${escapeHtmlColar(_nomeCurtoPente(t.nome))}: ❌ ${escapeHtmlColar(t.erro)}</div>`).join('');
        const naoEdi = s.ocultas
            ? `<p style="font-size:11px; color:#7a869a; margin:8px 0 0;">Só aparecem as aulas da sua agenda no Edi. ${s.ocultas} aula(s) de outros professores (ou fora da sua grade) no relatório da Sala do Futuro ficaram de fora.</p>`
            : '';
        relatorio = `
            <p style="font-size:13px; margin:10px 0 4px;">Pente fino de ${new Date(r.fim).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} (${_dataBR(r.dias[0] || '')} a ${_dataBR(r.dias[r.dias.length - 1] || '')}): <strong>${s.ok}</strong> de ${s.total} aula(s) em dia${s.lancando ? ` · <strong>${s.lancando}</strong> sendo lançada(s) pelo robô` : ''}${s.conferir ? ` · <strong>${s.conferir}</strong> para conferir` : ''}.
            <a href="#" onclick="alternarPenteTudo(); return false;" style="font-size:12px;">${_penteMostrarTudo ? 'mostrar só o que falta' : 'mostrar todas as aulas'}</a></p>
            ${blocos}${semAula}${naoEdi}`;
    }

    return `
        <p style="font-size:12px; color:#5f6b7f; margin:0 0 10px;">O robô abre o relatório <em>Frequência e Registro de Aulas</em> da Sala do Futuro de cada turma e confere os últimos dias. O que faltar numa aula da sua grade ele lança com a regra de sempre (faltosos e conteúdo do registro), de forma retroativa. Ele só lê o relatório; só lança o que o relatório mostrou que falta.</p>
        <div class="no-print" style="display:flex; gap:10px; flex-wrap:wrap; align-items:center; font-size:13px;">
            <label style="display:flex; align-items:center; gap:4px;"><input type="checkbox" id="penteAtivo" ${cfg.ativo ? 'checked' : ''} onchange="salvarCfgPente()" style="margin:0;"> Rodar sozinho toda semana:</label>
            ${chips}
        </div>
        <div class="no-print" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; font-size:13px; margin-top:6px;">
            <select id="penteDiaSemana" style="max-width:140px;">${[1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}">${DIAS_SEMANA_PENTE[d]}</option>`).join('')}</select>
            <input type="time" id="penteHora" value="11:00" style="max-width:120px;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="adicionarHorarioPente()">+ Horário</button>
        </div>
        <div class="no-print" style="display:flex; gap:10px; flex-wrap:wrap; align-items:center; font-size:13px; margin-top:6px;">
            <span>Conferir os últimos</span>
            <input type="number" id="penteDias" min="1" max="${PENTE_MAX_DIAS}" value="${cfg.dias}" onchange="salvarCfgPente()" style="width:64px;"> dia(s)
            <label style="display:flex; align-items:center; gap:4px;"><input type="checkbox" id="penteLancar" ${cfg.lancar ? 'checked' : ''} onchange="salvarCfgPente()" style="margin:0;"> lançar o que faltar</label>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:8px;">
            ${noApp ? `<button type="button" class="btn btn-sm btn-primary" onclick="rodarPenteAgora()" ${ativa ? 'disabled' : ''}>▶ Rodar agora</button>` : ''}
            <span style="font-size:12px; color:#5f6b7f;">${proxima ? `Próximo: ${textoProxima} (o EdiProf precisa estar aberto no app nessa hora, ou ser aberto até o fim do dia).` : cfg.ativo ? 'Marque um dia e hora para rodar sozinho.' : 'Automático desligado.'}${cfg.ultima ? ` Último: ${_dataBR(cfg.ultima)}.` : ''}</span>
        </div>
        ${estado}
        ${relatorio}`;
}
