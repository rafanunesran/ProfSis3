// entregas.js — "🏷️ Etiquetas e entregas" (aba Trabalhos da turma).
//
// 1) Imprimir etiquetas (folha Pimaco A4356) para:
//    - Pesquisa / atividade: a turma toda;
//    - Compensação: só quem deve compensação no mês e não tem falta hoje;
//    - Advertência: os estudantes escolhidos.
//    Cada etiqueta tem um QR (estudante + atividade) e 12 bolinhas de nota (0–10 e EB).
// 2) Fotos: o professor fotografa as folhas como quiser e envia todas de uma vez. Um
//    Web Worker (entregas_worker.js) lê as fotos em segundo plano, uma por vez, sem
//    travar a tela: acha cada etiqueta, lê a bolinha pintada, marca a entrega e lança
//    a nota. O que não der para ler vai para a Revisão, com o recorte da etiqueta.
//    As fotos ficam só neste aparelho (IndexedDB) e são apagadas depois de lidas.
//
// Onde grava:
//    pesquisa    -> data.notas (nota da atividade), como se digitada na planilha
//    compensação -> data.compensacoes[i].status = 'entregue' (EB = 'nao_fez_folha'), nota em nota_entrega
//    advertência -> só o registro da entrega
//    todas       -> data.entregas [{ codigo, tipo, ref, id_estudante, id_turma, nota, em_branco, data, origem }]

const ENT_TIPOS_AUTOMATICOS = ['compensacao', 'caderno_auto', 'participacao', 'avaliacao_gestor'];
const ENT_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

let _ent = { aba: 'imprimir', tipo: 'pesquisa', trabalhoId: null, mes: null, ano: null, marcados: null, inicio: 1, busca: '' };
let _entFila = { rodando: false, total: 0, feitas: 0, worker: null };

function _entEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------------------
// Banco do aparelho (fotos na fila e itens da revisão)
// ---------------------------------------------------------------------------
let _entDbConexao = null;
function _entDb() {
    if (_entDbConexao) return _entDbConexao;
    _entDbConexao = new Promise((ok, falha) => {
        const req = indexedDB.open('ediprof_entregas', 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('fotos')) db.createObjectStore('fotos', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('revisao')) db.createObjectStore('revisao', { keyPath: 'id' });
        };
        req.onsuccess = () => ok(req.result);
        req.onerror = () => { _entDbConexao = null; falha(req.error); };
    });
    return _entDbConexao;
}

async function _entOp(store, modo, fn) {
    const db = await _entDb();
    return new Promise((ok, falha) => {
        const tx = db.transaction(store, modo);
        const st = tx.objectStore(store);
        let resultado;
        const r = fn(st);
        if (r && 'onsuccess' in r) r.onsuccess = () => { resultado = r.result; };
        tx.oncomplete = () => ok(resultado);
        tx.onerror = () => falha(tx.error);
    });
}
const _entTodos = store => _entOp(store, 'readonly', st => st.getAll());
const _entPor = (store, obj) => _entOp(store, 'readwrite', st => st.put(obj));
const _entApagar = (store, id) => _entOp(store, 'readwrite', st => st.delete(id));

function _entUid() { return (typeof currentUser !== 'undefined' && currentUser && currentUser.uid) || 'local'; }

// ---------------------------------------------------------------------------
// Dados auxiliares
// ---------------------------------------------------------------------------
function _entTurma(id) { return (data.turmas || []).find(t => String(t.id) === String(id)) || null; }
function _entNomeTurma(id) { const t = _entTurma(id); return t ? (t.nome || '') : ''; }
function _entEstudante(id) { return (data.estudantes || []).find(e => String(e.id) === String(id)) || null; }
function _entEstudantesTurma(turmaId) {
    return (data.estudantes || []).filter(e => String(e.id_turma) === String(turmaId) && estudanteAtivo(e))
        .sort((a, b) => (a.nome_completo || '').localeCompare(b.nome_completo || ''));
}
function _entFaltouHoje(idEst) {
    const hoje = getTodayString();
    return (data.presencas || []).some(p => String(p.id_estudante) === String(idEst) && String(p.data).slice(0, 10) === hoje && p.status === 'falta');
}
function _entAtividadesTurma(turmaId) {
    return (data.trabalhos || []).filter(t => String(t.id_turma) === String(turmaId) && !ENT_TIPOS_AUTOMATICOS.includes(t.tipo))
        .sort((a, b) => (Number(b.bimestre || 1) - Number(a.bimestre || 1)) || String(a.titulo || '').localeCompare(String(b.titulo || '')));
}
function _entDataCurta(iso) { const p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}` : ''; }

// ---------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------
function abrirEntregasEtiquetas(aba) {
    if (!document.getElementById('modalEntregas')) {
        const m = document.createElement('div');
        m.id = 'modalEntregas';
        m.className = 'modal';
        m.innerHTML = '<div class="modal-content" style="max-width:720px;"></div>';
        document.body.appendChild(m);
    }
    const hoje = new Date();
    if (_ent.mes == null) { _ent.mes = hoje.getMonth(); _ent.ano = hoje.getFullYear(); }
    if (aba) _ent.aba = aba;
    _ent.marcados = null;
    renderEntregas();
    showModal('modalEntregas');
}

function _entMudarAba(aba) { _ent.aba = aba; renderEntregas(); }
function _entMudarTipo(tipo) { _ent.tipo = tipo; _ent.marcados = null; renderEntregas(); }

async function renderEntregas() {
    const caixa = document.querySelector('#modalEntregas .modal-content');
    if (!caixa) return;
    let revisao = [];
    try { revisao = (await _entTodos('revisao')).filter(r => r.uid === _entUid()); } catch (e) { /* sem IndexedDB */ }
    const abaBtn = (id, rot) => `<button class="btn btn-sm ${_ent.aba === id ? 'btn-primary' : 'btn-secondary'}" onclick="_entMudarAba('${id}')">${rot}</button>`;
    let corpo = '';
    if (_ent.aba === 'imprimir') corpo = _entHtmlImprimir();
    else if (_ent.aba === 'fotos') corpo = _entHtmlFotos(revisao);
    else corpo = _entHtmlPendencias();
    caixa.innerHTML = `
        <div class="modal-header"><h2>🏷️ Etiquetas e entregas${turmaAtual ? ' · ' + _entEsc(_entNomeTurma(turmaAtual)) : ''}</h2>
            <button class="close-btn" onclick="closeModal('modalEntregas')">×</button></div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
            ${abaBtn('imprimir', '🖨️ Imprimir etiquetas')}
            ${abaBtn('fotos', '📷 Fotos e revisão' + (revisao.length ? ` (${revisao.length})` : ''))}
            ${abaBtn('pendencias', '📋 Quem falta entregar')}
        </div>
        <div id="entCorpo">${corpo}</div>`;
}

// ---- Imprimir ----
function _entListaImprimir() {
    const turmaId = turmaAtual;
    const turma = _entTurma(turmaId);
    const nomeTurma = turma ? turma.nome : '';
    if (_ent.tipo === 'pesquisa') {
        const t = (data.trabalhos || []).find(x => String(x.id) === String(_ent.trabalhoId));
        if (!t) return { linhas: [], aviso: '' };
        return {
            linhas: _entEstudantesTurma(turmaId).map(e => ({
                e, marcado: true, obs: '',
                item: { codigo: ENTREGAS_OPS.montarCodigo('P', t.id, e.id), nome: e.nome_completo, linha2: `${nomeTurma} · ${t.titulo}` }
            }))
        };
    }
    if (_ent.tipo === 'compensacao') {
        const comps = (data.compensacoes || []).filter(c => String(c.id_turma) === String(turmaId)
            && Number(c.mes_referencia) === _ent.mes && Number(c.ano_referencia) === _ent.ano
            && ['pendente', 'notificado'].includes(c.status || 'pendente') && estudanteAtivoPorId(c.id_estudante));
        const linhas = comps.map(c => {
            const e = _entEstudante(c.id_estudante) || { id: c.id_estudante, nome_completo: '(estudante)' };
            const faltou = _entFaltouHoje(c.id_estudante);
            return {
                e, marcado: !faltou, obs: faltou ? 'faltou hoje' : `${c.qtd_faltas || ''} falta(s)`,
                item: { codigo: ENTREGAS_OPS.montarCodigo('C', c.id, c.id_estudante), nome: e.nome_completo, linha2: `${nomeTurma} · Compensação ${ENT_MESES[_ent.mes]}` }
            };
        }).sort((a, b) => (a.e.nome_completo || '').localeCompare(b.e.nome_completo || ''));
        return { linhas };
    }
    // advertência
    const hoje = getTodayString();
    const ref = 'D' + hoje.replace(/-/g, '');
    return {
        linhas: _entEstudantesTurma(turmaId).map(e => ({
            e, marcado: false, obs: '',
            item: { codigo: ENTREGAS_OPS.montarCodigo('A', ref, e.id), nome: e.nome_completo, linha2: `${nomeTurma} · Advertência ${_entDataCurta(hoje)}` }
        }))
    };
}

function _entHtmlImprimir() {
    if (!turmaAtual) return '<p class="empty-state">Abra uma turma para imprimir as etiquetas dela.</p>';
    const tipoBtn = (id, rot) => `<label style="display:inline-flex; align-items:center; gap:4px; margin-right:12px; cursor:pointer;">
        <input type="radio" name="entTipo" ${_ent.tipo === id ? 'checked' : ''} onchange="_entMudarTipo('${id}')"> ${rot}</label>`;
    let filtro = '';
    if (_ent.tipo === 'pesquisa') {
        const ativs = _entAtividadesTurma(turmaAtual);
        if (!_ent.trabalhoId || !ativs.some(t => String(t.id) === String(_ent.trabalhoId))) {
            const pesquisa = ativs.find(t => Number(t.bimestre || 1) === Number(currentBimestreTrabalhos) && /pesquisa/i.test(t.titulo || ''));
            _ent.trabalhoId = pesquisa ? pesquisa.id : (ativs[0] ? ativs[0].id : null);
        }
        filtro = ativs.length ? `<label>Atividade:
            <select onchange="_ent.trabalhoId=this.value; _ent.marcados=null; renderEntregas()">
                ${ativs.map(t => `<option value="${_entEsc(t.id)}" ${String(t.id) === String(_ent.trabalhoId) ? 'selected' : ''}>${t.bimestre || 1}º bim · ${_entEsc(t.titulo)}</option>`).join('')}
            </select></label>`
            : `<p style="color:#8a5a14;">Esta turma ainda não tem atividade. Crie a pesquisa em <strong>+ Criar Nova Atividade</strong> e volte aqui.</p>`;
    } else if (_ent.tipo === 'compensacao') {
        filtro = `<label>Mês: <select onchange="_ent.mes=parseInt(this.value,10); _ent.marcados=null; renderEntregas()">
            ${ENT_MESES.map((m, i) => `<option value="${i}" ${i === _ent.mes ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
            <input type="number" value="${_ent.ano}" style="width:80px;" onchange="_ent.ano=parseInt(this.value,10); _ent.marcados=null; renderEntregas()">
            <p style="font-size:12px; color:#5f6b7f; margin:6px 0 0;">Só aparece quem tem compensação pendente no mês (gerada na aba Compensações). Quem faltou hoje vem desmarcado.</p>`;
    } else {
        filtro = `<p style="font-size:12px; color:#5f6b7f; margin:0;">Marque quem recebe a redação de advertência.</p>`;
    }
    const lista = _entListaImprimir();
    if (!_ent.marcados) _ent.marcados = new Set(lista.linhas.filter(l => l.marcado).map(l => l.item.codigo));
    const n = lista.linhas.filter(l => _ent.marcados.has(l.item.codigo)).length;
    const linhas = lista.linhas.map(l => `<label style="display:flex; gap:8px; align-items:center; padding:3px 4px; border-bottom:1px solid #f0f2f6; font-size:13px;">
            <input type="checkbox" ${_ent.marcados.has(l.item.codigo) ? 'checked' : ''} onchange="_entMarcar(${argOnclick(l.item.codigo)}, this.checked)">
            <span style="flex:1;">${_entEsc(l.e.nome_completo)}</span>
            ${l.obs ? `<span style="font-size:11px; color:${l.obs === 'faltou hoje' ? '#c53030' : '#7a869a'};">${_entEsc(l.obs)}</span>` : ''}
        </label>`).join('');
    return `
        <div style="margin-bottom:8px;">${tipoBtn('pesquisa', '📚 Pesquisa / atividade')}${tipoBtn('compensacao', '⚖️ Compensação')}${tipoBtn('advertencia', '⚠️ Advertência')}</div>
        <div style="margin-bottom:8px;">${filtro}</div>
        ${lista.linhas.length ? `
            <div style="display:flex; gap:8px; font-size:12px; margin-bottom:4px;">
                <a href="#" onclick="_entMarcarTodos(true); return false;">marcar todos</a>
                <a href="#" onclick="_entMarcarTodos(false); return false;">desmarcar todos</a>
            </div>
            <div style="max-height:38vh; overflow-y:auto; border:1px solid #e3e8ef; border-radius:6px;">${linhas}</div>` :
            (_ent.tipo === 'compensacao' ? `<p class="empty-state">Ninguém com compensação pendente em ${ENT_MESES[_ent.mes]}.</p>` : '')}
        <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-top:12px;">
            <label style="font-size:13px;">Começar na etiqueta nº
                <input type="number" min="1" max="33" value="${_ent.inicio}" style="width:60px;" onchange="_ent.inicio=parseInt(this.value,10)||1"></label>
            <button class="btn btn-success" ${n ? '' : 'disabled'} onclick="entregasGerarPdf()">🖨️ Gerar PDF (${n} etiqueta${n === 1 ? '' : 's'})</button>
        </div>
        <p style="font-size:11px; color:#7a869a; margin-top:8px;">Folha <strong>Pimaco A4356</strong> (33 por folha, 63,5 × 25,4 mm), impressora comum, escala 100% (sem "ajustar à página").
        "Começar na etiqueta nº" aproveita folha já usada (conta da esquerda para a direita, de cima para baixo).</p>`;
}

function _entMarcar(codigo, sim) {
    if (!_ent.marcados) return;
    if (sim) _ent.marcados.add(codigo); else _ent.marcados.delete(codigo);
    const n = _ent.marcados.size;
    const b = document.querySelector('#entCorpo .btn-success');
    if (b) { b.disabled = !n; b.textContent = `🖨️ Gerar PDF (${n} etiqueta${n === 1 ? '' : 's'})`; }
}
function _entMarcarTodos(sim) {
    const lista = _entListaImprimir();
    _ent.marcados = new Set(sim ? lista.linhas.map(l => l.item.codigo) : []);
    renderEntregas();
}

async function entregasGerarPdf() {
    const lista = _entListaImprimir();
    const itens = lista.linhas.filter(l => _ent.marcados && _ent.marcados.has(l.item.codigo)).map(l => l.item);
    if (!itens.length) return;
    const btn = document.querySelector('#entCorpo .btn-success');
    if (btn) { btn.disabled = true; btn.textContent = 'Gerando...'; }
    try {
        const PDFLib = await PDFOPS.lib.pdfLib();
        const qrcode = await PDFOPS.lib.qr();
        const bytes = await ENTREGAS_OPS.gerarPdfEtiquetas(itens, { PDFLib, qrcode }, { inicio: _ent.inicio });
        const rotulo = { pesquisa: 'pesquisa', compensacao: 'compensacao', advertencia: 'advertencia' }[_ent.tipo];
        const nome = `etiquetas-${String(_entNomeTurma(turmaAtual)).replace(/[^\w-]+/g, '')}-${rotulo}-${getTodayString()}.pdf`;
        _entEntregarPdf(bytes, nome);
        // próxima impressão começa depois da última etiqueta usada
        _ent.inicio = ((Math.max(1, _ent.inicio) - 1 + itens.length) % 33) + 1;
    } catch (e) {
        alert('Não consegui gerar o PDF das etiquetas: ' + (e.message || e));
    }
    renderEntregas();
}

function _entEntregarPdf(bytes, nome) {
    // No app Android a WebView não baixa arquivo: a ponte abre o PDF no leitor do aparelho.
    if (window.EdiProfApp && typeof window.EdiProfApp.abrirPdf === 'function') {
        let bin = '';
        const u8 = new Uint8Array(bytes);
        for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        window.EdiProfApp.abrirPdf(btoa(bin), nome);
        return;
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url; a.download = nome;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---- Fotos e revisão ----
function _entHtmlFotos(revisao) {
    const st = _entFila;
    const andamento = st.rodando
        ? `<div style="background:#edf3fd; border:1px solid #c8daf7; border-radius:6px; padding:8px; font-size:13px; margin-bottom:10px;">⏳ Lendo as fotos em segundo plano: ${st.feitas} de ${st.total}. Pode fechar esta janela e continuar usando o EdiProf.</div>` : '';
    const ultimo = st.resumo ? `<div style="background:#f0fff4; border:1px solid #c6f6d5; border-radius:6px; padding:8px; font-size:13px; margin-bottom:10px;">${st.resumo}</div>` : '';
    const itens = revisao.sort((a, b) => String(a.criadaEm).localeCompare(String(b.criadaEm))).map(r => _entHtmlItemRevisao(r)).join('');
    return `
        <label class="btn btn-primary" style="display:inline-block; cursor:pointer;">📷 Enviar fotos das entregas
            <input type="file" accept="image/*" multiple style="display:none;" onchange="entregasEnviarFotos(this.files); this.value='';"></label>
        <p style="font-size:12px; color:#5f6b7f; margin:6px 0 10px;">Fotografe as folhas do jeito que der (uma ou várias por foto, de qualquer lado) e envie todas juntas.
        O EdiProf acha as etiquetas, lê a bolinha pintada, marca a entrega e lança a nota. As fotos não saem deste aparelho e são apagadas depois de lidas.</p>
        ${andamento}${ultimo}
        <h4 style="margin:12px 0 6px;">Para revisar ${revisao.length ? `(${revisao.length})` : ''}</h4>
        ${itens || '<p class="empty-state" style="margin:0;">Nada para revisar.</p>'}`;
}

function _entHtmlItemRevisao(r) {
    const url = r.imagem ? URL.createObjectURL(r.imagem) : '';
    if (r.semEtiqueta) {
        return `<div style="display:flex; gap:10px; align-items:center; border:1px solid #e3e8ef; border-radius:8px; padding:8px; margin-bottom:8px;">
            ${url ? `<img src="${url}" style="width:120px; border-radius:4px;">` : ''}
            <div style="flex:1; font-size:13px;">Nenhuma etiqueta encontrada nesta foto. Tire outra foto mais de perto, com a etiqueta inteira e sem reflexo.</div>
            <button class="btn btn-sm btn-secondary" onclick="entregasDescartarRevisao('${r.id}')">Descartar</button></div>`;
    }
    const d = ENTREGAS_OPS.lerCodigo(r.codigo);
    const e = d ? _entEstudante(d.idEstudante) : null;
    const desc = d ? _entDescreverAlvo(d) : 'etiqueta desconhecida';
    const botoes = ENTREGAS_OPS.LAYOUT.valores.map(v => `<button class="btn btn-sm btn-outline-secondary" style="min-width:38px; padding:4px 6px;" onclick="entregasResolverRevisao('${r.id}', '${v}')">${v}</button>`).join('');
    return `<div style="border:1px solid #e3e8ef; border-radius:8px; padding:8px; margin-bottom:8px;">
        <div style="display:flex; gap:10px; align-items:flex-start; flex-wrap:wrap;">
            ${url ? `<img src="${url}" style="width:220px; max-width:100%; border-radius:4px; border:1px solid #eee;">` : ''}
            <div style="flex:1; min-width:180px; font-size:13px;">
                <strong>${_entEsc(e ? e.nome_completo : '(estudante não encontrado)')}</strong><br>
                <span style="color:#5f6b7f;">${_entEsc(desc)}</span><br>
                <span style="color:#c53030; font-size:12px;">${_entEsc(r.motivo || '')}</span>
            </div>
        </div>
        <div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:6px;">${botoes}
            <button class="btn btn-sm btn-secondary" style="margin-left:auto;" onclick="entregasDescartarRevisao('${r.id}')">Descartar</button></div>
    </div>`;
}

function _entDescreverAlvo(d) {
    if (d.tipo === 'pesquisa') {
        const t = (data.trabalhos || []).find(x => String(x.id) === String(d.ref));
        return t ? `${_entNomeTurma(t.id_turma)} · ${t.titulo}` : 'atividade apagada';
    }
    if (d.tipo === 'compensacao') {
        const c = (data.compensacoes || []).find(x => String(x.id) === String(d.ref));
        return c ? `${_entNomeTurma(c.id_turma)} · Compensação ${ENT_MESES[c.mes_referencia] || ''}` : 'compensação apagada';
    }
    const e = _entEstudante(d.idEstudante);
    const dia = /^D(\d{4})(\d{2})(\d{2})$/.exec(d.ref);
    return `${e ? _entNomeTurma(e.id_turma) : ''} · Advertência${dia ? ` ${dia[3]}/${dia[2]}` : ''}`;
}

async function entregasResolverRevisao(id, valor) {
    const r = (await _entTodos('revisao')).find(x => x.id === id);
    if (!r) return;
    const res = _entAplicar(r.codigo, valor, 'revisao');
    if (res.ok) {
        await _entApagar('revisao', id);
        await persistirDados();
        _entAtualizarTelas();
    } else {
        alert(res.motivo);
    }
    renderEntregas();
    _entAtualizarPilula();
}

async function entregasDescartarRevisao(id) {
    await _entApagar('revisao', id);
    renderEntregas();
    _entAtualizarPilula();
}

// ---- Pendências ----
function _entHtmlPendencias() {
    if (!turmaAtual) return '<p class="empty-state">Abra uma turma.</p>';
    const ests = _entEstudantesTurma(turmaAtual);
    const entregas = (data.entregas || []).filter(x => String(x.id_turma) === String(turmaAtual));
    const blocos = [];
    // Atividades com etiqueta lida (pelo menos uma entrega registrada por foto)
    const refs = [...new Set(entregas.filter(x => x.tipo === 'pesquisa').map(x => String(x.ref)))];
    refs.forEach(ref => {
        const t = (data.trabalhos || []).find(x => String(x.id) === ref);
        if (!t) return;
        const entregou = new Set(entregas.filter(x => x.tipo === 'pesquisa' && String(x.ref) === ref).map(x => String(x.id_estudante)));
        const faltam = ests.filter(e => !entregou.has(String(e.id)));
        blocos.push(`<div style="margin-bottom:12px;"><strong>📚 ${_entEsc(t.titulo)}</strong> <span style="color:#5f6b7f; font-size:12px;">(${t.bimestre || 1}º bim · ${entregou.size} entregaram)</span>
            <div style="font-size:13px; margin-top:4px;">${faltam.length ? '<span style="color:#c53030;">Faltam:</span> ' + faltam.map(e => _entEsc(e.nome_completo)).join(', ') : '✅ Todos entregaram.'}</div></div>`);
    });
    const comps = (data.compensacoes || []).filter(c => String(c.id_turma) === String(turmaAtual) && ['pendente', 'notificado'].includes(c.status || 'pendente') && estudanteAtivoPorId(c.id_estudante));
    if (comps.length) {
        const porMes = {};
        comps.forEach(c => { const k = `${c.ano_referencia}-${String(c.mes_referencia).padStart(2, '0')}`; (porMes[k] = porMes[k] || []).push(c); });
        Object.keys(porMes).sort().reverse().forEach(k => {
            const [ano, mes] = k.split('-').map(Number);
            blocos.push(`<div style="margin-bottom:12px;"><strong>⚖️ Compensação de ${ENT_MESES[mes]} ${ano}</strong>
                <div style="font-size:13px; margin-top:4px;"><span style="color:#c53030;">Faltam:</span> ${porMes[k].map(c => _entEsc((_entEstudante(c.id_estudante) || {}).nome_completo || '?')).join(', ')}</div></div>`);
        });
    }
    const adv = entregas.filter(x => x.tipo === 'advertencia');
    if (adv.length) {
        blocos.push(`<div style="margin-bottom:12px;"><strong>⚠️ Redações de advertência entregues</strong>
            <div style="font-size:13px; margin-top:4px;">${adv.map(x => `${_entEsc((_entEstudante(x.id_estudante) || {}).nome_completo || '?')} (${_entDataCurta(x.data)})`).join(', ')}</div></div>`);
    }
    return blocos.join('') || '<p class="empty-state">Nenhuma entrega lida por foto nesta turma ainda, e nenhuma compensação pendente.</p>';
}

// ---------------------------------------------------------------------------
// Aplicar uma leitura
// ---------------------------------------------------------------------------
// valor: '0'..'10' | 'EB'. origem: 'foto' | 'revisao'.
function _entAplicar(codigo, valor, origem) {
    const d = ENTREGAS_OPS.lerCodigo(codigo);
    if (!d) return { ok: false, motivo: 'Etiqueta de outro sistema.' };
    const nv = ENTREGAS_OPS.notaDoValor(valor);
    if (!nv) return { ok: false, motivo: 'Sem nota.' };
    if (!data.entregas) data.entregas = [];
    const idEst = idEstudanteGravado(d.idEstudante);
    const anterior = data.entregas.find(x => x.codigo === codigo);
    // Nota escolhida na revisão não é trocada por uma foto repetida depois.
    if (anterior && anterior.origem === 'revisao' && origem === 'foto') return { ok: true, repetida: true };
    if (anterior && anterior.nota === nv.nota && anterior.em_branco === nv.emBranco) return { ok: true, repetida: true };

    let idTurma = null;
    if (d.tipo === 'pesquisa') {
        const t = (data.trabalhos || []).find(x => String(x.id) === String(d.ref));
        if (!t) return { ok: false, motivo: 'A atividade desta etiqueta foi apagada.' };
        idTurma = t.id_turma;
        if (!data.notas) data.notas = [];
        const n = data.notas.find(x => x.id_trabalho == t.id && x.id_estudante == idEst);
        if (n) { n.valor = nv.nota; carimbarRegistro(n); }
        else data.notas.push(carimbarRegistro({ id: novoId(), id_trabalho: t.id, id_estudante: idEst, valor: nv.nota }));
    } else if (d.tipo === 'compensacao') {
        const c = (data.compensacoes || []).find(x => String(x.id) === String(d.ref));
        if (!c) return { ok: false, motivo: 'A compensação desta etiqueta foi apagada.' };
        idTurma = c.id_turma;
        const status = nv.emBranco ? 'nao_fez_folha' : 'entregue';
        if (c.status !== status) {
            c.status = status;
            (c.historico = c.historico || []).push({ status, data: getTodayString(), origem: 'etiqueta' });
        }
        c.nota_entrega = nv.nota;
        carimbarRegistro(c);
    } else {
        const e = _entEstudante(idEst);
        idTurma = e ? e.id_turma : null;
    }
    const reg = anterior || { id: novoId(), codigo };
    Object.assign(reg, {
        tipo: d.tipo, ref: d.ref, id_estudante: idEst, id_turma: idTurma,
        nota: nv.nota, em_branco: nv.emBranco, data: (anterior && anterior.data) || getTodayString(),
        lidoEm: new Date().toISOString(), origem
    });
    carimbarRegistro(reg);
    if (!anterior) data.entregas.push(reg);
    return { ok: true };
}

function _entAtualizarTelas() {
    const ativo = document.activeElement;
    if (ativo && /^(INPUT|TEXTAREA|SELECT)$/.test(ativo.tagName) && !ativo.closest('#modalEntregas')) return;
    if (document.getElementById('tabTrabalhos') && turmaAtual && typeof renderTrabalhos === 'function') { try { renderTrabalhos(); } catch (e) { } }
    if (document.getElementById('tabCompensacoes') && turmaAtual && typeof renderCompensacoes === 'function') { try { renderCompensacoes(); } catch (e) { } }
}

// ---------------------------------------------------------------------------
// Fila de fotos (segundo plano)
// ---------------------------------------------------------------------------
async function entregasEnviarFotos(lista) {
    const arquivos = Array.from(lista || []).filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
    if (!arquivos.length) return;
    const agora = new Date().toISOString();
    for (const f of arquivos) {
        await _entPor('fotos', { id: novoId(), uid: _entUid(), blob: f, nome: f.name, criadaEm: agora });
    }
    _entFila.resumo = '';
    entregasProcessarFila();
    renderEntregas();
}

function _entWorker() {
    if (_entFila.worker) return _entFila.worker;
    _entFila.worker = new Worker('entregas_worker.js?v=1.0');
    return _entFila.worker;
}

function _entLerNoWorker(foto) {
    return new Promise((ok) => {
        const w = _entWorker();
        const limite = setTimeout(() => { w.onmessage = null; w.terminate(); _entFila.worker = null; ok({ ok: false, erro: 'demorou demais' }); }, 120000);
        w.onmessage = ev => { if (ev.data && ev.data.id === foto.id) { clearTimeout(limite); ok(ev.data); } };
        w.onerror = ev => { clearTimeout(limite); w.terminate(); _entFila.worker = null; ok({ ok: false, erro: ev.message || 'erro no leitor' }); };
        w.postMessage({ id: foto.id, blob: foto.blob });
    });
}

async function entregasProcessarFila() {
    if (_entFila.rodando) return;
    if (!window.dadosCarregados || typeof ENTREGAS_OPS === 'undefined') return;
    let fotos;
    try { fotos = (await _entTodos('fotos')).filter(f => f.uid === _entUid()); } catch (e) { return; }
    if (!fotos.length) return;
    _entFila.rodando = true;
    _entFila.total = fotos.length;
    _entFila.feitas = 0;
    const cont = { lancadas: 0, revisar: 0, semEtiqueta: 0, erros: 0 };
    _entAtualizarPilula();
    try {
        while (true) {
            const pend = (await _entTodos('fotos')).filter(f => f.uid === _entUid()).sort((a, b) => String(a.criadaEm).localeCompare(String(b.criadaEm)));
            if (!pend.length) break;
            _entFila.total = _entFila.feitas + pend.length;
            const foto = pend[0];
            const r = await _entLerNoWorker(foto);
            if (!r.ok) {
                cont.erros++;
                await _entPor('revisao', { id: novoId(), uid: _entUid(), semEtiqueta: true, motivo: 'erro ao ler: ' + r.erro, criadaEm: new Date().toISOString() });
            } else if (!r.achadas.length) {
                cont.semEtiqueta++;
                await _entPor('revisao', { id: novoId(), uid: _entUid(), semEtiqueta: true, imagem: r.miniatura, criadaEm: new Date().toISOString() });
            } else {
                let mudou = false;
                for (const a of r.achadas) {
                    const res = a.valor ? _entAplicar(a.codigo, a.valor, 'foto') : { ok: false, motivo: a.motivo || 'bolinha não lida' };
                    if (res.ok) { if (!res.repetida) { cont.lancadas++; mudou = true; } continue; }
                    // Uma só pendência por etiqueta: a foto nova substitui a anterior.
                    const velhas = (await _entTodos('revisao')).filter(x => x.codigo === a.codigo);
                    for (const v of velhas) await _entApagar('revisao', v.id);
                    const jaLancada = (data.entregas || []).some(x => x.codigo === a.codigo);
                    if (jaLancada && !a.valor) continue; // outra foto da mesma etiqueta já resolveu
                    cont.revisar++;
                    await _entPor('revisao', { id: novoId(), uid: _entUid(), codigo: a.codigo, motivo: res.motivo, imagem: a.recorte, criadaEm: new Date().toISOString() });
                }
                if (mudou) await persistirDados();
            }
            await _entApagar('fotos', foto.id);
            _entFila.feitas++;
            _entAtualizarPilula();
            if (document.querySelector('#modalEntregas.active') && _ent.aba === 'fotos') renderEntregas();
        }
    } finally {
        _entFila.rodando = false;
        if (_entFila.worker) { _entFila.worker.terminate(); _entFila.worker = null; }
    }
    const partes = [`✅ ${cont.lancadas} nota(s) lançada(s)`];
    if (cont.revisar) partes.push(`${cont.revisar} para revisar`);
    if (cont.semEtiqueta) partes.push(`${cont.semEtiqueta} foto(s) sem etiqueta`);
    if (cont.erros) partes.push(`${cont.erros} foto(s) com erro`);
    _entFila.resumo = partes.join(' · ');
    _entAtualizarTelas();
    _entAtualizarPilula(true);
    if (document.querySelector('#modalEntregas.active')) renderEntregas();
}

// Pílula no canto da tela enquanto as fotos são lidas (e com o resultado no fim).
async function _entAtualizarPilula(fim) {
    let p = document.getElementById('entPilula');
    let nRev = 0;
    try { nRev = (await _entTodos('revisao')).filter(r => r.uid === _entUid()).length; } catch (e) { }
    if (!_entFila.rodando && !fim && !nRev) { if (p) p.remove(); return; }
    if (!p) {
        p = document.createElement('button');
        p.id = 'entPilula';
        p.type = 'button';
        p.style.cssText = 'position:fixed; left:12px; bottom:12px; z-index:990; border:none; border-radius:20px; padding:8px 14px; background:#1f2937; color:#fff; font-size:13px; box-shadow:0 4px 14px rgba(0,0,0,.25); cursor:pointer;';
        p.onclick = () => abrirEntregasEtiquetas('fotos');
        document.body.appendChild(p);
    }
    p.textContent = _entFila.rodando ? `🏷️ Lendo fotos ${_entFila.feitas}/${_entFila.total}` : (nRev ? `🏷️ ${nRev} para revisar` : `🏷️ ${_entFila.resumo}`);
    if (!_entFila.rodando && !nRev) setTimeout(() => { const q = document.getElementById('entPilula'); if (q && !_entFila.rodando) q.remove(); }, 8000);
}

// Retoma a fila (fotos enviadas antes de fechar o app) quando os dados terminam de carregar.
(function _entRetomar() {
    let tentativas = 0;
    const t = setInterval(() => {
        tentativas++;
        if (window.dadosCarregados && typeof currentUser !== 'undefined' && currentUser) {
            clearInterval(t);
            entregasProcessarFila();
            _entAtualizarPilula();
        } else if (tentativas > 120) clearInterval(t);
    }, 2000);
})();
