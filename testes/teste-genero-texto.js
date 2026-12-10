// genero_texto.js: gênero pelo nome e concordância ("o(a) estudante" → "a estudante"/"o estudante").
// Como rodar: node testes/teste-genero-texto.js
const g = require('../genero_texto.js');
const falhas = [];
const ok = (nome, cond, extra) => { console.log((cond ? '  ok   ' : '  FALHA') + ' - ' + nome); if (!cond) { falhas.push(nome); if (extra) console.log('        ', extra); } };

const esperado = { 'Ana Clara Souza': 'f', 'JOÃO PEDRO': 'm', 'Maria Eduarda': 'f', 'Kauã': 'm', 'Gabriely': 'f', 'Nicolly': 'f', 'Emerson': 'm',
  'Ariel Santos': '', 'Darci': '', 'Alex': '', 'Luca': '', 'Joshua': '', 'Rosário': '', 'Andrea': '' };
Object.keys(esperado).forEach(n => ok(`gênero de "${n}" = "${esperado[n]}"`, g.generoPeloNome(n) === esperado[n], g.generoPeloNome(n)));

const t = 'Conversamos sobre como o(a) estudante está. Projeto de vida do(a) estudante; ele(a) se mostrou dedicado(a). O (a) aluno/a falou com um(a) colega. Encaminhado ao(à) professor(a). e/ou data/hora';
ok('feminino', g.concordarGenero(t, 'f') === 'Conversamos sobre como a estudante está. Projeto de vida da estudante; ela se mostrou dedicada. A aluna falou com uma colega. Encaminhado à professora. e/ou data/hora', g.concordarGenero(t, 'f'));
ok('masculino', g.concordarGenero(t, 'm') === 'Conversamos sobre como o estudante está. Projeto de vida do estudante; ele se mostrou dedicado. O aluno falou com um colega. Encaminhado ao professor. e/ou data/hora', g.concordarGenero(t, 'm'));
const n = g.concordarGenero(t, '', 'Ariel');
ok('incerto: artigo + estudante vira o nome; o resto fica marcado para a IA', /como Ariel está/.test(n) && /vida de Ariel/.test(n) && /Ariel falou/.test(n) && g.temMarcaGenero(n), n);
ok('detecta marca e não confunde e/ou', g.temMarcaGenero('do(a) estudante') && g.temMarcaGenero('aluno/a') && !g.temMarcaGenero('A estudante e/ou data/hora'));
const m = g.mascararNomes('Ana Clara conversou com Pedro e Ana; a sala estava clara.', ['Ana Clara Souza', 'Pedro Lima']);
ok('nomes viram [N0].. e voltam', !/Ana|Pedro/.test(m.texto) && /estava clara/.test(m.texto) && g.voltarNomes(m.texto, m.nomes) === 'Ana Clara conversou com Pedro e Ana; a sala estava clara.', JSON.stringify(m));

console.log(falhas.length ? `\n${falhas.length} FALHA(S)` : '\nTudo certo.');
process.exit(falhas.length ? 1 : 0);
