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
// opts: { datasColetivas:{dia:{...}}, datasIndividuais:[dia], tutorados:[t], encontros (existentes),
//         agendamentos, usarAgendamentos, porDia, faltou(t, dia) }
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

    const porDia = Math.max(1, parseInt(opts.porDia, 10) || 1);
    const ordemNome = (a, b) => String(a.nome_estudante || '').localeCompare(String(b.nome_estudante || ''), 'pt-BR');
    (opts.datasIndividuais || []).filter(d => !coletivas[d]).sort().forEach(dia => {
        const escolhidos = [];
        if (opts.usarAgendamentos) {
            (opts.agendamentos || []).filter(a => a.data === dia && a.tutoradoId != null)
                .sort((a, b) => String(a.inicio || '').localeCompare(String(b.inicio || '')))
                .forEach(a => {
                    const t = tutorados.find(x => x.id == a.tutoradoId);
                    if (t && !escolhidos.includes(t) && !temRegistro(t, dia)) escolhidos.push(t);
                });
        }
        const resto = tutorados.filter(t => !escolhidos.includes(t) && !temRegistro(t, dia))
            .sort((a, b) => (conta[a.id] - conta[b.id]) || ordemNome(a, b));
        while (escolhidos.length < porDia && resto.length) escolhidos.push(resto.shift());
        escolhidos.forEach(t => {
            conta[t.id]++;
            itens.push({ data: dia, tipo: 'individual', tutoradoIds: [t.id], faltas: faltou(t, dia) ? [t.id] : [], incluir: true, tema: '', resumo: '' });
        });
    });
    return itens.sort((a, b) => a.data.localeCompare(b.data) || (a.tipo === 'coletivo' ? -1 : 1));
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
                item.resumo = contexto && contexto.anon ? contexto.anon(ref.resumo || '') : (ref.resumo || '');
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

// Anonimizador: nomes de estudantes viram [ESTUDANTE] (o alvo) ou "um colega".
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
    return (texto) => regras.reduce((t, re) => t.replace(re, (m, antes) => antes + 'um(a) estudante'), String(texto || ''));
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
        return `#${n} | ${tlDataBr(item.data)} | INDIVIDUAL com ${info.rotulo} | ${info.texto}`;
    });
    return `Você é professor(a) tutor(a) de uma escola estadual de São Paulo (Programa de Ensino Integral / tutoria) e precisa registrar os encontros de tutoria já realizados.

Escreva o TEMA e o RESUMO de cada encontro abaixo, como o tutor anotaria no registro de tutoria.

Regras:
- COLETIVO: use como base o que os outros tutores registraram naquele dia (o tema da escola foi o mesmo). Reescreva com suas palavras, para o grupo de tutorados, sem citar estudantes.
- INDIVIDUAL: personalize com as informações do estudante (ocorrências, faltas, projeto de vida). Se houver ocorrência recente, trate dela com cuidado (reflexão, combinados, apoio), sem expor colegas. Se não houver nada, escolha um tema comum de tutoria (projeto de vida, rotina de estudos, desempenho, frequência, emoções) e varie entre os encontros do mesmo estudante.
- Não invente fatos concretos que não estejam nos dados (notas, diagnósticos, conversas com família). Pode descrever o que foi conversado e combinado de forma plausível.
- Nunca escreva nomes: use "o(a) estudante". Os rótulos E1, E2... são só para você.
- Tema curto (até 6 palavras). Resumo com 2 ou 3 frases, linguagem simples e profissional, no passado.

Encontros:
${linhas.join('\n')}

Retorne APENAS um JSON válido, sem markdown: {"itens":[{"n":0,"tema":"...","resumo":"..."}]}`;
}

function tlAplicarRespostaIA(itens, resposta) {
    const lista = (resposta && Array.isArray(resposta.itens)) ? resposta.itens : (Array.isArray(resposta) ? resposta : []);
    let aplicados = 0;
    lista.forEach((r, i) => {
        const n = (r && r.n != null) ? parseInt(r.n, 10) : i;
        const item = itens[n];
        if (!item || !r) return;
        const tema = String(r.tema || '').replace(/\s+/g, ' ').trim();
        const resumo = String(r.resumo || '').replace(/\s+/g, ' ').trim();
        if (!tema || !resumo) return;
        item.tema = tema.replace(/\[\s*ESTUDANTE\s*\]/gi, 'o(a) estudante');
        item.resumo = resumo.replace(/\[\s*ESTUDANTE\s*\]/gi, 'o(a) estudante');
        item.porIA = true;
        aplicados++;
    });
    return aplicados;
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
                #modalTutoriaLote .tl-chip.faltou { background:#fed7d7; border-color:#fc8181; color:#9b2c2c; text-decoration:line-through; }
                #modalTutoriaLote .tl-item input[type=text], #modalTutoriaLote .tl-item textarea { margin:3px 0 0; }
                #modalTutoriaLote .tl-item textarea { min-height:56px; }
                #modalTutoriaLote .tl-ref { font-size:12px; color:#5f6b7f; margin:2px 0 4px; }
                #modalTutoriaLote .tl-resumo { font-size:13px; color:#1f55ad; margin:8px 0; }
                #modalTutoriaLote .tl-acoes { display:flex; gap:8px; flex-wrap:wrap; margin:10px 0; }
            </style>
            <p style="font-size:13px; color:#5f6b7f; margin-top:0;">Cria os registros de tutoria que faltam no período. Os dias de <strong>tutoria coletiva</strong> são descobertos pelos registros do sistema (coletivas dos outros tutores, mesmo tema lançado para vários estudantes no dia, suas coletivas e a agenda); os outros dias de tutoria viram <strong>atendimentos individuais</strong>. Quem faltou na escola no dia fica marcado como ausente. Você revisa tudo antes de salvar.</p>
            <div class="tl-linha">
                <label>De:<input type="date" id="tlDe"></label>
                <label>Até:<input type="date" id="tlAte"></label>
                <label>Individuais por dia:<input type="number" id="tlPorDia" min="1" max="10" value="2"></label>
            </div>
            <div style="margin-top:8px; font-size:13px;"><strong>Dias de tutoria (individuais):</strong>
                <span class="tl-dias" id="tlDias">${[1, 2, 3, 4, 5].map(d => `<label><input type="checkbox" value="${d}"> ${TL_DIAS[d]}</label>`).join('')}</span>
                <div id="tlDiasDica" style="font-size:12px; color:#5f6b7f;"></div>
            </div>
            <label class="tl-op"><input type="checkbox" id="tlUsarAgend" checked> Nos dias com agendamento, atender quem estava agendado</label>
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
    return { calCtx, grade: g.gradeHoraria || [] };
}

async function abrirTutoriaLote() {
    const tutorados = getTutoradosValidos();
    if (!tutorados.length) return alert('Você não possui tutorados cadastrados.');
    tlGarantirModal();

    const hoje = getTodayString();
    const bims = (data.configBimestres || []).filter(b => b && b.inicio && b.fim);
    const bimAtual = bims.find(b => hoje >= b.inicio && hoje <= b.fim);
    document.getElementById('tlDe').value = bimAtual ? bimAtual.inicio : tlSomaDias(hoje, -30);
    document.getElementById('tlAte').value = hoje;
    document.getElementById('tlAte').max = hoje;
    document.getElementById('tlPrevia').innerHTML = '';
    document.getElementById('tlAviso').textContent = '';
    document.getElementById('tlBtnDesfazer').style.display = tlUltimoLote() ? '' : 'none';
    showModal('modalTutoriaLote');

    // Dias da semana da tutoria pela grade (o que o gestor marcou ou o professor escolheu).
    const { grade } = await tlCarregarCalendario();
    const meus = data.horariosAulas || [];
    const blocos = grade.filter(g => g.tipo === 'tutoria' || ((!g.tipo || g.tipo === '') && meus.some(a => a.id_bloco == g.id && a.tipo === 'tutoria')));
    const dias = new Set(blocos.map(b => Number(b.diaSemana)));
    document.querySelectorAll('#tlDias input').forEach(cb => { cb.checked = dias.has(Number(cb.value)); });
    document.getElementById('tlDiasDica').textContent = dias.size
        ? 'Marcados pela sua grade de horários.'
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
        const { calCtx } = await tlCarregarCalendario();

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
        const coletivas = tlDiasColetivos(coletivasPre);
        const marcarFaltas = document.getElementById('tlMarcarFaltas').checked;

        const listasOcorrencias = [data.ocorrencias || [], (gestor && gestor.ocorrencias) || []]
            .concat(contribuicoes.map(c => (c.dados && c.dados.ocorrencias) || []));

        const datasInd = tlDatasDoPeriodo(de, ate, diasSemana, calCtx);
        const itens = tlMontarPlano({
            datasColetivas: coletivas, datasIndividuais: datasInd, tutorados,
            encontros: data.encontros || [], agendamentos: data.agendamentos || [],
            usarAgendamentos: document.getElementById('tlUsarAgend').checked,
            porDia: document.getElementById('tlPorDia').value,
            faltou: (t, dia) => marcarFaltas && tlFaltouNoDia(t.id_estudante_origem, dia, fontes)
        });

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
            de, ate, tutorados, itens, coletivas, fontes, anon, ocorrenciasDe,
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
        tlTextosPadrao(itens, { anon, ocorrenciasDe });

        const nCol = itens.filter(i => i.tipo === 'coletivo').length;
        const nInd = itens.length - nCol;
        aviso.textContent = itens.length
            ? `${nCol} encontro(s) coletivo(s) encontrado(s) nos registros do sistema e ${nInd} atendimento(s) individual(is). Os textos abaixo são prontos; use "✨ Escrever com IA" para personalizar com ocorrências e faltas.`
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
            }).join('');
            const ref = col && item.referencia
                ? `<div class="tl-ref">👥 Coletiva pelos registros do sistema: ${tlEsc((item.referencia.fontes || []).join('; '))}${item.referencia.tutores ? ' (' + item.referencia.tutores + ' tutor(es))' : ''}${item.referencia.registros[0] ? ' — tema: "' + tlEsc(item.referencia.registros[0].tema) + '"' : ''}</div>` : '';
            const ocs = !col && _tl.ocorrenciasDe ? _tl.ocorrenciasDe(item.tutoradoIds[0], item.data) : [];
            const refOc = ocs.length ? `<div class="tl-ref">⚠ ${ocs.length} ocorrência(s) no período até este dia</div>` : '';
            return `
            <div class="tl-item ${col ? 'coletivo' : ''} ${item.incluir ? '' : 'fora'}" data-n="${n}">
                <div class="tl-cab">
                    <input type="checkbox" ${item.incluir ? 'checked' : ''} onchange="tlIncluir(${n}, this.checked)" title="Incluir este encontro">
                    <strong>${tlDataCurta(item.data)}</strong>
                    <span class="tl-tag">${col ? 'COLETIVO · ' + item.tutoradoIds.length + ' tutorados' : 'INDIVIDUAL'}</span>
                    ${item.porIA ? '<span style="font-size:11px; color:#5f6b7f;">✨ IA</span>' : ''}
                </div>
                ${ref}${refOc}
                <div class="tl-chips">${chips}</div>
                <input type="text" value="${tlEsc(item.tema)}" placeholder="Tema" oninput="tlCampo(${n}, 'tema', this.value)">
                <textarea placeholder="Resumo" oninput="tlCampo(${n}, 'resumo', this.value)">${tlEsc(item.resumo)}</textarea>
            </div>`;
        }).join('')}`;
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
            aplicados += tlAplicarRespostaIA(parte, resp);
        }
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
    const regs = (data.encontros || []).filter(e => e.lote === lote);
    const quando = new Date(parseInt(lote.replace('lote_', ''), 10));
    if (!confirm(`Apagar os ${regs.length} registro(s) criados no lote de ${quando.toLocaleString('pt-BR')}?`)) return;
    data.encontros = (data.encontros || []).filter(e => e.lote !== lote);
    await persistirDados();
    await tlEspelharNaEscola(regs, true);
    document.getElementById('tlBtnDesfazer').style.display = tlUltimoLote() ? '' : 'none';
    alert(`${regs.length} registro(s) apagados.`);
    if (typeof renderTutoria === 'function') renderTutoria();
}
