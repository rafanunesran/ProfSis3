// tutoria_lote.js — "⚡ Preencher em lote" na tela Tutoria (visão do professor).
//
// Cria, de uma vez e para datas passadas, os registros de tutoria (data.encontros) que faltam:
//  - COLETIVOS: as datas vêm dos registros do sistema (tlDiasColetivos): coletivas lançadas por
//    qualquer tutor, o mesmo tema lançado para 3+ estudantes no mesmo dia, as minhas coletivas e
//    a agenda ("tutoria coletiva" em compromisso/evento). O registro vai para todos os tutorados
//    sem registro no dia e o texto parte do que foi escrito nesses registros.
//  - INDIVIDUAIS: nos outros dias de tutoria da grade (e nos agendamentos que já existiam),
//    atendendo primeiro quem tem menos registros.
//  - FALTAS: quem faltou na escola naquele dia (chamada própria ou dos colegas) fica marcado
//    como ausente e recebe um registro de ausência, não o conteúdo.
//  - O texto é escrito pela IA com as ocorrências e as faltas de cada tutorado no período.
//    Para a IA os nomes viram [ESTUDANTE] / "um colega"; o nome nunca sai do aparelho. Sem IA,
//    ficam textos prontos (que também usam as ocorrências).
// Tudo aparece numa lista editável antes de salvar, e cada lote pode ser desfeito.

const TL_TEMAS_PADRAO = [
    { tema: 'Acolhimento e combinados da tutoria',
      col: 'Encontro coletivo de acolhimento. Retomamos o papel da tutoria, os combinados do grupo e como procurar o tutor quando precisarem de ajuda.',
      ind: 'Conversa individual sobre como o(a) estudante está se sentindo na escola. Retomamos os combinados da tutoria e os canais para pedir ajuda.' },
    { tema: 'Projeto de vida e metas',
      col: 'Encontro coletivo sobre projeto de vida: cada estudante revisou seus sonhos e metas e pensou em um passo concreto para o bimestre.',
      ind: 'Revisamos o projeto de vida do(a) estudante e combinamos uma meta concreta para as próximas semanas.' },
    { tema: 'Rotina e organização dos estudos',
      col: 'Encontro coletivo sobre organização da rotina de estudos: uso da agenda, prazos das atividades e tempo de estudo em casa.',
      ind: 'Conversamos sobre a rotina de estudos do(a) estudante, entregas pendentes e organização do tempo.' },
    { tema: 'Acompanhamento do desempenho',
      col: 'Encontro coletivo de acompanhamento do bimestre: os estudantes olharam suas notas e frequência e listaram o que precisam recuperar.',
      ind: 'Acompanhamos notas e atividades do(a) estudante e combinamos o que precisa ser recuperado ou entregue.' },
    { tema: 'Frequência e pontualidade',
      col: 'Encontro coletivo sobre a importância da frequência e da pontualidade e sobre o que fazer quando precisar faltar.',
      ind: 'Conversamos sobre a frequência do(a) estudante, os motivos das faltas e combinados para melhorar.' },
    { tema: 'Convivência e respeito',
      col: 'Encontro coletivo sobre convivência, respeito às diferenças e resolução de conflitos na escola.',
      ind: 'Conversamos sobre a convivência do(a) estudante com colegas e professores e sobre formas de resolver conflitos.' },
    { tema: 'Autoconhecimento e emoções',
      col: 'Encontro coletivo sobre autoconhecimento e emoções: os estudantes refletiram sobre como lidam com ansiedade e frustração.',
      ind: 'Conversa sobre como o(a) estudante tem lidado com as emoções e com a pressão das atividades.' },
    { tema: 'Preparação para as avaliações',
      col: 'Encontro coletivo de preparação para as avaliações: estratégias de estudo, revisão e cuidado com o descanso.',
      ind: 'Organizamos com o(a) estudante um plano de estudo para as próximas avaliações.' },
    { tema: 'Protagonismo, clubes e eletivas',
      col: 'Encontro coletivo sobre protagonismo: participação nos clubes, eletivas e ações da escola.',
      ind: 'Conversamos sobre a participação do(a) estudante em clubes, eletivas e atividades da escola.' },
    { tema: 'Autoavaliação do bimestre',
      col: 'Encontro coletivo de autoavaliação: o que deu certo no bimestre, o que precisa melhorar e as metas para o próximo.',
      ind: 'Autoavaliação com o(a) estudante: avanços do bimestre, dificuldades e metas para o próximo período.' }
];

const TL_DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
let _tl = null; // estado da janela: { de, ate, tutorados, itens, fontes, ... }

function tlEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function tlDiaSemana(ymd) { return new Date(ymd + 'T12:00:00Z').getUTCDay(); }
function tlSomaDias(ymd, n) { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function tlDataCurta(ymd) { const [a, m, d] = String(ymd).split('-'); return `${TL_DIAS[tlDiaSemana(ymd)]} ${d}/${m}`; }
function tlDataBr(ymd) { const [a, m, d] = String(ymd).split('-'); return `${d}/${m}/${a}`; }

// ---------------------------------------------------------------------------------------
// Partes "puras" (sem tela) — testadas em testes/teste-tutoria-lote.js
// ---------------------------------------------------------------------------------------

// Dias de tutoria do período: dia da semana marcado e dia letivo (sem feriado/férias).
function tlDatasDoPeriodo(de, ate, diasSemana, calCtx) {
    const lista = [];
    if (!de || !ate || de > ate) return lista;
    const dias = new Set((diasSemana || []).map(Number));
    for (let d = de; d <= ate; d = tlSomaDias(d, 1)) {
        const ds = tlDiaSemana(d);
        if (ds === 0 || ds === 6 || !dias.has(ds)) continue;
        if (calCtx && typeof CalendarioEscolar !== 'undefined') {
            const temBimestre = calCtx.configBimestres && calCtx.configBimestres.length;
            if (temBimestre ? !CalendarioEscolar.estaEmPeriodoLetivo(d, calCtx) : CalendarioEscolar.ehFeriado(d, calCtx)) continue;
        }
        lista.push(d);
    }
    return lista;
}

// Horários de atendimento individual do período: um por bloco de tutoria da grade naquele dia da
// semana (ex.: 3 dias x 2 horários = 6 atendimentos por semana, 1 estudante por horário). Dia com
// exceção de grade usa os blocos de tutoria da exceção. Sem grade, `porDiaSemGrade` por dia marcado.
function tlHorariosDoPeriodo(de, ate, diasSemana, calCtx, blocosTutoria, excecoes, porDiaSemGrade) {
    const blocos = blocosTutoria || [];
    const exc = {};
    (excecoes || []).forEach(e => { if (e && e.data) exc[e.data] = e; });
    const usarGrade = blocos.length > 0;
    const slots = [];
    tlDatasDoPeriodo(de, ate, [1, 2, 3, 4, 5], calCtx).forEach(d => {
        const ds = tlDiaSemana(d);
        if ((diasSemana || []).map(Number).indexOf(ds) === -1) return;
        let doDia;
        if (exc[d]) doDia = (exc[d].blocos || []).filter(b => b && b.tipo === 'tutoria').map(b => b.inicio || '');
        else if (usarGrade) doDia = blocos.filter(b => Number(b.diaSemana) === ds).map(b => b.inicio || '');
        else doDia = Array.from({ length: Math.max(1, parseInt(porDiaSemGrade, 10) || 1) }, () => '');
        doDia.sort().forEach(h => slots.push({ data: d, inicio: h }));
    });
    return slots;
}

// A tutoria coletiva é UM dia por mês: se os registros apontarem mais de um dia no mesmo mês, fica
// o mais forte (mais tutores, depois mais registros; no empate, o primeiro).
function tlUmaColetivaPorMes(coletivas) {
    const melhor = {};
    const nota = (c) => (c.tutores || 0) * 1000 + (c.registros || []).length * 10 + (c.fontes || []).length;
    Object.keys(coletivas || {}).sort().forEach(d => {
        const mes = d.slice(0, 7);
        if (!melhor[mes] || nota(coletivas[d]) > nota(coletivas[melhor[mes]])) melhor[mes] = d;
    });
    const saida = {};
    Object.values(melhor).sort().forEach(d => { saida[d] = coletivas[d]; });
    return saida;
}

// Mínimo de estudantes com o MESMO tema no MESMO dia, pelo mesmo tutor, para entender que foi
// um encontro coletivo lançado um a um (antes do botão "Tutoria Coletiva", ou sem usá-lo).
const TL_MIN_MESMO_TEMA = 3;
const TL_RE_COLETIVA = /tutoria[s]?\s+(coletiva|em\s+grupo|geral|com\s+todos)|(coletiva|encontro\s+coletivo)\s+(de|da|das)\s+tutoria/i;

// Dias de tutoria coletiva segundo os registros do sistema:
//  1. histórico de tutoria da escola: o que os outros tutores marcaram como coletiva;
//  2. o mesmo histórico: um tutor lançou o mesmo tema no mesmo dia para 3+ estudantes;
//  3. os meus próprios encontros (coletiva marcada, ou mesmo tema para 3+ tutorados no dia);
//  4. agenda: compromissos/eventos (meus, da equipe e da gestão) que falam de "tutoria coletiva".
// Devolve { 'AAAA-MM-DD': { tutores, registros:[{tema,resumo}], fontes:[texto] } }.
function tlDiasColetivos(o) {
    const de = o.de, ate = o.ate, meuUid = String(o.meuUid == null ? '' : o.meuUid);
    const dentro = (d) => d && d >= de && d <= ate;
    const norm = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const porDia = {};
    const dia = (d) => porDia[d] || (porDia[d] = { autores: new Set(), registros: [], fontes: new Set() });
    const addReg = (d, tema, resumo, peso) => {
        const chave = norm(tema) + '|' + norm(resumo);
        const ja = d.registros.find(r => r.chave === chave);
        if (ja) ja.vezes += peso || 1; else d.registros.push({ chave, tema: tema || '', resumo: resumo || '', vezes: peso || 1 });
    };

    // Agrupa por autor + dia + tema para achar coletivas lançadas uma a uma.
    const grupos = {};
    (o.historico || []).forEach(h => {
        if (!h || !dentro(h.data)) return;
        const autor = String(h.autorUid);
        if (autor === meuUid) return; // os meus vêm de data.encontros (mais novos)
        if (h.coletiva) {
            const d = dia(h.data); d.autores.add(autor); d.fontes.add('coletiva lançada por tutores da escola');
            addReg(d, h.tema, h.resumo);
            return;
        }
        if (!norm(h.tema)) return;
        const k = autor + '|' + h.data + '|' + norm(h.tema);
        const g = grupos[k] || (grupos[k] = { autor, data: h.data, tema: h.tema, resumo: h.resumo, alunos: new Set() });
        g.alunos.add(String(h.id_estudante_origem));
    });
    Object.values(grupos).forEach(g => {
        if (g.alunos.size < TL_MIN_MESMO_TEMA) return;
        const d = dia(g.data); d.autores.add(g.autor); d.fontes.add('mesmo tema lançado para vários estudantes por um tutor');
        addReg(d, g.tema, g.resumo, g.alunos.size);
    });

    // Meus encontros.
    const meus = {};
    (o.meusEncontros || []).forEach(e => {
        if (!e || !dentro(e.data) || e.faltou) return;
        if (e.coletiva) { const d = dia(e.data); d.fontes.add('sua tutoria coletiva'); addReg(d, e.tema, e.resumo); return; }
        if (!norm(e.tema)) return;
        const k = e.data + '|' + norm(e.tema);
        const g = meus[k] || (meus[k] = { data: e.data, tema: e.tema, resumo: e.resumo, alunos: new Set() });
        g.alunos.add(String(e.tutoradoId));
    });
    Object.values(meus).forEach(g => {
        if (g.alunos.size < TL_MIN_MESMO_TEMA) return;
        const d = dia(g.data); d.fontes.add('sua tutoria com o mesmo tema para vários tutorados'); addReg(d, g.tema, g.resumo, g.alunos.size);
    });

    // Agenda (compromissos, eventos da gestão, compromissos que colegas compartilharam).
    (o.compromissos || []).forEach(c => {
        if (!c || !dentro(c.data)) return;
        const texto = (c.titulo || '') + ' ' + (c.descricao || '');
        if (!TL_RE_COLETIVA.test(texto)) return;
        const d = dia(c.data); d.fontes.add('agenda: "' + String(c.titulo || 'Tutoria coletiva').trim() + '"');
        d.agenda = d.agenda || { tema: String(c.titulo || '').trim(), resumo: String(c.descricao || '').trim() };
    });

    const saida = {};
    Object.keys(porDia).sort().forEach(k => {
        const d = porDia[k];
        let registros = d.registros.slice().sort((a, b) => b.vezes - a.vezes).map(r => ({ tema: r.tema, resumo: r.resumo }));
        if (!registros.length && d.agenda && d.agenda.resumo) registros = [{ tema: d.agenda.tema.replace(TL_RE_COLETIVA, '').replace(/^[\s:–-]+|[\s:–-]+$/g, '') || 'Tutoria coletiva', resumo: d.agenda.resumo }];
        saida[k] = { tutores: d.autores.size, registros, fontes: Array.from(d.fontes) };
    });
    return saida;
}

// Mantido para quem chamava pelo nome antigo (só o histórico da escola).
function tlColetivasDaEscola(historico, meuUid, de, ate) {
    return tlDiasColetivos({ historico, meuUid, de, ate });
}

// Faltou na escola no dia? Falta em alguma chamada (minha ou de colega) e nenhuma presença.
// fontes: { presencas (minhas), contribuicoes: [{dados:{faltas,chamadas}}], masterDe: {idEst: idTurmaEscola} }
function tlFaltouNoDia(idEst, dia, fontes) {
    if (idEst == null || idEst === '') return false;
    const id = String(idEst);
    let falta = false, presente = false;
    ((fontes && fontes.presencas) || []).forEach(p => {
        if (!p || p.data !== dia || String(p.id_estudante) !== id) return;
        if (p.status === 'falta') falta = true; else presente = true;
    });
    const master = fontes && fontes.masterDe ? fontes.masterDe[id] : undefined;
    ((fontes && fontes.contribuicoes) || []).forEach(c => {
        const d = (c && c.dados) || {};
        const faltou = (((d.faltas || {})[dia]) || []).some(x => String(x) === id);
        if (faltou) { falta = true; return; }
        if (master != null && (((d.chamadas || {})[String(master)]) || []).indexOf(dia) !== -1) presente = true;
    });
    return falta && !presente;
}

// Ocorrências do estudante no período, sem repetir (a mesma pode vir de mim e do recorte da escola).
function tlOcorrenciasDoEstudante(idEst, de, ate, listas) {
    const id = String(idEst);
    const vistas = new Set();
    const saida = [];
    (listas || []).forEach(lista => (lista || []).forEach(o => {
        if (!o || !o.data || o.data < de || o.data > ate) return;
        const ids = (o.ids_estudantes || (o.id_estudante != null ? [o.id_estudante] : [])).map(String);
        if (ids.indexOf(id) === -1) return;
        const chave = o.data + '|' + String(o.relato || '').trim().slice(0, 60);
        if (vistas.has(chave)) return;
        vistas.add(chave);
        saida.push({ data: o.data, tipo: o.tipo || '', relato: o.relato || '', devolutiva: o.devolutiva || '', outros: Math.max(0, ids.length - 1) });
    }));
    return saida.sort((a, b) => a.data.localeCompare(b.data));
}

// Monta a lista de encontros a criar.
// opts: { datasColetivas:{dia:{...}}, horariosIndividuais:[{data,inicio}], tutorados:[t], encontros (existentes),
//         agendamentos, usarAgendamentos, de, ate, faltou(t, dia) }
function tlMontarPlano(opts) {
    const tutorados = opts.tutorados || [];
    const ja = new Set((opts.encontros || []).map(e => String(e.tutoradoId) + '|' + e.data));
    const temRegistro = (t, dia) => ja.has(String(t.id) + '|' + dia);
    const conta = {};
    tutorados.forEach(t => { conta[t.id] = (opts.encontros || []).filter(e => e.tutoradoId == t.id).length; });
    const faltou = opts.faltou || (() => false);
    const itens = [];
    const coletivas = opts.datasColetivas || {};

    Object.keys(coletivas).sort().forEach(dia => {
        const alvo = tutorados.filter(t => !temRegistro(t, dia));
        if (!alvo.length) return;
        alvo.forEach(t => { conta[t.id]++; });
        itens.push({ data: dia, tipo: 'coletivo', tutoradoIds: alvo.map(t => t.id),
                     faltas: alvo.filter(t => faltou(t, dia)).map(t => t.id), referencia: coletivas[dia], incluir: true, tema: '', resumo: '' });
    });

    const ordemNome = (a, b) => String(a.nome_estudante || '').localeCompare(String(b.nome_estudante || ''), 'pt-BR');
    const novoIndividual = (t, dia, horario) => {
        conta[t.id]++;
        itens.push({ data: dia, tipo: 'individual', tutoradoIds: [t.id], faltas: faltou(t, dia) ? [t.id] : [], incluir: true, tema: '', resumo: '', horario: horario || '' });
    };
    // Quem não tem NENHUM atendimento individual no período (nem já registrado, nem no plano).
    const temIndividual = (t) => (opts.encontros || []).some(e => e.tutoradoId == t.id && !e.coletiva && e.data >= (opts.de || '') && e.data <= (opts.ate || '9999'))
        || itens.some(i => i.tipo === 'individual' && i.tutoradoIds[0] == t.id);
    function tlCobrirQuemFaltou(livres, motivo) {
        const usados = new Set(itens.filter(i => i.tipo === 'individual').map(i => i.data + '|' + (i.horario || '')));
        const vagas = (livres || []).filter(h => !usados.has(h.data + '|' + (h.inicio || '')))
            .sort((a, b) => a.data.localeCompare(b.data) || String(a.inicio || '').localeCompare(String(b.inicio || '')));
        tutorados.filter(t => !temIndividual(t)).sort(ordemNome).forEach(t => {
            const i = vagas.findIndex(h => !temRegistro(t, h.data) && !itens.some(x => x.data === h.data && x.tipo === 'individual' && x.tutoradoIds[0] == t.id));
            if (i === -1) return;
            const h = vagas.splice(i, 1)[0];
            novoIndividual(t, h.data, h.inicio);
            if (motivo) itens[itens.length - 1].extra = motivo;
        });
        opts.semIndividual = tutorados.filter(t => !temIndividual(t)).map(t => t.nome_estudante);
    }
    const ordenar = () => itens.sort((a, b) => a.data.localeCompare(b.data) || (a.tipo === 'coletivo' ? -1 : 1) || String(a.horario || '').localeCompare(String(b.horario || '')));

    // COM AGENDAMENTO no período: os individuais seguem a agenda (pedido do professor) — o mesmo
    // dia e o mesmo tutorado de cada agendamento; janela livre não vira registro; dia de coletiva
    // não tem individual. Sem nenhum agendamento no período, usa os horários da grade.
    const naAgenda = (opts.agendamentos || []).filter(a => a && a.data && (!opts.de || a.data >= opts.de) && (!opts.ate || a.data <= opts.ate));
    if (opts.usarAgendamentos && naAgenda.length) {
        naAgenda.filter(a => a.tutoradoId != null && a.tutoradoId !== '' && !coletivas[a.data])
            .sort((a, b) => a.data.localeCompare(b.data) || String(a.inicio || '').localeCompare(String(b.inicio || '')))
            .forEach(a => {
                const t = tutorados.find(x => x.id == a.tutoradoId);
                if (!t || temRegistro(t, a.data)) return;
                if (itens.some(i => i.tipo === 'individual' && i.data === a.data && i.tutoradoIds[0] == t.id)) return;
                novoIndividual(t, a.data, a.inicio);
            });
        opts.seguiuAgenda = true;
        // Tutorado que a agenda deixou sem atendimento individual no período entra numa janela livre
        // da agenda ou num horário de tutoria da grade que ninguém ocupou (1 estudante por horário).
        const ocupados = new Set(naAgenda.filter(a => a.tutoradoId != null && a.tutoradoId !== '').map(a => a.data + '|' + (a.inicio || '')));
        const livres = naAgenda.filter(a => (a.tutoradoId == null || a.tutoradoId === '') && !coletivas[a.data]).map(a => ({ data: a.data, inicio: a.inicio || '' }))
            .concat((opts.horariosIndividuais || []).filter(h => !coletivas[h.data] && !ocupados.has(h.data + '|' + (h.inicio || ''))));
        tlCobrirQuemFaltou(livres, 'fora da agenda');
        return ordenar();
    }

    // Um estudante por horário, primeiro quem tem menos registros (como o agendamento automático).
    (opts.horariosIndividuais || []).filter(h => !coletivas[h.data])
        .sort((a, b) => a.data.localeCompare(b.data) || String(a.inicio).localeCompare(String(b.inicio)))
        .forEach(h => {
            const t = tutorados.filter(x => !temRegistro(x, h.data) && !itens.some(i => i.data === h.data && i.tutoradoIds[0] == x.id))
                .sort((a, b) => (conta[a.id] - conta[b.id]) || ordemNome(a, b))[0];
            if (t) novoIndividual(t, h.data, h.inicio);
        });
    tlCobrirQuemFaltou([], '');
    return ordenar();

}

// Textos prontos (sem IA): coletivo usa o que os colegas escreveram; individual usa as ocorrências.
function tlTextosPadrao(itens, contexto) {
    let k = 0;
    const usados = {};
    (itens || []).forEach(item => {
        if (item.tipo === 'coletivo') {
            const ref = item.referencia && item.referencia.registros && item.referencia.registros[0];
            if (ref && ref.tema) {
                item.tema = ref.tema;
                item.resumo = (contexto && contexto.anon ? contexto.anon(ref.resumo || '') : (ref.resumo || '')).replace(/\[COLEGA\]/g, 'um dos estudantes');
                if (!item.resumo) item.resumo = `Encontro coletivo com os tutorados sobre ${ref.tema.toLowerCase()}.`;
            } else {
                const p = TL_TEMAS_PADRAO[k++ % TL_TEMAS_PADRAO.length];
                item.tema = p.tema; item.resumo = p.col;
            }
            return;
        }
        const tid = item.tutoradoIds[0];
        const ocs = (contexto && contexto.ocorrenciasDe) ? contexto.ocorrenciasDe(tid, item.data) : [];
        if (ocs.length) {
            const o = ocs[ocs.length - 1];
            item.tema = 'Convivência e conduta';
            item.resumo = `Conversa individual sobre a ocorrência de ${tlDataBr(o.data).slice(0, 5)}${o.tipo ? ' (' + o.tipo + ')' : ''}. O(a) estudante refletiu sobre o ocorrido e combinamos atitudes para evitar que se repita.`;
            return;
        }
        const n = (usados[tid] = (usados[tid] || 0) + 1);
        const p = TL_TEMAS_PADRAO[(String(tid).length + n * 3 + k) % TL_TEMAS_PADRAO.length];
        item.tema = p.tema; item.resumo = p.ind;
    });
    tlConcordarItens(itens, contexto);
    return itens;
}

// Texto do registro de quem faltou.
function tlTextoFalta(item) {
    if (item.tipo === 'coletivo') return `Estudante ausente (falta registrada na escola) no encontro coletivo sobre "${item.tema}". O conteúdo será retomado no próximo atendimento.`;
    return 'Estudante não compareceu ao atendimento individual (falta registrada na escola neste dia). Atendimento a remarcar.';
}

// Registros que serão gravados (um por tutorado).
function tlRegistrosDoPlano(itens, loteId, idsExistentes) {
    const usados = new Set((idsExistentes || []).map(String));
    let base = Date.now();
    const proximoId = () => { while (usados.has(String(base))) base++; usados.add(String(base)); return base++; };
    const regs = [];
    (itens || []).filter(i => i.incluir).forEach(item => {
        item.tutoradoIds.forEach(tid => {
            const faltou = (item.faltas || []).some(f => f == tid);
            regs.push({
                id: proximoId(), tutoradoId: tid, data: item.data,
                tema: faltou ? (item.tipo === 'coletivo' ? item.tema : 'Ausência no atendimento') : item.tema,
                resumo: faltou ? tlTextoFalta(item) : item.resumo,
                coletiva: item.tipo === 'coletivo',
                faltou: faltou || undefined,
                lote: loteId
            });
        });
    });
    regs.forEach(r => { if (r.faltou === undefined) delete r.faltou; });
    return regs;
}

// Anonimizador: nomes de estudantes viram [COLEGA] (a IA não escreve nomes; no texto pronto vira
// "um dos estudantes", sem marca de gênero).
function tlCriarAnonimizador(nomes) {
    const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lista = [];
    (nomes || []).forEach(n => {
        const nome = String(n || '').trim();
        if (!nome) return;
        lista.push(nome);
        const p = nome.split(/\s+/);
        if (p[0] && p[0].length >= 3) lista.push(p[0]);
        if (p.length > 1 && p[p.length - 1].length >= 4) lista.push(p[p.length - 1]);
    });
    const unicos = Array.from(new Set(lista)).sort((a, b) => b.length - a.length);
    const regras = unicos.map(n => new RegExp('(^|[^\\p{L}])' + esc(n) + '(?![\\p{L}])', 'giu'));
    return (texto) => regras.reduce((t, re) => t.replace(re, (m, antes) => antes + '[COLEGA]'), String(texto || ''));
}

function tlMontarPrompt(itens, ctx) {
    const linhas = itens.map((item, n) => {
        if (item.tipo === 'coletivo') {
            const refs = ((item.referencia && item.referencia.registros) || []).slice(0, 3)
                .map(r => `"${ctx.anon(r.tema)}": ${ctx.anon(r.resumo).slice(0, 400)}`).join(' | ');
            return `#${n} | ${tlDataBr(item.data)} | COLETIVO (para todos os tutorados) | o que outros tutores da escola registraram neste dia: ${refs || '(nada)'}`;
        }
        const tid = item.tutoradoIds[0];
        const info = ctx.perfil(tid, item.data);
        const g = ctx.generoDe ? ctx.generoDe(tid) : '';
        const gen = g === 'f' ? 'FEMININO' : (g === 'm' ? 'MASCULINO' : 'INCERTO');
        return `#${n} | ${tlDataBr(item.data)} | INDIVIDUAL com ${info.rotulo} (gênero ${gen}) | ${info.texto}`;
    });
    return `Você é professor(a) tutor(a) de uma escola estadual de São Paulo (Programa de Ensino Integral / tutoria) e precisa registrar os encontros de tutoria já realizados.

Escreva o TEMA e o RESUMO de cada encontro abaixo, como o tutor anotaria no registro de tutoria.

Regras:
- COLETIVO: use como base o que os outros tutores registraram naquele dia (o tema da escola foi o mesmo). Reescreva com suas palavras, para o grupo de tutorados, sem citar estudantes.
- INDIVIDUAL: personalize com as informações do estudante (ocorrências, faltas, projeto de vida). Se houver ocorrência recente, trate dela com cuidado (reflexão, combinados, apoio), sem expor colegas. Se não houver nada, escolha um tema comum de tutoria (projeto de vida, rotina de estudos, desempenho, frequência, emoções) e varie entre os encontros do mesmo estudante.
- Não invente fatos concretos que não estejam nos dados (notas, diagnósticos, conversas com família). Pode descrever o que foi conversado e combinado de forma plausível.
- Nunca escreva nomes. Os rótulos E1, E2... e [COLEGA] (outro estudante) são só para você.
- Gênero (INDIVIDUAL): FEMININO → "a estudante", "ela", tudo concordando no feminino; MASCULINO → "o estudante", "ele", no masculino. INCERTO → escreva sem marcar gênero: use [ESTUDANTE] onde iria o nome (vira o primeiro nome) ou frases sem artigo/adjetivo de gênero ("conversamos sobre a rotina de estudos", "combinamos metas", "demonstrou interesse"). Evite "a pessoa estudante" e linguagem que soe artificial.
- NUNCA use formas como "o(a)", "do(a)", "ele(a)", "aluno/a", "dedicado(a)", "@", "x" ou "e" neutro (todes). Elas deixam o texto genérico.
- COLETIVO fala do grupo ("o grupo", "a turma", "os tutorados").
- Tema curto (até 6 palavras). Resumo com 2 ou 3 frases, linguagem simples e profissional, no passado.

Encontros:
${linhas.join('\n')}

Retorne APENAS um JSON válido, sem markdown: {"itens":[{"n":0,"tema":"...","resumo":"..."}]}`;
}

function tlAplicarRespostaIA(itens, resposta, ctx) {
    const lista = (resposta && Array.isArray(resposta.itens)) ? resposta.itens : (Array.isArray(resposta) ? resposta : []);
    let aplicados = 0;
    lista.forEach((r, i) => {
        const n = (r && r.n != null) ? parseInt(r.n, 10) : i;
        const item = itens[n];
        if (!item || !r) return;
        const tema = String(r.tema || '').replace(/\s+/g, ' ').trim();
        const resumo = String(r.resumo || '').replace(/\s+/g, ' ').trim();
        if (!tema || !resumo) return;
        const quem = tlQuemEscrever(item, ctx);
        const troca = (t) => t.replace(/\[\s*ESTUDANTE\s*\]/gi, quem).replace(/\[\s*COLEGA\s*\]/gi, 'um dos estudantes')
            .replace(/(^|[.!?]\s+)(a|o) estudante/g, (m, a, b) => a + b.toUpperCase() + ' estudante');
        item.tema = troca(tema);
        item.resumo = troca(resumo);
        item.porIA = true;
        aplicados++;
    });
    tlConcordarItens(itens, ctx);
    return aplicados;
}

// ---------------------------------------------------------------------------------------
// Gênero: "o(a) estudante" deixa o texto genérico. Pelo nome (ou pelo sexo do Anexo, ou pelo que
// o professor escolheu no cartão) o texto concorda; sem certeza, fica sem marca de gênero.
// Funções de genero_texto.js.
// ---------------------------------------------------------------------------------------
function tlGeneroDoTutorado(t) {
    if (!t) return '';
    if (t.genero === 'f' || t.genero === 'm') return t.genero;
    if (t.genero === 'n') return '';
    const anexo = (Array.isArray(t.anexosIV) ? t.anexosIV : []).find(a => a && a.dadosBasicos && /^[FM]$/.test(a.dadosBasicos.sexo || ''));
    if (anexo) return anexo.dadosBasicos.sexo === 'F' ? 'f' : 'm';
    return typeof generoPeloNome === 'function' ? generoPeloNome(t.nome_estudante) : '';
}
// Carimbo de alteração: sem ele, na junção entre aparelhos (unirCamadaPessoal) cada aparelho
// fica com a própria cópia e o texto revisado não chega no outro.
function tlCarimbar(r) {
    if (typeof carimbarRegistro === 'function') return carimbarRegistro(r);
    if (r && typeof r === 'object') r.atualizadoEm = new Date().toISOString();
    return r;
}
function tlTutoradoPorId(tid) {
    return (data.tutorados || []).find(x => x.id == tid) || null;
}
function tlGeneroDe(ctx, tid) {
    if (ctx && typeof ctx.generoDe === 'function') return ctx.generoDe(tid);
    return tlGeneroDoTutorado(tlTutoradoPorId(tid));
}
function tlPrimeiroNomeDe(ctx, tid) {
    if (ctx && typeof ctx.primeiroNomeDe === 'function') return ctx.primeiroNomeDe(tid);
    const t = tlTutoradoPorId(tid);
    return t && typeof primeiroNomeBonito === 'function' ? primeiroNomeBonito(t.nome_estudante) : '';
}
function tlQuemEscrever(item, ctx) {
    if (!item || item.tipo === 'coletivo') return 'cada estudante';
    const tid = item.tutoradoIds[0];
    const g = tlGeneroDe(ctx, tid);
    return g === 'f' ? 'a estudante' : (g === 'm' ? 'o estudante' : (tlPrimeiroNomeDe(ctx, tid) || 'estudante'));
}
// Troca as marcas o(a), do(a), ele(a)... pela forma certa. Devolve os itens que ainda têm marca
// (gênero incerto): esses vão para a revisão da IA.
function tlConcordarItens(itens, ctx) {
    if (typeof concordarGenero !== 'function') return [];
    const pendentes = [];
    (itens || []).forEach(item => {
        const col = item.tipo === 'coletivo';
        const tid = item.tutoradoIds && item.tutoradoIds[0];
        const g = col ? '' : tlGeneroDe(ctx, tid);
        const nome = col ? '' : tlPrimeiroNomeDe(ctx, tid);
        item.tema = concordarGenero(item.tema, g, nome);
        item.resumo = concordarGenero(item.resumo, g, nome);
        if (temMarcaGenero(item.tema) || temMarcaGenero(item.resumo)) pendentes.push(item);
    });
    return pendentes;
}

// Pedido de revisão: reescrever só a concordância de gênero (sem mudar o conteúdo).
// lista: [{ tema, resumo, genero:'f'|'m'|'', coletivo, nomes:[...] }]. Os nomes viram [N0], [N1]...
function tlMontarPromptRevisao(lista) {
    const linhas = lista.map((r, n) => {
        const gen = r.coletivo ? 'GRUPO (coletivo)' : (r.genero === 'f' ? 'FEMININO' : (r.genero === 'm' ? 'MASCULINO' : 'INCERTO'));
        return `#${n} | gênero: ${gen} | TEMA: ${r.temaMasc} | RESUMO: ${r.resumoMasc}`;
    });
    return `Revise registros de tutoria de uma escola. Ajuste APENAS a concordância de gênero; não mude o conteúdo, os fatos nem o tamanho.

Regras:
- Tire todas as formas como "o(a)", "do(a)", "ele(a)", "um(a)", "aluno/a", "dedicado(a)", "@". Elas deixam o texto genérico.
- FEMININO: "a estudante", "ela", "dedicada"... MASCULINO: "o estudante", "ele", "dedicado"...
- INCERTO: reescreva sem marcar gênero, de forma natural: use [ESTUDANTE] onde caberia o nome, ou frases sem artigo/adjetivo de gênero ("conversamos sobre...", "demonstrou interesse", "combinamos metas"). Nada de "e" neutro, "x", "@" ou "a pessoa estudante".
- GRUPO: fale do grupo ("o grupo", "a turma", "os tutorados").
- Marcas [N0], [N1]... são nomes: mantenha exatamente como estão.
- Se o texto já estiver certo, devolva igual.

Registros:
${linhas.join('\n')}

Retorne APENAS um JSON válido, sem markdown: {"itens":[{"n":0,"tema":"...","resumo":"..."}]}`;
}

// Revisa pela IA (em partes de 25). Muda tema/resumo de cada registro da lista. Devolve quantos voltaram.
async function tlRevisarGeneroIA(lista, aoAvancar) {
    if (!lista.length || typeof chamarIAEstruturada !== 'function') return 0;
    let feitos = 0;
    for (let i = 0; i < lista.length; i += 25) {
        const parte = lista.slice(i, i + 25);
        parte.forEach(r => {
            const nomes = [];
            r.temaMasc = mascararNomes(r.tema, r.nomes, nomes).texto;
            r.resumoMasc = mascararNomes(r.resumo, r.nomes, nomes).texto;
            r.nomesAchados = nomes;
        });
        if (aoAvancar) aoAvancar(Math.min(i + 25, lista.length), lista.length);
        const resp = await chamarIAEstruturada(tlMontarPromptRevisao(parte), null);
        const volta = (resp && Array.isArray(resp.itens)) ? resp.itens : (Array.isArray(resp) ? resp : []);
        volta.forEach((v, k) => {
            const n = (v && v.n != null) ? parseInt(v.n, 10) : k;
            const r = parte[n];
            if (!r || !v) return;
            const tema = String(v.tema || '').replace(/\s+/g, ' ').trim();
            const resumo = String(v.resumo || '').replace(/\s+/g, ' ').trim();
            if (!tema || !resumo) return;
            const quem = r.coletivo ? 'cada estudante' : (r.genero === 'f' ? 'a estudante' : (r.genero === 'm' ? 'o estudante' : (r.primeiroNome || 'estudante')));
            const fim = (t) => concordarGenero(voltarNomes(t, r.nomesAchados).replace(/\[\s*ESTUDANTE\s*\]/gi, quem)
                .replace(/(^|[.!?]\s+)(a|o) estudante/g, (m, a, b) => a + b.toUpperCase() + ' estudante'), r.genero, r.primeiroNome);
            r.tema = fim(tema);
            r.resumo = fim(resumo);
            r.revisado = true;
            feitos++;
        });
    }
    return feitos;
}

// Etapa de revisão do lote: concorda pelo gênero e manda à IA só o que ficou com marca.
async function tlRevisarGeneroLote(itens, ctx) {
    const pendentes = tlConcordarItens(itens, ctx);
    if (!pendentes.length) return 0;
    const lista = pendentes.map(item => {
        const col = item.tipo === 'coletivo';
        const tid = item.tutoradoIds[0];
        return { item, tema: item.tema, resumo: item.resumo, coletivo: col, genero: col ? '' : tlGeneroDe(ctx, tid),
            primeiroNome: col ? '' : tlPrimeiroNomeDe(ctx, tid), nomes: (ctx && ctx.nomesTodos) || [] };
    });
    try { await tlRevisarGeneroIA(lista); } catch (e) { console.warn('[Tutoria em lote] revisão de gênero:', e); }
    lista.forEach(r => { if (r.revisado) { r.item.tema = r.tema; r.item.resumo = r.resumo; } });
    return lista.filter(r => r.revisado).length;
}

// ---------------------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------------------

function tlGarantirModal() {
    if (document.getElementById('modalTutoriaLote')) return;
    const div = document.createElement('div');
    div.id = 'modalTutoriaLote';
    div.className = 'modal';
    div.innerHTML = `
        <div class="modal-content" style="max-width:860px;">
            <div class="modal-header"><h2>⚡ Preencher tutoria em lote</h2><button class="close-btn" onclick="closeModal('modalTutoriaLote')">×</button></div>
            <style>
                #modalTutoriaLote .tl-linha { display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end; }
                #modalTutoriaLote .tl-linha > label { flex:1 1 140px; margin:0; }
                #modalTutoriaLote .tl-dias label { display:inline-flex; align-items:center; gap:4px; margin:0 10px 0 0; font-weight:normal; }
                #modalTutoriaLote .tl-dias input { width:auto; margin:0; }
                #modalTutoriaLote .tl-op { display:flex; align-items:center; gap:6px; font-weight:normal; font-size:13px; margin:6px 0 0; }
                #modalTutoriaLote .tl-op input { width:auto; margin:0; }
                #modalTutoriaLote .tl-item { border:1px solid var(--border, #e3e8ef); border-left:4px solid #2563c9; border-radius:8px; padding:10px; margin-bottom:10px; background:var(--surface-1, #fff); }
                #modalTutoriaLote .tl-item.coletivo { border-left-color:#d97706; }
                #modalTutoriaLote .tl-item.fora { opacity:.45; }
                #modalTutoriaLote .tl-cab { display:flex; gap:8px; align-items:center; flex-wrap:wrap; font-size:14px; margin-bottom:6px; }
                #modalTutoriaLote .tl-cab input[type=checkbox] { width:auto; margin:0; }
                #modalTutoriaLote .tl-tag { font-size:11px; font-weight:bold; padding:1px 7px; border-radius:10px; background:#edf3fd; color:#1f55ad; }
                #modalTutoriaLote .tl-item.coletivo .tl-tag { background:#fef3c7; color:#92400e; }
                #modalTutoriaLote .tl-chips { display:flex; flex-wrap:wrap; gap:4px; margin:4px 0 6px; }
                #modalTutoriaLote .tl-chip { font-size:12px; border:1px solid #cdd5e1; background:#f6f8fb; color:#1c2536; border-radius:12px; padding:2px 8px; cursor:pointer; }
                #modalTutoriaLote .tl-chip.tl-genero { background:#faf5ff; border-color:#d6bcfa; color:#553c9a; }
                #modalTutoriaLote .tl-chip.faltou { background:#fed7d7; border-color:#fc8181; color:#9b2c2c; text-decoration:line-through; }
                #modalTutoriaLote .tl-item input[type=text], #modalTutoriaLote .tl-item textarea { margin:3px 0 0; }
                #modalTutoriaLote .tl-item textarea { min-height:56px; }
                #modalTutoriaLote .tl-ref { font-size:12px; color:#5f6b7f; margin:2px 0 4px; }
                #modalTutoriaLote .tl-resumo { font-size:13px; color:#1f55ad; margin:8px 0; }
                #modalTutoriaLote .tl-acoes { display:flex; gap:8px; flex-wrap:wrap; margin:10px 0; }
            </style>
            <p style="font-size:13px; color:#5f6b7f; margin-top:0;">Cria os registros de tutoria que faltam no período. Os dias de <strong>tutoria coletiva</strong> são descobertos pelos registros do sistema (coletivas dos outros tutores, mesmo tema lançado para vários estudantes no dia, suas coletivas e a agenda); os outros dias de tutoria viram <strong>atendimentos individuais</strong>. Quem faltou na escola no dia fica marcado como ausente. Você revisa tudo antes de salvar.</p>
            <div class="tl-linha">
                <label>Período:<select id="tlPeriodo" onchange="tlAplicarPeriodo()"></select></label>
                <label>De:<input type="date" id="tlDe" onchange="document.getElementById('tlPeriodo').value='livre'"></label>
                <label>Até:<input type="date" id="tlAte" onchange="document.getElementById('tlPeriodo').value='livre'"></label>
                <label id="tlPorDiaCaixa">Atendimentos por dia:<input type="number" id="tlPorDia" min="1" max="10" value="2"></label>
            </div>
            <div style="margin-top:8px; font-size:13px;"><strong>Dias de tutoria (individuais):</strong>
                <span class="tl-dias" id="tlDias">${[1, 2, 3, 4, 5].map(d => `<label><input type="checkbox" value="${d}"> ${TL_DIAS[d]}</label>`).join('')}</span>
                <div id="tlDiasDica" style="font-size:12px; color:#5f6b7f;"></div>
            </div>
            <label class="tl-op"><input type="checkbox" id="tlUsarAgend" checked> Se houver agendamentos no período, os individuais seguem a agenda (mesmo dia e mesmo tutorado)</label>
            <label class="tl-op"><input type="checkbox" id="tlMarcarFaltas" checked> Marcar como ausente quem faltou na escola no dia</label>
            <div class="tl-acoes">
                <button type="button" class="btn btn-primary" id="tlBtnMontar" onclick="tlMontar()">📋 Montar lista</button>
                <button type="button" class="btn btn-secondary" id="tlBtnDesfazer" onclick="tlDesfazerUltimoLote()" style="display:none;">↩ Desfazer último lote</button>
            </div>
            <div id="tlAviso" class="tl-resumo"></div>
            <div id="tlPrevia"></div>
        </div>`;
    document.body.appendChild(div);
}

function tlUltimoLote() {
    const lotes = (data.encontros || []).map(e => e.lote).filter(Boolean).sort();
    return lotes.length ? lotes[lotes.length - 1] : null;
}

async function tlCarregarCalendario() {
    let gestor = null;
    try { if (currentUser && currentUser.schoolId) gestor = await getData('app_data', 'app_data_school_' + currentUser.schoolId + '_gestor'); } catch (e) { /* segue sem */ }
    const g = gestor || {};
    const calCtx = (typeof CalendarioEscolar !== 'undefined')
        ? CalendarioEscolar.montarContextoCalendario({ configBimestres: g.configBimestres || data.configBimestres || [], feriadosEscolares: g.feriadosEscolares || [],
            gradeHorariaExcecoes: g.gradeHorariaExcecoes || [], uf: g.escolaUF || '', cidade: g.escolaCidade || '' })
        : null;
    const meus = data.horariosAulas || [];
    const blocosTutoria = (g.gradeHoraria || []).filter(b => b && (b.tipo === 'tutoria' || ((!b.tipo || b.tipo === '') && meus.some(a => a.id_bloco == b.id && a.tipo === 'tutoria'))));
    return { calCtx, grade: g.gradeHoraria || [], blocosTutoria, excecoes: g.gradeHorariaExcecoes || [] };
}

// 1º semestre = 1º e 2º bimestres; 2º semestre = 3º e 4º; e cada bimestre. Só o que já começou;
// o fim para em hoje (o lote é só para trás).
function tlPeriodosDoCalendario(configBimestres, hoje) {
    const bims = (configBimestres || []).filter(b => b && b.inicio && b.fim && b.bim != null)
        .map(b => ({ bim: Number(b.bim), inicio: b.inicio, fim: b.fim })).sort((a, b) => a.bim - b.bim);
    const lista = [];
    const add = (id, rotulo, partes) => {
        if (!partes.length) return;
        const de = partes.reduce((m, b) => b.inicio < m ? b.inicio : m, partes[0].inicio);
        const fim = partes.reduce((m, b) => b.fim > m ? b.fim : m, partes[0].fim);
        if (de > hoje) return;
        const ate = fim < hoje ? fim : hoje;
        lista.push({ id, rotulo: rotulo + ` (${tlDataBr(de).slice(0, 5)} a ${tlDataBr(ate).slice(0, 5)})`, de, ate, atual: hoje >= de && hoje <= fim });
    };
    add('sem1', '1º semestre', bims.filter(b => b.bim === 1 || b.bim === 2));
    add('sem2', '2º semestre', bims.filter(b => b.bim === 3 || b.bim === 4));
    bims.forEach(b => add('bim' + b.bim, b.bim + 'º bimestre', [b]));
    return lista;
}

function tlAplicarPeriodo() {
    const sel = document.getElementById('tlPeriodo');
    if (!sel || sel.value === 'livre') return;
    const p = tlPeriodosDoCalendario(data.configBimestres || [], getTodayString()).find(x => x.id === sel.value);
    if (!p) return;
    document.getElementById('tlDe').value = p.de;
    document.getElementById('tlAte').value = p.ate;
}

async function abrirTutoriaLote() {
    const tutorados = getTutoradosValidos();
    if (!tutorados.length) return alert('Você não possui tutorados cadastrados.');
    tlGarantirModal();

    const hoje = getTodayString();
    document.getElementById('tlAte').max = hoje;
    // Períodos do calendário da escola (bimestres cadastrados pela gestão).
    const periodos = tlPeriodosDoCalendario(data.configBimestres || [], hoje);
    const sel = document.getElementById('tlPeriodo');
    sel.innerHTML = periodos.map(p => `<option value="${p.id}">${tlEsc(p.rotulo)}</option>`).join('') + '<option value="livre">Escolher as datas</option>';
    const atual = periodos.find(p => p.atual && /^sem/.test(p.id)) || periodos.find(p => p.atual) || periodos[periodos.length - 1];
    if (atual) { sel.value = atual.id; tlAplicarPeriodo(); }
    else {
        sel.value = 'livre';
        document.getElementById('tlDe').value = tlSomaDias(hoje, -30);
        document.getElementById('tlAte').value = hoje;
    }
    document.getElementById('tlPrevia').innerHTML = '';
    document.getElementById('tlAviso').textContent = '';
    document.getElementById('tlBtnDesfazer').style.display = tlUltimoLote() ? '' : 'none';
    showModal('modalTutoriaLote');

    // Dias da semana da tutoria pela grade (o que o gestor marcou ou o professor escolheu).
    const { blocosTutoria: blocos } = await tlCarregarCalendario();
    const dias = new Set(blocos.map(b => Number(b.diaSemana)));
    const porSemana = blocos.filter(b => Number(b.diaSemana) >= 1 && Number(b.diaSemana) <= 5).length;
    document.getElementById('tlPorDiaCaixa').style.display = dias.size ? 'none' : '';
    document.querySelectorAll('#tlDias input').forEach(cb => { cb.checked = dias.has(Number(cb.value)); });
    document.getElementById('tlDiasDica').textContent = dias.size
        ? `Pela sua grade: ${porSemana} horário(s) de tutoria por semana, 1 estudante por horário. A coletiva (1 dia por mês) vale para todos.`
        : 'Sua grade não tem horário de tutoria: marque os dias em que você faz atendimento individual.';
}

async function tlMontar() {
    const de = document.getElementById('tlDe').value;
    let ate = document.getElementById('tlAte').value;
    const hoje = getTodayString();
    if (!de || !ate) return alert('Escolha o período.');
    if (ate > hoje) ate = hoje;
    if (de > ate) return alert('A data inicial é depois da final.');
    const diasSemana = Array.from(document.querySelectorAll('#tlDias input:checked')).map(cb => Number(cb.value));
    const btn = document.getElementById('tlBtnMontar');
    const aviso = document.getElementById('tlAviso');
    btn.disabled = true; btn.textContent = 'Lendo registros da escola... ⏳';

    try {
        const tutorados = getTutoradosValidos();
        const { calCtx, blocosTutoria, excecoes } = await tlCarregarCalendario();

        // 1. Coletivas: registros dos outros tutores (histórico compartilhado da escola).
        let historico = [];
        try {
            if (currentUser && currentUser.schoolId) {
                const shared = await getData('app_data', `app_data_school_${currentUser.schoolId}_tutoria`);
                historico = (shared && shared.historico) || [];
            }
        } catch (e) { console.warn('[Tutoria em lote] histórico da escola:', e); }
        const meuUid = typeof getAutorUidAtual === 'function' ? getAutorUidAtual() : '';
        // Compromissos da agenda: meus, os que compartilhei, os da gestão e os dos colegas.
        const compromissos = [].concat(data.compromissos || [], data.compromissosEquipe || [], data.eventosEscola || []);
        const coletivasPre = { historico, meuUid, de, ate, meusEncontros: data.encontros || [], compromissos };

        // 2. Chamadas e ocorrências dos colegas + lista da escola (turma de cada estudante, nomes).
        let contribuicoes = [], gestor = null;
        try {
            if (typeof lerContribuicoesDaEscola === 'function') {
                const limite = new Promise(res => setTimeout(() => res(null), 10000));
                const c = await Promise.race([lerContribuicoesDaEscola(), limite]);
                if (c && c.estado === 'ok') contribuicoes = c.lista || [];
            }
        } catch (e) { console.warn('[Tutoria em lote] chamadas dos colegas:', e); }
        try { if (typeof obterDadosGestor === 'function') gestor = await obterDadosGestor(); } catch (e) { /* segue */ }
        const estEscola = (gestor && gestor.estudantes) || [];
        const masterDe = {};
        estEscola.forEach(e => { if (e && e.id != null && e.id_turma != null) masterDe[String(e.id)] = e.id_turma; });
        const fontes = { presencas: data.presencas || [], contribuicoes, masterDe };
        contribuicoes.forEach(c => { if (String(c.autorId) !== String(currentUser && currentUser.id)) ((c.dados && c.dados.compromissosEquipe) || []).forEach(x => coletivasPre.compromissos.push(x)); });
        const coletivas = tlUmaColetivaPorMes(tlDiasColetivos(coletivasPre));
        const marcarFaltas = document.getElementById('tlMarcarFaltas').checked;

        const listasOcorrencias = [data.ocorrencias || [], (gestor && gestor.ocorrencias) || []]
            .concat(contribuicoes.map(c => (c.dados && c.dados.ocorrencias) || []));

        const horariosInd = tlHorariosDoPeriodo(de, ate, diasSemana, calCtx, blocosTutoria, excecoes, document.getElementById('tlPorDia').value);
        const optsPlano = {
            datasColetivas: coletivas, horariosIndividuais: horariosInd, tutorados,
            encontros: data.encontros || [], agendamentos: data.agendamentos || [],
            usarAgendamentos: document.getElementById('tlUsarAgend').checked, de, ate,
            faltou: (t, dia) => marcarFaltas && tlFaltouNoDia(t.id_estudante_origem, dia, fontes)
        };
        const itens = tlMontarPlano(optsPlano);

        // Nomes que nunca podem ir para a IA.
        const nomes = [].concat(tutorados.map(t => t.nome_estudante), (data.estudantes || []).map(e => e.nome_completo), estEscola.map(e => e.nome_completo || e.nome));
        const anon = tlCriarAnonimizador(nomes);
        const rotulo = {};
        tutorados.forEach((t, i) => { rotulo[t.id] = 'E' + (i + 1); });
        const ocorrenciasDe = (tid, ateDia) => {
            const t = tutorados.find(x => x.id == tid);
            if (!t || !t.id_estudante_origem) return [];
            return tlOcorrenciasDoEstudante(t.id_estudante_origem, de, ateDia || ate, listasOcorrencias);
        };

        _tl = {
            de, ate, tutorados, itens, coletivas, fontes, anon, ocorrenciasDe, nomesTodos: nomes.filter(Boolean),
            generoDe: (tid) => tlGeneroDoTutorado(tutorados.find(x => x.id == tid)),
            primeiroNomeDe: (tid) => { const t = tutorados.find(x => x.id == tid); return t && typeof primeiroNomeBonito === 'function' ? primeiroNomeBonito(t.nome_estudante) : ''; },
            perfil: (tid, dia) => {
                const t = tutorados.find(x => x.id == tid) || {};
                const ocs = ocorrenciasDe(tid, dia);
                let faltas = 0;
                for (let d = de; d <= dia; d = tlSomaDias(d, 1)) if (tlFaltouNoDia(t.id_estudante_origem, d, fontes)) faltas++;
                const partes = [];
                partes.push(ocs.length
                    ? 'ocorrências até este dia: ' + ocs.slice(-3).map(o => `${tlDataBr(o.data).slice(0, 5)} (${o.tipo || 'registro'}): ${anon(o.relato).slice(0, 220)}${o.devolutiva ? ' — devolutiva: ' + anon(o.devolutiva).slice(0, 120) : ''}`).join('; ')
                    : 'sem ocorrências registradas no período');
                partes.push(faltas ? `${faltas} dia(s) com falta no período até aqui` : 'sem faltas registradas no período');
                if (t.projeto_vida) partes.push('projeto de vida: ' + anon(t.projeto_vida).slice(0, 150));
                const anteriores = (data.encontros || []).filter(e => e.tutoradoId == tid && !e.coletiva).slice(-3).map(e => anon(e.tema)).filter(Boolean);
                if (anteriores.length) partes.push('temas já tratados com ele(a): ' + anteriores.join(', '));
                return { rotulo: rotulo[tid] || 'E?', texto: partes.join(' | ') };
            }
        };
        tlTextosPadrao(itens, _tl);

        const nCol = itens.filter(i => i.tipo === 'coletivo').length;
        const nInd = itens.length - nCol;
        aviso.textContent = itens.length
            ? `${nCol} encontro(s) coletivo(s) encontrado(s) nos registros do sistema e ${nInd} atendimento(s) individual(is)${optsPlano.seguiuAgenda ? ' conforme a sua agenda de tutoria' : ''}.${(optsPlano.semIndividual || []).length ? ' ⚠ Sem horário livre no período para atendimento individual de: ' + optsPlano.semIndividual.join(', ') + ' (aumente o período ou registre à mão).' : ''} Os textos abaixo são prontos; use "✨ Escrever com IA" para personalizar com ocorrências e faltas.`
            : 'Nada a criar: não achei tutoria coletiva nos registros do sistema nem dias de tutoria sem registro neste período.';
        tlRenderPrevia();
        if (itens.length) tlEscreverComIA(true);
    } finally {
        btn.disabled = false; btn.textContent = '📋 Montar lista';
    }
}

function tlNome(tid) {
    const t = _tl && _tl.tutorados.find(x => x.id == tid);
    return t ? t.nome_estudante : '(tutorado)';
}

function tlRenderPrevia() {
    const area = document.getElementById('tlPrevia');
    if (!area || !_tl) return;
    const itens = _tl.itens;
    if (!itens.length) { area.innerHTML = ''; return; }
    const total = tlRegistrosDoPlano(itens, 'x', []).length;
    area.innerHTML = `
        <div class="tl-acoes">
            <button type="button" class="btn btn-info" id="tlBtnIA" onclick="tlEscreverComIA()">✨ Escrever com IA</button>
            <button type="button" class="btn btn-success" id="tlBtnSalvar" onclick="tlSalvar()">💾 Salvar ${total} registro(s)</button>
        </div>
        ${itens.map((item, n) => {
            const col = item.tipo === 'coletivo';
            const chips = item.tutoradoIds.map(tid => {
                const f = item.faltas.some(x => x == tid);
                return `<button type="button" class="tl-chip${f ? ' faltou' : ''}" title="${f ? 'Faltou — toque para marcar presente' : 'Presente — toque para marcar falta'}" onclick="tlAlternarFalta(${n}, ${argTl(tid)})">${tlEsc(tlNome(tid))}${f ? ' · faltou' : ''}</button>`;
            }).join('') + (col ? '' : tlChipGenero(item.tutoradoIds[0]));
            const ref = col && item.referencia
                ? `<div class="tl-ref">👥 Coletiva pelos registros do sistema: ${tlEsc((item.referencia.fontes || []).join('; '))}${item.referencia.tutores ? ' (' + item.referencia.tutores + ' tutor(es))' : ''}${item.referencia.registros[0] ? ' — tema: "' + tlEsc(item.referencia.registros[0].tema) + '"' : ''}</div>` : '';
            const ocs = !col && _tl.ocorrenciasDe ? _tl.ocorrenciasDe(item.tutoradoIds[0], item.data) : [];
            const refOc = ocs.length ? `<div class="tl-ref">⚠ ${ocs.length} ocorrência(s) no período até este dia</div>` : '';
            return `
            <div class="tl-item ${col ? 'coletivo' : ''} ${item.incluir ? '' : 'fora'}" data-n="${n}">
                <div class="tl-cab">
                    <input type="checkbox" ${item.incluir ? 'checked' : ''} onchange="tlIncluir(${n}, this.checked)" title="Incluir este encontro">
                    <strong>${tlDataCurta(item.data)}${item.horario ? ' · ' + tlEsc(item.horario) : ''}</strong>
                    <span class="tl-tag">${col ? 'COLETIVO · ' + item.tutoradoIds.length + ' tutorados' : 'INDIVIDUAL'}</span>
                    ${item.extra ? '<span class="tl-tag" style="background:#e6fffa; color:#234e52;">' + tlEsc(item.extra) + '</span>' : ''}
                    ${item.porIA ? '<span style="font-size:11px; color:#5f6b7f;">✨ IA</span>' : ''}
                </div>
                ${ref}${refOc}
                <div class="tl-chips">${chips}</div>
                <input type="text" value="${tlEsc(item.tema)}" placeholder="Tema" oninput="tlCampo(${n}, 'tema', this.value)">
                <textarea placeholder="Resumo" oninput="tlCampo(${n}, 'resumo', this.value)">${tlEsc(item.resumo)}</textarea>
            </div>`;
        }).join('')}`;
}

// Gênero usado no texto: toque para trocar (feminino → masculino → sem gênero). Fica guardado no tutorado.
const TL_GENERO_ROTULO = { f: '♀ texto no feminino', m: '♂ texto no masculino', '': '⚪ texto sem gênero' };
function tlChipGenero(tid) {
    const g = _tl && _tl.generoDe ? _tl.generoDe(tid) : '';
    return `<button type="button" class="tl-chip tl-genero" data-genero="${g}" title="Gênero usado no texto (pelo nome). Toque para trocar." onclick="tlTrocarGenero(${argTl(tid)})">${TL_GENERO_ROTULO[g]}</button>`;
}
async function tlTrocarGenero(tid) {
    const t = tlTutoradoPorId(tid);
    if (!t || !_tl) return;
    const atual = _tl.generoDe(tid);
    const novo = atual === 'f' ? 'm' : (atual === 'm' ? 'n' : 'f');
    t.genero = novo;
    tlCarimbar(t);
    const tt = _tl.tutorados.find(x => x.id == tid);
    if (tt && tt !== t) { tt.genero = novo; tlCarimbar(tt); }
    if (typeof persistirDados === 'function') persistirDados();
    const itens = _tl.itens.filter(i => i.tipo !== 'coletivo' && i.tutoradoIds[0] == tid);
    tlRenderPrevia();
    if (!itens.length || typeof chamarIAEstruturada !== 'function') return;
    const aviso = document.getElementById('tlAviso');
    if (aviso) aviso.textContent = `✍ Reescrevendo os textos de ${tlNome(tid)}... ⏳`;
    const g = novo === 'n' ? '' : novo;
    const lista = itens.map(item => ({ item, tema: item.tema, resumo: item.resumo, coletivo: false, genero: g,
        primeiroNome: _tl.primeiroNomeDe(tid), nomes: _tl.nomesTodos || [] }));
    try { await tlRevisarGeneroIA(lista); } catch (e) { console.warn('[Tutoria em lote] troca de gênero:', e); }
    lista.forEach(r => { if (r.revisado) { r.item.tema = r.tema; r.item.resumo = r.resumo; } });
    tlRenderPrevia();
    if (aviso) aviso.textContent = `✍ Textos de ${tlNome(tid)} reescritos (${TL_GENERO_ROTULO[g].slice(2)}).`;
}

function argTl(v) { return typeof argOnclick === 'function' ? argOnclick(v) : JSON.stringify(v).replace(/"/g, "'"); }
function tlCampo(n, campo, valor) { if (_tl && _tl.itens[n]) _tl.itens[n][campo] = valor; }
function tlIncluir(n, sim) { if (_tl && _tl.itens[n]) { _tl.itens[n].incluir = sim; tlRenderPrevia(); } }
function tlAlternarFalta(n, tid) {
    const item = _tl && _tl.itens[n];
    if (!item) return;
    if (item.faltas.some(x => x == tid)) item.faltas = item.faltas.filter(x => x != tid);
    else item.faltas.push(tid);
    tlRenderPrevia();
}

async function tlEscreverComIA(automatico) {
    if (!_tl || !_tl.itens.length) return;
    if (typeof chamarIAEstruturada !== 'function') { if (!automatico) alert('A IA não está disponível neste aparelho.'); return; }
    const btn = document.getElementById('tlBtnIA');
    const aviso = document.getElementById('tlAviso');
    const itens = _tl.itens;
    if (btn) { btn.disabled = true; btn.textContent = '✨ Escrevendo... ⏳'; }
    let aplicados = 0, erro = '';
    try {
        for (let i = 0; i < itens.length; i += 20) {
            const parte = itens.slice(i, i + 20);
            if (btn) btn.textContent = `✨ Escrevendo ${Math.min(i + 20, itens.length)}/${itens.length}... ⏳`;
            const resp = await chamarIAEstruturada(tlMontarPrompt(parte, _tl), null);
            aplicados += tlAplicarRespostaIA(parte, resp, _tl);
        }
        // Revisão: o que ficou com "o(a)", "ele(a)"... (gênero incerto) é reescrito sem marca.
        if (btn) btn.textContent = '✍ Revisando o gênero... ⏳';
        await tlRevisarGeneroLote(itens, _tl);
    } catch (e) {
        erro = (e && e.message) || String(e);
        console.warn('[Tutoria em lote] IA:', e);
    }
    if (_tl && _tl.itens === itens) {
        tlRenderPrevia();
        if (aviso) aviso.textContent = erro
            ? `A IA não respondeu (${erro}). Ficaram os textos prontos; você pode editar ou tentar de novo.`
            : `✨ A IA escreveu ${aplicados} de ${itens.length} encontro(s) usando os registros dos colegas, as ocorrências e as faltas. Revise e salve.`;
    }
    const b = document.getElementById('tlBtnIA');
    if (b) { b.disabled = false; b.textContent = '✨ Escrever com IA'; }
}

async function tlSalvar() {
    if (!_tl) return;
    // Última revisão (o professor pode ter editado): concorda pelo gênero; o que sobrar, a IA reescreve.
    const incluidos = _tl.itens.filter(i => i.incluir);
    if (tlConcordarItens(incluidos, _tl).length) {
        const b = document.getElementById('tlBtnSalvar');
        if (b) { b.disabled = true; b.textContent = '✍ Revisando o gênero... ⏳'; }
        await tlRevisarGeneroLote(incluidos, _tl);
        if (b) b.disabled = false;
        tlRenderPrevia();
    }
    const semTexto = _tl.itens.filter(i => i.incluir && (!String(i.tema).trim() || !String(i.resumo).trim()));
    if (semTexto.length) return alert(`Há ${semTexto.length} encontro(s) sem tema ou resumo. Preencha ou desmarque.`);
    const loteId = 'lote_' + Date.now();
    const regs = tlRegistrosDoPlano(_tl.itens, loteId, (data.encontros || []).map(e => e.id));
    if (!regs.length) return alert('Nenhum encontro marcado.');
    const faltas = regs.filter(r => r.faltou).length;
    if (!confirm(`Salvar ${regs.length} registro(s) de tutoria${faltas ? ` (${faltas} de ausência)` : ''}?\n\nVocê pode desfazer depois pelo botão "↩ Desfazer último lote".`)) return;

    if (!data.encontros) data.encontros = [];
    regs.forEach(r => data.encontros.push(r));
    await persistirDados();
    await tlEspelharNaEscola(regs);

    closeModal('modalTutoriaLote');
    _tl = null;
    alert(`${regs.length} registro(s) de tutoria criados!`);
    if (typeof renderTutoria === 'function') renderTutoria();
}

// Espelha no histórico compartilhado da escola de uma vez (uma leitura e uma gravação).
async function tlEspelharNaEscola(regs, remover) {
    if (!currentUser || !currentUser.schoolId) return;
    try {
        const key = `app_data_school_${currentUser.schoolId}_tutoria`;
        const shared = await getData('app_data', key) || {};
        if (!Array.isArray(shared.historico)) shared.historico = [];
        const autorUid = typeof getAutorUidAtual === 'function' ? getAutorUidAtual() : '';
        const ids = new Set(regs.map(r => String(r.id)));
        shared.historico = shared.historico.filter(h => !(ids.has(String(h.encontroId)) && String(h.autorUid) === autorUid));
        if (!remover) {
            regs.forEach(r => {
                const t = (data.tutorados || []).find(x => x.id == r.tutoradoId);
                if (!t || !t.id_estudante_origem) return;
                shared.historico.push({ encontroId: r.id, autorUid, id_estudante_origem: t.id_estudante_origem, data: r.data, tema: r.tema, resumo: r.resumo,
                    coletiva: !!r.coletiva, faltou: !!r.faltou, autorNome: currentUser.nome || 'Professor', atualizadoEm: getTodayString() });
            });
        }
        await saveData('app_data', key, shared);
    } catch (e) {
        console.warn('[Tutoria em lote] histórico compartilhado:', e);
    }
}

async function tlDesfazerUltimoLote() {
    const lote = tlUltimoLote();
    if (!lote) return alert('Não há lote para desfazer.');
    const qtd = (data.encontros || []).filter(e => e.lote === lote).length;
    const quando = new Date(parseInt(lote.replace('lote_', ''), 10));
    if (!confirm(`Apagar os ${qtd} registro(s) criados no lote de ${quando.toLocaleString('pt-BR')}?`)) return;
    const n = await tlDesfazerLotes([lote]);
    document.getElementById('tlBtnDesfazer').style.display = tlUltimoLote() ? '' : 'none';
    alert(`${n} registro(s) apagados.`);
    if (typeof renderTutoria === 'function') renderTutoria();
}


// ---------------------------------------------------------------------------------------
// Desfazer lotes (botão "↩ Desfazer lote" na tela Tutoria)
// ---------------------------------------------------------------------------------------
// Os ids dos lotes desfeitos ficam em data.lotesTutoriaDesfeitos (campo pessoal, vai cifrado e
// é unido entre aparelhos). Assim um aparelho que ainda tinha os registros não os traz de volta:
// tlAplicarLotesDesfeitos tira de novo qualquer registro de um lote desfeito.
function tlAplicarLotesDesfeitos() {
    const desf = new Set((data.lotesTutoriaDesfeitos || []).map(String));
    if (!desf.size || !Array.isArray(data.encontros)) return 0;
    const antes = data.encontros.length;
    data.encontros = data.encontros.filter(e => !(e && e.lote && desf.has(String(e.lote))));
    return antes - data.encontros.length;
}

function tlListarLotes() {
    const porLote = {};
    (data.encontros || []).forEach(e => {
        if (!e || !e.lote) return;
        const l = porLote[e.lote] || (porLote[e.lote] = { lote: e.lote, qtd: 0, de: e.data, ate: e.data, tutorados: new Set() });
        l.qtd++; l.tutorados.add(String(e.tutoradoId));
        if (e.data < l.de) l.de = e.data;
        if (e.data > l.ate) l.ate = e.data;
    });
    return Object.values(porLote).sort((a, b) => b.lote.localeCompare(a.lote))
        .map(l => Object.assign(l, { quando: new Date(parseInt(String(l.lote).replace('lote_', ''), 10)), nTutorados: l.tutorados.size }));
}

function abrirDesfazerLotesTutoria() {
    const lotes = tlListarLotes();
    if (!lotes.length) return alert('Não há registros criados em lote para desfazer.');
    let m = document.getElementById('modalDesfazerLotesTutoria');
    if (!m) {
        m = document.createElement('div');
        m.id = 'modalDesfazerLotesTutoria';
        m.className = 'modal';
        document.body.appendChild(m);
    }
    m.innerHTML = `
        <div class="modal-content" style="max-width:560px;">
            <div class="modal-header"><h2>↩ Desfazer registros em lote</h2><button class="close-btn" onclick="closeModal('modalDesfazerLotesTutoria')">×</button></div>
            <p style="font-size:13px; color:#5f6b7f; margin-top:0;">Marque os lotes que quer apagar. Só somem os registros criados pelo "⚡ Preencher em lote" que você não editou depois; os que você registrou ou editou à mão ficam.</p>
            <div id="listaLotesTutoria">
            ${lotes.map(l => `
                <label style="display:flex; gap:10px; align-items:flex-start; font-weight:normal; border:1px solid #e3e8ef; border-radius:8px; padding:8px 10px; margin-bottom:8px;">
                    <input type="checkbox" value="${tlEsc(l.lote)}" checked style="width:auto; margin:3px 0 0;">
                    <span><strong>Salvo em ${l.quando.toLocaleDateString('pt-BR')} às ${l.quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</strong><br>
                    <span style="font-size:12px; color:#5f6b7f;">${l.qtd} registro(s) de ${l.nTutorados} tutorado(s), encontros de ${tlDataBr(l.de)} a ${tlDataBr(l.ate)}</span></span>
                </label>`).join('')}
            </div>
            <button type="button" class="btn btn-danger" id="btnConfirmarDesfazerLotes" style="width:100%;" onclick="tlDesfazerLotesMarcados()">🗑️ Apagar os lotes marcados</button>
        </div>`;
    showModal('modalDesfazerLotesTutoria');
}

async function tlDesfazerLotes(ids) {
    const alvo = new Set((ids || []).map(String));
    if (!alvo.size) return 0;
    const regs = (data.encontros || []).filter(e => e && e.lote && alvo.has(String(e.lote)));
    data.encontros = (data.encontros || []).filter(e => !(e && e.lote && alvo.has(String(e.lote))));
    if (!Array.isArray(data.lotesTutoriaDesfeitos)) data.lotesTutoriaDesfeitos = [];
    alvo.forEach(l => { if (data.lotesTutoriaDesfeitos.indexOf(l) === -1) data.lotesTutoriaDesfeitos.push(l); });
    await persistirDados();
    await tlEspelharNaEscola(regs, true);
    return regs.length;
}

async function tlDesfazerLotesMarcados() {
    const ids = Array.from(document.querySelectorAll('#listaLotesTutoria input:checked')).map(c => c.value);
    if (!ids.length) return alert('Marque pelo menos um lote.');
    const qtd = (data.encontros || []).filter(e => e && e.lote && ids.indexOf(String(e.lote)) !== -1).length;
    if (!confirm(`Apagar ${qtd} registro(s) de tutoria de ${ids.length} lote(s)?\n\nIsso também tira os registros do histórico da escola. Registros que você registrou ou editou à mão ficam.`)) return;
    const n = await tlDesfazerLotes(ids);
    closeModal('modalDesfazerLotesTutoria');
    alert(`${n} registro(s) apagados.`);
    if (typeof renderTutoria === 'function') renderTutoria();
}


// ---------------------------------------------------------------------------------------
// Fichas de tutoria em lote (botão "📄 Fichas em PDF" na tela Tutoria)
// ---------------------------------------------------------------------------------------
// Um PDF com o relatório (ficha) de todos os tutorados, cada um começando numa folha nova:
// acabaram os registros de um, o próximo vai para a página seguinte. Cada ficha é fotografada
// separada e entra no mesmo PDF depois de um addPage (um canvas só para todas estouraria o
// limite de tamanho de imagem do navegador, sobretudo no celular).
const URL_HTML2PDF_TUTORIA = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';

function abrirFichasTutoriaLote() {
    const tutorados = getTutoradosValidos();
    if (!tutorados.length) return alert('Você não possui tutorados cadastrados.');
    let m = document.getElementById('modalFichasTutoriaLote');
    if (!m) {
        m = document.createElement('div');
        m.id = 'modalFichasTutoriaLote';
        m.className = 'modal';
        document.body.appendChild(m);
    }
    const hoje = getTodayString();
    const ano = parseInt(hoje.slice(0, 4), 10);
    const sem = parseInt(hoje.slice(5, 7), 10) <= 6 ? 1 : 2;
    m.innerHTML = `
        <div class="modal-content" style="max-width:520px;">
            <div class="modal-header"><h2>📄 Fichas de tutoria em PDF</h2><button class="close-btn" onclick="closeModal('modalFichasTutoriaLote')">×</button></div>
            <p style="font-size:13px; color:#5f6b7f; margin-top:0;">Um arquivo só com a ficha de cada tutorado. Cada tutorado começa numa página nova.</p>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <label style="flex:1 1 150px;">Período:<select id="fichasLotePeriodo">
                    <option value="1" ${sem === 1 ? 'selected' : ''}>1º semestre</option>
                    <option value="2" ${sem === 2 ? 'selected' : ''}>2º semestre</option>
                    <option value="0">Ano todo</option></select></label>
                <label style="flex:1 1 100px;">Ano:<input type="number" id="fichasLoteAno" value="${ano}" min="2020" max="2100"></label>
            </div>
            <label style="display:flex; gap:6px; align-items:center; font-weight:normal; font-size:13px;"><input type="checkbox" id="fichasLoteVazios" style="width:auto; margin:0;"> Incluir tutorados sem registro no período</label>
            <p id="fichasLoteInfo" style="font-size:13px; color:#1f55ad;"></p>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn btn-primary" id="btnFichasLotePdf" onclick="tlGerarFichasLote('pdf')">📄 Baixar PDF</button>
                <button type="button" class="btn btn-secondary" id="btnFichasLoteImprimir" onclick="tlGerarFichasLote('imprimir')">🖨️ Imprimir</button>
            </div>
        </div>`;
    const atualizar = () => {
        const f = tlFichasDoLote();
        document.getElementById('fichasLoteInfo').textContent = f.length
            ? `${f.length} ficha(s) · ${f.reduce((n, x) => n + x.encontros.length, 0)} registro(s).`
            : 'Nenhum tutorado com registro neste período.';
    };
    ['fichasLotePeriodo', 'fichasLoteAno', 'fichasLoteVazios'].forEach(id => document.getElementById(id).addEventListener('change', atualizar));
    atualizar();
    showModal('modalFichasTutoriaLote');
}

// Tutorados (em ordem de turma e nome) com os encontros do período escolhido.
function tlFichasDoLote() {
    const semestre = parseInt(document.getElementById('fichasLotePeriodo').value, 10) || 0;
    const ano = parseInt(document.getElementById('fichasLoteAno').value, 10);
    const vazios = document.getElementById('fichasLoteVazios').checked;
    if (typeof tlAplicarLotesDesfeitos === 'function') tlAplicarLotesDesfeitos();
    const cmp = (typeof compararNomes === 'function') ? compararNomes : (a, b) => String(a).localeCompare(String(b), 'pt-BR');
    return getTutoradosValidos()
        .slice().sort((a, b) => String(a.turma || '').localeCompare(String(b.turma || ''), 'pt-BR') || cmp(a.nome_estudante, b.nome_estudante))
        .map(t => ({ t, semestre, ano, encontros: encontrosDoSemestreTutorado(t.id, semestre, ano) }))
        .filter(f => vazios || f.encontros.length);
}

function tlHtmlFichasLote(fichas, titulo) {
    return `<html><head><meta charset="utf-8"><title>${tlEsc(titulo)}</title><style>${CSS_RELATORIO_TUTORIA}
        .ficha-tutorado { page-break-before: always; break-before: page; }
        .ficha-tutorado:first-child { page-break-before: auto; break-before: auto; }
        .registro { page-break-inside: avoid; break-inside: avoid; }
    </style></head><body>${fichas.map(f => `<section class="ficha-tutorado">${htmlRelatorioTutoriaTutorado(f.t, f.t.nome_estudante, f.encontros, f.semestre, f.ano)}</section>`).join('')}</body></html>`;
}

async function tlGerarFichasLote(modo) {
    const fichas = tlFichasDoLote();
    if (!fichas.length) return alert('Nenhum tutorado com registro neste período.');
    const f0 = fichas[0];
    const titulo = `Fichas de Tutoria - ${f0.semestre ? f0.semestre + 'º semestre ' : ''}${f0.ano}`;
    const html = tlHtmlFichasLote(fichas, titulo);

    if (modo === 'imprimir') {
        const win = window.open('', '', 'width=900,height=800');
        if (!win) return alert('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.');
        win.document.open();
        win.document.write(html.replace('</body>', '<script>window.print();<\/script></body>'));
        win.document.close();
        return;
    }

    const btn = document.getElementById('btnFichasLotePdf');
    const textoBtn = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Montando o PDF... ⏳'; }
    try {
        const nome = await tlBaixarPdfPorSecoes(html, titulo, (i, n) => { if (btn) btn.textContent = `Montando ${i}/${n}... ⏳`; });
        alert(`PDF baixado: ${nome}\n${fichas.length} ficha(s), cada tutorado em página nova.`);
    } catch (e) {
        console.error('[Fichas em lote]', e);
        alert('Não consegui montar o PDF: ' + ((e && e.message) || e) + '\nUse o botão "🖨️ Imprimir" e escolha "Salvar como PDF".');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = textoBtn; }
    }
}

// Baixa um PDF em que cada <section class="ficha-tutorado"> começa numa folha nova.
async function tlBaixarPdfPorSecoes(html, titulo, progresso) {
    const nomeArquivo = (String(titulo || 'documento').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'documento') + '.pdf';
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed; left:-12000px; top:0; width:820px; height:1400px; border:0; background:#fff;';
    document.body.appendChild(iframe);
    try {
        const doc = iframe.contentDocument;
        doc.open(); doc.write(html); doc.close();
        // No PDF a quebra é feita pelo addPage; a margem da folha já existe.
        const st = doc.createElement('style');
        st.textContent = 'body { padding: 0 !important; margin: 0 !important; } .ficha-tutorado { page-break-before: auto !important; break-before: auto !important; padding: 10px 20px; }';
        doc.head.appendChild(st);
        const win = iframe.contentWindow;
        if (typeof win.html2pdf !== 'function') {
            await new Promise((resolve, reject) => {
                const sc = doc.createElement('script');
                sc.src = (typeof URL_HTML2PDF_ESTAGIARIO !== 'undefined') ? URL_HTML2PDF_ESTAGIARIO : URL_HTML2PDF_TUTORIA;
                sc.onload = resolve;
                sc.onerror = () => reject(new Error('não consegui carregar o gerador de PDF (confira a internet)'));
                doc.head.appendChild(sc);
            });
        }
        const secoes = Array.from(doc.querySelectorAll('.ficha-tutorado'));
        const opcoes = {
            margin: 10, filename: nomeArquivo,
            image: { type: 'jpeg', quality: 0.95 },
            html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
            pagebreak: { mode: ['css', 'legacy'], avoid: ['.registro', 'tr', 'p', 'h1'] }
        };
        let tarefa = win.html2pdf().set(opcoes).from(secoes[0]).toPdf();
        if (progresso) progresso(1, secoes.length);
        for (let i = 1; i < secoes.length; i++) {
            const el = secoes[i];
            tarefa = tarefa.get('pdf').then(pdf => { pdf.addPage(); if (progresso) progresso(i + 1, secoes.length); })
                .from(el).toContainer().toCanvas().toPdf();
        }
        // O Blob nasce dentro do iframe: copia para esta janela antes de o iframe sair (um Blob de
        // iframe removido não se lê mais).
        const blobIframe = await tarefa.outputPdf('blob');
        const blob = new Blob([await blobIframe.arrayBuffer()], { type: 'application/pdf' });
        window.__ultimoPdfFichasTutoria = blob;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = nomeArquivo;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return nomeArquivo;
    } finally {
        iframe.remove();
    }
}


// ---------------------------------------------------------------------------------------
// Revisar os registros que JÁ estão salvos (botão "✍ Revisar textos" na tela Tutoria).
// ---------------------------------------------------------------------------------------
// Acha os meus registros com "o(a)", "do(a)", "ele(a)", "aluno/a"...; concorda pelo gênero do
// tutorado (nome, Anexo ou escolha no lote) e, quando o gênero é incerto, a IA reescreve sem
// marca de gênero. Nomes nunca vão para a IA. O texto anterior fica em textoAntesRevisao.
function tlEncontrosComMarca() {
    if (typeof temMarcaGenero !== 'function') return [];
    return (data.encontros || []).filter(e => e && !e.faltou && (temMarcaGenero(e.tema) || temMarcaGenero(e.resumo)));
}
// "Revisar todos": todos os meus registros ainda não revisados (revisaoGenero) e os que têm marca.
function tlEncontrosParaRevisar() {
    if (typeof temMarcaGenero !== 'function') return [];
    return (data.encontros || []).filter(e => e && !e.faltou && String(e.resumo || '').trim()
        && (!e.revisaoGenero || temMarcaGenero(e.tema) || temMarcaGenero(e.resumo)));
}

async function revisarGeneroTutoria() {
    if (typeof temMarcaGenero !== 'function' || typeof concordarGenero !== 'function') {
        alert('A revisão não carregou (arquivo genero_texto.js). Recarregue a página e tente de novo.');
        return;
    }
    const lista = tlEncontrosParaRevisar();
    if (!lista.length) { alert('Todos os registros de tutoria já foram revisados.'); return; }
    const btn = document.getElementById('btnRevisarGeneroTutoria');
    const txtBtn = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '✍ Revisando... ⏳'; }
    const nomesTodos = [].concat((data.tutorados || []).map(t => t.nome_estudante), (data.estudantes || []).map(e => e.nome_completo)).filter(Boolean);
    const trabalho = lista.map(e => {
        const t = tlTutoradoPorId(e.tutoradoId);
        const g = e.coletiva ? '' : tlGeneroDoTutorado(t);
        const nome = (!e.coletiva && t && typeof primeiroNomeBonito === 'function') ? primeiroNomeBonito(t.nome_estudante) : '';
        const r = { e, coletivo: !!e.coletiva, genero: g, primeiroNome: nome, nomes: nomesTodos,
            tema: concordarGenero(e.tema, g, nome), resumo: concordarGenero(e.resumo, g, nome) };
        r.local = !temMarcaGenero(r.tema) && !temMarcaGenero(r.resumo);
        return r;
    });
    // Todos vão para a IA (confere também "o estudante" escrito para uma menina).
    let erro = '';
    if (typeof chamarIAEstruturada !== 'function') erro = 'a IA não está disponível neste aparelho';
    else {
        try {
            await tlRevisarGeneroIA(trabalho, (feito, total) => { if (btn) btn.textContent = `✍ Revisando ${feito}/${total}... ⏳`; });
        } catch (e) { erro = (e && e.message) || String(e); console.warn('[Tutoria] revisão de gênero:', e); }
    }
    if (btn) { btn.disabled = false; btn.textContent = txtBtn; }

    // Texto final de cada registro: o que a IA devolveu, ou o ajuste local quando a IA não mexeu.
    const mudados = trabalho.filter(r => r.tema !== r.e.tema || r.resumo !== r.e.resumo);
    const pendentes = trabalho.filter(r => temMarcaGenero(r.tema) || temMarcaGenero(r.resumo));
    const prontos = trabalho.filter(r => !pendentes.includes(r));
    const hoje = typeof getTodayString === 'function' ? getTodayString() : new Date().toISOString().slice(0, 10);
    const motivo = erro ? `a IA não respondeu (${erro})` : 'a IA não reescreveu esses textos';

    if (!mudados.length && !pendentes.length) {
        prontos.forEach(r => { r.e.revisaoGenero = hoje; tlCarimbar(r.e); });
        await persistirDados(); if (typeof renderTutoria === 'function') renderTutoria();
        alert(`Os ${prontos.length} registro(s) já estavam certos. Nada a mudar.`);
        return;
    }
    if (!mudados.length) {
        alert(`Nada mudou: ${pendentes.length} registro(s) ainda têm "o(a)" ou parecido, porque ${motivo}. Tente de novo; eles continuam no botão.`);
        return;
    }
    const ex = mudados.find(r => !r.local) || mudados[0];
    const corte = (t) => String(t).length > 160 ? String(t).slice(0, 157) + '...' : String(t);
    if (!confirm(`Ajustar ${mudados.length} registro(s)?\n\n` +
        `Exemplo:\nANTES: ${corte(ex.e.resumo)}\nDEPOIS: ${corte(ex.resumo)}` +
        (pendentes.length ? `\n\n${pendentes.length} registro(s) ficam como estão, porque ${motivo}.` : ''))) return;

    prontos.forEach(r => { r.e.revisaoGenero = hoje; tlCarimbar(r.e); });
    mudados.forEach(r => {
        if (!r.e.textoAntesRevisao) r.e.textoAntesRevisao = { tema: r.e.tema, resumo: r.e.resumo };
        r.e.tema = r.tema;
        r.e.resumo = r.resumo;
        if (!pendentes.includes(r)) r.e.revisaoGenero = hoje;
        tlCarimbar(r.e);
    });
    await persistirDados();
    await tlEspelharNaEscola(mudados.map(r => r.e));
    if (typeof renderTutoria === 'function') renderTutoria();
    alert(`${mudados.length} registro(s) ajustados.` + (pendentes.length ? ` ${pendentes.length} ficaram com gênero incerto (${motivo}); toque de novo para tentar.` : ''));
}
