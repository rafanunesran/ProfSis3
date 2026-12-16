// DADOS DO EDIPROF PARA ASSISTENTES AUTORIZADOS (pedido do professor, 16/12/2026).
//
// O professor pediu "liberdade completa": o assistente (Claude, ChatGPT...) faz a parte de
// IA com a assinatura do próprio professor e grava o resultado no EdiProf pelo conector.
//
// O QUE O ASSISTENTE ALCANÇA: só a camada EM CLARO do documento app_data/app_data_<uid>,
// isto é, os campos de CAMPOS_NUVEM (turmas, grade, aulas, registros de aula, agenda,
// bimestres, feriados...). É a mesma lista do shared.js; testes/teste-assistente-mcp.js
// falha se as duas desencontrarem.
//
// O QUE FICA DE FORA, DE PROPÓSITO: a camada pessoal (estudantes, chamada, notas, tutoria,
// ocorrências, atestados). Ela é cifrada no aparelho com a chave do professor e nunca é
// aberta no servidor; é a adequação exigida pela SEDUC para dado de estudante. Mesmo numa
// conta que ainda tem pessoal em claro na nuvem, este módulo só lê e grava CAMPOS_NUVEM.
//
// Cada gravação guarda o valor anterior em assistentes_historico/<id> (desfazer).

import { lerDoc, gravarDoc, apagarDoc, pegarToken, camposParaObjeto } from './firestore-rest.mjs';

export const CAMPOS_NUVEM = [
    'turmas', 'horariosAulas', 'aulas',
    'gradeHoraria', 'gradeHorariaExcecoes', 'tiposHorarioFixo',
    'schoolGrade', 'schoolExceptions',
    'eventos',
    'eventosEscola',
    'registrosEquipeRemovidos',
    'registrosAula', 'avisosMural',
    'configBimestres', 'feriadosEscolares', 'opcoesOcorrenciaRapida',
    'anoLetivoAtivo', 'viradasAno',
    'presencaMinima',
    'configNotasSalaFuturo',
    'controleAgenda',
    'controleRodada', 'controlePente',
    'notasSFEnviadas', 'notasSFCadastradas',
    'avaliacoesGestor',
    'mapeamentos',
    'googleCalendar', 'escolaUF', 'escolaCidade'
];
// Campos que o assistente lê mas não grava (só ids de estudante, credenciais, coisas da gestão).
const SO_LEITURA = ['mapeamentos', 'googleCalendar', 'registrosEquipeRemovidos', 'eventosEscola'];
const SEM_LEITURA = ['googleCalendar']; // tokens do Google Agenda

const DOC = uid => 'app_data/app_data_' + uid;
const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export async function lerCamada(c, uid) {
    const d = (await lerDoc(c.projeto, DOC(uid), c.conta)) || {};
    const o = {};
    CAMPOS_NUVEM.forEach(k => { if (k in d && SEM_LEITURA.indexOf(k) === -1) o[k] = d[k]; });
    return o;
}

async function gravarCampo(c, quem, campo, antes, depois, motivo) {
    if (CAMPOS_NUVEM.indexOf(campo) === -1 || SO_LEITURA.indexOf(campo) !== -1) throw new Error('campo não pode ser alterado: ' + campo);
    const hist = 'h_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const antesTxt = JSON.stringify(antes === undefined ? null : antes);
    await gravarDoc(c.projeto, 'assistentes_historico/' + hist, {
        uid: quem.uid, aut: quem.aut, assistente: quem.nome || '', campo, motivo: motivo || '',
        em: Date.now(), antes: antesTxt.length < 900000 ? antesTxt : null, desfeito: false
    }, c.conta);
    await gravarDoc(c.projeto, DOC(quem.uid), { [campo]: depois }, c.conta);
    return hist;
}

export function acharTurma(turmas, ref) {
    const lista = Array.isArray(turmas) ? turmas : [];
    const r = String(ref == null ? '' : ref).trim();
    let t = lista.find(x => String(x.id) === r);
    if (t) return { turma: t };
    const n = norm(r);
    const candidatas = lista.filter(x => !x.arquivada && (norm(x.nome) === n || norm((x.nome || '') + (x.disciplina || '')) === n));
    if (candidatas.length === 1) return { turma: candidatas[0] };
    const parciais = lista.filter(x => !x.arquivada && (norm(x.nome).indexOf(n) !== -1 || n.indexOf(norm(x.nome)) !== -1) && norm(x.nome));
    if (candidatas.length > 1 || parciais.length > 1) return { ambiguas: (candidatas.length > 1 ? candidatas : parciais).map(x => ({ id: x.id, nome: x.nome, disciplina: x.disciplina || '' })) };
    if (parciais.length === 1) return { turma: parciais[0] };
    return { nenhuma: true, opcoes: lista.filter(x => !x.arquivada).map(x => ({ id: x.id, nome: x.nome, disciplina: x.disciplina || '' })) };
}

// Aulas de um dia (mesma lógica de tarefasRoboSalaFuturo no app.js, sem a parte de estudante).
export function aulasDoDia(d, dia) {
    const dt = new Date(dia + 'T12:00:00Z');
    let ds = dt.getUTCDay();
    if (ds === 6) {
        const sab = (((d.controleAgenda || {}).diasEspeciais || {}).sabados || []).find(x => x && x.data === dia);
        ds = sab ? (parseInt(sab.segue) || 0) : 0;
    }
    const excecao = (d.schoolExceptions || d.gradeHorariaExcecoes || []).find(e => e && e.data === dia);
    if (!excecao && (ds === 0 || ds === 6)) return [];
    const grade = d.schoolGrade || d.gradeHoraria || [];
    const blocos = (excecao ? (excecao.blocos || []) : grade.filter(g => g.diaSemana == ds))
        .slice().sort((a, b) => String(a.inicio || '').localeCompare(String(b.inicio || '')));
    const minhas = d.horariosAulas || [];
    const regs = d.registrosAula || [];
    const out = [];
    blocos.forEach(b => {
        const aula = minhas.find(a => a.id_bloco == b.id && a.tipo === 'aula');
        if (!aula) return;
        const turma = (d.turmas || []).find(t => String(t.id) === String(aula.id_turma));
        if (!turma) return;
        const reg = regs.find(r => r.id_turma == turma.id && r.data === dia);
        out.push({
            idAulaRobo: dia + '_' + b.id + '_' + turma.id,
            inicio: b.inicio || '', fim: b.fim || '',
            turmaId: String(turma.id), turma: turma.nome || '', disciplina: turma.disciplina || '', tipo: turma.tipo || '',
            registro: reg ? reg.conteudo || '' : ''
        });
    });
    return out;
}

export async function salvarRegistroAula(c, quem, args) {
    const d = await lerCamada(c, quem.uid);
    const dia = String(args.dia || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new Error('dia precisa ser AAAA-MM-DD');
    const conteudo = String(args.conteudo || '').trim();
    if (!conteudo) throw new Error('conteúdo vazio');
    const achou = acharTurma(d.turmas, args.turma);
    if (!achou.turma) return { ok: false, turmas: achou.ambiguas || achou.opcoes, erro: achou.ambiguas ? 'Mais de uma turma combina; use o id.' : 'Turma não encontrada.' };
    const t = achou.turma;
    const antes = Array.isArray(d.registrosAula) ? d.registrosAula : [];
    const lista = antes.map(r => Object.assign({}, r));
    const i = lista.findIndex(r => r.id_turma == t.id && r.data === dia);
    let acao;
    if (i !== -1) {
        lista[i].conteudo = args.modo === 'acrescentar' ? (String(lista[i].conteudo || '').trim() + '\n' + conteudo) : conteudo;
        acao = args.modo === 'acrescentar' ? 'acrescentado' : 'substituído';
    } else {
        lista.push({ id: Date.now(), id_turma: t.id, data: dia, conteudo });
        acao = 'criado';
    }
    const hist = await gravarCampo(c, quem, 'registrosAula', antes, lista, 'registro ' + t.nome + ' ' + dia);
    return { ok: true, acao, turma: t.nome, turmaId: t.id, dia, historico: hist };
}

export async function alterarCampo(c, quem, campo, valor, motivo) {
    if (CAMPOS_NUVEM.indexOf(campo) === -1) throw new Error('Campo desconhecido ou pessoal (fica só no aparelho): ' + campo);
    if (SO_LEITURA.indexOf(campo) !== -1) throw new Error('Este campo é só leitura para assistentes: ' + campo);
    if (valor === undefined) throw new Error('falta o valor');
    const atual = (await lerDoc(c.projeto, DOC(quem.uid), c.conta)) || {};
    const hist = await gravarCampo(c, quem, campo, atual[campo], valor, motivo || 'alterar ' + campo);
    return { ok: true, campo, historico: hist };
}

export async function desfazer(c, quem, histId) {
    let alvo = null;
    if (histId) {
        const h = await lerDoc(c.projeto, 'assistentes_historico/' + histId, c.conta);
        if (h && h.uid === quem.uid) alvo = Object.assign({ id: histId }, h);
    } else {
        const token = await pegarToken(c.conta);
        const url = 'https://firestore.googleapis.com/v1/projects/' + c.projeto + '/databases/(default)/documents:runQuery';
        const r = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
            body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'assistentes_historico' }],
                where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: quem.uid } } }, limit: 200 } }) });
        if (!r.ok) throw new Error('consulta falhou: ' + r.status);
        const docs = (await r.json()).filter(l => l.document).map(l => Object.assign({ id: String(l.document.name).split('/').pop() }, camposParaObjeto(l.document.fields || {})));
        alvo = docs.filter(h => !h.desfeito).sort((a, b) => Number(b.em) - Number(a.em))[0] || null;
    }
    if (!alvo) return { ok: false, erro: 'Nada para desfazer.' };
    if (alvo.desfeito) return { ok: false, erro: 'Essa alteração já foi desfeita.' };
    if (alvo.antes == null) return { ok: false, erro: 'O valor anterior era grande demais para guardar; não dá para desfazer.' };
    const antes = JSON.parse(alvo.antes);
    if (antes === null) {
        const token = await pegarToken(c.conta);
        await fetch('https://firestore.googleapis.com/v1/projects/' + c.projeto + '/databases/(default)/documents/' + DOC(quem.uid) +
            '?updateMask.fieldPaths=' + encodeURIComponent(alvo.campo), { method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: '{"fields":{}}' });
    } else {
        await gravarDoc(c.projeto, DOC(quem.uid), { [alvo.campo]: antes }, c.conta);
    }
    await gravarDoc(c.projeto, 'assistentes_historico/' + alvo.id, { desfeito: true }, c.conta);
    return { ok: true, campo: alvo.campo, motivo: alvo.motivo || '', em: new Date(Number(alvo.em)).toISOString() };
}

// Robô: marcar uma parte de uma aula como "refazer" (v:false) ou "já lançada" (v:true). A
// marca mais nova vale (RoboSalaFuturo.mesclarFeitos), e o aparelho lança de novo no próximo
// alarme, se a aula estiver na lista dele (hoje ou dias que ele recebeu).
export async function marcarRobo(c, quem, aulaId, parte, lancada) {
    if (!/^\d{4}-\d{2}-\d{2}_[A-Za-z0-9._-]+$/.test(String(aulaId || ''))) throw new Error('id de aula inválido');
    if (['chamada', 'registro'].indexOf(parte) === -1) throw new Error('parte precisa ser chamada ou registro');
    const token = await pegarToken(c.conta);
    const cam = '`feitos`.`' + String(aulaId).replace(/`/g, '') + '`.`' + parte + '`';
    const marca = { mapValue: { fields: {
        v: { booleanValue: !!lancada },
        em: { integerValue: String(Date.now()) },
        por: { stringValue: 'Assistente ' + (quem.nome || '') } } } };
    const aula = { mapValue: { fields: { [parte]: marca } } };
    const corpo = { fields: { feitos: { mapValue: { fields: { [aulaId]: aula } } } } };
    const r = await fetch('https://firestore.googleapis.com/v1/projects/' + c.projeto + '/databases/(default)/documents/system/robo_sync_' + quem.uid +
        '?updateMask.fieldPaths=' + encodeURIComponent(cam), { method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    if (!r.ok) throw new Error('não gravou: ' + r.status);
    return { ok: true, aulaId, parte, marca: lancada ? 'já lançada' : 'refazer' };
}

export { apagarDoc };
