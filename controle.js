// controle.js — página "Controle": relatórios e comandos (macros) do robô da Sala do Futuro.
//
// Só aparece para quem tem o robô ligado (currentUser.roboSalaFuturo, chave do Super Admin).
// Cada macro é uma aba da página (lista MACROS_CONTROLE): para pôr uma macro nova, basta
// escrever o seu render e acrescentá-la à lista. O Pente diário fica em controle_pente.js;
// Dias especiais (sábado letivo, registro igual) em controle_dias.js.
//
// MACRO 1 — CHECAGEM DE NOTAS (sugestão para a Sala do Futuro)
// Nas datas que o professor escolhe (não é recorrente), o robô do app:
//   1. lê as notas de TODAS as turmas na Sala do Futuro (pedido "ler", o mesmo do botão
//      "🤖 Trazer notas" da aba Trabalhos);
//   2. confere, coluna por coluna da sugestão, se a atividade está CADASTRADA lá e se as
//      notas estão LANÇADAS (nenhum estudante sem nota);
//   3. cadastra sozinho as atividades que faltam (pedido "lancar", que hoje só cadastra);
//   4. o que falta lançar aparece aqui com 📋 Copiar e o ícone ⧉, que abre a tela
//      "Lançar Nota" com as etiquetas. As NOTAS são digitadas pelo professor: a Sala do
//      Futuro recusa notas preenchidas por automação, e isso não é contornado.
// A checagem programada dispara quando o EdiProf está aberto no app, no dia marcado (ou na
// primeira vez que abrir depois dele). Na web a página mostra o resultado, mas não dispara.
//
// Dados:
//   data.controleAgenda  (nuvem, sem estudante) { checagemNotas: { datas:[], feitas:{}, bimestre } }
//   data.controleRodada  (pessoal, deste aparelho) { id, aparelho, origem, bim, inicio, fim, turmas:{} }

const MACROS_CONTROLE = [
    { id: 'checagemNotas', titulo: '🧮 Notas na Sala do Futuro', render: () => htmlMacroChecagemNotas() },
    { id: 'penteFino', titulo: '🔎 Pente diário', render: () => typeof htmlMacroPente === 'function' ? htmlMacroPente() : '' },
    { id: 'diasEspeciais', titulo: '📅 Dias especiais', render: () => typeof htmlMacroDias === 'function' ? htmlMacroDias() : '' }
];

const RODADA_CONTROLE_VALIDADE = 3 * 60 * 60 * 1000; // rodada parada há 3 h é dada por encerrada

function controleDisponivel() {
    return !!(typeof currentUser !== 'undefined' && currentUser && currentUser.roboSalaFuturo === true);
}

function controleNoApp() {
    return typeof roboNotasSFDisponivel === 'function' && roboNotasSFDisponivel();
}

// Botão do menu (os painéis chamam isto dentro do HTML do menu).
function botaoNavControleHtml() {
    if (!controleDisponivel()) return '';
    return `<button onclick="showScreen('controle', event)"><span class="icon">📈</span><span class="label">Controle</span></button>`;
}

function _aparelhoControle() {
    try {
        let id = localStorage.getItem('controle_aparelho');
        if (!id) { id = 'a' + Math.random().toString(36).slice(2, 10); localStorage.setItem('controle_aparelho', id); }
        return id;
    } catch (e) { return 'web'; }
}

function _agendaChecagemNotas() {
    if (!data.controleAgenda || typeof data.controleAgenda !== 'object') data.controleAgenda = {};
    const a = data.controleAgenda;
    if (!a.checagemNotas || typeof a.checagemNotas !== 'object') a.checagemNotas = {};
    const c = a.checagemNotas;
    if (!Array.isArray(c.datas)) c.datas = [];
    if (!c.feitas || typeof c.feitas !== 'object') c.feitas = {};
    if (!c.bimestre) c.bimestre = 'auto';
    if (!Array.isArray(c.fora)) c.fora = []; // turmas que o professor tirou da checagem
    return c;
}

function _hojeControle() {
    return typeof getTodayString === 'function' ? getTodayString() : new Date().toISOString().slice(0, 10);
}

function _dataBR(s) {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}

// Bimestre da checagem: o escolhido, ou o de hoje (fora de bimestre, o último que já começou).
function bimestreAutomaticoControle() {
    const hoje = _hojeControle();
    const configs = (data.configBimestres || []).filter(c => c && c.inicio && c.fim);
    const dentro = configs.find(c => hoje >= c.inicio && hoje <= c.fim);
    if (dentro) return parseInt(dentro.bim) || 1;
    const passados = configs.filter(c => c.inicio <= hoje).sort((a, b) => a.inicio.localeCompare(b.inicio));
    return passados.length ? (parseInt(passados[passados.length - 1].bim) || 1) : 1;
}

function bimestreChecagemNotas() {
    const b = parseInt(_agendaChecagemNotas().bimestre);
    return b >= 1 && b <= 5 ? b : bimestreAutomaticoControle();
}

// "5" no seletor = 5º conceito (Conselho Final): a checagem só confere o Fechamento.
function rotuloBimControle(bim) { return bim === 5 ? '5º conceito' : bim + 'º bimestre'; }

function turmasControle() {
    // Turmas de anos anteriores (virada_ano.js) não entram nas macros do robô.
    return turmasDoAnoAtivo().filter(t => t && t.tipo !== 'eletiva');
}

// As turmas que entram na checagem: todas, menos as que o professor desmarcou (ex.: turmas
// que o gestor tem no EdiProf mas não tem na Sala do Futuro).
function turmaNaChecagem(t) {
    return !_agendaChecagemNotas().fora.map(String).includes(String(t.id));
}
function turmasChecadas() {
    return turmasControle().filter(turmaNaChecagem);
}

async function alternarTurmaChecagem(turmaId, incluir) {
    const c = _agendaChecagemNotas();
    c.fora = c.fora.filter(x => String(x) !== String(turmaId));
    if (!incluir) c.fora.push(String(turmaId));
    await persistirDados();
    rerenderControle();
}

function _nomeTurmaControle(t) {
    return `${t.nome || t.ano_serie || ''} ${t.disciplina || ''}`.trim();
}

// As funções da sugestão (aba Trabalhos) trabalham sobre a turma aberta (turmaAtual e
// currentBimestreTrabalhos). Aqui elas rodam para qualquer turma e o estado volta como estava.
function comTurmaControle(turmaId, bim, fn) {
    const t0 = turmaAtual, b0 = currentBimestreTrabalhos;
    const turma = (data.turmas || []).find(t => String(t.id) === String(turmaId));
    turmaAtual = turma ? turma.id : turmaId;
    currentBimestreTrabalhos = bim;
    try { return fn(); } finally { turmaAtual = t0; currentBimestreTrabalhos = b0; }
}

function _limparNomeSF(x) { return _normRobo(String(x || '').replace(/…$/, '')); }
function _mesmoNomeSF(a, b) { return a === b || (Math.min(a.length, b.length) >= 10 && (a.startsWith(b) || b.startsWith(a))); }

// Situação de uma turma: uma linha por coluna da sugestão.
//   { semAtividades, colunas: [{ k, nome, cadastrada, lancada, faltando, manual }], lidaEm }
function situacaoNotasTurma(turmaId, bim) {
    return comTurmaControle(turmaId, bim, () => {
        const trabalhos = trabalhosPlanilhaTrabalhos();
        const grupos = gruposTrabalhosSalaFuturo(trabalhos);
        const chave = `${turmaId}_${bim}`;
        const lidas = ((data.mediasSalaFuturo || {})[chave]) || null;
        const enviadas = enviadasSFPos(turmaId, bim);
        const colunas = [];
        // Coluna cadastrada lá com um nome que não é mais o certo ("Atividade 2" em vez de
        // "P.D"): mostra o nome certo e o nome que está na Sala do Futuro; a checagem corrige.
        const errados = {};
        renomeacoesSF(turmaId, bim, grupos).forEach(x => { errados[x.k] = x; });
        grupos.forEach((g, k) => {
            if (!g.length) return;
            const nome = errados[k] ? nomeAtividadeSF(g, k) : (enviadas[k] || nomeAtividadeSF(g, k));
            const cadastrada = colunaCadastradaSF(turmaId, bim, g, k);
            const meus = [enviadas[k], nomeAtividadeSF(g, k)].filter(Boolean).map(_limparNomeSF);
            const naLeitura = lidas && Array.isArray(lidas.colunas)
                ? lidas.colunas.find(c => c && meus.some(m => _mesmoNomeSF(m, _limparNomeSF(c.nome)))) : null;
            const faltando = naLeitura && typeof naLeitura.faltando === 'number' ? naLeitura.faltando : null;
            const manual = colunaSalaFuturoLancada(g);
            // "Lançar de novo": a leitura da Sala do Futuro de antes do clique não vale mais
            // como "lançada"; só uma leitura nova (ou o "já lancei") volta a marcar.
            const reaberta = Math.max(0, ...g.map(t => t.relancarSalaFuturoEm || 0));
            const leituraValida = !reaberta || (lidas && lidas.em > reaberta);
            colunas.push({ k, nome, cadastrada, faltando, manual, reaberta: !!reaberta && !leituraValida,
                nomeNaSF: errados[k] && errados[k].naLeitura ? errados[k].de : null,
                lancada: manual || (cadastrada && faltando === 0 && leituraValida) });
        });
        const fm = ((_agendaChecagemNotas().fechamentoManual) || {})[chave];
        const lidoF = lidas && lidas.fechamento ? lidas.fechamento : null;
        const fechamento = { lido: lidoF, manual: !!fm, feito: !!fm || !!(lidoF && lidoF.feito) };
        const ag = _agendaChecagemNotas();
        const mm = (ag.mediaManual || {})[chave];
        const lidoM = (ag.mediaLida || {})[chave] || null;
        const media = { lido: lidoM, manual: !!mm, feito: !!mm || !!(lidoM && lidoM.feito) };
        return { semAtividades: colunas.length === 0, colunas, lidaEm: lidas ? lidas.em : null, fechamento, media };
    });
}

// ---------------------------------------------------------------- rodada
function rodadaControle() {
    const r = data && data.controleRodada;
    return r && typeof r === 'object' && r.id ? r : null;
}

function rodadaControleAtiva() {
    const r = rodadaControle();
    if (!r || r.fim) return null;
    if (Date.now() - (r.inicio || 0) > RODADA_CONTROLE_VALIDADE) return null;
    return r;
}

function _pedidoLerControle(turma, bim, rodadaId) {
    return {
        id: `notas_ler_${turma.id}_${bim}_${Date.now()}`, tipo: 'ler', controle: rodadaId,
        turmaId: String(turma.id), turma: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '', bimestre: bim
    };
}

function _enviarControle(pedido) {
    try { window.EdiProfApp.pedirNotasSalaFuturo(JSON.stringify(pedido)); return true; } catch (e) { return false; }
}

function _roboPausadoControle() {
    try { return !!JSON.parse(window.EdiProfApp.estadoRoboSalaFuturo() || '{}').pausado; } catch (e) { return false; }
}

// Começa a checagem: um pedido de leitura por turma. `turmaIds` limita a algumas turmas
// (conferir de novo uma turma só).
async function iniciarChecagemNotas(origem, turmaIds) {
    if (!controleNoApp()) { alert('A checagem usa o robô do app do EdiProf no celular. Abra esta página pelo app.'); return false; }
    const bim = bimestreChecagemNotas();
    const turmas = (turmaIds ? turmasControle() : turmasChecadas()).filter(t => !turmaIds || turmaIds.map(String).includes(String(t.id)));
    if (!turmas.length) { if (origem !== 'agendada') alert('Nenhuma turma para checar.'); return false; }
    if (origem !== 'agendada' && _roboPausadoControle()) {
        if (!confirm('O robô está PAUSADO neste aparelho, então a checagem ficaria parada.\n\nRetomar o robô agora?')) return false;
        try { window.EdiProfApp.pausarRoboSalaFuturo(false); } catch (e) { }
    }
    const id = 'ctl_' + Date.now();
    const rodada = { id, aparelho: _aparelhoControle(), origem, bim, inicio: Date.now(), fim: null, turmas: {} };
    turmas.forEach(t => { rodada.turmas[String(t.id)] = { leitura: bim === 5 ? 'ok' : 'pendente', media: 'pendente' }; });
    data.controleRodada = rodada;
    let falhou = 0;
    if (bim !== 5) turmas.forEach(t => { if (!_enviarControle(_pedidoLerControle(t, bim, id))) { rodada.turmas[String(t.id)] = { leitura: 'erro', erro: 'O app não aceitou o pedido (atualize o app).' }; falhou++; } });
    // Depois das leituras de notas, a da média lançada no Fechamento (Diário › Fechamento).
    turmas.forEach(t => {
        const tr = rodada.turmas[String(t.id)];
        if (tr.leitura === 'erro') { delete tr.media; return; }
        const p = _pedidoLerControle(t, bim, id);
        p.id = p.id.replace('notas_ler_', 'notas_media_'); p.tipo = 'media';
        if (!_enviarControle(p)) { tr.media = 'erro'; tr.erroMedia = 'O app não aceitou o pedido.'; if (bim === 5) falhou++; }
    });
    if (falhou === turmas.length) rodada.fim = Date.now();
    await persistirDados();
    if (typeof acompanharPedidosNotasSF === 'function') acompanharPedidosNotasSF();
    rerenderControle();
    return true;
}

async function checarNotasAgora() {
    const bim = bimestreChecagemNotas();
    const n = turmasChecadas().length;
    if (!n) return alert('Nenhuma turma marcada para a checagem. Marque as turmas na lista abaixo.');
    if (bim === 5) {
        if (!confirm(`O robô vai abrir o Fechamento (Conselho Final) das ${n} turma(s) na Sala do Futuro e ver se o 5º conceito já foi lançado. Ele só consulta, não preenche nada.\n\nPode começar?`)) return;
        await iniciarChecagemNotas('manual');
        return;
    }
    if (!confirm(`O robô vai ler as notas das ${n} turma(s) na Sala do Futuro (${bim}º bimestre) e cadastrar as atividades da sugestão que ainda não estiverem lá.\n\nAs notas você digita (a Sala do Futuro recusa notas preenchidas por robô).\n\nPode começar?`)) return;
    await iniciarChecagemNotas('manual');
}

async function conferirTurmaControle(turmaId) {
    if (rodadaControleAtiva()) return alert('Espere a checagem em andamento terminar.');
    await iniciarChecagemNotas('turma', [turmaId]);
}

async function cancelarChecagemNotas() {
    if (!confirm('Parar a checagem? Os pedidos que o robô ainda não fez são cancelados.')) return;
    try { window.EdiProfApp.cancelarNotasSalaFuturo(); } catch (e) { }
    const r = rodadaControle();
    if (r && !r.fim) { r.fim = Date.now(); r.cancelada = true; }
    await persistirDados();
    rerenderControle();
}

// Chamado por verificarResultadosNotasSF (app.js) para cada resultado de pedido da rodada,
// DEPOIS de importar as notas lidas / marcar as atividades cadastradas.
function controleResultadoNotas(pedido, res) {
    if (pedido.tipo === 'pente') { if (typeof controleResultadoPente === 'function') controleResultadoPente(pedido, res); return; }
    const r = rodadaControle();
    if (!r || r.id !== pedido.controle) return;
    const t = r.turmas[String(pedido.turmaId)] || (r.turmas[String(pedido.turmaId)] = {});
    const campo = pedido.tipo === 'ler' ? 'leitura' : pedido.tipo === 'renomear' ? 'renomear' : pedido.tipo === 'media' ? 'media' : 'cadastro';
    t[campo] = res.ok ? 'ok' : 'erro';
    if (!res.ok) t[{ leitura: 'erro', renomear: 'erroRenomear', cadastro: 'erroCadastro', media: 'erroMedia' }[campo]] = res.erro || 'falhou';
    if (res.ok && campo === 'media') guardarMediaLidaControle(pedido, res.media);
    if (res.ok && campo === 'renomear') t.renomeadas = (res.renomeadas || []).map(x => `"${x.de}" → "${x.para}"`);
}

// Atividades da sugestão que não estão cadastradas na Sala do Futuro: monta o pedido de
// cadastro (o mesmo do botão "🤖 Cadastrar estas atividades", só com as que faltam).
function _pedidoCadastroControle(turma, bim, rodadaId) {
    return comTurmaControle(turma.id, bim, () => {
        const trabalhos = trabalhosPlanilhaTrabalhos();
        const grupos = gruposTrabalhosSalaFuturo(trabalhos);
        const chave = `${turma.id}_${bim}`;
        const faltam = [];
        grupos.forEach((g, k) => { if (g.length && !colunaCadastradaSF(turma.id, bim, g, k)) faltam.push(k); });
        if (!faltam.length) return null;
        // Peso: o que sobra depois das atividades que já estão lá (o robô confere de novo na
        // tabela antes de cadastrar).
        const lidas = ((data.mediasSalaFuturo || {})[chave] || {}).colunas || [];
        const ocupado = lidas.length
            ? lidas.reduce((a, c) => a + (c && c.peso > 0 ? c.peso : 0), 0)
            : trabalhos.filter(t => t.origemSalaFuturo).reduce((a, t) => a + (parseFloat(t.peso) || 0), 0);
        const sobra = 100 - ocupado;
        if (sobra < faltam.length) return { erro: `as atividades que já estão na Sala do Futuro somam ${ocupado}% de peso e não sobra peso para mais ${faltam.length}.` };
        const pesos = pesosColunasSF(faltam.map(k => grupos[k]), sobra);
        const atividades = faltam.map((k, i) => ({ nome: nomeAtividadeSF(grupos[k], k), tipo: 'Atividade', peso: pesos[i], notas: [] }));
        estudantesPlanilhaTrabalhos().forEach(e => {
            const sug = sugestaoSalaFuturoDoEstudante(e, trabalhos);
            if (sug) faltam.forEach((k, i) => { if (sug.notas[k] !== null) atividades[i].notas.push({ nome: e.nome_completo, nota: String(sug.notas[k]) }); });
        });
        if (!data.notasSFEnviadas) data.notasSFEnviadas = {};
        const chaveEnv = chaveEnviadasSF(turma.id, bim);
        const enviadas = (data.notasSFEnviadas[chaveEnv] || []).slice();
        if (modoAtividadesSF()) atividades.forEach(a => { if (!enviadas.includes(a.nome)) enviadas.push(a.nome); });
        else faltam.forEach((k, i) => { enviadas[k] = atividades[i].nome; });
        data.notasSFEnviadas[chaveEnv] = enviadas;
        return {
            pedido: {
                id: `notas_lancar_${turma.id}_${bim}_${Date.now()}`, tipo: 'lancar', controle: rodadaId,
                data: _diaUtilRoboNotas(), turmaId: String(turma.id), turma: turma.nome || turma.ano_serie || '',
                disciplina: turma.disciplina || '', bimestre: bim, atividades, idsColunas: faltam.map(k => grupos[k].map(t => t.id)),
                pesoProporcional: modoAtividadesSF()
            }
        };
    });
}

// Nomes errados na Sala do Futuro (cadastrados pelo EdiProf antes de as atividades daqui
// existirem): pedido "renomear" para os que a leitura achou lá. Os que não estão lá só trocam
// de nome aqui (aí o cadastro cria com o nome certo).
function _renomearControle(turma, bim, rodadaId) {
    return comTurmaControle(turma.id, bim, () => {
        const grupos = gruposTrabalhosSalaFuturo(trabalhosPlanilhaTrabalhos());
        const pares = renomeacoesSF(turma.id, bim, grupos);
        if (!pares.length) return null;
        const chave = `${turma.id}_${bim}`;
        const enviadas = (data.notasSFEnviadas[chave] || []).slice();
        const noRobo = [];
        pares.forEach(x => {
            if (x.naLeitura && !x.paraNaLeitura) noRobo.push(x);
            else enviadas[x.k] = x.para; // não está lá, ou o nome certo já existe lá
        });
        data.notasSFEnviadas[chave] = enviadas;
        return noRobo.length ? pedidoRenomearSF(turma, bim, noRobo, { controle: rodadaId }) : null;
    });
}

// Faz a rodada andar: terminadas as leituras, pede o cadastro do que falta; terminados os
// cadastros, encerra e avisa. Só o aparelho que começou a rodada mexe nela.
async function avancarChecagemNotas() {
    const r = rodadaControleAtiva();
    if (!r || r.aparelho !== _aparelhoControle() || !controleNoApp()) return;
    const ids = Object.keys(r.turmas);
    const turmasR = ids.map(id => r.turmas[id]);
    let mudou = false;
    // Pedido que sumiu da fila do app sem deixar resultado (cancelado no painel do robô, app
    // reinstalado...): não deixa a checagem presa em "lendo" para sempre.
    let fila = null;
    try { fila = JSON.parse(window.EdiProfApp.resultadosNotasSalaFuturo() || '{}'); } catch (e) { }
    if (fila && !(fila.resultados || []).length) {
        const naFila = new Set((fila.pendentes || []).filter(p => p && p.controle === r.id).map(p => p.tipo + ':' + p.turmaId));
        ids.forEach(id => {
            const t = r.turmas[id];
            if (t.leitura === 'pendente' && !naFila.has('ler:' + id)) { t.leitura = 'erro'; t.erro = 'O pedido saiu da fila do robô sem resposta (cancelado?). Use 🔄 conferir.'; mudou = true; }
            if (t.cadastro === 'pendente' && !naFila.has('lancar:' + id)) { t.cadastro = 'erro'; t.erroCadastro = 'O pedido saiu da fila do robô sem resposta.'; mudou = true; }
            if (t.media === 'pendente' && !naFila.has('media:' + id)) { t.media = 'erro'; t.erroMedia = 'O pedido saiu da fila do robô sem resposta.'; mudou = true; }
            if (t.renomear === 'pendente' && !naFila.has('renomear:' + id)) { t.renomear = 'erro'; t.erroRenomear = 'O pedido saiu da fila do robô sem resposta.'; mudou = true; }
        });
    }
    if (turmasR.some(t => t.leitura === 'pendente')) { if (mudou) { await persistirDados(); rerenderControle(); } return; }
    if (!r.cadastroPedido) {
        r.cadastroPedido = true;
        if (r.bim === 5) ids.length = 0; // 5º conceito: nada a cadastrar
        mudou = true;
        ids.forEach(id => {
            const tr = r.turmas[id];
            if (tr.leitura !== 'ok') return;
            const turma = (data.turmas || []).find(t => String(t.id) === id);
            if (!turma) return;
            // Primeiro corrige os nomes errados (o robô faz os pedidos na ordem): assim o
            // cadastro acha as colunas com o nome certo e não cria outras.
            const ren = _renomearControle(turma, r.bim, r.id);
            if (ren) {
                tr.renomear = _enviarControle(ren) ? 'pendente' : 'erro';
                if (tr.renomear === 'erro') tr.erroRenomear = 'O app não aceitou o pedido.';
            }
            const x = _pedidoCadastroControle(turma, r.bim, r.id);
            if (!x) return;
            if (x.erro) { tr.cadastro = 'erro'; tr.erroCadastro = x.erro; return; }
            tr.cadastro = _enviarControle(x.pedido) ? 'pendente' : 'erro';
            if (tr.cadastro === 'erro') tr.erroCadastro = 'O app não aceitou o pedido.';
        });
    }
    if (!turmasR.some(t => t.cadastro === 'pendente' || t.renomear === 'pendente' || t.media === 'pendente')) {
        r.fim = Date.now();
        mudou = true;
        if (mudou) await persistirDados();
        rerenderControle();
        avisarFimChecagemNotas(r);
        return;
    }
    if (mudou) { await persistirDados(); if (typeof acompanharPedidosNotasSF === 'function') acompanharPedidosNotasSF(); }
    rerenderControle();
}

function resumoChecagemNotas(bim) {
    const out = { turmas: 0, aLancar: 0, naoCadastradas: 0, erros: 0, semFechamento: 0, semMedia: 0 };
    const r = rodadaControle();
    turmasChecadas().forEach(t => {
        const s = situacaoNotasTurma(t.id, bim);
        const tr = r && r.bim === bim ? r.turmas[String(t.id)] : null;
        if (bim === 5) {
            out.turmas++;
            if (s.media.lido && !s.media.feito) out.semMedia++;
            if (tr && tr.media === 'erro') out.erros++;
            return;
        }
        if (s.semAtividades) return;
        out.turmas++;
        if (s.colunas.some(c => !c.cadastrada)) out.naoCadastradas++;
        else if (s.colunas.some(c => !c.lancada)) out.aLancar++;
        else if (s.fechamento.lido && !s.fechamento.feito) out.semFechamento++;
        else if (s.media.lido && !s.media.feito) out.semMedia++;
        if (tr && (tr.leitura === 'erro' || tr.cadastro === 'erro' || tr.renomear === 'erro' || tr.media === 'erro')) out.erros++;
    });
    return out;
}

function avisarFimChecagemNotas(r) {
    if (r.origem === 'turma') return;
    const s = resumoChecagemNotas(r.bim);
    const partes = [];
    if (s.aLancar) partes.push(`${s.aLancar} turma(s) com notas para você lançar`);
    if (s.naoCadastradas) partes.push(`${s.naoCadastradas} turma(s) com atividade ainda não cadastrada`);
    if (s.semFechamento) partes.push(`${s.semFechamento} turma(s) com notas lançadas e o fechamento (média) por calcular`);
    if (s.semMedia) partes.push(r.bim === 5 ? `${s.semMedia} turma(s) com o 5º conceito por lançar` : `${s.semMedia} turma(s) com a média por lançar no Fechamento`);
    if (s.erros) partes.push(`${s.erros} turma(s) com erro do robô`);
    const msg = `Checagem de notas (${rotuloBimControle(r.bim)}) terminou.\n\n` + (partes.length ? partes.join('\n') : (r.bim === 5 ? '5º conceito lançado em todas as turmas. 🎉' : 'Tudo cadastrado e lançado. 🎉'));
    const naTela = document.getElementById('controle') && document.getElementById('controle').classList.contains('active');
    if (naTela || !partes.length) { alert(msg); return; }
    if (confirm(msg + '\n\nAbrir o Controle?')) showScreen('controle');
}

// Data programada: no dia marcado (ou na primeira abertura depois), começa sozinha.
async function verificarAgendaControle() {
    if (!controleDisponivel() || !controleNoApp() || !data || !window.dadosCarregados) return;
    if (typeof verificarAgendaPente === 'function') { try { await verificarAgendaPente(); } catch (e) { console.warn('Pente:', e); } }
    if (rodadaControleAtiva()) { avancarChecagemNotas(); return; }
    const c = _agendaChecagemNotas();
    const hoje = _hojeControle();
    const vencidas = c.datas.filter(d => d <= hoje && !c.feitas[d]);
    if (!vencidas.length) return;
    vencidas.forEach(d => { c.feitas[d] = Date.now(); });
    await iniciarChecagemNotas('agendada');
}

setTimeout(verificarAgendaControle, 40000);
setInterval(verificarAgendaControle, 5 * 60 * 1000); // o Pente diário tem hora marcada
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(verificarAgendaControle, 5000); });

// ---------------------------------------------------------------- agenda (datas)
async function adicionarDataChecagemNotas() {
    const campo = document.getElementById('controleNovaData');
    const d = campo && campo.value;
    if (!d) return alert('Escolha uma data.');
    const c = _agendaChecagemNotas();
    if (!c.datas.includes(d)) c.datas.push(d);
    c.datas.sort();
    delete c.feitas[d];
    await persistirDados();
    rerenderControle();
}

async function removerDataChecagemNotas(d) {
    const c = _agendaChecagemNotas();
    c.datas = c.datas.filter(x => x !== d);
    delete c.feitas[d];
    await persistirDados();
    rerenderControle();
}

async function mudarBimestreChecagemNotas(v) {
    _agendaChecagemNotas().bimestre = v === 'auto' ? 'auto' : parseInt(v);
    await persistirDados();
    rerenderControle();
}

// ---------------------------------------------------------------- ações por coluna
function copiarColunaControle(turmaId, bim, k, botao) {
    comTurmaControle(turmaId, bim, () => copiarNotasSugestaoSalaFuturo(k, botao));
}

function digitarColunaControle(turmaId, bim, k) {
    comTurmaControle(turmaId, bim, () => abrirDigitarNotasSF(k));
}

async function marcarColunaLancadaControle(turmaId, bim, k, marcado) {
    comTurmaControle(turmaId, bim, () => {
        const g = gruposTrabalhosSalaFuturo(trabalhosPlanilhaTrabalhos())[k] || [];
        g.forEach(t => { t.lancadoSalaFuturo = !!marcado; });
    });
    await persistirDados();
    rerenderControle();
}

// Tira o "lançada" de uma coluna para lançar de novo (houve erro): volta a mostrar 📋 Copiar
// e o ícone de digitar. Fica gravado nas atividades (vai para os outros aparelhos).
async function relancarColunaControle(turmaId, bim, k) {
    if (!confirm('Tirar o "lançada" desta coluna para lançar de novo?\n\nEla volta a aparecer com 📋 Copiar e o ícone de digitar. A próxima checagem confere de novo na Sala do Futuro.')) return;
    comTurmaControle(turmaId, bim, () => {
        const g = gruposTrabalhosSalaFuturo(trabalhosPlanilhaTrabalhos())[k] || [];
        const agora = Date.now();
        g.forEach(t => { t.lancadoSalaFuturo = false; t.relancarSalaFuturoEm = agora; });
    });
    await persistirDados();
    rerenderControle();
}

async function abrirTurmaTrabalhosControle(turmaId, bim) {
    const turma = (data.turmas || []).find(t => String(t.id) === String(turmaId));
    if (!turma || typeof abrirTurma !== 'function') return;
    await abrirTurma(turma.id);
    currentBimestreTrabalhos = bim;
    mostrarSugestaoSalaFuturo = true;
    const botao = document.querySelector('#turmaDetalhe nav button[onclick*="\'trabalhos\'"]');
    if (botao) botao.click(); else showTurmaTab('trabalhos');
}

// ---------------------------------------------------------------- fechamento
// "Fechamento calculado" (só controle): o robô vê na leitura se a média do bimestre já foi
// calculada e salva na Sala do Futuro (coluna med.Nota em Notas e Edição). O ícone abre Notas
// e Edição da turma no app, com a Média SF do EdiProf ao lado de cada campo de média: o
// professor clica "Calcular Média", arredonda e "Salvar Média". O robô não fecha nada.
async function abrirFechamentoControle(turmaId, bim) {
    const r = await _itensMediaComMetaControle(turmaId, bim);
    comTurmaControle(turmaId, bim, () => {
        const turma = (data.turmas || []).find(t => String(t.id) === String(turmaId));
        if (!turma) return;
        const nomeTurma = `${turma.nome || turma.ano_serie || ''} ${turma.disciplina || ''}`.trim();
        if (window.EdiProfApp && typeof window.EdiProfApp.abrirColaNotasSalaFuturo === 'function') {
            try { window.EdiProfApp.abrirColaNotasSalaFuturo(JSON.stringify({ atividade: '__fechamento__', turma: nomeTurma, turmaNome: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '', bimestre: bim, itens: r.itens })); return; } catch (e) { }
        }
        abrirJanelaDigitarNotasSF('Fechamento: Média SF', nomeTurma, r.itens);
    });
}

async function marcarFechamentoControle(turmaId, bim, marcado) {
    const c = _agendaChecagemNotas();
    if (!c.fechamentoManual) c.fechamentoManual = {};
    const chave = `${turmaId}_${bim}`;
    if (marcado) c.fechamentoManual[chave] = Date.now(); else delete c.fechamentoManual[chave];
    await persistirDados();
    rerenderControle();
}

// Itens da etiqueta do fechamento/média: a Média SF do EdiProf e, embaixo, a projeção do
// fechamento (nota mínima neste bimestre para a média do ano chegar a 5, pelos mapões da SED;
// a mesma meta que aparece embaixo da média na aba Trabalhos).
async function _itensMediaComMetaControle(turmaId, bim) {
    let metas = {};
    try { if (typeof metasBimestreTurma === 'function') metas = await metasBimestreTurma(turmaId, bim) || {}; } catch (e) { }
    return comTurmaControle(turmaId, bim, () => {
        const r = itensDigitarNotasSF('media', turmaId, bim);
        const porNome = {};
        (data.estudantes || []).filter(e => String(e.id_turma) === String(turmaId)).forEach(e => { porNome[_normRobo(e.nome_completo)] = metas[String(e.id)]; });
        r.itens.forEach(i => { const m = porNome[_normRobo(i.nome)]; if (m && typeof textoMetaCurto === 'function') i.minimo = textoMetaCurto(m); });
        return r;
    });
}

// "Média lançada" (só controle): o robô abre Diário › Fechamento › Lançamento da turma, escolhe
// "Conselho Nº Bimestre" e vê se cada aluno já tem média. Não preenche nem salva nada.
function guardarMediaLidaControle(pedido, m) {
    if (!m || !Array.isArray(m.alunos)) return;
    const turmaId = String(pedido.turmaId), bim = parseInt(pedido.bimestre) || 1;
    const meus = new Set((data.estudantes || []).filter(e => String(e.id_turma) === turmaId && estudanteAtivo(e)).map(e => _normRobo(e.nome_completo)));
    const ativos = m.alunos.filter(a => a.ativo !== false);
    const daTurma = ativos.filter(a => meus.has(_normRobo(a.nome)));
    const conferidos = daTurma.length ? daTurma : ativos;
    const faltando = conferidos.filter(a => a.media === null || a.media === undefined).length;
    const c = _agendaChecagemNotas();
    if (!c.mediaLida) c.mediaLida = {};
    c.mediaLida[`${turmaId}_${bim}`] = { em: Date.now(), faltando, total: conferidos.length, feito: conferidos.length > 0 && faltando === 0 };
}

// 5º conceito: a média dos 4 bimestres (mapões da SED; bimestre sem mapão entra com a
// Média SF do EdiProf). Etiqueta: o conceito arredondado e, embaixo, a média sem arredondar.
async function _itensQuintoConceitoControle(turmaId) {
    const comp = {};
    [1, 2, 3, 4].forEach(b => comTurmaControle(turmaId, b, () => {
        const trabalhos = trabalhosPlanilhaTrabalhos();
        estudantesPlanilhaTrabalhos().forEach(e => {
            const sug = sugestaoSalaFuturoDoEstudante(e, trabalhos);
            const v = sug ? parseFloat(String(sug.alvo).replace(',', '.')) : NaN;
            if (!isNaN(v)) (comp[String(e.id)] = comp[String(e.id)] || {})[b] = v;
        });
    }));
    let conceitos = {};
    try { if (typeof quintoConceitoTurma === 'function') conceitos = await quintoConceitoTurma(turmaId, comp) || {}; } catch (e) { }
    return comTurmaControle(turmaId, 4, () => {
        const r = itensDigitarNotasSF('media', turmaId, 4);
        const porNome = {};
        (data.estudantes || []).filter(e => String(e.id_turma) === String(turmaId)).forEach(e => { porNome[_normRobo(e.nome_completo)] = conceitos[String(e.id)]; });
        r.itens.forEach(i => {
            const c = porNome[_normRobo(String(i.nome).replace(/ \(não está na lista da SF\)$/, ''))];
            if (!c) { i.nota = ''; return; }
            i.nota = String(c.valor);
            i.minimo = 'média ' + String(c.media).replace('.', ',') + (c.faltam.length ? ' (sem ' + c.faltam.map(b => b + 'º').join(',') + ')' : '');
        });
        return r;
    });
}

async function abrirMediaControle(turmaId, bim) {
    const r = bim === 5 ? await _itensQuintoConceitoControle(turmaId) : await _itensMediaComMetaControle(turmaId, bim);
    comTurmaControle(turmaId, bim, () => {
        const turma = (data.turmas || []).find(t => String(t.id) === String(turmaId));
        if (!turma) return;
        const nomeTurma = `${turma.nome || turma.ano_serie || ''} ${turma.disciplina || ''}`.trim();
        if (window.EdiProfApp && typeof window.EdiProfApp.abrirColaNotasSalaFuturo === 'function') {
            try { window.EdiProfApp.abrirColaNotasSalaFuturo(JSON.stringify({ atividade: '__media__', turma: nomeTurma, turmaNome: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '', bimestre: bim, itens: r.itens })); return; } catch (e) { }
        }
        abrirJanelaDigitarNotasSF(bim === 5 ? '5º conceito (Conselho Final)' : 'Média do bimestre (Fechamento)', nomeTurma, r.itens);
    });
}

async function marcarMediaControle(turmaId, bim, marcado) {
    const c = _agendaChecagemNotas();
    if (!c.mediaManual) c.mediaManual = {};
    const chave = `${turmaId}_${bim}`;
    if (marcado) c.mediaManual[chave] = Date.now(); else delete c.mediaManual[chave];
    await persistirDados();
    rerenderControle();
}

function _linhaMediaControle(turma, bim, s, rt) {
    const id = JSON.stringify(String(turma.id)).replace(/"/g, '&quot;');
    const m = s.media;
    let chip;
    if (m.feito) {
        chip = `<span style="${_ESTILO_CHIP_CTL} background:#f0fff4; color:#276749;">✓ lançada</span>`
            + (m.manual ? ` <label style="font-size:11px; color:#5f6b7f; cursor:pointer;"><input type="checkbox" checked style="margin:0 2px 0 4px; vertical-align:middle;" onchange="marcarMediaControle(${id}, ${bim}, this.checked)">já lancei</label>` : '');
    } else {
        const lendo = rt && rt.media === 'pendente' && rodadaControleAtiva();
        const erro = rt && rt.media === 'erro' ? rt.erroMedia || 'falhou' : '';
        const txt = lendo ? '⏳ conferindo…' : erro ? '❌ não consegui ler' : !m.lido ? '? ainda não conferida (🔄 conferir)'
            : bim === 5 ? `✍️ faltam ${m.lido.faltando} conceito(s)`
            : (s.fechamento.feito ? `✍️ faltam ${m.lido.faltando} média(s)` : `faltam ${m.lido.faltando} média(s) (calcule o fechamento antes)`);
        const cor = lendo || !m.lido || erro ? 'background:#edf2f7; color:#4a5568;' : 'background:#fffaf0; color:#b7791f;';
        chip = `<span style="${_ESTILO_CHIP_CTL} ${cor}" ${erro ? `title="${escapeHtmlColar(erro)}"` : ''}>${txt}</span>
            <button type="button" class="btn btn-xs btn-primary" style="padding:1px 6px; font-size:11px;" onclick="abrirMediaControle(${id}, ${bim})" title="${bim === 5 ? 'Abrir Diário › Fechamento › Lançamento desta turma no Conselho Final (o 5º conceito projetado, média dos 4 bimestres, aparece ao lado de cada aluno)' : 'Abrir Diário › Fechamento › Lançamento desta turma no bimestre (a Média SF do EdiProf aparece ao lado de cada aluno)'}" aria-label="Lançar a média no Fechamento">${typeof ICONE_QUADRADOS_SF !== 'undefined' ? ICONE_QUADRADOS_SF : '⧉'}</button>
            <label style="font-size:11px; color:#5f6b7f; white-space:nowrap; cursor:pointer;" title="Marque se já lançou a média no Fechamento"><input type="checkbox" style="margin:0 2px 0 4px; vertical-align:middle;" onchange="marcarMediaControle(${id}, ${bim}, this.checked)">já lancei</label>`;
    }
    return `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:3px 0;"><span style="font-size:12px; font-weight:bold; min-width:120px; color:#4a5568;">${bim === 5 ? '5º conceito lançado' : 'Média lançada'}</span>${chip}</div>`;
}

function _linhaFechamentoControle(turma, bim, s) {
    const id = JSON.stringify(String(turma.id)).replace(/"/g, '&quot;');
    const f = s.fechamento;
    const colunasOk = s.colunas.every(c => c.lancada);
    let chip;
    if (f.feito) {
        const aviso = f.lido && f.lido.naoInteiras ? ` · ⚠ ${f.lido.naoInteiras} sem arredondar` : '';
        chip = `<span style="${_ESTILO_CHIP_CTL} background:#f0fff4; color:#276749;">✓ calculado${aviso}</span>`
            + (f.manual ? ` <label style="font-size:11px; color:#5f6b7f; cursor:pointer;"><input type="checkbox" checked style="margin:0 2px 0 4px; vertical-align:middle;" onchange="marcarFechamentoControle(${id}, ${bim}, this.checked)">já fechei</label>` : '');
    } else {
        const txt = !f.lido ? '? ainda não conferido (🔄 conferir)' : (colunasOk ? '✍️ falta calcular' : 'falta calcular (lance as notas antes)');
        const cor = !f.lido || !colunasOk ? 'background:#edf2f7; color:#4a5568;' : 'background:#fffaf0; color:#b7791f;';
        chip = `<span style="${_ESTILO_CHIP_CTL} ${cor}">${txt}</span>
            <button type="button" class="btn btn-xs btn-primary" style="padding:1px 6px; font-size:11px;" onclick="abrirFechamentoControle(${id}, ${bim})" title="Abrir Notas e Edição da turma para Calcular Média, arredondar e Salvar Média (a Média SF do EdiProf aparece ao lado de cada aluno)" aria-label="Fazer o fechamento na Sala do Futuro">${typeof ICONE_QUADRADOS_SF !== 'undefined' ? ICONE_QUADRADOS_SF : '⧉'}</button>
            <label style="font-size:11px; color:#5f6b7f; white-space:nowrap; cursor:pointer;" title="Marque se já fez o fechamento (a próxima checagem também confere sozinha)"><input type="checkbox" style="margin:0 2px 0 4px; vertical-align:middle;" onchange="marcarFechamentoControle(${id}, ${bim}, this.checked)">já fechei</label>`;
    }
    return `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:6px 0 3px; padding-top:4px; border-top:1px dashed #e3e8ef;"><span style="font-size:12px; font-weight:bold; min-width:120px; color:#4a5568;">Fechamento calculado</span>${chip}</div>`;
}

// ---------------------------------------------------------------- tela
function rerenderControle() {
    const tela = document.getElementById('controle');
    if (tela && tela.classList.contains('active')) renderControle();
}

function renderControle() {
    const tela = document.getElementById('controle');
    if (!tela) return;
    if (!controleDisponivel()) { tela.innerHTML = '<div class="card"><p>Esta página é do robô da Sala do Futuro.</p></div>'; return; }
    // Ao abrir a página, busca no app o que o robô já terminou (sem esperar o próximo ciclo).
    if (controleNoApp() && (rodadaControleAtiva() || (typeof rodadaPenteAtiva === 'function' && rodadaPenteAtiva())) && !renderControle._buscando) {
        renderControle._buscando = true;
        setTimeout(() => { Promise.resolve(verificarResultadosNotasSF()).finally(() => { renderControle._buscando = false; }); }, 300);
    }
    tela.innerHTML = `
        <div class="card">
            <h2 style="margin:0 0 4px;">📈 Controle</h2>
            <p style="font-size:13px; color:#5f6b7f; margin:0;">Relatórios e comandos do robô da Sala do Futuro.${controleNoApp() ? '' : ' <strong>Os comandos rodam pelo app do EdiProf no celular;</strong> aqui você vê o resultado e agenda as datas.'}</p>
        </div>
        <div class="card">
            <nav class="tab-nav" style="margin-bottom:12px;">${MACROS_CONTROLE.map(m => `<button type="button" class="${m.id === _abaAtualControle() ? 'active' : ''}" onclick="mostrarAbaControle('${m.id}')">${m.titulo}</button>`).join('')}</nav>
            <div id="macro_${_abaAtualControle()}">${(MACROS_CONTROLE.find(m => m.id === _abaAtualControle()) || MACROS_CONTROLE[0]).render()}</div>
        </div>`;
}

// Aba aberta na página Controle (fica guardada no aparelho).
let _abaControle = null;
function _abaAtualControle() {
    if (!_abaControle) { try { _abaControle = localStorage.getItem('controle_aba'); } catch (e) { } }
    return MACROS_CONTROLE.some(m => m.id === _abaControle) ? _abaControle : MACROS_CONTROLE[0].id;
}
function mostrarAbaControle(id) {
    _abaControle = id;
    try { localStorage.setItem('controle_aba', id); } catch (e) { }
    renderControle();
}

const _ESTILO_CHIP_CTL = 'display:inline-block; padding:2px 8px; border-radius:10px; font-size:12px; white-space:nowrap;';

function _chipColunaControle(turma, bim, c, tr) {
    const id = JSON.stringify(String(turma.id)).replace(/"/g, '&quot;');
    if (!c.cadastrada) {
        const txt = tr && tr.cadastro === 'pendente' ? '⏳ cadastrando…' : (tr && tr.cadastro === 'erro' ? '❌ não cadastrou' : '✗ não cadastrada');
        return `<span style="${_ESTILO_CHIP_CTL} background:#fff5f5; color:#c53030;" title="${tr && tr.erroCadastro ? escapeHtmlColar(tr.erroCadastro) : 'A atividade ainda não existe na Sala do Futuro'}">${txt}</span>`;
    }
    if (c.lancada) return `<span style="${_ESTILO_CHIP_CTL} background:#f0fff4; color:#276749;">✓ lançada</span>
        <button type="button" class="btn btn-xs btn-secondary" style="padding:1px 6px; font-size:11px;" onclick="relancarColunaControle(${id}, ${bim}, ${c.k})" title="Tirar o lançada para lançar de novo (deu erro)">↺ lançar de novo</button>`;
    const falta = c.reaberta ? 'lançar de novo' : c.faltando != null ? `faltam ${c.faltando} nota(s)` : 'a lançar';
    return `<span style="${_ESTILO_CHIP_CTL} background:#fffaf0; color:#b7791f;">✍️ ${falta}</span>
        <button type="button" class="btn btn-xs btn-secondary" style="padding:1px 6px; font-size:11px;" onclick="copiarColunaControle(${id}, ${bim}, ${c.k}, this)" title="Copiar as notas desta coluna, uma por linha">📋 Copiar</button>
        <button type="button" class="btn btn-xs btn-primary" style="padding:1px 6px; font-size:11px;" onclick="digitarColunaControle(${id}, ${bim}, ${c.k})" title="Abrir o Lançar Nota da Sala do Futuro com as notas ao lado de cada estudante" aria-label="Lançar na Sala do Futuro">${typeof ICONE_QUADRADOS_SF !== 'undefined' ? ICONE_QUADRADOS_SF : '⧉'}</button>
        <label style="font-size:11px; color:#5f6b7f; white-space:nowrap; cursor:pointer;" title="Marque se já lançou (a próxima checagem também confere sozinha)"><input type="checkbox" style="margin:0 2px 0 4px; vertical-align:middle;" onchange="marcarColunaLancadaControle(${id}, ${bim}, ${c.k}, this.checked)">já lancei</label>`;
}

function htmlMacroChecagemNotas() {
    const c = _agendaChecagemNotas();
    const bim = bimestreChecagemNotas();
    const noApp = controleNoApp();
    const r = rodadaControle();
    const ativa = rodadaControleAtiva();
    const hoje = _hojeControle();

    const datas = c.datas.length
        ? c.datas.map(d => `<span style="${_ESTILO_CHIP_CTL} background:${c.feitas[d] ? '#edf2f7' : '#ebf4ff'}; color:${c.feitas[d] ? '#718096' : '#2b6cb0'}; margin:2px;">${c.feitas[d] ? '✓ ' : '📅 '}${_dataBR(d)} <a href="#" onclick="removerDataChecagemNotas('${d}'); return false;" title="Tirar esta data" style="color:inherit; text-decoration:none; margin-left:4px;">✕</a></span>`).join('')
        : '<span style="font-size:12px; color:#7a869a;">Nenhuma data marcada.</span>';

    const opBim = ['auto', 1, 2, 3, 4, 5].map(v => `<option value="${v}" ${String(c.bimestre) === String(v) ? 'selected' : ''}>${v === 'auto' ? `Bimestre de hoje (${bimestreAutomaticoControle()}º)` : v === 5 ? '5º conceito (final)' : v + 'º bimestre'}</option>`).join('');

    let estado = '';
    if (ativa) {
        const ts = Object.values(ativa.turmas);
        const lidas = ts.filter(t => t.leitura !== 'pendente').length;
        const cad = ts.filter(t => t.cadastro === 'pendente' || t.renomear === 'pendente' || t.media === 'pendente').length;
        estado = `<div style="padding:8px; background:#fffbeb; border:1px solid #fbd38d; border-radius:8px; font-size:13px; margin:8px 0;">⏳ ${lidas < ts.length ? `O robô está lendo as notas: ${lidas} de ${ts.length} turma(s).` : `O robô está conferindo a média no Fechamento / cadastrando atividades em ${cad} turma(s).`} Cada passo aparece no registro do robô (Perfil › 🤖 Robô). ${ativa.aparelho === _aparelhoControle() ? '<a href="#" onclick="cancelarChecagemNotas(); return false;">parar</a>' : '(em outro aparelho)'}</div>`;
    } else if (r && r.fim) {
        estado = `<p style="font-size:12px; color:#5f6b7f; margin:8px 0;">Última checagem: ${new Date(r.fim).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} (${rotuloBimControle(r.bim)}${r.cancelada ? ', parada' : ''}).</p>`;
    }

    const tr = (t) => (r && r.bim === bim ? r.turmas[String(t.id)] : null) || null;
    const linhas = turmasControle().map(t => {
        const idJsF = JSON.stringify(String(t.id)).replace(/"/g, '&quot;');
        const caixa = `<input type="checkbox" ${turmaNaChecagem(t) ? 'checked' : ''} onchange="alternarTurmaChecagem(${idJsF}, this.checked)" title="Checar esta turma" style="margin:0 4px 0 0; vertical-align:middle; cursor:pointer;">`;
        if (!turmaNaChecagem(t)) return `<tr style="border-top:1px solid #e3e8ef; opacity:0.55;">
            <td style="padding:8px 6px; vertical-align:top;"><label style="cursor:pointer;">${caixa}${escapeHtmlColar(_nomeTurmaControle(t))}</label></td>
            <td style="padding:8px 6px; font-size:12px; color:#7a869a;">Fora da checagem.</td></tr>`;
        const s = situacaoNotasTurma(t.id, bim);
        const rt = tr(t);
        const idJs = JSON.stringify(String(t.id)).replace(/"/g, '&quot;');
        const erroLeitura = rt && rt.leitura === 'erro' ? `<div style="font-size:11px; color:#c53030;">❌ Leitura falhou: ${escapeHtmlColar(rt.erro || '')}</div>` : '';
        const lendo = rt && rt.leitura === 'pendente' && ativa ? ' <span style="font-size:11px; color:#b7791f;">⏳ lendo…</span>' : '';
        if (bim === 5) {
            const lidaM = s.media.lido && s.media.lido.em ? `<div style="font-size:10px; color:#7a869a;">conferida em ${new Date(s.media.lido.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>` : '<div style="font-size:10px; color:#7a869a;">ainda não conferida</div>';
            return `<tr style="border-top:1px solid #e3e8ef;">
            <td style="padding:8px 6px; vertical-align:top; min-width:110px;">
                ${caixa}<a href="#" onclick="abrirTurmaTrabalhosControle(${idJs}, 4); return false;" style="font-weight:bold;" title="Abrir a aba Trabalhos desta turma">${s.media.feito ? '✅ ' : ''}${escapeHtmlColar(_nomeTurmaControle(t))}</a>${rt && rt.media === 'pendente' && ativa ? ' <span style="font-size:11px; color:#b7791f;">⏳ conferindo…</span>' : ''}
                ${lidaM}
                ${noApp && !ativa ? `<a href="#" onclick="conferirTurmaControle(${idJs}); return false;" style="font-size:11px;" title="O robô confere de novo só esta turma">🔄 conferir</a>` : ''}
            </td>
            <td style="padding:8px 6px; vertical-align:top;">${_linhaMediaControle(t, bim, s, rt)}</td>
        </tr>`;
        }
        const lida = s.lidaEm ? `<div style="font-size:10px; color:#7a869a;">lida em ${new Date(s.lidaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>` : '<div style="font-size:10px; color:#7a869a;">ainda não lida</div>';
        const conteudo = s.semAtividades
            ? '<span style="font-size:12px; color:#7a869a;">Sem atividades com peso neste bimestre.</span>'
            : s.colunas.map(col => `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:3px 0;"><span style="font-size:12px; font-weight:bold; min-width:120px;">${escapeHtmlColar(col.nome)}${col.nomeNaSF ? `<br><span style="font-weight:normal; font-size:11px; color:#c05621;" title="O robô troca o nome lá na próxima checagem (ou em 🔄 conferir)">✏️ na SF está "${escapeHtmlColar(col.nomeNaSF)}"${rt && rt.renomear === 'pendente' && ativa ? ' (corrigindo…)' : ''}</span>` : ''}</span>${_chipColunaControle(t, bim, col, rt)}</div>`).join('');
        const erroRen = rt && rt.renomear === 'erro' ? `<div style="font-size:11px; color:#c53030;">❌ Não corrigiu os nomes: ${escapeHtmlColar(rt.erroRenomear || '')}</div>` : '';
        const okRen = rt && rt.renomear === 'ok' && (rt.renomeadas || []).length ? `<div style="font-size:11px; color:#276749;">✏️ Nome corrigido na SF: ${escapeHtmlColar(rt.renomeadas.join(', '))}</div>` : '';
        const tudoOk = !s.semAtividades && s.colunas.every(col => col.lancada) && s.fechamento.feito && s.media.feito;
        return `<tr style="border-top:1px solid #e3e8ef;">
            <td style="padding:8px 6px; vertical-align:top; min-width:110px;">
                ${caixa}<a href="#" onclick="abrirTurmaTrabalhosControle(${idJs}, ${bim}); return false;" style="font-weight:bold;" title="Abrir a aba Trabalhos desta turma">${tudoOk ? '✅ ' : ''}${escapeHtmlColar(_nomeTurmaControle(t))}</a>${lendo}
                ${lida}
                ${noApp && !ativa ? `<a href="#" onclick="conferirTurmaControle(${idJs}); return false;" style="font-size:11px;" title="O robô lê de novo só esta turma">🔄 conferir</a>` : ''}
            </td>
            <td style="padding:8px 6px; vertical-align:top;">${erroLeitura}${erroRen}${okRen}${conteudo}${s.semAtividades ? '' : _linhaFechamentoControle(t, bim, s) + _linhaMediaControle(t, bim, s, rt)}</td>
        </tr>`;
    }).join('');

    const resumo = resumoChecagemNotas(bim);
    const frase = bim === 5
        ? (resumo.semMedia ? `<strong>${resumo.semMedia}</strong> turma(s) com o 5º conceito por lançar.` : 'O 5º conceito (Conselho Final) só é consultado: o robô vê se já foi lançado e ⧉ abre o Fechamento com o conceito projetado (média dos 4 bimestres) ao lado de cada aluno.')
        : resumo.turmas
        ? (resumo.aLancar || resumo.naoCadastradas || resumo.semFechamento || resumo.semMedia
            ? `<strong>${resumo.aLancar}</strong> turma(s) com notas para lançar · <strong>${resumo.naoCadastradas}</strong> com atividade não cadastrada` + (resumo.semFechamento ? ` · <strong>${resumo.semFechamento}</strong> com o fechamento por calcular` : '') + (resumo.semMedia ? ` · <strong>${resumo.semMedia}</strong> com a média por lançar` : '')
            : '✅ Todas as turmas com atividades estão cadastradas e lançadas (conforme a última leitura).')
        : 'Nenhuma turma tem atividades com peso neste bimestre.';

    return `
        <p style="font-size:12px; color:#5f6b7f; margin:0 0 10px;">Nas datas marcadas, o robô lê as notas de todas as turmas na Sala do Futuro, <strong>cadastra sozinho</strong> as atividades da sugestão que faltarem e mostra aqui o que falta lançar. Se uma atividade foi cadastrada lá com um nome que não é mais o daqui (ex.: "Atividade 2" em vez de "P.D"), o robô <strong>corrige o nome</strong> na Sala do Futuro. As notas você digita (📋 Copiar ou ${typeof ICONE_QUADRADOS_SF !== 'undefined' ? ICONE_QUADRADOS_SF : '⧉'}, que abre o Lançar Nota com a nota ao lado de cada estudante): a Sala do Futuro recusa notas preenchidas por robô. A checagem dispara quando o EdiProf estiver aberto no app, no dia marcado.</p>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:6px;">
            <strong style="font-size:13px;">Datas:</strong> ${datas}
        </div>
        <p style="font-size:12px; color:#5f6b7f; margin:4px 0 6px;">Desmarque na lista as turmas que não estão na sua Sala do Futuro: elas ficam fora da checagem.</p>
        <div class="no-print" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <input type="date" id="controleNovaData" min="${hoje}" style="max-width:160px;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="adicionarDataChecagemNotas()">+ Marcar data</button>
            ${typeof mudarModoNotasSF === 'function' ? (() => { const cfgSF = configNotasSalaFuturo(); return `<select onchange="mudarModoNotasSF(this.value)" style="max-width:260px;" title="O que vai para a Sala do Futuro. É a mesma opção da aba Trabalhos (vale para todas as turmas e para os outros aparelhos)">
                <option value="sugestao" ${cfgSF.divisao !== 'cada' ? 'selected' : ''}>Lançar: sugestão (${cfgSF.colunas} ${cfgSF.colunas === 1 ? 'nota' : 'notas'})</option>
                <option value="cada" ${cfgSF.divisao === 'cada' ? 'selected' : ''}>Lançar: atividades como foram criadas</option>
            </select>`; })() : ''}
            <select onchange="mudarBimestreChecagemNotas(this.value)" style="max-width:220px;" title="Bimestre conferido">${opBim}</select>
            ${noApp ? `<button type="button" class="btn btn-sm btn-primary" onclick="checarNotasAgora()" ${ativa ? 'disabled' : ''}>▶ Checar agora</button>` : ''}
        </div>
        ${estado}
        <p style="font-size:13px; margin:10px 0 4px;">${frase}</p>
        <div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; font-size:13px;"><tbody>${linhas}</tbody></table></div>`;
}
