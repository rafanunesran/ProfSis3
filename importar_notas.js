// importar_notas.js — "📥 Importar planilha de notas" (tela Turmas e aba Trabalhos).
//
// O professor escolhe a planilha dele (uma aba/bloco por turma, ver importar_notas_operacoes.js),
// o EdiProf mostra a prévia (turma escolhida para cada aba, atividades, pesos, quantos alunos
// achou e quantas notas entram/mudam) e, com um toque em "Lançar", cria as atividades que
// faltam no bimestre e grava as notas. Atividade com o mesmo nome na turma/bimestre é
// reaproveitada (a nota da planilha substitui a do EdiProf). Tudo vai pela persistirDados,
// então sincroniza com os outros aparelhos como qualquer nota.

let _impNotas = null; // { blocos, escolhas: [{ turmaId, incluir }], bimestre }
let _impAlunosGestao = null; // estudantes da lista da escola (gestão), lidos ao escolher o arquivo

// Alunos da turma. Turma ligada à lista da escola (masterId) só recebe os alunos na base do
// professor quando ele abre a turma (abrirTurma); turma nunca aberta neste aparelho fica sem
// ninguém. Por isso, além da base local, vale a lista da gestão (mesmo id, como em abrirTurma).
function _impEstudantesDe(turmaId) {
    const locais = (data.estudantes || []).filter(e => String(e.id_turma) === String(turmaId) && estudanteAtivo(e));
    const turma = (data.turmas || []).find(t => String(t.id) === String(turmaId));
    if (!turma || !turma.masterId || !Array.isArray(_impAlunosGestao)) return locais;
    const ids = new Set(locais.map(e => String(e.id)));
    const daGestao = _impAlunosGestao
        .filter(e => String(e.id_turma) === String(turma.masterId) && !ids.has(String(e.id)))
        .map(e => Object.assign({}, e, { id_turma: turma.id, _daGestao: true }))
        .filter(e => estudanteAtivo(e));
    return locais.concat(daGestao);
}

async function _impCarregarAlunosGestao() {
    _impAlunosGestao = null;
    if (currentViewMode === 'gestor' || !currentUser || !currentUser.schoolId) return;
    if (!(data.turmas || []).some(t => t.masterId)) return;
    try {
        const g = await obterDadosGestor();
        if (g && Array.isArray(g.estudantes)) _impAlunosGestao = g.estudantes;
    } catch (e) { console.warn('[importar notas] lista da escola não veio:', e); }
}

function abrirModalImportarPlanilhaNotas() {
    _impNotas = null;
    const modal = document.getElementById('modalNovoTrabalho');
    modal.querySelector('.modal-content').innerHTML = `
        <div class="modal-header"><h2>📥 Importar planilha de notas</h2><button class="close-btn" onclick="closeModal('modalNovoTrabalho')">×</button></div>
        <p style="font-size:12px; color:#5f6b7f; margin-top:0;">Uma aba (ou tabela) por turma, com a linha <strong>Aluno | atividade | atividade...</strong>,
        a linha <strong>Pesos</strong> logo abaixo (opcional) e um aluno por linha. A turma é reconhecida pelos nomes dos alunos e pelo título (ex.: "6A | Inglês").
        Colunas de média são ignoradas. Antes de gravar, você vê a prévia.</p>
        <label>Arquivo (.xlsx, .xls ou .csv):
            <input type="file" id="impNotasArquivo" accept=".xlsx,.xls,.csv" onchange="lerArquivoImportarPlanilhaNotas()">
        </label>
        <div id="impNotasPrevia" style="margin-top:10px;"></div>
    `;
    showModal('modalNovoTrabalho');
}

async function lerArquivoImportarPlanilhaNotas() {
    const file = document.getElementById('impNotasArquivo').files[0];
    const caixa = document.getElementById('impNotasPrevia');
    if (!file) return;
    caixa.innerHTML = '<p class="empty-state">Lendo a planilha...</p>';
    try {
        if (typeof carregarBibliotecaBaseCurricular === 'function') await carregarBibliotecaBaseCurricular('xlsx');
        const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
        const abas = wb.SheetNames.map(n => ({ nome: n, linhas: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, blankrows: true, defval: null }) }));
        const blocos = IMPNOTAS.lerPlanilhaNotas(abas, file.name);
        await _impCarregarAlunosGestao();
        if (!blocos.length) {
            caixa.innerHTML = '<p style="color:#c53030;">Não achei nenhuma tabela de notas. A planilha precisa de uma linha com <strong>Aluno</strong> (ou Nome) seguida das atividades, e um aluno por linha.</p>';
            return;
        }
        const turmas = turmasDoAnoAtivo(); // turmas de anos anteriores não recebem notas novas
        const usadas = new Set();
        const escolhas = blocos.map(b => {
            const r = IMPNOTAS.escolherTurma(b, turmas, _impEstudantesDe);
            // a mesma turma não recebe duas abas sem o professor ver: a segunda fica de fora
            const id = r.turmaId != null && !usadas.has(String(r.turmaId)) ? r.turmaId : null;
            if (id != null) usadas.add(String(id));
            return { turmaId: id, incluir: id != null };
        });
        const bims = blocos.map(b => b.bimestre).filter(Boolean);
        const bimestre = bims[0] || (typeof currentBimestreTrabalhos !== 'undefined' ? currentBimestreTrabalhos : 1);
        _impNotas = { blocos, escolhas, bimestre };
        renderPreviaImportarPlanilhaNotas();
    } catch (e) {
        console.error(e);
        caixa.innerHTML = `<p style="color:#c53030;">Não consegui abrir o arquivo (${escapeHtmlColar(e.message || e)}).</p>`;
    }
}

// Para um bloco + turma: o que vai acontecer (sem gravar).
function _impPlanoBloco(bloco, turmaId, bim) {
    const ests = _impEstudantesDe(turmaId);
    const { pares, naoAchados } = IMPNOTAS.casarAlunos(bloco.alunos, ests);
    const trabs = (data.trabalhos || []).filter(t => String(t.id_turma) === String(turmaId) && (parseInt(t.bimestre) || 1) === bim);
    let novas = 0, trocadas = 0, iguais = 0;
    const atividades = bloco.atividades.map((a, i) => {
        const existente = trabs.find(t => IMPNOTAS.norm(t.titulo) === IMPNOTAS.norm(a.titulo)) || null;
        pares.forEach(p => {
            const v = p.aluno.notas[i];
            if (v === null || v === undefined) return;
            const n = existente && (data.notas || []).find(x => x.id_trabalho == existente.id && String(x.id_estudante) === String(p.estudante.id));
            const atual = n && String(n.valor == null ? '' : n.valor).trim() !== '' ? parseFloat(String(n.valor).replace(',', '.')) : null;
            if (atual === null || isNaN(atual)) novas++;
            else if (Math.abs(atual - v) > 0.001) trocadas++;
            else iguais++;
        });
        return { ...a, existente };
    });
    const semNota = ests.filter(e => !pares.some(p => String(p.estudante.id) === String(e.id)));
    return { pares, naoAchados, atividades, novas, trocadas, iguais, semNota, totalTurma: ests.length };
}

function renderPreviaImportarPlanilhaNotas() {
    const caixa = document.getElementById('impNotasPrevia');
    if (!caixa || !_impNotas) return;
    const { blocos, escolhas, bimestre } = _impNotas;
    const turmas = data.turmas || [];
    let totalNotas = 0, totalAbas = 0;
    const linhas = blocos.map((b, i) => {
        const esc = escolhas[i];
        const opcoes = `<option value="">— não importar —</option>` + turmas.map(t =>
            `<option value="${t.id}" ${String(esc.turmaId) === String(t.id) ? 'selected' : ''}>${escapeHtmlColar(t.nome)}${t.disciplina ? ' - ' + escapeHtmlColar(t.disciplina) : ''}</option>`).join('');
        let detalhe = '<span style="color:#c05621;">Escolha a turma do EdiProf para esta aba.</span>';
        if (esc.turmaId != null) {
            const p = _impPlanoBloco(b, esc.turmaId, bimestre);
            if (esc.incluir) { totalNotas += p.novas + p.trocadas; totalAbas++; }
            detalhe = `
                <div>${p.atividades.map(a => `<span style="display:inline-block; margin:2px 4px 2px 0; padding:1px 6px; border-radius:4px; font-size:11px; background:${a.existente ? '#e6f0ff' : '#e6fffa'};">${escapeHtmlColar(a.titulo)} · peso ${a.peso}${a.existente ? ' (já existe)' : ' (nova)'}</span>`).join('')}</div>
                ${p.totalTurma === 0 ? '<div style="font-size:12px; color:#c53030;">Esta turma não tem nenhum aluno no EdiProf. Abra a turma uma vez (ou importe a lista de alunos) e tente de novo.</div>' : ''}
                <div style="font-size:12px; margin-top:4px;">${p.pares.length ? '✅' : '⚠️'} ${p.pares.length} de ${b.alunos.length} alunos achados ·
                    <strong>${p.novas}</strong> nota(s) nova(s)${p.trocadas ? ` · <strong style="color:#c05621;">${p.trocadas} trocada(s)</strong>` : ''}${p.iguais ? ` · ${p.iguais} igual(is)` : ''}</div>
                ${p.naoAchados.length ? `<details style="font-size:12px; color:#c53030;"><summary>${p.naoAchados.length} nome(s) da planilha não estão nesta turma (ficam de fora)</summary>${p.naoAchados.map(escapeHtmlColar).join('<br>')}</details>` : ''}
                ${p.semNota.length ? `<details style="font-size:12px; color:#5f6b7f;"><summary>${p.semNota.length} estudante(s) da turma não estão na planilha</summary>${p.semNota.map(e => escapeHtmlColar(e.nome_completo)).join('<br>')}</details>` : ''}`;
        }
        return `
            <div style="border:1px solid #e3e8ef; border-radius:8px; padding:8px; margin-bottom:8px; ${esc.incluir ? '' : 'opacity:0.6;'}">
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                    <input type="checkbox" ${esc.incluir ? 'checked' : ''} ${esc.turmaId == null ? 'disabled' : ''} onchange="_impNotas.escolhas[${i}].incluir=this.checked; renderPreviaImportarPlanilhaNotas()">
                    <strong>${escapeHtmlColar(b.aba)}</strong>${b.titulo ? `<span style="font-size:11px; color:#5f6b7f;">${escapeHtmlColar(b.titulo)}</span>` : ''}
                    <span>→</span>
                    <select onchange="_impNotas.escolhas[${i}].turmaId=this.value||null; _impNotas.escolhas[${i}].incluir=!!this.value; renderPreviaImportarPlanilhaNotas()" style="flex:1; min-width:160px;">${opcoes}</select>
                </div>
                ${detalhe}
            </div>`;
    }).join('');
    caixa.innerHTML = `
        <label style="display:flex; gap:8px; align-items:center;">Bimestre:
            <select onchange="_impNotas.bimestre=parseInt(this.value); renderPreviaImportarPlanilhaNotas()">
                ${[1, 2, 3, 4].map(n => `<option value="${n}" ${n === bimestre ? 'selected' : ''}>${n}º Bimestre</option>`).join('')}
            </select>
        </label>
        <div style="max-height:55vh; overflow-y:auto; margin-top:8px;">${linhas}</div>
        <div style="margin-top:12px; display:flex; justify-content:flex-end; gap:10px;">
            <button type="button" class="btn btn-secondary" onclick="closeModal('modalNovoTrabalho')">Cancelar</button>
            <button type="button" class="btn btn-primary" ${totalAbas ? '' : 'disabled'} onclick="aplicarImportarPlanilhaNotas()">Lançar ${totalNotas} nota(s) em ${totalAbas} turma(s)</button>
        </div>`;
}

async function aplicarImportarPlanilhaNotas() {
    if (!_impNotas) return;
    const { blocos, escolhas, bimestre } = _impNotas;
    if (!data.trabalhos) data.trabalhos = [];
    if (!data.notas) data.notas = [];
    let base = Date.now();
    const ids = new Set(data.trabalhos.map(t => String(t.id)));
    const r = { turmas: 0, criadas: 0, notas: 0 };
    blocos.forEach((b, i) => {
        const esc = escolhas[i];
        if (!esc.incluir || esc.turmaId == null) return;
        const turma = (data.turmas || []).find(t => String(t.id) === String(esc.turmaId));
        if (!turma) return;
        const plano = _impPlanoBloco(b, turma.id, bimestre);
        r.turmas++;
        // alunos que vieram da lista da escola entram na base do professor (como ao abrir a turma)
        plano.pares.forEach(p => {
            if (!p.estudante._daGestao) return;
            const e = Object.assign({}, p.estudante); delete e._daGestao;
            if (!(data.estudantes || (data.estudantes = [])).some(x => String(x.id) === String(e.id) && String(x.id_turma) === String(turma.id))) data.estudantes.push(e);
        });
        plano.atividades.forEach((a, k) => {
            let t = a.existente;
            if (!t) {
                while (ids.has(String(base))) base++;
                ids.add(String(base));
                t = carimbarRegistro({ id: base++, id_turma: turma.id, titulo: a.titulo, tipo: 'comum', peso: a.peso,
                    rubricas: [], bimestre, anoLetivo: anoLetivoDeHoje(), origemPlanilha: true });
                data.trabalhos.push(t);
                r.criadas++;
            } else if (parseFloat(t.peso) !== a.peso && (t.tipo === 'comum' || t.tipo === 'colar')) {
                t.peso = a.peso; carimbarRegistro(t);
            }
            plano.pares.forEach(p => {
                const v = p.aluno.notas[k];
                if (v === null || v === undefined) return;
                const valor = IMPNOTAS.formatarNota(v);
                const n = data.notas.find(x => x.id_trabalho == t.id && String(x.id_estudante) === String(p.estudante.id));
                if (n) {
                    const atual = parseFloat(String(n.valor == null ? '' : n.valor).replace(',', '.'));
                    if (!isNaN(atual) && Math.abs(atual - v) < 0.001) return;
                    n.valor = valor; carimbarRegistro(n);
                } else {
                    data.notas.push(carimbarRegistro({ id: novoId(), id_trabalho: t.id, id_estudante: p.estudante.id, valor }));
                }
                r.notas++;
            });
        });
    });
    await persistirDados();
    closeModal('modalNovoTrabalho');
    _impNotas = null;
    if (typeof currentBimestreTrabalhos !== 'undefined') currentBimestreTrabalhos = bimestre;
    if (typeof tirarEstudantesRepetidos === 'function') { try { tirarEstudantesRepetidos(data); } catch (e) { /* segue */ } }
    if (typeof turmaAtual !== 'undefined' && turmaAtual && document.getElementById('tabTrabalhos') && typeof renderTrabalhos === 'function') {
        try { renderTrabalhos(); } catch (e) { /* tela fechada */ }
    }
    alert(`Pronto: ${r.notas} nota(s) lançada(s) em ${r.turmas} turma(s)` + (r.criadas ? `, ${r.criadas} atividade(s) criada(s)` : '') + ` no ${bimestre}º bimestre.`);
}
