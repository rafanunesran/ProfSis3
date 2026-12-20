// ============================================================================
//  ACOMPANHAMENTO PEDAGÓGICO — lógica pura (sem tela, sem `data`), testada no Node
//  (testes/teste-acompanhamento.js). A tela fica em acompanhamento.js.
//
//  O que tem aqui:
//   - classificação de risco do estudante (radar de alerta precoce);
//   - faltas consecutivas nos dias de aula da turma (busca ativa);
//   - texto do parecer de pré-conselho montado só com o que está registrado (sem IA);
//   - sorteio de estudante sem repetir;
//   - formato do temporizador.
//
//  Critérios (combinados com a prática de coordenação):
//   - presença abaixo de 75% no ano: risco de retenção por frequência (LDB, art. 24, VI);
//     abaixo de 85%: atenção.
//   - 3 ou mais dias de aula seguidos com falta: busca ativa; 2: atenção.
//   - média parcial do bimestre abaixo de 5: risco; abaixo de 6: atenção.
//   - 3 ou mais ocorrências disciplinares no bimestre: risco; 1 ou 2: atenção.
//   - 2 ou mais compensações de ausência pendentes: atenção.
//   - 2 ou mais atividades sem nota no bimestre: atenção (pode ser falta de entrega).
//   Três ou mais pontos de atenção juntos também viram risco.
// ============================================================================

const ACOMP_LIMITES = {
    presencaRisco: 75, presencaAtencao: 85,
    consecRisco: 3, consecAtencao: 2,
    mediaRisco: 5, mediaAtencao: 6,
    ocorrRisco: 3,
    compAtencao: 2,
    semNotaAtencao: 2,
    atencoesViramRisco: 3
};

// Limites que a gestão pode mudar em Registros › Configurações (data.limitesRadar, documento
// em claro: só números). O que faltar ou vier fora da faixa volta ao padrão acima.
const ACOMP_LIMITES_FAIXA = {
    presencaRisco: [1, 100], presencaAtencao: [1, 100],
    consecRisco: [1, 30], consecAtencao: [1, 30],
    mediaRisco: [0, 10], mediaAtencao: [0, 10],
    ocorrRisco: [1, 30], compAtencao: [1, 30], semNotaAtencao: [1, 30],
    atencoesViramRisco: [2, 6]
};
function acompNormalizarLimites(bruto) {
    const o = Object.assign({}, ACOMP_LIMITES);
    if (!bruto || typeof bruto !== 'object') return o;
    Object.keys(ACOMP_LIMITES_FAIXA).forEach(k => {
        const n = acompNumero(bruto[k]);
        const f = ACOMP_LIMITES_FAIXA[k];
        if (n !== null && n >= f[0] && n <= f[1]) o[k] = n;
    });
    // A faixa de atenção nunca fica mais apertada que a de risco.
    if (o.presencaAtencao < o.presencaRisco) o.presencaAtencao = o.presencaRisco;
    if (o.mediaAtencao < o.mediaRisco) o.mediaAtencao = o.mediaRisco;
    if (o.consecAtencao > o.consecRisco) o.consecAtencao = o.consecRisco;
    return o;
}

const ACOMP_NIVEIS = {
    risco:   { rotulo: 'Risco',   icone: '🔴', ordem: 0 },
    atencao: { rotulo: 'Atenção', icone: '🟡', ordem: 1 },
    ok:      { rotulo: 'Em dia',  icone: '🟢', ordem: 2 }
};

const ACOMP_ENCAMINHAMENTOS = [
    { id: 'recuperacao',  rotulo: 'Recuperação contínua' },
    { id: 'familia',      rotulo: 'Contato com a família' },
    { id: 'coordenacao',  rotulo: 'Coordenação / orientação' },
    { id: 'buscaAtiva',   rotulo: 'Busca ativa (frequência)' },
    { id: 'aee',          rotulo: 'Avaliação AEE / PEI' },
    { id: 'tutoria',      rotulo: 'Tutoria / projeto de vida' },
    { id: 'monitoria',    rotulo: 'Monitoria entre colegas' },
    { id: 'elogio',       rotulo: 'Elogio / destaque' }
];

const ACOMP_SITUACOES = {
    '': '—',
    adequado: '🟢 Adequado',
    atencao: '🟡 Em atenção',
    critico: '🔴 Crítico'
};

const ACOMP_TIPOS_REGISTRO = {
    familia:     { rotulo: 'Contato com a família', icone: '👪' },
    observacao:  { rotulo: 'Observação de sala',    icone: '👁️' },
    intervencao: { rotulo: 'Intervenção pedagógica', icone: '🧩' },
    elogio:      { rotulo: 'Elogio / avanço',       icone: '⭐' }
};

const ACOMP_MEIOS = ['Telefone', 'WhatsApp', 'Bilhete na agenda', 'Reunião presencial', 'E-mail', 'Outro'];

// Número ou null (aceita "7,5").
function acompNumero(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = parseFloat(String(v).replace(',', '.'));
    return isNaN(n) ? null : n;
}

// Classifica o estudante. `ind` = { presencaPct, faltasConsec, media, ocorrDisc, compPendentes, semNota }.
// Campo null/undefined = sem dado (não conta). Devolve { nivel, motivos: [{nivel, texto}] }.
function acompClassificar(ind, limites) {
    const L = acompNormalizarLimites(limites);
    const i = ind || {};
    const motivos = [];
    const add = (nivel, texto) => motivos.push({ nivel, texto });

    const p = acompNumero(i.presencaPct);
    if (p !== null) {
        if (p < L.presencaRisco) add('risco', `presença de ${Math.round(p)}% no ano (abaixo de ${L.presencaRisco}%)`);
        else if (p < L.presencaAtencao) add('atencao', `presença de ${Math.round(p)}% no ano`);
    }
    const c = acompNumero(i.faltasConsec) || 0;
    if (c >= L.consecRisco) add('risco', `${c} aulas seguidas com falta (busca ativa)`);
    else if (c >= L.consecAtencao) add('atencao', `${c} aulas seguidas com falta`);

    const m = acompNumero(i.media);
    if (m !== null) {
        const mt = String(m.toFixed(1)).replace('.', ',');
        if (m < L.mediaRisco) add('risco', `média parcial ${mt}`);
        else if (m < L.mediaAtencao) add('atencao', `média parcial ${mt}`);
    }
    const o = acompNumero(i.ocorrDisc) || 0;
    if (o >= L.ocorrRisco) add('risco', `${o} ocorrência${o > 1 ? 's' : ''} disciplinar${o > 1 ? 'es' : ''} no bimestre`);
    else if (o >= 1) add('atencao', `${o} ocorrência${o > 1 ? 's' : ''} disciplinar${o > 1 ? 'es' : ''} no bimestre`);

    const cp = acompNumero(i.compPendentes) || 0;
    if (cp >= L.compAtencao) add('atencao', `${cp} compensações de ausência pendentes`);

    const sn = acompNumero(i.semNota) || 0;
    if (sn >= L.semNotaAtencao) add('atencao', `${sn} atividades sem nota`);

    let nivel = 'ok';
    if (motivos.some(x => x.nivel === 'risco')) nivel = 'risco';
    else if (motivos.length >= L.atencoesViramRisco) nivel = 'risco';
    else if (motivos.length) nivel = 'atencao';
    return { nivel, motivos };
}

// Faltas seguidas mais recentes. `diasAula` = datas (AAAA-MM-DD) em que houve chamada na
// turma; `faltas` = Set/array das datas com falta do estudante; `justificadas` = datas de
// atestado (não quebram nem somam). Conta de trás para frente até o primeiro dia presente.
function acompFaltasConsecutivas(diasAula, faltas, justificadas) {
    const f = faltas instanceof Set ? faltas : new Set(faltas || []);
    const j = justificadas instanceof Set ? justificadas : new Set(justificadas || []);
    const dias = Array.from(new Set(diasAula || [])).sort().reverse();
    let n = 0;
    for (const d of dias) {
        if (j.has(d)) continue;
        if (f.has(d)) n++;
        else break;
    }
    return n;
}

// Maior sequência de faltas no período (para o relatório).
function acompMaiorSequencia(diasAula, faltas, justificadas) {
    const f = faltas instanceof Set ? faltas : new Set(faltas || []);
    const j = justificadas instanceof Set ? justificadas : new Set(justificadas || []);
    let maior = 0, atual = 0;
    Array.from(new Set(diasAula || [])).sort().forEach(d => {
        if (j.has(d)) return;
        if (f.has(d)) { atual++; if (atual > maior) maior = atual; } else atual = 0;
    });
    return maior;
}

// Ordena para o radar: risco primeiro, depois atenção; dentro do nível, mais motivos primeiro,
// depois nome.
function acompOrdenar(linhas) {
    return (linhas || []).slice().sort((a, b) => {
        const na = ACOMP_NIVEIS[a.nivel] ? ACOMP_NIVEIS[a.nivel].ordem : 9;
        const nb = ACOMP_NIVEIS[b.nivel] ? ACOMP_NIVEIS[b.nivel].ordem : 9;
        if (na !== nb) return na - nb;
        const ma = (a.motivos || []).length, mb = (b.motivos || []).length;
        if (ma !== mb) return mb - ma;
        return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
    });
}

function acompPrimeiroNome(nome) {
    const p = String(nome || '').trim().split(/\s+/)[0] || '';
    return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
}

function _acompNum1(n) { return String((Math.round(n * 10) / 10).toFixed(1)).replace('.', ','); }

// Parecer do pré-conselho montado só com os dados (sem IA). Texto sem marca de gênero:
// usa o primeiro nome e frases neutras. `ind` como em acompClassificar, mais
// { faltasBim, atrasosBim, ocorrRapidas, elogios, contatosFamilia, nivel }.
function acompSugerirParecer(nome, ind, bim, limites) {
    const L = acompNormalizarLimites(limites);
    const i = ind || {};
    const pn = acompPrimeiroNome(nome) || 'Estudante';
    const frases = [];
    const p = acompNumero(i.presencaPct);
    const fb = acompNumero(i.faltasBim) || 0;
    if (p !== null) {
        let f = `${pn} tem ${Math.round(p)}% de presença no ano`;
        if (p < 75) f += ' (abaixo do mínimo de 75% exigido para aprovação)';
        else if (p < L.presencaRisco) f += ` (abaixo dos ${L.presencaRisco}% que a escola usa como alerta)`;
        f += fb ? ` e ${fb} falta${fb > 1 ? 's' : ''} no ${bim}º bimestre` : `, sem faltas no ${bim}º bimestre`;
        frases.push(f + '.');
    } else if (fb) {
        frases.push(`${pn} tem ${fb} falta${fb > 1 ? 's' : ''} no ${bim}º bimestre.`);
    }
    const c = acompNumero(i.faltasConsec) || 0;
    if (c >= L.consecRisco) frases.push(`Faltou às últimas ${c} aulas seguidas, o que pede busca ativa.`);

    const m = acompNumero(i.media);
    const sn = acompNumero(i.semNota) || 0;
    if (m !== null) {
        let f;
        if (m >= 8) f = `O desempenho nas atividades é muito bom (média parcial ${_acompNum1(m)})`;
        else if (m >= L.mediaAtencao) f = `O desempenho nas atividades é satisfatório (média parcial ${_acompNum1(m)})`;
        else if (m >= L.mediaRisco) f = `O desempenho está no limite (média parcial ${_acompNum1(m)}) e pede acompanhamento`;
        else f = `O desempenho está abaixo do esperado (média parcial ${_acompNum1(m)}) e pede recuperação contínua`;
        if (sn) f += `; ${sn} atividade${sn > 1 ? 's' : ''} ainda sem nota`;
        frases.push(f + '.');
    } else if (sn) {
        frases.push(`Há ${sn} atividade${sn > 1 ? 's' : ''} sem nota lançada.`);
    }
    const od = acompNumero(i.ocorrDisc) || 0;
    const orp = acompNumero(i.ocorrRapidas) || 0;
    if (od) frases.push(`Teve ${od} ocorrência${od > 1 ? 's' : ''} disciplinar${od > 1 ? 'es' : ''} no bimestre.`);
    else if (orp) frases.push(`Teve ${orp} registro${orp > 1 ? 's' : ''} rápido${orp > 1 ? 's' : ''} de comportamento no bimestre, sem ocorrência disciplinar.`);
    else frases.push('Não teve ocorrência disciplinar no bimestre.');
    const at = acompNumero(i.atrasosBim) || 0;
    if (at >= 3) frases.push(`Registrou atraso em ${at} aulas no bimestre.`);
    const cp = acompNumero(i.compPendentes) || 0;
    if (cp) frases.push(`Tem ${cp} ${cp > 1 ? 'compensações' : 'compensação'} de ausência por entregar.`);
    const el = acompNumero(i.elogios) || 0;
    if (el) frases.push(`Recebeu ${el} registro${el > 1 ? 's' : ''} de elogio ou avanço.`);
    const cf = acompNumero(i.contatosFamilia) || 0;
    if (cf) frases.push(`A família foi contatada ${cf} vez${cf > 1 ? 'es' : ''} no bimestre.`);
    return frases.join(' ');
}

// Encaminhamentos sugeridos a partir dos indicadores (o professor confirma).
function acompSugerirEncaminhamentos(ind, limites) {
    const L = acompNormalizarLimites(limites);
    const i = ind || {};
    const s = [];
    const p = acompNumero(i.presencaPct);
    const c = acompNumero(i.faltasConsec) || 0;
    const m = acompNumero(i.media);
    const od = acompNumero(i.ocorrDisc) || 0;
    if ((p !== null && p < L.presencaRisco) || c >= L.consecRisco) s.push('buscaAtiva');
    if (m !== null && m < L.mediaAtencao) s.push('recuperacao');
    if (od >= L.ocorrRisco) s.push('coordenacao');
    if (s.length >= 2 || od >= L.ocorrRisco) s.push('familia');
    if (m !== null && m >= 8.5 && od === 0 && (p === null || p >= 90)) s.push('elogio');
    return Array.from(new Set(s));
}

function acompSituacaoSugerida(nivel) {
    return nivel === 'risco' ? 'critico' : (nivel === 'atencao' ? 'atencao' : 'adequado');
}

// Sorteio sem repetir. `lista` = ids possíveis; `ja` = ids já sorteados nesta rodada.
// Quando todos já saíram, começa rodada nova. `rnd` = função 0..1 (padrão Math.random).
function acompSortear(lista, ja, rnd) {
    const todos = (lista || []).map(String);
    if (!todos.length) return { id: null, ja: [], novaRodada: false };
    const jaSet = new Set((ja || []).map(String).filter(x => todos.includes(x)));
    let restantes = todos.filter(x => !jaSet.has(x));
    let novaRodada = false;
    if (!restantes.length) { restantes = todos.slice(); jaSet.clear(); novaRodada = true; }
    const r = typeof rnd === 'function' ? rnd() : Math.random();
    const id = restantes[Math.min(restantes.length - 1, Math.floor(r * restantes.length))];
    jaSet.add(id);
    return { id, ja: Array.from(jaSet), novaRodada };
}

// "mm:ss" (ou "h:mm:ss") a partir de segundos.
function acompFormatarTempo(seg) {
    const s = Math.max(0, Math.round(seg || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const dois = (x) => String(x).padStart(2, '0');
    return h ? `${h}:${dois(m)}:${dois(r)}` : `${dois(m)}:${dois(r)}`;
}

// Registro de acompanhamento com retorno marcado e ainda não concluído, vencido até `hoje`.
function acompRetornoPendente(reg, hoje) {
    return !!(reg && !reg.removido && reg.retomarEm && !reg.concluido && String(reg.retomarEm) <= String(hoje));
}

// Junta os pré-conselhos que os professores publicaram para a escola (recorte de cada um,
// listaescola.js) numa turma da gestão e bimestre: { idEstudante: [{ disciplina, autorNome,
// situacao, parecer, encaminhamentos }] }, mais a contagem de encaminhamentos da turma.
function acompConsolidarConselho(contribuicoes, turmaGestaoId, bim) {
    const porEst = {};
    const enc = {};
    (contribuicoes || []).forEach(c => {
        const lista = (c && c.dados && c.dados.preConselho) || [];
        lista.forEach(p => {
            if (!p || String(p.id_turma) !== String(turmaGestaoId) || parseInt(p.bimestre) !== parseInt(bim)) return;
            if (!p.situacao && !p.parecer && !(p.encaminhamentos || []).length) return;
            const k = String(p.id_estudante);
            (porEst[k] = porEst[k] || []).push({
                disciplina: p.disciplina || '', autorNome: c.autorNome || p.autorNome || '',
                situacao: p.situacao || '', parecer: p.parecer || '', encaminhamentos: p.encaminhamentos || []
            });
            (p.encaminhamentos || []).forEach(e => { enc[e] = (enc[e] || 0) + 1; });
        });
    });
    Object.keys(porEst).forEach(k => porEst[k].sort((a, b) => String(a.disciplina).localeCompare(String(b.disciplina), 'pt-BR')));
    return { porEstudante: porEst, encaminhamentos: enc };
}

// Situação mais grave entre as disciplinas (para a coluna da gestão).
function acompPiorSituacao(itens) {
    const ordem = { critico: 0, atencao: 1, adequado: 2, '': 3 };
    let pior = '';
    (itens || []).forEach(x => { if ((ordem[x.situacao || ''] ?? 3) < (ordem[pior] ?? 3)) pior = x.situacao; });
    return pior;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        ACOMP_LIMITES, ACOMP_NIVEIS, ACOMP_ENCAMINHAMENTOS, ACOMP_SITUACOES, ACOMP_TIPOS_REGISTRO, ACOMP_MEIOS,
        acompNumero, acompClassificar, acompFaltasConsecutivas, acompMaiorSequencia, acompOrdenar,
        acompPrimeiroNome, acompSugerirParecer, acompSugerirEncaminhamentos, acompSituacaoSugerida,
        acompSortear, acompFormatarTempo, acompRetornoPendente,
        ACOMP_LIMITES_FAIXA, acompNormalizarLimites, acompConsolidarConselho, acompPiorSituacao
    };
}
