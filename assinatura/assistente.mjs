// ASSISTENTES AUTORIZADOS — status do robô da Sala do Futuro para Claude, ChatGPT, Gemini...
//
// Pedido do professor (16/12/2026): uma conversa com um assistente de IA deve poder conferir
// se o robô lançou as chamadas e os registros, MAS só depois que o dono autorizar com o
// login do EdiProf, e com jeito de revogar. Os dados do robô (system/robo_sync_<uid>,
// system/robo_log_<uid>_<aparelho>) deixaram de ser públicos nas Regras; quem lê para o
// assistente é este servidor, com a conta de serviço.
//
// Duas formas de entrar (o professor escolheu as duas):
//   1. CONECTOR (MCP com OAuth): o assistente recebe o endereço <servidor>/mcp. Na primeira
//      vez abre o EdiProf, o professor entra com o login dele e clica Autorizar.
//   2. CHAVE: no Perfil o professor gera uma chave para um assistente e cola nele. A chave
//      vale no /mcp e no /robo/status (cabeçalho "Authorization: Bearer <chave>").
//
// Firestore (só o servidor lê e escreve; as Regras negam tudo nessas coleções):
//   assistentes_autorizacoes/<id>  {uid, nome, tipo:'chave'|'conector', escopo, criadoEm,
//                                   usadoEm, tokens:[hash...], clienteId}
//   assistentes_tokens/<sha256>    {aut, tipo:'acesso'|'refresh', expira (ms; 0 = não vence)}
//   assistentes_clientes/<id>      {nome, redirects:[...], criadoEm}   (registro dinâmico)
//   assistentes_pedidos/<id>       {cliente, nome, redirect, desafio, state, expira}
//   assistentes_codigos/<sha256>   {uid, cliente, nome, redirect, desafio, expira}
// Revogar = apagar a autorização: os tokens dela deixam de valer na hora (cada uso confere
// que a autorização existe) e também são apagados.
//
// Permissões (pedido de 16/12, noite: "liberdade completa"): todo assistente lê o status do
// robô e a camada em claro do EdiProf; com podeAlterar (padrão: sim; desligável no Perfil) ele
// também grava registros de aula, altera campos em claro, desfaz e marca aulas do robô para
// refazer. Dado de estudante (camada pessoal cifrada) nunca passa por aqui: ver edi-dados.mjs.

import { lerDoc, gravarDoc, apagarDoc, pegarToken, camposParaObjeto, lerContaServico } from './firestore-rest.mjs';
import { verificarTokenFirebase } from './auth-firebase.mjs';
import { CAMPOS_NUVEM, acharTurma, lerCamada, aulasDoDia, salvarRegistroAula, alterarCampo, desfazer, marcarRobo } from './edi-dados.mjs';

const SITE_PADRAO = 'https://ediprof.vercel.app';
const ORIGENS_SITE = [
    'https://ediprof.vercel.app',
    'https://rafanunesran.github.io',
    'http://localhost:8877',
    'http://127.0.0.1:8877'
];
const ESCOPO = 'robo.ler edi.ler edi.escrever';
const VERSOES_MCP = ['2025-06-18', '2025-03-26', '2024-11-05'];
const ACESSO_MS = 30 * 86400000;      // token do conector: 30 dias (renova sozinho)
const PEDIDO_MS = 15 * 60000;         // tempo para o professor clicar Autorizar
const CODIGO_MS = 5 * 60000;
const MAX_AUTORIZACOES = 30;
const FUSO_MS = -3 * 3600000;         // São Paulo, sem horário de verão
const PARADO_MS = 5 * 60000;          // "rodando" sem sinal há mais que isso = travado

// ----------------------------------------------------------------------------
// Utilidades
// ----------------------------------------------------------------------------

function aleatorio(bytes) {
    const b = new Uint8Array(bytes);
    crypto.getRandomValues(b);
    let s = '';
    b.forEach(x => { s += String.fromCharCode(x); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(texto) {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(texto)));
    return Array.from(new Uint8Array(h)).map(x => x.toString(16).padStart(2, '0')).join('');
}

async function sha256B64url(texto) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(texto))));
    let s = '';
    h.forEach(x => { s += String.fromCharCode(x); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function json(corpo, status, extras) {
    return new Response(JSON.stringify(corpo), {
        status: status || 200,
        headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, extras || {})
    });
}

function cors(request) {
    const origem = request.headers.get('origin') || '';
    if (ORIGENS_SITE.indexOf(origem) === -1) return {};
    return {
        'access-control-allow-origin': origem,
        'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-max-age': '86400',
        'vary': 'Origin'
    };
}

// Endereço público deste servidor (o mesmo que o assistente usou para chegar aqui).
function base(request, amb) {
    if (amb.ASSISTENTE_BASE) return String(amb.ASSISTENTE_BASE).replace(/\/$/, '');
    const u = new URL(request.url);
    const host = request.headers.get('x-forwarded-host') || u.host;
    return 'https://' + host;
}

function bearer(request) {
    const a = request.headers.get('authorization') || '';
    return a.toLowerCase().indexOf('bearer ') === 0 ? a.slice(7).trim() : '';
}

function ctx(amb) {
    return { projeto: amb.FIREBASE_PROJECT_ID, conta: lerContaServico(amb.FIREBASE_SERVICE_ACCOUNT) };
}

async function professor(request, amb) {
    const t = bearer(request);
    if (!t) throw new Error('falta o login');
    return verificarTokenFirebase(t, amb.FIREBASE_PROJECT_ID);
}

// Autorizações de um professor (consulta por uid).
async function autorizacoesDe(c, uid) {
    const token = await pegarToken(c.conta);
    const url = 'https://firestore.googleapis.com/v1/projects/' + c.projeto + '/databases/(default)/documents:runQuery';
    const r = await fetch(url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ structuredQuery: {
            from: [{ collectionId: 'assistentes_autorizacoes' }],
            where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: uid } } },
            limit: 100
        } })
    });
    if (!r.ok) throw new Error('consulta falhou: ' + r.status);
    const linhas = await r.json();
    return linhas.filter(l => l.document).map(l => Object.assign(
        { id: String(l.document.name).split('/').pop() }, camposParaObjeto(l.document.fields || {})));
}

async function criarToken(c, autId, tipo, expira) {
    const token = (tipo === 'refresh' ? 'edir_' : 'edi_') + aleatorio(32);
    const h = await sha256Hex(token);
    await gravarDoc(c.projeto, 'assistentes_tokens/' + h, { aut: autId, tipo, expira: expira || 0 }, c.conta);
    return { token, hash: h };
}

// Confere um token (chave ou do conector). Devolve {uid, aut} ou null.
async function conferirToken(c, token) {
    if (!/^edi_[A-Za-z0-9_-]{20,}$/.test(token || '')) return null;
    const h = await sha256Hex(token);
    const t = await lerDoc(c.projeto, 'assistentes_tokens/' + h, c.conta);
    if (!t || t.tipo !== 'acesso') return null;
    if (t.expira && Number(t.expira) < Date.now()) return null;
    const aut = await lerDoc(c.projeto, 'assistentes_autorizacoes/' + t.aut, c.conta);
    if (!aut || !aut.uid) return null;
    if (!aut.usadoEm || Date.now() - Number(aut.usadoEm) > 10 * 60000) {
        try { await gravarDoc(c.projeto, 'assistentes_autorizacoes/' + t.aut, { usadoEm: Date.now() }, c.conta); } catch (e) { }
    }
    return { uid: aut.uid, aut: t.aut, nome: aut.nome, podeAlterar: aut.podeAlterar !== false };
}

async function apagarAutorizacao(c, aut) {
    const tokens = Array.isArray(aut.tokens) ? aut.tokens : [];
    await apagarDoc(c.projeto, 'assistentes_autorizacoes/' + aut.id, c.conta);
    await Promise.all(tokens.map(h => apagarDoc(c.projeto, 'assistentes_tokens/' + h, c.conta).catch(() => { })));
}

// ----------------------------------------------------------------------------
// Status do robô (mesma leitura do scripts/status-robo.py)
// ----------------------------------------------------------------------------

function diaLocal(ms) { return new Date(ms + FUSO_MS).toISOString().slice(0, 10); }
function horaLocal(ms) { return new Date(ms + FUSO_MS).toISOString().slice(11, 16); }
function dataHoraLocal(ms) { const d = new Date(ms + FUSO_MS).toISOString(); return d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + d.slice(11, 16); }

export async function lerStatusRobo(c, uid, dia, opcoes) {
    opcoes = opcoes || {};
    const agora = Date.now();
    dia = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : diaLocal(agora);
    const sync = (await lerDoc(c.projeto, 'system/robo_sync_' + uid, c.conta)) || {};
    const aps = sync.aparelhos || {};
    const aparelhos = [];
    let logs = [];
    await Promise.all(Object.keys(aps).map(async id => {
        const a = aps[id] || {};
        const visto = Number(a.visto) || 0;
        const semSinal = !!a.rodando && visto > 0 && agora - visto > PARADO_MS;
        aparelhos.push({ id, nome: a.nome || id, versao: a.versao || '', visto: visto ? new Date(visto).toISOString() : null,
            vistoLocal: visto ? dataHoraLocal(visto) : '', situacao: a.situacao || '', rodando: !!a.rodando && !semSinal,
            semSinal, ultimaFalha: a.erro || '' });
        let itens = [];
        try {
            const lg = await lerDoc(c.projeto, 'system/robo_log_' + uid + '_' + id, c.conta);
            itens = JSON.parse((lg && lg.itens) || '[]');
        } catch (e) { }
        itens.forEach(x => {
            if (x && x.em && diaLocal(Number(x.em)) === dia) logs.push({ em: Number(x.em), aparelho: a.nome || id, aparelhoId: id, t: String(x.t || '') });
        });
    }));
    aparelhos.sort((a, b) => String(b.visto || '').localeCompare(String(a.visto || '')));
    logs.sort((a, b) => a.em - b.em);

    const feitos = sync.feitos || {};
    const agenda = ((sync.agenda || {})[dia] || {}).aulas;
    const falhas = {};
    logs.forEach(x => {
        const m = /^FALHA (chamada|registro) (\S+): (.*)$/.exec(x.t);
        if (m) falhas[m[2] + '|' + m[1]] = { em: x.em, motivo: m[3] };
    });
    const ids = Array.isArray(agenda) ? agenda.map(a => a.id) : Object.keys(feitos).filter(i => i.indexOf(dia + '_') === 0).sort();
    const porId = {};
    (agenda || []).forEach(a => { porId[a.id] = a; });
    const aulas = ids.map(id => {
        const a = porId[id] || {};
        const item = { id, turma: a.turma || '?', inicio: a.inicio || '', fim: a.fim || '' };
        ['chamada', 'registro'].forEach(parte => {
            const f = (feitos[id] || {})[parte] || {};
            const falha = falhas[id + '|' + parte];
            if (f.v === true && !(falha && f.em && falha.em > Number(f.em))) {
                item[parte] = { estado: 'feito', em: f.em ? new Date(Number(f.em)).toISOString() : null, hora: f.em ? horaLocal(Number(f.em)) : '', por: f.por || '' };
            } else if (falha) {
                item[parte] = { estado: 'falhou', em: new Date(falha.em).toISOString(), hora: horaLocal(falha.em), motivo: falha.motivo };
            } else {
                item[parte] = { estado: 'pendente' };
            }
        });
        return item;
    });
    let acoes = logs;
    if (opcoes.aparelho) acoes = acoes.filter(x => x.aparelhoId === opcoes.aparelho || x.aparelho === opcoes.aparelho);
    if (opcoes.filtro) { const f = String(opcoes.filtro).toLowerCase(); acoes = acoes.filter(x => x.t.toLowerCase().indexOf(f) !== -1); }
    const limite = Math.max(1, Math.min(400, Number(opcoes.limite) || 20));
    return {
        dia, consultado: new Date(agora).toISOString(), fuso: 'America/Sao_Paulo (UTC-3)',
        agendaPublicada: Array.isArray(agenda), aparelhos, aulas,
        resumo: {
            aulas: aulas.length,
            chamadasFeitas: aulas.filter(a => a.chamada.estado === 'feito').length,
            registrosFeitos: aulas.filter(a => a.registro.estado === 'feito').length,
            falhas: aulas.reduce((n, a) => n + (a.chamada.estado === 'falhou') + (a.registro.estado === 'falhou'), 0),
            rodandoAgora: aparelhos.some(a => a.rodando)
        },
        acoes: acoes.slice(-limite).map(x => ({ em: new Date(x.em).toISOString(), hora: horaLocal(x.em), aparelho: x.aparelho, texto: x.t }))
    };
}

export function statusEmTexto(s) {
    const sim = { feito: '✅', falhou: '❌', pendente: '⏳' };
    const l = ['Robô da Sala do Futuro — ' + s.dia.split('-').reverse().join('/') + ' (horários de São Paulo)', '', 'Aparelhos:'];
    if (!s.aparelhos.length) l.push('  nenhum aparelho registrado');
    s.aparelhos.forEach(a => {
        l.push('  - ' + a.nome + (a.versao ? ' (' + a.versao + ')' : '') + ', visto ' + (a.vistoLocal || '?') + ': ' + a.situacao +
            (a.semSinal ? ' ⚠️ diz que está lançando, mas está sem sinal (parou no meio)' : '') +
            (a.ultimaFalha ? ' | última falha: ' + a.ultimaFalha : ''));
    });
    l.push('', 'Aulas do dia' + (s.agendaPublicada ? '' : ' (agenda do dia não publicada; só as que já têm marca, sem nome da turma)') + ':');
    if (!s.aulas.length) l.push('  nenhuma');
    s.aulas.forEach(a => {
        const p = parte => {
            const e = a[parte];
            return sim[e.estado] + ' ' + parte + (e.hora ? ' ' + e.hora : '') + (e.estado === 'falhou' ? ' (' + e.motivo + ')' : '') + (e.por ? ' por ' + e.por : '');
        };
        l.push('  - ' + a.turma + ' ' + a.inicio + ': ' + p('chamada') + ' · ' + p('registro'));
    });
    if (s.acoes.length) {
        l.push('', 'Últimas ações:');
        s.acoes.forEach(x => l.push('  ' + x.hora + ' [' + x.aparelho + '] ' + x.texto.slice(0, 220)));
    }
    return l.join('\n');
}

// ----------------------------------------------------------------------------
// MCP (Streamable HTTP, respostas em JSON)
// ----------------------------------------------------------------------------

const FERRAMENTAS = [
    {
        name: 'status_robo',
        title: 'Status do robô da Sala do Futuro',
        description: 'Mostra, para um dia, se o robô do EdiProf lançou a chamada e o registro de cada aula na Sala do Futuro (feito, falhou com o motivo, ou pendente), a situação de cada aparelho que roda o robô e as últimas ações. Horários em São Paulo (UTC-3).',
        inputSchema: { type: 'object', properties: {
            dia: { type: 'string', description: 'Dia no formato AAAA-MM-DD. Sem ele, hoje.' }
        } },
        annotations: { readOnlyHint: true, openWorldHint: false }
    },
    {
        name: 'acoes_robo',
        title: 'Registro de ações do robô',
        description: 'Lista as ações registradas pelo robô num dia (início de cada lançamento, cliques, faltas marcadas por número de chamada, falhas e motivos). Use filtro para procurar uma turma, como "7A", ou uma palavra, como "FALHA".',
        inputSchema: { type: 'object', properties: {
            dia: { type: 'string', description: 'Dia no formato AAAA-MM-DD. Sem ele, hoje.' },
            filtro: { type: 'string', description: 'Texto que a ação deve conter (sem diferença de maiúsculas).' },
            limite: { type: 'integer', description: 'Quantas ações, das mais recentes (padrão 100, máximo 400).' }
        } },
        annotations: { readOnlyHint: true, openWorldHint: false }
    },
    {
        name: 'aulas_do_dia',
        title: 'Aulas do dia no EdiProf',
        description: 'Aulas do professor num dia, pela grade do EdiProf: horário, turma (id e nome), disciplina, o registro de aula já escrito e o id da aula usado pelo robô.',
        inputSchema: { type: 'object', properties: { dia: { type: 'string', description: 'AAAA-MM-DD. Sem ele, hoje.' } } },
        annotations: { readOnlyHint: true, openWorldHint: false }
    },
    {
        name: 'ler_edi',
        title: 'Ler dados do EdiProf',
        description: 'Lê campos da parte em claro do EdiProf (sem dados de estudante). Campos: ' + CAMPOS_NUVEM.join(', ') + '. Sem "campos", devolve turmas, bimestres e a lista de campos com o tamanho de cada um. registrosAula pode ser filtrado por turma e período.',
        inputSchema: { type: 'object', properties: {
            campos: { type: 'array', items: { type: 'string' }, description: 'Campos a ler.' },
            turma: { type: 'string', description: 'Filtra registrosAula por turma (id ou nome).' },
            de: { type: 'string', description: 'Filtra registrosAula a partir deste dia (AAAA-MM-DD).' },
            ate: { type: 'string', description: 'Filtra registrosAula até este dia (AAAA-MM-DD).' }
        } },
        annotations: { readOnlyHint: true, openWorldHint: false }
    },
    {
        name: 'salvar_registro_aula',
        title: 'Salvar registro de aula',
        description: 'Grava o registro (conteúdo) de uma aula no EdiProf, para uma turma e um dia. Substitui o registro existente desse dia, ou acrescenta com modo "acrescentar". O robô usa o registro do Edi ao lançar; se ele já tinha lançado esse dia, relança com o texto novo quando o EdiProf abrir no aparelho que lança.',
        inputSchema: { type: 'object', required: ['turma', 'dia', 'conteudo'], properties: {
            turma: { type: 'string', description: 'Id ou nome da turma (ex.: "7A" ou "7° Ano A").' },
            dia: { type: 'string', description: 'AAAA-MM-DD.' },
            conteudo: { type: 'string', description: 'Texto do registro.' },
            modo: { type: 'string', enum: ['substituir', 'acrescentar'], description: 'Padrão: substituir.' }
        } },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    {
        name: 'alterar_edi',
        title: 'Alterar um campo do EdiProf',
        description: 'Troca o valor inteiro de um campo da parte em claro do EdiProf (ex.: eventos, configBimestres, feriadosEscolares, turmas, horariosAulas). Leia o campo antes com ler_edi e mande a versão completa. O valor anterior fica guardado: desfazer_edi volta atrás.',
        inputSchema: { type: 'object', required: ['campo', 'valor'], properties: {
            campo: { type: 'string', enum: CAMPOS_NUVEM.filter(k => ['mapeamentos', 'googleCalendar', 'registrosEquipeRemovidos', 'eventosEscola'].indexOf(k) === -1) },
            valor: { description: 'Valor novo (JSON), completo.' },
            motivo: { type: 'string', description: 'O que mudou, em poucas palavras (aparece no histórico).' }
        } },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
    },
    {
        name: 'desfazer_edi',
        title: 'Desfazer alteração',
        description: 'Desfaz a última alteração feita por assistentes no EdiProf (ou a de um id de histórico).',
        inputSchema: { type: 'object', properties: { historico: { type: 'string', description: 'Id do histórico (opcional).' } } },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    {
        name: 'robo_refazer',
        title: 'Robô: refazer ou marcar como lançada',
        description: 'Marca a chamada ou o registro de uma aula para o robô lançar de novo na Sala do Futuro (refazer) ou dá como já lançada (para ele não tentar). Use o id da aula de status_robo ou aulas_do_dia. O aparelho age no próximo alarme, se a aula estiver na lista dele (hoje ou dias que ele recebeu).',
        inputSchema: { type: 'object', required: ['aula', 'parte'], properties: {
            aula: { type: 'string', description: 'Id da aula (AAAA-MM-DD_bloco_turma).' },
            parte: { type: 'string', enum: ['chamada', 'registro'] },
            acao: { type: 'string', enum: ['refazer', 'ja_lancada'], description: 'Padrão: refazer.' }
        } },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    }
];
const FERRAMENTAS_DE_ESCRITA = ['salvar_registro_aula', 'alterar_edi', 'desfazer_edi', 'robo_refazer'];

function resumoCampo(v) {
    if (Array.isArray(v)) return v.length + ' itens';
    if (v && typeof v === 'object') return Object.keys(v).length + ' chaves';
    return v == null ? 'vazio' : 'valor';
}

function semAutorizacao(request, amb) {
    const b = base(request, amb);
    return json({ error: 'unauthorized', error_description: 'Autorize este assistente com o login do EdiProf.' }, 401, {
        'www-authenticate': 'Bearer resource_metadata="' + b + '/.well-known/oauth-protected-resource", scope="' + ESCOPO + '"'
    });
}

async function tratarMcp(request, amb) {
    if (request.method === 'GET' || request.method === 'DELETE') return new Response('Use POST.', { status: 405, headers: { allow: 'POST' } });
    if (request.method !== 'POST') return new Response('metodo nao suportado', { status: 405 });
    const c = ctx(amb);
    const quem = await conferirToken(c, bearer(request));
    if (!quem) return semAutorizacao(request, amb);
    let corpo;
    try { corpo = await request.json(); } catch (e) {
        return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }, 400);
    }
    const lote = Array.isArray(corpo);
    const msgs = lote ? corpo : [corpo];
    const respostas = [];
    for (const m of msgs) {
        if (!m || m.id === undefined || m.id === null) continue; // notificação
        respostas.push(await responderMcp(c, quem, m));
    }
    if (!respostas.length) return new Response(null, { status: 202 });
    return json(lote ? respostas : respostas[0], 200);
}

async function responderMcp(c, quem, m) {
    const ok = result => ({ jsonrpc: '2.0', id: m.id, result });
    const erro = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
    const p = m.params || {};
    switch (m.method) {
        case 'initialize':
            return ok({
                protocolVersion: VERSOES_MCP.indexOf(p.protocolVersion) !== -1 ? p.protocolVersion : VERSOES_MCP[0],
                capabilities: { tools: { listChanged: false } },
                serverInfo: { name: 'ediprof', title: 'EdiProf', version: '1.0.0' },
                instructions: 'EdiProf, diário do professor (SEDUC-SP). Status do robô que lança chamadas e registros na Sala do Futuro; leitura e alteração da parte sem dados de estudante (turmas, grade, registros de aula, agenda). Horários em São Paulo. Antes de alterar um campo, leia-o; desfazer_edi volta a última alteração.'
            });
        case 'ping': return ok({});
        case 'tools/list': return ok({ tools: FERRAMENTAS });
        case 'tools/call': {
            const a = p.arguments || {};
            try {
                if (p.name === 'status_robo') {
                    const s = await lerStatusRobo(c, quem.uid, a.dia, { limite: 15 });
                    return ok({ content: [{ type: 'text', text: statusEmTexto(s) }], structuredContent: s });
                }
                if (p.name === 'acoes_robo') {
                    const s = await lerStatusRobo(c, quem.uid, a.dia, { filtro: a.filtro, limite: a.limite || 100 });
                    const txt = s.acoes.length ? s.acoes.map(x => x.hora + ' [' + x.aparelho + '] ' + x.texto).join('\n') : 'Nenhuma ação registrada nesse dia' + (a.filtro ? ' com "' + a.filtro + '"' : '') + '.';
                    return ok({ content: [{ type: 'text', text: txt }], structuredContent: { dia: s.dia, acoes: s.acoes } });
                }
                if (FERRAMENTAS_DE_ESCRITA.indexOf(p.name) !== -1 && !quem.podeAlterar) {
                    return ok({ content: [{ type: 'text', text: 'Este assistente só tem permissão de leitura. O professor pode liberar alterações no Perfil do EdiProf, em Assistentes autorizados.' }], isError: true });
                }
                const hojeSP = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
                const resp = (obj, texto) => ok({ content: [{ type: 'text', text: texto || JSON.stringify(obj, null, 1) }], structuredContent: obj });
                if (p.name === 'aulas_do_dia') {
                    const dia = /^\d{4}-\d{2}-\d{2}$/.test(a.dia || '') ? a.dia : hojeSP;
                    const aulas = aulasDoDia(await lerCamada(c, quem.uid), dia);
                    return resp({ dia, aulas });
                }
                if (p.name === 'ler_edi') {
                    const d = await lerCamada(c, quem.uid);
                    if (!Array.isArray(a.campos) || !a.campos.length) {
                        return resp({ turmas: (d.turmas || []).map(t => ({ id: t.id, nome: t.nome, disciplina: t.disciplina || '', tipo: t.tipo || '', arquivada: !!t.arquivada })),
                            configBimestres: d.configBimestres || [], anoLetivoAtivo: d.anoLetivoAtivo || null,
                            campos: CAMPOS_NUVEM.filter(k => k in d).map(k => ({ campo: k, tamanho: resumoCampo(d[k]) })) });
                    }
                    const o = {};
                    a.campos.forEach(k => { if (CAMPOS_NUVEM.indexOf(k) !== -1 && k in d) o[k] = d[k]; });
                    if (o.registrosAula && (a.turma || a.de || a.ate)) {
                        let ids = null;
                        if (a.turma) { const t = acharTurma(d.turmas, a.turma); ids = t.turma ? [String(t.turma.id)] : (t.ambiguas || []).map(x => String(x.id)); }
                        o.registrosAula = o.registrosAula.filter(r => (!ids || ids.indexOf(String(r.id_turma)) !== -1) && (!a.de || r.data >= a.de) && (!a.ate || r.data <= a.ate));
                    }
                    const recusados = a.campos.filter(k => CAMPOS_NUVEM.indexOf(k) === -1);
                    if (recusados.length) o._fora = 'Campos pessoais ou desconhecidos não são lidos por assistentes: ' + recusados.join(', ');
                    return resp(o);
                }
                if (p.name === 'salvar_registro_aula') {
                    const r = await salvarRegistroAula(c, quem, a);
                    return resp(r, r.ok ? 'Registro ' + r.acao + ': ' + r.turma + ', ' + r.dia + '.' : r.erro + ' ' + JSON.stringify(r.turmas || []));
                }
                if (p.name === 'alterar_edi') {
                    const r = await alterarCampo(c, quem, a.campo, a.valor, a.motivo);
                    return resp(r, 'Campo ' + r.campo + ' gravado. Para voltar atrás: desfazer_edi.');
                }
                if (p.name === 'desfazer_edi') {
                    const r = await desfazer(c, quem, a.historico);
                    return resp(r, r.ok ? 'Desfeito: ' + r.campo + ' (' + r.motivo + ').' : r.erro);
                }
                if (p.name === 'robo_refazer') {
                    const r = await marcarRobo(c, quem, a.aula, a.parte, a.acao === 'ja_lancada');
                    return resp(r, (r.marca === 'refazer' ? 'O robô vai lançar de novo ' : 'Marcada como já lançada: ') + r.parte + ' da aula ' + r.aulaId + '.');
                }
                return erro(-32602, 'ferramenta desconhecida: ' + p.name);
            } catch (e) {
                return ok({ content: [{ type: 'text', text: 'Não consegui ler o robô agora: ' + e.message }], isError: true });
            }
        }
        case 'resources/list': return ok({ resources: [] });
        case 'prompts/list': return ok({ prompts: [] });
        default: return erro(-32601, 'método não suportado: ' + m.method);
    }
}

// ----------------------------------------------------------------------------
// OAuth 2.1 (registro dinâmico + PKCE). O login e o "Autorizar" acontecem no EdiProf.
// ----------------------------------------------------------------------------

function metaRecurso(request, amb) {
    const b = base(request, amb);
    return json({ resource: b + '/mcp', authorization_servers: [b], scopes_supported: [ESCOPO],
        bearer_methods_supported: ['header'], resource_name: 'EdiProf — robô da Sala do Futuro' }, 200, { 'access-control-allow-origin': '*' });
}

function metaServidor(request, amb) {
    const b = base(request, amb);
    return json({
        issuer: b,
        authorization_endpoint: b + '/oauth/autorizar',
        token_endpoint: b + '/oauth/token',
        registration_endpoint: b + '/oauth/registrar',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: [ESCOPO]
    }, 200, { 'access-control-allow-origin': '*' });
}

function redirectValido(u) {
    try {
        const x = new URL(u);
        if (x.hash) return false;
        if (x.protocol === 'https:') return true;
        return x.protocol === 'http:' && (x.hostname === 'localhost' || x.hostname === '127.0.0.1');
    } catch (e) { return false; }
}

async function registrar(request, amb) {
    if (request.method !== 'POST') return new Response('metodo nao suportado', { status: 405 });
    let d;
    try { d = await request.json(); } catch (e) { return json({ error: 'invalid_client_metadata' }, 400); }
    const redirects = Array.isArray(d.redirect_uris) ? d.redirect_uris.map(String).slice(0, 10) : [];
    if (!redirects.length || !redirects.every(redirectValido)) {
        return json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris precisa de https (ou localhost).' }, 400);
    }
    const nome = String(d.client_name || 'Assistente').slice(0, 80);
    const id = 'cli_' + aleatorio(18);
    const c = ctx(amb);
    await gravarDoc(c.projeto, 'assistentes_clientes/' + id, { nome, redirects, criadoEm: Date.now() }, c.conta);
    return json({
        client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: nome, redirect_uris: redirects,
        token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']
    }, 201, { 'access-control-allow-origin': '*' });
}

function paginaErro(texto) {
    return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>EdiProf</title>' +
        '<body style="font-family:system-ui;max-width:520px;margin:40px auto;padding:0 16px;color:#222"><h2>EdiProf</h2><p>' +
        texto.replace(/</g, '&lt;') + '</p></body>', { status: 400, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function autorizar(request, amb) {
    const q = new URL(request.url).searchParams;
    const c = ctx(amb);
    const cliente = q.get('client_id') || '';
    const cli = /^cli_[A-Za-z0-9_-]+$/.test(cliente) ? await lerDoc(c.projeto, 'assistentes_clientes/' + cliente, c.conta) : null;
    if (!cli) return paginaErro('Assistente desconhecido. Remova e adicione o conector de novo.');
    const redirect = q.get('redirect_uri') || (cli.redirects || [])[0] || '';
    if ((cli.redirects || []).indexOf(redirect) === -1) return paginaErro('Endereço de retorno não cadastrado para este assistente.');
    const voltar = (erro) => {
        const u = new URL(redirect);
        u.searchParams.set('error', erro);
        if (q.get('state')) u.searchParams.set('state', q.get('state'));
        return Response.redirect(u.toString(), 302);
    };
    if (q.get('response_type') !== 'code') return voltar('unsupported_response_type');
    if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return voltar('invalid_request');
    const pedido = 'ped_' + aleatorio(18);
    await gravarDoc(c.projeto, 'assistentes_pedidos/' + pedido, {
        cliente, nome: cli.nome || 'Assistente', redirect, desafio: q.get('code_challenge'),
        state: q.get('state') || '', expira: Date.now() + PEDIDO_MS
    }, c.conta);
    const site = String(amb.SITE_EDIPROF || SITE_PADRAO).replace(/\/$/, '');
    return Response.redirect(site + '/?autorizarAssistente=' + encodeURIComponent(pedido), 302);
}

// O EdiProf (com o professor logado) consulta o pedido (GET) e responde (POST).
async function aprovar(request, amb) {
    const h = cors(request);
    const c = ctx(amb);
    if (request.method === 'GET') {
        const pedido = new URL(request.url).searchParams.get('pedido') || '';
        const p = /^ped_[A-Za-z0-9_-]+$/.test(pedido) ? await lerDoc(c.projeto, 'assistentes_pedidos/' + pedido, c.conta) : null;
        if (!p || Number(p.expira) < Date.now()) return json({ erro: 'Pedido vencido. Volte ao assistente e conecte de novo.' }, 404, h);
        let destino = '';
        try { destino = new URL(p.redirect).hostname; } catch (e) { }
        return json({ nome: p.nome, destino, escopo: 'Ver o status do robô e a parte do EdiProf sem dados de estudante (turmas, grade, registros de aula, agenda, bimestres) e alterar essa parte: escrever registros de aula, mudar a agenda e pedir ao robô para refazer um lançamento. Estudantes, chamada, notas e tutoria ficam fora.' }, 200, h);
    }
    if (request.method !== 'POST') return new Response('metodo nao suportado', { status: 405, headers: h });
    let eu;
    try { eu = await professor(request, amb); } catch (e) { return json({ erro: 'Entre no EdiProf primeiro.' }, 401, h); }
    let d = {};
    try { d = await request.json(); } catch (e) { }
    const pedido = String(d.pedido || '');
    const p = /^ped_[A-Za-z0-9_-]+$/.test(pedido) ? await lerDoc(c.projeto, 'assistentes_pedidos/' + pedido, c.conta) : null;
    if (!p || Number(p.expira) < Date.now()) return json({ erro: 'Pedido vencido. Volte ao assistente e conecte de novo.' }, 404, h);
    await apagarDoc(c.projeto, 'assistentes_pedidos/' + pedido, c.conta);
    const u = new URL(p.redirect);
    if (p.state) u.searchParams.set('state', p.state);
    if (d.decisao !== 'autorizar') {
        u.searchParams.set('error', 'access_denied');
        return json({ redirect: u.toString() }, 200, h);
    }
    const codigo = 'edic_' + aleatorio(24);
    await gravarDoc(c.projeto, 'assistentes_codigos/' + await sha256Hex(codigo), {
        uid: eu.uid, cliente: p.cliente, nome: p.nome, redirect: p.redirect, desafio: p.desafio, expira: Date.now() + CODIGO_MS
    }, c.conta);
    u.searchParams.set('code', codigo);
    return json({ redirect: u.toString() }, 200, h);
}

async function emitir(c, aut, autDoc) {
    const acesso = await criarToken(c, aut, 'acesso', Date.now() + ACESSO_MS);
    const refresh = await criarToken(c, aut, 'refresh', 0);
    const antigos = Array.isArray(autDoc.tokens) ? autDoc.tokens : [];
    await gravarDoc(c.projeto, 'assistentes_autorizacoes/' + aut, Object.assign({}, autDoc, { tokens: [acesso.hash, refresh.hash] }), c.conta);
    await Promise.all(antigos.map(h => apagarDoc(c.projeto, 'assistentes_tokens/' + h, c.conta).catch(() => { })));
    return json({ access_token: acesso.token, token_type: 'Bearer', expires_in: Math.floor(ACESSO_MS / 1000),
        refresh_token: refresh.token, scope: ESCOPO }, 200, { 'access-control-allow-origin': '*' });
}

async function token(request, amb) {
    if (request.method !== 'POST') return new Response('metodo nao suportado', { status: 405 });
    const tipo = request.headers.get('content-type') || '';
    let f;
    if (tipo.indexOf('application/json') !== -1) { try { f = new URLSearchParams(await request.json()); } catch (e) { f = new URLSearchParams(); } }
    else f = new URLSearchParams(await request.text());
    const c = ctx(amb);
    const negar = (e, d) => json({ error: e, error_description: d || '' }, 400, { 'access-control-allow-origin': '*' });
    const grant = f.get('grant_type');
    if (grant === 'authorization_code') {
        const codigo = f.get('code') || '';
        if (!/^edic_[A-Za-z0-9_-]+$/.test(codigo)) return negar('invalid_grant');
        const h = await sha256Hex(codigo);
        const cod = await lerDoc(c.projeto, 'assistentes_codigos/' + h, c.conta);
        if (!cod) return negar('invalid_grant');
        await apagarDoc(c.projeto, 'assistentes_codigos/' + h, c.conta); // uso único
        if (Number(cod.expira) < Date.now()) return negar('invalid_grant', 'código vencido');
        if (f.get('client_id') && f.get('client_id') !== cod.cliente) return negar('invalid_grant');
        if (f.get('redirect_uri') && f.get('redirect_uri') !== cod.redirect) return negar('invalid_grant');
        if ((await sha256B64url(f.get('code_verifier') || '')) !== cod.desafio) return negar('invalid_grant', 'PKCE não confere');
        const existentes = await autorizacoesDe(c, cod.uid);
        if (existentes.length >= MAX_AUTORIZACOES) return negar('access_denied', 'limite de assistentes; revogue algum no Perfil');
        const aut = 'aut_' + aleatorio(15);
        return emitir(c, aut, { uid: cod.uid, nome: cod.nome, tipo: 'conector', escopo: ESCOPO, clienteId: cod.cliente, criadoEm: Date.now(), usadoEm: 0, tokens: [] });
    }
    if (grant === 'refresh_token') {
        const r = f.get('refresh_token') || '';
        if (!/^edir_[A-Za-z0-9_-]+$/.test(r)) return negar('invalid_grant');
        const t = await lerDoc(c.projeto, 'assistentes_tokens/' + await sha256Hex(r), c.conta);
        if (!t || t.tipo !== 'refresh') return negar('invalid_grant');
        const autDoc = await lerDoc(c.projeto, 'assistentes_autorizacoes/' + t.aut, c.conta);
        if (!autDoc) return negar('invalid_grant', 'acesso revogado');
        return emitir(c, t.aut, autDoc);
    }
    return negar('unsupported_grant_type');
}

// ----------------------------------------------------------------------------
// Perfil do EdiProf: listar, criar chave, revogar (com o login do professor)
// ----------------------------------------------------------------------------

async function gerenciar(request, amb) {
    const h = cors(request);
    let eu;
    try { eu = await professor(request, amb); } catch (e) { return json({ erro: 'Entre no EdiProf primeiro.' }, 401, h); }
    const c = ctx(amb);
    if (request.method === 'GET') {
        const lista = (await autorizacoesDe(c, eu.uid))
            .map(a => ({ id: a.id, nome: a.nome, tipo: a.tipo, escopo: a.escopo, podeAlterar: a.podeAlterar !== false, criadoEm: a.criadoEm || 0, usadoEm: a.usadoEm || 0 }))
            .sort((a, b) => b.criadoEm - a.criadoEm);
        return json({ autorizacoes: lista, mcp: base(request, amb) + '/mcp', status: base(request, amb) + '/robo/status' }, 200, h);
    }
    if (request.method === 'POST') {
        let d = {};
        try { d = await request.json(); } catch (e) { }
        const nome = String(d.nome || '').trim().slice(0, 60) || 'Assistente';
        if ((await autorizacoesDe(c, eu.uid)).length >= MAX_AUTORIZACOES) return json({ erro: 'Limite de ' + MAX_AUTORIZACOES + ' assistentes. Revogue algum antes.' }, 400, h);
        const aut = 'aut_' + aleatorio(15);
        const t = await criarToken(c, aut, 'acesso', 0);
        await gravarDoc(c.projeto, 'assistentes_autorizacoes/' + aut, { uid: eu.uid, nome, tipo: 'chave', escopo: ESCOPO, criadoEm: Date.now(), usadoEm: 0, tokens: [t.hash] }, c.conta);
        return json({ id: aut, nome, chave: t.token, mcp: base(request, amb) + '/mcp', status: base(request, amb) + '/robo/status' }, 200, h);
    }
    if (request.method === 'PATCH') {
        let d = {};
        try { d = await request.json(); } catch (e) { }
        const id = String(d.id || '');
        const a = /^aut_[A-Za-z0-9_-]+$/.test(id) ? await lerDoc(c.projeto, 'assistentes_autorizacoes/' + id, c.conta) : null;
        if (!a || a.uid !== eu.uid) return json({ erro: 'Não encontrado.' }, 404, h);
        await gravarDoc(c.projeto, 'assistentes_autorizacoes/' + id, { podeAlterar: d.podeAlterar === true }, c.conta);
        return json({ ok: true }, 200, h);
    }
    if (request.method === 'DELETE') {
        const id = new URL(request.url).searchParams.get('id') || '';
        const a = /^aut_[A-Za-z0-9_-]+$/.test(id) ? await lerDoc(c.projeto, 'assistentes_autorizacoes/' + id, c.conta) : null;
        if (!a || a.uid !== eu.uid) return json({ erro: 'Não encontrado.' }, 404, h);
        await apagarAutorizacao(c, Object.assign({ id }, a));
        return json({ ok: true }, 200, h);
    }
    return new Response('metodo nao suportado', { status: 405, headers: h });
}

// GET /robo/status?dia=AAAA-MM-DD&formato=texto  (Authorization: Bearer <chave>)
async function statusRest(request, amb) {
    const c = ctx(amb);
    const quem = await conferirToken(c, bearer(request));
    if (!quem) return json({ erro: 'Chave inválida ou revogada.' }, 401, { 'www-authenticate': 'Bearer' });
    const q = new URL(request.url).searchParams;
    const s = await lerStatusRobo(c, quem.uid, q.get('dia'), { filtro: q.get('filtro'), limite: q.get('limite') || 15 });
    if (q.get('formato') === 'texto') return new Response(statusEmTexto(s), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    return json(s, 200);
}

// ----------------------------------------------------------------------------
// Entrada (api/assistente.js). A rota vem no ?rota= que o vercel.json põe.
// ----------------------------------------------------------------------------

export async function tratarAssistente(request, amb) {
    const rota = new URL(request.url).searchParams.get('rota') || '';
    if (request.method === 'OPTIONS') {
        const h = Object.keys(cors(request)).length ? cors(request) : {
            'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS',
            'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id' };
        return new Response(null, { status: 204, headers: h });
    }
    try {
        switch (rota) {
            case 'meta-recurso': return metaRecurso(request, amb);
            case 'meta-auth': return metaServidor(request, amb);
            case 'mcp': return await tratarMcp(request, amb);
            case 'registrar': return await registrar(request, amb);
            case 'autorizar': return await autorizar(request, amb);
            case 'aprovar': return await aprovar(request, amb);
            case 'token': return await token(request, amb);
            case 'gerenciar': return await gerenciar(request, amb);
            case 'status': return await statusRest(request, amb);
            default: return json({ erro: 'rota desconhecida' }, 404);
        }
    } catch (e) {
        console.error('assistente', rota, e && e.message);
        return json({ erro: 'Falha no servidor do EdiProf.' }, 500, cors(request));
    }
}
