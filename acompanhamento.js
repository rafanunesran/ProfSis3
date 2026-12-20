// ============================================================================
//  ACOMPANHAMENTO PEDAGÓGICO (aba 🧭 da turma) — tela. A lógica pura está em
//  acompanhamento_operacoes.js.
//
//  Quatro partes, todas só sobre o que JÁ está registrado no EdiProf:
//   🚦 Radar        alerta precoce por estudante (presença, faltas seguidas, média parcial,
//                   ocorrências, compensações, atividades sem nota), com os motivos.
//   🗳️ Pré-conselho situação, parecer (texto sugerido sem IA) e encaminhamentos por
//                   estudante e bimestre; imprime a ata da turma.
//   👪 Família e observações  contatos com a família, observações de sala, intervenções
//                   e elogios, com "retomar em" (lembrete no Início) e bilhete de convocação.
//   🎲 Sala de aula sorteio de estudante (sem repetir, só presentes) e temporizador.
//
//  Dados novos (camada PESSOAL, cifrada, como notas e ocorrências — ver CAMPOS_PESSOAIS):
//   data.preConselho     = [{ id, id_turma, bimestre, id_estudante, situacao, parecer,
//                             encaminhamentos: [ids], atualizadoEm }]
//   data.acompanhamentos = [{ id, id_turma, id_estudante, data, tipo, meio, relato,
//                             combinado, retomarEm, concluido, autor, removido, atualizadoEm }]
//  Apagar = `removido: true` (a junção entre aparelhos ressuscitaria um registro tirado
//  da lista). Nada aqui muda nota, chamada ou ocorrência existentes.
// ============================================================================

const _ac = { sub: 'radar', bim: null, filtro: 'todos', estFiltro: '', editando: null, incluirFaltosos: false, sorteado: null };

function _acEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function _acId() {
    return (typeof novoId === 'function') ? novoId() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
function _acHoje() { return getTodayString(); }
// Limites do radar: os da gestão (data.limitesRadar, copiado do painel da gestão) ou o padrão.
function _acLimites() { return acompNormalizarLimites(typeof data !== 'undefined' && data ? data.limitesRadar : null); }
function _acN(n) { return String(n).replace('.', ','); }
function _acTextoCriterios(L) {
    return `🔴 presença &lt; ${_acN(L.presencaRisco)}%, ${L.consecRisco}+ aulas seguidas com falta, média &lt; ${_acN(L.mediaRisco)} ou ${L.ocorrRisco}+ ocorrências; `
        + `🟡 presença &lt; ${_acN(L.presencaAtencao)}%, ${L.consecAtencao}+ aulas seguidas, média &lt; ${_acN(L.mediaAtencao)}, ocorrência, `
        + `${L.compAtencao}+ compensações pendentes ou ${L.semNotaAtencao}+ atividades sem nota. ${L.atencoesViramRisco} pontos de atenção juntos viram risco.`;
}

// --- Calendário ------------------------------------------------------------
function _acBimestres() {
    return (data.configBimestres || []).filter(c => c && c.bim && c.inicio && c.fim)
        .filter(c => typeof dataEhDoAnoAtivo !== 'function' || dataEhDoAnoAtivo(c.fim))
        .slice().sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
}
// Bimestre de hoje; fora dos bimestres, o último que já começou; sem nenhum, o 1º.
function _acBimHoje() {
    const hoje = _acHoje(), bims = _acBimestres();
    const dentro = bims.find(c => hoje >= c.inicio && hoje <= c.fim);
    if (dentro) return parseInt(dentro.bim);
    const passados = bims.filter(c => c.inicio <= hoje);
    if (passados.length) return parseInt(passados[passados.length - 1].bim);
    return bims.length ? parseInt(bims[0].bim) : 1;
}
function _acCfgBim(bim) { return _acBimestres().find(c => parseInt(c.bim) === parseInt(bim)) || null; }

// --- Estudantes -------------------------------------------------------------
function _acEstudantes(turmaId) {
    const tid = turmaId != null ? turmaId : turmaAtual;
    return (data.estudantes || []).filter(e => String(e.id_turma) === String(tid) && estudanteAtivo(e))
        .sort((a, b) => compararNomes(a.nome_completo, b.nome_completo));
}
function _acTurma(turmaId) {
    const tid = turmaId != null ? turmaId : turmaAtual;
    return (data.turmas || []).find(t => String(t.id) === String(tid)) || null;
}
function _acNomeTurma(t) { return t ? `${t.nome || ''}${t.disciplina ? ' · ' + t.disciplina : ''}` : ''; }

// --- Indicadores de um estudante (turma, bimestre) --------------------------
// Calcula tudo de uma vez para a turma (memoiza o que é da turma).
function _acIndicadoresTurma(turmaId, bim) {
    const hoje = _acHoje();
    const estudantes = _acEstudantes(turmaId);
    const ids = new Set(estudantes.map(e => String(e.id)));
    const bims = _acBimestres();
    const cfg = _acCfgBim(bim);
    const inicioAno = bims.length ? bims[0].inicio : null;
    const fimAno = bims.length ? bims[bims.length - 1].fim : null;
    const ateHoje = fimAno && hoje > fimAno ? fimAno : hoje;

    // Aulas previstas no ano até hoje (base da presença) — uma vez por turma.
    let totalAno = 0;
    try { if (inicioAno && ateHoje >= inicioAno) totalAno = calcularTotalAulasPrevistas(turmaId, inicioAno, ateHoje); } catch (e) { totalAno = 0; }

    // Dias de aula da turma: os da grade do professor até o último dia com chamada gravada
    // (chamada com todos presentes não grava nada, então o dia da grade conta como presença),
    // mais qualquer dia com falta/presença ou registro de aula gravado. Usa todos os
    // estudantes da turma (também os inativos) para achar os dias gravados.
    const idsTodos = new Set((data.estudantes || []).filter(e => String(e.id_turma) === String(turmaId)).map(e => String(e.id)));
    const diasAula = new Set();
    (data.presencas || []).forEach(p => { if (idsTodos.has(String(p.id_estudante)) && p.data) diasAula.add(p.data); });
    (data.registrosAula || []).forEach(r => { if (String(r.id_turma) === String(turmaId) && r.data) diasAula.add(r.data); });
    const gravados = Array.from(diasAula).filter(d => d <= hoje).sort();
    const ultimoGravado = gravados.length ? gravados[gravados.length - 1] : null;
    if (inicioAno && ultimoGravado && ultimoGravado >= inicioAno) {
        const d = new Date(inicioAno + 'T12:00:00'), fimD = new Date(ultimoGravado + 'T12:00:00');
        while (d <= fimD) {
            const ds = d.toISOString().slice(0, 10);
            const w = d.getDay();
            if (w >= 1 && w <= 6) { try { if (getAulasNoDia(turmaId, ds) > 0) diasAula.add(ds); } catch (x) {} }
            d.setDate(d.getDate() + 1);
        }
    }
    const diasAno = Array.from(diasAula).filter(d => (!inicioAno || d >= inicioAno) && d <= hoje);

    // Atividades do bimestre (para média parcial), com o estado global trocado só durante a conta.
    const trabalhos = (data.trabalhos || []).filter(t => String(t.id_turma) === String(turmaId) && (parseInt(t.bimestre) === parseInt(bim) || (!t.bimestre && parseInt(bim) === 1)));
    const AUTOMATICOS = ['compensacao', 'caderno_auto', 'participacao', 'avaliacao_gestor'];

    const t0 = turmaAtual, b0 = (typeof currentBimestreTrabalhos !== 'undefined') ? currentBimestreTrabalhos : 1;
    const linhas = [];
    try {
        turmaAtual = _acTurma(turmaId) ? _acTurma(turmaId).id : turmaId;
        currentBimestreTrabalhos = parseInt(bim);
        estudantes.forEach(e => {
            const sid = String(e.id);
            // Atestados (datas cobertas).
            const justificadas = new Set();
            let aulasAtestado = 0;
            (data.registrosAdministrativos || []).filter(r => r.tipo === 'Atestado' && !r.arquivado && String(r.estudanteId) === sid && r.data).forEach(r => {
                const ini = new Date(r.data + 'T12:00:00');
                const dias = Math.max(1, parseInt(r.dias) || 1);
                for (let i = 0; i < dias; i++) {
                    const d = new Date(ini); d.setDate(d.getDate() + i);
                    const ds = d.toISOString().slice(0, 10);
                    if (justificadas.has(ds)) continue;
                    justificadas.add(ds);
                    if (inicioAno && ds >= inicioAno && ds <= ateHoje) { try { aulasAtestado += getAulasNoDia(turmaId, ds); } catch (x) {} }
                }
            });
            const faltasDatas = new Set();
            let faltasPeso = 0, faltasBim = 0;
            (data.presencas || []).forEach(p => {
                if (String(p.id_estudante) !== sid || p.status !== 'falta' || !p.data) return;
                faltasDatas.add(p.data);
                if (cfg && p.data >= cfg.inicio && p.data <= cfg.fim) faltasBim++;
                if (inicioAno && p.data >= inicioAno && p.data <= ateHoje && !justificadas.has(p.data)) {
                    let n = 0; try { n = getAulasNoDia(turmaId, p.data); } catch (x) {}
                    faltasPeso += n || 1;
                }
            });
            const base = totalAno - aulasAtestado;
            const presencaPct = base >= 10 ? Math.max(0, Math.min(100, (base - faltasPeso) / base * 100)) : null;
            const faltasConsec = acompFaltasConsecutivas(diasAno, faltasDatas, justificadas);
            const maiorSeq = acompMaiorSequencia(diasAno, faltasDatas, justificadas);

            // Média parcial: só atividades com nota (vazio não conta como zero aqui).
            let somaP = 0, somaPesos = 0, semNota = 0, somaSimples = 0, nSimples = 0;
            trabalhos.forEach(t => {
                let v = '';
                try { v = valorNotaTrabalho(t, e.id, notaDoEstudante(t.id, e.id)); } catch (x) { v = ''; }
                const n = acompNumero(v);
                if (n === null) { if (!AUTOMATICOS.includes(t.tipo)) semNota++; return; }
                const peso = parseFloat(t.peso) || 0;
                somaP += n * peso; somaPesos += peso;
                somaSimples += n; nSimples++;
            });
            const media = somaPesos > 0 ? somaP / somaPesos : (nSimples ? somaSimples / nSimples : null);

            const noBim = (d) => cfg && d && d >= cfg.inicio && d <= cfg.fim;
            const ocs = (data.ocorrencias || []).filter(o => (o.ids_estudantes || []).some(x => String(x) === sid) && noBim(o.data));
            const ocorrDisc = ocs.filter(o => o.tipo !== 'rapida').length;
            const ocorrRapidas = ocs.length - ocorrDisc;
            const atrasosBim = (data.atrasos || []).filter(a => String(a.id_estudante) === sid && noBim(a.data)).length;
            const compPendentes = (data.compensacoes || []).filter(c => String(c.id_estudante) === sid && (c.status === 'pendente' || c.status === 'notificado')).length;
            const regs = (data.acompanhamentos || []).filter(r => !r.removido && String(r.id_estudante) === sid && noBim(r.data));
            const elogios = regs.filter(r => r.tipo === 'elogio').length;
            const contatosFamilia = regs.filter(r => r.tipo === 'familia').length;

            const ind = { presencaPct, faltasConsec, maiorSeq, media, ocorrDisc, ocorrRapidas, compPendentes, semNota, faltasBim, atrasosBim, elogios, contatosFamilia, nAtividades: trabalhos.length };
            const cl = acompClassificar(ind, _acLimites());
            linhas.push(Object.assign({ id: e.id, nome: e.nome_completo, estudante: e }, ind, cl));
        });
    } finally {
        turmaAtual = t0;
        currentBimestreTrabalhos = b0;
    }
    return { linhas: acompOrdenar(linhas), cfg, totalAno, diasChamada: diasAno.length };
}

// --- Gravação ---------------------------------------------------------------
let _acTimerGravar = null;
function _acGravar(imediato) {
    clearTimeout(_acTimerGravar);
    if (imediato) return persistirDados();
    _acTimerGravar = setTimeout(() => { persistirDados(); }, 700);
}

// ============================================================================
//  TELA DA ABA
// ============================================================================
function renderAcompanhamento() {
    const el = document.getElementById('tabAcompanhamento');
    if (!el) return;
    if (_ac.bim == null) _ac.bim = _acBimHoje();
    if (_ac.turma !== turmaAtual) { _ac.turma = turmaAtual; _ac.estFiltro = ''; _ac.editando = null; _ac.sorteado = null; }
    const sub = (id, rot) => `<button class="btn btn-sm ${_ac.sub === id ? 'btn-primary' : 'btn-secondary'}" onclick="_ac.sub='${id}'; renderAcompanhamento()">${rot}</button>`;
    const bims = _acBimestres();
    const opBims = (bims.length ? bims.map(c => parseInt(c.bim)) : [1, 2, 3, 4])
        .map(b => `<option value="${b}" ${b === parseInt(_ac.bim) ? 'selected' : ''}>${b}º bimestre</option>`).join('');
    const seletorBim = (_ac.sub === 'radar' || _ac.sub === 'conselho')
        ? `<label style="display:inline-flex; align-items:center; gap:6px; margin:0; font-size:13px;">Bimestre <select onchange="_ac.bim=parseInt(this.value); renderAcompanhamento()" style="width:auto; margin:0;">${opBims}</select></label>` : '';

    let corpo = '';
    try {
        if (_ac.sub === 'radar') corpo = _acHtmlRadar();
        else if (_ac.sub === 'conselho') corpo = _acHtmlConselho();
        else if (_ac.sub === 'registros') corpo = _acHtmlRegistros();
        else corpo = _acHtmlSala();
    } catch (e) {
        console.error('[Acompanhamento]', e);
        corpo = `<p class="empty-state">Não consegui montar esta parte agora (${_acEsc(e.message)}). Os seus dados não foram alterados.</p>`;
    }
    el.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; justify-content:space-between; margin:10px 0 14px;">
            <div style="display:flex; flex-wrap:wrap; gap:6px;">
                ${sub('radar', '🚦 Radar')}${sub('conselho', '🗳️ Pré-conselho')}${sub('registros', '👪 Família e observações')}${sub('sala', '🎲 Sala de aula')}
            </div>
            ${seletorBim}
        </div>
        ${corpo}`;
}

// --- 🚦 RADAR ---------------------------------------------------------------
function _acHtmlRadar() {
    const r = _acIndicadoresTurma(turmaAtual, _ac.bim);
    const linhas = r.linhas;
    if (!linhas.length) return '<p class="empty-state">Nenhum estudante ativo nesta turma.</p>';
    const cont = { risco: 0, atencao: 0, ok: 0 };
    linhas.forEach(l => cont[l.nivel]++);
    const vis = linhas.filter(l => _ac.filtro === 'todos' || l.nivel === _ac.filtro);
    const chip = (id, rot) => `<button class="btn btn-sm ${_ac.filtro === id ? 'btn-primary' : 'btn-secondary'}" onclick="_ac.filtro='${id}'; renderAcompanhamento()">${rot}</button>`;
    const fmtPct = (p) => p === null ? '<span style="color:var(--text-3)" title="Menos de 10 aulas previstas na grade até hoje">—</span>' : `${Math.round(p)}%`;
    const fmtMed = (m) => m === null ? '<span style="color:var(--text-3)">—</span>' : String(m.toFixed(1)).replace('.', ',');
    const corNivel = { risco: '#fff5f5', atencao: '#fffaf0', ok: 'transparent' };
    return `
        <div style="font-size:13px; color:#5f6b7f; margin-bottom:10px;">
            Alerta precoce com o que já está registrado: presença no ano, faltas seguidas, média parcial do bimestre (só atividades com nota),
            ocorrências, compensações e atividades sem nota. Não muda nenhuma nota nem chamada.
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:10px;">
            ${chip('todos', `Todos (${linhas.length})`)}${chip('risco', `🔴 Risco (${cont.risco})`)}${chip('atencao', `🟡 Atenção (${cont.atencao})`)}${chip('ok', `🟢 Em dia (${cont.ok})`)}
            <button class="btn btn-sm btn-secondary" onclick="imprimirRadarAcomp()">🖨️ Imprimir</button>
        </div>
        <div style="overflow-x:auto;">
        <table style="font-size:13px; width:100%;">
            <thead><tr><th></th><th>Estudante</th><th title="Presença no ano, descontando atestados">Presença</th><th title="Aulas seguidas com falta (as mais recentes)">Seguidas</th><th title="Média parcial do bimestre (só atividades com nota)">Média</th><th title="Ocorrências disciplinares no bimestre">Ocorr.</th><th>Motivos</th><th></th></tr></thead>
            <tbody>
            ${vis.map(l => `
                <tr style="background:${corNivel[l.nivel]};">
                    <td title="${ACOMP_NIVEIS[l.nivel].rotulo}">${ACOMP_NIVEIS[l.nivel].icone}</td>
                    <td><a href="#" onclick="event.preventDefault(); abrirEstudanteDetalhe(${argOnclick(l.id)})">${_acEsc(l.nome)}</a></td>
                    <td>${fmtPct(l.presencaPct)}</td>
                    <td>${l.faltasConsec || 0}</td>
                    <td>${fmtMed(l.media)}${l.semNota ? ` <span style="font-size:11px; color:#5f6b7f;" title="Atividades sem nota">(${l.semNota} s/ nota)</span>` : ''}</td>
                    <td>${l.ocorrDisc || 0}</td>
                    <td style="font-size:12px; color:#3d4759;">${l.motivos.length ? l.motivos.map(m => _acEsc(m.texto)).join('; ') : '—'}</td>
                    <td style="white-space:nowrap;"><button class="btn btn-sm btn-secondary" title="Registrar contato com a família ou observação" onclick="novoRegistroAcomp(${argOnclick(l.id)})">👪</button></td>
                </tr>`).join('')}
            </tbody>
        </table>
        </div>
        ${!vis.length ? '<p class="empty-state">Nenhum estudante neste filtro.</p>' : ''}
        <p style="font-size:11px; color:#5f6b7f; margin-top:8px;">
            Critérios${data.limitesRadar ? ' (definidos pela gestão)' : ''}: ${_acTextoCriterios(_acLimites())}
            ${r.diasChamada ? `Chamadas consideradas no ano: ${r.diasChamada}.` : 'Ainda não há chamadas gravadas nesta turma.'}
        </p>`;
}

function imprimirRadarAcomp() {
    const r = _acIndicadoresTurma(turmaAtual, _ac.bim);
    const t = _acTurma();
    const lin = r.linhas.filter(l => l.nivel !== 'ok');
    const corpo = `
        <h2 style="margin-bottom:4px;">Radar de acompanhamento · ${_acEsc(_acNomeTurma(t))}</h2>
        <p style="margin-top:0; color:#555;">${_ac.bim}º bimestre · emitido em ${formatDate(_acHoje())} · ${lin.length} de ${r.linhas.length} estudantes pedem acompanhamento</p>
        <table style="width:100%; border-collapse:collapse; font-size:12px;" border="1" cellpadding="5">
            <thead><tr><th>Nível</th><th>Estudante</th><th>Presença</th><th>Seguidas</th><th>Média</th><th>Motivos</th><th style="width:28%;">Encaminhamento</th></tr></thead>
            <tbody>${lin.map(l => `<tr><td>${ACOMP_NIVEIS[l.nivel].icone} ${ACOMP_NIVEIS[l.nivel].rotulo}</td><td>${_acEsc(l.nome)}</td><td>${l.presencaPct === null ? '—' : Math.round(l.presencaPct) + '%'}</td><td>${l.faltasConsec || 0}</td><td>${l.media === null ? '—' : String(l.media.toFixed(1)).replace('.', ',')}</td><td>${l.motivos.map(m => _acEsc(m.texto)).join('; ')}</td><td></td></tr>`).join('') || '<tr><td colspan="7">Nenhum estudante em risco ou atenção.</td></tr>'}</tbody>
        </table>`;
    _acAbrirImpressao(corpo);
}

function _acAbrirImpressao(html, voltarPara) {
    const el = document.getElementById('conteudoRelatorio');
    if (!el) return;
    el.innerHTML = `<div style="padding:20px; color:#111; font-family:Arial, sans-serif;">${html}</div>`;
    // O "← Voltar" da tela de impressão leva à turma; para a gestão, volta aos Registros
    // e depois devolve o botão como era (as outras impressões contam com ele).
    const btn = document.querySelector('#relatorioImpressao > button.btn-secondary');
    if (btn && voltarPara) {
        const original = btn.getAttribute('onclick');
        btn.onclick = () => { btn.setAttribute('onclick', original); showScreen(voltarPara); };
    }
    showScreen('relatorioImpressao');
}

// --- 🗳️ PRÉ-CONSELHO -------------------------------------------------------
function _acParecerDe(estId, bim, criar) {
    if (!Array.isArray(data.preConselho)) data.preConselho = [];
    let p = data.preConselho.find(x => String(x.id_turma) === String(turmaAtual) && parseInt(x.bimestre) === parseInt(bim) && String(x.id_estudante) === String(estId));
    if (!p && criar) {
        p = { id: _acId(), id_turma: turmaAtual, bimestre: parseInt(bim), id_estudante: estId, situacao: '', parecer: '', encaminhamentos: [] };
        data.preConselho.push(p);
    }
    return p || null;
}

function _acHtmlConselho() {
    const r = _acIndicadoresTurma(turmaAtual, _ac.bim);
    const linhas = r.linhas.slice().sort((a, b) => compararNomes(a.nome, b.nome));
    if (!linhas.length) return '<p class="empty-state">Nenhum estudante ativo nesta turma.</p>';
    const preenchidos = linhas.filter(l => { const p = _acParecerDe(l.id, _ac.bim); return p && (p.situacao || p.parecer); }).length;
    return `
        <div style="font-size:13px; color:#5f6b7f; margin-bottom:10px;">
            Prepare o conselho de classe: situação, parecer e encaminhamentos de cada estudante. “✨ Sugerir” escreve o parecer só com os registros
            (frequência, notas, ocorrências), sem IA, e você ajusta. Tudo é salvo sozinho.
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:12px; align-items:center;">
            <span style="font-size:13px;"><strong>${preenchidos}</strong> de ${linhas.length} preenchidos</span>
            <button class="btn btn-sm btn-secondary" onclick="sugerirTodosPareceresAcomp()" title="Preenche só quem ainda está em branco">✨ Sugerir para quem está em branco</button>
            <button class="btn btn-sm btn-primary" onclick="imprimirAtaPreConselhoAcomp()">🖨️ Ata de pré-conselho</button>
        </div>
        ${linhas.map(l => {
            const p = _acParecerDe(l.id, _ac.bim) || { situacao: '', parecer: '', encaminhamentos: [] };
            const id = _acEsc(String(l.id));
            const enc = new Set(p.encaminhamentos || []);
            const sugEnc = new Set(acompSugerirEncaminhamentos(l, _acLimites()));
            return `
            <div class="card" style="padding:12px; margin-bottom:10px; border-left:4px solid ${l.nivel === 'risco' ? '#e53e3e' : (l.nivel === 'atencao' ? '#d69e2e' : '#38a169')};">
                <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; align-items:center;">
                    <strong>${ACOMP_NIVEIS[l.nivel].icone} ${_acEsc(l.nome)}</strong>
                    <span style="font-size:12px; color:#5f6b7f;">Presença ${l.presencaPct === null ? '—' : Math.round(l.presencaPct) + '%'} · ${l.faltasBim} falta(s) no bim. · Média ${l.media === null ? '—' : String(l.media.toFixed(1)).replace('.', ',')} · ${l.ocorrDisc} ocorr.</span>
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:8px;">
                    <label style="margin:0; font-size:13px;">Situação
                        <select style="width:auto; margin:0 0 0 4px;" onchange="salvarCampoConselhoAcomp(${argOnclick(l.id)}, 'situacao', this.value)">
                            ${Object.keys(ACOMP_SITUACOES).map(k => `<option value="${k}" ${p.situacao === k ? 'selected' : ''}>${ACOMP_SITUACOES[k]}</option>`).join('')}
                        </select>
                    </label>
                    <button class="btn btn-sm btn-secondary" onclick="sugerirParecerAcomp(${argOnclick(l.id)})">✨ Sugerir</button>
                </div>
                <textarea id="acParecer_${id}" rows="3" style="margin-top:8px; font-size:13px;" placeholder="Parecer do professor"
                    onchange="salvarCampoConselhoAcomp(${argOnclick(l.id)}, 'parecer', this.value)">${_acEsc(p.parecer)}</textarea>
                <div style="display:flex; flex-wrap:wrap; gap:4px 12px; font-size:12px; margin-top:6px;">
                    ${ACOMP_ENCAMINHAMENTOS.map(x => `<label style="margin:0; display:inline-flex; gap:4px; align-items:center; ${sugEnc.has(x.id) && !enc.has(x.id) ? 'color:#c05621;' : ''}" ${sugEnc.has(x.id) && !enc.has(x.id) ? 'title="Sugerido pelos registros"' : ''}>
                        <input type="checkbox" style="width:auto; margin:0;" ${enc.has(x.id) ? 'checked' : ''} onchange="alternarEncaminhamentoAcomp(${argOnclick(l.id)}, '${x.id}', this.checked)">${x.rotulo}${sugEnc.has(x.id) && !enc.has(x.id) ? ' •' : ''}</label>`).join('')}
                </div>
            </div>`;
        }).join('')}
        <p style="font-size:11px; color:#5f6b7f;">• em laranja: encaminhamento sugerido pelos registros, ainda não marcado.</p>`;
}

function salvarCampoConselhoAcomp(estId, campo, valor) {
    const p = _acParecerDe(estId, _ac.bim, true);
    p[campo] = valor;
    _acGravar();
}

function alternarEncaminhamentoAcomp(estId, enc, marcado) {
    const p = _acParecerDe(estId, _ac.bim, true);
    const s = new Set(p.encaminhamentos || []);
    if (marcado) s.add(enc); else s.delete(enc);
    p.encaminhamentos = Array.from(s);
    _acGravar();
}

function _acLinhaDe(estId) {
    return _acIndicadoresTurma(turmaAtual, _ac.bim).linhas.find(l => String(l.id) === String(estId));
}

function sugerirParecerAcomp(estId) {
    const l = _acLinhaDe(estId);
    if (!l) return;
    const p = _acParecerDe(estId, _ac.bim, true);
    const texto = acompSugerirParecer(l.nome, l, _ac.bim, _acLimites());
    if (p.parecer && p.parecer.trim() && p.parecer.trim() !== texto && !confirm('Trocar o parecer escrito pelo texto sugerido?')) return;
    p.parecer = texto;
    if (!p.situacao) p.situacao = acompSituacaoSugerida(l.nivel);
    if (!(p.encaminhamentos || []).length) p.encaminhamentos = acompSugerirEncaminhamentos(l, _acLimites());
    _acGravar(true);
    renderAcompanhamento();
}

function sugerirTodosPareceresAcomp() {
    const r = _acIndicadoresTurma(turmaAtual, _ac.bim);
    let n = 0;
    r.linhas.forEach(l => {
        const p = _acParecerDe(l.id, _ac.bim, true);
        if (p.parecer && p.parecer.trim()) return;
        p.parecer = acompSugerirParecer(l.nome, l, _ac.bim, _acLimites());
        if (!p.situacao) p.situacao = acompSituacaoSugerida(l.nivel);
        if (!(p.encaminhamentos || []).length) p.encaminhamentos = acompSugerirEncaminhamentos(l, _acLimites());
        n++;
    });
    _acGravar(true);
    renderAcompanhamento();
    alert(n ? `${n} parecer(es) sugerido(s). Revise antes do conselho.` : 'Todos já tinham parecer escrito; nada foi trocado.');
}

function imprimirAtaPreConselhoAcomp() {
    const r = _acIndicadoresTurma(turmaAtual, _ac.bim);
    const t = _acTurma();
    const linhas = r.linhas.slice().sort((a, b) => compararNomes(a.nome, b.nome));
    const rot = {}; ACOMP_ENCAMINHAMENTOS.forEach(x => rot[x.id] = x.rotulo);
    const cont = { adequado: 0, atencao: 0, critico: 0, '': 0 };
    const encCont = {};
    linhas.forEach(l => {
        const p = _acParecerDe(l.id, _ac.bim) || {};
        cont[p.situacao || ''] = (cont[p.situacao || ''] || 0) + 1;
        (p.encaminhamentos || []).forEach(e => encCont[e] = (encCont[e] || 0) + 1);
    });
    const prof = (typeof currentUser !== 'undefined' && currentUser && currentUser.nome) ? currentUser.nome : '';
    const corpo = `
        <h2 style="margin-bottom:4px;">Pré-conselho de classe · ${_acEsc(_acNomeTurma(t))}</h2>
        <p style="margin-top:0; color:#555;">${_ac.bim}º bimestre · ${prof ? 'Professor(a): ' + _acEsc(prof) + ' · ' : ''}emitido em ${formatDate(_acHoje())}</p>
        <p style="font-size:13px;"><strong>Resumo:</strong> ${linhas.length} estudantes · 🟢 ${cont.adequado} adequados · 🟡 ${cont.atencao} em atenção · 🔴 ${cont.critico} críticos${cont[''] ? ` · ${cont['']} sem avaliação` : ''}.
        ${Object.keys(encCont).length ? '<br><strong>Encaminhamentos:</strong> ' + Object.keys(encCont).map(k => `${_acEsc(rot[k] || k)} (${encCont[k]})`).join(' · ') : ''}</p>
        <table style="width:100%; border-collapse:collapse; font-size:11.5px;" border="1" cellpadding="4">
            <thead><tr><th>Nº</th><th>Estudante</th><th>Pres.</th><th>Faltas bim.</th><th>Média</th><th>Ocorr.</th><th>Situação</th><th>Parecer</th><th>Encaminhamentos</th></tr></thead>
            <tbody>${linhas.map((l, i) => {
                const p = _acParecerDe(l.id, _ac.bim) || {};
                return `<tr><td>${i + 1}</td><td>${_acEsc(l.nome)}</td><td>${l.presencaPct === null ? '—' : Math.round(l.presencaPct) + '%'}</td><td>${l.faltasBim}</td><td>${l.media === null ? '—' : String(l.media.toFixed(1)).replace('.', ',')}</td><td>${l.ocorrDisc}</td><td>${_acEsc(ACOMP_SITUACOES[p.situacao || ''] || '—')}</td><td>${_acEsc(p.parecer || '')}</td><td>${(p.encaminhamentos || []).map(e => _acEsc(rot[e] || e)).join(', ')}</td></tr>`;
            }).join('')}</tbody>
        </table>
        <p style="margin-top:30px; font-size:12px;">Média parcial = só atividades com nota lançada no EdiProf. Registro auxiliar; o lançamento oficial é feito nos sistemas da SEDUC.</p>
        <p style="margin-top:40px;">______________________________________<br>Assinatura</p>`;
    _acAbrirImpressao(corpo);
}

// --- 👪 FAMÍLIA E OBSERVAÇÕES ----------------------------------------------
function _acRegistrosTurma() {
    const ids = new Set((data.estudantes || []).filter(e => String(e.id_turma) === String(turmaAtual)).map(e => String(e.id)));
    return (data.acompanhamentos || []).filter(r => !r.removido && (String(r.id_turma) === String(turmaAtual) || ids.has(String(r.id_estudante))))
        .sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
}

function novoRegistroAcomp(estId) {
    _ac.sub = 'registros';
    _ac.editando = { id: null, id_estudante: estId != null ? estId : '', data: _acHoje(), tipo: 'familia', meio: 'Telefone', relato: '', combinado: '', retomarEm: '' };
    if (typeof showTurmaTab === 'function' && document.getElementById('tabAcompanhamento') && document.getElementById('tabAcompanhamento').style.display === 'none') {
        const btn = document.querySelector('#turmaDetalhe nav .turma-nav-btn[data-aba="acompanhamento"]');
        if (btn) { btn.click(); return; }
    }
    renderAcompanhamento();
    setTimeout(() => { const f = document.getElementById('acFormRegistro'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 50);
}

function editarRegistroAcomp(id) {
    const r = (data.acompanhamentos || []).find(x => String(x.id) === String(id));
    if (!r) return;
    _ac.editando = Object.assign({}, r);
    renderAcompanhamento();
}

function _acHtmlRegistros() {
    const ests = _acEstudantes();
    const todos = _acRegistrosTurma();
    const lista = todos.filter(r => !_ac.estFiltro || String(r.id_estudante) === String(_ac.estFiltro));
    const nomeDe = (id) => { const e = (data.estudantes || []).find(x => String(x.id) === String(id)); return e ? e.nome_completo : 'Estudante'; };
    const hoje = _acHoje();
    const ed = _ac.editando;
    const form = ed ? `
        <div id="acFormRegistro" class="card" style="padding:12px; margin-bottom:12px; background:var(--surface-2, #f6f8fb);">
            <h4 style="margin-top:0;">${ed.id ? '✏️ Editar registro' : '➕ Novo registro'}</h4>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:8px;">
                <label style="margin:0;">Estudante<select id="acRegEst">${ests.map(e => `<option value="${_acEsc(e.id)}" ${String(e.id) === String(ed.id_estudante) ? 'selected' : ''}>${_acEsc(e.nome_completo)}</option>`).join('')}</select></label>
                <label style="margin:0;">Tipo<select id="acRegTipo" onchange="document.getElementById('acRegMeioBox').style.display = this.value==='familia' ? '' : 'none'">${Object.keys(ACOMP_TIPOS_REGISTRO).map(k => `<option value="${k}" ${ed.tipo === k ? 'selected' : ''}>${ACOMP_TIPOS_REGISTRO[k].icone} ${ACOMP_TIPOS_REGISTRO[k].rotulo}</option>`).join('')}</select></label>
                <label style="margin:0;">Data<input type="date" id="acRegData" value="${_acEsc(ed.data || hoje)}"></label>
                <label id="acRegMeioBox" style="margin:0; ${ed.tipo === 'familia' ? '' : 'display:none;'}">Meio<select id="acRegMeio">${ACOMP_MEIOS.map(m => `<option ${ed.meio === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
            </div>
            <label style="margin:8px 0 0;">O que aconteceu / motivo<textarea id="acRegRelato" rows="3">${_acEsc(ed.relato)}</textarea></label>
            <label style="margin:8px 0 0;">Combinado / retorno<textarea id="acRegCombinado" rows="2" placeholder="Ex.: a família vai acompanhar as tarefas; volto a conversar em 15 dias">${_acEsc(ed.combinado)}</textarea></label>
            <label style="margin:8px 0 0; max-width:240px;">Retomar em (lembrete no Início)<input type="date" id="acRegRetomar" value="${_acEsc(ed.retomarEm || '')}"></label>
            <div style="display:flex; gap:6px; margin-top:10px; flex-wrap:wrap;">
                <button class="btn btn-primary btn-sm" onclick="salvarRegistroAcomp()">Salvar</button>
                <button class="btn btn-secondary btn-sm" onclick="_ac.editando=null; renderAcompanhamento()">Cancelar</button>
            </div>
        </div>` : `<button class="btn btn-primary btn-sm" style="margin-bottom:12px;" onclick="novoRegistroAcomp()">➕ Novo registro</button>`;

    const pendentes = todos.filter(r => acompRetornoPendente(r, hoje));
    return `
        <div style="font-size:13px; color:#5f6b7f; margin-bottom:10px;">
            Contatos com a família, observações de sala, intervenções e elogios. Ficam na ficha do estudante e entram no parecer do pré-conselho.
            Com “retomar em”, o lembrete aparece no Início no dia marcado.
        </div>
        ${pendentes.length ? `<div style="background:#fffaf0; border-left:4px solid #ed8936; padding:8px 12px; border-radius:6px; margin-bottom:10px; font-size:13px;">⏰ <strong>${pendentes.length}</strong> retorno(s) para fazer: ${pendentes.map(r => _acEsc(nomeDe(r.id_estudante))).join(', ')}</div>` : ''}
        ${form}
        <div style="display:flex; gap:8px; align-items:center; margin-bottom:8px; flex-wrap:wrap;">
            <label style="margin:0; font-size:13px;">Filtrar <select style="width:auto; margin:0;" onchange="_ac.estFiltro=this.value; renderAcompanhamento()">
                <option value="">Todos os estudantes</option>
                ${ests.map(e => `<option value="${_acEsc(e.id)}" ${String(e.id) === String(_ac.estFiltro) ? 'selected' : ''}>${_acEsc(e.nome_completo)}</option>`).join('')}
            </select></label>
            <span style="font-size:12px; color:#5f6b7f;">${lista.length} registro(s)</span>
        </div>
        ${lista.length ? lista.map(r => {
            const tp = ACOMP_TIPOS_REGISTRO[r.tipo] || { icone: '📝', rotulo: r.tipo };
            const pend = acompRetornoPendente(r, hoje);
            return `
            <div class="card" style="padding:10px 12px; margin-bottom:8px; ${pend ? 'border-left:4px solid #ed8936;' : ''}">
                <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                    <div><strong>${tp.icone} ${_acEsc(nomeDe(r.id_estudante))}</strong> <span style="font-size:12px; color:#5f6b7f;">· ${tp.rotulo}${r.meio && r.tipo === 'familia' ? ' (' + _acEsc(r.meio) + ')' : ''} · ${formatDate(r.data)}${r.autor ? ' · ' + _acEsc(r.autor) : ''}</span></div>
                    <div style="display:flex; gap:4px; flex-wrap:wrap;">
                        ${r.retomarEm && !r.concluido ? `<button class="btn btn-sm btn-secondary" onclick="concluirRetornoAcomp(${argOnclick(r.id)})" title="Marcar o retorno como feito">✔ Retorno feito</button>` : ''}
                        ${r.tipo === 'familia' ? `<button class="btn btn-sm btn-secondary" onclick="imprimirConvocacaoAcomp(${argOnclick(r.id)})" title="Bilhete de convocação para a família">🖨️ Bilhete</button>` : ''}
                        <button class="btn btn-sm btn-secondary" onclick="editarRegistroAcomp(${argOnclick(r.id)})">✏️</button>
                        <button class="btn btn-sm btn-danger" onclick="removerRegistroAcomp(${argOnclick(r.id)})">🗑️</button>
                    </div>
                </div>
                ${r.relato ? `<div style="font-size:13px; margin-top:6px; white-space:pre-wrap;">${_acEsc(r.relato)}</div>` : ''}
                ${r.combinado ? `<div style="font-size:12px; margin-top:6px; color:#276749; background:#f0fff4; padding:4px 8px; border-radius:4px; white-space:pre-wrap;"><strong>Combinado:</strong> ${_acEsc(r.combinado)}</div>` : ''}
                ${r.retomarEm ? `<div style="font-size:12px; margin-top:4px; color:${pend ? '#c05621' : '#5f6b7f'};">${r.concluido ? '✔ Retorno feito' : '⏰ Retomar em ' + formatDate(r.retomarEm)}</div>` : ''}
            </div>`;
        }).join('') : '<p class="empty-state">Nenhum registro ainda.</p>'}`;
}

async function salvarRegistroAcomp() {
    const ed = _ac.editando;
    if (!ed) return;
    const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
    const estId = val('acRegEst');
    if (!estId) { alert('Escolha o estudante.'); return; }
    const relato = val('acRegRelato').trim();
    if (!relato) { alert('Escreva o que aconteceu ou o motivo.'); return; }
    const est = (data.estudantes || []).find(e => String(e.id) === String(estId) && String(e.id_turma) === String(turmaAtual));
    const reg = {
        id_turma: turmaAtual,
        id_estudante: est ? est.id : estId,
        data: val('acRegData') || _acHoje(),
        tipo: val('acRegTipo') || 'observacao',
        meio: val('acRegTipo') === 'familia' ? val('acRegMeio') : '',
        relato,
        combinado: val('acRegCombinado').trim(),
        retomarEm: val('acRegRetomar') || ''
    };
    if (!Array.isArray(data.acompanhamentos)) data.acompanhamentos = [];
    if (ed.id) {
        const r = data.acompanhamentos.find(x => String(x.id) === String(ed.id));
        if (r) { Object.assign(r, reg); if (r.retomarEm !== ed.retomarEm) r.concluido = false; }
    } else {
        reg.id = _acId();
        reg.autor = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.nome || '' : '';
        reg.concluido = false;
        data.acompanhamentos.push(reg);
    }
    _ac.editando = null;
    await _acGravar(true);
    renderAcompanhamento();
}

async function concluirRetornoAcomp(id) {
    const r = (data.acompanhamentos || []).find(x => String(x.id) === String(id));
    if (!r) return;
    r.concluido = true;
    await _acGravar(true);
    if (document.getElementById('tabAcompanhamento')) renderAcompanhamento();
    const dash = document.getElementById('dashboard');
    if (dash && dash.classList.contains('active')) renderCardAcompDashboard();
}

async function removerRegistroAcomp(id) {
    if (!confirm('Apagar este registro?')) return;
    const r = (data.acompanhamentos || []).find(x => String(x.id) === String(id));
    if (!r) return;
    r.removido = true;            // não tira da lista: a junção com outro aparelho o traria de volta
    r.relato = ''; r.combinado = '';
    await _acGravar(true);
    renderAcompanhamento();
}

function _acNomeEscola() {
    const h = document.querySelector('.app-brand h1');
    const t = h ? h.textContent.replace(/^\s*EdiProf\s*-\s*/i, '').trim() : '';
    return /sistema escolar/i.test(t) ? '' : t;
}

function imprimirConvocacaoAcomp(id) {
    const r = (data.acompanhamentos || []).find(x => String(x.id) === String(id));
    if (!r) return;
    const e = (data.estudantes || []).find(x => String(x.id) === String(r.id_estudante));
    const t = _acTurma(r.id_turma) || _acTurma();
    const escola = _acNomeEscola();
    const prof = (typeof currentUser !== 'undefined' && currentUser && currentUser.nome) ? currentUser.nome : '';
    const via = (n) => `
        <div style="border:1px dashed #888; padding:18px 22px; margin-bottom:24px; font-size:14px; line-height:1.6;">
            <div style="display:flex; justify-content:space-between;"><strong>${_acEsc(escola || 'Escola: ______________________________')}</strong><span style="font-size:11px; color:#666;">${n}ª via</span></div>
            <h3 style="margin:10px 0;">Convocação / comunicado à família</h3>
            <p>Senhores responsáveis por <strong>${_acEsc(e ? e.nome_completo : '')}</strong>, turma <strong>${_acEsc(t ? t.nome : '')}</strong>:</p>
            <p>Solicitamos o comparecimento à escola no dia ____/____/______, às ____h____, para conversarmos sobre:</p>
            <p style="border-left:3px solid #ccc; padding-left:10px; white-space:pre-wrap;">${_acEsc(r.relato || '')}</p>
            <p>Caso não seja possível comparecer, por favor entre em contato com a escola para combinarmos outro horário.</p>
            <p style="margin-top:22px;">${_acEsc(prof)}${t && t.disciplina ? ' · ' + _acEsc(t.disciplina) : ''}<br>Data: ${formatDate(_acHoje())}</p>
            <p style="margin-top:22px;">Ciente do responsável: _____________________________________</p>
        </div>`;
    _acAbrirImpressao(via(1) + via(2));
}

// --- 🎲 SALA DE AULA --------------------------------------------------------
function _acChaveSorteio() { return 'ediprof_sorteio_' + turmaAtual + '_' + _acHoje(); }
function _acPresentesHoje() {
    const hoje = _acHoje();
    return _acEstudantes().filter(e => _ac.incluirFaltosos || !isEstudanteFalta(e.id, hoje));
}

function _acHtmlSala() {
    const presentes = _acPresentesHoje();
    let ja = [];
    try { ja = JSON.parse(sessionStorage.getItem(_acChaveSorteio()) || '[]'); } catch (e) { ja = []; }
    const jaValidos = ja.filter(id => presentes.some(e => String(e.id) === String(id)));
    const sorteado = _ac.sorteado ? (data.estudantes || []).find(e => String(e.id) === String(_ac.sorteado)) : null;
    return `
        <div class="grid">
            <div class="card" style="padding:14px; text-align:center;">
                <h3 style="margin-top:0;">🎲 Sorteio de estudante</h3>
                <div id="acSorteioNome" style="font-size:clamp(22px, 5vw, 40px); font-weight:700; min-height:56px; margin:10px 0; color:var(--accent-text, #1b4488);">${sorteado ? _acEsc(sorteado.nome_completo) : '—'}</div>
                <button class="btn btn-primary" onclick="sortearEstudanteAcomp()">🎲 Sortear</button>
                <button class="btn btn-secondary btn-sm" onclick="sessionStorage.removeItem(_acChaveSorteio()); _ac.sorteado=null; renderAcompanhamento()">↺ Recomeçar</button>
                <p style="font-size:12px; color:#5f6b7f; margin-top:10px;">Sem repetir até todos saírem · já saíram ${jaValidos.length} de ${presentes.length}</p>
                <label style="font-size:12px; display:inline-flex; gap:6px; align-items:center; margin:0;"><input type="checkbox" style="width:auto; margin:0;" ${_ac.incluirFaltosos ? 'checked' : ''} onchange="_ac.incluirFaltosos=this.checked; renderAcompanhamento()"> Incluir quem tem falta hoje</label>
            </div>
            <div class="card" style="padding:14px; text-align:center;">
                <h3 style="margin-top:0;">⏱️ Temporizador</h3>
                <div style="display:flex; flex-wrap:wrap; gap:6px; justify-content:center; margin-bottom:10px;">
                    ${[1, 3, 5, 10, 15, 20].map(m => `<button class="btn btn-sm btn-secondary" onclick="abrirTemporizadorAcomp(${m * 60})">${m} min</button>`).join('')}
                </div>
                <div style="display:flex; gap:6px; justify-content:center; align-items:center; flex-wrap:wrap;">
                    <input type="number" id="acTimerMin" min="1" max="180" value="7" style="width:80px; margin:0;"> min
                    <button class="btn btn-sm btn-primary" onclick="abrirTemporizadorAcomp((parseInt(document.getElementById('acTimerMin').value)||1)*60)">Iniciar</button>
                    <button class="btn btn-sm btn-secondary" onclick="abrirTemporizadorAcomp(0)">⏱️ Cronômetro</button>
                </div>
                <p style="font-size:12px; color:#5f6b7f; margin-top:10px;">Abre em tela cheia para projetar; toca um aviso no fim.</p>
            </div>
        </div>`;
}

function sortearEstudanteAcomp() {
    const presentes = _acPresentesHoje();
    if (!presentes.length) { alert('Nenhum estudante para sortear.'); return; }
    let ja = [];
    try { ja = JSON.parse(sessionStorage.getItem(_acChaveSorteio()) || '[]'); } catch (e) { ja = []; }
    const r = acompSortear(presentes.map(e => e.id), ja);
    try { sessionStorage.setItem(_acChaveSorteio(), JSON.stringify(r.ja)); } catch (e) {}
    // Pequena animação de "roleta" antes de mostrar.
    const el = document.getElementById('acSorteioNome');
    let n = 0;
    const giro = setInterval(() => {
        if (el) el.textContent = presentes[Math.floor(Math.random() * presentes.length)].nome_completo;
        if (++n >= 10) {
            clearInterval(giro);
            _ac.sorteado = r.id;
            renderAcompanhamento();
        }
    }, 70);
}

// Temporizador em tela cheia (sobreposição). total = 0 → cronômetro (conta para cima).
const _acTimer = { total: 0, restante: 0, rodando: false, intervalo: null, fimEm: 0, inicioEm: 0, acumulado: 0 };
function abrirTemporizadorAcomp(total) {
    fecharTemporizadorAcomp();
    _acTimer.total = total; _acTimer.restante = total; _acTimer.acumulado = 0;
    const ov = document.createElement('div');
    ov.id = 'acTimerOverlay';
    ov.style.cssText = 'position:fixed; inset:0; z-index:99999; background:#0f172a; color:#fff; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:24px;';
    ov.innerHTML = `
        <div id="acTimerVisor" style="font-size:min(28vw, 40vh); font-weight:700; font-variant-numeric:tabular-nums; line-height:1;">${acompFormatarTempo(total)}</div>
        <div style="display:flex; gap:10px; flex-wrap:wrap; justify-content:center;">
            <button class="btn btn-primary" id="acTimerBtn" onclick="alternarTemporizadorAcomp()">⏸ Pausar</button>
            ${total ? '<button class="btn btn-secondary" onclick="somarTemporizadorAcomp(60)">+1 min</button>' : ''}
            <button class="btn btn-secondary" onclick="abrirTemporizadorAcomp(${total})">↺ Reiniciar</button>
            <button class="btn btn-danger" onclick="fecharTemporizadorAcomp()">✕ Fechar</button>
        </div>`;
    document.body.appendChild(ov);
    try { if (ov.requestFullscreen) ov.requestFullscreen().catch(() => {}); } catch (e) {}
    _acIniciarContagem();
}
function _acIniciarContagem() {
    _acTimer.rodando = true;
    _acTimer.inicioEm = Date.now();
    if (_acTimer.total) _acTimer.fimEm = Date.now() + _acTimer.restante * 1000;
    clearInterval(_acTimer.intervalo);
    _acTimer.intervalo = setInterval(_acTique, 250);
    _acTique();
}
function _acTique() {
    const v = document.getElementById('acTimerVisor');
    if (!v) { clearInterval(_acTimer.intervalo); return; }
    if (!_acTimer.total) {
        const seg = _acTimer.acumulado + (_acTimer.rodando ? (Date.now() - _acTimer.inicioEm) / 1000 : 0);
        v.textContent = acompFormatarTempo(Math.floor(seg));
        return;
    }
    const rest = _acTimer.rodando ? Math.max(0, (_acTimer.fimEm - Date.now()) / 1000) : _acTimer.restante;
    v.textContent = acompFormatarTempo(Math.ceil(rest));
    const ov = document.getElementById('acTimerOverlay');
    if (ov) ov.style.background = rest <= 10 && rest > 0 ? '#7c2d12' : (rest <= 0 ? '#b91c1c' : '#0f172a');
    if (_acTimer.rodando && rest <= 0) {
        _acTimer.rodando = false; _acTimer.restante = 0;
        clearInterval(_acTimer.intervalo);
        const b = document.getElementById('acTimerBtn'); if (b) b.textContent = '⏹ Tempo esgotado';
        _acBipe();
    }
}
function alternarTemporizadorAcomp() {
    const b = document.getElementById('acTimerBtn');
    if (_acTimer.rodando) {
        _acTimer.rodando = false;
        if (_acTimer.total) _acTimer.restante = Math.max(0, (_acTimer.fimEm - Date.now()) / 1000);
        else _acTimer.acumulado += (Date.now() - _acTimer.inicioEm) / 1000;
        clearInterval(_acTimer.intervalo);
        if (b) b.textContent = '▶ Continuar';
    } else {
        if (_acTimer.total && _acTimer.restante <= 0) return;
        _acIniciarContagem();
        if (b) b.textContent = '⏸ Pausar';
    }
}
function somarTemporizadorAcomp(seg) {
    if (!_acTimer.total) return;
    _acTimer.total += seg;
    if (_acTimer.rodando) _acTimer.fimEm += seg * 1000;
    else { _acTimer.restante += seg; const b = document.getElementById('acTimerBtn'); if (b) b.textContent = '▶ Continuar'; }
    _acTique();
}
function fecharTemporizadorAcomp() {
    clearInterval(_acTimer.intervalo);
    _acTimer.rodando = false;
    const ov = document.getElementById('acTimerOverlay');
    if (ov) ov.remove();
    try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch (e) {}
}
function _acBipe() {
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        [0, 0.45, 0.9].forEach(t => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
            g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
            g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + t + 0.02);
            g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.35);
            o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.4);
        });
        if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
    } catch (e) {}
}

// ============================================================================
//  FICHA DO ESTUDANTE: registros de acompanhamento e pareceres
// ============================================================================
function renderAcompFichaEstudante() {
    if (typeof estudanteAtualDetalhe === 'undefined' || !estudanteAtualDetalhe) return;
    const card = document.querySelector('#estudanteDetalhe > .card');
    if (!card) return;
    let el = document.getElementById('estudanteGeralAcompanhamento');
    if (!el) {
        el = document.createElement('div');
        el.id = 'estudanteGeralAcompanhamento';
        card.appendChild(el);
    }
    const nomeNorm = String(estudanteAtualDetalhe.nome_completo || '').trim().toUpperCase();
    const ids = new Set((data.estudantes || []).filter(e => String(e.nome_completo || '').trim().toUpperCase() === nomeNorm).map(e => String(e.id)));
    const regs = (data.acompanhamentos || []).filter(r => !r.removido && ids.has(String(r.id_estudante)))
        .sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
    const pareceres = (data.preConselho || []).filter(p => ids.has(String(p.id_estudante)) && (p.parecer || p.situacao))
        .sort((a, b) => parseInt(a.bimestre) - parseInt(b.bimestre));
    const rot = {}; ACOMP_ENCAMINHAMENTOS.forEach(x => rot[x.id] = x.rotulo);
    const nomeTurma = (id) => { const t = (data.turmas || []).find(x => String(x.id) === String(id)); return t ? _acNomeTurma(t) : ''; };
    el.innerHTML = `
        <h3>🧭 Acompanhamento</h3>
        ${pareceres.length ? pareceres.map(p => `
            <div style="font-size:13px; border-left:3px solid #2563c9; padding:4px 10px; margin-bottom:8px;">
                <strong>Pré-conselho ${p.bimestre}º bim.</strong> · ${_acEsc(nomeTurma(p.id_turma))} · ${_acEsc(ACOMP_SITUACOES[p.situacao || ''] || '')}
                ${p.parecer ? `<div style="white-space:pre-wrap;">${_acEsc(p.parecer)}</div>` : ''}
                ${(p.encaminhamentos || []).length ? `<div style="font-size:12px; color:#5f6b7f;">Encaminhamentos: ${(p.encaminhamentos || []).map(e => _acEsc(rot[e] || e)).join(', ')}</div>` : ''}
            </div>`).join('') : ''}
        ${regs.length ? `
            <table style="font-size:13px;">
                <thead><tr><th>Data</th><th>Tipo</th><th>Relato</th><th>Combinado</th></tr></thead>
                <tbody>${regs.map(r => {
                    const tp = ACOMP_TIPOS_REGISTRO[r.tipo] || { icone: '📝', rotulo: r.tipo };
                    return `<tr><td>${formatDate(r.data)}</td><td>${tp.icone} ${tp.rotulo}${r.meio && r.tipo === 'familia' ? ' (' + _acEsc(r.meio) + ')' : ''}</td><td style="white-space:pre-wrap;">${_acEsc(r.relato)}</td><td style="white-space:pre-wrap;">${_acEsc(r.combinado || '')}${r.retomarEm ? `<div style="font-size:11px; color:#5f6b7f;">${r.concluido ? '✔ retorno feito' : '⏰ retomar em ' + formatDate(r.retomarEm)}</div>` : ''}</td></tr>`;
                }).join('')}</tbody>
            </table>` : ''}
        ${!regs.length && !pareceres.length ? '<p class="empty-state">Sem registros de acompanhamento. Use a aba 🧭 da turma para registrar contatos com a família, observações e o pré-conselho.</p>' : ''}`;
}

// ============================================================================
//  INÍCIO: cartão "Estudantes em atenção" e retornos combinados com a família
// ============================================================================
function renderCardAcompDashboard() {
    if (typeof currentViewMode !== 'undefined' && currentViewMode !== 'professor') return;
    const dash = document.getElementById('dashboard');
    if (!dash) return;
    let el = document.getElementById('cardAcompDashboard');
    const turmas = (typeof turmasDoAnoAtivo === 'function' ? turmasDoAnoAtivo() : (data.turmas || []));
    if (!turmas.length) { if (el) el.remove(); return; }
    const hoje = _acHoje();
    const bim = _acBimHoje();
    const nomeDe = (id) => { const e = (data.estudantes || []).find(x => String(x.id) === String(id)); return e ? e.nome_completo : 'Estudante'; };
    const retornos = (data.acompanhamentos || []).filter(r => acompRetornoPendente(r, hoje));
    const porTurma = [];
    turmas.forEach(t => {
        if (t.tipo === 'eletiva') return;
        let r;
        try { r = _acIndicadoresTurma(t.id, bim); } catch (e) { return; }
        const risco = r.linhas.filter(l => l.nivel === 'risco');
        const atencao = r.linhas.filter(l => l.nivel === 'atencao');
        if (risco.length || atencao.length) porTurma.push({ t, risco, atencao });
    });
    if (!porTurma.length && !retornos.length) { if (el) el.remove(); return; }
    if (!el) {
        el = document.createElement('div');
        el.id = 'cardAcompDashboard';
        el.className = 'card';
        const avisos = document.getElementById('avisosGerais');
        const ref = avisos ? avisos.closest('.card') : null;
        if (ref && ref.parentNode) ref.parentNode.insertBefore(el, ref.nextSibling);
        else dash.appendChild(el);
    }
    el.innerHTML = `
        <h2>🧭 Estudantes em atenção <span style="font-size:12px; font-weight:normal; color:#5f6b7f;">(${bim}º bimestre)</span></h2>
        ${retornos.length ? `<div style="background:#fffaf0; border-left:4px solid #ed8936; padding:8px 12px; border-radius:6px; margin-bottom:10px; font-size:13px;">
            <strong>⏰ Retornos combinados para hoje ou atrasados:</strong>
            <ul style="margin:4px 0 0; padding-left:18px;">${retornos.map(r => `<li>${_acEsc(nomeDe(r.id_estudante))}: ${_acEsc(String(r.combinado || r.relato || '').slice(0, 90))} <a href="#" onclick="event.preventDefault(); concluirRetornoAcomp(${argOnclick(r.id)})">✔ feito</a></li>`).join('')}</ul>
        </div>` : ''}
        ${porTurma.length ? `<div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:10px;">
            ${porTurma.map(x => `
                <div style="border:1px solid #e3e8ef; border-radius:8px; padding:10px 12px; cursor:pointer;" onclick="abrirAcompanhamentoDaTurma(${argOnclick(x.t.id)})">
                    <strong>${_acEsc(_acNomeTurma(x.t))}</strong>
                    <div style="font-size:13px; margin-top:4px;">🔴 ${x.risco.length} em risco · 🟡 ${x.atencao.length} em atenção</div>
                    ${x.risco.length ? `<div style="font-size:12px; color:#5f6b7f; margin-top:4px;">${x.risco.slice(0, 4).map(l => _acEsc(acompPrimeiroNome(l.nome))).join(', ')}${x.risco.length > 4 ? '…' : ''}</div>` : ''}
                </div>`).join('')}
        </div>` : ''}`;
}

async function abrirAcompanhamentoDaTurma(turmaId) {
    await abrirTurma(turmaId);
    _ac.sub = 'radar';
    const btn = document.querySelector('#turmaDetalhe nav .turma-nav-btn[data-aba="acompanhamento"]');
    if (btn) btn.click(); else showTurmaTab('acompanhamento');
}

// ============================================================================
//  GESTÃO: limites do radar (Registros › Configurações) e conselho de classe
//  consolidado (Registros › 🗳️ Conselho de classe).
//
//  - Os limites ficam em data.limitesRadar (CAMPOS_NUVEM: só números) e chegam ao
//    professor como a presença mínima (app.js copia de gestorData).
//  - Cada professor publica os SEUS pré-conselhos no recorte que já manda para a escola
//    (listaescola.js, recorteDoProfessor), cifrado com a chave da escola e só das turmas
//    ligadas à gestão. Aqui a gestão junta por turma e bimestre, vê todas as disciplinas
//    e registra a deliberação do conselho em data.conselhoClasse (camada pessoal).
// ============================================================================
const ACOMP_CAMPOS_LIMITES = [
    ['presencaRisco', '🔴 Presença abaixo de (%)', 1],
    ['presencaAtencao', '🟡 Presença abaixo de (%)', 1],
    ['consecRisco', '🔴 Aulas seguidas com falta (a partir de)', 1],
    ['consecAtencao', '🟡 Aulas seguidas com falta (a partir de)', 1],
    ['mediaRisco', '🔴 Média parcial abaixo de', 0.5],
    ['mediaAtencao', '🟡 Média parcial abaixo de', 0.5],
    ['ocorrRisco', '🔴 Ocorrências disciplinares no bimestre (a partir de)', 1],
    ['compAtencao', '🟡 Compensações pendentes (a partir de)', 1],
    ['semNotaAtencao', '🟡 Atividades sem nota (a partir de)', 1],
    ['atencoesViramRisco', 'Pontos de atenção juntos que viram 🔴', 1]
];

function renderSecaoLimitesRadar() {
    const alvo = (typeof alvoSecaoConfig === 'function') ? alvoSecaoConfig('cfgRadar') : document.getElementById('cfgRadar');
    if (!alvo) return;
    const L = _acLimites();
    alvo.innerHTML = `
        <h2>🧭 Radar de acompanhamento dos professores</h2>
        <p style="color:#5f6b7f; font-size:14px; margin-top:0;">Na aba 🧭 Acompanhamento de cada turma, o professor vê os estudantes em 🔴 risco ou 🟡 atenção.
        Estes são os limites que valem para todos os professores da escola. Os 75% de presença são o mínimo legal para aprovação.</p>
        <form onsubmit="salvarLimitesRadar(event)">
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(230px, 1fr)); gap:10px;">
                ${ACOMP_CAMPOS_LIMITES.map(([k, rot, passo]) => {
                    const f = ACOMP_LIMITES_FAIXA[k];
                    return `<label style="margin:0;"><span style="font-size:12px; font-weight:bold;">${rot}</span><br>
                        <input type="number" id="cfgRadar_${k}" min="${f[0]}" max="${f[1]}" step="${passo}" value="${L[k]}" style="width:110px; padding:8px;"></label>`;
                }).join('')}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
                <button type="submit" class="btn btn-primary">💾 Salvar limites do radar</button>
                <button type="button" class="btn btn-secondary" onclick="voltarPadraoLimitesRadar()">Voltar ao padrão</button>
            </div>
        </form>
        <p style="color:#5f6b7f; font-size:12px; margin:10px 0 0;">${data.limitesRadar ? 'Limites próprios da escola em uso.' : 'Em uso: o padrão do EdiProf.'} Os professores recebem a mudança na próxima vez que abrirem o aplicativo.</p>`;
}

async function salvarLimitesRadar(e) {
    if (e) e.preventDefault();
    const bruto = {};
    ACOMP_CAMPOS_LIMITES.forEach(([k]) => { const el = document.getElementById('cfgRadar_' + k); if (el) bruto[k] = el.value; });
    const L = acompNormalizarLimites(bruto);
    const fora = ACOMP_CAMPOS_LIMITES.filter(([k]) => acompNumero(bruto[k]) !== L[k]).map(([, rot]) => rot);
    data.limitesRadar = L;
    await persistirDados();
    alert('Limites do radar salvos.' + (fora.length ? '\nAjustei estes para ficarem coerentes: ' + fora.join('; ') : '') + '\nOs professores recebem na próxima abertura do aplicativo.');
    renderSecaoLimitesRadar();
}

async function voltarPadraoLimitesRadar() {
    if (!confirm('Voltar os limites do radar ao padrão do EdiProf?')) return;
    delete data.limitesRadar;
    data.limitesRadar = null;
    await persistirDados();
    renderSecaoLimitesRadar();
}

// --- Conselho de classe da gestão ---------------------------------------------
const _acG = { turma: null, bim: null, contrib: null, carregando: false, filtro: 'todos', erro: '' };

function _acDecisaoDe(turmaId, bim, estId, criar) {
    if (!Array.isArray(data.conselhoClasse)) data.conselhoClasse = [];
    let d = data.conselhoClasse.find(x => String(x.id_turma) === String(turmaId) && parseInt(x.bimestre) === parseInt(bim) && String(x.id_estudante) === String(estId));
    if (!d && criar) {
        d = { id: _acId(), id_turma: turmaId, bimestre: parseInt(bim), id_estudante: estId, situacao: '', deliberacao: '' };
        data.conselhoClasse.push(d);
    }
    return d || null;
}

async function renderConselhoClasseGestor(forcar) {
    const alvo = document.getElementById('registrosGestorContent');
    if (!alvo) return;
    const turmas = (typeof turmasDoAnoAtivo === 'function' ? turmasDoAnoAtivo() : (data.turmas || [])).slice().sort((a, b) => compararNomes(a.nome, b.nome));
    if (_acG.bim == null) _acG.bim = _acBimHoje();
    if (_acG.turma == null || !turmas.some(t => String(t.id) === String(_acG.turma))) _acG.turma = turmas.length ? turmas[0].id : null;
    if ((!_acG.contrib || forcar) && !_acG.carregando && typeof lerContribuicoesDaEscola === 'function') {
        _acG.carregando = true;
        alvo.innerHTML = '<p class="empty-state">Buscando os pré-conselhos dos professores…</p>';
        try {
            const r = await lerContribuicoesDaEscola({ forcar: !!forcar });
            _acG.contrib = r; _acG.erro = r.falhas ? `${r.falhas} professor(es) com recorte ilegível: a lista pode estar incompleta.` : '';
        } catch (e) { _acG.contrib = { lista: [] }; _acG.erro = 'Não consegui ler os recortes dos professores agora.'; }
        _acG.carregando = false;
    }
    const contrib = (_acG.contrib && _acG.contrib.lista) || [];
    const cons = acompConsolidarConselho(contrib, _acG.turma, _acG.bim);
    const ests = (data.estudantes || []).filter(e => String(e.id_turma) === String(_acG.turma) && estudanteAtivo(e))
        .sort((a, b) => compararNomes(a.nome_completo, b.nome_completo));
    const rot = {}; ACOMP_ENCAMINHAMENTOS.forEach(x => rot[x.id] = x.rotulo);
    const cont = { critico: 0, atencao: 0, adequado: 0, '': 0 };
    const linhas = ests.map(e => {
        const itens = cons.porEstudante[String(e.id)] || [];
        const pior = acompPiorSituacao(itens);
        cont[pior || '']++;
        return { e, itens, pior };
    });
    const vis = linhas.filter(l => _acG.filtro === 'todos' || (_acG.filtro === 'alerta' ? (l.pior === 'critico' || l.pior === 'atencao') : !l.itens.length));
    const discs = new Set(); contrib.forEach(c => ((c.dados && c.dados.preConselho) || []).forEach(p => { if (String(p.id_turma) === String(_acG.turma) && parseInt(p.bimestre) === parseInt(_acG.bim)) discs.add(p.disciplina || c.autorNome); }));
    const chip = (id, r) => `<button class="btn btn-sm ${_acG.filtro === id ? 'btn-primary' : 'btn-secondary'}" onclick="_acG.filtro='${id}'; renderConselhoClasseGestor()">${r}</button>`;
    alvo.innerHTML = `
        <h2 style="margin-top:0;">🗳️ Conselho de classe</h2>
        <p style="font-size:13px; color:#5f6b7f; margin-top:0;">Junta o pré-conselho que cada professor preencheu na aba 🧭 Acompanhamento da turma (só turmas ligadas à gestão).
        Aqui fica a deliberação do conselho para cada estudante.</p>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:10px;">
            <select style="width:auto; margin:0;" onchange="_acG.turma=this.value; renderConselhoClasseGestor()">
                ${turmas.map(t => `<option value="${_acEsc(t.id)}" ${String(t.id) === String(_acG.turma) ? 'selected' : ''}>${_acEsc(t.nome)}</option>`).join('')}
            </select>
            <select style="width:auto; margin:0;" onchange="_acG.bim=parseInt(this.value); renderConselhoClasseGestor()">
                ${(_acBimestres().length ? _acBimestres().map(c => parseInt(c.bim)) : [1, 2, 3, 4]).map(b => `<option value="${b}" ${b === parseInt(_acG.bim) ? 'selected' : ''}>${b}º bimestre</option>`).join('')}
            </select>
            <button class="btn btn-sm btn-secondary" onclick="renderConselhoClasseGestor(true)">↻ Atualizar</button>
            <button class="btn btn-sm btn-primary" onclick="imprimirAtaConselhoGestor()">🖨️ Ata do conselho</button>
        </div>
        ${_acG.erro ? `<p style="font-size:12px; color:#c05621;">${_acEsc(_acG.erro)}</p>` : ''}
        <p style="font-size:13px;">${ests.length} estudantes · ${discs.size} disciplina(s) com pré-conselho · 🔴 ${cont.critico} · 🟡 ${cont.atencao} · 🟢 ${cont.adequado} · sem parecer ${cont['']}
        ${Object.keys(cons.encaminhamentos).length ? '<br><strong>Encaminhamentos pedidos:</strong> ' + Object.keys(cons.encaminhamentos).map(k => `${_acEsc(rot[k] || k)} (${cons.encaminhamentos[k]})`).join(' · ') : ''}</p>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px;">${chip('todos', 'Todos')}${chip('alerta', '🔴🟡 Com alerta')}${chip('sem', 'Sem parecer')}</div>
        ${!turmas.length ? '<p class="empty-state">Nenhuma turma cadastrada.</p>' : ''}
        ${vis.map(l => {
            const d = _acDecisaoDe(_acG.turma, _acG.bim, l.e.id) || { situacao: '', deliberacao: '' };
            return `
            <div class="card" style="padding:12px; margin-bottom:10px; border-left:4px solid ${l.pior === 'critico' ? '#e53e3e' : (l.pior === 'atencao' ? '#d69e2e' : (l.pior ? '#38a169' : '#cbd5e0'))};">
                <strong>${_acEsc(l.e.nome_completo)}</strong>
                ${l.itens.length ? `<table style="font-size:12px; margin-top:6px;"><thead><tr><th>Disciplina</th><th>Situação</th><th>Parecer</th><th>Encaminhamentos</th></tr></thead><tbody>
                    ${l.itens.map(x => `<tr><td>${_acEsc(x.disciplina)}<div style="color:#5f6b7f;">${_acEsc(x.autorNome)}</div></td><td>${_acEsc(ACOMP_SITUACOES[x.situacao] || '—')}</td><td style="white-space:pre-wrap;">${_acEsc(x.parecer)}</td><td>${x.encaminhamentos.map(e => _acEsc(rot[e] || e)).join(', ')}</td></tr>`).join('')}
                </tbody></table>` : '<div style="font-size:12px; color:#5f6b7f;">Nenhum professor preencheu o pré-conselho ainda.</div>'}
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:flex-start; margin-top:8px;">
                    <label style="margin:0; font-size:13px;">Decisão do conselho
                        <select style="width:auto; margin:0 0 0 4px;" onchange="salvarDecisaoConselhoGestor(${argOnclick(l.e.id)}, 'situacao', this.value)">
                            ${Object.keys(ACOMP_SITUACOES).map(k => `<option value="${k}" ${d.situacao === k ? 'selected' : ''}>${ACOMP_SITUACOES[k]}</option>`).join('')}
                        </select></label>
                </div>
                <textarea rows="2" style="margin-top:6px; font-size:13px;" placeholder="Deliberação / encaminhamento do conselho" onchange="salvarDecisaoConselhoGestor(${argOnclick(l.e.id)}, 'deliberacao', this.value)">${_acEsc(d.deliberacao)}</textarea>
            </div>`;
        }).join('')}
        ${turmas.length && !vis.length ? '<p class="empty-state">Nenhum estudante neste filtro.</p>' : ''}`;
}

function salvarDecisaoConselhoGestor(estId, campo, valor) {
    const d = _acDecisaoDe(_acG.turma, _acG.bim, estId, true);
    d[campo] = valor;
    _acGravar();
}

function imprimirAtaConselhoGestor() {
    const t = (data.turmas || []).find(x => String(x.id) === String(_acG.turma));
    const cons = acompConsolidarConselho((_acG.contrib && _acG.contrib.lista) || [], _acG.turma, _acG.bim);
    const rot = {}; ACOMP_ENCAMINHAMENTOS.forEach(x => rot[x.id] = x.rotulo);
    const ests = (data.estudantes || []).filter(e => String(e.id_turma) === String(_acG.turma) && estudanteAtivo(e))
        .sort((a, b) => compararNomes(a.nome_completo, b.nome_completo));
    const html = `
        <h2 style="margin-bottom:4px;">Ata do conselho de classe · ${_acEsc(t ? t.nome : '')}</h2>
        <p style="margin-top:0; color:#555;">${_acG.bim}º bimestre · ${_acEsc(_acNomeEscola())} · emitida em ${formatDate(_acHoje())}</p>
        <table style="width:100%; border-collapse:collapse; font-size:11px;" border="1" cellpadding="4">
            <thead><tr><th>Nº</th><th>Estudante</th><th>Pareceres das disciplinas</th><th>Decisão</th><th>Deliberação</th></tr></thead>
            <tbody>${ests.map((e, i) => {
                const itens = cons.porEstudante[String(e.id)] || [];
                const d = _acDecisaoDe(_acG.turma, _acG.bim, e.id) || {};
                return `<tr><td>${i + 1}</td><td>${_acEsc(e.nome_completo)}</td><td>${itens.map(x => `<div><strong>${_acEsc(x.disciplina)}</strong> (${_acEsc(ACOMP_SITUACOES[x.situacao] || '—')}): ${_acEsc(x.parecer)}${x.encaminhamentos.length ? ' <em>[' + x.encaminhamentos.map(k => _acEsc(rot[k] || k)).join(', ') + ']</em>' : ''}</div>`).join('') || '—'}</td><td>${_acEsc(ACOMP_SITUACOES[d.situacao || ''] || '—')}</td><td>${_acEsc(d.deliberacao || '')}</td></tr>`;
            }).join('')}</tbody>
        </table>
        <p style="margin-top:40px;">Participantes: ____________________________________________________________</p>
        <p style="margin-top:30px;">______________________________________<br>Coordenação pedagógica</p>`;
    _acAbrirImpressao(html, 'registrosGestor');
}
