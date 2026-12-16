// virada_ano.js — virar o ano letivo do professor (pedido de 16/12/2026)
// ============================================================================
//  O QUE FAZ
//    No Perfil (👤 Meu Perfil) fica o cartão "Virar para <ano>" e, depois, o "Desfazer
//    virada". Ficava na aba Turmas; Rafael pediu (16/12/2026) para tirar de lá, porque
//    um botão tão à mão podia ser tocado sem querer.
//    Virar o ano:
//      1. carimba `anoLetivo` nas turmas que ainda não têm (pela data de criação,
//         ver AnoLetivo.anoDoRegistro em anoletivo.js);
//      2. grava `data.anoLetivoAtivo` = ano novo. Turma de ano menor fica ARQUIVADA
//         (shared.js, turmaEstaArquivada): sai da lista do dia a dia, da grade, do
//         robô da Sala do Futuro e do Controle, e abre só para consulta, sem puxar
//         a lista da gestão (que pode já ser a do ano novo);
//      3. tira da grade os horários das turmas arquivadas, guardando uma cópia em
//         cada turma (`horariosArquivados`) para desfazer ou trazer a turma de volta.
//
//  O QUE NÃO FAZ
//    Não apaga nada. Notas, chamadas, ocorrências, registros e estudantes continuam
//    em `data`. Apagar não daria certo de qualquer jeito: a junção entre aparelhos
//    (unirCamadaPessoal, shared.js) traria de volta o que um aparelho tirasse.
//    Médias e notas são por turma, então as do ano velho já não se misturam com as
//    do novo. Faltas e atrasos da ficha do aluno contam só o ano ativo; as de anos
//    anteriores aparecem à parte, e as ocorrências de todos os anos continuam no
//    perfil (decisão de nov/2026, ver anoletivo.js).
//
//  Desfazer: volta o ano anterior e devolve os horários que ainda estiverem livres.
//  Testes: testes/teste-virada-ano.js
// ============================================================================

// Ano para o qual virar: em novembro e dezembro, o próximo; de janeiro em diante, o do calendário.
function anoNovoVirada(hojeStr) {
    const h = hojeStr || getTodayString();
    const ano = parseInt(h.slice(0, 4), 10), mes = parseInt(h.slice(5, 7), 10);
    return mes >= 11 ? ano + 1 : ano;
}

function _anoCalculadoTurma(t, anoNovo) {
    const gravado = anoDaTurma(t);
    if (gravado) return gravado;
    if (typeof AnoLetivo !== 'undefined') {
        // Sem o carimbo de edição: editar a turma em 2027 não a faz "nascer" em 2027.
        const semEdicao = Object.assign({}, t);
        delete semEdicao.atualizadoEm;
        const a = AnoLetivo.anoDoRegistro(semEdicao, data.configBimestres);
        if (a) return a;
    }
    return anoNovo - 1;
}

// Turmas que a virada mandaria para o arquivo.
function turmasParaArquivarVirada(anoNovo) {
    return (data.turmas || []).filter(t => _anoCalculadoTurma(t, anoNovo) < anoNovo);
}

// Devolve à grade os horários guardados na turma, só nos blocos que ninguém ocupou.
function _devolverHorariosTurma(t) {
    const guardados = Array.isArray(t.horariosArquivados) ? t.horariosArquivados : [];
    if (!data.horariosAulas) data.horariosAulas = [];
    let devolvidos = 0, ocupados = 0;
    guardados.forEach(h => {
        if (data.horariosAulas.some(a => String(a.id_bloco) === String(h.id_bloco))) { ocupados++; return; }
        data.horariosAulas.push(h);
        devolvidos++;
    });
    delete t.horariosArquivados;
    return { devolvidos, ocupados };
}

function _redesenharViradaAno() {
    if (typeof renderTurmas === 'function' && document.getElementById('listaTurmas')) renderTurmas();
    renderSecaoViradaPerfil();
    if (typeof enviarTarefasRoboApp === 'function') { try { enviarTarefasRoboApp(); } catch (e) { } }
}

async function virarAnoLetivo() {
    const anoNovo = anoNovoVirada();
    const ativo = anoLetivoAtivo();
    if (ativo && ativo >= anoNovo) return alert(`O ano letivo já está em ${ativo}.`);
    const arquivar = turmasParaArquivarVirada(anoNovo);
    const ficam = (data.turmas || []).filter(t => arquivar.indexOf(t) === -1);
    const nomes = l => l.map(t => '  • ' + [t.nome, t.disciplina].filter(Boolean).join(' - ')).join('\n');
    const msg = `Virar o ano letivo para ${anoNovo}?\n\n`
        + (arquivar.length ? `Vão para "Anos anteriores" (${arquivar.length}):\n${nomes(arquivar)}\n\n` : 'Nenhuma turma vai para o arquivo.\n\n')
        + (ficam.length ? `Continuam em ${anoNovo}:\n${nomes(ficam)}\n\n` : '')
        + 'Nada é apagado: notas, chamadas, ocorrências e registros ficam guardados, e cada turma antiga abre para consulta. '
        + 'As turmas antigas saem da grade de horários, do robô da Sala do Futuro e do Controle. '
        + 'Dá para trazer uma turma de volta ou desfazer a virada.';
    if (!confirm(msg)) return;

    (data.turmas || []).forEach(t => { if (!anoDaTurma(t)) t.anoLetivo = _anoCalculadoTurma(t, anoNovo); });
    const ids = new Set(arquivar.map(t => String(t.id)));
    arquivar.forEach(t => {
        const meus = (data.horariosAulas || []).filter(h => h && h.id_turma != null && ids.has(String(h.id_turma)) && String(h.id_turma) === String(t.id));
        if (meus.length) t.horariosArquivados = (t.horariosArquivados || []).concat(meus);
    });
    data.horariosAulas = (data.horariosAulas || []).filter(h => !(h && h.id_turma != null && ids.has(String(h.id_turma))));
    data.viradasAno = (data.viradasAno || []).concat([{ ano: anoNovo, anterior: ativo, em: new Date().toISOString(), turmas: arquivar.length }]);
    data.anoLetivoAtivo = anoNovo;
    if (typeof persistirDados === 'function') await persistirDados();
    _redesenharViradaAno();
    alert(`Pronto: o ano letivo agora é ${anoNovo}.\n\n`
        + `Para começar ${anoNovo}: adicione as turmas novas (aba Turmas), monte a grade de horários e confira se a gestão já cadastrou os bimestres de ${anoNovo}. `
        + 'Sem os bimestres do ano novo, o robô da Sala do Futuro não lança nada.');
}

async function desfazerViradaAno() {
    const ativo = anoLetivoAtivo();
    if (!ativo) return;
    const ultima = (data.viradasAno || []).slice(-1)[0];
    const anterior = ultima && ultima.ano === ativo ? ultima.anterior : null;
    if (!confirm(`Desfazer a virada para ${ativo}?\n\nAs turmas arquivadas voltam para a lista e para a grade, nos horários que ainda estiverem livres. Nada é apagado.`)) return;
    if (anterior) data.anoLetivoAtivo = anterior; else delete data.anoLetivoAtivo;
    if (ultima && ultima.ano === ativo) data.viradasAno = data.viradasAno.slice(0, -1);
    let ocupados = 0;
    (data.turmas || []).forEach(t => { if (!turmaEstaArquivada(t) && t.horariosArquivados) ocupados += _devolverHorariosTurma(t).ocupados; });
    if (typeof persistirDados === 'function') await persistirDados();
    _redesenharViradaAno();
    if (ocupados) alert(`${ocupados} horário(s) não voltaram porque o bloco já tem outra aula. Confira a grade.`);
}

// Turma do arquivo que continua no ano novo (ex.: eletiva que segue).
async function trazerTurmaParaAnoAtivo(id) {
    const t = (data.turmas || []).find(x => String(x.id) === String(id));
    const ativo = anoLetivoAtivo();
    if (!t || !ativo) return;
    if (!confirm(`Trazer "${[t.nome, t.disciplina].filter(Boolean).join(' - ')}" para ${ativo}?\n\nEla volta para a lista, para a grade (nos horários livres), para o robô e para o Controle, e volta a puxar a lista de alunos da gestão.`)) return;
    t.anoLetivo = ativo;
    const r = _devolverHorariosTurma(t);
    if (typeof persistirDados === 'function') await persistirDados();
    _redesenharViradaAno();
    if (r.ocupados) alert(`${r.ocupados} horário(s) não voltaram porque o bloco já tem outra aula. Confira a grade.`);
}

const _escViradaAno = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Seção do Perfil: virar o ano (ou, depois de virado, o ano ativo e o "Desfazer virada").
// Só para o professor com turmas.
function renderSecaoViradaPerfil() {
    const area = document.getElementById('secaoViradaPerfil');
    if (!area) return;
    if (currentViewMode === 'gestor' || !(data && (data.turmas || []).length)) { area.innerHTML = ''; return; }
    const ativo = anoLetivoAtivo();
    const anoNovo = anoNovoVirada();
    let corpo;
    if (!ativo || ativo < anoNovo) {
        corpo = `<p style="font-size:12px; color:#5f6b7f; margin:0 0 8px;">Quando terminar ${anoNovo - 1}: as turmas antigas vão para um arquivo de consulta na aba Turmas e nada é apagado. Dá para desfazer.</p>
            <button class="btn btn-warning" style="width:100%;" onclick="virarAnoLetivo()">Virar para ${anoNovo}</button>`;
    } else {
        corpo = `<p style="font-size:13px; margin:0 0 8px;">Ano letivo atual: <strong>${ativo}</strong></p>
            <button class="btn btn-secondary" style="width:100%;" onclick="desfazerViradaAno()">Desfazer virada</button>`;
    }
    area.innerHTML = `<hr style="border: 0; border-top: 1px solid #e3e8ef; margin: 15px 0;">
        <h3>📅 Ano letivo</h3>${corpo}`;
}

// Pedaço da aba Turmas: o bloco "Anos anteriores" (fim da lista). O botão de virar fica no Perfil.
function htmlViradaAnoTurmas() {
    const esc = _escViradaAno;
    const ativo = anoLetivoAtivo();
    const topo = '';
    const arquivadas = (data.turmas || []).filter(turmaEstaArquivada);
    let arquivo = '';
    if (arquivadas.length) {
        const porAno = {};
        arquivadas.forEach(t => { (porAno[anoDaTurma(t)] = porAno[anoDaTurma(t)] || []).push(t); });
        arquivo = Object.keys(porAno).sort().reverse().map(ano => `
            <details style="margin-top:14px;">
                <summary style="cursor:pointer; font-weight:bold; color:#5f6b7f;">📦 ${ano}: ${porAno[ano].length} turma(s), só consulta</summary>
                ${porAno[ano].map(t => `
                <div class="card" style="margin:8px 0; border-left:4px solid #a0aec0; background:#f7fafc;">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                        <h3 onclick="abrirTurma(${JSON.stringify(t.id).replace(/"/g, '&quot;')})" style="cursor:pointer; color:#4a5568; margin:0;">${esc(t.nome)}${t.disciplina ? ' - ' + esc(t.disciplina) : ''}</h3>
                        <button class="btn btn-sm btn-secondary" onclick="trazerTurmaParaAnoAtivo('${esc(t.id)}')">Trazer para ${ativo}</button>
                    </div>
                    <div style="font-size:12px; color:#7a869a;">${esc(t.turno || '')}</div>
                </div>`).join('')}
            </details>`).join('');
    }
    return { topo, arquivo };
}
