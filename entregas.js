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
//    As fotos ficam só neste aparelho (IndexedDB). Depois de lidas, cada folha (frente e
//    verso) fica ARQUIVADA, endireitada pelos 4 marcadores de canto, ligada à entrega;
//    entra no PDF do aluno. Não vão para a nuvem (dado pessoal, e pesado).
// 3) "📷 Fotografar entregas" (atalho na tela inicial): foto → mais fotos da mesma folha
//    (verso) → Próxima folha. Cada folha é um grupo, então frente e verso não se misturam.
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
        const req = indexedDB.open('ediprof_entregas', 2);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('fotos')) db.createObjectStore('fotos', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('revisao')) db.createObjectStore('revisao', { keyPath: 'id' });
            // Fotos das folhas lidas, guardadas como evidência (endireitadas, ~200 KB por página).
            if (!db.objectStoreNames.contains('arquivo')) db.createObjectStore('arquivo', { keyPath: 'id' });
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
            ${abaBtn('pendencias', '📋 Pendências e relatório')}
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
    const formato = _entFormato();
    const ehPimaco = formato === 'pimaco';
    const opcoesFormato = Object.entries(ENTREGAS_OPS.FORMATOS || { pimaco: { nome: 'Folha A4 Pimaco A4356' } })
        .map(([k, f]) => `<option value="${k}" ${k === formato ? 'selected' : ''}>${_entEsc(f.nome)}</option>`).join('');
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
            <label style="font-size:13px;">Papel
                <select onchange="_entSetFormato(this.value)" style="max-width:240px;">${opcoesFormato}</select></label>
            ${ehPimaco ? `<label style="font-size:13px;">Começar na etiqueta nº
                <input type="number" min="1" max="33" value="${_ent.inicio}" style="width:60px;" onchange="_ent.inicio=parseInt(this.value,10)||1"></label>` : ''}
            <button class="btn btn-success" ${n ? '' : 'disabled'} onclick="entregasGerarPdf()">🖨️ Gerar PDF (${n} etiqueta${n === 1 ? '' : 's'})</button>
        </div>
        <p style="font-size:11px; color:#7a869a; margin-top:8px;">${ehPimaco
            ? `Folha <strong>Pimaco A4356</strong> (33 por folha, 63,5 × 25,4 mm), impressora comum, escala 100% (sem "ajustar à página").
        "Começar na etiqueta nº" aproveita folha já usada (conta da esquerda para a direita, de cima para baixo).`
            : `Impressora térmica: o PDF sai com uma etiqueta por página, no tamanho do papel escolhido. Abra o PDF e mande imprimir pelo app da impressora (ex.: RawBT, ou o app do fabricante), escala 100%.`}</p>`;
}

function _entFormato() {
    let f = '';
    try { f = localStorage.getItem('ediprof_etq_formato') || ''; } catch (e) {}
    return (ENTREGAS_OPS.FORMATOS && ENTREGAS_OPS.FORMATOS[f]) ? f : 'pimaco';
}
function _entSetFormato(f) {
    try { localStorage.setItem('ediprof_etq_formato', f); } catch (e) {}
    renderEntregas();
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
        const bytes = await ENTREGAS_OPS.gerarPdfEtiquetas(itens, { PDFLib, qrcode }, { formato: _entFormato(), inicio: _ent.inicio });
        const rotulo = { pesquisa: 'pesquisa', compensacao: 'compensacao', advertencia: 'advertencia' }[_ent.tipo];
        const nome = `etiquetas-${String(_entNomeTurma(turmaAtual)).replace(/[^\w-]+/g, '')}-${rotulo}-${getTodayString()}.pdf`;
        _entEntregarPdf(bytes, nome);
        // próxima impressão começa depois da última etiqueta usada
        if (_entFormato() === 'pimaco') _ent.inicio = ((Math.max(1, _ent.inicio) - 1 + itens.length) % 33) + 1;
    } catch (e) {
        alert('Não consegui gerar o PDF das etiquetas: ' + (e.message || e));
    }
    renderEntregas();
}

function _entEntregarPdf(bytes, nome) {
    // No app Android a WebView não baixa arquivo: a ponte salva em Downloads/EdiProf e abre
    // (app novo); no app de 12/12 só existe abrirPdf (abre no leitor de PDF).
    const ponte = window.EdiProfApp;
    if (ponte && (typeof ponte.salvarArquivo === 'function' || typeof ponte.abrirPdf === 'function')) {
        let bin = '';
        const u8 = new Uint8Array(bytes);
        for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        if (typeof ponte.salvarArquivo === 'function') ponte.salvarArquivo(btoa(bin), nome, 'application/pdf');
        else ponte.abrirPdf(btoa(bin), nome);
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
        <button class="btn btn-primary" onclick="abrirFotografarEntregas()">📷 Fotografar folhas</button>
        <label class="btn btn-secondary" style="display:inline-block; cursor:pointer;">🖼️ Enviar da galeria (1 foto por folha)
            <input type="file" accept="image/*" multiple style="display:none;" onchange="entregasEnviarFotos(this.files); this.value='';"></label>
        <p style="font-size:12px; color:#5f6b7f; margin:6px 0 10px;">Em "Fotografar folhas", tire a foto da frente, a do verso (se tiver) e toque em <strong>Próxima folha</strong>.
        O EdiProf acha a etiqueta, lê a bolinha pintada, marca a entrega, lança a nota e arquiva a folha endireitada (para o PDF do aluno). As fotos ficam só neste aparelho.</p>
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
    const res = _entAplicar(r.codigo, valor, 'revisao', r.arquivo);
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
    const rel = `<div style="background:#f6f8fb; border:1px solid #e3e8ef; border-radius:8px; padding:10px; margin-bottom:14px;">
        <strong>📄 Relatório do aluno (PDF)</strong>
        <div style="display:flex; gap:8px; margin-top:6px; flex-wrap:wrap;">
            <select id="entRelAluno" style="flex:1; min-width:200px;">${ests.map(e => `<option value="${_entEsc(e.id)}">${_entEsc(e.nome_completo)}</option>`).join('')}</select>
            <button class="btn btn-primary btn-sm" onclick="entregasPdfAluno(document.getElementById('entRelAluno').value, this)">Gerar PDF</button>
        </div>
        <div style="font-size:11px; color:#7a869a; margin-top:4px;">Notas das atividades, compensações, advertências e ocorrências, e as folhas fotografadas neste aparelho.</div>
    </div>`;
    return rel + (blocos.join('') || '<p class="empty-state">Nenhuma entrega lida por foto nesta turma ainda, e nenhuma compensação pendente.</p>');
}

// ---------------------------------------------------------------------------
// Aplicar uma leitura
// ---------------------------------------------------------------------------
// valor: '0'..'10' | 'EB'. origem: 'foto' | 'revisao'.
function _entAplicar(codigo, valor, origem, arquivoId) {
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
    if (arquivoId) reg.arquivo = arquivoId;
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
        await _entPor('fotos', { id: novoId(), uid: _entUid(), blobs: [f], criadaEm: agora });
    }
    _entFila.resumo = '';
    entregasProcessarFila();
    renderEntregas();
}

function _entWorker() {
    if (_entFila.worker) return _entFila.worker;
    _entFila.worker = new Worker('entregas_worker.js?v=1.1');
    return _entFila.worker;
}

function _entLerNoWorker(foto) {
    return new Promise((ok) => {
        const w = _entWorker();
        const limite = setTimeout(() => { w.onmessage = null; w.terminate(); _entFila.worker = null; ok({ ok: false, erro: 'demorou demais' }); }, 120000);
        w.onmessage = ev => { if (ev.data && ev.data.id === foto.id) { clearTimeout(limite); ok(ev.data); } };
        w.onerror = ev => { clearTimeout(limite); w.terminate(); _entFila.worker = null; ok({ ok: false, erro: ev.message || 'erro no leitor' }); };
        w.postMessage({ id: foto.id, blobs: foto.blobs || (foto.blob ? [foto.blob] : []) });
    });
}

async function entregasProcessarFila() {
    if (_entFila.rodando) return;
    if (!window.dadosCarregados || typeof ENTREGAS_OPS === 'undefined') return;
    let fotos;
    try { fotos = (await _entTodos('fotos')).filter(f => f.uid === _entUid() && !f.aberta); } catch (e) { return; }
    if (!fotos.length) return;
    _entFila.rodando = true;
    _entFila.total = fotos.length;
    _entFila.feitas = 0;
    const cont = { lancadas: 0, revisar: 0, semEtiqueta: 0, erros: 0 };
    _entAtualizarPilula();
    try {
        while (true) {
            const pend = (await _entTodos('fotos')).filter(f => f.uid === _entUid() && !f.aberta).sort((a, b) => String(a.criadaEm).localeCompare(String(b.criadaEm)));
            if (!pend.length) break;
            _entFila.total = _entFila.feitas + pend.length;
            const foto = pend[0];
            const r = await _entLerNoWorker(foto);
            if (!r.ok) {
                cont.erros++;
                await _entPor('revisao', { id: novoId(), uid: _entUid(), semEtiqueta: true, motivo: 'erro ao ler: ' + r.erro, criadaEm: new Date().toISOString() });
            } else if (!r.achadas.length) {
                cont.semEtiqueta++;
                await _entPor('revisao', { id: novoId(), uid: _entUid(), semEtiqueta: true, imagem: (r.arquivos || [])[0] || null, criadaEm: new Date().toISOString() });
            } else {
                let mudou = false;
                const cods = r.achadas.map(a => a.codigo);
                // Arquiva a folha (frente e verso). Foto nova da mesma etiqueta substitui a antiga.
                for (const velho of (await _entTodos('arquivo')).filter(x => x.uid === _entUid() && (x.codigos || []).every(c => cods.includes(c)))) {
                    await _entApagar('arquivo', velho.id);
                }
                await _entPor('arquivo', { id: foto.id, uid: _entUid(), codigos: cods, fotos: r.arquivos || [], paginas: r.paginas || [], data: getTodayString(), criadaEm: new Date().toISOString() });
                for (const c of cods) {
                    const reg = (data.entregas || []).find(x => x.codigo === c);
                    if (reg && reg.arquivo !== foto.id) { reg.arquivo = foto.id; carimbarRegistro(reg); mudou = true; }
                }
                for (const a of r.achadas) {
                    const res = a.valor ? _entAplicar(a.codigo, a.valor, 'foto', foto.id) : { ok: false, motivo: a.motivo || 'bolinha não lida' };
                    if (res.ok) { if (!res.repetida) { cont.lancadas++; mudou = true; } continue; }
                    // Uma só pendência por etiqueta: a foto nova substitui a anterior.
                    const velhas = (await _entTodos('revisao')).filter(x => x.codigo === a.codigo);
                    for (const v of velhas) await _entApagar('revisao', v.id);
                    const jaLancada = (data.entregas || []).some(x => x.codigo === a.codigo);
                    if (jaLancada && !a.valor) continue; // outra foto da mesma etiqueta já resolveu
                    cont.revisar++;
                    await _entPor('revisao', { id: novoId(), uid: _entUid(), codigo: a.codigo, motivo: res.motivo, imagem: a.recorte, arquivo: foto.id, criadaEm: new Date().toISOString() });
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

// ---------------------------------------------------------------------------
// 📷 Fotografar entregas (atalho da tela inicial)
// Cada folha é um grupo: Foto (frente) → Foto (verso) → Próxima folha.
// A folha aberta fica gravada no aparelho a cada foto (não se perde se o app fechar).
// ---------------------------------------------------------------------------
let _entCam = { folhas: 0 };

async function _entFolhaAberta() {
    const abertas = (await _entTodos('fotos')).filter(f => f.uid === _entUid() && f.aberta);
    return abertas.sort((a, b) => String(a.criadaEm).localeCompare(String(b.criadaEm)))[0] || null;
}

async function abrirFotografarEntregas() {
    if (typeof closeModal === 'function' && document.getElementById('modalEntregas')) closeModal('modalEntregas');
    let tela = document.getElementById('entCamera');
    if (!tela) {
        tela = document.createElement('div');
        tela.id = 'entCamera';
        tela.style.cssText = 'position:fixed; inset:0; z-index:1000; background:#f6f8fb; overflow-y:auto; padding:14px; box-sizing:border-box;';
        document.body.appendChild(tela);
    }
    tela.style.display = 'block';
    if (window.EdiProfApp && typeof window.EdiProfApp.permitirPuxarAtualizar === 'function') { try { window.EdiProfApp.permitirPuxarAtualizar(false); } catch (e) { } }
    await _entRenderCamera();
}

async function fecharFotografarEntregas() {
    await entregasProximaFolha(true);
    const tela = document.getElementById('entCamera');
    if (tela) { tela.querySelectorAll('img').forEach(i => URL.revokeObjectURL(i.src)); tela.style.display = 'none'; tela.innerHTML = ''; }
    if (window.EdiProfApp && typeof window.EdiProfApp.permitirPuxarAtualizar === 'function') { try { window.EdiProfApp.permitirPuxarAtualizar(true); } catch (e) { } }
}

async function _entRenderCamera() {
    const tela = document.getElementById('entCamera');
    if (!tela || tela.style.display === 'none') return;
    tela.querySelectorAll('img').forEach(i => URL.revokeObjectURL(i.src));
    const folha = await _entFolhaAberta();
    const fotos = folha ? folha.blobs : [];
    let nRev = 0;
    try { nRev = (await _entTodos('revisao')).filter(r => r.uid === _entUid()).length; } catch (e) { }
    const miniaturas = fotos.map((b, i) => `<div style="position:relative;">
            <img src="${URL.createObjectURL(b)}" style="height:120px; border-radius:6px; border:1px solid #cdd5e1; display:block;">
            <span style="position:absolute; left:4px; top:4px; background:#1f2937; color:#fff; font-size:11px; border-radius:4px; padding:1px 5px;">${i === 0 ? 'frente' : (i === 1 ? 'verso' : 'foto ' + (i + 1))}</span>
            <button onclick="entregasTirarFotoDaFolha(${i})" title="Tirar esta foto" style="position:absolute; right:4px; top:4px; border:none; background:#c53030; color:#fff; border-radius:50%; width:22px; height:22px; cursor:pointer;">×</button>
        </div>`).join('');
    const lendo = _entFila.rodando ? `⏳ lendo ${_entFila.feitas} de ${_entFila.total}` : (_entFila.resumo || '');
    tela.innerHTML = `
        <div style="max-width:560px; margin:0 auto;">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
                <h2 style="margin:0; font-size:20px;">📷 Fotografar entregas</h2>
                <button class="btn btn-secondary btn-sm" onclick="fecharFotografarEntregas()">Concluir</button>
            </div>
            <div style="background:#fff; border:1px solid #e3e8ef; border-radius:10px; padding:12px; margin-bottom:12px;">
                <div style="font-weight:bold; margin-bottom:6px;">Folha ${_entCam.folhas + 1}${fotos.length ? ` · ${fotos.length} foto${fotos.length > 1 ? 's' : ''}` : ''}</div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; min-height:40px;">${miniaturas || '<span style="color:#7a869a; font-size:13px;">Tire a foto da frente (com a etiqueta). Se a folha tiver verso, tire outra.</span>'}</div>
            </div>
            <label style="display:block; text-align:center; background:#2563c9; color:#fff; border-radius:12px; padding:22px 10px; font-size:20px; font-weight:bold; cursor:pointer; margin-bottom:10px;">
                📷 ${fotos.length ? 'Foto do verso / mais uma' : 'Foto da frente'}
                <input type="file" accept="image/*" capture="environment" style="display:none;" onchange="entregasAdicionarFotoNaFolha(this.files); this.value='';">
            </label>
            <button onclick="entregasProximaFolha()" ${fotos.length ? '' : 'disabled'} style="display:block; width:100%; border:none; background:${fotos.length ? '#2f855a' : '#a0aec0'}; color:#fff; border-radius:12px; padding:18px 10px; font-size:18px; font-weight:bold; cursor:${fotos.length ? 'pointer' : 'default'}; margin-bottom:10px;">➡️ Próxima folha</button>
            <label style="display:block; text-align:center; font-size:13px; color:#2563c9; cursor:pointer; margin-bottom:14px;">
                🖼️ Pôr fotos da galeria nesta folha
                <input type="file" accept="image/*" multiple style="display:none;" onchange="entregasAdicionarFotoNaFolha(this.files); this.value='';">
            </label>
            <div style="font-size:13px; color:#3d4759; background:#fff; border:1px solid #e3e8ef; border-radius:8px; padding:10px;">
                Folhas enviadas agora: <strong>${_entCam.folhas}</strong><span id="entCamStatus">${lendo ? ` · ${_entEsc(lendo)}` : ''}</span>
                ${nRev ? `<br><a href="#" onclick="fecharFotografarEntregas().then(() => abrirEntregasEtiquetas('fotos')); return false;">🔎 ${nRev} para revisar</a>` : ''}
                <div style="font-size:11px; color:#7a869a; margin-top:6px;">A leitura acontece em segundo plano: pode seguir fotografando. O app acha a turma e a atividade pela etiqueta e arquiva a folha, endireitada pelos 4 quadradinhos dos cantos.</div>
            </div>
        </div>`;
}

async function entregasAdicionarFotoNaFolha(lista) {
    const arquivos = Array.from(lista || []).filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name));
    if (!arquivos.length) return;
    let folha = await _entFolhaAberta();
    if (!folha) folha = { id: novoId(), uid: _entUid(), blobs: [], aberta: true, criadaEm: new Date().toISOString() };
    folha.blobs = folha.blobs.concat(arquivos);
    await _entPor('fotos', folha);
    await _entRenderCamera();
}

async function entregasTirarFotoDaFolha(i) {
    const folha = await _entFolhaAberta();
    if (!folha) return;
    folha.blobs.splice(i, 1);
    if (folha.blobs.length) await _entPor('fotos', folha); else await _entApagar('fotos', folha.id);
    await _entRenderCamera();
}

async function entregasProximaFolha(silencioso) {
    const folha = await _entFolhaAberta();
    if (!folha) return;
    if (!folha.blobs.length) { await _entApagar('fotos', folha.id); return; }
    folha.aberta = false;
    folha.criadaEm = new Date().toISOString();
    await _entPor('fotos', folha);
    _entCam.folhas++;
    _entFila.resumo = '';
    entregasProcessarFila();
    if (!silencioso) {
        await _entRenderCamera();
        if (navigator.vibrate) { try { navigator.vibrate(40); } catch (e) { } }
    }
}

// A tela da câmera acompanha a leitura (só o texto do andamento, sem recriar as miniaturas).
setInterval(() => {
    const el = document.getElementById('entCamStatus');
    if (el) el.textContent = _entFila.rodando ? ` · ⏳ lendo ${_entFila.feitas} de ${_entFila.total}` : (_entFila.resumo ? ' · ' + _entFila.resumo : '');
}, 2000);

// ---------------------------------------------------------------------------
// 📄 PDF do aluno: notas, compensações, advertências, ocorrências e as folhas arquivadas
// ---------------------------------------------------------------------------
async function entregasPdfAluno(idEst, botao) {
    const e = _entEstudante(idEst);
    if (!e) return alert('Estudante não encontrado.');
    const rotuloAntigo = botao ? botao.textContent : '';
    if (botao) { botao.disabled = true; botao.textContent = 'Gerando...'; }
    try {
        const PDFLib = await PDFOPS.lib.pdfLib();
        const { PDFDocument, StandardFonts, rgb } = PDFLib;
        const T = ENTREGAS_OPS.textoSeguro;
        const doc = await PDFDocument.create();
        doc.setTitle('Relatório - ' + T(e.nome_completo));
        const fonte = await doc.embedFont(StandardFonts.Helvetica);
        const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
        const A4 = [595.28, 841.89], M = 42;
        let pg = doc.addPage(A4), y = A4[1] - M;
        const novaPg = () => { pg = doc.addPage(A4); y = A4[1] - M; };
        const linha = (txt, tam, f, cor) => {
            tam = tam || 10; f = f || fonte;
            const palavras = T(txt).split(' ');
            let atual = '';
            const largura = A4[0] - 2 * M;
            const sai = t => { if (y < M + tam) novaPg(); pg.drawText(t, { x: M, y: y - tam, size: tam, font: f, color: cor || rgb(0.1, 0.1, 0.1) }); y -= tam * 1.35; };
            palavras.forEach(p => {
                const teste = atual ? atual + ' ' + p : p;
                if (f.widthOfTextAtSize(teste, tam) > largura && atual) { sai(atual); atual = p; } else atual = teste;
            });
            if (atual) sai(atual);
        };
        const espaco = n => { y -= n || 8; };
        const turma = _entTurma(e.id_turma);
        linha('Relatório do estudante', 16, negrito);
        linha(`${e.nome_completo} · ${turma ? turma.nome : ''}${turma && turma.disciplina ? ' · ' + turma.disciplina : ''}`, 12, negrito);
        linha(`Emitido em ${_entDataCurta(getTodayString())}/${getTodayString().slice(0, 4)} pelo EdiProf`, 9, fonte, rgb(0.4, 0.4, 0.4));
        espaco(10);

        // Atividades e notas
        const entregas = (data.entregas || []).filter(x => String(x.id_estudante) === String(e.id));
        const ativs = (data.trabalhos || []).filter(t => String(t.id_turma) === String(e.id_turma) && !ENT_TIPOS_AUTOMATICOS.includes(t.tipo))
            .sort((a, b) => (Number(a.bimestre || 1) - Number(b.bimestre || 1)) || String(a.titulo).localeCompare(String(b.titulo)));
        linha('Atividades', 12, negrito);
        if (!ativs.length) linha('Nenhuma atividade cadastrada.', 10);
        ativs.forEach(t => {
            const n = (data.notas || []).find(x => x.id_trabalho == t.id && x.id_estudante == e.id);
            const ent = entregas.find(x => x.tipo === 'pesquisa' && String(x.ref) === String(t.id));
            const nota = n && n.valor !== '' && n.valor != null ? `nota ${n.valor}` : 'sem nota';
            const st = ent ? (ent.em_branco ? `entregou em branco em ${_entDataCurta(ent.data)}` : `entregue em ${_entDataCurta(ent.data)}`) : '';
            linha(`${t.bimestre || 1}º bim · ${t.titulo} — ${nota}${st ? ' — ' + st : ''}${ent && ent.arquivo ? ' (folha anexa)' : ''}`, 10);
        });
        espaco();

        // Compensações
        const comps = (data.compensacoes || []).filter(c => String(c.id_estudante) === String(e.id))
            .sort((a, b) => (a.ano_referencia - b.ano_referencia) || (a.mes_referencia - b.mes_referencia));
        linha('Compensações de falta', 12, negrito);
        if (!comps.length) linha('Nenhuma.', 10);
        comps.forEach(c => {
            const st = (typeof STATUS_COMPENSACAO !== 'undefined' && STATUS_COMPENSACAO[c.status || 'pendente']) ? STATUS_COMPENSACAO[c.status || 'pendente'].curto : (c.status || 'pendente');
            const dias = Array.isArray(c.dias_faltas) && c.dias_faltas.length ? ' (dias ' + c.dias_faltas.map(d => parseInt(String(d.data).slice(8, 10), 10)).join(', ') + ')' : '';
            linha(`${ENT_MESES[c.mes_referencia] || ''}/${c.ano_referencia} · ${c.qtd_faltas || 0} falta(s)${dias} · ${st}${c.nota_entrega ? ' · nota ' + c.nota_entrega : ''}`, 10);
        });
        espaco();

        // Advertências e ocorrências
        linha('Advertências e ocorrências', 12, negrito);
        const adv = entregas.filter(x => x.tipo === 'advertencia');
        const ocs = (data.ocorrencias || []).filter(o => (o.ids_estudantes || []).map(String).includes(String(e.id)))
            .sort((a, b) => String(a.data).localeCompare(String(b.data)));
        if (!adv.length && !ocs.length) linha('Nenhuma.', 10);
        ocs.forEach(o => linha(`${_entDataCurta(o.data)}/${String(o.data || '').slice(0, 4)} · ocorrência${o.tipo ? ' (' + o.tipo + ')' : ''}: ${String(o.relato || '').replace(/\s+/g, ' ').slice(0, 220)}`, 10));
        adv.forEach(x => linha(`${_entDataCurta(x.data)} · redação de advertência entregue${x.em_branco ? ' em branco' : ''}${x.nota ? ' · nota ' + x.nota : ''}`, 10));

        // Folhas arquivadas
        const arqs = (await _entTodos('arquivo')).filter(a => a.uid === _entUid() && (a.codigos || []).some(c => { const d = ENTREGAS_OPS.lerCodigo(c); return d && String(d.idEstudante) === String(e.id); }))
            .sort((a, b) => String(a.criadaEm).localeCompare(String(b.criadaEm)));
        espaco();
        linha(`Folhas arquivadas neste aparelho: ${arqs.reduce((n, a) => n + (a.fotos || []).length, 0)} página(s)`, 10, fonte, rgb(0.4, 0.4, 0.4));
        for (const a of arqs) {
            const cod = (a.codigos || []).map(c => ENTREGAS_OPS.lerCodigo(c)).find(d => d && String(d.idEstudante) === String(e.id));
            const titulo = cod ? _entDescreverAlvo(cod) : '';
            for (let i = 0; i < (a.fotos || []).length; i++) {
                let img;
                try { img = await doc.embedJpg(await a.fotos[i].arrayBuffer()); } catch (err) { continue; }
                const p = doc.addPage(A4);
                p.drawText(T(`${e.nome_completo} · ${titulo} · ${_entDataCurta(a.data)} · página ${i + 1} de ${a.fotos.length}`), { x: 24, y: A4[1] - 20, size: 8, font: fonte, color: rgb(0.35, 0.35, 0.35) });
                const maxW = A4[0] - 30, maxH = A4[1] - 40;
                const s = Math.min(maxW / img.width, maxH / img.height);
                p.drawImage(img, { x: (A4[0] - img.width * s) / 2, y: (A4[1] - 28 - img.height * s), width: img.width * s, height: img.height * s });
            }
        }
        const bytes = await doc.save();
        _entEntregarPdf(bytes, `relatorio-${T(e.nome_completo).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').slice(0, 40)}-${getTodayString()}.pdf`);
    } catch (err) {
        alert('Não consegui gerar o relatório: ' + (err.message || err));
    } finally {
        if (botao) { botao.disabled = false; botao.textContent = rotuloAntigo; }
    }
}
