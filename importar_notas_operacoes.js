// importar_notas_operacoes.js — LER A PLANILHA DE NOTAS DO PROFESSOR E CASAR COM AS TURMAS.
//
// O QUE CHEGA
//   Uma planilha (.xlsx/.csv) com uma aba (ou um bloco) por turma, no formato que muitos
//   professores já usam:
//       6A | INGLÊS • FECHAMENTO 2026          <- título: turma e disciplina
//       Aluno | Saresp | Tarefa SP | ... | Média 4º bim.
//       Pesos | 0,3    | 0,2       | ... | =SOMA(...)
//       NOME DO ALUNO | 7,5 | 0 | ...
//   Linha de pesos é opcional (sem ela, peso 10 em todas). Colunas de média/total são
//   ignoradas (o EdiProf calcula a própria média). Várias tabelas na mesma aba também
//   valem: cada linha de cabeçalho ("Aluno"/"Nome"/"Estudante") abre um bloco novo.
//
// O QUE SAI
//   Blocos { aba, titulo, codigo, disciplina, bimestre, atividades[{titulo,peso,coluna}],
//   alunos[{nome, notas[]}] } e, para cada bloco, a turma do EdiProf que mais combina
//   (código da turma no título/aba, disciplina e, principalmente, os nomes dos alunos).
//
// Sem navegador e sem banco: roda no Node (testes/teste-importar-planilha-notas.js).

(function () {
'use strict';

function norm(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function normNome(s) { return norm(s).replace(/[0-9]/g, ' ').replace(/\s+/g, ' ').trim(); }

// "6º Ano A", "6A", "6° A - Inglês", "6 ANO A" -> "6A". "1ª Série B EM" -> "1B".
function codigoTurma(s) {
    const t = norm(s).replace(/\b(ANO|ANOS|SERIE|SERIES|EF|EM|TURMA|ENSINO|FUNDAMENTAL|MEDIO)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const m = t.match(/(\d{1,2})\s*([A-Z])\b/);
    return m ? m[1] + m[2] : '';
}

function numero(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).trim().replace(/\s/g, '');
    if (!s || s.startsWith('=')) return null;
    if (!/^-?\d+([.,]\d+)?%?$/.test(s)) return null;
    const n = parseFloat(s.replace(',', '.').replace('%', ''));
    return isNaN(n) ? null : (s.endsWith('%') ? n / 100 : n);
}

const RE_CABECALHO = /^(ALUNO|ALUNA|ALUNOS|NOME|NOMES|ESTUDANTE|ESTUDANTES|NOME DO ALUNO|NOME DO ESTUDANTE|NOME COMPLETO)$/;
const RE_IGNORAR_COLUNA = /^(MEDIA|MEDIAS|TOTAL|SOMA|RESULTADO|SITUACAO|CONCEITO|FALTAS|FREQUENCIA|N|NO|NUMERO|RA)\b/;
const RE_PESOS = /^PESOS?\b/;

function bimestreDe(texto) {
    const m = norm(texto).match(/\b([1-4])\s*O?\s*BIM/);
    return m ? parseInt(m[1]) : null;
}

// abas: [{ nome, linhas: [[célula, ...], ...] }]  ->  blocos
function lerPlanilhaNotas(abas, nomeArquivo) {
    const blocos = [];
    const bimArquivo = bimestreDe(String(nomeArquivo || '').replace(/[_-]/g, ' '));
    (abas || []).forEach(aba => {
        const linhas = (aba.linhas || []).map(l => Array.isArray(l) ? l : []);
        for (let r = 0; r < linhas.length; r++) {
            const linha = linhas[r];
            const colNome = linha.findIndex(c => RE_CABECALHO.test(norm(c)));
            if (colNome < 0) continue;
            // título: a última linha com texto antes do cabeçalho (depois do bloco anterior)
            let titulo = '';
            for (let k = r - 1; k >= 0; k--) {
                const txt = linhas[k].filter(c => c !== null && c !== undefined && String(c).trim() !== '');
                if (!txt.length) { if (titulo) break; else continue; }
                if (txt.some(c => RE_CABECALHO.test(norm(c)))) break;
                if (txt.length <= 2 && typeof txt[0] === 'string') { titulo = String(txt[0]).trim(); break; }
                break;
            }
            // colunas de atividade
            const colunas = [];
            for (let c = colNome + 1; c < linha.length; c++) {
                const cab = linha[c];
                if (cab === null || cab === undefined || String(cab).trim() === '') continue;
                if (RE_IGNORAR_COLUNA.test(norm(cab))) continue;
                colunas.push({ coluna: c, titulo: String(cab).trim().replace(/\s+/g, ' ') });
            }
            // pesos (linha logo abaixo, opcional)
            let r2 = r + 1;
            let pesos = null;
            if (linhas[r2] && RE_PESOS.test(norm(linhas[r2][colNome]))) {
                pesos = colunas.map(c => numero(linhas[r2][c.coluna]));
                r2++;
            }
            // alunos até linha vazia / novo cabeçalho / novo título
            const alunos = [];
            for (; r2 < linhas.length; r2++) {
                const l = linhas[r2];
                const nome = l[colNome];
                if (nome === null || nome === undefined || String(nome).trim() === '') {
                    // linha toda vazia fecha o bloco; nome vazio com algo ao lado também
                    break;
                }
                if (RE_CABECALHO.test(norm(nome))) break;
                if (normNome(nome).length < 3) continue;
                alunos.push({ nome: String(nome).trim().replace(/\s+/g, ' '), notas: colunas.map(c => numero(l[c.coluna])) });
            }
            r = r2 - 1;
            // descarta colunas sem nenhuma nota
            const usadas = colunas.map((c, i) => alunos.some(a => a.notas[i] !== null));
            const somaPesos = (pesos || []).reduce((s, p, i) => s + (usadas[i] && p > 0 ? p : 0), 0);
            const escala = pesos && somaPesos > 0 && somaPesos <= 1.0001 ? 100 : 1; // 0,3 -> 30
            const atividades = [];
            colunas.forEach((c, i) => {
                if (!usadas[i]) return;
                const p = pesos ? pesos[i] : null;
                atividades.push({ titulo: c.titulo, peso: p !== null && p > 0 ? Math.round(p * escala * 100) / 100 : 10, indice: i });
            });
            alunos.forEach(a => { a.notas = atividades.map(at => a.notas[at.indice]); });
            atividades.forEach(at => delete at.indice);
            if (!alunos.length || !atividades.length) continue;

            const partes = titulo.split(/[|•·\-–—]/).map(s => s.trim()).filter(Boolean);
            const codigo = codigoTurma(partes[0] || '') || codigoTurma(aba.nome) || codigoTurma(titulo);
            const disciplina = partes.length > 1 ? partes[1] : '';
            const bimestre = bimestreDe(titulo) || bimestreDe(linha.join(' ')) || bimArquivo || null;
            blocos.push({ aba: aba.nome, titulo, codigo, disciplina, bimestre, atividades, alunos });
        }
    });
    return blocos;
}

// Acha o estudante da turma para cada nome da planilha: igual (sem acento/caixa), ou um
// nome que começa pelo outro (cortado), se só um bater.
function casarAlunos(alunos, estudantes) {
    const porNome = {};
    estudantes.forEach(e => { const k = normNome(e.nome_completo); (porNome[k] = porNome[k] || []).push(e); });
    const usados = new Set();
    const pares = [], naoAchados = [];
    alunos.forEach(a => {
        const k = normNome(a.nome);
        let cand = porNome[k] || [];
        if (!cand.length && k.length >= 8) {
            cand = estudantes.filter(e => { const n = normNome(e.nome_completo); return n.startsWith(k) || k.startsWith(n); });
        }
        if (cand.length === 1 && !usados.has(String(cand[0].id))) {
            usados.add(String(cand[0].id));
            pares.push({ aluno: a, estudante: cand[0] });
        } else naoAchados.push(a.nome);
    });
    return { pares, naoAchados };
}

// turmas: [{ id, nome, disciplina }], estudantesDe(turmaId) -> lista de estudantes ativos.
// Escolhe a turma pelo nome dos alunos (o mais forte), desempatando por código e disciplina.
function escolherTurma(bloco, turmas, estudantesDe) {
    const discBloco = norm(bloco.disciplina);
    const ranking = turmas.map(t => {
        const ests = estudantesDe(t.id) || [];
        const achados = ests.length ? casarAlunos(bloco.alunos, ests).pares.length : 0;
        const fracao = bloco.alunos.length ? achados / bloco.alunos.length : 0;
        const mesmoCodigo = !!bloco.codigo && codigoTurma(t.nome) === bloco.codigo;
        const dt = norm(t.disciplina);
        const mesmaDisc = !!discBloco && !!dt && (dt.startsWith(discBloco) || discBloco.startsWith(dt) ||
            discBloco.split(' ').some(w => w.length >= 4 && dt.includes(w)));
        return { turma: t, achados, fracao, mesmoCodigo, mesmaDisc,
            pontos: fracao * 100 + (mesmoCodigo ? 30 : 0) + (mesmaDisc ? 10 : 0) };
    }).sort((a, b) => b.pontos - a.pontos);
    const melhor = ranking[0];
    // Sem nenhum aluno em comum, só vale se o código bater.
    if (!melhor || (melhor.fracao < 0.3 && !melhor.mesmoCodigo)) return { turmaId: null, ranking };
    return { turmaId: melhor.turma.id, fracao: melhor.fracao, mesmoCodigo: melhor.mesmoCodigo, ranking };
}

function formatarNota(n) {
    return String(Math.round(n * 100) / 100).replace('.', ',');
}

const IMPNOTAS = { norm, normNome, codigoTurma, numero, bimestreDe, lerPlanilhaNotas, casarAlunos, escolherTurma, formatarNota };
if (typeof window !== 'undefined') window.IMPNOTAS = IMPNOTAS;
if (typeof module !== 'undefined' && module.exports) module.exports = IMPNOTAS;
})();
