// genero_texto.js — concordância de gênero nos textos sobre um estudante.
//
// Pedido do Rafael (10/12/2026): textos de tutoria com "o(a) estudante" denunciam texto genérico.
//  - generoPeloNome(nome): 'f' | 'm' | '' pelo primeiro nome. Só responde quando dá para ter
//    certeza (lista de nomes comuns no Brasil + terminações seguras); nome que serve aos dois
//    (Ariel, Darci, Alex...) ou desconhecido fica '' e o texto é escrito SEM marca de gênero.
//  - concordarGenero(texto, genero, primeiroNome): troca as marcas "o(a)", "do(a)", "ele(a)",
//    "dedicado(a)", "o/a"... pela forma certa. Sem gênero, só resolve o que dá para resolver
//    sem errar (pelo nome do estudante); o resto fica para a IA reescrever.
//  - temMarcaGenero(texto): o texto ainda tem alguma dessas marcas?
//  - mascararNomes / voltarNomes: troca nomes por [N0], [N1]... para mandar à IA e devolve depois.
// Partes puras: testadas em testes/teste-genero-texto.js (node, sem navegador).

const GT_FEMININOS = new Set(`
adriana adriele adrielly agatha agata alana alanis alessandra alice aline alícia alicia allana
amanda amelia amélia ana anabela anabelle analu anaís anais andressa andreia andréia andrielly
angela ângela angelica angélica anne antonella antonia antônia aparecida ariane arielly
aurora ayla aylla barbara bárbara beatriz bella bianca brenda bruna brunna camila camilly
carla carolina caroline cassia cássia catarina cecilia cecília celia célia charlotte chloe
cintia cíntia clara clarice clarissa claudia cláudia cristiane cristina daiane daniela daniele
danielle danielly debora débora denise diana dora duda edite eduarda elaine eliane elisa
elisabete eloa eloá eloisa eloísa emanuelle emanuelly emilly emily esther ester estela
evelyn evellyn fabiana fernanda flavia flávia gabriela gabriele gabrielle gabrielly geovana
giovana giovanna gisele giselle glória gloria graziela heloisa heloísa helena hellen hevelyn
ingrid iris íris isabel isabela isabella isabelle isabelly isadora isis ísis ivone jamile
janaina janaína jaqueline jasmin jéssica jessica joana joyce julia júlia juliana julie
kamila kamilly karen karina karolina karoline kauane kauany kelly kemilly lara larissa laura
lavinia lavínia leandra leila leticia letícia liana lidia lídia lilian lis livia lívia lorena
lorrane lorraine luana lucia lúcia luciana luisa luísa luiza lunna luna maiara maisa maísa
maite maitê manuela manuella mara marcela marcia márcia maria mariana mariane marina marta
melissa mia micaela michele michelle milena mirela miriam mônica monica nadia nádia natalia
natália natalie natasha nathalia nathália nayara nicole nicolle noemi olivia olívia paloma
pamela pâmela patricia patrícia paula paulina pietra poliana priscila priscilla rafaela
raissa raíssa raquel rayane rayssa rebeca rebecca regina renata rita roberta rosa rosana
sabrina samara samira sara sarah silvia sílvia simone sofia sophia sophie stefany stephany
stella suelen sueli suzana tainá taina tainara taís tais talita tamires tatiana tayná tayna
telma thais thaís thalita thayná valentina valeria valéria vanessa vera veronica verônica
victoria vitoria vitória vivian viviane monique erica érica francisca rebeka emanuella yasmin yasmim yara yasmine yolanda zoe zoé
`.trim().split(/\s+/));

const GT_MASCULINOS = new Set(`
abel abner adriano adrian adrien adryan afonso alan alberto alessandro alexandre alef alexsandro
alisson allan anderson andré andre andrey angelo ângelo anthony antony antonio antônio arthur
artur augusto benício benicio benjamin bento bernardo breno bruno caio calebe camilo carlos
cauã caua cauan cauê caue césar cesar christian cristian cristiano cristopher claudio cláudio
daniel danilo davi david davy diego diogo douglas eduardo elias emanuel emanoel enrico enzo
eric erick erik ezequiel fabiano fabio fábio fabrício fabricio felipe fellipe fernando filipe
flavio flávio francisco frederico gabriel george geovane geovanni gerson gilberto giovane
giovani giovanni guilherme gustavo heitor henrique henry hugo iago ian icaro ícaro igor isaac
isaque israel italo ítalo jefferson jhonatan joão joao joaquim joel jonas jonatas jonathan
jorge josé jose josué josue juan julio júlio juliano kaike kaio kaique kauã kaua kauan kauê
kaue kevin kleber leandro leonardo leo léo levi lorenzo lucas luciano luis luís luiz marcelo
marcio márcio marco marcos mário mario mateus matheus mathias matias maurício mauricio
miguel moisés moises murilo natan nathan nicolas nícolas nicollas noah oliver otávio otavio
pablo patrick paulo pedro pietro rafael raul renan renato ricardo rodrigo rogério rogerio
ronaldo rubens ruan ryan ryann samuel sandro sebastião sebastiao sergio sérgio silas thales
thiago tiago théo theo thomas tomás tomas tobias valentim vicente victor vitor vinícius vinicius
wagner walter washington wellington wesley william willian yago yan yuri wallace kalebe caleb
`.trim().split(/\s+/));

// Nomes usados para os dois (ou que mudam de região para região): nunca adivinhar.
const GT_AMBIGUOS = new Set(`
alex ariel darci jaci juraci cris kim sasha sacha andrea andréa eli francis jean dominique valdeci
deni gabi dani muriel rafa fran jesse jessé ivani ivanei luca noa nicola sam rubi sol
`.trim().split(/\s+/));

function gtNormalizar(s) {
    return String(s || '').toLowerCase().trim();
}
function gtSemAcento(s) {
    return gtNormalizar(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// 'f' | 'm' | ''  (vazio = não dá para ter certeza → texto sem marca de gênero)
function generoPeloNome(nome) {
    const primeiro = gtNormalizar(String(nome || '').split(/\s+/)[0] || '').replace(/[^\p{L}]/gu, '');
    if (!primeiro || primeiro.length < 2) return '';
    const sem = gtSemAcento(primeiro);
    if (GT_AMBIGUOS.has(primeiro) || GT_AMBIGUOS.has(sem)) return '';
    if (GT_FEMININOS.has(primeiro) || GT_FEMININOS.has(sem)) return 'f';
    if (GT_MASCULINOS.has(primeiro) || GT_MASCULINOS.has(sem)) return 'm';
    // Terminações seguras para nomes fora da lista.
    if (/(son|ton|ilson|elson|nilo|ardo|aldo|erto|iano|inho|ique|uel|iel)$/.test(sem)) return 'm';
    if (/(lly|llyn|lyn|ellen|ely|elly|ielly|illy|ane|any|ani|ine|ete|ette|ise|isse|ença|enza|iana|iele|ielle|ina|ina|ita|ara|ena|ana|ia|ssa|lla|ela)$/.test(sem)) return 'f';
    if (/o$/.test(sem) && !/(rio|cio)$/.test(sem)) return 'm'; // Rosário/Socorro ficam de fora
    if (/a$/.test(sem) && !/(ua|ca|ja|ha|ma)$/.test(sem)) return 'f'; // Joshua, Luca, Ezequia...
    return '';
}

// Primeiro nome com a capitalização de nome próprio ("ANA CLARA" → "Ana").
function primeiroNomeBonito(nome) {
    const p = String(nome || '').trim().split(/\s+/)[0] || '';
    return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
}

// Formas "x(a)", "x(as)", "x(à)", "x/a", "ele(a)", "ele/ela", "um(a)", "o/a", "@" no fim de palavra.
const GT_RE_MARCA = /[\p{L}]+\s?\((?:a|as|o|os|à|ã|ã|ela|elas|uma|à)\)|\b(?:o|a|os|as|um|uma|do|da|dos|das|no|na|ao|à|pelo|pela|ele|ela|dele|dela|nele|nela|seu|sua|este|esta|esse|essa|aquele|aquela)\s?\/\s?(?:o|a|os|as|um|uma|do|da|dos|das|no|na|ao|à|pelo|pela|ele|ela|dele|dela|nele|nela|seu|sua|este|esta|esse|essa|aquele|aquela)\b|\b[\p{L}]+(?:o|a)\/(?:a|o)\b|\b[\p{L}]+@/iu;

function temMarcaGenero(texto) {
    return GT_RE_MARCA.test(String(texto || ''));
}

// Forma feminina de uma palavra masculina terminada em o/os (dedicado → dedicada, do → da).
function gtFeminino(base, sufixo) {
    const plural = /s$/i.test(sufixo || '') || /os$/i.test(base);
    const raiz = base.replace(/os$/i, '').replace(/o$/i, '').replace(/ele$/i, 'el');
    const esp = { o: 'a', ao: 'à', do: 'da', no: 'na', pelo: 'pela', um: 'uma', ele: 'ela', dele: 'dela', nele: 'nela', seu: 'sua',
        este: 'esta', esse: 'essa', aquele: 'aquela', os: 'as', dos: 'das', nos: 'nas', aos: 'às', pelos: 'pelas' };
    const k = base.toLowerCase();
    if (esp[k]) return gtCaixa(base, esp[k]);
    if (/(or|ês|es)$/i.test(base)) return base + (plural ? 'as' : 'a'); // professor(a), português(a)
    return raiz + (plural ? 'as' : 'a');
}
function gtCaixa(modelo, palavra) {
    if (modelo === modelo.toUpperCase() && modelo.length > 1) return palavra.toUpperCase();
    if (modelo.charAt(0) === modelo.charAt(0).toUpperCase()) return palavra.charAt(0).toUpperCase() + palavra.slice(1);
    return palavra;
}

// Troca as marcas de gênero pela forma certa. genero: 'f' | 'm' | ''.
// Sem gênero: "o(a) estudante" vira o primeiro nome; o resto fica como está (para a IA).
function concordarGenero(texto, genero, primeiroNome) {
    let t = String(texto || '');
    if (!t) return t;
    if (genero === 'f' || genero === 'm') {
        const f = genero === 'f';
        // ao(à) / à(ao)
        t = t.replace(/\b(ao|Ao|AO)\s?\(\s?à\s?\)/g, (m, ao) => f ? gtCaixa(ao, 'à') : ao);
        // palavra(a) / palavra(as) / palavra(o)  — dedicado(a), o(a), do(a), um(a), professor(a), ele(a)
        t = t.replace(/([\p{L}]+)\s?\(\s?(a|as|o|os|ela|uma)\s?\)/giu, (m, base, suf) => {
            if (/^(ela|uma)$/i.test(suf)) return f ? gtCaixa(base, suf.toLowerCase()) : base;
            if (/^os?$/i.test(suf)) return f ? base : gtCaixa(base, base.replace(/as?$/i, /s$/i.test(suf) ? 'os' : 'o'));
            return f ? gtFeminino(base, suf) : base;
        });
        // aluno/a, dedicado/a, aluno(a) já foi acima
        t = t.replace(/([\p{L}]+)o\/a\b/gu, (m, raiz) => raiz + (f ? 'a' : 'o'));
        t = t.replace(/([\p{L}]+)os\/as\b/gu, (m, raiz) => raiz + (f ? 'as' : 'os'));
        // o/a, ele/ela, do/da (qualquer ordem)
        t = t.replace(/\b([\p{L}]+)\s?\/\s?([\p{L}]+)\b/gu, (m, a, b) => {
            const par = [a, b];
            const fem = par.find(x => /a$|as$|ela$|à$/i.test(x));
            const mas = par.find(x => x !== fem);
            if (!fem || !mas) return m;
            const fm = gtSemAcento(gtFeminino(mas, '')), ff = gtSemAcento(fem);
            if (fm !== ff && !(mas.length <= 3 && fem.length <= 3)) {
                // aluno/aluna, dedicado/dedicada
                if (gtSemAcento(mas).replace(/o$/, '') !== ff.replace(/a$/, '')) return m;
            }
            return f ? fem : mas;
        });
        // alun@
        t = t.replace(/\b([\p{L}]+)@/gu, (m, raiz) => raiz + (f ? 'a' : 'o'));
        return t;
    }
    // Gênero incerto: só o que dá para trocar pelo nome sem errar.
    const nome = String(primeiroNome || '').trim();
    if (!nome) return t;
    const pre = {
        'o': '', 'do': 'de ', 'no': 'em ', 'ao': 'a ', 'pelo': 'por ', 'com o': 'com ', 'para o': 'para '
    };
    t = t.replace(/\b(com o|para o|pelo|do|no|ao|o)\s?\(\s?(?:a|à)\s?\)\s+(estudante|aluno|tutorado|jovem)(?:\/a|\s?\(a\))?(?![\p{L}])/giu, (m, art) => {
        const k = art.toLowerCase();
        const rep = (pre[k] != null ? pre[k] : '') + nome;
        return art.charAt(0) === art.charAt(0).toUpperCase() && art.charAt(0) !== art.charAt(0).toLowerCase() ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep;
    });
    t = t.replace(/\b(o|a)\s?\/\s?(a|o)\s+(estudante)\b/giu, () => nome);
    return t;
}

// Troca nomes por [N0], [N1]... (o nome nunca vai para a IA). Devolve { texto, nomes }.
function mascararNomes(texto, nomes, base) {
    const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lista = [], meio = [];
    (nomes || []).forEach(n => {
        const nome = String(n || '').trim();
        if (!nome) return;
        lista.push(nome);
        const p = nome.split(/\s+/);
        if (p[0] && p[0].length >= 3) lista.push(p[0]);
        if (p.length > 1 && p[p.length - 1].length >= 4) lista.push(p[p.length - 1]);
        // Nomes do meio (Ana CLARA): só com inicial maiúscula, para não pegar "clara", "rosa"...
        p.slice(1, -1).forEach(x => { if (x.length >= 3) meio.push(x.charAt(0).toUpperCase() + x.slice(1).toLowerCase()); });
    });
    const unicos = Array.from(new Set(lista)).sort((a, b) => b.length - a.length);
    const achados = base || [];
    let t = String(texto || '');
    const regras = unicos.map(n => new RegExp('(^|[^\\p{L}\\[])' + esc(n) + '(?![\\p{L}\\]])', 'giu'))
        .concat(Array.from(new Set(meio)).map(n => new RegExp('(^|[^\\p{L}\\[])' + esc(n) + '(?![\\p{L}\\]])', 'gu')));
    regras.forEach(re => {
        t = t.replace(re, (m, antes) => {
            const orig = m.slice(antes.length);
            let k = achados.indexOf(orig);
            if (k === -1) { achados.push(orig); k = achados.length - 1; }
            return antes + '[N' + k + ']';
        });
    });
    return { texto: t, nomes: achados };
}
function voltarNomes(texto, nomes) {
    return String(texto || '').replace(/\[N(\d+)\]/g, (m, k) => (nomes && nomes[k] != null) ? nomes[k] : m);
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { generoPeloNome, concordarGenero, temMarcaGenero, mascararNomes, voltarNomes, primeiroNomeBonito };
}
