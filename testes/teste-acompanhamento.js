// Acompanhamento pedagógico (acompanhamento_operacoes.js): classificação de risco,
// faltas seguidas, parecer sugerido sem marca de gênero, sorteio sem repetir.
// Rodar: node testes/teste-acompanhamento.js
const A = require('../acompanhamento_operacoes.js');
let falhas = 0;
const ok = (c, m, x) => { console.log((c ? '  ok     ' : '  FALHOU ') + m + (x !== undefined ? '  — ' + JSON.stringify(x) : '')); if (!c) falhas++; };

// Classificação
ok(A.acompClassificar({ presencaPct: 92, media: 7.5 }).nivel === 'ok', 'em dia sem motivos');
ok(A.acompClassificar({ presencaPct: 70 }).nivel === 'risco', 'presença < 75% é risco');
ok(A.acompClassificar({ presencaPct: 80 }).nivel === 'atencao', 'presença < 85% é atenção');
ok(A.acompClassificar({ faltasConsec: 3 }).nivel === 'risco', '3 aulas seguidas é risco');
ok(A.acompClassificar({ media: '4,5' }).nivel === 'risco', 'média 4,5 (texto) é risco');
ok(A.acompClassificar({ media: 5.5 }).nivel === 'atencao', 'média 5,5 é atenção');
ok(A.acompClassificar({ presencaPct: null, media: null }).nivel === 'ok', 'sem dados não acusa');
const tres = A.acompClassificar({ presencaPct: 80, faltasConsec: 2, compPendentes: 2 });
ok(tres.nivel === 'risco' && tres.motivos.length === 3, 'três atenções viram risco', tres);
ok(A.acompClassificar({ ocorrDisc: 1 }).motivos[0].texto.includes('1 ocorrência disciplinar'), 'singular da ocorrência');

// Faltas seguidas
const dias = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'];
ok(A.acompFaltasConsecutivas(dias, ['2026-03-04', '2026-03-05', '2026-03-06']) === 3, '3 seguidas no fim');
ok(A.acompFaltasConsecutivas(dias, ['2026-03-02', '2026-03-03']) === 0, 'presente no último dia zera');
ok(A.acompFaltasConsecutivas(dias, ['2026-03-04', '2026-03-06'], ['2026-03-05']) === 2, 'atestado no meio não quebra nem soma');
ok(A.acompMaiorSequencia(dias, ['2026-03-02', '2026-03-03', '2026-03-05']) === 2, 'maior sequência');

// Ordenação
const ord = A.acompOrdenar([{ nome: 'Zé', nivel: 'ok', motivos: [] }, { nome: 'Bia', nivel: 'risco', motivos: [1] }, { nome: 'Ana', nivel: 'atencao', motivos: [1] }, { nome: 'Caio', nivel: 'risco', motivos: [1, 2] }]);
ok(ord.map(x => x.nome).join(',') === 'Caio,Bia,Ana,Zé', 'ordem do radar', ord.map(x => x.nome));

// Parecer sem gênero
const par = A.acompSugerirParecer('MARIA DA SILVA', { presencaPct: 70, faltasBim: 4, media: 4.2, semNota: 2, ocorrDisc: 0, contatosFamilia: 1 }, 2);
ok(par.startsWith('Maria tem 70% de presença'), 'começa pelo primeiro nome', par);
ok(par.includes('abaixo do mínimo de 75%') && par.includes('recuperação contínua') && par.includes('4,2'), 'cita frequência, recuperação e média', par);
ok(!/\(a\)|\bo\(a\)|atrasad[oa]|aluno|aluna/i.test(par), 'sem marca de gênero', par);
ok(A.acompSugerirParecer('Ana', { atrasosBim: 4 }, 1).includes('Registrou atraso em 4 aulas'), 'atraso neutro');

// Encaminhamentos
const enc = A.acompSugerirEncaminhamentos({ presencaPct: 60, media: 4, ocorrDisc: 0 });
ok(enc.includes('buscaAtiva') && enc.includes('recuperacao') && enc.includes('familia'), 'encaminhamentos de risco', enc);
ok(A.acompSugerirEncaminhamentos({ presencaPct: 98, media: 9.2, ocorrDisc: 0 }).includes('elogio'), 'elogio para destaque');

// Sorteio
let ja = [], saidos = new Set();
const seq = [0.1, 0.9, 0.5, 0.3];
for (let i = 0; i < 4; i++) { const r = A.acompSortear([1, 2, 3, 4], ja, () => seq[i]); ja = r.ja; saidos.add(r.id); }
ok(saidos.size === 4, 'quatro sorteios sem repetir', [...saidos]);
const nova = A.acompSortear([1, 2, 3, 4], ja, () => 0);
ok(nova.novaRodada && nova.ja.length === 1, 'quando todos saíram, rodada nova');
ok(A.acompSortear([], [], () => 0).id === null, 'lista vazia');

// Tempo e retorno
ok(A.acompFormatarTempo(65) === '01:05' && A.acompFormatarTempo(3725) === '1:02:05', 'formato do tempo');
ok(A.acompRetornoPendente({ retomarEm: '2026-05-01' }, '2026-05-02') && !A.acompRetornoPendente({ retomarEm: '2026-05-01', concluido: true }, '2026-05-02') && !A.acompRetornoPendente({ retomarEm: '2026-05-03' }, '2026-05-02'), 'retorno pendente');

// Limites da gestão
const L = A.acompNormalizarLimites({ presencaRisco: '80', mediaRisco: '6', mediaAtencao: 5, consecRisco: 99, lixo: 1 });
ok(L.presencaRisco === 80 && L.presencaAtencao === 85 && L.consecRisco === 3, 'limites válidos entram, fora da faixa voltam ao padrão', L);
ok(L.mediaRisco === 6 && L.mediaAtencao === 6, 'atenção nunca mais apertada que risco', L);
ok(A.acompClassificar({ presencaPct: 78 }, { presencaRisco: 80 }).nivel === 'risco', 'limite da escola muda a classificação');
ok(A.acompSugerirParecer('Bia', { presencaPct: 78 }, 1, { presencaRisco: 80 }).includes('abaixo dos 80% que a escola usa'), 'parecer cita o limite da escola');
ok(A.acompSugerirParecer('Bia', { presencaPct: 90, faltasConsec: 4 }, 1).includes('Faltou às últimas 4 aulas seguidas'), 'frase das faltas seguidas');
ok(A.acompSugerirParecer('Bia', { compPendentes: 2 }, 1).includes('2 compensações de ausência por entregar'), 'cita compensações pendentes');

// Conselho consolidado
const contrib = [
  { autorNome: 'Prof A', dados: { preConselho: [ { id_turma: 'G1', bimestre: 4, id_estudante: 1, disciplina: 'Português', situacao: 'atencao', parecer: 'pa', encaminhamentos: ['familia'] },
                                                  { id_turma: 'G2', bimestre: 4, id_estudante: 1, disciplina: 'Português', situacao: 'critico' } ] } },
  { autorNome: 'Prof B', dados: { preConselho: [ { id_turma: 'G1', bimestre: 4, id_estudante: 1, disciplina: 'Matemática', situacao: 'critico', parecer: 'pb', encaminhamentos: ['familia', 'recuperacao'] },
                                                  { id_turma: 'G1', bimestre: 3, id_estudante: 1, disciplina: 'Matemática', situacao: 'critico' },
                                                  { id_turma: 'G1', bimestre: 4, id_estudante: 2, disciplina: 'Matemática', situacao: '', parecer: '', encaminhamentos: [] } ] } }
];
const cons = A.acompConsolidarConselho(contrib, 'G1', 4);
ok(cons.porEstudante['1'].length === 2 && cons.porEstudante['1'][0].disciplina === 'Matemática' && !cons.porEstudante['2'], 'junta por turma e bimestre, ignora vazio', cons.porEstudante);
ok(cons.encaminhamentos.familia === 2 && cons.encaminhamentos.recuperacao === 1, 'conta encaminhamentos');
ok(A.acompPiorSituacao(cons.porEstudante['1']) === 'critico' && A.acompPiorSituacao([]) === '', 'pior situação');

console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo.');
process.exit(falhas ? 1 : 0);
