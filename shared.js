// Funções Utilitárias e de Sessão Compartilhadas

function getTodayString() {
    return new Date().toISOString().split('T')[0];
}

// --- VIRADA DE ANO (preparação) ----------------------------------------------
// Os registros NOVOS (turma, trabalho, ocorrência) passam a nascer com `anoLetivo`,
// e o estudante que sai ganha `saiuEm`. Desde 16/12/2026 o `anoLetivo` da TURMA é
// lido pela virada do ano (virada_ano.js e as funções de ano ativo logo abaixo); o
// dos outros registros e o `saiuEm` ainda não mudam nenhuma tela, conta ou média.
//
// Ano letivo de hoje: o do calendário, salvo quando hoje cai dentro dos bimestres
// cadastrados e eles começaram no ano anterior (escola que termina em janeiro).
// Ordem alfabética de nomes (estudantes, turmas) em português: ignora acento e maiúscula,
// e "2º A" vem antes de "10º A". Usada nas listas de faltosos/registros.
function compararNomes(a, b) {
    return String(a || '').localeCompare(String(b || ''), 'pt-BR', { sensitivity: 'base', numeric: true });
}

function anoLetivoDeHoje(configBimestres) {
    const hoje = getTodayString();
    const bims = (configBimestres || (typeof data !== 'undefined' && data && data.configBimestres) || [])
        .filter(b => b && b.inicio && b.fim);
    let ano = parseInt(hoje.slice(0, 4), 10);
    if (bims.length) {
        const inicio = bims.reduce((m, b) => (b.inicio < m ? b.inicio : m), bims[0].inicio);
        const fim = bims.reduce((m, b) => (b.fim > m ? b.fim : m), bims[0].fim);
        if (hoje >= inicio && hoje <= fim) ano = parseInt(inicio.slice(0, 4), 10);
    }
    // Depois da virada (em dezembro, por exemplo), o que nasce já é do ano novo.
    return Math.max(ano, anoLetivoAtivo() || 0);
}

// --- ANO LETIVO ATIVO (virada_ano.js, 16/12/2026) ------------------------------
// `data.anoLetivoAtivo` é gravado quando o professor vira o ano. Turma com `anoLetivo`
// menor que ele está ARQUIVADA: continua inteira em `data` (nada é apagado, porque a
// junção entre aparelhos traria de volta o que fosse tirado), só sai das listas de uso
// diário, da grade, do robô e do Controle, e abre só para consulta.
// Sem virada feita, nada é arquivado e tudo aparece como sempre.
function anoLetivoAtivo() {
    const a = parseInt(typeof data !== 'undefined' && data ? data.anoLetivoAtivo : null, 10);
    return a > 1900 ? a : null;
}
function anoDaTurma(t) {
    const a = parseInt(t && t.anoLetivo, 10);
    return a > 1900 ? a : null;
}
function turmaEstaArquivada(t) {
    const ativo = anoLetivoAtivo(), ano = anoDaTurma(t);
    return !!(ativo && ano && ano < ativo);
}
function turmasDoAnoAtivo(lista) {
    const base = lista || (typeof data !== 'undefined' && data && data.turmas) || [];
    return base.filter(t => t && !turmaEstaArquivada(t));
}
// Data (AAAA-MM-DD) que conta no ano ativo: sem virada, todas.
function dataEhDoAnoAtivo(dataStr) {
    const ativo = anoLetivoAtivo();
    return !ativo || String(dataStr || '').slice(0, 4) >= String(ativo);
}

// Troca o status do estudante e cuida da data de saída: saiu → guarda o dia (e
// mantém a primeira data se só trocou de uma saída para outra); voltou a Ativo →
// tira a data. Mexe no próprio objeto, como o código fazia com `est.status = ...`.
function definirStatusEstudante(est, novoStatus) {
    if (!est) return;
    const ativo = s => !s || String(s).trim().toLowerCase() === 'ativo';
    const eraAtivo = ativo(est.status);
    est.status = novoStatus;
    if (ativo(novoStatus)) delete est.saiuEm;
    else if (eraAtivo || !est.saiuEm) est.saiuEm = getTodayString();
}

function formatDate(dateStr) {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
}

function getNextId(array) {
    return array && array.length > 0 ? Math.max(...array.map(i => i.id)) + 1 : 1;
}

// Estudante acompanhado pelo AEE (o mesmo critério do selo "AEE" ao lado do nome).
function estudanteEhAee(e) {
    return !!(e && (e.aee_categoria_diagnostico || e.aee_diagnostico || e.aee_categoria_projeto || e.is_aee_mapped));
}

function getAeePrefix(e) {
    if (estudanteEhAee(e)) {
        return `<span style="background:#e6fffa; color:#276749; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:bold; border:1px solid #b2f5ea; margin-right:5px;" title="Estudante acompanhado pelo AEE">AEE</span>`;
    }
    return '';
}

function getStatusColor(status) {
    const cores = {
        'pendente': '#ffc107',
        'notificado': '#2563c9',
        'entregue': '#22c55e',
        'entregue_atraso': '#f59e0b',
        'nao_entregue': '#ef4444',
        'nao_fez_folha': '#5f6b7f'
    };
    return cores[status] || '#5f6b7f';
}

// Gerenciamento de Sessão
function checkAuth(requiredRole) {
    const userJson = localStorage.getItem('app_current_user');
    if (!userJson) {
        window.location.href = 'index.html';
        return null;
    }
    const user = JSON.parse(userJson);
    
    // Verificar expiração (72h)
    const lastAccess = localStorage.getItem('app_last_access');
    if (lastAccess && (Date.now() - parseInt(lastAccess) > 72 * 60 * 60 * 1000)) {
        alert('Sessão expirada.');
        logout();
        return null;
    }
    localStorage.setItem('app_last_access', Date.now());

    // Verificar Permissão
    if (requiredRole && user.role !== requiredRole && user.role !== 'super_admin') {
        alert('Acesso não autorizado para este perfil.');
        window.location.href = 'index.html';
        return null;
    }
    return user;
}

function logout() {
    localStorage.removeItem('app_current_user');
    localStorage.removeItem('app_last_access');
    sessionStorage.removeItem('app_view_mode');
    
    // Se o Firebase estiver ativo, desloga dele também para evitar login automático ao recarregar
    if (typeof firebase !== 'undefined' && firebase.auth) {
        firebase.auth().signOut().then(() => {
            window.location.href = 'index.html';
        }).catch((error) => {
            console.error("Erro ao deslogar do Firebase:", error);
            window.location.href = 'index.html'; // Redireciona mesmo com erro
        });
    } else {
        window.location.href = 'index.html';
    }
}

function getStorageKey(user) {
    // A variável global `currentViewMode` é definida em app.js e reflete o painel que o usuário está vendo.
    const effectiveRole = (typeof currentViewMode !== 'undefined' && currentViewMode) ? currentViewMode : (user ? user.role : null);

    // Se o usuário for um gestor e estiver no modo gestor, usa a chave de gestor.
    if (effectiveRole === 'gestor') {
        return 'app_data_school_' + (user.schoolId || 'default') + '_gestor';
    }

    // Se a visualização for de AEE ou Projeto (seja por um gestor ou pelo próprio perfil), usa a chave compartilhada.
    if (effectiveRole === 'aee' || effectiveRole === 'projeto') {
        return `app_data_school_${user.schoolId || 'default'}_${effectiveRole}`;
    }

    // Para todos os outros casos (incluindo um gestor vendo como professor, ou um professor normal),
    // usa a chave pessoal do usuário, baseada no seu UID seguro.
    if (user && user.uid) {
        return 'app_data_' + user.uid;
    }
    
    return 'app_data_' + (user ? user.id : 'temp'); // Fallback para usuários antigos/locais sem UID
}

// Identificador de registro.
//
// Era `Date.now() + Math.random()`, e isso COLIDE de verdade: um double guarda ~15
// dígitos significativos, o timestamp já ocupa 13, e sobra quase nada para a parte
// aleatória. Numa importação de mapão, em que centenas de registros nascem no mesmo
// milissegundo, o resultado apareceu numa conta real: 57 notas bimestrais com o id de
// OUTRO estudante. Como toda mesclagem e toda edição procuram o registro pelo id, uma
// nota some por causa da nota de outra pessoa — sem erro, sem aviso.
//
// Agora o id é uma string: o mesmo tempo (para continuar ordenável) mais bits de
// aleatoriedade que ninguém soma a coisa nenhuma. Ids antigos, numéricos, continuam
// valendo — a comparação no sistema é solta (==), e nada precisa ser convertido.
function novoId() {
    const aleatorio = (typeof crypto !== 'undefined' && crypto.getRandomValues)
        ? Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(36)).join('')
        : Math.random().toString(36).slice(2, 12);
    return Date.now().toString(36) + '-' + aleatorio;
}

// Dois registros são o MESMO registro?
//
// Perguntar só pelo id não serve: ids antigos colidem (ver novoId acima), e numa conta
// real 57 notas bimestrais carregavam o id de outro estudante. Toda junção que
// perguntava "já existe alguém com este id?" respondia "sim" e descartava a nota certa.
//
// Regra: ids diferentes, registros diferentes. Ids iguais e conteúdo idêntico, é o
// mesmo. Ids iguais e conteúdo diferente, olhamos a IDENTIDADE NATURAL do registro —
// de quem é, de qual trabalho, de qual bimestre. Divergindo, são registros distintos
// que por azar nasceram com o mesmo id, e os dois ficam. Na dúvida, nada se perde.
const CAMPOS_DE_IDENTIDADE = ['nome_estudante_norm', 'nome_estudante', 'nome_completo',
    'nome_estudante_display', 'id_estudante', 'id_trabalho', 'id_turma', 'disciplina',
    'bimestre', 'data', 'nome'];

function identidadeNatural(r) {
    if (!r || typeof r !== 'object') return '';
    return CAMPOS_DE_IDENTIDADE
        .filter(c => r[c] !== undefined && r[c] !== null && r[c] !== '')
        .map(c => c + '=' + String(r[c]).toUpperCase())
        .join('|');
}

function mesmoRegistro(a, b) {
    if (!a || !b) return false;
    if (a.id === undefined || b.id === undefined) return JSON.stringify(a) === JSON.stringify(b);
    if (String(a.id) !== String(b.id)) return false;
    if (JSON.stringify(a) === JSON.stringify(b)) return true;
    const ia = identidadeNatural(a), ib = identidadeNatural(b);
    if (!ia || !ib) return true;              // sem como distinguir: mantém o de hoje
    return ia === ib;
}

function getInitialData() {
    return {
        turmas: [], estudantes: [], horariosAulas: [], aulas: [],
        presencas: [], atrasos: [], trabalhos: [], notas: [],
        compensacoes: [], tutorados: [], encontros: [], eventos: [],
        ocorrencias: [], gradeHoraria: [], agendamentos: [], registrosAula: [],
        registrosAdministrativos: [], mapeamentos: [],
        caderno: [], historicoDocumentos: []
    };
}
// ============================================================================
//  CLASSIFICAÇÃO DOS DADOS — camada LOCAL x camada NUVEM
// ----------------------------------------------------------------------------
//  A Secretaria não permite que dado pessoal de estudante fique em ambiente
//  externo. Este bloco é a fonte única da verdade sobre o que pode subir para o
//  Firestore e o que fica no aparelho do profissional.
//
//  REGRA DE OURO: campo DESCONHECIDO é tratado como PESSOAL.
//  Quem criar um campo novo em `data` amanhã não precisa lembrar desta lista —
//  o campo simplesmente não sobe. Para publicar algo novo na nuvem é preciso
//  escrevê-lo aqui de propósito, olhando para ele.
// ============================================================================

// Fica só no aparelho. Nunca sai em texto claro.
const CAMPOS_PESSOAIS = [
    'estudantes',              // nome completo, situação
    'presencas', 'atrasos',    // frequência por estudante
    'trabalhos', 'notas', 'compensacoes',
    'entregas',                // entregas lidas pelas etiquetas (id do estudante, nota)
    'tutorados',               // inclui os Anexos III/IV inteiros (t.anexoPaee, t.anexosIV)
    'encontros', 'agendamentos', // tutoria: relato e agenda por estudante
    'ocorrencias',             // relato + ids_estudantes
    'registrosAdministrativos',// atestados, busca ativa
    'caderno', 'baixaFrequencia', 'faltososAutomaticos', // Faltoso A do dia (ids de estudante)
    'notasAvaliacoesGestor', 'notasBimestraisOficiais', 'lotesMapaoGestor',
    'historicoDocumentos',     // histórico do Estagiário: planos de aula e os Anexos III/IV gerados
    'preConselho',             // pré-conselho: situação, parecer e encaminhamentos por estudante (acompanhamento.js)
    'acompanhamentos',         // contatos com a família, observações, intervenções e elogios (acompanhamento.js)
    'conselhoClasse'           // gestão: decisão e deliberação do conselho por estudante (acompanhamento.js)
];

// Não identifica estudante. Continua na nuvem, como sempre esteve.
const CAMPOS_NUVEM = [
    'turmas', 'horariosAulas', 'aulas',
    'gradeHoraria', 'gradeHorariaExcecoes', 'tiposHorarioFixo',
    'schoolGrade', 'schoolExceptions',
    'eventos',                 // compromissos gerais (a agenda de tutoria é `agendamentos`)
    'eventosEscola',           // compromissos que a gestão publicou para todos os professores (avisos_ia.js; sem nome de estudante)
    'registrosEquipeRemovidos',// ids de faltoso/atestado lançados por professor que a gestão excluiu (só ids)
    'registrosAula', 'avisosMural',
    'configBimestres', 'feriadosEscolares', 'opcoesOcorrenciaRapida',
    'anoLetivoAtivo', 'viradasAno', // virada do ano (virada_ano.js): só o ano e quando virou
    'presencaMinima',          // % mínima de presença da escola (Faltoso A), definida pela gestão
    'limitesRadar',            // limites do radar de acompanhamento (acompanhamento.js), definidos pela gestão: só números
    'configNotasSalaFuturo',   // regras da sugestão de notas (aba Trabalhos) que o professor escolheu
    'controleAgenda',          // datas das checagens da página Controle (só datas e bimestre)
    'controleRodada', 'controlePente', // andamento e relatório das macros do Controle (turma, disciplina, dia; sem estudante)
    'notasSFEnviadas', 'notasSFCadastradas', // nomes das atividades cadastradas na Sala do Futuro, por turma
    'avaliacoesGestor',        // a DEFINIÇÃO da avaliação; as notas são pessoais
    'mapeamentos',             // só {id_turma, linhas, colunas, assentos:{"3-2": idEstudante}}
    'googleCalendar', 'escolaUF', 'escolaCidade'
];

// Chaves que denunciam dado pessoal em QUALQUER profundidade, mesmo dentro de um
// documento com formato próprio (o histórico de tutoria, o mapa da sala...).
// Usadas pela varredura de segurança em core.js.
const CHAVES_PESSOAIS_PROFUNDAS = [
    'nome_completo', 'nome_estudante', 'nome_estudante_norm', 'estudanteNome',
    'ids_estudantes', 'estudanteId', 'anexoPaee', 'anexosIV', 'relato'
];

function campoEhPessoal(chave) {
    return CAMPOS_NUVEM.indexOf(chave) === -1;
}

// Separa o `data` do app nas duas camadas. Disjunto por construção: cada chave cai
// em exatamente um lado, então a ordem de remontagem não importa.
function dividirDados(dados) {
    const local = {};
    const nuvem = {};
    Object.keys(dados || {}).forEach(chave => {
        if (campoEhPessoal(chave)) local[chave] = dados[chave];
        else nuvem[chave] = dados[chave];
    });
    return { local: local, nuvem: nuvem };
}

// Remonta o `data` a partir das duas camadas, com os padrões de getInitialData()
// preenchendo o que faltar (conta nova, ou aparelho que ainda não tem a parte local).
//
// Cada lado contribui SOMENTE com as chaves que lhe pertencem. Isso importa: antes da
// transição os dois documentos são cópias completas, e deixar o lado local sobrescrever
// tudo faria o professor que usou outro aparelho ontem ver a turma de anteontem.
function juntarDados(local, nuvem) {
    const junto = Object.assign({},
        getInitialData(),
        dividirDados(nuvem || {}).nuvem,
        dividirDados(local || {}).local);
    // Campos que passaram de "só no aparelho" para a nuvem (10/12/2026): enquanto a nuvem
    // ainda não os tem, vale a cópia que estava no aparelho (senão sumiriam na abertura).
    CAMPOS_MOVIDOS_PARA_NUVEM.forEach(k => {
        if (local && local[k] !== undefined && (!nuvem || _semConteudo(nuvem[k]))) junto[k] = local[k];
    });
    return junto;
}
const CAMPOS_MOVIDOS_PARA_NUVEM = ['controleRodada', 'controlePente', 'notasSFEnviadas', 'notasSFCadastradas'];

// "Vazio" para efeito de remontagem: nada que o professor tenha escrito. Um array
// sem itens, um objeto sem chaves e uma string em branco contam como ausência.
function _semConteudo(valor) {
    if (valor === undefined || valor === null || valor === '') return true;
    if (Array.isArray(valor)) return valor.length === 0;
    if (typeof valor === 'object') return Object.keys(valor).length === 0;
    return false;
}

// A conta isenta do corte ("100% online") tem a nuvem como fonte da verdade, e é
// assim que ela deve continuar. Mas um aparelho que fez a transição ANTES de o super
// admin ligar a isenção guarda estudantes que a nuvem não tem mais — a transição os
// tirou de lá. Sem isto, a conta isenta abriria com a lista de estudantes vazia.
//
// A nuvem continua mandando: daqui só entram as chaves PESSOAIS que a nuvem não traz.
// Nada que a nuvem tenha é sobrescrito, então o aparelho parado não ressuscita o que
// o professor apagou de outro lugar.
function completarComLocal(nuvem, local) {
    const base = Object.assign({}, nuvem || {});
    const pessoal = dividirDados(local || {}).local;
    Object.keys(pessoal).forEach(chave => {
        if (_semConteudo(base[chave]) && !_semConteudo(pessoal[chave])) base[chave] = pessoal[chave];
    });
    return base;
}

// ============================================================================
//  QUAL VERSÃO DO ESTUDANTE VALE: A EDITADA POR ÚLTIMO
// ----------------------------------------------------------------------------
//  A junção entre aparelhos (unirCamadaPessoal) mantinha SEMPRE a versão daqui
//  quando o mesmo estudante existia dos dois lados. O gestor mudava o status de
//  uma turma inteira num computador; o outro aparelho (ou a outra conta da gestão),
//  com a cópia da semana anterior, abria o painel, ficava com a versão velha e a
//  republicava para a escola quatro segundos depois. Para todo mundo, inclusive
//  para quem fez a mudança, parecia que nada tinha sido alterado.
//
//  O conserto: o painel da gestão carimba `atualizadoEm` em todo estudante que
//  mudou desde a última gravação, e a junção fica com o carimbo mais novo. Não é
//  preciso lembrar disto em cada tela que mexe no estudante (status, remanejamento,
//  importação, edição): a comparação acontece na hora de gravar, para todas.
// ============================================================================

function _carimboDe(r) {
    return (r && typeof r.atualizadoEm === 'string') ? r.atualizadoEm : '';
}

// O estudante é o mesmo quando tem o mesmo id e o mesmo nome. A turma NÃO entra:
// remanejar troca a turma, e o remanejado não pode virar dois (um em cada turma).
function mesmoEstudante(a, b) {
    if (!a || !b) return false;
    if (String(a.id) !== String(b.id)) return false;
    const na = String(a.nome_completo || '').trim().toUpperCase();
    const nb = String(b.nome_completo || '').trim().toUpperCase();
    if (!na || !nb) return mesmoRegistro(a, b);
    return na === nb;
}

// Tira o estudante que está DUAS VEZES na mesma turma como o mesmo registro: mesmo id,
// mesma turma e mesmo nome. Isso nunca são duas pessoas (o id é de um aluno só), é a
// sobra de uma junção antiga entre aparelhos. Fica o editado por último (no empate, o
// primeiro). Alunos diferentes com o MESMO nome têm ids diferentes e continuam os dois.
// Muda `dados.estudantes` no lugar e devolve quantos saíram.
function tirarEstudantesRepetidos(dados) {
    if (!dados || !Array.isArray(dados.estudantes)) return 0;
    const chave = (e) => (e && typeof e === 'object' && e.id != null)
        ? String(e.id) + '|' + String(e.id_turma) + '|' + String(e.nome_completo || '').trim().toUpperCase()
        : null;
    const fica = new Map();      // chave -> posição na lista nova
    const nova = [];
    dados.estudantes.forEach(e => {
        const c = chave(e);
        if (c === null) { nova.push(e); return; }
        if (!fica.has(c)) { fica.set(c, nova.length); nova.push(e); return; }
        const pos = fica.get(c);
        if (_carimboDe(e) > _carimboDe(nova[pos])) nova[pos] = e;
    });
    const saiu = dados.estudantes.length - nova.length;
    if (saiu > 0) dados.estudantes = nova;
    return saiu;
}

function _assinaturaEstudante(e) {
    const copia = Object.assign({}, e);
    delete copia.atualizadoEm;
    return JSON.stringify(copia);
}

function _chaveRetrato(e) {
    return String(e && e.id) + '|' + String((e && e.nome_completo) || '').trim().toUpperCase();
}

let _retratoEstudantes = null;   // chave -> assinatura, como estavam na última gravação

// Guarda como os estudantes estão agora. Chamada ao terminar de carregar o painel.
function lembrarRetratoEstudantes(dados) {
    const mapa = {};
    ((dados && dados.estudantes) || []).forEach(e => { mapa[_chaveRetrato(e)] = _assinaturaEstudante(e); });
    _retratoEstudantes = mapa;
}

// Carimba quem mudou desde o último retrato e tira o retrato novo. Devolve quantos.
function carimbarEstudantesAlterados(dados) {
    if (!dados || !Array.isArray(dados.estudantes)) return 0;
    if (!_retratoEstudantes) { lembrarRetratoEstudantes(dados); return 0; }
    const agora = new Date().toISOString();
    let n = 0;
    dados.estudantes.forEach(e => {
        if (!e || typeof e !== 'object') return;
        if (_retratoEstudantes[_chaveRetrato(e)] !== _assinaturaEstudante(e)) { e.atualizadoEm = agora; n++; }
    });
    lembrarRetratoEstudantes(dados);
    return n;
}

// ----------------------------------------------------------------------------
//  CARIMBO DE QUALQUER EDIÇÃO (professor e gestão)
//
//  Na junção abaixo, o mesmo registro dos dois lados fica com o `atualizadoEm` mais
//  novo; sem carimbo, fica sempre a cópia do aparelho que junta. Só o estudante
//  (painel da gestão) era carimbado, então editar uma nota, uma atividade (os grupos
//  de trabalho), uma ocorrência etc. não chegava ao outro aparelho, e o outro ainda
//  subia a versão velha de volta. Aqui o carimbo vale para todo registro pessoal com
//  id: ao gravar, compara com o retrato da última gravação e carimba o que mudou.
// ----------------------------------------------------------------------------
let _retratoPessoal = null;   // "campo|id|turma" -> assinatura sem o carimbo

function _chaveRetratoPessoal(campo, r) {
    return campo + '|' + String(r.id) + '|' + (campo === 'estudantes' ? String(r.id_turma) : '');
}

function lembrarRetratoPessoal(dados) {
    const mapa = {};
    Object.keys(dados || {}).forEach(campo => {
        if (!campoEhPessoal(campo) || !Array.isArray(dados[campo])) return;
        dados[campo].forEach(r => {
            if (r && typeof r === 'object' && r.id != null) mapa[_chaveRetratoPessoal(campo, r)] = _assinaturaEstudante(r);
        });
    });
    _retratoPessoal = mapa;
}

// Carimba o que mudou (ou nasceu) desde o último retrato e tira o retrato novo.
function carimbarPessoalAlterado(dados) {
    if (!dados) return 0;
    if (!_retratoPessoal) { lembrarRetratoPessoal(dados); return 0; }
    const agora = new Date().toISOString();
    let n = 0;
    Object.keys(dados).forEach(campo => {
        if (!campoEhPessoal(campo) || !Array.isArray(dados[campo])) return;
        dados[campo].forEach(r => {
            if (!r || typeof r !== 'object' || r.id == null) return;
            if (_retratoPessoal[_chaveRetratoPessoal(campo, r)] !== _assinaturaEstudante(r)) { r.atualizadoEm = agora; n++; }
        });
    });
    lembrarRetratoPessoal(dados);
    return n;
}

// Junta a camada pessoal de OUTRO aparelho (a que veio cifrada da nuvem) na de agora,
// registro a registro. Muda `alvo` no lugar e devolve o que entrou.
//
// Antes a regra era "o aparelho manda quando tem algo": a nuvem só entrava com o
// aparelho vazio. Um aparelho com cópia velha abria sem ver o que fora lançado em
// outro, e o salvamento seguinte subia a cópia velha por cima do pacote — as
// ocorrências e os trabalhos do outro aparelho sumiam da nuvem. Com a união, cada
// aparelho acrescenta o que falta em vez de apagar.
//
// Mesma identidade de registro do resgate (mesmoRegistro): id igual e mesma pessoa é
// o mesmo registro; vale o de `atualizadoEm` mais novo e, no empate (ou sem carimbo),
// o daqui. Estudante se reconhece por id + nome (mesmoEstudante). O preço conhecido: algo apagado num aparelho pode
// voltar vindo de outro que ainda o tinha. Reaparecer é melhor do que sumir.
function unirCamadaPessoal(alvo, vindo) {
    const por = {};
    let total = 0;
    if (!alvo || !vindo) return { por: por, total: total };
    Object.keys(vindo).forEach(chave => {
        if (!campoEhPessoal(chave)) return;
        const lista = vindo[chave];
        if (Array.isArray(lista)) {
            if (!Array.isArray(alvo[chave])) alvo[chave] = [];
            const aqui = alvo[chave];
            const porId = {};
            const k = (it) => (it && it.id != null) ? String(it.id) : 'js:' + JSON.stringify(it);
            aqui.forEach(it => { (porId[k(it)] = porId[k(it)] || []).push(it); });
            const ehEstudante = (chave === 'estudantes');
            const mesmo = ehEstudante ? mesmoEstudante : mesmoRegistro;
            // Estudante: o par de cada um que veio é escolhido ANTES, e cada estudante
            // daqui vale para um só. O professor que dá aula em duas turmas ligadas à
            // mesma turma da gestão tem o MESMO aluno (mesmo id, mesmo nome) duas vezes,
            // um em cada turma. Sem isto, o da turma B casava com o da turma A (o
            // primeiro da lista), tomava o lugar dele, e a turma B ficava com cada
            // aluno repetido (era o nome duplicado na ocorrência). Primeiro casa na
            // MESMA turma; só o que sobrar casa em outra (o remanejado continua um só).
            const parDe = new Map();
            if (ehEstudante) {
                const usados = new Set();
                const mesmaTurma = (a, b) => String(a.id_turma) === String(b.id_turma);
                const casar = (exigeTurma) => lista.forEach(it => {
                    if (parDe.has(it)) return;
                    const c = (porId[k(it)] || []).find(j => !usados.has(j) && (!exigeTurma || mesmaTurma(j, it)) && mesmo(j, it));
                    if (c) { usados.add(c); parDe.set(it, c); }
                });
                casar(true);
                casar(false);
            }
            let entraram = 0;
            lista.forEach(it => {
                const candidatos = porId[k(it)] || [];
                const igual = ehEstudante ? parDe.get(it) : candidatos.find(j => mesmo(j, it));
                if (igual) {
                    // O mesmo registro dos dois lados: vale o editado por último. Sem
                    // isto o daqui mandava sempre, e o aparelho com cópia velha
                    // desfazia — e republicava para a escola — o que outro aparelho
                    // tinha mudado (ver carimbarEstudantesAlterados).
                    if (_carimboDe(it) > _carimboDe(igual) && JSON.stringify(it) !== JSON.stringify(igual)) {
                        const pos = aqui.indexOf(igual);
                        if (pos !== -1) aqui[pos] = it;
                        candidatos[candidatos.indexOf(igual)] = it;
                        entraram++;
                    }
                    return;
                }
                (porId[k(it)] = candidatos).push(it);
                aqui.push(it);
                entraram++;
            });
            if (ehEstudante) tirarEstudantesRepetidos(alvo);
            if (entraram) { por[chave] = entraram; total += entraram; }
            return;
        }
        // Campo solto (objeto, configuração): só preenche o que aqui está vazio.
        if (_semConteudo(alvo[chave]) && !_semConteudo(lista)) {
            alvo[chave] = lista; por[chave] = 1; total++;
            return;
        }
        // Objeto de entradas com hora (ex.: mediasSalaFuturo["turma_bim"] = { em, ... }):
        // junta entrada por entrada e vale a mais nova. Antes, depois de o aparelho ter
        // qualquer entrada, o que outro aparelho lia na Sala do Futuro nunca chegava aqui.
        if (lista && typeof lista === 'object' && alvo[chave] && typeof alvo[chave] === 'object') {
            let n = 0;
            Object.keys(lista).forEach(k => {
                const v = lista[k], a = alvo[chave][k];
                if (!v || typeof v !== 'object' || typeof v.em !== 'number') return;
                if (!a || typeof a.em !== 'number' || v.em > a.em) { alvo[chave][k] = v; n++; }
            });
            if (n) { por[chave] = n; total += n; }
        }
    });
    return { por: por, total: total };
}

// Quanto dado pessoal existe aqui dentro. Depois da transição a camada local é a
// ÚNICA cópia do que identifica estudante — chamada, nota, ocorrência, tutoria — e
// "carregou vazio" e "está vazio" deixam de ser a mesma coisa: o primeiro é uma
// falha de leitura, o segundo é uma conta nova. Confundir os dois custa o ano
// letivo de um professor, porque o salvamento seguinte grava o vazio por cima.
//
// O censo é a prova material: é gravado a cada salvamento e conferido a cada
// abertura. Conta qualquer chave pessoal, não uma lista fixa, então um campo novo
// entra na proteção sozinho.
function censoPessoal(dados) {
    const pessoal = dividirDados(dados || {}).local;
    const por = {};
    let total = 0;
    Object.keys(pessoal).forEach(chave => {
        const valor = pessoal[chave];
        const n = Array.isArray(valor) ? valor.length
                : (valor && typeof valor === 'object' ? Object.keys(valor).length : 0);
        if (n) { por[chave] = n; total += n; }
    });
    return { por: por, total: total, em: new Date().toISOString() };
}

// O que sumiu entre um censo e outro, em texto que o professor entende.
function descreverPerda(antes, depois) {
    const nomes = {
        presencas: 'chamadas', notas: 'notas', ocorrencias: 'ocorrências',
        estudantes: 'estudantes', tutorados: 'tutorados', encontros: 'encontros de tutoria',
        atrasos: 'atrasos', trabalhos: 'trabalhos', compensacoes: 'compensações',
        registrosAula: 'registros de aula', registrosAdministrativos: 'registros administrativos',
        caderno: 'anotações do caderno', mapeamentos: 'mapas de sala',
        historicoDocumentos: 'documentos do histórico'
    };
    const partes = [];
    Object.keys((antes && antes.por) || {}).forEach(chave => {
        const tinha = antes.por[chave];
        const tem = ((depois && depois.por) || {})[chave] || 0;
        if (tinha > tem) partes.push((tinha - tem) + ' ' + (nomes[chave] || chave));
    });
    return partes;
}

// "João Pedro da Silva Souza" -> "João S." — usado onde o nome precisa aparecer para
// um colega sem que o nome completo viaje (histórico de tutoria compartilhado).
function abreviarNome(nomeCompleto) {
    const partes = String(nomeCompleto || '').trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return '';
    if (partes.length === 1) return partes[0];
    const ultimo = partes[partes.length - 1];
    return partes[0] + ' ' + ultimo.charAt(0).toUpperCase() + '.';
}

// ==================== LEITURA DE CSV ====================
//
// Aceita o CSV que a planilha de cada um produzir: separado por ponto e vírgula,
// vírgula, tabulação ou barra vertical, com ou sem aspas, com ou sem BOM, em UTF-8
// ou no Windows-1252 dos exportadores mais antigos. A leitura anterior só separava
// por ";" e não conhecia aspas: um nome com vírgula entre aspas, ou um arquivo
// separado por vírgula, virava uma coluna só e a importação dizia "cabeçalho não
// encontrado" sem explicar por quê.

// Decodifica os bytes do arquivo. UTF-8 primeiro; o caractere de substituição
// denuncia um arquivo em Windows-1252, e aí os acentos são lidos de novo do jeito
// certo em vez de entrarem corrompidos em silêncio.
function decodificarTextoArquivo(buffer) {
    let texto = new TextDecoder('utf-8').decode(buffer);
    if (texto.indexOf('�') !== -1) {
        try { texto = new TextDecoder('windows-1252').decode(buffer); } catch (e) { /* mantém o utf-8 */ }
    }
    if (texto.charCodeAt(0) === 0xFEFF) texto = texto.slice(1);
    return texto;
}

// Conta quantas vezes o separador aparece FORA de aspas numa linha.
function _contarSeparadorCsv(linha, sep) {
    let n = 0, emAspas = false;
    for (let i = 0; i < linha.length; i++) {
        const c = linha[i];
        if (c === '"') emAspas = !emAspas;
        else if (c === sep && !emAspas) n++;
    }
    return n;
}

// O separador é o que aparece o MESMO número de vezes (e mais de zero) no maior
// número de linhas. Olhar só a primeira linha não basta: muitos arquivos começam
// com um título ou um filtro antes do cabeçalho de verdade.
function detectarSeparadorCsv(texto) {
    const linhas = String(texto || '').split(/\r?\n/).filter(l => l.trim()).slice(0, 30);
    let melhor = ';', melhorPlacar = -1;
    [';', ',', '\t', '|'].forEach(sep => {
        const freq = {};
        linhas.forEach(l => {
            const n = _contarSeparadorCsv(l, sep);
            if (n > 0) freq[n] = (freq[n] || 0) + 1;
        });
        const placar = Math.max(0, ...Object.values(freq));
        if (placar > melhorPlacar) { melhor = sep; melhorPlacar = placar; }
    });
    return melhor;
}

// Texto CSV -> matriz de células (linhas x colunas), com aspas à moda RFC 4180:
// "a;b" é uma célula só, "" dentro de aspas é uma aspa, e quebra de linha dentro
// de aspas não quebra o registro. Linhas totalmente vazias saem.
function lerCsvMatriz(texto, separador) {
    const t = String(texto || '');
    const sep = separador || detectarSeparadorCsv(t);
    const linhas = [];
    let linha = [], celula = '', emAspas = false;

    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (emAspas) {
            if (c === '"') {
                if (t[i + 1] === '"') { celula += '"'; i++; }
                else emAspas = false;
            } else celula += c;
        } else if (c === '"') {
            emAspas = true;
        } else if (c === sep) {
            linha.push(celula.trim()); celula = '';
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && t[i + 1] === '\n') i++;
            linha.push(celula.trim()); celula = '';
            if (linha.some(x => x !== '')) linhas.push(linha);
            linha = [];
        } else celula += c;
    }
    linha.push(celula.trim());
    if (linha.some(x => x !== '')) linhas.push(linha);
    return linhas;
}
