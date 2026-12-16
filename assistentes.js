// ASSISTENTES AUTORIZADOS — Claude, ChatGPT, Gemini... lendo o status do robô (16/12/2026).
//
// O status e o registro do robô da Sala do Futuro não são mais públicos. Um assistente só lê
// depois que o professor autoriza com o login do EdiProf, de um destes jeitos:
//   - CONECTOR: o professor adiciona o endereço <servidor>/mcp no assistente; o assistente
//     abre esta página com ?autorizarAssistente=<pedido>; o professor entra e clica Autorizar.
//   - CHAVE: aqui no Perfil ele gera uma chave para um assistente e cola nele.
// A lista (com revogar) fica no Perfil, na seção do robô. O servidor é o mesmo das
// assinaturas (assinatura/assistente.mjs).

const _ASSIST_PEDIDO_CHAVE = 'ediprof_autorizar_assistente';
(function guardarPedidoDaUrl() {
    try {
        const p = new URLSearchParams(location.search).get('autorizarAssistente');
        if (p && /^ped_[A-Za-z0-9_-]+$/.test(p)) {
            sessionStorage.setItem(_ASSIST_PEDIDO_CHAVE, p);
            const u = new URL(location.href);
            u.searchParams.delete('autorizarAssistente');
            history.replaceState(null, '', u.pathname + u.search + u.hash);
        }
    } catch (e) { }
})();

// Endereço canônico do servidor (profsis3.vercel.app redireciona para cá, e o navegador não
// segue redirecionamento no pedido de CORS).
const SERVIDOR_ASSISTENTES = 'https://profsis.vercel.app';
async function _assistServico() { return SERVIDOR_ASSISTENTES; }

async function _assistFetch(caminho, op) {
    const u = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
    if (!u) throw new Error('Entre no EdiProf primeiro.');
    const token = await u.getIdToken();
    op = Object.assign({}, op || {});
    op.headers = Object.assign({ authorization: 'Bearer ' + token, 'content-type': 'application/json' }, op.headers || {});
    const r = await fetch((await _assistServico()) + caminho, op);
    let d = {};
    try { d = await r.json(); } catch (e) { }
    if (!r.ok) throw new Error(d.erro || ('Falha ' + r.status));
    return d;
}

function _assistEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function _assistModal(id, titulo, corpoHtml) {
    let m = document.getElementById(id);
    if (!m) {
        m = document.createElement('div');
        m.id = id;
        m.className = 'modal';
        document.body.appendChild(m);
    }
    m.innerHTML = `<div class="modal-content" style="max-width:560px;">
        <div class="modal-header"><h2>${titulo}</h2><button class="close-btn" onclick="document.getElementById('${id}').classList.remove('active')">×</button></div>
        <div class="assist-corpo">${corpoHtml}</div></div>`;
    m.classList.add('active');
    return m;
}

function _assistData(ms) {
    if (!ms) return 'nunca';
    const d = new Date(Number(ms));
    return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

// ---- Perfil: lista, nova chave, revogar ----
async function abrirAssistentesAutorizados() {
    const m = _assistModal('modalAssistentes', '🔐 Assistentes autorizados', '<p>Carregando…</p>');
    const corpo = m.querySelector('.assist-corpo');
    let d;
    try { d = await _assistFetch('/assistentes'); } catch (e) {
        corpo.innerHTML = `<p style="color:#b42318;">Não consegui abrir a lista: ${_assistEsc(e.message)}</p>`;
        return;
    }
    const lista = d.autorizacoes || [];
    corpo.innerHTML = `
        <p style="font-size:13px;">Assistentes de IA (Claude, ChatGPT, Gemini…) que usam o EdiProf por você: veem o status do robô e a parte sem dados de estudante (turmas, grade, registros de aula, agenda) e, com "pode alterar", escrevem registros, mudam a agenda e pedem ao robô para refazer um lançamento. <b>Estudantes, chamada, notas e tutoria nunca saem do aparelho.</b></p>
        <div style="font-size:13px; margin:8px 0;">${lista.length ? lista.map(a => `
            <div style="display:flex; align-items:center; gap:8px; padding:6px 0; border-bottom:1px solid #e3e8ef;">
                <div style="flex:1;"><b>${_assistEsc(a.nome)}</b> <span style="color:#5f6b7f;">(${a.tipo === 'chave' ? 'chave' : 'conector'})</span><br>
                <span style="font-size:11px; color:#5f6b7f;">autorizado ${_assistData(a.criadoEm)} · último uso ${_assistData(a.usadoEm)}</span><br>
                <label style="font-size:12px;"><input type="checkbox" ${a.podeAlterar ? 'checked' : ''} onchange="permitirAlterarAssistente('${_assistEsc(a.id)}', this.checked)"> pode alterar</label></div>
                <button class="btn btn-danger" style="padding:4px 10px;" onclick="revogarAssistente('${_assistEsc(a.id)}', '${_assistEsc(a.nome).replace(/'/g, '')}')">Revogar</button>
            </div>`).join('') : '<p style="color:#5f6b7f;">Nenhum assistente autorizado.</p>'}</div>
        <h4 style="margin:14px 0 4px;">Conectar pelo login (sem colar nada)</h4>
        <p style="font-size:12px; margin:0 0 4px;">No Claude ou no ChatGPT, adicione um conector personalizado com este endereço. Ele abre o EdiProf e você clica <b>Autorizar</b>.</p>
        <div style="display:flex; gap:6px;"><input id="assistEnderecoMcp" readonly value="${_assistEsc(d.mcp)}" style="flex:1; font-size:12px;">
            <button class="btn btn-secondary" onclick="_assistCopiar('assistEnderecoMcp')">Copiar</button></div>
        <h4 style="margin:14px 0 4px;">Chave para colar (GPTs, Gemini, scripts)</h4>
        <div style="display:flex; gap:6px;"><input id="assistNomeChave" placeholder="Nome do assistente (ex.: Gemini)" style="flex:1;">
            <button class="btn btn-primary" onclick="criarChaveAssistente()">Gerar chave</button></div>
        <div id="assistChaveNova" style="margin-top:8px;"></div>`;
}

function _assistCopiar(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.select();
    try { navigator.clipboard.writeText(el.value); } catch (e) { document.execCommand('copy'); }
}

async function criarChaveAssistente() {
    const nome = (document.getElementById('assistNomeChave') || {}).value || '';
    const area = document.getElementById('assistChaveNova');
    if (!nome.trim()) { area.innerHTML = '<p style="color:#b42318; font-size:12px;">Dê um nome para lembrar onde a chave foi usada.</p>'; return; }
    area.innerHTML = '<p style="font-size:12px;">Gerando…</p>';
    try {
        const d = await _assistFetch('/assistentes', { method: 'POST', body: JSON.stringify({ nome: nome.trim() }) });
        await abrirAssistentesAutorizados();
        document.getElementById('assistChaveNova').innerHTML = `
            <div style="background:#fff8e6; border:1px solid #f5c26b; border-radius:6px; padding:8px; font-size:12px;">
            <b>Chave de "${_assistEsc(d.nome)}"</b> — copie agora: ela não aparece de novo.
            <div style="display:flex; gap:6px; margin:6px 0;"><input id="assistChaveTexto" readonly value="${_assistEsc(d.chave)}" style="flex:1; font-size:12px;">
            <button class="btn btn-secondary" onclick="_assistCopiar('assistChaveTexto')">Copiar</button></div>
            Use no cabeçalho <code>Authorization: Bearer &lt;chave&gt;</code> em <code>${_assistEsc(d.status)}</code> (status) ou <code>${_assistEsc(d.mcp)}</code> (conector MCP).
            Quem tiver a chave usa o EdiProf como este assistente até você revogar.</div>`;
    } catch (e) {
        area.innerHTML = `<p style="color:#b42318; font-size:12px;">${_assistEsc(e.message)}</p>`;
    }
}

async function permitirAlterarAssistente(id, pode) {
    try { await _assistFetch('/assistentes', { method: 'PATCH', body: JSON.stringify({ id, podeAlterar: !!pode }) }); }
    catch (e) { alert('Não consegui mudar a permissão: ' + e.message); abrirAssistentesAutorizados(); }
}

async function revogarAssistente(id, nome) {
    if (!confirm('Revogar o acesso de "' + nome + '"? Ele perde o acesso ao EdiProf na hora.')) return;
    try { await _assistFetch('/assistentes?id=' + encodeURIComponent(id), { method: 'DELETE' }); }
    catch (e) { alert('Não consegui revogar: ' + e.message); }
    abrirAssistentesAutorizados();
}

// ---- Pedido vindo de um conector: "Autorizar <assistente>?" ----
let _assistPedidoAberto = false;
async function verificarPedidoAssistente() {
    let pedido = '';
    try { pedido = sessionStorage.getItem(_ASSIST_PEDIDO_CHAVE) || ''; } catch (e) { }
    if (!pedido || _assistPedidoAberto) return;
    const u = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
    if (!u || typeof currentUser === 'undefined' || !currentUser) return; // espera o login
    _assistPedidoAberto = true;
    const m = _assistModal('modalAutorizarAssistente', '🔐 Autorizar assistente', '<p>Carregando…</p>');
    const corpo = m.querySelector('.assist-corpo');
    let info;
    try {
        const r = await fetch((await _assistServico()) + '/oauth/aprovar?pedido=' + encodeURIComponent(pedido));
        info = await r.json();
        if (!r.ok) throw new Error(info.erro || 'Pedido inválido');
    } catch (e) {
        try { sessionStorage.removeItem(_ASSIST_PEDIDO_CHAVE); } catch (x) { }
        corpo.innerHTML = `<p style="color:#b42318;">${_assistEsc(e.message)}</p>`;
        return;
    }
    corpo.innerHTML = `
        <p><b>${_assistEsc(info.nome)}</b> (${_assistEsc(info.destino)}) quer acesso à sua conta do EdiProf (${_assistEsc(u.email || '')}).</p>
        <p style="font-size:13px;">Pode: ${_assistEsc(info.escopo)}<br>Você pode tirar a permissão de alterar ou revogar quando quiser no Perfil, em "Assistentes autorizados".</p>
        <div style="display:flex; gap:8px; margin-top:12px;">
            <button class="btn btn-success" style="flex:1;" onclick="responderPedidoAssistente('autorizar')">Autorizar</button>
            <button class="btn btn-secondary" style="flex:1;" onclick="responderPedidoAssistente('recusar')">Recusar</button></div>`;
}

async function responderPedidoAssistente(decisao) {
    let pedido = '';
    try { pedido = sessionStorage.getItem(_ASSIST_PEDIDO_CHAVE) || ''; sessionStorage.removeItem(_ASSIST_PEDIDO_CHAVE); } catch (e) { }
    const corpo = document.querySelector('#modalAutorizarAssistente .assist-corpo');
    if (corpo) corpo.innerHTML = '<p>Voltando para o assistente…</p>';
    try {
        const d = await _assistFetch('/oauth/aprovar', { method: 'POST', body: JSON.stringify({ pedido, decisao }) });
        if (d.redirect) location.href = d.redirect;
    } catch (e) {
        if (corpo) corpo.innerHTML = `<p style="color:#b42318;">${_assistEsc(e.message)}</p>`;
    }
}

setInterval(verificarPedidoAssistente, 1500);
