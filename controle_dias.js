// controle_dias.js — aba "Dias especiais" da página Controle (controle.js).
//
// Pedido de 15/12/2026, para o robô da Sala do Futuro:
//  - SÁBADO LETIVO: o professor escolhe o sábado e o dia da semana cuja grade ele segue; o robô
//    lança aquele sábado com as aulas (turmas e horários) desse dia da semana.
//  - REGISTRO IGUAL: para dias como Saresp ou Conselho de classe, um texto só que o robô põe no
//    registro de TODAS as aulas daquele dia (no lugar do registro do dia/semana/genérico).
// Quem usa os dois é tarefasRoboSalaFuturo (app.js). Dia que já passou entra na fila do robô
// como dia anterior (robo_dias_extras), como o seletor de data do Painel do robô.
//
// Dados (nuvem, sem estudante):
//   data.controleAgenda.diasEspeciais { sabados: [{ data, segue }], registrosIguais: [{ data, texto }] }

const DIAS_SEGUE_SABADO = ['', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta'];

function _cfgDiasEspeciais() {
    if (!data.controleAgenda || typeof data.controleAgenda !== 'object') data.controleAgenda = {};
    const a = data.controleAgenda;
    if (!a.diasEspeciais || typeof a.diasEspeciais !== 'object') a.diasEspeciais = {};
    const d = a.diasEspeciais;
    if (!Array.isArray(d.sabados)) d.sabados = [];
    if (!Array.isArray(d.registrosIguais)) d.registrosIguais = [];
    return d;
}

function _dataBRDias(iso) { const [a, m, d] = String(iso).split('-'); return `${d}/${m}/${a}`; }

async function _salvarDiasEspeciais(dataStr) {
    await persistirDados();
    // Dia que já passou: o robô lança como dia anterior. Hoje e dias futuros vão com as tarefas normais.
    if (dataStr && typeof getTodayString === 'function' && dataStr < getTodayString() && typeof _roboAdicionarDia === 'function') _roboAdicionarDia(dataStr);
    if (typeof enviarTarefasRoboApp === 'function') enviarTarefasRoboApp();
    rerenderControle();
}

async function adicionarSabadoLetivo() {
    const dataStr = (document.getElementById('sabadoLetivoData') || {}).value;
    const segue = parseInt((document.getElementById('sabadoLetivoSegue') || {}).value) || 0;
    if (!dataStr) { alert('Escolha a data do sábado.'); return; }
    if (new Date(dataStr + 'T12:00:00').getDay() !== 6) { alert('Essa data não é um sábado.'); return; }
    if (segue < 1 || segue > 5) { alert('Escolha qual dia da semana o sábado segue.'); return; }
    const d = _cfgDiasEspeciais();
    d.sabados = d.sabados.filter(s => s && s.data !== dataStr).concat([{ data: dataStr, segue }]).sort((x, y) => x.data.localeCompare(y.data));
    await _salvarDiasEspeciais(dataStr);
}

async function removerSabadoLetivo(dataStr) {
    const d = _cfgDiasEspeciais();
    d.sabados = d.sabados.filter(s => s && s.data !== dataStr);
    await _salvarDiasEspeciais();
}

async function adicionarRegistroIgual() {
    const dataStr = (document.getElementById('registroIgualData') || {}).value;
    const texto = ((document.getElementById('registroIgualTexto') || {}).value || '').trim();
    if (!dataStr) { alert('Escolha a data.'); return; }
    if (!texto) { alert('Escreva o texto que deve aparecer no registro de todas as aulas.'); return; }
    const d = _cfgDiasEspeciais();
    d.registrosIguais = d.registrosIguais.filter(r => r && r.data !== dataStr).concat([{ data: dataStr, texto }]).sort((x, y) => x.data.localeCompare(y.data));
    await _salvarDiasEspeciais(dataStr);
}

async function removerRegistroIgual(dataStr) {
    const d = _cfgDiasEspeciais();
    d.registrosIguais = d.registrosIguais.filter(r => r && r.data !== dataStr);
    await _salvarDiasEspeciais();
}

function editarRegistroIgual(dataStr) {
    const r = _cfgDiasEspeciais().registrosIguais.find(x => x && x.data === dataStr);
    if (!r) return;
    const campoData = document.getElementById('registroIgualData');
    const campoTexto = document.getElementById('registroIgualTexto');
    if (campoData) campoData.value = r.data;
    if (campoTexto) { campoTexto.value = r.texto; campoTexto.focus(); }
}

function htmlMacroDias() {
    const d = _cfgDiasEspeciais();
    const hoje = typeof getTodayString === 'function' ? getTodayString() : '';
    const aulasNoDia = dataStr => (typeof tarefasRoboSalaFuturo === 'function' ? tarefasRoboSalaFuturo(dataStr) : []).length;
    const passado = x => hoje && x.data < hoje;
    const sabados = d.sabados.length
        ? d.sabados.map(s => `<li style="margin:4px 0;${passado(s) ? ' color:#7a869a;' : ''}">📅 <b>${_dataBRDias(s.data)}</b> segue a grade de <b>${DIAS_SEGUE_SABADO[s.segue] || '?'}</b> · ${aulasNoDia(s.data)} aula(s)
            <a href="#" onclick="removerSabadoLetivo('${s.data}'); return false;" title="Tirar este sábado" style="margin-left:6px; color:#c53030; text-decoration:none;">✕</a></li>`).join('')
        : '<li style="color:#7a869a; list-style:none;">Nenhum sábado letivo marcado.</li>';
    const iguais = d.registrosIguais.length
        ? d.registrosIguais.map(r => `<li style="margin:6px 0;${passado(r) ? ' color:#7a869a;' : ''}">📝 <b>${_dataBRDias(r.data)}</b> · ${aulasNoDia(r.data)} aula(s)
            <a href="#" onclick="editarRegistroIgual('${r.data}'); return false;" title="Editar" style="margin-left:6px; text-decoration:none;">✏️</a>
            <a href="#" onclick="removerRegistroIgual('${r.data}'); return false;" title="Tirar" style="margin-left:4px; color:#c53030; text-decoration:none;">✕</a>
            <div style="font-size:12px; color:#4a5568; white-space:pre-wrap; margin:2px 0 0 22px;">${escapeHtmlColar(r.texto)}</div></li>`).join('')
        : '<li style="color:#7a869a; list-style:none;">Nenhum registro igual marcado.</li>';
    const opcoes = DIAS_SEGUE_SABADO.map((n, i) => i ? `<option value="${i}">${n}</option>` : '').join('');
    return `
        <h3 style="margin:0 0 4px;">📅 Sábado letivo</h3>
        <p style="font-size:12px; color:#5f6b7f; margin:0 0 8px;">Escolha o sábado e qual dia da semana ele segue. O robô lança a chamada e o registro desse sábado com as aulas daquele dia da semana (2 min depois do início de cada uma).</p>
        <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
            <input type="date" id="sabadoLetivoData" style="font-size:14px;">
            <select id="sabadoLetivoSegue" style="font-size:14px;"><option value="">segue a grade de…</option>${opcoes}</select>
            <button class="btn btn-primary" onclick="adicionarSabadoLetivo()">Adicionar</button>
        </div>
        <ul style="padding-left:4px; margin:8px 0 18px; list-style:none; font-size:13px;">${sabados}</ul>

        <h3 style="margin:0 0 4px;">📝 Registro igual</h3>
        <p style="font-size:12px; color:#5f6b7f; margin:0 0 8px;">Para dias como Saresp ou Conselho de classe: o texto escrito aqui vai no registro de todas as aulas do dia, no lugar do registro normal.</p>
        <div style="display:flex; flex-direction:column; gap:6px; max-width:520px;">
            <input type="date" id="registroIgualData" style="font-size:14px; max-width:180px;">
            <textarea id="registroIgualTexto" rows="3" placeholder="Ex.: Aplicação da avaliação SARESP." style="font-size:14px;"></textarea>
            <div><button class="btn btn-primary" onclick="adicionarRegistroIgual()">Salvar</button></div>
        </div>
        <ul style="padding-left:4px; margin:8px 0 0; list-style:none; font-size:13px;">${iguais}</ul>`;
}
