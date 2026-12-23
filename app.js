// --- LÓGICA PRINCIPAL (PROFESSOR/APP) ---

let currentViewMode = null; // Controle de estado: 'gestor' ou 'professor'

async function iniciarApp() {
    document.getElementById('authContainer').style.display = 'none';
    document.getElementById('appContainer').style.display = 'block';
    document.getElementById('adminContainer').style.display = 'none';
    
    // [CORREÇÃO] Sincroniza perfil do usuário ao iniciar
    // Isso garante que usuários antigos recebam o 'schoolId' assim que ele for corrigido no banco
    if (currentUser && currentUser.email) {
        try {
            const usersData = await getData('system', 'users_list');
            const users = (usersData && usersData.list) ? usersData.list : [];
            const freshUser = users.find(u => u.email === currentUser.email);
            if (freshUser) {
                // Mantém o ID da sessão (Auth), mas atualiza dados do perfil (Escola, Role)
                const currentId = currentUser.id;
                const currentUid = currentUser.uid;
                currentUser = { ...freshUser, id: currentId };
                if (currentUid) currentUser.uid = currentUid;
                localStorage.setItem('app_current_user', JSON.stringify(currentUser));
            }
        } catch (e) { console.warn('Erro ao sincronizar perfil:', e); }
    }

    // [SEGURANÇA] Liberação pela gestão. Perfil novo não acessa os dados da escola nem
    // as ferramentas até o gestor confirmar. Fazemos o gate ANTES de carregar qualquer
    // dado da escola (carregarDadosUsuario) para que nada seja baixado/exibido.
    if (typeof usuarioAguardandoAprovacao === 'function' && usuarioAguardandoAprovacao(currentUser)) {
        renderTelaAguardandoAprovacao();
        return;
    }

    // [FASE 7] Limite de telas por conta. Vem ANTES de carregar os dados da escola:
    // se a vaga estiver ocupada, nada é baixado nem exibido até a pessoa decidir.
    if (typeof reivindicarTerminal === 'function') {
        try {
            const vaga = await reivindicarTerminal();
            if (vaga.estado === 'precisa-confirmar') {
                renderTelaTerminalOcupado(vaga);
                return;
            }
        } catch (e) { console.warn('[Terminais] Seguindo sem verificar a vaga:', e); }
    }

    // [TERMOS] Popup único de aceite para usuários já cadastrados; sem concordância,
    // o acesso é encerrado (ver core.js).
    if (typeof verificarAceiteTermos === 'function') verificarAceiteTermos();

    // Define o modo inicial se ainda não estiver definido
    const savedMode = sessionStorage.getItem('app_view_mode');
    if (savedMode) {
        currentViewMode = savedMode;
    } else if (!currentViewMode && currentUser) {
        currentViewMode = currentUser.role;
    }

    // [ADEQUAÇÃO SEDUC] Releitura obrigatória ANTES de carregar qualquer dado.
    // A isenção "100% online" mora num documento do Firestore que só se lê com sessão
    // no Auth, e na abertura da página quem ainda ia digitar e-mail e senha não tinha
    // sessão nenhuma. Sem repetir a leitura aqui, a conta isenta abria como conta
    // comum: pedia a transição e guardava o estudante só no aparelho — exatamente o
    // oposto do que a isenção significa.
    if (typeof prepararRegraDoCorte === 'function') {
        await prepararRegraDoCorte();
    }

    // Carregar dados
    carregarDadosUsuario().then(async (carregouOk) => {
        // [SEGURANÇA] Confirma que os dados foram baixados com sucesso.
        // Isso impede que o sistema salve dados vazios na nuvem se houver erro de conexão na abertura.
        // carregarDadosUsuario() devolve false quando a LEITURA FALHOU (permissão/rede):
        // nesse caso o salvamento fica bloqueado para não sobrescrever a nuvem com vazio.
        window.dadosCarregados = (carregouOk !== false);
        // O aviso vale sempre que a NUVEM não respondeu, mesmo quando a cópia deste
        // aparelho salvou a abertura: o professor precisa saber que o que ele fizer
        // agora ainda não subiu.
        // Sem sessão no Auth o banco recusa gravação, mesmo com tudo o mais certo.
        // É mais específico que o banner vermelho genérico, então vem primeiro.
        // A perda da camada pessoal vem antes de tudo: com a gravação já bloqueada,
        // qualquer outra tarja mandaria o professor procurar no lugar errado.
        if (window.perdaLocalDetectada) mostrarBannerPerdaLocal();
        else if (typeof precisaAvisarSemSessao === 'function' && precisaAvisarSemSessao()) mostrarBannerSemSessao();
        // [FASE 7] Ha' dado cifrado na nuvem e a chave nao esta' aqui: sem isso o
        // professor ve' a lista vazia e conclui que perdeu tudo.
        else if (window.pessoalSemChave && typeof mostrarBannerPessoalSemChave === 'function') mostrarBannerPessoalSemChave();
        else if (carregouOk === false || window.bloquearEscritaNuvem) mostrarBannerLeituraFalhou();
        else if (precisaRestaurarNesteAparelho()) mostrarBannerSemDadosLocais();

        // Este aparelho tem registros que a nuvem perdeu (outro aparelho, com cópia
        // velha, gravou por cima). Sobe já a união, para os outros aparelhos recebê-los.
        if (window.dadosCarregados && window.pessoalFaltaNaNuvem && !window.bloquearEscritaNuvem) {
            try { await persistirDados(); } catch (e) { console.warn('[EdiProf] Reenvio da união:', e); }
        }

        // [ADEQUAÇÃO SEDUC] Antes do corte, lembra o professor duas vezes por dia.
        // Depois do corte, leva o dado pessoal para o aparelho antes de qualquer coisa.
        if (typeof aplicarRegraDoCorte === 'function') {
            try { await aplicarRegraDoCorte(); } catch (e) { console.warn('[EdiProf] Regra do corte:', e); }
        }

        // [AUTO-BACKUP] Cria no máximo 1 backup por dia; mantém histórico dos últimos 15 dias
        verificarBackupAutomatico();

        // Antes de publicar qualquer coisa, o painel da gestão traz o que JÁ está
        // publicado: a mudança feita em outro aparelho, ou por outra conta da gestão,
        // entra aqui em vez de ser desfeita pela cópia velha deste aparelho.
        if (currentViewMode === 'gestor' && window.dadosCarregados && typeof trazerListaPublicadaParaGestor === 'function') {
            try { await trazerListaPublicadaParaGestor(); } catch (e) { console.warn('[EdiProf] Lista publicada:', e); }
        }
        if (typeof lembrarRetratoEstudantes === 'function') lembrarRetratoEstudantes(data);
        if (typeof lembrarRetratoPessoal === 'function') lembrarRetratoPessoal(data);
        // Atualização automática: o que outro aparelho gravar aparece aqui sozinho (core.js).
        if (window.dadosCarregados && !window.bloquearEscritaNuvem && typeof escutarOutrosAparelhos === 'function') {
            try { escutarOutrosAparelhos(getStorageKey(currentUser)); } catch (e) { console.warn('[EdiProf] Escuta de outros aparelhos:', e); }
        }

        // Publica a lista da escola assim que o painel da gestão abre (listaescola.js).
        // Sem isto, um gestor que só consulta — sem editar nada — nunca dispararia
        // persistirDados(), e a lista dos professores continuaria a do dia da virada.
        if (window.dadosCarregados && typeof agendarPublicacaoListaEscola === 'function') {
            agendarPublicacaoListaEscola(data);
        }

        // Reverifica a cada 2 horas enquanto o sistema estiver aberto. Se já houver
        // backup do dia, a verificação apenas ignora; se o app cruzar a meia-noite ou
        // for reaberto, garante que o backup do novo dia seja criado.
        if (!window.intervaloBackupAuto) {
            window.intervaloBackupAuto = setInterval(verificarBackupAutomatico, 2 * 60 * 60 * 1000);
        }

        const today = new Date();
        const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };

        let roleLabel = 'Painel do Professor';
        if (currentViewMode === 'gestor') { roleLabel = 'Painel do Gestor'; }
        if (currentViewMode === 'aee') { roleLabel = 'Painel AEE'; }
        if (currentViewMode === 'projeto') { roleLabel = 'Painel de Projetos'; }

        document.getElementById('currentDate').textContent = 
            `${today.toLocaleDateString('pt-BR', options)} | Olá, ${currentUser.nome}`;
        
        const subTitle = document.getElementById('painelSubtitle');
        if (subTitle) subTitle.textContent = roleLabel;

        // Atualiza o título com o nome da escola
        let nomeEscola = 'Escola';
        let logoEscola = '';
        // [FASE 3] resolverEscolaAtual() prefere o espaco, cai no schools_list de sempre
        // para quem ainda nao tem espaco, e usa a copia do aparelho quando falta rede.
        if (currentUser && (currentUser.schoolId || currentUser.espacoId)) {
            const escola = (typeof resolverEscolaAtual === 'function') ? await resolverEscolaAtual() : null;
            if (escola) {
                nomeEscola = escola.nome;
                logoEscola = escola.logoEscola || '';
            }
        }
        const headerTitle = document.querySelector('#appContainer h1');
        if (headerTitle) {
            if (logoEscola) {
                headerTitle.innerHTML = `<img src="${logoEscola}" style="height: 40px; vertical-align: middle; margin-right: 10px; border-radius: 4px;"> EdiProf - ${nomeEscola}`;
                // O logo da escola fica só no cabeçalho. A miniatura da aba (favicon) e o
                // ícone de atalho no celular são sempre o ícone do EdiProf, igual para todas
                // as escolas (definidos no index.html e no manifest).
            } else {
                headerTitle.textContent = `EdiProf - ${nomeEscola}`;
            }
        }

        // [MODO SOMENTE LEITURA] Aviso fixo para professor inativado pela gestão
        atualizarBannerContaInativa();
        // A tarja e o botao de apoio vivem em assinatura.js. Se o arquivo nao carregar,
        // o painel abre do mesmo jeito - apoio nunca pode barrar quem veio dar aula.
        if (typeof atualizarBannerApoio === 'function') atualizarBannerApoio();

        // Injeta o botão de alternância se for Gestor
        if (currentUser.role === 'gestor') {
            injectGestorToggleButton();
        }

        // Injeta botão de Perfil e aplica tema
        injectProfileButton();
        if (typeof injectApoieButton === 'function') injectApoieButton();
        aplicarTemaSalvo();

        // Sincroniza marcadores AEE de toda a escola para a equipe
        await mergeAeeFlagsGlobais();

        // Renderiza conforme o modo de visualização atual
        if (currentViewMode === 'gestor') {
            renderGestorPanel();
        } else if (currentViewMode === 'aee') {
            renderAeePanel();
        } else if (currentViewMode === 'projeto') {
            renderProjetoPanel();
        } else {
            renderProfessorPanel();
        }
    });
}

// Função para buscar e mesclar flags AEE de toda a escola na lista local de estudantes
async function mergeAeeFlagsGlobais() {
    if (!currentUser || !currentUser.schoolId) return;
    try {
        // Busca dados de ambos os pools compartilhados da escola
        const schoolId = currentUser.schoolId;
        const [aeeData, projData] = await Promise.all([
            getData('app_data', `app_data_school_${schoolId}_aee`),
            getData('app_data', `app_data_school_${schoolId}_projeto`)
        ]);

        const tutoradosAee = (aeeData && aeeData.tutorados) ? aeeData.tutorados : [];
        const tutoradosProj = (projData && projData.tutorados) ? projData.tutorados : [];
        const todosTutorados = [...tutoradosAee, ...tutoradosProj];
        
        const mergeInfo = (lista, isEstudanteList) => {
            return lista.map(item => {
                const searchId = isEstudanteList ? item.id : item.id_estudante_origem;
                const searchName = isEstudanteList ? item.nome_completo : item.nome_estudante;
                
                if (!searchId && !searchName) return item;

                // Busca por ID (flexível) ou por Nome Completo (Normalizado) para alunos antigos
                const info = todosTutorados.find(t => 
                    (t.id_estudante_origem && String(t.id_estudante_origem) === String(searchId)) ||
                    (String(t.id) === String(searchId)) ||
                    (t.nome_estudante && searchName && t.nome_estudante.trim().toUpperCase() === searchName.trim().toUpperCase())
                );

                if (info) {
                    return { ...item, 
                        is_aee_mapped: true,
                        aee_diagnostico: info.aee_diagnostico || item.aee_diagnostico, 
                        aee_categoria_diagnostico: info.aee_categoria_diagnostico || item.aee_categoria_diagnostico,
                        aee_categoria_projeto: info.aee_categoria_projeto || item.aee_categoria_projeto
                    };
                }
                return item;
            });
        };

        if (data.estudantes && todosTutorados.length > 0) data.estudantes = mergeInfo(data.estudantes, true);
        if (data.tutorados && todosTutorados.length > 0) data.tutorados = mergeInfo(data.tutorados, false);
    } catch (e) { 
        console.warn('Erro ao mesclar flags AEE globais:', e); 
    }
}

// Função para injetar o botão de alternância no header
function injectGestorToggleButton() {
    const container = document.getElementById('headerUserArea');
    // Remove botão antigo se existir para recriar o dropdown
    const oldBtn = document.getElementById('btnAlternarModo');
    if (oldBtn) oldBtn.remove();
    
    if (!container) return;

    // Cria container do Dropdown
    const dropdown = document.createElement('div');
    dropdown.id = 'btnAlternarModo';
    dropdown.className = 'dropdown';
    dropdown.style.display = 'inline-block';
    dropdown.style.position = 'relative';
    dropdown.style.marginTop = '5px';
    dropdown.style.marginRight = '5px';

    let btnLabel = '👁️ Alternar Visão ▼';
    let btnClass = 'btn btn-sm btn-warning';
    
    if (currentViewMode === 'gestor') { btnLabel = '🛡️ Modo Gestor ▼'; btnClass = 'btn btn-sm btn-info'; }
    else if (currentViewMode === 'professor') { btnLabel = '👨‍🏫 Modo Professor ▼'; btnClass = 'btn btn-sm btn-warning'; }
    else if (currentViewMode === 'aee') { btnLabel = '🧩 Modo AEE ▼'; btnClass = 'btn btn-sm btn-success'; }
    else if (currentViewMode === 'projeto') { btnLabel = '🚀 Modo Projeto ▼'; btnClass = 'btn btn-sm btn-info'; }

    dropdown.innerHTML = `
        <button class="${btnClass}" onclick="document.getElementById('dropdownModoContent').classList.toggle('show')" style="min-width: 140px;">
            ${btnLabel}
        </button>
        <div id="dropdownModoContent" class="dropdown-content" style="display: none; position: absolute; right: 0; background-color: #f9f9f9; min-width: 160px; box-shadow: 0px 8px 16px 0px rgba(0,0,0,0.2); z-index: 1000; border-radius: 4px; overflow: hidden;">
            <a href="#" onclick="mudarModoVisualizacao('professor')" style="color: black; padding: 12px 16px; text-decoration: none; display: block; border-bottom:1px solid #e3e8ef;">👨‍🏫 Professor</a>
            <a href="#" onclick="mudarModoVisualizacao('gestor')" style="color: black; padding: 12px 16px; text-decoration: none; display: block; border-bottom:1px solid #e3e8ef;">🛡️ Gestor</a>
            <a href="#" onclick="mudarModoVisualizacao('aee')" style="color: black; padding: 12px 16px; text-decoration: none; display: block; border-bottom:1px solid #e3e8ef;">🧩 AEE</a>
            <a href="#" onclick="mudarModoVisualizacao('projeto')" style="color: black; padding: 12px 16px; text-decoration: none; display: block;">🚀 Projeto</a>
        </div>
    `;

    // Insere antes do botão Sair
    const btnSair = container.querySelector('.btn-danger');
    container.insertBefore(dropdown, btnSair);

    // Fecha o dropdown se clicar fora
    window.onclick = function(event) {
        if (!event.target.matches('.btn-sm')) {
            const dropdowns = document.getElementsByClassName("dropdown-content");
            for (let i = 0; i < dropdowns.length; i++) {
                if (dropdowns[i].classList.contains('show')) dropdowns[i].classList.remove('show');
                dropdowns[i].style.display = 'none';
            }
        } else if (event.target.matches('.btn-sm') && event.target.parentNode.id === 'btnAlternarModo') {
             // Toggle manual
             const content = document.getElementById('dropdownModoContent');
             content.style.display = content.style.display === 'block' ? 'none' : 'block';
             content.classList.toggle('show');
        }
    }
}

// Função para injetar o botão de Perfil
function injectProfileButton() {
    const container = document.getElementById('headerUserArea');
    if (!container || document.getElementById('btnPerfilUser')) return;

    const btn = document.createElement('button');
    btn.id = 'btnPerfilUser';
    btn.className = 'btn btn-sm btn-secondary';
    btn.style.marginTop = '5px';
    btn.style.marginRight = '5px';
    btn.innerHTML = '👤 Perfil';
    btn.onclick = abrirModalPerfil;

    // Insere antes do botão Sair (e depois do botão de Gestor se houver)
    const btnSair = container.querySelector('.btn-danger');
    container.insertBefore(btn, btnSair);
}

// O botao de apoio, a tarja, o pop-up dos planos e a lista de contribuintes moraram aqui
// ate a assinatura virar cobranca automatica no cartao. Agora vivem em assinatura.js,
// junto com os planos (Apoia-se / Professor) e o portao das funcoes premium.

// --- SISTEMA DE TEMAS ---
// Os três primeiros (família "âmbar") têm o visual inteiro no styles.css, ligado pelos
// atributos data-tema/data-estilo do <html>; os demais só trocam a cor de destaque.
// Híbrido é o tema de quem ainda não escolheu nenhum.
const TEMA_INICIAL = 'hibrido';
const TEMAS_APP = {
    'ambar_noturno': { nome: 'Âmbar Noturno', cor: '#f5b301', bgHeader: 'linear-gradient(135deg, #26262c, #141417)', bgBody: '#141417', isDark: true, estilo: 'ambar-noturno' },
    'ambar_diurno': { nome: 'Âmbar Diurno', cor: '#f5b301', bgHeader: 'linear-gradient(135deg, #ffd24d, #f5b301)', fg: '#1b1400', bgBody: '#f1f1ee', estilo: 'ambar-diurno' },
    'hibrido': { nome: 'Híbrido', cor: '#f5b301', bgHeader: 'linear-gradient(135deg, #16171b 64%, #f5b301 64%)', bgBody: '#eceef1', estilo: 'hibrido' },
    'padrao': { nome: 'Padrão (Azul)', cor: '#2563c9', bgHeader: 'linear-gradient(135deg, #1c2d4d, #13213a)', bgBody: '#f3f5f9' },
    'natureza': { nome: 'Natureza (Verde)', cor: '#38a169', bgHeader: 'linear-gradient(135deg, #38a169, #276749)', bgBody: '#f0fff4' },
    'sunset': { nome: 'Pôr do Sol (Laranja)', cor: '#dd6b20', bgHeader: 'linear-gradient(135deg, #dd6b20, #c05621)', bgBody: '#fffaf0' },
    'oceano': { nome: 'Oceano (Ciano)', cor: '#0bc5ea', bgHeader: 'linear-gradient(135deg, #0bc5ea, #0987a0)', bgBody: '#ebf8ff' },
    'roxo': { nome: 'Cyber (Roxo)', cor: '#805ad5', bgHeader: 'linear-gradient(135deg, #805ad5, #553c9a)', bgBody: '#faf5ff' },
    'dark': { nome: 'Modo Escuro', cor: '#63b3ed', bgHeader: 'linear-gradient(135deg, #2d3748, #1a202c)', bgBody: '#1a202c', isDark: true }
};

async function abrirModalPerfil() {
    if (!currentUser) return;

    document.getElementById('perfilNome').innerHTML = `${currentUser.nome} <button class="btn btn-xs btn-secondary" style="margin-left: 10px; padding: 1px 5px;" onclick="editarNomeUsuario()">✏️ Editar</button>`;
    document.getElementById('perfilEmail').textContent = currentUser.email;
    document.getElementById('perfilRole').textContent = (currentUser.role || 'Professor').toUpperCase();
    renderSecaoRoboPerfil();

    // [NOVO] Turma de Coordenação (Apenas para Professores)
    let coordArea = document.getElementById('secaoCoordPerfil');
    if (!coordArea && currentUser.role === 'professor') {
        coordArea = document.createElement('div');
        coordArea.id = 'secaoCoordPerfil';
        const listaTemas = document.getElementById('listaTemas');
        listaTemas.parentNode.insertBefore(coordArea, listaTemas);
    }

    if (coordArea && currentUser.role === 'professor') {
        let classesHtml = '<option value="">Nenhuma Selecionada</option>';
        if (currentUser.schoolId) {
            const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
            const gestorData = await getData('app_data', key);
            if (gestorData && gestorData.turmas) {
                classesHtml += gestorData.turmas.map(t => 
                    `<option value="${t.id}" ${currentUser.turmaCoordenacao == t.id ? 'selected' : ''}>${t.nome} (${t.turno})</option>`
                ).join('');
            }
        }
        coordArea.innerHTML = `
            <div style="margin-bottom: 20px; padding: 12px; background: #edf3fd; border-radius: 8px; border-left: 4px solid #2563c9;">
                <label style="font-weight:bold; font-size:13px; display:block; margin-bottom:5px; color:#1b4488;">📍 Turma de Coordenação:</label>
                <select id="selTurmaCoord" onchange="salvarTurmaCoordenacao(this.value)" style="width:100%; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    ${classesHtml}
                </select>
                <p style="font-size:10px; color:#5f6b7f; margin-top:5px; line-height:1.2;">Ao selecionar, você terá acesso a todas as ocorrências e devolutivas desta turma, como um gestor.</p>
            </div>
        `;
    }
    
    const containerTemas = document.getElementById('listaTemas');
    const temaAtual = (currentUser && currentUser.theme) ? currentUser.theme : (localStorage.getItem('app_theme') || TEMA_INICIAL);

    containerTemas.innerHTML = Object.entries(TEMAS_APP).map(([key, tema]) => `
        <button onclick="mudarTema('${key}')" style="
            background: ${tema.bgHeader}; 
            color: ${tema.fg || 'white'}; 
            border: none;
            box-shadow: ${temaAtual === key ? '0 0 0 2px var(--surface), 0 0 0 4px var(--text)' : 'inset 0 0 0 1px rgba(255,255,255,0.18)'};
            padding: 11px 10px; 
            border-radius: 10px; 
            cursor: pointer; 
            font-family: inherit;
            font-size: 13px;
            font-weight: 600;
            text-align: left;
            opacity: ${temaAtual === key ? '1' : '0.88'};
        ">
            ${temaAtual === key ? '✅ ' : ''}${tema.nome}
        </button>
    `).join('');

    // [REPARAÇÃO] Injeta seção de busca de backups perdidos no perfil do professor
    let recoveryArea = document.getElementById('secaoRecuperacaoPerfil');
    if (!recoveryArea) {
        recoveryArea = document.createElement('div');
        recoveryArea.id = 'secaoRecuperacaoPerfil';
        containerTemas.parentNode.appendChild(recoveryArea);
    }
    recoveryArea.innerHTML = `
        <div style="margin-top: 25px; padding-top: 15px; border-top: 2px dashed #feb2b2;">
            <h4 style="color:#c53030; margin-bottom:5px; font-size:14px;">🆘 Backup e Segurança</h4>
            <p style="font-size:11px; color:#5f6b7f; margin-bottom:10px;">Baixe uma cópia completa dos seus dados ou gerencie versões na nuvem.</p>
            <button class="btn btn-sm btn-primary" onclick="exportarArquivoProfsis()" style="width:100%; margin-bottom:5px;">💾 Baixar minha cópia de segurança</button>
            <button class="btn btn-sm btn-success" onclick="abrirSeletorArquivoProfsis()" style="width:100%; margin-bottom:5px; font-weight:bold;">⬆️ Importar dados do arquivo</button>
            <button class="btn btn-sm btn-info" onclick="listarBackupsNuvem()" style="width:100%; margin-bottom:5px;">☁️ Histórico na Nuvem</button>
            <button class="btn btn-sm btn-danger" onclick="abrirCentralResgate()" style="width:100%; margin-bottom:5px; font-weight:bold;" title="Procura seus dados em todas as origens: aparelho, nuvem, camada cifrada e os 20 slots de backup, um por um">🛟 Central de Resgate (perdi dados)</button>
            <button class="btn btn-sm btn-secondary" onclick="abrirPainelRecuperacaoAvancada()" style="width:100%;">🔍 Busca por ID antigo</button>
        </div>
    `;

    // Documentação e Termos de Uso
    let integrationArea = document.getElementById('secaoIntegracaoPerfil');
    if (!integrationArea) {
        integrationArea = document.createElement('div');
        integrationArea.id = 'secaoIntegracaoPerfil';
        containerTemas.parentNode.appendChild(integrationArea);
    }

    integrationArea.innerHTML = `
        <div style="margin-top: 25px; padding-top: 15px; border-top: 2px dashed #cdd5e1;">
            <h4 style="color:#1b4488; margin-bottom:5px; font-size:14px;">📚 Documentação e Termos de Uso</h4>
            <p style="font-size:11px; color:#5f6b7f; margin-bottom:10px;">Guia de uso da plataforma e os Termos de Uso completos.</p>
            <a href="documentacao.html" target="_blank" class="btn btn-sm btn-secondary" style="width:100%; display:block; text-align:center; text-decoration:none; padding:10px; border-radius:4px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">📖 Abrir Documentação</a>
        </div>
        <div style="margin-top: 25px; padding-top: 15px; border-top: 2px dashed #cdd5e1;">
            <h4 style="color:#1b4488; margin-bottom:5px; font-size:14px;">🔒 Sistemas da SEDUC</h4>
            <p style="font-size:11px; color:#5f6b7f; margin-bottom:0;">O EdiProf não possui extensão, integração ou automação com a Secretaria Escolar Digital / Sala do Futuro. O lançamento nos sistemas da SEDUC é sempre feito manualmente pelo profissional, no ambiente oficial da Secretaria.</p>
        </div>
    `;

    if (typeof renderSecaoViradaPerfil === 'function') renderSecaoViradaPerfil();
    showModal('modalPerfilUsuario');
}

async function editarNomeUsuario() {
    const novoNome = prompt('Digite o novo nome ou apelido:', currentUser.nome);
    if (novoNome && novoNome.trim() !== '' && novoNome.trim() !== currentUser.nome) {
        const nomeAntigo = currentUser.nome;
        const nomeFinal = novoNome.trim();
        try {
            // 1. Update local currentUser object and localStorage
            currentUser.nome = nomeFinal;
            localStorage.setItem('app_current_user', JSON.stringify(currentUser));

            // 2. Update user list in the database
            if (currentUser.email) {
                const usersData = await getData('system', 'users_list');
                const users = (usersData && usersData.list) ? usersData.list : [];
                const userIndex = users.findIndex(u => u.email === currentUser.email);

                if (userIndex !== -1) {
                    users[userIndex].nome = nomeFinal;
                    await saveData('system', 'users_list', { list: users });
                } else {
                    throw new Error('Usuário não encontrado no banco de dados para atualização.');
                }
            }

            // 3. Update UI
            const today = new Date();
            const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
            document.getElementById('currentDate').textContent = 
                `${today.toLocaleDateString('pt-BR', options)} | Olá, ${currentUser.nome}`;
            
            document.getElementById('perfilNome').innerHTML = `${currentUser.nome} <button class="btn btn-xs btn-secondary" style="margin-left: 10px; padding: 1px 5px;" onclick="editarNomeUsuario()">✏️ Editar</button>`;
            
            alert('Nome atualizado com sucesso!');
        } catch (e) {
            currentUser.nome = nomeAntigo;
            localStorage.setItem('app_current_user', JSON.stringify(currentUser));
            console.error("Erro ao salvar o novo nome:", e);
            alert('Erro ao salvar o novo nome. Por favor, tente novamente.');
            abrirModalPerfil();
        }
    }
}

async function salvarTurmaCoordenacao(idTurma) {
    if (!currentUser) return;
    
    // 1. Atualiza Localmente
    currentUser.turmaCoordenacao = idTurma;
    localStorage.setItem('app_current_user', JSON.stringify(currentUser));
    
    // 2. Salva Online no Perfil do Usuário
    if (currentUser.email) {
        try {
            const usersData = await getData('system', 'users_list');
            const users = (usersData && usersData.list) ? usersData.list : [];
            const idx = users.findIndex(u => u.email === currentUser.email);
            
            if (idx !== -1) {
                users[idx].turmaCoordenacao = idTurma;
                await saveData('system', 'users_list', { list: users });
            }
            console.log('Turma de coordenação salva:', idTurma);
        } catch (e) {
            console.error("Erro ao salvar turma de coordenação:", e);
            alert('Erro ao salvar configuração.');
        }
    }
}

async function mudarTema(temaKey) {
    // 1. Atualiza Localmente
    localStorage.setItem('app_theme', temaKey);
    
    if (currentUser) {
        currentUser.theme = temaKey;
        localStorage.setItem('app_current_user', JSON.stringify(currentUser));
    }

    aplicarTemaSalvo();
    abrirModalPerfil(); // Re-renderiza para atualizar a seleção visual

    // 2. Salva Online (Persistência)
    if (currentUser && currentUser.email) {
        try {
            const usersData = await getData('system', 'users_list');
            const users = (usersData && usersData.list) ? usersData.list : [];
            const idx = users.findIndex(u => u.email === currentUser.email);
            
            if (idx !== -1) {
                users[idx].theme = temaKey;
                await saveData('system', 'users_list', { list: users });
            }
        } catch (e) { console.error("Erro ao salvar tema online:", e); }
    }
}

function salvarBackgroundPersonalizado(input) {
    if (input.files && input.files[0]) {
        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                // Salva a imagem em Base64 no LocalStorage
                localStorage.setItem('app_custom_bg', e.target.result);
                aplicarTemaSalvo();
                alert('Fundo atualizado com sucesso!');
            } catch (err) {
                alert('A imagem é muito grande para ser salva no navegador. Tente uma imagem menor (abaixo de 3MB).');
            }
        };
        reader.readAsDataURL(input.files[0]);
    }
}

function removerBackgroundPersonalizado() {
    localStorage.removeItem('app_custom_bg');
    aplicarTemaSalvo();
}

function aplicarTemaSalvo() {
    let temaKey = (currentUser && currentUser.theme) ? currentUser.theme : (localStorage.getItem('app_theme') || TEMA_INICIAL);
    const tema = TEMAS_APP[temaKey];
    if (!tema) return;

    // A estrutura (menu lateral, barra de baixo, botões, abas) é a mesma em todos os temas:
    // data-estilo liga essa estrutura sempre, e data-tema escolhe só as cores.
    const raiz = document.documentElement;
    raiz.dataset.estilo = 'ambar';
    raiz.dataset.tema = tema.estilo || temaKey;
    const metaCor = document.querySelector('meta[name="theme-color"]');
    if (metaCor) metaCor.setAttribute('content', tema.estilo === 'ambar-diurno' ? '#ffffff' : (tema.estilo === 'hibrido' ? '#16171b' : (tema.estilo ? '#141417' : '#13213a')));

    // Remove estilo anterior se houver
    const oldStyle = document.getElementById('theme-style-override');
    if (oldStyle) oldStyle.remove();

    // Verifica se tem background personalizado salvo
    const customBg = localStorage.getItem('app_custom_bg');

    if (temaKey === 'padrao' && !customBg) return; // Se for padrão e sem imagem, não faz nada

    // Cria CSS dinâmico para sobrescrever cores principais
    const style = document.createElement('style');
    style.id = 'theme-style-override';
    
    let css = tema.estilo ? `
        /* Família âmbar: tokens e estrutura vêm do styles.css; aqui só as cores em linha do app.js */
        [style*="color: #1b4488"], [style*="color:#1b4488"],
        [style*="color: #2563c9"], [style*="color:#2563c9"],
        [style*="color: #1f55ad"], [style*="color:#1f55ad"] {
            color: var(--accent-text) !important;
        }
    ` : `
        /* O tema troca os tokens do styles.css: botões, abas, links e campos acompanham sozinhos */
        :root {
            --accent: ${tema.cor};
            --accent-hover: ${tema.cor};
            --accent-hover: color-mix(in srgb, ${tema.cor} 84%, #000);
            --accent-ink: color-mix(in srgb, ${tema.cor} 62%, #000);
            --accent-soft: color-mix(in srgb, ${tema.cor} 10%, #fff);
            --accent-ring: color-mix(in srgb, ${tema.cor} 26%, transparent);
            --bg: ${tema.bgBody};
            /* Moldura (menu lateral e barra de baixo) no degradê do tema */
            --shell: ${tema.bgHeader};
            --shell-2: rgba(255, 255, 255, 0.14);
            --shell-fg: #ffffff;
            --shell-fg-2: rgba(255, 255, 255, 0.78);
            --shell-line: rgba(255, 255, 255, 0.14);
            --shell-ativo-bg: rgba(255, 255, 255, 0.24);
            --shell-ativo-fg: #ffffff;
            --shell-acento: #ffffff;
            --shell-ic: #ffffff;
        }

        /* Barra do topo */
        header { background: ${tema.bgHeader} !important; }

        /* Sobrescreve cores inline comuns usadas no app.js */
        [style*="color: #1b4488"], [style*="color:#1b4488"],
        [style*="color: #2563c9"], [style*="color:#2563c9"],
        [style*="color: #1f55ad"], [style*="color:#1f55ad"] {
            color: ${tema.cor} !important;
        }
        [style*="border-left: 4px solid #2563c9"] {
            border-left-color: ${tema.cor} !important;
        }
    `;

    // --- LÓGICA DE BACKGROUND PERSONALIZADO ---
    if (customBg) {
        css += `
            body { 
                background-image: url('${customBg}') !important; 
                background-size: cover !important; 
                background-attachment: fixed !important; 
                background-position: center !important;
                background-repeat: no-repeat !important;
            }
            /* Efeito Fumé (Transparência) nos Containers para ler o texto */
            .card, .modal-content, .auth-box, .turma-tab, .app-nav {
                background-color: ${tema.isDark ? 'rgba(24, 33, 49, 0.86)' : 'rgba(255, 255, 255, 0.86)'} !important;
                backdrop-filter: blur(6px); /* Efeito de vidro fosco */
                -webkit-backdrop-filter: blur(6px);
            }
            .turma-tab { background-color: transparent !important; backdrop-filter: none; -webkit-backdrop-filter: none; }
        `;
    } else {
        css += `body { background-color: ${tema.bgBody} !important; }`;
    }

    // --- REGRAS ESPECÍFICAS PARA MODO ESCURO ---
    if (tema.isDark) {
        // Se tiver imagem, usa fundo escuro transparente, senão usa sólido
        const bgCard = customBg ? 'rgba(24, 33, 49, 0.86)' : 'var(--surface)';
        css += `
            :root {
                color-scheme: dark;
                --bg: #0f1623;
                --surface: #182131;
                --surface-2: #1d2738;
                --surface-3: #243044;
                --border: #2c384c;
                --border-strong: #3a4860;
                --text: #e6ebf2;
                --text-2: #c3ccd9;
                --text-3: #97a3b6;
                --text-4: #6d7a8f;
                --accent-hover: color-mix(in srgb, ${tema.cor} 82%, #fff);
                --accent-ink: color-mix(in srgb, ${tema.cor} 70%, #fff);
                --accent-soft: color-mix(in srgb, ${tema.cor} 16%, #182131);
                --on-accent: #0f1623;
                --success-soft: #16301f; --success-ink: #9ee6b8;
                --warning-soft: #33250f; --warning-ink: #f5c982;
                --danger-soft: #3a1a1c;  --danger-ink: #f5a9a9;
                --info-soft: #11303a;    --info-ink: #93dcef;
                --shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.3);
                --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.3), 0 2px 6px rgba(0, 0, 0, 0.2);
                --shadow-md: 0 2px 4px rgba(0, 0, 0, 0.3), 0 8px 24px rgba(0, 0, 0, 0.35);
                --shadow-lg: 0 4px 8px rgba(0, 0, 0, 0.35), 0 24px 56px rgba(0, 0, 0, 0.5);
            }
            body, .container { color: var(--text); }
            .card, .modal-content, .auth-box { background-color: ${bgCard} !important; }
            
            /* Força elementos com fundo claro a ficarem escuros */
            [style*="background: #f6f8fb"], [style*="background:#f6f8fb"],
            [style*="background: white"], [style*="background:white"],
            [style*="background: #fff"], [style*="background:#fff"],
            [style*="background: #fffaf0"], [style*="background:#fffaf0"],
            [style*="background: #edf3fd"], [style*="background:#edf3fd"] {
                background-color: ${bgCard} !important;
                color: #e6ebf2 !important;
                border-color: #2c384c !important;
            }
            
            /* Ajusta textos que eram escuros para ficarem claros */
            [style*="color: #3d4759"], [style*="color:#3d4759"],
            [style*="color: #1c2536"], [style*="color:#1c2536"],
            [style*="color: #5f6b7f"], [style*="color:#5f6b7f"] {
                color: #c3ccd9 !important;
            }
            
            /* Ajuste específico para Mural de Avisos (Vermelho escuro -> Rosa claro) */
            [style*="color: #7b341e"], [style*="color:#7b341e"] {
                color: #ffe4e6 !important;
            }
        `;
    }
    style.innerHTML = css;
    document.head.appendChild(style);
}

// Função que realiza a troca de contexto (Nova versão com 3 modos)
function mudarModoVisualizacao(novoModo) {
    currentViewMode = novoModo;
    sessionStorage.setItem('app_view_mode', novoModo);
    location.reload(); // Recarregamento forçado para garantir isolamento total de memória e dados
}

function renderProfessorPanel() {
    const nav = document.querySelector('nav');
    nav.innerHTML = `
        <button class="active" onclick="showScreen('dashboard', event)"><span class="icon">📊</span><span class="label">Dashboard</span></button>
        <button onclick="showScreen('turmas', event)"><span class="icon">👥</span><span class="label">Turmas</span></button>
        <button onclick="showScreen('tutoria', event)"><span class="icon">🎓</span><span class="label">Tutoria</span></button>
        <button onclick="showScreen('documentos', event)"><span class="icon">📁</span><span class="label">Documentos</span></button>
        <button onclick="showScreen('registrosProfessor', event)"><span class="icon">📂</span><span class="label">Registros</span></button>
        ${typeof botaoNavControleHtml === 'function' ? botaoNavControleHtml() : ''}
        <button onclick="showScreen('aeeVisaoGeral', event)"><span class="icon">🌟</span><span class="label">Painel AEE</span></button>
        <button onclick="showScreen('biblioteca', event)"><span class="icon">📚</span><span class="label">Biblioteca</span></button>
        <button onclick="showScreen('ferramentas', event)"><span class="icon">🧰</span><span class="label">Ferramentas</span></button>
        <button onclick="showScreen('tutoriais', event)"><span class="icon">📘</span><span class="label">Tutoriais</span></button>
    `;
    // Botão "?" no topo: tour da tela atual (tutoriais.js). Por enquanto só no perfil professor.
    if (typeof montarBotaoAjuda === 'function') montarBotaoAjuda();
    renderDashboard();
    showScreen('dashboard');
}

function renderAeePanel() {
    const nav = document.querySelector('nav');
    nav.innerHTML = `
        <button class="active" onclick="showScreen('dashboard', event)"><span class="icon">🧩</span><span class="label">Dashboard AEE</span></button>
        <button onclick="showScreen('tutoria', event)"><span class="icon">👥</span><span class="label">Meus Alunos</span></button>
        <button onclick="showScreen('documentos', event)"><span class="icon">📁</span><span class="label">Documentos</span></button>
        <button onclick="showScreen('registrosProfessor', event)"><span class="icon">📂</span><span class="label">Registros</span></button>
        ${typeof botaoNavControleHtml === 'function' ? botaoNavControleHtml() : ''}
        <button onclick="showScreen('aeeVisaoGeral', event)"><span class="icon">🌟</span><span class="label">Painel AEE</span></button>
        <button onclick="showScreen('biblioteca', event)"><span class="icon">📚</span><span class="label">Biblioteca</span></button>
        <button onclick="showScreen('ferramentas', event)"><span class="icon">🧰</span><span class="label">Ferramentas</span></button>
    `;
    renderDashboard();
    showScreen('dashboard');
}

function renderProjetoPanel() {
    const nav = document.querySelector('nav');
    nav.innerHTML = `
        <button class="active" onclick="showScreen('dashboard', event)"><span class="icon">🚀</span><span class="label">Dashboard Projeto</span></button>
        <button onclick="showScreen('turmas', event)"><span class="icon">👥</span><span class="label">Turmas</span></button>
        <button onclick="showScreen('tutoria', event)"><span class="icon">🎓</span><span class="label">Meus Alunos</span></button>
        <button onclick="showScreen('documentos', event)"><span class="icon">📁</span><span class="label">Documentos</span></button>
        <button onclick="showScreen('registrosProfessor', event)"><span class="icon">📂</span><span class="label">Registros</span></button>
        ${typeof botaoNavControleHtml === 'function' ? botaoNavControleHtml() : ''}
        <button onclick="showScreen('aeeVisaoGeral', event)"><span class="icon">🌟</span><span class="label">Painel AEE</span></button>
        <button onclick="showScreen('biblioteca', event)"><span class="icon">📚</span><span class="label">Biblioteca</span></button>
        <button onclick="showScreen('ferramentas', event)"><span class="icon">🧰</span><span class="label">Ferramentas</span></button>
    `;
    renderDashboard();
    showScreen('dashboard');
}

function showScreen(screenId, evt) {
    // A antiga tela "Agenda" virou a tela "Documentos" (grade de horários + planos + anexos +
    // histórico, em abas). O nome antigo continua valendo pra não quebrar nenhum atalho guardado.
    if (screenId === 'agenda') screenId = 'documentos';

    // Mesma história com a tela "PDF": ela virou a primeira aba da tela "Ferramentas", ao lado
    // de "IMG" (ver ferramentas.js). Quem chamar showScreen('pdf') — um atalho guardado, um
    // teste antigo — continua caindo exatamente onde caía.
    if (screenId === 'pdf') {
        if (typeof definirAbaFerramentas === 'function') definirAbaFerramentas('pdf');
        screenId = 'ferramentas';
    }

    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const screen = document.getElementById(screenId);
    if (screen) {
        screen.classList.add('active');
        screen.style.display = ''; // Remove display:none inline se existir
    }
    
    document.querySelectorAll('nav button').forEach(b => b.classList.remove('active'));
    if (evt && evt.currentTarget) {
        evt.currentTarget.classList.add('active');
    }

    if (screenId === 'dashboard') renderDashboard();
    if (screenId === 'turmas') renderTurmas();
    if (screenId === 'tutoria') renderTutoria(); // Reutiliza a tela de Tutoria para "Meus Alunos" do AEE
    if (screenId === 'documentos') renderDocumentos();
    if (screenId === 'registrosProfessor') renderRegistrosProfessor();
    if (screenId === 'registrosGestor') renderRegistrosGestor();
    if (screenId === 'aeeVisaoGeral') renderAeeVisaoGeral();
    if (screenId === 'ocorrenciasGestor') renderOcorrenciasGestor();
    if (screenId === 'tutoriasGestor') renderTutoriasGestor();
    if (screenId === 'horariosGestor') renderHorariosGestor();
    if (screenId === 'escolaGestor') renderEscolaGestor();
    if (screenId === 'biblioteca') renderBiblioteca();
    // Ferramentas (premium): PDF, IMG, Poster e Video, em abas. A tela e' criada sob demanda,
    // como a Biblioteca — ver ferramentas.js. O portao do plano fica no clique de cada
    // ferramenta, e nao aqui: o catalogo tem de ser visivel para quem ainda nao assina.
    if (screenId === 'ferramentas' && typeof renderFerramentas === 'function') renderFerramentas();
    // Tutoriais (manuais e passo a passo do Iniciante), criada sob demanda — ver tutoriais.js.
    if (screenId === 'tutoriais' && typeof renderTutoriais === 'function') renderTutoriais();
    // Controle (relatórios e macros do robô da Sala do Futuro) — ver controle.js.
    if (screenId === 'controle' && typeof renderControle === 'function') renderControle();
}

function showModal(modalId) {
    document.getElementById(modalId).classList.add('active');
    if (modalId === 'modalNovoEncontro') {
        const select = document.getElementById('encontroTutorado');
        select.innerHTML = (data.tutorados || []).map(t => 
            `<option value="${t.id}">${t.nome_estudante} (${t.turma})</option>`
        ).join('');
    }
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
}

// [MODO SOMENTE LEITURA] Exibe/oculta um banner fixo no topo quando a conta do
// usuário foi inativada pela gestão. O bloqueio real das gravações acontece em
// saveData() (core.js); este banner é o aviso visível.
function atualizarBannerContaInativa() {
    const inativo = (currentUser && currentUser.active === false && currentUser.role !== 'super_admin');
    let banner = document.getElementById('bannerContaInativa');

    if (!inativo) {
        if (banner) banner.remove();
        return;
    }

    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'bannerContaInativa';
        banner.style.cssText = 'position:sticky; top:0; z-index:9999; background:#e53e3e; color:#fff; padding:10px 16px; text-align:center; font-weight:bold; font-size:14px; box-shadow:0 2px 6px rgba(0,0,0,0.2);';
        banner.innerHTML = '⚠️ Sua conta está inativada — modo somente leitura. Você pode visualizar, mas não salvar alterações. Fale com a gestão da sua escola.';
        document.body.insertBefore(banner, document.body.firstChild);
    }
}

// [PROTEÇÃO CONTRA PERDA DE DADOS] Tarja vermelha fixa quando o app NÃO conseguiu ler os
// dados da nuvem. Nesse estado o salvamento está bloqueado de propósito: o que aparece na
// tela pode ser uma cópia local (ou vazio), e gravar por cima apagaria a nuvem.
function mostrarBannerLeituraFalhou() {
    if (document.getElementById('bannerLeituraFalhou')) return;
    const banner = document.createElement('div');
    banner.id = 'bannerLeituraFalhou';
    banner.style.cssText = 'position:sticky; top:0; z-index:10001; background:#9b2c2c; color:#fff; padding:10px 16px; text-align:center; font-weight:bold; font-size:14px; box-shadow:0 2px 6px rgba(0,0,0,0.25);';
    banner.innerHTML =
        '<div style="max-width:820px; margin:0 auto;">' +
          '🛑 Não foi possível carregar seus dados da nuvem. <strong>O salvamento está bloqueado</strong> ' +
          'para proteger seus dados — nada será apagado. Recarregue a página; se continuar, avise a gestão/suporte.' +
          '<div style="margin-top:9px;">' +
            '<button class="btn btn-sm" style="background:#fff; color:#9b2c2c; font-weight:bold;" ' +
              'onclick="abrirSeletorArquivoProfsis()">⬆️ Importar dados do arquivo</button>' +
          '</div>' +
        '</div>';
    document.body.insertBefore(banner, document.body.firstChild);
}

// Aparelho novo, ou navegador limpo, numa conta que JA fez a transicao: as turmas
// vem da nuvem, mas os estudantes ficaram no outro aparelho. Sem este aviso o
// professor ve a lista vazia e conclui que perdeu tudo.
//
// De proposito NAO bloqueia a tela. Uma tela cheia aqui dependeria de eu acertar a
// deteccao em todos os casos - e um falso positivo trancaria alguem que esta bem.
// Aviso em faixa erra para o lado seguro: no maximo incomoda quem nao precisa.
function precisaRestaurarNesteAparelho() {
    if (typeof podeEnviarDadoPessoal === 'function' && podeEnviarDadoPessoal()) return false;
    if (!data) return false;
    // Antes exigia turmas > 0 na nuvem. Quem chega numa maquina nova e cuja leitura da
    // nuvem tambem falhou ficava sem aviso E sem botao - o caso exato do professor que
    // baixou o arquivo e nao tinha por onde carrega-lo.
    const semPessoal = (data.estudantes || []).length === 0
                    && (data.tutorados || []).length === 0
                    && (data.ocorrencias || []).length === 0;
    const contaJaMigrou = !!window.dadosMigradosLocalmente;
    return semPessoal && (contaJaMigrou || (data.turmas || []).length > 0);
}

function mostrarBannerSemDadosLocais() {
    if (document.getElementById('bannerSemDadosLocais')) return;
    const banner = document.createElement('div');
    banner.id = 'bannerSemDadosLocais';
    banner.style.cssText = 'position:sticky; top:0; z-index:10001; background:#1b4488; color:#fff; ' +
        'padding:12px 16px; text-align:center; font-size:14px; box-shadow:0 2px 6px rgba(0,0,0,0.25);';
    banner.innerHTML =
        '<div style="max-width:760px; margin:0 auto;">' +
          '<strong>Suas turmas estão aqui, mas os estudantes não.</strong><br>' +
          '<span style="font-size:13px; opacity:.95;">Se você tem uma cópia de segurança, pode ' +
          'importá-la agora. Normalmente os dados voltam sozinhos pela nuvem — se não voltaram, ' +
          'veja o aviso no topo da página.</span>' +
          '<div style="margin-top:9px; display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">' +
            '<button class="btn btn-sm" style="background:#fff; color:#1b4488; font-weight:bold;" ' +
              'onclick="abrirSeletorArquivoProfsis()">⬆️ Importar dados do arquivo</button>' +
            '<button class="btn btn-sm" style="background:rgba(255,255,255,.18); color:#fff;" ' +
              'onclick="listarBackupsNuvem()">Ver backups na nuvem</button>' +
            '<button class="btn btn-sm" style="background:rgba(255,255,255,.18); color:#fff;" ' +
              'onclick="abrirCentralResgate()">🛟 Procurar em tudo</button>' +
            '<button class="btn btn-sm" style="background:transparent; color:#fff; text-decoration:underline;" ' +
              'onclick="this.closest(\'#bannerSemDadosLocais\').remove()">Agora não</button>' +
          '</div>' +
        '</div>';
    document.body.insertBefore(banner, document.body.firstChild);
}

// [FASE 7] Todas as telas da conta estao ocupadas.
//
// Nao e' erro nem punicao: a conta vale para um numero de terminais, e este aqui
// chegou depois. A tela diz QUAIS estao ocupando e ha' quanto tempo, para a pessoa
// reconhecer o proprio computador antigo antes de tomar a vaga.
function renderTelaTerminalOcupado(vaga) {
    ['authContainer', 'appContainer', 'adminContainer'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });

    const quando = (t) => {
        const min = Math.round((Date.now() - (t.visto || 0)) / 60000);
        if (min < 2) return 'agora há pouco';
        if (min < 60) return 'há ' + min + ' min';
        const h = Math.round(min / 60);
        if (h < 24) return 'há ' + h + 'h';
        return 'há ' + Math.round(h / 24) + ' dia(s)';
    };

    let tela = document.getElementById('telaTerminalOcupado');
    if (!tela) {
        tela = document.createElement('div');
        tela.id = 'telaTerminalOcupado';
        tela.style.cssText = 'position:fixed; inset:0; z-index:10000; background:#f4f6fb; display:flex; ' +
            'align-items:center; justify-content:center; padding:20px; overflow:auto;';
        document.body.appendChild(tela);
    }
    tela.style.display = 'flex';

    const ocupados = vaga.ocupados || [];
    const lista = ocupados.map(t =>
        '<li style="margin:6px 0;"><strong>' + (t.apelido || 'Terminal') + '</strong>' +
        ' <span style="color:#5f6b7f;">— visto ' + quando(t) + '</span></li>').join('');

    // Dois casos diferentes: cheguei depois e a vaga está ocupada, ou eu TINHA a vez e
    // alguém assumiu enquanto eu estava com a aba parada.
    const perdiAVez = ocupados.length === 0;
    const titulo = perdiAVez ? 'Sua vez foi assumida em outro terminal'
                             : 'Sua conta já está aberta em outro lugar';
    const explicacao = perdiAVez
        ? '<p style="color:#3d4759; font-size:14px; line-height:1.6;">Alguém entrou nesta conta em outra ' +
          'tela e assumiu a vez. <strong>Nada foi apagado aqui</strong> — o que você já tinha continua ' +
          'neste aparelho, e o envio para a nuvem ficou suspenso para não sobrescrever o trabalho de lá.</p>'
        : '<p style="color:#3d4759; font-size:14px; line-height:1.6;">Esta conta vale para <strong>' +
          vaga.limite + ' tela(s) ao mesmo tempo</strong>, e ela já está sendo usada em:</p>' +
          '<ul style="color:#1c2536; font-size:14px; padding-left:20px;">' + lista + '</ul>';

    tela.innerHTML =
        '<div style="background:#fff; border-radius:12px; max-width:520px; padding:28px; ' +
             'box-shadow:0 10px 30px rgba(0,0,0,.12);">' +
          '<div style="font-size:40px; text-align:center;">🖥️</div>' +
          '<h2 style="text-align:center; color:#1f55ad; margin:10px 0 4px;">' + titulo + '</h2>' +
          explicacao +
          (perdiAVez ? '' :
            '<p style="color:#3d4759; font-size:14px; line-height:1.6;">Se um desses é o seu computador antigo, ' +
            'você pode <strong>assumir a vez aqui</strong>. O outro terminal não perde nada: a cópia dele ' +
            'continua no aparelho, e ele pode assumir de volta quando quiser.</p>') +
          '<button class="btn btn-primary" style="width:100%; margin-top:14px;" ' +
            'onclick="confirmarAssumirTerminal(this)">' +
            (perdiAVez ? 'Assumir de volta neste terminal' : 'Assumir a vez neste terminal') + '</button>' +
          '<button class="btn btn-secondary" style="width:100%; margin-top:8px;" onclick="logout()">Sair</button>' +
          '<p style="color:#7a869a; font-size:12px; margin-top:14px; text-align:center;">' +
            'Precisa de mais telas? A gestão pode pedir o aumento do limite ao suporte.</p>' +
        '</div>';
}

async function confirmarAssumirTerminal(botao) {
    if (botao) { botao.disabled = true; botao.textContent = 'Assumindo...'; }
    try {
        await assumirVaga();
        location.reload();
    } catch (e) {
        alert('Não consegui assumir a vez: ' + (e && e.message));
        if (botao) { botao.disabled = false; botao.textContent = 'Assumir a vez neste terminal'; }
    }
}

// Chegou mudança de outro aparelho (core.js: escutarOutrosAparelhos). Redesenha a tela
// aberta, mas nunca no meio de uma digitação ou com uma janela aberta: espera e tenta de
// novo. Telas com editor próprio (Ferramentas, Documentos, Estagiário...) não são
// redesenhadas; pegam o dado novo na próxima vez que forem abertas.
const RENDER_SINCRONIZAVEL = {
    dashboard: () => renderDashboard(), turmas: () => renderTurmas(), tutoria: () => renderTutoria(),
    registrosProfessor: () => renderRegistrosProfessor(), registrosGestor: () => renderRegistrosGestor(),
    ocorrenciasGestor: () => renderOcorrenciasGestor(), tutoriasGestor: () => renderTutoriasGestor(),
    controle: () => { if (typeof renderControle === 'function') renderControle(); }
};
let _timerTelaSincronizada = null;
function atualizarTelaAposSincronizar() {
    clearTimeout(_timerTelaSincronizada);
    const ativo = document.activeElement;
    const digitando = ativo && (/^(INPUT|TEXTAREA|SELECT)$/.test(ativo.tagName) || ativo.isContentEditable);
    if (digitando || document.querySelector('.modal.active')) {
        _timerTelaSincronizada = setTimeout(atualizarTelaAposSincronizar, 3000);
        return;
    }
    const tela = document.querySelector('.screen.active');
    if (!tela) return;
    try {
        if (tela.id === 'turmaDetalhe') {
            if (!turmaAtual) return;
            const aba = Array.from(document.querySelectorAll('#turmaDetalhe .turma-tab')).find(t => t.style.display !== 'none');
            const nome = aba ? aba.id.replace(/^tab/, '') : '';
            if (nome) showTurmaTab(nome.charAt(0).toLowerCase() + nome.slice(1));
        } else if (RENDER_SINCRONIZAVEL[tela.id]) {
            RENDER_SINCRONIZAVEL[tela.id]();
        } else return;
        mostrarAvisoSincronizado();
    } catch (e) { console.warn('[EdiProf] Redesenhar após sincronizar:', e); }
}

function mostrarAvisoSincronizado() {
    let el = document.getElementById('avisoSincronizado');
    if (!el) {
        el = document.createElement('div');
        el.id = 'avisoSincronizado';
        el.className = 'no-print';
        el.setAttribute('role', 'status');
        el.style.cssText = 'position:fixed; right:16px; top:16px; z-index:1100; background:#1c2536; color:#fff; padding:8px 12px; border-radius:8px; font-size:13px; box-shadow:0 4px 14px rgba(0,0,0,.2);';
        document.body.appendChild(el);
    }
    el.textContent = '🔄 Atualizado com o que foi feito em outro aparelho';
    el.style.display = 'block';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.display = 'none'; }, 3500);
}

// Ao voltar para a aba, confere se a vez continua sendo desta tela. Sem temporizador:
// verificar a cada poucos minutos com a aba parada seria leitura paga sem serventia.
let _ultimaConferenciaTerminal = 0;
document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (!currentUser || typeof terminalAindaTemVaga !== 'function') return;
    if (Date.now() - _ultimaConferenciaTerminal < 5 * 60000) return;
    _ultimaConferenciaTerminal = Date.now();
    try {
        if (await terminalAindaTemVaga()) return;
        // Perdeu a vez enquanto estava fora: trava o envio para a nuvem (esta tela
        // pode estar desatualizada) e explica, sem apagar nada.
        window.bloquearEscritaNuvem = true;
        renderTelaTerminalOcupado({ limite: '—', ocupados: [] });
    } catch (e) { /* nunca trancar por falha de rede */ }
});

// "Forçar o backup" de uma conta depois da transição não é um botão só: o dado
// pessoal mora no aparelho e a nuvem só aceita o bloco cifrado. Então isto faz as
// duas coisas, na ordem que não depende de nada dar certo: primeiro o arquivo, que
// sempre funciona e fica na mão do professor, e só depois a nuvem, que pode falhar
// por falta de chave ou de rede. E relata os dois desfechos, sem arredondar.
async function forcarBackupAgora() {
    if (!currentUser) return alert('Entre na sua conta primeiro.');

    if (window.bloquearEscritaLocal) {
        return alert('Não vou forçar backup agora.\n\nA abertura detectou que a cópia deste aparelho ' +
            'não carregou por inteiro, e um backup feito assim gravaria a tela vazia por cima de um ' +
            'backup bom.\n\nRecarregue a página primeiro.');
    }

    const censo = (typeof censoPessoal === 'function') ? censoPessoal(data) : { total: 0, por: {} };
    const resumo = Object.keys(censo.por).map(k => censo.por[k] + ' ' + k).join(', ') || 'nenhum registro pessoal';

    if (!confirm('Forçar backup agora?\n\nVai ser guardado: ' + resumo + '.\n\n' +
        '1. O arquivo .profsis é baixado para este aparelho.\n' +
        '2. O backup na nuvem é criado (cifrado, depois da transição).')) return;

    const baixou = (typeof exportarArquivoProfsis === 'function') ? exportarArquivoProfsis() : false;

    let nuvem = 'não tentado';
    try {
        const antes = window._ultimoBackupOk;
        window._ultimoBackupOk = null;
        await criarBackupNuvem(true);
        nuvem = window._ultimoBackupOk ? 'criado' : 'não criado (veja o aviso no console)';
        if (!window._ultimoBackupOk) window._ultimoBackupOk = antes;
    } catch (e) {
        nuvem = 'falhou: ' + e.message;
    }

    alert('Backup forçado.\n\n' +
          'Arquivo neste aparelho: ' + (baixou ? 'BAIXADO' : 'NÃO baixado') + '\n' +
          'Backup na nuvem: ' + nuvem + '\n\n' +
          'Conteúdo: ' + resumo + '.\n\n' +
          (baixou ? 'Guarde o arquivo fora deste aparelho: é a cópia que não depende de nada.' : ''));
}

// A abertura detectou que a cópia DESTE aparelho voltou vazia onde havia registro.
// Depois da transição esta cópia é a única que existe, então isto é a emergência do
// sistema: tudo já está bloqueado (core.js), e esta tarja existe para o professor
// não fechar a aba achando que perdeu o ano — e para não deixá-lo sem saída.
function mostrarBannerPerdaLocal() {
    if (document.getElementById('bannerPerdaLocal')) return;
    const v = window.perdaLocalDetectada || {};
    const perdas = (v.perdas || []).slice(0, 4).join(', ');

    const banner = document.createElement('div');
    banner.id = 'bannerPerdaLocal';
    banner.style.cssText = 'position:sticky; top:0; z-index:10002; background:#742a2a; color:#fff; ' +
        'padding:14px 16px; text-align:center; font-size:14px; box-shadow:0 2px 10px rgba(0,0,0,0.35);';
    banner.innerHTML =
        '<div style="max-width:820px; margin:0 auto;">' +
          '🛑 <strong>Seus dados não carregaram — e o salvamento está BLOQUEADO.</strong><br>' +
          '<span style="font-size:13px; opacity:.95;">Este aparelho tinha ' +
            ((v.anterior && v.anterior.total) || 0) + ' registro(s)' +
            (perdas ? ' (' + perdas + ')' : '') + ' e desta vez a leitura voltou vazia. ' +
            '<strong>Nada foi apagado</strong>: o bloqueio existe justamente para o sistema não ' +
            'gravar essa tela vazia por cima do que está guardado.</span>' +
          '<div style="margin-top:10px; display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">' +
            '<button class="btn btn-sm" style="background:#fff; color:#742a2a; font-weight:bold;" ' +
              'onclick="location.reload()">🔄 Tentar carregar de novo</button>' +
            '<button class="btn btn-sm" style="background:rgba(255,255,255,.2); color:#fff;" ' +
              'onclick="abrirSeletorArquivoProfsis()">⬆️ Importar do meu arquivo</button>' +
            '<button class="btn btn-sm" style="background:rgba(255,255,255,.2); color:#fff;" ' +
              'onclick="listarBackupsNuvem()">📋 Ver backups na nuvem</button>' +
            '<button class="btn btn-sm" style="background:transparent; color:#fff; text-decoration:underline;" ' +
              'onclick="liberarGravacaoAposPerda()">Fui eu que apaguei — liberar</button>' +
          '</div>' +
        '</div>';
    document.body.insertBefore(banner, document.body.firstChild);
}

// A saída para quem realmente apagou tudo de propósito. Existe porque um bloqueio
// sem saída é uma prisão: o professor que esvaziou a conta de propósito não pode
// ficar impedido de trabalhar por causa de uma proteção que errou a favor dele.
async function liberarGravacaoAposPerda() {
    const v = window.perdaLocalDetectada || {};
    if (!confirm('Só confirme se você REALMENTE apagou seus dados de propósito.\n\n' +
        'Este aparelho registrava ' + ((v.anterior && v.anterior.total) || 0) + ' item(ns). ' +
        'Ao liberar, o sistema volta a gravar — e a tela vazia de agora passa a ser o que fica guardado.\n\n' +
        'Se você não apagou nada, clique em Cancelar e tente "Tentar carregar de novo".')) return;

    try {
        const chave = getStorageKey(currentUser);
        if (typeof metaSet === 'function') await metaSet('censoLocal_' + chave, { por: {}, total: 0, em: new Date().toISOString() });
    } catch (e) {}

    window.bloquearEscritaLocal = false;
    window.perdaLocalDetectada = null;
    window.dadosCarregados = true;
    const b = document.getElementById('bannerPerdaLocal');
    if (b) b.remove();
    alert('Gravação liberada. O sistema volta a salvar normalmente.');
}

// Depois da transição o backup diário só sobe CIFRADO, e a chave que o cifra vive
// neste aparelho desde o último login com senha. Quem ficou logado por sessão
// restaurada não a tem — e sem ela NENHUM backup é criado. Como os backups antigos
// já foram apagados pela transição, o silêncio aqui significa conta sem nenhuma
// rede de proteção. Esta faixa existe para que isso nunca mais passe despercebido.
function mostrarBannerBackupSemChave() {
    if (document.getElementById('bannerBackupSemChave')) return;
    const banner = document.createElement('div');
    banner.id = 'bannerBackupSemChave';
    banner.style.cssText = 'position:sticky; top:0; z-index:10001; background:#975a16; color:#fff; ' +
        'padding:12px 16px; text-align:center; font-size:14px; box-shadow:0 2px 6px rgba(0,0,0,0.25);';
    banner.innerHTML =
        '<div style="max-width:780px; margin:0 auto;">' +
          '<strong>Seus backups na nuvem estão parados.</strong><br>' +
          '<span style="font-size:13px; opacity:.95;">Depois da transição o backup sobe cifrado, e a ' +
          'chave que o abre só é liberada quando você entra com a sua senha. Enquanto isso, nenhum ' +
          'backup novo está sendo criado.</span>' +
          '<div style="margin-top:9px; display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">' +
            '<button class="btn btn-sm" style="background:#fff; color:#975a16; font-weight:bold;" ' +
              'onclick="liberarChaveBackup()">🔑 Liberar meus backups</button>' +
            '<button class="btn btn-sm" style="background:rgba(255,255,255,.18); color:#fff;" ' +
              'onclick="exportarArquivoProfsis()">⬇️ Baixar cópia agora</button>' +
          '</div>' +
        '</div>';
    document.body.insertBefore(banner, document.body.firstChild);
}

// Pede a senha uma vez, libera a chave e faz o backup na hora — para o professor ver
// o resultado, em vez de ficar esperando a próxima abertura do sistema.
async function liberarChaveBackup() {
    if (!currentUser || !currentUser.uid) {
        return alert('Não consigo identificar sua conta no Firebase.\n\nSaia e entre de novo com e-mail e senha.');
    }
    if (typeof desbloquearChaveBackupComSenha !== 'function') {
        return alert('O módulo de criptografia não carregou. Recarregue a página.');
    }
    const senha = prompt('Digite a senha da sua conta para liberar a chave de backup deste aparelho:');
    if (!senha) return;

    try {
        const chave = await desbloquearChaveBackupComSenha(currentUser.uid, senha);
        if (!chave) return alert('Não consegui liberar a chave. Confira a senha e tente de novo.');

        const b = document.getElementById('bannerBackupSemChave');
        if (b) b.remove();
        window.backupSemChave = false;

        await criarBackupNuvem(true);
        alert('Pronto. A chave está neste aparelho e um backup cifrado acabou de ser criado.\n\n' +
              'O backup diário volta a rodar sozinho.');
    } catch (e) {
        alert('Não consegui liberar a chave: ' + e.message);
    }
}

// [SEGURANÇA] Tela de bloqueio para perfil novo aguardando liberação da gestão.
// Substitui completamente a interface do app: nenhum dado da escola é carregado e
// nenhuma ferramenta fica acessível enquanto o gestor não confirmar o acesso.
async function renderTelaAguardandoAprovacao() {
    // Esconde os demais containers para não deixar nenhuma ferramenta visível.
    ['authContainer', 'appContainer', 'adminContainer'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });

    const rejeitado = currentUser && currentUser.rejected === true;

    // Descobre o nome da escola só para orientar o usuário (não carrega dados da escola).
    let nomeEscola = '';
    try {
        if (currentUser && (currentUser.schoolId || currentUser.espacoId)) {
            const escola = (typeof resolverEscolaAtual === 'function') ? await resolverEscolaAtual() : null;
            if (escola) nomeEscola = escola.nome || escola.nomeCompleto || '';
        }
    } catch (e) { /* silencioso */ }

    let tela = document.getElementById('pendingApprovalScreen');
    if (!tela) {
        tela = document.createElement('div');
        tela.id = 'pendingApprovalScreen';
        tela.style.cssText = 'position:fixed; inset:0; z-index:10000; background:#f4f6fb; display:flex; align-items:center; justify-content:center; padding:20px; overflow:auto;';
        document.body.appendChild(tela);
    }
    tela.style.display = 'flex';

    const icone = rejeitado ? '⛔' : '⏳';
    const titulo = rejeitado ? 'Acesso não liberado' : 'Aguardando liberação da gestão';
    const cor = rejeitado ? '#c53030' : '#2b6cb0';
    const mensagem = rejeitado
        ? 'A gestão da sua escola não liberou o acesso deste perfil. Se você acredita que isso é um engano, procure o gestor(a) da escola para regularizar sua situação.'
        : 'Por segurança, perfis novos não acessam os dados da escola imediatamente. Seu cadastro foi recebido e está aguardando a confirmação do gestor(a) da escola. Assim que o acesso for liberado, todas as ferramentas ficarão disponíveis para você.';

    tela.innerHTML = `
        <div style="max-width:460px; width:100%; background:#fff; border-radius:14px; box-shadow:0 10px 30px rgba(0,0,0,0.12); padding:32px; text-align:center;">
            <div style="font-size:56px; line-height:1; margin-bottom:8px;">${icone}</div>
            <h2 style="color:${cor}; margin:0 0 6px;">${titulo}</h2>
            ${nomeEscola ? `<p style="color:#3d4759; font-weight:600; margin:0 0 14px;">🏫 ${nomeEscola}</p>` : ''}
            <p style="color:#3d4759; font-size:15px; line-height:1.5; margin:0 0 22px;">${mensagem}</p>
            <p style="color:#5f6b7f; font-size:13px; margin:0 0 22px;">Olá, <strong>${(currentUser && currentUser.nome) || (currentUser && currentUser.email) || 'professor(a)'}</strong>. ${rejeitado ? '' : 'Você será liberado(a) automaticamente após a confirmação.'}</p>
            <button class="btn btn-primary" style="width:100%; margin-bottom:10px;" onclick="verificarLiberacaoAcesso()">🔄 Já fui liberado? Verificar novamente</button>
            <button class="btn btn-secondary" style="width:100%;" onclick="logout()">Sair</button>
        </div>`;
}

// Rebusca o perfil no banco e, se a gestão já liberou, entra normalmente no sistema.
async function verificarLiberacaoAcesso() {
    try {
        if (currentUser && currentUser.email) {
            const usersData = await getData('system', 'users_list');
            const users = (usersData && usersData.list) ? usersData.list : [];
            const fresh = users.find(u => (u.email || '').trim().toLowerCase() === currentUser.email.trim().toLowerCase());
            if (fresh) {
                const currentId = currentUser.id;
                const currentUid = currentUser.uid;
                currentUser = { ...fresh, id: currentId };
                if (currentUid) currentUser.uid = currentUid;
                localStorage.setItem('app_current_user', JSON.stringify(currentUser));
            }
        }
    } catch (e) { console.warn('Erro ao verificar liberação de acesso:', e); }

    if (usuarioAguardandoAprovacao(currentUser)) {
        alert(currentUser && currentUser.rejected
            ? 'Seu acesso ainda não foi liberado. Procure a gestão da sua escola.'
            : 'Seu acesso ainda não foi liberado pela gestão. Tente novamente mais tarde.');
        // Atualiza a tela (caso tenha passado de pendente para recusado, ou vice-versa).
        renderTelaAguardandoAprovacao();
        return;
    }

    // Liberado! Remove a tela de bloqueio e entra no app.
    const tela = document.getElementById('pendingApprovalScreen');
    if (tela) tela.remove();
    iniciarApp();
}

// A tarja de apoio virou parte de assinatura.js (atualizarBannerApoio), junto com os
// planos e o estado da assinatura no cartao.

// Helper para buscar grade da escola
async function getGradeEscola() {
    if (currentUser && currentUser.schoolId) {
        const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
        const gestorData = await getData('app_data', key);
        return (gestorData && gestorData.gradeHoraria) ? gestorData.gradeHoraria : [];
    }
    return [];
}

// Helpers de Faltas do Dia
function isEstudanteFalta(estudanteId, dateStr) {
    if (!estudanteId) return false;
    return (data.presencas || []).some(p => p.id_estudante == estudanteId && p.data == dateStr && p.status === 'falta');
}
function getFaltaBadgeHtml(estudanteId, dateStr) {
    if (isEstudanteFalta(estudanteId, dateStr)) {
        return `<span style="color:#e53e3e; font-weight:bold; margin-right:4px;" title="Falta registrada neste dia">F</span>`;
    }
    return '';
}

// --- DASHBOARD ---
// ---------------------------------------------------------------------------------------
// INÍCIO DO PROFESSOR: Agenda do Dia, card de Ferramentas e banner de Novidades
// ---------------------------------------------------------------------------------------

// Nomes dos horários fixos que a gestão marca na grade (Café, Almoço, Tutoria...). A lista
// de verdade vem da escola (gestorData.tiposHorarioFixo); esta é só a reserva para escola
// antiga que ainda não salvou a lista — os mesmos nomes padrão do gestor.js.
const TIPOS_HORARIO_FIXO_PADRAO = {
    tutoria: '🎓 Tutoria', almoco: '🍽️ Almoço', cafe: '☕ Café', atpca: '📚 ATPCA',
    apcg: '📝 APCG', reuniao: '🤝 Reunião', evento: '⭐ Evento / atividade especial'
};

function escDash(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Valor para pôr dentro de onclick="...": número vai como número; texto vai entre aspas
// SIMPLES. (JSON.stringify punha aspas duplas, que fechavam o atributo onclick e o botão
// "Ir para Turma" não fazia nada quando o id da turma era texto.)
function argOnclick(v) {
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return "'" + String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;').replace(/</g, '&lt;') + "'";
}

function nomeHorarioFixo(tipo, tiposFixos) {
    const t = (tiposFixos || []).find(x => x.id === tipo);
    if (t && t.nome) return t.nome;
    return TIPOS_HORARIO_FIXO_PADRAO[tipo] || String(tipo).toUpperCase();
}

// Monta a "Agenda do Dia": cada horário da grade de hoje vira uma linha, e as tutorias
// agendadas para hoje entram no mesmo cronograma. Antes, horário fixo (café, almoço,
// tutoria marcada pela gestão) aparecia como "Livre" e as tutorias ficavam num card à parte.
//   - horário fixo da gestão  -> o nome do evento (☕ Café, 🍽️ Almoço...) + o rótulo, se houver;
//   - horário de tutoria      -> "🎓 Tutoria" e, logo abaixo, cada estudante agendado com "Registrar";
//   - tutoria agendada fora de qualquer horário da grade -> entra na hora dela, na ordem.
function montarAgendaDoDiaHtml(blocosHoje, minhasAulas, agendamentosHoje, tiposFixos, ehExcecao) {
    const agora = new Date();
    const hhmm = String(agora.getHours()).padStart(2, '0') + ':' + String(agora.getMinutes()).padStart(2, '0');
    const ehAgora = (ini, fim) => !!(ini && fim && ini <= hhmm && hhmm < fim);
    const seloAgora = (ini, fim) => ehAgora(ini, fim) ? '<span class="agd-agora">agora</span>' : '';
    const tutorados = data.tutorados || [];
    const usados = new Set();

    const linhasTutorados = (ini, fim) => {
        const doHorario = agendamentosHoje.filter(a => !usados.has(a) && a.inicio && a.inicio >= ini && a.inicio < (fim || ini + '~'));
        doHorario.forEach(a => usados.add(a));
        if (!doHorario.length) return '<div class="agd-sub agd-vazio">Nenhum estudante agendado neste horário.</div>';
        return doHorario.map(a => {
            const t = tutorados.find(x => x.id == a.tutoradoId);
            return `<button type="button" class="agd-sub agd-tutorado" onclick="registrarEncontroAtalho(${argOnclick(a.tutoradoId)})">
                <span>👤 ${a.inicio !== ini ? a.inicio + ' · ' : ''}${escDash(t ? t.nome_estudante : 'Estudante removido')}</span><span>📝 Registrar</span></button>`;
        }).join('');
    };

    const linhaTutoria = (ini, fim, rotulo) => `
        <div class="agd-item agd-tutoria${ehAgora(ini, fim) ? ' agd-item-agora' : ''}">
            <button type="button" class="agd-linha" onclick="showScreen('tutoria')">
                <span><strong>${ini}</strong> - ${escDash(rotulo)}${seloAgora(ini, fim)}</span><span>Tutoria →</span>
            </button>
            ${linhasTutorados(ini, fim)}
        </div>`;

    const itens = (blocosHoje || []).map(bloco => {
        const ini = bloco.inicio, fim = bloco.fim;
        const aula = minhasAulas.find(a => a.id_bloco == bloco.id);
        const rotuloGestor = bloco.label ? ' · ' + bloco.label : '';

        // Horário fixo da gestão: vale o que a gestão marcou (a Minha Agenda mostra o cadeado).
        if (bloco.tipo) {
            const nome = nomeHorarioFixo(bloco.tipo, tiposFixos) + rotuloGestor;
            if (bloco.tipo === 'tutoria') return { ini, html: linhaTutoria(ini, fim, nome) };
            return { ini, html: `<div class="agd-item agd-fixo${ehAgora(ini, fim) ? ' agd-item-agora' : ''}">
                <span><strong>${ini}</strong>${fim ? '–' + fim : ''} · ${escDash(nome)}${seloAgora(ini, fim)}</span></div>` };
        }
        if (!aula) {
            return { ini, html: `<div class="agd-item agd-livre"><span>${ini} - Livre${escDash(rotuloGestor)}</span></div>` };
        }
        if (aula.tipo === 'aula' && aula.id_turma) {
            const turma = (data.turmas || []).find(t => t.id == aula.id_turma);
            return { ini, html: `<button class="btn btn-primary agd-aula${ehAgora(ini, fim) ? ' agd-item-agora' : ''}" onclick="abrirTurma(${argOnclick(turma ? turma.id : aula.id_turma)})">
                <span><strong>${ini}</strong> - ${escDash(turma ? turma.nome + (turma.disciplina ? ' · ' + turma.disciplina : '') : 'Turma Removida')}${seloAgora(ini, fim)}</span>
                <span>${turma && currentUser && currentUser.roboSalaFuturo === true && turma.tipo !== 'eletiva' ? `<span class="agd-robo" data-robo-id="${escDash(getTodayString() + '_' + bloco.id + '_' + turma.id)}"></span>` : ''}Ir para Turma →</span></button>${turma ? `<div class="agd-equip" data-eq-turma="${escDash(turma.id)}" data-eq-ini="${escDash(ini)}" data-eq-fim="${escDash(fim || '')}"></div>` : ''}` };
        }
        if (aula.tipo === 'tutoria') return { ini, html: linhaTutoria(ini, fim, '🎓 Tutoria') };
        // Estudo, Reunião, APCG, etc. (escolhidos pelo professor na Minha Agenda)
        return { ini, html: `<div class="alert alert-info agd-outro">
            <strong>${ini}</strong> - ${escDash(String(aula.tipo || '').toUpperCase())} ${aula.tema ? '(' + escDash(aula.tema) + ')' : ''}</div>` };
    });

    // Tutorias agendadas que não caíram em nenhum horário de tutoria da grade.
    agendamentosHoje.filter(a => !usados.has(a)).forEach(a => {
        const t = tutorados.find(x => x.id == a.tutoradoId);
        itens.push({ ini: a.inicio || '', html: `<div class="agd-item agd-tutoria">
            <button type="button" class="agd-linha" onclick="registrarEncontroAtalho(${argOnclick(a.tutoradoId)})">
                <span><strong>${a.inicio || ''}</strong> - 🎓 Tutoria · ${escDash(t ? t.nome_estudante : 'Estudante removido')}${seloAgora(a.inicio, a.fim)}</span><span>📝 Registrar</span>
            </button></div>` });
    });

    if (!itens.length) return '<p class="empty-state">Sem grade configurada para hoje.</p>';
    itens.sort((a, b) => String(a.ini).localeCompare(String(b.ini)));
    return (ehExcecao ? '<div class="alert alert-warning" style="margin-bottom:10px; font-size:12px;">⚠️ Horário Especial Definido pela Gestão</div>' : '')
        + '<div class="agd-lista">' + itens.map(i => i.html).join('') + '</div>';
}

// Atalhos do card "Ferramentas" do Início: cada um abre direto a ferramenta, sem passar
// pelo catálogo. O portão do plano continua no clique (abrirFerramentaPdf/Video/IMG).
const ATALHOS_DASHBOARD_FERRAMENTAS = [
    { aba: 'pdf',    emoji: '📕', nome: 'PDF',            desc: 'Juntar, dividir, comprimir' },
    { aba: 'img',    emoji: '🖼️', nome: 'Imagem',         desc: 'Editar, cortar, ampliar' },
    { aba: 'atelie', emoji: '🖌️', nome: 'Ateliê',         desc: 'Cartaz, certificado, arte' },
    { aba: 'video', ferramenta: 'montar', emoji: '🎞️', nome: 'Editor de vídeo', desc: 'Cortes, textos e música' },
    { aba: 'quiz',   emoji: '🎯', nome: 'Na Mosca!',      desc: 'Quiz ao vivo com a turma' },
    { aba: 'video', ferramenta: 'baixar-link', emoji: '🔗', nome: 'Baixar vídeo', desc: 'Pelo link do vídeo' },
    { aba: 'img', ferramenta: 'removerMarca', emoji: '🧽', nome: "Tirar marca d'água", desc: 'Apaga o texto por cima' },
    { aba: 'poster', emoji: '🧱', nome: 'Pôster',         desc: 'Imagem em várias folhas' }
];

function htmlAtalhosFerramentas() {
    return `<div class="dash-ferr-grade">
        ${ATALHOS_DASHBOARD_FERRAMENTAS.map((a, i) => `
            <button type="button" class="dash-ferr-item" data-atalho="${i}" onclick="abrirAtalhoFerramenta('${a.aba}', ${a.ferramenta ? `'${a.ferramenta}'` : 'null'})">
                <span class="dash-ferr-emoji">${a.emoji}</span>
                <span class="dash-ferr-nome">${escDash(a.nome)}</span>
                <span class="dash-ferr-desc">${escDash(a.desc)}</span>
            </button>`).join('')}
    </div>
    <button type="button" class="btn btn-sm btn-secondary dash-ferr-todas" onclick="abrirAtalhoFerramenta()">Ver todas as ferramentas →</button>`;
}

// Abre a tela Ferramentas já na aba (e, se for o caso, já dentro da ferramenta).
function abrirAtalhoFerramenta(aba, ferramenta) {
    if (aba && typeof definirAbaFerramentas === 'function') definirAbaFerramentas(aba);
    const botaoMenu = document.querySelector('#appContainer nav.app-nav button[onclick*="showScreen(\'ferramentas\'"]');
    showScreen('ferramentas', botaoMenu ? { currentTarget: botaoMenu } : undefined);
    if (!ferramenta) return;
    try {
        if (aba === 'img' && typeof renderImg === 'function') renderImg(ferramenta);
        else if (aba === 'video' && typeof abrirFerramentaVideo === 'function') abrirFerramentaVideo(ferramenta);
        else if (aba === 'pdf' && typeof abrirFerramentaPdf === 'function') abrirFerramentaPdf(ferramenta);
    } catch (e) { console.error('[Início] atalho de ferramenta', e); }
}

// Banner rotativo de novidades (só no computador: no celular o CSS esconde). Para anunciar
// algo novo, ponha uma linha NO TOPO desta lista — a mais nova aparece primeiro.
const NOVIDADES_SISPROF = [
    { emoji: '💻', titulo: 'Agenda de notebooks e tablets', texto: 'Reserve os equipamentos da escola para a aula e deixe cada estudante informar qual pegou pelo link, em menos de 1 minuto.', botao: 'Abrir agenda', abrir: () => abrirAtalhoFerramenta('equip') },
    { emoji: '📥', titulo: 'Aviso da gestão com IA', texto: 'Cole a mensagem ou o print do WhatsApp: a IA lança compromissos e lembretes na sua agenda.', botao: 'Experimentar', abrir: () => abrirAvisoGestaoIA() },
    { emoji: '🎞️', titulo: 'Editor de vídeo de cara nova', texto: 'O editor agora abre em tela cheia, com linha do tempo, textos e música.', botao: 'Abrir editor', abrir: () => abrirAtalhoFerramenta('video', 'montar') },
    { emoji: '🃏', titulo: 'Mesa de páginas no PDF', texto: 'Veja todas as páginas de uma vez, arraste para reordenar, gire e apague.', botao: 'Abrir', abrir: () => abrirAtalhoFerramenta('pdf', 'mesa-paginas') },
    { emoji: '📐', titulo: 'Endireitar foto de folha', texto: 'Tirou foto torta de uma atividade? A folha fica reta, como se fosse escaneada.', botao: 'Experimentar', abrir: () => abrirAtalhoFerramenta('img', 'endireitar') },
    { emoji: '🖌️', titulo: 'Ateliê com efeitos', texto: 'Sombra, brilho e recortes para deixar cartazes e certificados mais bonitos.', botao: 'Abrir Ateliê', abrir: () => abrirAtalhoFerramenta('atelie') },
    { emoji: '📘', titulo: 'Anexo IV (novo modelo)', texto: 'O Estagiário monta a atividade DUA da turma com os apoios de cada estudante.', botao: 'Gerar agora', abrir: abrirAnexo4PeloInicio },
    { emoji: '🧽', titulo: "Remover marca d'água", texto: 'Marque a área e o texto por cima da imagem some.', botao: 'Experimentar', abrir: () => abrirAtalhoFerramenta('img', 'removerMarca') },
    { emoji: '🔗', titulo: 'Baixar vídeo por link', texto: 'Cole o link do vídeo e baixe para usar na aula.', botao: 'Abrir', abrir: () => abrirAtalhoFerramenta('video', 'baixar-link') },
    { emoji: '🎯', titulo: 'Na Mosca! — quiz ao vivo', texto: 'Os estudantes respondem pelo celular, sem precisar de conta.', botao: 'Criar quiz', abrir: () => abrirAtalhoFerramenta('quiz') },
    { emoji: '❓', titulo: 'Tutoriais e botão "?"', texto: 'Manuais de cada página e um tour pela tela em que você está.', botao: 'Ver tutoriais', abrir: () => showScreen('tutoriais') }
];

async function abrirAnexo4PeloInicio() {
    if (typeof abrirModalGerarDocumentoIA !== 'function') return;
    await abrirModalGerarDocumentoIA();
    const sel = document.getElementById('iaDocTipo');
    if (sel && sel.querySelector('option[value="anexo4_dua"]')) {
        sel.value = 'anexo4_dua';
        if (typeof toggleTipoDocumentoIA === 'function') toggleTipoDocumentoIA();
    }
}

let novidadeAtual = 0;
let novidadesTimer = null;

function htmlNovidadesDashboard() {
    return `<div class="nov-topo"><h2>✨ Novidades</h2>
            <div class="nov-setas">
                <button type="button" aria-label="Novidade anterior" onclick="mudarNovidade(-1, true)">‹</button>
                <button type="button" aria-label="Próxima novidade" onclick="mudarNovidade(1, true)">›</button>
            </div></div>
        <div class="nov-palco">
            ${NOVIDADES_SISPROF.map((n, i) => `
                <div class="nov-slide${i === novidadeAtual ? ' ativo' : ''}" data-i="${i}" aria-hidden="${i === novidadeAtual ? 'false' : 'true'}">
                    <div class="nov-emoji">${n.emoji}</div>
                    <div class="nov-selo">NOVO</div>
                    <h3 class="nov-titulo">${escDash(n.titulo)}</h3>
                    <p class="nov-texto">${escDash(n.texto)}</p>
                    <button type="button" class="btn btn-primary btn-sm" onclick="abrirNovidade(${i})">${escDash(n.botao)} →</button>
                </div>`).join('')}
        </div>
        <div class="nov-pontos">${NOVIDADES_SISPROF.map((_, i) => `<button type="button" class="${i === novidadeAtual ? 'ativo' : ''}" aria-label="Novidade ${i + 1}" onclick="mudarNovidade(${i - novidadeAtual}, true)"></button>`).join('')}</div>`;
}

function abrirNovidade(i) {
    const n = NOVIDADES_SISPROF[i];
    if (n && typeof n.abrir === 'function') n.abrir();
}

function mudarNovidade(passo, manual) {
    const caixa = document.getElementById('novidadesDashboard');
    if (!caixa) return;
    const total = NOVIDADES_SISPROF.length;
    // Os pontos são desenhados com o índice da hora em que nasceram; recalcula pelo clicado.
    novidadeAtual = ((novidadeAtual + passo) % total + total) % total;
    caixa.querySelectorAll('.nov-slide').forEach(s => {
        const ativo = Number(s.dataset.i) === novidadeAtual;
        s.classList.toggle('ativo', ativo);
        s.setAttribute('aria-hidden', ativo ? 'false' : 'true');
    });
    caixa.querySelectorAll('.nov-pontos button').forEach((b, i) => {
        b.classList.toggle('ativo', i === novidadeAtual);
        b.setAttribute('onclick', `mudarNovidade(${i - novidadeAtual}, true)`);
    });
    if (manual) iniciarNovidadesDashboard();
}

function iniciarNovidadesDashboard() {
    if (novidadesTimer) clearInterval(novidadesTimer);
    novidadesTimer = null;
    const caixa = document.getElementById('novidadesDashboard');
    if (!caixa || caixa.dataset.ligado) { if (caixa) ligarTimerNovidades(); return; }
    caixa.dataset.ligado = '1';
    // Para de girar enquanto o mouse está em cima (para dar tempo de ler e clicar).
    caixa.addEventListener('mouseenter', () => { caixa.dataset.pausa = '1'; });
    caixa.addEventListener('mouseleave', () => { delete caixa.dataset.pausa; });
    ligarTimerNovidades();
}

function ligarTimerNovidades() {
    if (novidadesTimer) clearInterval(novidadesTimer);
    novidadesTimer = setInterval(() => {
        const caixa = document.getElementById('novidadesDashboard');
        // Saiu do Início (ou o banner está escondido, no celular): para de girar.
        if (!caixa || !caixa.offsetParent) { clearInterval(novidadesTimer); novidadesTimer = null; return; }
        if (caixa.dataset.pausa || document.hidden) return;
        mudarNovidade(1);
    }, 7000);
}

async function renderDashboard() {
    const today = getTodayString();
    const dashboardContainer = document.getElementById('dashboard');
    const ultimoBackup = await getUltimoBackupInfo();
    const infoBackupStr = ultimoBackup ? `<span style="font-size:11px; color:#5f6b7f; font-weight:normal;">(Último: ${ultimoBackup})</span>` : '';
    
    // Limpa o conteúdo atual para evitar sobreposição ou duplicidade
    dashboardContainer.innerHTML = '';
    
    // 1. VISÃO DO GESTOR
    if (currentViewMode === 'gestor') {
        // As ocorrências registradas pelos professores chegam pelo recorte de cada um
        // (listaescola.js); se chegou alguma nova, o painel é redesenhado com a contagem certa.
        if (typeof atualizarOcorrenciasDosProfessores === 'function') {
            atualizarOcorrenciasDosProfessores(() => {
                const dash = document.getElementById('dashboard');
                if (dash && dash.classList.contains('active')) renderDashboard();
            });
        }
        // Filtra ocorrências pendentes que NÃO sejam do tipo 'rapida'
        const ocorrencias = (data.ocorrencias || []).filter(o => (o.status || 'pendente') === 'pendente' && o.tipo !== 'rapida');
        const registros = (data.registrosAdministrativos || []);
        const avisosRaw = (data.avisosMural || []);
        const avisos = Array.from(new Map(avisosRaw.map(item => [item.id, item])).values());

        dashboardContainer.innerHTML = `
            <div class="grid">
                <div class="card">
                    <h2>⚠️ Ocorrências</h2>
                    <div style="font-size: 24px; font-weight: bold; color: #e53e3e;">
                        ${ocorrencias.length} <span style="font-size:14px; color:#5f6b7f; font-weight:normal;">pendentes</span>
                    </div>
                    <button class="btn btn-sm btn-secondary" onclick="showScreen('ocorrenciasGestor')" style="margin-top:10px;">Ver Todas</button>
                </div>
                <div class="card">
                    <h2>📂 Administrativo</h2>
                    <div style="font-size: 24px; font-weight: bold; color: #2563c9;">
                        ${registros.filter(r => {
                            if (r.arquivado || !estudanteAtivoPorId(r.estudanteId)) return false;
                            if (r.tipo === 'Atestado' && r.data) {
                                const [a, m, d] = r.data.split('-');
                                const fim = new Date(a, m - 1, d); fim.setDate(fim.getDate() + (parseInt(r.dias) || 1) - 1);
                                const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
                                return hoje <= fim;
                            }
                            return true;
                        }).length} <span style="font-size:14px; color:#5f6b7f; font-weight:normal;">registros</span>
                    </div>
                    <button class="btn btn-sm btn-secondary" onclick="showScreen('registrosGestor')" style="margin-top:10px;">Gerenciar</button>
                </div>
            </div>

            <div class="card" style="margin-top: 20px;">
                <h2>📢 Avisos (Mural)</h2>
                <div id="listaAvisosDashboard" style="max-height: 100px; overflow-y: auto; margin-bottom: 10px;">
                    ${avisos.length > 0 ? avisos.map(a => `
                        <div style="font-size:12px; border-bottom:1px solid #e3e8ef; padding:5px 0; display:flex; justify-content:space-between;">
                            <span>${a.texto.substring(0, 30)}...</span>
                            <button class="btn btn-xs btn-danger" style="padding:0 5px;" onclick="excluirAviso(${a.id})">×</button>
                        </div>
                    `).join('') : '<p class="empty-state">Nenhum aviso ativo.</p>'}
                </div>
                <button class="btn btn-primary btn-sm" onclick="abrirModalNovoAviso()">+ Novo Aviso</button>
            </div>
            <div class="card" style="margin-top: 20px; border-left: 4px solid #2563c9;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                    <h2 style="margin:0;">📋 Mapões → Boletim</h2>
                    <button class="btn btn-sm btn-primary" onclick="abrirMapoesGestor()">Enviar mapões</button>
                </div>
                <p style="font-size:12px; color:#5f6b7f; margin:6px 0 0;">Vários PDFs da SED ou o link da pasta do Drive. Monta o boletim na ficha do estudante e na ficha de tutoria, e pode atualizar a situação dos estudantes nas listas.${(data.lotesMapaoGestor || []).length ? ` Último envio: ${new Date(data.lotesMapaoGestor[data.lotesMapaoGestor.length - 1].em).toLocaleDateString('pt-BR')}.` : ''}</p>
            </div>
            <div class="card" id="agendaEscolaGestor" style="margin-top: 20px;">${typeof htmlAgendaEscolaGestor === 'function' ? htmlAgendaEscolaGestor() : ''}</div>
            <div class="card" style="margin-top: 20px;">
                <h2>📊 Resumo da Escola</h2>
                <p>Total de Turmas: ${(data.turmas || []).length}</p>
                <p>Total de Estudantes: ${(data.estudantes || []).filter(e => !e.status || e.status === 'Ativo').length}</p>
            </div>

            <div class="card" style="margin-top: 20px; border-left: 4px solid #5f6b7f; background: #f6f8fb;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <h3 style="margin:0; color: #1c2536;">⚙️ Backup & Restauração</h3>
                    <span style="font-size:11px; background:#e3e8ef; padding:2px 6px; border-radius:4px; color:#3d4759;">Auto: Diário</span>
                </div>
                
                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px;">
                    <!-- Nuvem -->
                    <div style="background:white; padding:12px; border-radius:6px; border:1px solid #e3e8ef;">
                        <h4 style="margin:0 0 10px 0; font-size:13px; color:#1f55ad; border-bottom:1px solid #e3e8ef; padding-bottom:5px;">☁️ Nuvem (Automático)</h4>
                        <div style="display:flex; flex-direction:column; gap:8px;">
                            <button class="btn btn-sm btn-primary" onclick="criarBackupNuvem()" style="text-align:left;">💾 Criar Backup Agora</button>
                            <button class="btn btn-sm btn-danger" onclick="forcarBackupAgora()" style="text-align:left;" title="Baixa o arquivo E cria o backup na nuvem, e diz o que deu certo em cada um">🛟 Forçar backup (arquivo + nuvem)</button>
                            <button class="btn btn-sm btn-warning" onclick="restaurarUltimoBackup()" style="text-align:left;">⏮️ Restaurar Último</button>
                            <button class="btn btn-sm btn-secondary" onclick="listarBackupsNuvem()" style="text-align:left;">📋 Ver Histórico Completo</button>
                        </div>
                    </div>

                    <!-- Local -->
                    <div style="background:white; padding:12px; border-radius:6px; border:1px solid #e3e8ef;">
                        <h4 style="margin:0 0 10px 0; font-size:13px; color:#1c2536; border-bottom:1px solid #e3e8ef; padding-bottom:5px;">💻 Arquivo Local / Emergência</h4>
                        <div style="display:flex; flex-direction:column; gap:8px;">
                            <button class="btn btn-sm btn-info" onclick="exportarArquivoProfsis()" style="text-align:left;">⬇️ Baixar minha cópia de segurança</button>
                            <button class="btn btn-sm btn-success" onclick="abrirSeletorArquivoProfsis()" style="text-align:left; font-weight:bold;">⬆️ Importar dados do arquivo</button>
                            <button class="btn btn-sm btn-danger" onclick="restaurarBackupLocalParaNuvem()" style="text-align:left;" title="Recuperar dados do cache do navegador">🆘 Recuperar do Cache</button>
                            <button class="btn btn-sm btn-danger" onclick="abrirCentralResgate()" style="text-align:left; font-weight:bold;" title="Vasculha TODAS as origens que sobraram, inclusive os backups que sumiram do histórico">🛟 Central de Resgate</button>
                        </div>
                    </div>
                </div>
            </div>
        `;
        
        return; // IMPORTANTE: Encerra aqui para não carregar a visão do professor abaixo
    }

    // 2. VISÃO AEE / PROJETO
    if (currentViewMode === 'aee' || currentViewMode === 'projeto') {
        const tutorados = data.tutorados || [];
        const agendamentosHoje = (data.agendamentos || []).filter(a => a.data === today && a.tutoradoId);
        const isAEE = currentViewMode === 'aee';
        const title = isAEE ? '🧩 Alunos AEE' : '🚀 Alunos de Projeto';
        const cardColor = isAEE ? '#38a169' : '#805ad5';
        const textColor = isAEE ? '#2f855a' : '#553c9a';
        
        dashboardContainer.innerHTML = `
            <div class="grid">
                <div class="card" style="border-left: 4px solid ${cardColor};">
                    <h2>${title}</h2>
                    <div style="font-size: 24px; font-weight: bold; color: ${textColor};">
                        ${tutorados.length} <span style="font-size:14px; color:#5f6b7f; font-weight:normal;">acompanhados</span>
                    </div>
                    <button class="btn btn-sm btn-secondary" onclick="showScreen('tutoria')" style="margin-top:10px;">Gerenciar Alunos</button>
                </div>
                <div class="card" style="border-left: 4px solid #2563c9;">
                    <h2>📅 Atendimentos Hoje</h2>
                    <div style="font-size: 24px; font-weight: bold; color: #1b4488;">
                        ${agendamentosHoje.length} <span style="font-size:14px; color:#5f6b7f; font-weight:normal;">agendados</span>
                    </div>
                    <div id="listaAtendimentosAeeHoje" style="margin-top:10px;"></div>
                </div>
            </div>

            <div class="card" style="margin-top: 20px; border-left: 4px solid #5f6b7f; background: #f6f8fb;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <h3 style="margin:0; color: #1c2536;">⚙️ Backup & Segurança ${infoBackupStr}</h3>
                </div>
                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px;">
                    <button class="btn btn-sm btn-primary" onclick="criarBackupNuvem()" style="text-align:left;">💾 Salvar na Nuvem Agora</button>
                    <button class="btn btn-sm btn-danger" onclick="forcarBackupAgora()" style="text-align:left;" title="Baixa o arquivo E cria o backup na nuvem, e diz o que deu certo em cada um">🛟 Forçar backup (arquivo + nuvem)</button>
                    <button class="btn btn-sm btn-info" onclick="exportarArquivoProfsis()" style="text-align:left;">⬇️ Baixar minha cópia de segurança</button>
                    <button class="btn btn-sm btn-success" onclick="abrirSeletorArquivoProfsis()" style="text-align:left; grid-column:1 / -1; font-weight:bold;">⬆️ Importar dados do arquivo</button>
                </div>
            </div>

            <div class="card" style="margin-top: 20px;">
                <h2>📢 Quadro de Avisos</h2>
                <div id="avisosGerais"></div>
            </div>
        `;
        
        // Renderiza lista rápida de atendimentos
        const listaAtendimentos = document.getElementById('listaAtendimentosAeeHoje');
        if (agendamentosHoje.length > 0) {
            listaAtendimentos.innerHTML = agendamentosHoje.map(a => {
                const aluno = tutorados.find(t => t.id == a.tutoradoId);
                return `<div style="padding:5px; border-bottom:1px solid #e3e8ef; font-size:13px;">
                    <strong>${a.inicio}</strong> - ${aluno ? aluno.nome_estudante : 'Aluno removido'}
                </div>`;
            }).join('');
        } else {
            listaAtendimentos.innerHTML = '<p style="font-size:12px; color:#999;">Nenhum atendimento para hoje.</p>';
        }
    }

    // 3. VISÃO DO PROFESSOR (Padrão) & AEE (Complemento)
    // Reconstrói a estrutura HTML padrão caso tenha sido alterada
    if (currentViewMode === 'professor') {
        dashboardContainer.innerHTML = `
        ${typeof abrirFotografarEntregas === 'function' ? `<button type="button" class="btn btn-primary no-print" onclick="abrirFotografarEntregas()" style="width:100%; padding:14px; font-size:16px; margin-bottom:14px; border-radius:10px;">📷 Fotografar entregas de atividades</button>` : ''}
        <div class="grid dash-grade-topo">
            <div class="card">
                <h2>📅 Agenda do Dia</h2>
                <div id="agendaHoje"><p>Carregando...</p></div>
            </div>
            <div class="card dash-ferr-card">
                <h2>🧰 Ferramentas</h2>
                <div id="atalhosFerramentas">${htmlAtalhosFerramentas()}</div>
            </div>
            <div class="card dash-novidades" id="novidadesDashboard">${htmlNovidadesDashboard()}</div>
        </div>

        <div class="card" style="margin-top: 20px; border-left: 4px solid #5f6b7f; background: #f6f8fb;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <h3 style="margin:0; color: #1c2536;">⚙️ Meus Backups e Segurança ${infoBackupStr}</h3>
                <span style="font-size:11px; background:#e3e8ef; padding:2px 6px; border-radius:4px; color:#3d4759;">Auto: Diário</span>
            </div>
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px;">
                <button class="btn btn-sm btn-primary" onclick="criarBackupNuvem()" style="text-align:left;">💾 Sincronizar Nuvem Agora</button>
                <button class="btn btn-sm btn-info" onclick="exportarArquivoProfsis()" style="text-align:left;">⬇️ Baixar minha cópia de segurança</button>
                <button class="btn btn-sm btn-success" onclick="abrirSeletorArquivoProfsis()" style="text-align:left; grid-column:1 / -1; font-weight:bold;">⬆️ Importar dados do arquivo</button>
            </div>
            <p style="font-size:12px; color:#5f6b7f; margin:8px 0 0;">
                Trocou de computador ou limpou o navegador? <strong>Importar</strong> traz de volta o
                arquivo que você baixou — é nele que estão os dados dos estudantes.
            </p>
        </div>

        <div class="card" style="margin-top: 20px;">
            <h2>📢 Quadro de Avisos</h2>
            <div id="avisosGerais"></div>
        </div>
    `;
    }

    // A lógica a seguir é específica para o dashboard do professor.
    // A parte de "Avisos Gerais" no final é comum a todos os perfis não-gestores.

    if (currentViewMode === 'professor') {
    // Agenda do Dia (Baseada na Grade)
    let gradeEscola = [];
    let excecoesGrade = [];
    let tiposFixosEscola = [];
    
    // Busca dados da Escola (Gestor) para sincronizar Avisos e Grade.
    // Os faltosos/atestados são campo pessoal e vêm do retrato cifrado da escola —
    // ver obterDadosGestor.
    if (currentUser && currentUser.schoolId) {
        const gestorData = await obterDadosGestor();
        if (gestorData) {
            gradeEscola = gestorData.gradeHoraria || [];
            excecoesGrade = gestorData.gradeHorariaExcecoes || [];
            tiposFixosEscola = gestorData.tiposHorarioFixo || [];
            // [MODIFICAÇÃO] Armazena globalmente para cálculos de nota síncronos
            // Só persiste se algo realmente mudou desde o último save - evita gravação redundante
            // a cada render do dashboard. Sem isso, schoolGrade/schoolExceptions ficavam só em
            // memória até uma ação não relacionada disparar persistirDados(); um professor que
            // logasse e fosse direto para outra tela (sem fazer mais nada no ProfSis) podia
            // pegar grade/horário vazios ou desatualizados no localStorage.
            const gradeMudou = JSON.stringify(data.schoolGrade || []) !== JSON.stringify(gradeEscola)
                || JSON.stringify(data.schoolExceptions || []) !== JSON.stringify(excecoesGrade);
            // Também persistir quando a gestão muda os faltosos/atestados (registrosAdministrativos)
            // ou os avisos. Sem isso, um novo faltoso classificado pela gestão ficava só em memória
            // (o persistirDados abaixo só rodava se a grade mudasse) e nunca chegava ao localStorage
            // que as telas de chamada leem -> faltoso não era destacado.
            if (Array.isArray(gestorData.registrosEquipeRemovidos)) data.registrosEquipeRemovidos = gestorData.registrosEquipeRemovidos;
            const registrosGestorEnriquecidos = enriquecerRegistrosComNome(gestorData.registrosAdministrativos, gestorData.estudantes);
            const registrosMudou = !!registrosGestorEnriquecidos
                && JSON.stringify(data.registrosAdministrativos || []) !== JSON.stringify(registrosGestorEnriquecidos);
            const avisosMudou = (!!gestorData.avisosMural
                && JSON.stringify(data.avisosMural || []) !== JSON.stringify(gestorData.avisosMural))
                || (Array.isArray(gestorData.eventosEscola)
                && JSON.stringify(data.eventosEscola || []) !== JSON.stringify(gestorData.eventosEscola));
            // Presença mínima da escola (Faltoso A), definida pela gestão em Configurações.
            const presencaMinimaMudou = gestorData.presencaMinima != null && data.presencaMinima !== gestorData.presencaMinima;
            if (presencaMinimaMudou) data.presencaMinima = gestorData.presencaMinima;
            // Limites do radar de acompanhamento (aba 🧭), definidos pela gestão em Configurações.
            const limitesRadarMudou = gestorData.limitesRadar !== undefined && JSON.stringify(data.limitesRadar || null) !== JSON.stringify(gestorData.limitesRadar || null);
            if (limitesRadarMudou) data.limitesRadar = gestorData.limitesRadar || null;
            // Bimestres e feriados da escola (17/12/2026): antes só eram copiados ao abrir uma turma,
            // e o robô (que só lança dentro dos bimestres) ficava com a data velha do fim do 4º
            // bimestre mesmo depois de a gestão corrigir.
            const bimsMudou = Array.isArray(gestorData.configBimestres)
                && JSON.stringify(data.configBimestres || []) !== JSON.stringify(gestorData.configBimestres);
            if (bimsMudou) data.configBimestres = gestorData.configBimestres;
            const feriadosMudou = Array.isArray(gestorData.feriadosEscolares)
                && JSON.stringify(data.feriadosEscolares || []) !== JSON.stringify(gestorData.feriadosEscolares);
            if (feriadosMudou) data.feriadosEscolares = gestorData.feriadosEscolares;
            if (gestorData.escolaUF != null) data.escolaUF = gestorData.escolaUF;
            if (gestorData.escolaCidade != null) data.escolaCidade = gestorData.escolaCidade;
            data.schoolGrade = gradeEscola;
            data.schoolExceptions = excecoesGrade;
            if (gestorData.avisosMural) data.avisosMural = gestorData.avisosMural;
            // Compromissos que a gestão publicou para todos (📥 Aviso da gestão, avisos_ia.js).
            if (Array.isArray(gestorData.eventosEscola)) data.eventosEscola = gestorData.eventosEscola;
            if (registrosGestorEnriquecidos) data.registrosAdministrativos = registrosGestorEnriquecidos;
            if (gradeMudou || registrosMudou || avisosMudou || presencaMinimaMudou || limitesRadarMudou || bimsMudou || feriadosMudou) persistirDados();
            if ((bimsMudou || feriadosMudou || gradeMudou) && typeof enviarTarefasRoboApp === 'function') {
                try { enviarTarefasRoboApp(); } catch (e) { console.warn('Robô: tarefas não reenviadas', e); }
            }
            // Faltoso A: conta do dia no próprio aparelho, em segundo plano, 1 vez por dia
            // (não depende de a gestão abrir o painel).
            if (typeof atualizarFaltososDoDiaProfessor === 'function') atualizarFaltososDoDiaProfessor();
        }
    } else { gradeEscola = await getGradeEscola(); }
    
    const diaSemanaHoje = new Date().getDay(); // 0=Dom, 1=Seg...
    
    // LÓGICA DE EXCEÇÃO (DIA ATÍPICO)
    // Verifica se há uma grade específica para a data de hoje
    const excecaoHoje = excecoesGrade.find(e => e.data === today);
    
    let blocosHoje = [];
    if (excecaoHoje) {
        blocosHoje = excecaoHoje.blocos; // Usa a grade específica
    } else {
        blocosHoje = gradeEscola.filter(g => g.diaSemana == diaSemanaHoje).sort((a,b) => a.inicio.localeCompare(b.inicio));
    }

    const minhasAulas = data.horariosAulas || [];
    const agendamentosHoje = (data.agendamentos || []).filter(a => a.data === today && a.tutoradoId);
    document.getElementById('agendaHoje').innerHTML =
        montarAgendaDoDiaHtml(blocosHoje, minhasAulas, agendamentosHoje, tiposFixosEscola, !!excecaoHoje)
        + (typeof htmlCompromissosDashboard === 'function' ? htmlCompromissosDashboard() : '');
    // Equipamentos reservados para a aula (equipamentos.js): preenche embaixo de cada turma.
    if (typeof equipPreencherAgendaDoDia === 'function') equipPreencherAgendaDoDia(document.getElementById('agendaHoje'));
    // Robô SF: ícones de chamada e registro já lançados em cada aula (pedido de 16/12).
    preencherMarcasRoboAgenda();
    atualizarAparelhosRobo();
    iniciarNovidadesDashboard();
    }

    // --- AVISOS E ALERTAS POR TURMA ---
    const turmas = turmasDoAnoAtivo();
    // Deduplica avisos por ID para evitar repetição visual
    const avisosRaw = data.avisosMural || [];
    const avisosMural = Array.from(new Map(avisosRaw.map(item => [item.id, item])).values());
    const registros = data.registrosAdministrativos || [];
    const todayDate = new Date();
    todayDate.setHours(0,0,0,0);

    let htmlAvisos = '';

    // 1. Mural de Avisos (Consolidado: Gerais + Específicos do Professor)
    const meusIds = new Set(turmas.map(t => String(t.id)));
    turmas.forEach(t => { if(t.masterId) meusIds.add(String(t.masterId)); });

    // [CORREÇÃO] Verificação segura para evitar erro em dados antigos
    const avisosExibir = avisosMural.filter(a => {
        const alvos = Array.isArray(a.turmasAlvo) ? a.turmasAlvo : [];
        return alvos.includes('todas') || alvos.some(id => meusIds.has(id));
    });

    if (avisosExibir.length > 0) {
        htmlAvisos += `
            <div style="margin-bottom: 20px; background: #fffaf0; padding: 15px; border-radius: 8px; border-left: 4px solid #ed8936;">
                <h3 style="margin-top:0; color: #c05621; font-size: 16px;">📢 Mural de Avisos</h3>
                <ul style="margin: 0; padding-left: 20px; color: #7b341e;">
                    ${avisosExibir.map(a => `<li style="margin-bottom: 5px;">${a.texto}</li>`).join('')}
                </ul>
            </div>
        `;
    }

    // 2. Agrupamento por Turma
    let htmlTurmas = '<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 15px;">';
    let temAvisosTurma = false;

    // Agrupa turmas que compartilham o mesmo masterId (mesma turma física)
    const gruposTurmas = {};
    turmas.forEach(t => {
        const key = t.masterId || t.id;
        if (!gruposTurmas[key]) {
            gruposTurmas[key] = {
                nomeBase: t.nome,
                disciplinas: [],
                ids: [],
                masterId: t.masterId
            };
        }
        if (t.disciplina) gruposTurmas[key].disciplinas.push(t.disciplina);
        gruposTurmas[key].ids.push(t.id);
    });

    Object.values(gruposTurmas).sort((a, b) => compararNomes(a.nomeBase, b.nomeBase)).forEach(grupo => {
        const registrosTurma = registros.filter(r => 
            (grupo.masterId && r.turmaId == grupo.masterId) || 
            grupo.ids.includes(r.turmaId)
        );
        
        const ativos = registrosTurma.filter(r => {
            // Registros arquivados pela gestão saem dos alertas vigentes (ficam só no Arquivo Histórico do gestor)
            if (r.arquivado) return false;
            // Verifica se o estudante ainda está ativo para exibir este alerta
            // Só estudante ATIVO e que ainda está na lista (registro de aluno que saiu não aparece).
            if (!registroDeEstudanteAtivo(r, grupo.ids)) return false;

            if (r.tipo === 'Atestado') {
                const parts = r.data.split('-');
                const fim = new Date(parts[0], parts[1]-1, parts[2]);
                fim.setDate(fim.getDate() + (parseInt(r.dias) || 1) - 1);
                return todayDate <= fim;
            }
            return true; 
        });
        // Em ordem alfabética do estudante.
        const nomeDoRegistro = (r) => { const e = (data.estudantes || []).find(x => x.id == r.estudanteId); return e ? e.nome_completo : (r.nomeEstudante || ''); };
        ativos.sort((a, b) => compararNomes(nomeDoRegistro(a), nomeDoRegistro(b)));

        if (ativos.length > 0) {
            temAvisosTurma = true;
            const disciplinasStr = grupo.disciplinas.length > 0 ? ` <span style="font-size:0.8em; font-weight:normal; color:#5f6b7f;">(${grupo.disciplinas.join(', ')})</span>` : '';
            
            htmlTurmas += `
                <div class="card" style="border: 1px solid #e3e8ef; background: #fff; padding: 15px;">
                    <h4 style="margin-top:0; border-bottom: 1px solid #e3e8ef; padding-bottom: 5px; color: #1b4488; margin-bottom: 10px;">${grupo.nomeBase}${disciplinasStr}</h4>
                    <div><strong style="font-size:12px; color:#2563c9;">📂 Administrativo:</strong><ul style="margin:0; padding-left:15px; font-size:13px; color: #3d4759;">${ativos.map(r => {
                        const est = (data.estudantes || []).find(e => e.id == r.estudanteId);
                        const nomeEst = est ? est.nome_completo : 'Estudante';
                        let icon = r.tipo === 'Atestado' ? '🔵' : (r.tipo === 'Faltoso' ? '🔴' : '📝');
                        return `<li>${icon} ${getAeePrefix(est)} <strong>${nomeEst}</strong>: ${rotuloTipoRegistro(r)}</li>`;
                    }).join('')}</ul></div>
                </div>
            `;
        }
    });
    htmlTurmas += '</div>';

    if (temAvisosTurma) htmlAvisos += htmlTurmas;
    if (htmlAvisos === '') htmlAvisos = '<p class="empty-state">Nenhum aviso ou alerta para suas turmas.</p>';
    
    const elAvisos = document.getElementById('avisosGerais');
    if (elAvisos) elAvisos.innerHTML = htmlAvisos;

    // Estudantes em atenção e retornos combinados com a família (acompanhamento.js)
    if (typeof renderCardAcompDashboard === 'function') {
        try { renderCardAcompDashboard(); } catch (e) { console.warn('[Acompanhamento] início:', e); }
    }
}

// --- TURMAS ---
function renderTurmas() {
    // Virada do ano (virada_ano.js): as turmas de anos anteriores vão para um bloco de consulta no fim.
    const ehProfessor = currentViewMode !== 'gestor';
    const listaAtiva = ehProfessor ? turmasDoAnoAtivo() : (data.turmas || []);
    const html = listaAtiva.map(t => `
        <div class="card" style="margin-bottom:10px; border-left: 4px solid #2563c9;">
            <div style="display:flex; justify-content:space-between;">
                <h3 onclick="abrirTurma(${t.id})" style="cursor:pointer; color:#1b4488;">${t.nome} - ${t.disciplina}${t.tipo === 'eletiva' ? ' <span style="font-size:11px; background:#faf089; color:#744210; padding:1px 6px; border-radius:4px; vertical-align:middle;">🎯 Eletiva</span>' : ''}</h3>
                <div>
                    <button class="btn btn-sm btn-secondary" onclick="editarTurma(${t.id})">✏️</button>
                    <button class="btn btn-sm btn-danger" onclick="removerTurma(${t.id})">🗑️</button>
                </div>
            </div>
            <div style="font-size:12px; color:#5f6b7f;">${t.turno}</div>
            ${t.professor_parceiro ? `<div style="font-size:12px; color:#744210;">👥 Professor parceiro: <strong>${t.professor_parceiro}</strong></div>` : ''}
            <div style="font-size:10px; color:#7a869a; margin-top:4px;" title="Identificador interno da turma">ID: ${t.id}${t.masterId ? ' | Turma da gestão (masterId): ' + t.masterId : ''}</div>
        </div>
    `).join('');
    
    const btnMassa = (currentViewMode === 'gestor') 
        ? `<div style="margin-bottom: 15px; padding: 10px; background: #edf3fd; border: 1px solid #d3e2fa; border-radius: 8px; display: flex; justify-content: space-between; align-items: center;">
             <span>📂 Atualização de Estudantes em Massa (várias listas CSV)</span>
             <button class="btn btn-primary" onclick="abrirModalImportacaoMassa()">Importar Arquivos</button>
           </div>
           <div style="margin-bottom: 15px; padding: 10px; background: #edf3fd; border: 1px solid #d3e2fa; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; gap:8px; flex-wrap:wrap;">
             <span>📋 Mapões da SED (PDF ou pasta do Drive): boletim e situação dos estudantes</span>
             <button class="btn btn-primary" onclick="abrirMapoesGestor()">Enviar mapões</button>
           </div>` 
        : '';
        
    const virada = (ehProfessor && typeof htmlViradaAnoTurmas === 'function') ? htmlViradaAnoTurmas() : { topo: '', arquivo: '' };
    document.getElementById('listaTurmas').innerHTML = btnMassa + virada.topo + (html || '<p class="empty-state">Nenhuma turma.</p>') + virada.arquivo;
}

async function abrirModalNovaTurma() {
    document.getElementById('turmaId').value = '';
    document.getElementById('turmaAno').value = '';
    document.getElementById('turmaDisciplina').value = '';
    const inpParceiroNovo = document.getElementById('turmaProfessorParceiro');
    if (inpParceiroNovo) inpParceiroNovo.value = '';
    document.getElementById('tituloModalTurma').textContent = 'Nova Turma';
    
    // Eletiva é uma opção só do professor (agrupamento de alunos de outras turmas). Reseta sempre.
    const chkEletiva = document.getElementById('turmaEletiva');
    if (chkEletiva) chkEletiva.checked = false;
    document.getElementById('divTurmaEletiva').style.display = (currentViewMode === 'gestor') ? 'none' : 'block';

    // Gestor define apenas Ano/Série; Professor define Disciplina
    if (currentViewMode === 'gestor') {
        document.getElementById('divTurmaDisciplina').style.display = 'none';
        const divParceiroGestor = document.getElementById('divProfessorParceiro');
        if (divParceiroGestor) divParceiroGestor.style.display = 'none';
        document.getElementById('containerTurmaAnoInput').style.display = 'block';
        document.getElementById('containerTurmaAnoSelect').style.display = 'none';
    } else {
        document.getElementById('divTurmaDisciplina').style.display = 'block';
        document.getElementById('containerTurmaAnoInput').style.display = 'none';
        document.getElementById('containerTurmaAnoSelect').style.display = 'block';
        toggleModoEletiva(); // garante o estado inicial (não-eletiva) coerente

        // Carregar turmas do Gestor (Escola)
        const select = document.getElementById('turmaAnoSelect');
        select.innerHTML = '<option>Carregando...</option>';

        let turmasEscola = [];
        if (currentUser && currentUser.schoolId) {
            const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
            const gestorData = await getData('app_data', key);
            if (gestorData && gestorData.turmas) turmasEscola = gestorData.turmas;
        }

        select.innerHTML = turmasEscola.length > 0 
            ? turmasEscola.map(t => `<option value="${t.id}" data-nome="${t.nome}">${t.nome} (${t.turno})</option>`).join('')
            : '<option value="">Nenhuma turma cadastrada pela gestão</option>';
    }
    showModal('modalNovaTurma');
}

// Eletiva (só professor): esconde o select de turma da gestão e transforma o campo Disciplina no
// nome livre da eletiva (ex.: Grafite, Teatro). A turma resultante fica sem masterId, então não é
// resincronizada/apagada ao abrir (ver abrirTurma) - os alunos importados persistem.
function toggleModoEletiva() {
    const chk = document.getElementById('turmaEletiva');
    const ehEletiva = chk && chk.checked;
    const selectBox = document.getElementById('containerTurmaAnoSelect');
    if (selectBox) selectBox.style.display = ehEletiva ? 'none' : 'block';
    const dica = document.getElementById('dicaEletiva');
    if (dica) dica.style.display = ehEletiva ? 'block' : 'none';
    const lbl = document.getElementById('labelTurmaDisciplina');
    if (lbl) lbl.textContent = ehEletiva ? 'Nome da Eletiva / Disciplina (ex.: Grafite, Teatro):' : 'Disciplina:';
    // Professor parceiro só existe em eletiva (duas pessoas costumam dividir a mesma eletiva).
    const divParceiro = document.getElementById('divProfessorParceiro');
    if (divParceiro) divParceiro.style.display = ehEletiva ? 'block' : 'none';
}

function editarTurma(id) {
    const turma = data.turmas.find(t => t.id == id);
    if (turma) {
        document.getElementById('turmaId').value = turma.id;
        document.getElementById('turmaAno').value = turma.ano_serie || turma.nome;
        document.getElementById('turmaDisciplina').value = turma.disciplina;
        const inpParceiroEdit = document.getElementById('turmaProfessorParceiro');
        if (inpParceiroEdit) inpParceiroEdit.value = turma.professor_parceiro || '';
        document.getElementById('turmaTurno').value = turma.turno;
        document.getElementById('tituloModalTurma').textContent = 'Editar Turma';

        // Restaura o modo eletiva ao editar (só faz sentido para professor)
        const chkEletiva = document.getElementById('turmaEletiva');
        if (chkEletiva) chkEletiva.checked = (turma.tipo === 'eletiva');
        document.getElementById('divTurmaEletiva').style.display = (currentViewMode === 'gestor') ? 'none' : 'block';

        if (currentViewMode === 'gestor') {
            document.getElementById('divTurmaDisciplina').style.display = 'none';
            const divParceiroGestor = document.getElementById('divProfessorParceiro');
            if (divParceiroGestor) divParceiroGestor.style.display = 'none';
            document.getElementById('containerTurmaAnoInput').style.display = 'block';
            document.getElementById('containerTurmaAnoSelect').style.display = 'none';
        } else {
            document.getElementById('divTurmaDisciplina').style.display = 'block';
            document.getElementById('containerTurmaAnoInput').style.display = 'none';
            document.getElementById('containerTurmaAnoSelect').style.display = 'block';
            toggleModoEletiva(); // aplica o estado (eletiva esconde o select da gestão)
        }
        showModal('modalNovaTurma');
    }
}

// ==================== O QUE A GESTÃO PUBLICOU PARA O PROFESSOR ====================
//
// Ponto ÚNICO de leitura dos dados da gestão pelo professor. Existe porque o
// documento `app_data_school_<escola>_gestor` deixou de ser a resposta inteira:
// desde a adequação de setembro/2026 ele não leva mais `estudantes`,
// `ocorrencias` nem `registrosAdministrativos` (CAMPOS_PESSOAIS, em shared.js).
// Essa parte chega agora pela lista que o painel do gestor publica no ambiente
// compartilhado da escola (listaescola.js).
//
// As três origens, em ordem:
//   1. documento em claro — turmas, grade, avisos, bimestres (nunca foi pessoal);
//   2. a lista publicada pela escola — estudantes, ocorrências, registros;
//   3. conta isenta / antes do corte — o documento em claro ainda traz tudo, e aí
//      ele manda: é a única fonte que existe para ela.
//
// Devolve null quando nem o documento em claro respondeu. NUNCA devolve
// `estudantes: []` de consolo: quem chama usa a presença desse campo para decidir
// se REESCREVE a lista da turma, e um array vazio de mentira apagaria a turma.
async function obterDadosGestor(opcoes) {
    if (!currentUser || !currentUser.schoolId) return null;

    const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
    const gestorData = await getData('app_data', key);

    // Conta isenta (ou período anterior ao corte): o pessoal ainda está aqui.
    if (gestorData && Array.isArray(gestorData.estudantes) && gestorData.estudantes.length) return gestorData;
    if (typeof lerListaEscola !== 'function') return gestorData;

    const lista = await lerListaEscola('gestor', opcoes);

    if (lista.estado === 'ok') {
        const base = gestorData || {};
        return Object.assign({}, base, {
            estudantes: lista.dados.estudantes || [],
            registrosAdministrativos: lista.dados.registrosAdministrativos || base.registrosAdministrativos || [],
            ocorrencias: lista.dados.ocorrencias || base.ocorrencias || [],
            notasBimestraisOficiais: lista.dados.notasBimestraisOficiais || base.notasBimestraisOficiais || [],
            notasAvaliacoesGestor: lista.dados.notasAvaliacoesGestor || base.notasAvaliacoesGestor || [],
            _listaEscolaGeradoEm: lista.dados.geradoEm || null
        });
    }

    // Não deu para ler: devolve o documento em claro SEM `estudantes`, e quem chama
    // entende isso como "não mexa na lista da turma" (ver abrirTurma).
    if (lista.estado === 'erro') console.warn('[EdiProf] Lista da escola não pôde ser lida:', lista.erro);
    return gestorData;
}

// Os tutorados que o painel AEE/Projeto publicou para a escola — é o que acende o
// marcador 🧩 na lista da turma. Mesma história dos estudantes: `tutorados` é campo
// pessoal e sumiu do documento em claro.
async function obterTutoradosDaEscola() {
    if (!currentUser || !currentUser.schoolId) return [];
    const schoolId = currentUser.schoolId;

    const [aeeData, projData] = await Promise.all([
        getData('app_data', `app_data_school_${schoolId}_aee`),
        getData('app_data', `app_data_school_${schoolId}_projeto`)
    ]);

    const juntos = [...((aeeData && aeeData.tutorados) || []), ...((projData && projData.tutorados) || [])];
    if (juntos.length || typeof lerListaEscola !== 'function') return juntos;

    const [lAee, lProj] = await Promise.all([lerListaEscola('aee'), lerListaEscola('projeto')]);
    return [
        ...(lAee.estado === 'ok' ? (lAee.dados.tutorados || []) : []),
        ...(lProj.estado === 'ok' ? (lProj.dados.tutorados || []) : [])
    ];
}

// Grava o nome do aluno em cada registro administrativo (Faltoso/Atestado) ao sincronizar os dados
// da gestão para o professor. Assim as telas do professor conseguem casar o faltoso por NOME
// quando o id do aluno na lista do professor não bate com o id usado no registro da gestão (o
// casamento só por id falhava, por ex., quando a lista de alunos foi reimportada).
function enriquecerRegistrosComNome(registros, estudantesGestor) {
    if (!Array.isArray(registros)) return registros;
    // Faltoso A: no professor, vale a conta do dia feita no próprio aparelho (gestor.js,
    // atualizarFaltososDoDiaProfessor) no lugar da que veio da gestão, que pode ser de outro dia.
    if (currentViewMode === 'professor' && typeof registrosComFaltososDoDia === 'function') registros = registrosComFaltososDoDia(registros);
    // Faltosos/atestados que professores lançaram pelo 📥 Aviso da gestão (avisos_ia.js).
    if (currentViewMode === 'professor' && typeof juntarRegistrosEquipeAviso === 'function') registros = juntarRegistrosEquipeAviso(registros);
    const lista = estudantesGestor || [];
    return registros.map(r => {
        if (r.tipo !== 'Faltoso' && r.tipo !== 'Atestado') return r;
        const est = lista.find(e => e.id == r.estudanteId);
        let novo = r;
        if (!r.nomeEstudante && est && est.nome_completo) novo = { ...novo, nomeEstudante: est.nome_completo };
        // Situação do estudante NA GESTÃO (transferido, remanejado...): a lista do professor pode
        // ainda dizer "Ativo" e o faltoso inativo aparecia no Dashboard. Só marca quando inativo.
        if (lista.length) {
            const inativo = !!(est && typeof estudanteAtivoNaLista === 'function' && !estudanteAtivoNaLista(est, lista));
            if (inativo && !novo.estudanteInativo) novo = { ...novo, estudanteInativo: true };
            if (!inativo && novo.estudanteInativo) { novo = { ...novo }; delete novo.estudanteInativo; }
        }
        return novo;
    });
}

// Extrai um código "série+letra" (ex: "8C") do nome da turma, tanto do texto cru da SED
// ("8º Ano C Integral 9H Anual") quanto do nome local abreviado ("8A", "8C"...).
// Isso existe porque checar substring solto é perigoso: "8A" é substring de "8Ano C..."
// (por causa do "8A" dentro de "8Ano"), então "8A" e "8º Ano C" batiam por engano mesmo
// sendo turmas DIFERENTES (letras A e C). Exigir o código completo evita essa colisão.
function extrairCodigoSerieTurmaExtensao(nome) {
    if (!nome) return null;
    const m = nome.match(/(\d+)\s*[ºo°]?\.?\s*(?:ano|s[ée]rie)?\s*\.?\s*([A-Za-zÀ-ú])\b/i);
    if (!m) return null;
    return (m[1] + m[2]).toUpperCase();
}

// ---- Material Digital: casamento de série (regex) e disciplina (fuzzy) entre turmas/professores ----

const ORDINAIS_SERIE_MATERIAL_DIGITAL = {
    'primeiro': '1', 'primeira': '1', 'segundo': '2', 'segunda': '2', 'terceiro': '3', 'terceira': '3',
    'quarto': '4', 'quarta': '4', 'quinto': '5', 'quinta': '5', 'sexto': '6', 'sexta': '6',
    'setimo': '7', 'setima': '7', 'oitavo': '8', 'oitava': '8', 'nono': '9', 'nona': '9'
};

// Deriva só o número da série (sem letra de turma, sem variação de escrita) de um nome de turma -
// usada pra achar o cluster certo do catálogo de Material Digital, independente de quem escreveu o
// nome ou como (ex: "9º Ano C", "9 Ano", "9EF", "nono ano" devem todos resolver pra "9").
function extrairSerieChaveMaterialDigital(nome) {
    if (!nome) return '';
    const semAcento = nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const mDigito = semAcento.match(/(\d+)\s*[ºoa°]?/);
    if (mDigito) return mDigito[1];
    const mExtenso = semAcento.match(/\b(primeir[oa]|segund[oa]|terceir[oa]|quart[oa]|quint[oa]|sext[oa]|setim[oa]|oitav[oa]|non[oa])\b/);
    if (mExtenso) return ORDINAIS_SERIE_MATERIAL_DIGITAL[mExtenso[1]] || mExtenso[1];
    return semAcento.replace(/[^a-z0-9]/g, '');
}

function normalizarTextoComparacaoMaterialDigital(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

// Distância de Levenshtein simples (sem dependência externa) - só o último critério da cascata abaixo.
function distanciaLevenshteinMaterialDigital(a, b) {
    const m = a.length, n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let anterior = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
        const atual = [i];
        for (let j = 1; j <= n; j++) {
            const custo = a[i - 1] === b[j - 1] ? 0 : 1;
            atual[j] = Math.min(atual[j - 1] + 1, anterior[j] + 1, anterior[j - 1] + custo);
        }
        anterior = atual;
    }
    return anterior[n];
}

// Compara duas disciplinas em texto livre e decide se são "a mesma" pra fins de compartilhar o
// catálogo de Material Digital. Cascata do mais confiável pro mais permissivo: igual normalizado ->
// abreviação por token (ex: "ed fis" ~ "educação física") -> abreviação geral (ex: "port" ~ "português")
// -> distância de edição (cobre pequenas variações/erros de digitação não previstos acima).
function disciplinasSaoSemelhantes(a, b) {
    const normA = normalizarTextoComparacaoMaterialDigital(a);
    const normB = normalizarTextoComparacaoMaterialDigital(b);
    if (!normA || !normB) return false;
    if (normA === normB) return true;

    const tokensA = normA.split(' ');
    const tokensB = normB.split(' ');
    if (tokensA.length === tokensB.length) {
        const todosBatem = tokensA.every((tokA, i) => {
            const tokB = tokensB[i];
            return tokA.length >= 2 && tokB.length >= 2 && (tokB.startsWith(tokA) || tokA.startsWith(tokB));
        });
        if (todosBatem) return true;
    }

    if (normA.length >= 3 && normB.length >= 3 && (normA.startsWith(normB) || normB.startsWith(normA))) return true;

    const distancia = distanciaLevenshteinMaterialDigital(normA, normB);
    const maiorTamanho = Math.max(normA.length, normB.length);
    const similaridade = maiorTamanho === 0 ? 1 : 1 - (distancia / maiorTamanho);
    return similaridade >= 0.75;
}

function salvarTurma(e) {
    e.preventDefault();
    const id = document.getElementById('turmaId').value;
    const disciplina = document.getElementById('turmaDisciplina').value;
    const turno = document.getElementById('turmaTurno').value;
    
    let nome = '';
    let masterId = null;

    const chkEletiva = document.getElementById('turmaEletiva');
    const ehEletiva = currentViewMode !== 'gestor' && chkEletiva && chkEletiva.checked;
    // Professor parceiro: só faz sentido na eletiva (quem divide a eletiva com o professor). Sai no
    // cabeçalho do Plano de Aula junto do nome do professor.
    const inpParceiro = document.getElementById('turmaProfessorParceiro');
    const professorParceiro = (ehEletiva && inpParceiro) ? inpParceiro.value.trim() : '';

    if (currentViewMode === 'gestor') {
        nome = document.getElementById('turmaAno').value;
    } else if (ehEletiva) {
        // Eletiva: sem vínculo com a gestão (masterId null). O nome da turma é a própria disciplina
        // digitada (ex.: Grafite) - é por ele que a chamada é casada com esta eletiva.
        nome = disciplina;
        masterId = null;
    } else {
        // Professor pega do Select
        const select = document.getElementById('turmaAnoSelect');
        masterId = select.value; // ID da turma do Gestor
        nome = select.options[select.selectedIndex].text;
        // Remove o turno do texto se estiver no formato "Nome (Turno)"
        nome = nome.split(' (')[0];
    }

    if (ehEletiva && !disciplina.trim()) { alert('Dê um nome para a eletiva no campo Disciplina (ex.: Grafite, Teatro).'); return; }

    if (id) {
        const t = data.turmas.find(x => x.id == id);
        if (t) {
            t.nome = nome; t.ano_serie = nome; t.disciplina = disciplina; t.turno = turno;
            if (masterId) t.masterId = masterId;
            if (ehEletiva) { t.tipo = 'eletiva'; t.masterId = null; }
            else if (t.tipo === 'eletiva' && !ehEletiva) delete t.tipo;
            if (professorParceiro) t.professor_parceiro = professorParceiro;
            else delete t.professor_parceiro;
        }
    } else {
        if (!data.turmas) data.turmas = [];
        // masterId serve para vincular a turma do professor à turma original da escola
        const nova = { id: Date.now(), nome, ano_serie: nome, disciplina, turno, masterId: masterId, anoLetivo: anoLetivoDeHoje() };
        if (ehEletiva) nova.tipo = 'eletiva';
        if (professorParceiro) nova.professor_parceiro = professorParceiro;
        data.turmas.push(nova);
    }
    persistirDados();
    closeModal('modalNovaTurma');
    renderTurmas();
}

function removerTurma(id) {
    if (confirm('Excluir turma?')) {
        data.turmas = data.turmas.filter(t => t.id != id);
        persistirDados();
        renderTurmas();
    }
}

let turmaAtual = null;
async function abrirTurma(id) {
    turmaAtual = id;
    const turma = data.turmas.find(t => t.id == id);
    const tituloBase = turma.disciplina ? `${turma.nome} - ${turma.disciplina}` : turma.nome;
    const arquivada = turmaEstaArquivada(turma);
    document.getElementById('turmaDetalheTitulo').textContent = (turma.professor_parceiro
        ? `${tituloBase} (👥 ${turma.professor_parceiro})`
        : tituloBase) + (arquivada ? ` · 📦 arquivo de ${anoDaTurma(turma)}` : '');

    // --- SINCRONIZAÇÃO DE ALUNOS (PROFESSOR) ---
    // Se for professor e a turma tiver um vínculo (masterId), atualiza a lista de alunos.
    // Turma arquivada (ano anterior) NÃO sincroniza: a gestão pode reaproveitar a turma
    // da escola com a lista do ano novo, e isso apagaria a lista que fica para consulta.
    if (currentViewMode !== 'gestor' && turma.masterId && currentUser.schoolId && !arquivada) {
        // Uma leitura só, das três origens possíveis (ver obterDadosGestor). O que a
        // gestão muda na lista — matrícula nova, transferência, exclusão — entra por
        // aqui, e é isto que faz a alteração dela aparecer para quem adicionou a turma.
        const gestorData = await obterDadosGestor();
        const tutorados = await obterTutoradosDaEscola();

        if (gestorData && gestorData.estudantes) {
            // 1. Pega os alunos da turma original do gestor
            const alunosGestor = gestorData.estudantes.filter(e => e.id_turma == turma.masterId);

            if (!data.estudantes) data.estudantes = [];
            const locaisDaTurma = data.estudantes.filter(e => e.id_turma == turmaAtual);

            // A REESCRITA SÓ ACONTECE COM LISTA NA MÃO.
            //
            // O passo 2 apaga a turma inteira do professor para o passo 3 remontá-la.
            // Se a lista da gestão vier vazia para ESTA turma enquanto o professor tem
            // alunos nela, o passo 3 não remonta nada e o professor abre a turma
            // zerada — sem mensagem, e do jeito que mais assusta. Turma que a gestão
            // realmente esvaziou é rara; lista que não chegou inteira não é. Na dúvida,
            // fica o que está: nada se perde, e a próxima abertura tenta de novo.
            const podeReescrever = alunosGestor.length > 0 || locaisDaTurma.length === 0;

            if (!podeReescrever) {
                console.warn('[EdiProf] Sincronização adiada: a gestão não trouxe nenhum aluno para esta turma ' +
                             'e o professor tem ' + locaisDaTurma.length + '. A lista atual foi mantida.');
            }

            // 2. Remove os alunos antigos dessa turma na base local do professor
            if (podeReescrever) data.estudantes = data.estudantes.filter(e => e.id_turma != turmaAtual);

            // 3. Adiciona os alunos atualizados (mantendo o ID original do aluno para preservar notas/presença)
            if (podeReescrever) alunosGestor.forEach(alunoMaster => {
                // Busca reforçada por ID ou Nome
                const infoAee = tutorados.find(t => 
                    String(t.id_estudante_origem) === String(alunoMaster.id) || 
                    (t.nome_estudante && alunoMaster.nome_completo && t.nome_estudante.trim().toUpperCase() === alunoMaster.nome_completo.trim().toUpperCase())
                );

                // Clona o aluno e ajusta o id_turma para o ID da turma do professor
                const alunoLocal = { ...alunoMaster, id_turma: turmaAtual };
                if (infoAee) {
                    alunoLocal.is_aee_mapped = true;
                    alunoLocal.aee_diagnostico = infoAee.aee_diagnostico || alunoLocal.aee_diagnostico;
                    alunoLocal.aee_categoria_diagnostico = infoAee.aee_categoria_diagnostico || alunoLocal.aee_categoria_diagnostico;
                    alunoLocal.aee_categoria_projeto = infoAee.aee_categoria_projeto || alunoLocal.aee_categoria_projeto;
                }
                data.estudantes.push(alunoLocal);
            });
            if (podeReescrever && typeof tirarEstudantesRepetidos === 'function') tirarEstudantesRepetidos(data);

            // Sincroniza Registros Administrativos (Atestados/Faltosos) para o Dashboard, gravando o
            // nome do aluno em cada registro (para casar o faltoso por nome se o id divergir).
            if (Array.isArray(gestorData.registrosEquipeRemovidos)) data.registrosEquipeRemovidos = gestorData.registrosEquipeRemovidos;
            if (gestorData.registrosAdministrativos) {
                data.registrosAdministrativos = enriquecerRegistrosComNome(gestorData.registrosAdministrativos, gestorData.estudantes);
            }
            if (gestorData.avisosMural) {
                data.avisosMural = gestorData.avisosMural;
            }
            if (Array.isArray(gestorData.eventosEscola)) data.eventosEscola = gestorData.eventosEscola;
            if (gestorData.configBimestres) {
                data.configBimestres = gestorData.configBimestres;
            }
            // Feriados e recessos cadastrados pela gestão: o robô da Sala do Futuro não lança neles.
            if (Array.isArray(gestorData.feriadosEscolares)) data.feriadosEscolares = gestorData.feriadosEscolares;
            if (gestorData.escolaUF != null) data.escolaUF = gestorData.escolaUF;
            if (gestorData.escolaCidade != null) data.escolaCidade = gestorData.escolaCidade;
            if (gestorData.presencaMinima != null) data.presencaMinima = gestorData.presencaMinima;
            if (gestorData.limitesRadar !== undefined) data.limitesRadar = gestorData.limitesRadar || null;
            
            // [NOVO] Sincroniza Status e Devolutivas das Ocorrências
            if (gestorData.ocorrencias) {
                if (!data.ocorrencias) data.ocorrencias = [];
                
                // Verifica se o professor é coordenador desta turma
                const isCoord = (currentUser.turmaCoordenacao == turma.masterId);
                
                gestorData.ocorrencias.forEach(oG => {
                    // Filtra ocorrências desta turma específica no pool da escola
                    if (oG.id_turma != turma.masterId) return;

                    const oPIdx = data.ocorrencias.findIndex(x => x.id == oG.id);
                    if (oPIdx !== -1) {
                        // Sincroniza dados completos (caso a gestão ou outro prof tenha editado o relato)
                        data.ocorrencias[oPIdx].relato = oG.relato || data.ocorrencias[oPIdx].relato;
                        data.ocorrencias[oPIdx].ids_estudantes = oG.ids_estudantes || data.ocorrencias[oPIdx].ids_estudantes;
                        data.ocorrencias[oPIdx].data = oG.data || data.ocorrencias[oPIdx].data;
                        data.ocorrencias[oPIdx].status = oG.status || 'pendente';
                        data.ocorrencias[oPIdx].devolutiva = oG.devolutiva || '';
                    } else if (isCoord) {
                        // Importa ocorrências retroativas e de outros professores para o coordenador
                        data.ocorrencias.push(oG);
                    }
                });
            }

            // [MODIFICAÇÃO] Sincroniza grade da escola para cálculos de frequência
            if (gestorData.gradeHoraria) {
                data.schoolGrade = gestorData.gradeHoraria;
            }
            if (gestorData.gradeHorariaExcecoes) {
                data.schoolExceptions = gestorData.gradeHorariaExcecoes;
            }
            
            persistirDados(); // Salva a atualização localmente
        }
    }
    
    // Setup Tabs
    const nav = document.querySelector('#turmaDetalhe nav');
    // Estilos inline para o comportamento de expandir/contrair
    nav.innerHTML = `
        <style>
            .turma-nav-btn {
                display: inline-flex; align-items: center; gap: 8px; padding: 9px 12px;
                background: transparent; border: none; cursor: pointer;
                color: var(--text-3); font-size: 16px;
                transition: background-color 160ms ease, color 160ms ease, box-shadow 160ms ease;
            }
            .turma-nav-btn.active { color: var(--accent-text); box-shadow: inset 0 -2px 0 var(--accent); background: transparent; }
            .turma-nav-btn .label { display: none; font-size: 14px; font-weight: 600; }
            .turma-nav-btn.active .label { display: inline; }
            .turma-nav-btn:hover { background: var(--surface-3); }
        </style>
        <button class="turma-nav-btn active" onclick="showTurmaTab('estudantes', event)"><span class="icon">👥</span><span class="label">Estudantes</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('chamada', event)"><span class="icon">✅</span><span class="label">Chamada</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('registros', event)"><span class="icon">📂</span><span class="label">Registros</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('atrasos', event)"><span class="icon">⏰</span><span class="label">Atrasos</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('trabalhos', event)"><span class="icon">📝</span><span class="label">Trabalhos</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('compensacoes', event)"><span class="icon">⚖️</span><span class="label">Compensações</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('caderno', event)"><span class="icon">📖</span><span class="label">Caderno</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('ocorrencias', event)"><span class="icon">⚠️</span><span class="label">Ocorrências</span></button>
        <button class="turma-nav-btn" onclick="showTurmaTab('mapeamento', event)"><span class="icon">🗺️</span><span class="label">Mapeamento</span></button>
        ${typeof renderAcompanhamento === 'function' ? `<button class="turma-nav-btn" data-aba="acompanhamento" onclick="showTurmaTab('acompanhamento', event)" title="Radar de risco, pré-conselho, família e sala de aula"><span class="icon">🧭</span><span class="label">Acompanhamento</span></button>` : ''}
    `;
    
    showScreen('turmaDetalhe');
    showTurmaTab('estudantes');
}

function showTurmaTab(tab, evt) {
    const tabId = 'tab' + tab.charAt(0).toUpperCase() + tab.slice(1);
    let tabEl = document.getElementById(tabId);

    // [CORREÇÃO] Cria o container da aba dinamicamente se ele não existir no HTML
    if (!tabEl) {
        tabEl = document.createElement('div');
        tabEl.id = tabId;
        tabEl.className = 'turma-tab';
        tabEl.style.display = 'none';
        // Dentro do cartão da turma, junto das outras abas (antes caía fora do cartão).
        const container = document.querySelector('#turmaDetalhe > .card') || document.getElementById('turmaDetalhe');
        if (container) container.appendChild(tabEl);
    }

    document.querySelectorAll('.turma-tab').forEach(t => t.style.display = 'none');
    if (tabEl) tabEl.style.display = 'block';
    
    if (evt) {
        document.querySelectorAll('#turmaDetalhe nav .turma-nav-btn').forEach(b => b.classList.remove('active'));
        evt.currentTarget.classList.add('active');
    }

    if (tab === 'estudantes') renderEstudantes();
    if (tab === 'chamada') renderChamada();
    if (tab === 'registros') renderTurmaRegistros();
    if (tab === 'ocorrencias') {
        tempOcorrenciaIds = []; // Reseta seleção ao entrar na aba
        renderOcorrencias();
    }
    if (tab === 'atrasos') renderAtrasos();
    if (tab === 'trabalhos') {
        renderTrabalhos();
        carregarCacheAvaliacoesGestor().then(() => renderTrabalhos());
    }
    if (tab === 'compensacoes') renderCompensacoes();
    if (tab === 'caderno') renderCaderno();
    if (tab === 'mapeamento') renderMapeamento();
    if (tab === 'acompanhamento' && typeof renderAcompanhamento === 'function') renderAcompanhamento(); // acompanhamento.js
}

// Dentro da sala, toda lista de estudantes mostra só os ATIVOS (sem status conta como
// ativo: é o aluno cadastrado antes de o campo existir). A exceção é a aba Estudantes,
// a lista da turma: ela mostra todos, com o status, porque é lá que se reativa alguém.
// Na eletiva, o aluno é um vínculo que nasce 'Ativo' e aponta para o cadastro de origem: quem
// manda é o status da origem (transferido na turma dele sai também da eletiva).
function statusEhAtivo(status) {
    return !status || String(status).trim().toLowerCase() === 'ativo';
}
function estudanteAtivo(e) {
    return estudanteAtivoNaLista(e, data.estudantes || []);
}
function estudanteAtivoNaLista(e, lista) {
    if (!e || !statusEhAtivo(e.status)) return false;
    if (e.id_estudante_origem != null) {
        const origem = (lista || []).find(o => o.id == e.id_estudante_origem);
        if (origem && !statusEhAtivo(origem.status)) return false;
    }
    return true;
}
// Registro da gestão (Faltoso/Atestado) é de um estudante ATIVO? Usado nos Dashboards.
// Esconde quando: a gestão marcou o estudante como inativo (estudanteInativo, gravado em
// enriquecerRegistrosComNome); o estudante não está na lista; ou alguma cópia dele nas turmas
// do grupo (mesmo id em turmas ligadas) está inativa. `idsTurmas` (opcional) = turmas do grupo.
function registroDeEstudanteAtivo(r, idsTurmas) {
    if (!r || r.estudanteInativo) return false;
    const copias = (data.estudantes || []).filter(e => e.id == r.estudanteId);
    let alvo = copias;
    if (Array.isArray(idsTurmas) && idsTurmas.length) {
        const ids = new Set(idsTurmas.map(String));
        const doGrupo = copias.filter(e => ids.has(String(e.id_turma)));
        if (doGrupo.length) alvo = doGrupo;
    }
    return alvo.length > 0 && alvo.every(estudanteAtivo);
}
// Nome do tipo de registro administrativo na tela: o faltoso que a gestão NÃO lançou à mão,
// e sim a conta automática de presença (gestor.js, calcularFaltososAutomaticos), é "Faltoso A".
function rotuloTipoRegistro(r) {
    if (!r) return '';
    if (r.tipo === 'Faltoso' && r.automatico) return 'Faltoso A';
    return r.tipo;
}
function estudanteAtivoPorId(id) {
    return estudanteAtivo((data.estudantes || []).find(e => e.id == id));
}

async function renderEstudantes() {
    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual).sort((a, b) => (a.nome_completo || '').localeCompare(b.nome_completo || ''));
    const isGestor = currentViewMode === 'gestor';
    // Eletiva (agrupamento): o professor gerencia os alunos manualmente (importar de outra turma /
    // adicionar / remover), já que não há vínculo com a gestão que traga a lista pronta.
    const turmaEletivaObj = (data.turmas || []).find(t => t.id == turmaAtual);
    const ehEletiva = !!(turmaEletivaObj && turmaEletivaObj.tipo === 'eletiva');
    const todayStr = getTodayString();

    // --- MURAL DE AVISOS (Registros Administrativos) ---
    const registros = data.registrosAdministrativos || [];
    const today = new Date();
    today.setHours(0,0,0,0);
    
    // Busca Avisos Gerais para esta turma
    const configBimestres = data.configBimestres || [];
    const registrosGeral = data.registrosAdministrativos || [];

    const turmaObj = (data.turmas || []).find(t => t.id == turmaAtual);
    const masterId = turmaObj ? turmaObj.masterId : null;

    const avisosRaw = data.avisosMural || [];
    const avisosUnique = Array.from(new Map(avisosRaw.map(item => [item.id, item])).values());
    const avisosMural = avisosUnique.filter(a => 
        a.turmasAlvo.includes('todas') || 
        a.turmasAlvo.includes(turmaAtual.toString()) ||
        (masterId && a.turmasAlvo.includes(masterId.toString()))
    );

    // Filtra registros relevantes para esta turma
    const avisosTurma = registros.filter(r => {
        // Registros arquivados pela gestão não aparecem mais no mural do professor
        if (r.arquivado) return false;
        // Verifica se o aluno pertence a esta turma (pelo ID do aluno na lista filtrada acima)
        const alunoNaTurma = estudantes.find(e => e.id == r.estudanteId);
        if (!alunoNaTurma) return false;

        // [MODIFICADO] Se o estudante não estiver Ativo, o alerta administrativo não aparece nos vigentes
        if (!estudanteAtivo(alunoNaTurma) || !registroDeEstudanteAtivo(r, [turmaAtual])) return false;

        // Lógica de validade (Atestados vencidos não aparecem, Faltosos e Observações aparecem sempre ou por um tempo)
        if (r.tipo === 'Atestado') {
            const parts = r.data.split('-');
            const dataInicio = new Date(parts[0], parts[1]-1, parts[2]);
            const dataFim = new Date(dataInicio);
            dataFim.setDate(dataFim.getDate() + (parseInt(r.dias) || 1) - 1);
            return today <= dataFim;
        }
        return true; // Faltoso e Observação mostramos sempre (ou poderia filtrar por data recente)
    });

    // --- ALERTA AEE EM TEMPO REAL ---
    let aeeHtml = '';
    if (currentUser.schoolId) {
        try {
            const keyMap = 'app_data_school_' + currentUser.schoolId + '_aee_map';
            const mapData = await getData('app_data', keyMap);
            
            if (mapData && mapData.entries) {
                const now = new Date();
                const diaSemana = now.getDay(); // 0-6 (0=Dom, 1=Seg...)
                const horaAgora = now.getHours() * 60 + now.getMinutes(); // Minutos desde meia-noite
                
                // Filtra atendimentos de hoje para alunos desta turma
                const alunosIdsTurma = estudantes.map(est => est.id);
                const aeeHoje = mapData.entries.filter(e => e.diaSemana == diaSemana && alunosIdsTurma.includes(e.alunoId));
                
                // Verifica se está acontecendo AGORA
                const acontecendoAgora = aeeHoje.filter(e => {
                    const [hI, mI] = e.inicio.split(':').map(Number);
                    const [hF, mF] = e.fim.split(':').map(Number);
                    const start = hI * 60 + mI;
                    const end = hF * 60 + mF;
                    return horaAgora >= start && horaAgora < end;
                });

                if (acontecendoAgora.length > 0) {
                    aeeHtml = `
                        <div style="margin-bottom: 15px; background: #e6fffa; border: 1px solid #b2f5ea; border-left: 4px solid #38a169; padding: 15px; border-radius: 8px; animation: pulseBorder 2s infinite;">
                            <h4 style="margin:0 0 10px 0; color: #276749;">🧩 Atendimento AEE em Andamento</h4>
                            ${acontecendoAgora.map(e => {
                                const est = estudantes.find(s => s.id == e.alunoId);
                                const diag = est.aee_diagnostico ? `(${est.aee_diagnostico})` : '';
                                return `<div style="font-size:14px; color:#22543d; margin-bottom:5px;">
                                    <strong>${est.nome_completo}</strong> ${diag} está sendo atendido por <strong>${e.profNome}</strong>
                                    <span style="font-size:12px; color:#3d4759; margin-left:5px;">(${e.inicio} - ${e.fim})</span>
                                </div>`;
                            }).join('')}
                        </div>
                        <style>@keyframes pulseBorder { 0% { box-shadow: 0 0 0 0 rgba(56, 161, 105, 0.4); } 70% { box-shadow: 0 0 0 6px rgba(56, 161, 105, 0); } 100% { box-shadow: 0 0 0 0 rgba(56, 161, 105, 0); } }</style>
                    `;
                }
            }
        } catch(e) { console.log('Erro ao carregar AEE map', e); }
    }

    let muralHtml = '';
    if (avisosTurma.length > 0 || avisosMural.length > 0) {
        // Cada lista em ordem alfabética do estudante.
        const nomeNaTurma = (r) => { const e = estudantes.find(x => x.id == r.estudanteId); return e ? e.nome_completo : ''; };
        const porNome = (a, b) => compararNomes(nomeNaTurma(a), nomeNaTurma(b));
        const atestados = avisosTurma.filter(r => r.tipo === 'Atestado').sort(porNome);
        const faltosos = avisosTurma.filter(r => r.tipo === 'Faltoso').sort(porNome);
        const observacoes = avisosTurma.filter(r => r.tipo === 'Observacao').sort(porNome);

        muralHtml = `
            <div class="card" style="background: #f6f8fb; border: 1px solid #e3e8ef; margin-bottom: 20px;">
                <h3 style="margin-top:0; color: #1c2536; border-bottom: 1px solid #e3e8ef; padding-bottom: 10px; margin-bottom: 15px;">📌 Dashboard da Turma</h3>
                <div style="display: flex; gap: 15px; flex-wrap: wrap;">
                    ${avisosMural.length > 0 ? `
                        <div style="flex: 1; min-width: 200px; background: #fffaf0; padding: 15px; border-radius: 8px; border-left: 4px solid #ed8936;">
                            <div style="font-weight: bold; color: #c05621; margin-bottom: 5px;">📢 Avisos da Gestão</div>
                            <ul style="margin: 0; padding-left: 20px; font-size: 13px; color: #7b341e;">
                                ${avisosMural.map(a => `<li style="margin-bottom: 3px;">${a.texto}</li>`).join('')}
                            </ul>
                        </div>
                    ` : ''}

                    ${atestados.length > 0 ? `
                        <div style="flex: 1; min-width: 200px; background: #edf3fd; padding: 15px; border-radius: 8px; border-left: 4px solid #2563c9;">
                            <div style="font-weight: bold; color: #1b4488; margin-bottom: 5px;">🔵 Atestados (${atestados.length})</div>
                            <ul style="margin: 0; padding-left: 20px; font-size: 13px; color: #2a4365;">
                                ${atestados.map(r => {
                                    const est = estudantes.find(e => e.id == r.estudanteId);
                                    return `<li style="margin-bottom: 3px;"><strong>${est ? est.nome_completo : 'Desconhecido'}</strong>: ${r.dias} dias</li>`;
                                }).join('')}
                            </ul>
                        </div>
                    ` : ''}

                    ${faltosos.length > 0 ? `
                        <div style="flex: 1; min-width: 200px; background: #fff5f5; padding: 15px; border-radius: 8px; border-left: 4px solid #e53e3e;">
                            <div style="font-weight: bold; color: #c53030; margin-bottom: 5px;">🔴 Faltosos (${faltosos.length})</div>
                            <ul style="margin: 0; padding-left: 20px; font-size: 13px; color: #742a2a;">
                                ${faltosos.map(r => {
                                    const est = estudantes.find(e => e.id == r.estudanteId);
                                    return `<li style="margin-bottom: 3px;"><strong>${est ? est.nome_completo : 'Desconhecido'}</strong>${r.automatico ? ` <span title="${(r.descricao || '').replace(/"/g, '&quot;')}">(Faltoso A${r.presencaPerc != null ? ': ' + r.presencaPerc + '% de presença' : ''})</span>` : ''}</li>`;
                                }).join('')}
                            </ul>
                        </div>
                    ` : ''}

                    ${observacoes.length > 0 ? `
                        <div style="flex: 1; min-width: 200px; background: #fffff0; padding: 15px; border-radius: 8px; border-left: 4px solid #d69e2e;">
                            <div style="font-weight: bold; color: #744210; margin-bottom: 5px;">🟡 Observações (${observacoes.length})</div>
                            <ul style="margin: 0; padding-left: 20px; font-size: 13px; color: #744210;">
                                ${observacoes.map(r => {
                                    const est = estudantes.find(e => e.id == r.estudanteId);
                                    return `<li style="margin-bottom: 3px;"><strong>${est ? est.nome_completo : 'Desconhecido'}</strong>: ${r.descricao}</li>`;
                                }).join('')}
                            </ul>
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
    }
    
    const html = `
        ${aeeHtml}
        ${muralHtml}
        ${isGestor ? `
            <div style="display:flex; gap: 10px; margin-bottom: 10px; flex-wrap: wrap;">
                <button class="btn btn-primary btn-sm" onclick="abrirModalNovoEstudante()">+ Novo Estudante</button>
                <button class="btn btn-secondary btn-sm" onclick="showModal('modalImportarEstudantes')">📂 Importar lista (CSV)</button>
                ${estudantes.some(e => e.status && e.status !== 'Ativo') ? `<button class="btn btn-success btn-sm" onclick="reativarTodosTransferidosTurma()">🔄 Reativar todos os Transferidos desta turma</button>` : ''}
            </div>
        ` : ''}
        ${(!isGestor && !ehEletiva && turmaEletivaObj && !turmaEletivaObj.masterId) ? `
            <div style="display:flex; gap: 10px; margin-bottom: 10px; flex-wrap: wrap;">
                <button class="btn btn-primary btn-sm" onclick="abrirModalNovoEstudante()">+ Novo Estudante</button>
                <button class="btn btn-secondary btn-sm" onclick="showModal('modalImportarEstudantes')">📂 Importar lista (CSV)</button>
            </div>
        ` : ''}
        ${(ehEletiva && !isGestor) ? `
            <div style="background:#fffff0; border:1px solid #faf089; border-radius:8px; padding:10px; margin-bottom:10px;">
                <div style="font-size:12px; color:#744210; margin-bottom:8px;">🎯 <strong>Eletiva</strong> — importe alunos de outras turmas. O cadastro original não é duplicado.</div>
                <div style="display:flex; gap: 10px; flex-wrap: wrap;">
                    <button class="btn btn-primary btn-sm" onclick="abrirModalImportarDeTurma()">👥 Importar de outra turma</button>
                    <button class="btn btn-secondary btn-sm" onclick="abrirModalNovoEstudante()">+ Adicionar manualmente</button>
                </div>
            </div>
        ` : ''}
        <table style="margin-top:10px;">
            <thead><tr><th>Nome</th><th>Status</th><th>Ações</th></tr></thead>
            <tbody>
                ${estudantes.map(e => {
                    const diagBadge = e.aee_diagnostico ? `<span style="font-size:11px; background:#e6fffa; color:#276749; padding:2px 6px; border-radius:4px; margin-left:5px; border:1px solid #b2f5ea; display:inline-block;">🧩 ${e.aee_diagnostico}</span>` : '';
                    
                    // [NOVO] Lógica para exibir atestados por bimestre
                    let badgeBimestre = '';
                    const atestadosEstudante = registrosGeral.filter(r => String(r.estudanteId) === String(e.id) && r.tipo === 'Atestado' && !r.arquivado);
                    
                    const resumoBimestres = [];
                    configBimestres.forEach(c => {
                        if (!c.inicio || !c.fim) return;
                        const totalDias = atestadosEstudante
                            .filter(r => r.data >= c.inicio && r.data <= c.fim)
                            .reduce((acc, r) => acc + (Math.abs(parseInt(r.dias)) || 0), 0);
                        
                        if (totalDias > 0) resumoBimestres.push(`${c.bim}B: ${totalDias}d`);
                    });

                    if (resumoBimestres.length > 0) {
                        badgeBimestre = `<span style="background:#e3e8ef; color:#3d4759; font-size:11px; padding:2px 6px; border-radius:4px; margin-left:8px; font-weight:bold; border:1px solid #cdd5e1;" title="Atestados acumulados por bimestre">${resumoBimestres.join(' / ')}</span>`;
                    }

                    return `
                    <tr>
                        <td>
                            ${getFaltaBadgeHtml(e.id, todayStr)}${getAeePrefix(e)} <a href="#" onclick="abrirEstudanteDetalhe(${e.id})" style="font-weight:bold; text-decoration:none; color:#1f55ad;">${e.nome_completo}</a>
                            ${diagBadge}
                            ${badgeBimestre}
                        </td>
                        <td>${isGestor ? htmlSeletorStatusEstudante(e) : `<span style="font-size:12px; padding:2px 6px; border-radius:4px; background:#eef2f7;">${e.status || 'Ativo'}</span>`}</td>
                        <td>${isGestor ? `<button class="btn btn-danger btn-sm" onclick="removerEstudante(${e.id})">🗑️</button>` : (ehEletiva ? `<button class="btn btn-danger btn-sm" onclick="removerEstudante(${e.id})" title="Remover desta eletiva (não afeta a turma de origem)">🗑️</button>` : '<span style="color:#ccc;">-</span>')}</td>
                    </tr>
                `}).join('')}
            </tbody>
        </table>
    `;
    document.getElementById('tabEstudantes').innerHTML = html;
}

function abrirModalNovoEstudante() {
    document.getElementById('estudanteNome').value = '';
    const statusSelect = document.getElementById('estudanteStatus');
    statusSelect.value = 'Ativo';
    
    // Apenas gestor pode editar o status; Professor vê travado em 'Ativo'
    statusSelect.disabled = (currentViewMode !== 'gestor');
    
    showModal('modalNovoEstudante');
}

function salvarEstudante(e) {
    e.preventDefault();
    const nome = document.getElementById('estudanteNome').value;
    const status = (currentViewMode === 'gestor') ? document.getElementById('estudanteStatus').value : 'Ativo';
    
    if (!data.estudantes) data.estudantes = [];
    const novoEstudante = { id: Date.now(), id_turma: turmaAtual, nome_completo: nome };
    definirStatusEstudante(novoEstudante, status);
    data.estudantes.push(novoEstudante);
    persistirDados();
    closeModal('modalNovoEstudante');
    renderEstudantes();
    e.target.reset();
}

function removerEstudante(id) {
    if (confirm('Remover estudante?')) {
        data.estudantes = data.estudantes.filter(e => e.id != id);
        persistirDados();
        renderEstudantes();
    }
}

// ==================== ELETIVA: IMPORTAR ALUNOS DE OUTRA TURMA ====================
// Uma eletiva (agrupamento) reúne alunos de outras turmas SEM duplicar o cadastro original: cada
// aluno importado vira um "vínculo" leve na eletiva (id_turma = eletiva) que aponta para o aluno de
// origem (id_estudante_origem). A deduplicação é por origem OU por nome normalizado, então o mesmo
// aluno nunca aparece duas vezes na eletiva.
function normNomeImportEletiva(s) {
    return s ? s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase().replace(/\s+/g, ' ') : '';
}

// Chave de origem estável do aluno (se ele mesmo já for um vínculo, herda a origem original).
function chaveOrigemEletiva(aluno) {
    return aluno.id_estudante_origem != null ? aluno.id_estudante_origem : aluno.id;
}

function abrirModalImportarDeTurma() {
    const select = document.getElementById('importTurmaOrigemSelect');
    // "Minhas turmas": todas as turmas do professor exceto a própria eletiva aberta.
    const outras = (data.turmas || []).filter(t => t.id != turmaAtual);
    select.innerHTML = outras.length
        ? outras.map(t => `<option value="${t.id}">${t.nome}${t.disciplina ? ' - ' + t.disciplina : ''}</option>`).join('')
        : '<option value="">Nenhuma outra turma cadastrada</option>';
    renderAlunosImportarDeTurma();
    showModal('modalImportarDeTurma');
}

function renderAlunosImportarDeTurma() {
    const origemId = document.getElementById('importTurmaOrigemSelect').value;
    const alvo = document.getElementById('importAlunosDeTurmaLista');
    if (!origemId) { alvo.innerHTML = '<p class="empty-state">Selecione uma turma de origem.</p>'; return; }

    const jaNaEletiva = (data.estudantes || []).filter(e => e.id_turma == turmaAtual);
    const origemAlunos = (data.estudantes || [])
        .filter(e => e.id_turma == origemId && (!e.status || e.status === 'Ativo'))
        .sort((a, b) => (a.nome_completo || '').localeCompare(b.nome_completo || ''));

    if (origemAlunos.length === 0) { alvo.innerHTML = '<p class="empty-state">Esta turma não tem alunos ativos.</p>'; return; }

    const linhas = origemAlunos.map(a => {
        const jaTem = jaNaEletiva.some(e =>
            String(chaveOrigemEletiva(e)) === String(chaveOrigemEletiva(a)) ||
            normNomeImportEletiva(e.nome_completo) === normNomeImportEletiva(a.nome_completo));
        return `<label style="display:flex; align-items:center; gap:8px; padding:6px 4px; border-bottom:1px solid #eef2f7;">
            <input type="checkbox" class="chk-import-eletiva" value="${a.id}" ${jaTem ? 'disabled' : ''}>
            <span>${a.nome_completo}${jaTem ? ' <em style="color:#7a869a; font-size:11px;">(já na eletiva)</em>' : ''}</span>
        </label>`;
    }).join('');

    alvo.innerHTML = linhas +
        `<div style="margin-top:10px; display:flex; gap:8px; align-items:center;">
            <button class="btn btn-primary btn-sm" onclick="confirmarImportarDeTurma('${origemId}')">Importar selecionados</button>
            <label style="font-size:12px; color:#5f6b7f; display:flex; align-items:center; gap:4px;"><input type="checkbox" onclick="document.querySelectorAll('.chk-import-eletiva:not(:disabled)').forEach(c=>c.checked=this.checked)"> marcar todos</label>
        </div>`;
}

function confirmarImportarDeTurma(origemId) {
    const ids = Array.from(document.querySelectorAll('.chk-import-eletiva:checked')).map(c => c.value);
    if (ids.length === 0) { alert('Selecione ao menos um aluno.'); return; }
    if (!data.estudantes) data.estudantes = [];

    const jaNaEletiva = data.estudantes.filter(e => e.id_turma == turmaAtual);
    const turmaOrigem = (data.turmas || []).find(t => t.id == origemId);
    let adicionados = 0;

    ids.forEach(id => {
        const origem = data.estudantes.find(e => e.id == id && e.id_turma == origemId);
        if (!origem) return;
        const jaTem = jaNaEletiva.some(e =>
            String(chaveOrigemEletiva(e)) === String(chaveOrigemEletiva(origem)) ||
            normNomeImportEletiva(e.nome_completo) === normNomeImportEletiva(origem.nome_completo));
        if (jaTem) return;

        const vinculo = {
            id: Date.now() + Math.floor(Math.random() * 100000),
            id_turma: turmaAtual,
            nome_completo: origem.nome_completo,
            status: 'Ativo',
            id_estudante_origem: chaveOrigemEletiva(origem),
            turma_origem_nome: turmaOrigem ? turmaOrigem.nome : ''
        };
        // Preserva a marcação AEE para os alertas do painel continuarem funcionando na eletiva.
        if (origem.is_aee_mapped) {
            vinculo.is_aee_mapped = true;
            vinculo.aee_diagnostico = origem.aee_diagnostico;
            vinculo.aee_categoria_diagnostico = origem.aee_categoria_diagnostico;
            vinculo.aee_categoria_projeto = origem.aee_categoria_projeto;
        }
        data.estudantes.push(vinculo);
        jaNaEletiva.push(vinculo);
        adicionados++;
    });

    persistirDados();
    closeModal('modalImportarDeTurma');
    renderEstudantes();
    alert(adicionados > 0 ? `${adicionados} aluno(s) importado(s) para a eletiva.` : 'Nenhum aluno novo — os selecionados já estavam na eletiva.');
}

// Os status possíveis (mesmos do modal Novo Estudante, index.html). Na lista da turma, o gestor
// troca o status de um aluno por aqui, para correções pontuais sem reimportar a lista.
const STATUS_ESTUDANTE = ['Ativo', 'Transferido', 'Baixa-Transferencia', 'Remanejado', 'NCOM'];

function htmlSeletorStatusEstudante(e) {
    const atual = e.status || 'Ativo';
    const opcoes = STATUS_ESTUDANTE.includes(atual) ? STATUS_ESTUDANTE : [atual, ...STATUS_ESTUDANTE];
    const cor = atual === 'Ativo' ? '#eef2f7' : '#fff5f5';
    return `<select onchange="alterarStatusEstudante(${e.id}, this.value)" title="Alterar o status do estudante"
                style="font-size:12px; padding:2px 6px; border-radius:4px; background:${cor}; width:auto; margin:0;">
        ${opcoes.map(s => `<option value="${s}" ${s === atual ? 'selected' : ''}>${s}</option>`).join('')}
    </select>`;
}

function alterarStatusEstudante(id, novoStatus) {
    const est = (data.estudantes || []).find(e => e.id == id);
    if (!est || (est.status || 'Ativo') === novoStatus) return;
    definirStatusEstudante(est, novoStatus);
    persistirDados();
    renderEstudantes();
}

// Reativa de uma vez todos os estudantes não-Ativos da turma atual. Mostra os nomes antes de aplicar,
// para o gestor conferir se são mesmo transferências indevidas (ex: erro do "Extrair Alunos").
function reativarTodosTransferidosTurma() {
    const afetados = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && e.status && e.status !== 'Ativo');
    if (afetados.length === 0) return;
    const nomes = afetados.map(e => `• ${e.nome_completo} (${e.status})`).join('\n');
    if (!confirm(`Reativar ${afetados.length} estudante(s) desta turma?\n\n${nomes}\n\nTodos voltarão para o status "Ativo".`)) return;
    afetados.forEach(e => { definirStatusEstudante(e, 'Ativo'); });
    persistirDados();
    renderEstudantes();
}

// --- CHAMADA ---
async function renderChamada() {
    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e)).sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    
    // Preserva a data selecionada se já estiver na tela, senão usa hoje
    const dataSelecionada = document.getElementById('chamadaData') ? document.getElementById('chamadaData').value : getTodayString();
    
    // Configurações para cálculo de atestados no bimestre
    const configBimestres = data.configBimestres || [];
    const configAtual = configBimestres.find(c => dataSelecionada >= c.inicio && dataSelecionada <= c.fim);
    const bimestreAtual = configAtual ? configAtual.bim : 0;

    // [NOVO] Busca faltas compartilhadas (outros professores)
    const sharedAbsences = await getFaltasCompartilhadas(dataSelecionada);

    // Validação de Dia de Aula
    const gradeEscola = await getGradeEscola();
    const minhasAulas = (data.horariosAulas || []).filter(a => a.id_turma == turmaAtual);
    const blocosTurma = gradeEscola.filter(g => minhasAulas.some(a => a.id_bloco == g.id));
    const diasPermitidos = [...new Set(blocosTurma.map(g => g.diaSemana))]; // Ex: [1, 3, 5]

    const isGestor = currentViewMode === 'gestor';

    // Verifica status da chamada (baseado se há faltas registradas para esta turma nesta data)
    const faltasRegistradas = (data.presencas || []).filter(p => p.data == dataSelecionada && p.status === 'falta' && estudantes.some(e => e.id == p.id_estudante));
    const statusTexto = faltasRegistradas.length > 0 ? 'Registrada (Faltas)' : 'Pendente / Todos Presentes';
    const statusCor = faltasRegistradas.length > 0 ? '#2f855a' : '#d69e2e'; // Verde escuro vs Laranja escuro
    const statusBg = faltasRegistradas.length > 0 ? '#f0fff4' : '#fffaf0';

    // Recupera o registro da aula, caso já exista
    const registroExistente = (data.registrosAula || []).find(r => r.id_turma == turmaAtual && r.data == dataSelecionada);
    const conteudoRegistro = registroExistente ? registroExistente.conteudo : '';


    const html = `
        <div style="margin-bottom:15px; display:flex; gap:10px; flex-wrap:wrap;">
            <button class="btn btn-info" onclick="renderRelatorioMensalFaltas()">📅 Relatório Mensal de Faltas</button>
        </div>
        <div class="form-row" style="display:flex; justify-content:space-between; align-items:center;">
            <label>Data: <input type="date" id="chamadaData" value="${dataSelecionada}" onchange="renderChamada()"></label>
            <div style="padding: 5px 10px; border-radius: 6px; background: ${statusBg}; color: ${statusCor}; border: 1px solid ${statusCor}; font-weight: bold; font-size: 13px;">
                Status: ${statusTexto}
            </div>
        </div>
        <div id="avisoChamada" style="display:none; margin-bottom:10px; font-weight:bold;"></div>
        <table>
            <thead><tr><th>Estudante</th><th>Presença</th></tr></thead>
            <tbody>
                ${estudantes.map(e => {
                    // Verifica registros administrativos vigentes para a data selecionada
                    let badges = '';
                    const registros = data.registrosAdministrativos || [];
                    
                    // Filtra registros deste aluno (arquivados pela gestão não entram)
                    const regsAluno = registros.filter(r => r.estudanteId == e.id && !r.arquivado);
                    
                    regsAluno.forEach(r => {
                        if (r.tipo === 'Faltoso') {
                            badges += `<span style="background:#fed7d7; color:#c53030; font-size:11px; padding:2px 6px; border-radius:4px; margin-left:8px; font-weight:bold;"${r.automatico ? ` title="${(r.descricao || 'Abaixo da presença mínima').replace(/"/g, '&quot;')}"` : ''}>${rotuloTipoRegistro(r)}</span>`;
                        } else if (r.tipo === 'Observacao') {
                            badges += `<span style="background:#fffaf0; color:#d69e2e; font-size:11px; padding:2px 6px; border-radius:4px; margin-left:8px; font-weight:bold; border:1px solid #fbd38d;" title="${r.descricao || ''}">Obs</span>`;
                        } else if (r.tipo === 'Atestado') {
                            // Verifica se a data da chamada cai dentro do período do atestado
                            const parts = r.data.split('-');
                            const inicio = new Date(parts[0], parts[1]-1, parts[2]);
                            const fim = new Date(inicio);
                            fim.setDate(fim.getDate() + (parseInt(r.dias) || 1) - 1);
                            
                            const dataChamadaParts = dataSelecionada.split('-');
                            const dataChamadaObj = new Date(dataChamadaParts[0], dataChamadaParts[1]-1, dataChamadaParts[2]);
                            
                            if (dataChamadaObj >= inicio && dataChamadaObj <= fim) {
                                badges += `<span style="background:#d3e2fa; color:#1b4488; font-size:11px; padding:2px 6px; border-radius:4px; margin-left:8px; font-weight:bold;">Atestado (${r.dias}d)</span>`;
                            }
                        }
                    });

                    // [ATUALIZAÇÃO] Soma de todos os dias de atestado (ativos e inativos) por bimestre
                    let badgeBimestre = '';
                    const registrosGeral = data.registrosAdministrativos || [];
                    const atestadosEstudante = registrosGeral.filter(r => String(r.estudanteId) === String(e.id) && r.tipo === 'Atestado' && !r.arquivado);
                    
                    const resumoBimestres = [];
                    configBimestres.forEach(c => {
                        if (!c.inicio || !c.fim) return;
                        const totalDias = atestadosEstudante
                            .filter(r => r.data >= c.inicio && r.data <= c.fim)
                            .reduce((acc, r) => acc + (Math.abs(parseInt(r.dias)) || 0), 0);
                        
                        if (totalDias > 0) resumoBimestres.push(`${c.bim}B: ${totalDias}d`);
                    });

                    if (resumoBimestres.length > 0) {
                        badgeBimestre = `<span style="background:#e3e8ef; color:#3d4759; font-size:11px; padding:2px 6px; border-radius:4px; margin-left:8px; font-weight:bold; border:1px solid #cdd5e1;" title="Atestados acumulados por bimestre">${resumoBimestres.join(' / ')}</span>`;
                    }

                    // [NOVO] Lógica de Compartilhamento de Faltas
                    const reporters = sharedAbsences[e.id] || [];
                    // Filtra para não contar a si mesmo (embora arrayUnion evite duplicata, é bom para visualização)
                    const otherReporters = reporters.filter(uid => uid !== currentUser.id);
                    const countShared = otherReporters.length;
                    
                    // Se pelo menos 2 OUTROS professores marcaram falta, sugere falta (desmarca checkbox)
                    const suggestAbsent = countShared >= 2;
                    const sharedBadge = countShared > 0 ? `<span style="font-size:10px; color:${suggestAbsent ? '#e53e3e' : '#d69e2e'}; margin-left:5px; font-weight:bold;" title="Faltas registradas por outros professores hoje">⚠️ ${countShared} falta(s) hoje</span>` : '';

                    // [CORREÇÃO] Verifica se já existe falta registrada para este dia para manter o estado visual correto
                    const faltaNoDia = (data.presencas || []).some(p => p.id_estudante == e.id && p.data == dataSelecionada && p.status == 'falta');
                    const isChecked = !faltaNoDia && !badges.includes('Atestado') && !suggestAbsent;

                    return `
                    <tr>
                        <td>
                            ${getAeePrefix(e)}${e.nome_completo}
                            ${badges}
                            ${badgeBimestre}
                            ${sharedBadge}
                        </td>
                        <td><input type="checkbox" class="presenca-check" data-id="${e.id}" ${isChecked ? 'checked' : ''}></td>
                    </tr>
                `}).join('')}
            </tbody>
        </table>
        
        <div style="margin-top: 15px; margin-bottom: 15px;">
            <label style="font-weight: bold; display: block; margin-bottom: 5px; color: #1c2536;">📝 Registro da Aula (Diário de Classe):</label>
            <textarea id="chamadaRegistroAula" rows="3" style="width: 100%; border: 1px solid #cdd5e1; padding: 10px; border-radius: 5px; font-family: inherit;" placeholder="Descreva o conteúdo ou as atividades da aula de hoje...">${conteudoRegistro}</textarea>
        </div>

        <button class="btn btn-success" id="btnSalvarChamada" onclick="salvarChamadaManual()" style="width:100%; margin-top:15px; padding: 12px; font-size: 16px;">💾 Confirmar e Salvar Chamada</button>
    `;
    document.getElementById('tabChamada').innerHTML = html;
    
    // Valida data inicial
    setTimeout(() => validarDataChamada(diasPermitidos), 100);
}

// --- ROBÔ DA SALA DO FUTURO NO APP (plano "robô no app") ---
// A versão na VM da Oracle foi retirada: o gov.br recusa o login vindo de lá. Agora o
// caminho é o app Android: o professor entra numa tela comum do app (SalaFuturoActivity).
// Etapa 1 = só testar o login; nada é lançado. Só contas com o robô ligado no Super Admin.
function renderSecaoRoboPerfil() {
    const area = document.getElementById('secaoRoboPerfil');
    if (!area) return;
    if (!(currentUser && currentUser.roboSalaFuturo === true)) { area.innerHTML = ''; return; }
    const noApp = window.EdiProfApp && typeof window.EdiProfApp.abrirSalaFuturo === 'function';
    area.innerHTML = `
        <hr style="border: 0; border-top: 1px solid #e3e8ef; margin: 15px 0;">
        <h3>🤖 Robô da Sala do Futuro</h3>
        ${noApp ? `
        <button class="btn btn-primary" style="width:100%;" onclick="testarLoginSalaFuturoApp()">📱 Abrir a Sala do Futuro no app</button>
        <div id="roboTesteApp" style="font-size:12px; margin:4px 0 0;">${_roboTesteAppHtml()}</div>
        ${typeof window.EdiProfApp.rodarRoboSalaFuturo === 'function' ? `
        <button class="btn btn-success" style="width:100%; margin-top:8px;" onclick="rodarRoboSalaFuturoAgora()">🤖 Lançar agora as aulas que já terminaram</button>
        ${typeof window.EdiProfApp.pausarRoboSalaFuturo === 'function' ? `<button class="btn btn-secondary" style="width:100%; margin-top:8px;" onclick="abrirPainelRobo()">📋 Painel do robô (pausar, recomeçar, registro)</button>` : ''}
        <div id="roboEstadoApp" style="font-size:12px; margin:4px 0 0;">${_roboEstadoAppHtml()}</div>` : ''}
        <div id="roboAparelhos" style="font-size:12px; margin:6px 0 0;">${_roboAparelhosHtml()}</div>
        <p style="font-size:11px; color:#5f6b7f; margin:4px 0 0;">Dentro da Sala do Futuro, o botão <b>Mapear</b> lê a tela aberta (sem mudar nada) e o EdiProf guarda o mapa sozinho quando você fecha a tela. Os lançamentos rodam em segundo plano quando você salva a chamada (ou 2 min depois do início da aula); acompanhe no Painel do robô.</p>` : (/android/i.test(navigator.userAgent) ? `
        <a class="btn btn-primary" style="display:block; width:100%; text-align:center;" href="/app-android/dist/profsis3-debug.apk" download onclick="avisoApkRobo()">📥 Baixar app Android (APK) para testar o login</a>
        <p style="font-size:11px; color:#5f6b7f; margin:4px 0 0;">O teste só funciona no app instalado pelo APK, não no atalho instalado pelo Chrome.</p>` : `
        ${/Windows/i.test(navigator.userAgent) ? `
        <a class="btn btn-primary" style="display:block; width:100%; text-align:center;" href="/app-windows/dist/EdiProf-Setup.exe" download onclick="avisoExeRobo()">💻 Baixar o app EdiProf para Windows (com o robô)</a>
        <p style="font-size:11px; color:#5f6b7f; margin:4px 0 0;">O robô roda no app (Android ou Windows), não no navegador. O app do Windows atualiza sozinho.</p>` : `
        <p style="font-size:12px; color:#5f6b7f; margin:0;">O robô roda no app Android ou no app para Windows (abra o EdiProf no celular ou num computador com Windows).</p>`}
        <div id="roboAparelhos" style="font-size:12px; margin:6px 0 0;">${_roboAparelhosHtml()}</div>`)}
        ${typeof abrirAssistentesAutorizados === 'function' ? `<button class="btn btn-secondary" style="width:100%; margin-top:8px;" onclick="abrirAssistentesAutorizados()">🔐 Assistentes autorizados (Claude, ChatGPT, Gemini)</button>` : ''}`;
    atualizarAparelhosRobo();
}

// Etapa 1: o app Android abre a Sala do Futuro numa tela comum e só registra se o login
// do gov.br terminou.
function _roboTesteAppHtml() {
    let e = {};
    try { e = JSON.parse(window.EdiProfApp.estadoSalaFuturo() || '{}'); } catch (x) { }
    const quando = ms => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    if (e.logadoEm) return `<span style="color:#2f855a;">✅ Login aceito no app em ${quando(e.logadoEm)}</span>`;
    if (e.ultimoEventoEm) return `<span style="color:#c53030;">Último teste em ${quando(e.ultimoEventoEm)}: login não concluído</span>`;
    return '<span style="color:#5f6b7f;">Ainda não testado no app</span>';
}

function _roboEstadoAppHtml() {
    let e = {};
    try { e = JSON.parse(window.EdiProfApp.estadoRoboSalaFuturo() || '{}'); } catch (x) { return ''; }
    const hoje = (typeof tarefasRoboSalaFuturo === 'function') ? tarefasRoboSalaFuturo() : [];
    const feitos = e.feitos || {};
    const linhas = hoje.map(t => {
        const f = feitos[t.id] || {};
        return `${t.inicio} ${escapeHtmlColar(t.turma)} — chamada ${f.chamada ? "✅" : "⏳"} · registro ${f.registro ? "✅" : "⏳"} · faltosos: ${t.faltosos.length}`;
    });
    const log = (e.log || []).slice(-8).reverse().map(l =>
        `${new Date(l.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ${escapeHtmlColar(l.t)}`);
    return `${e.parado ? '<b style="color:#c53030;">⛔ Parado pelo botão de parada.</b><br>' : ''}`
        + (linhas.length ? `<b>Aulas de hoje</b><br>${linhas.join('<br>')}` : 'Sem aulas na grade hoje.')
        + (log.length ? `<details style="margin-top:4px;"><summary>Últimas ações</summary>${log.join('<br>')}</details>` : '');
}

// ---------------------------------------------------------------------------
// Robô em mais de um aparelho (pedido do professor, 09/12/2026). Só um aparelho lança por
// vez: antes de cada rodada o app pega a "vez" em system/robo_trava_<uid> (vale 3 min e é
// renovada a cada minuto; se o aparelho some, vence e outro assume). O que já foi lançado e a
// situação de cada aparelho ficam em system/robo_sync_<uid>; o registro de cada aparelho em
// system/robo_log_<uid>_<aparelho>. Aqui o EdiProf passa ao app o login do Firebase (para ele
// gravar isso em segundo plano) e mostra a situação dos aparelhos.
// ---------------------------------------------------------------------------
let _syncRoboConfigurado = '';
function configurarSyncRoboApp() {
    if (!window.EdiProfApp || typeof window.EdiProfApp.configurarSyncRobo !== 'function') return;
    if (!(currentUser && currentUser.roboSalaFuturo === true) || typeof firebase === 'undefined' || !firebase.auth) return;
    const u = firebase.auth().currentUser;
    if (!u || !u.refreshToken) return;
    const opts = (firebase.app && firebase.app().options) || {};
    const cfg = JSON.stringify({ uid: u.uid, refreshToken: u.refreshToken, apiKey: opts.apiKey || '', projectId: opts.projectId || '' });
    if (cfg === _syncRoboConfigurado) { try { window.EdiProfApp.sincronizarRobo(); } catch (x) { } return; }
    try { window.EdiProfApp.configurarSyncRobo(cfg); _syncRoboConfigurado = cfg; } catch (x) { }
}

function _infoSyncRobo() {
    try { return JSON.parse(window.EdiProfApp.infoSyncRobo() || '{}'); } catch (x) { return {}; }
}

let _roboNuvem = { sync: null, trava: null, logs: {}, em: 0 };
async function atualizarAparelhosRobo(forcar) {
    if (!(currentUser && currentUser.roboSalaFuturo === true && currentUser.uid) || typeof db === 'undefined' || !db) return;
    if (!forcar && Date.now() - _roboNuvem.em < 10000) return;
    _roboNuvem.em = Date.now();
    try {
        const uid = (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) ? firebase.auth().currentUser.uid : currentUser.uid;
        const [s, t] = await Promise.all([
            db.collection('system').doc('robo_sync_' + uid).get(),
            db.collection('system').doc('robo_trava_' + uid).get()]);
        _roboNuvem.sync = s.exists ? s.data() : {};
        _roboNuvem.trava = t.exists ? t.data() : {};
        // Registro dos OUTROS aparelhos, para o painel mostrar tudo junto.
        const eu = window.EdiProfApp && typeof window.EdiProfApp.infoSyncRobo === 'function' ? _infoSyncRobo().aparelho : '';
        const ids = Object.keys((_roboNuvem.sync || {}).aparelhos || {}).filter(id => id !== eu);
        const logs = {};
        await Promise.all(ids.map(async id => {
            try {
                const d = await db.collection('system').doc('robo_log_' + uid + '_' + id).get();
                if (d.exists) logs[id] = JSON.parse(d.data().itens || '[]');
            } catch (x) { }
        }));
        _roboNuvem.logs = logs;
    } catch (e) { console.warn('Robô: situação dos aparelhos não lida', e); }
    publicarAgendaRobo();
    const el = document.getElementById('roboAparelhos'); if (el) el.innerHTML = _roboAparelhosHtml();
    preencherMarcasRoboAgenda();
    if (document.getElementById('modalPainelRobo')?.classList.contains('active')) renderPainelRobo();
}

// Agenda do robô na nuvem (pedido do professor, 16/12/2026): para conferir DE FORA (outra
// conversa, um script) se o robô está em dia, robo_sync_<uid>.agenda.<data> guarda as aulas
// que o robô deve lançar no dia, com turma e horário legíveis: {em, aulas:[{id, turma,
// inicio, fim}]}. O id é o mesmo de feitos.<id>.chamada/registro. Sem nomes de estudantes.
// Grava só quando muda e apaga dias com mais de 7 dias.
async function publicarAgendaRobo() {
    const sync = _roboNuvem.sync;
    if (!sync || !(currentUser && currentUser.roboSalaFuturo === true) || !data) return;
    if (typeof firebase === 'undefined' || !firebase.auth || !firebase.auth().currentUser) return;
    try {
        const hoje = getTodayString();
        const dias = [hoje].concat(_roboDiasExtras());
        const atual = sync.agenda || {};
        const novo = {};
        dias.forEach(dia => {
            const aulas = tarefasRoboSalaFuturo(dia).map(t => ({ id: t.id, turma: t.turma, inicio: t.inicio || '', fim: t.fim || '' }));
            const antes = (atual[dia] || {}).aulas || [];
            if (JSON.stringify(antes) !== JSON.stringify(aulas)) novo[dia] = { em: Date.now(), aulas };
        });
        const limite = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
        Object.keys(atual).filter(d => d < limite).forEach(d => { novo[d] = firebase.firestore.FieldValue.delete(); });
        if (!Object.keys(novo).length) return;
        const uid = firebase.auth().currentUser.uid;
        await db.collection('system').doc('robo_sync_' + uid).set({ agenda: novo }, { merge: true });
        Object.keys(novo).forEach(d => { if (d >= limite) atual[d] = novo[d]; else delete atual[d]; });
        sync.agenda = atual;
    } catch (e) { console.warn('Robô: agenda não publicada', e); }
}

// Agenda do Dia: em cada aula, dois ícones (📋 chamada, 📝 registro). Aceso com ✓ verde =
// o robô já lançou na Sala do Futuro; apagado = ainda não. A marca vem deste aparelho (app)
// ou de system/robo_sync_<uid> (o que os outros aparelhos lançaram), então aparece também
// no computador. Pedido do professor, 16/12/2026: só ícones, sem texto.
function preencherMarcasRoboAgenda() {
    const alvos = document.querySelectorAll('#agendaHoje .agd-robo[data-robo-id]');
    if (!alvos.length) return;
    const local = (window.EdiProfApp && typeof window.EdiProfApp.estadoRoboSalaFuturo === 'function') ? (_painelRoboEstado().feitos || {}) : {};
    const nuvem = ((_roboNuvem.sync || {}).feitos) || {};
    const feito = (id, parte) => {
        const l = (local[id] || {})[parte];
        if (l != null) return !!l; // o aparelho já juntou as marcas dos outros (e o ↺ desmarca)
        const n = (nuvem[id] || {})[parte];
        return !!(n && n.v === true);
    };
    alvos.forEach(el => {
        const id = el.getAttribute('data-robo-id');
        el.innerHTML = [['chamada', '📋', 'Chamada'], ['registro', '📝', 'Registro de aula']].map(([parte, ic, nome]) => {
            const ok = feito(id, parte);
            return `<span class="agd-robo-ic${ok ? ' ok' : ''}" title="${nome}: ${ok ? 'já lançado na Sala do Futuro pelo robô' : 'ainda não lançado na Sala do Futuro'}">${ic}</span>`;
        }).join('');
    });
}

function _haQuanto(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 90) return 'agora';
    if (s < 3600) return 'há ' + Math.round(s / 60) + ' min';
    if (s < 86400) return 'há ' + Math.round(s / 3600) + ' h';
    return new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

// Quem está com a vez agora (ou null).
function _roboTravaAtiva() {
    const t = _roboNuvem.trava || {};
    return (t.aparelho && t.ate > Date.now()) ? t : null;
}

function _roboAparelhosHtml() {
    const aps = ((_roboNuvem.sync || {}).aparelhos) || {};
    const ids = Object.keys(aps);
    const eu = window.EdiProfApp && typeof window.EdiProfApp.infoSyncRobo === 'function' ? _infoSyncRobo().aparelho : '';
    if (!ids.length) return '';
    const trava = _roboTravaAtiva();
    const linhas = ids.sort((a, b) => (aps[b].visto || 0) - (aps[a].visto || 0)).map(id => {
        const a = aps[id] || {};
        const lancando = trava && trava.aparelho === id;
        const sumiu = a.rodando && !lancando && Date.now() - (a.visto || 0) > 4 * 60 * 1000;
        const sit = lancando ? '🔄 Lançando agora'
            : sumiu ? '⚠️ Parou de responder no meio da rodada (outro aparelho assume)'
            : escapeHtmlColar(a.situacao || '');
        const erro = a.erro ? `<br><span style="color:#c53030;">❌ Última falha: ${escapeHtmlColar(a.erro)}</span>` : '';
        return `<div style="padding:3px 0; border-top:1px solid #eef1f5;">📱 <b>${escapeHtmlColar(a.nome || 'Aparelho')}</b>${id === eu ? ' (este)' : ''} · <span style="color:#5f6b7f;">${_haQuanto(a.visto || 0)}</span><br>${sit}${erro}</div>`;
    }).join('');
    const principal = (_roboNuvem.sync || {}).principal || '';
    const escolha = ids.length > 1 ? `<div style="margin:4px 0;">Quem lança:
        <select onchange="escolherAparelhoRobo(this.value)">
            <option value="" ${!principal ? 'selected' : ''}>Automático (quem estiver livre)</option>
            ${ids.map(id => `<option value="${id}" ${principal === id ? 'selected' : ''}>Só ${escapeHtmlColar((aps[id] || {}).nome || 'aparelho')}${id === eu ? ' (este)' : ''}</option>`).join('')}
        </select>
        <div style="font-size:11px; color:#5f6b7f;">A Sala do Futuro aceita um login por vez: com um aparelho fixo, o outro só acompanha e não derruba o login dele.</div></div>` : '';
    return `<b>Seus aparelhos com o robô</b> <span style="color:#5f6b7f;">(só um lança por vez)</span>${escolha}${linhas}`;
}

async function escolherAparelhoRobo(id) {
    if (!(currentUser && currentUser.uid) || typeof db === 'undefined' || !db) return;
    const uid = (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) ? firebase.auth().currentUser.uid : currentUser.uid;
    try {
        await db.collection('system').doc('robo_sync_' + uid).set({ principal: id || '' }, { merge: true });
        if (window.EdiProfApp && typeof window.EdiProfApp.sincronizarRobo === 'function') window.EdiProfApp.sincronizarRobo();
    } catch (e) { alert('Não consegui gravar a escolha. Confira a internet e tente de novo.'); }
    atualizarAparelhosRobo(true);
}

// ---------------------------------------------------------------------------
// Painel do robô: pausar/retomar, recomeçar o dia, refazer uma parte de uma aula e ver o
// registro de operações. "Limpar" só esconde da tela: o registro fica guardado no aparelho
// por 12 meses (condicionante do parecer da COEGD).
// ---------------------------------------------------------------------------
// App Android: puxar para baixo recarrega a página só quando faz sentido. Com uma janela
// (modal) aberta, ou com o dedo numa área rolada para baixo, o gesto deve rolar a área.
(function () {
    if (!window.EdiProfApp || typeof window.EdiProfApp.permitirPuxarAtualizar !== 'function') return;
    let ultimo = true;
    document.addEventListener('touchstart', (ev) => {
        let pode = !document.querySelector('.modal.active');
        for (let el = ev.target; pode && el && el !== document.body && el.nodeType === 1; el = el.parentElement) {
            if (el.scrollTop > 0) pode = false;
        }
        if (pode !== ultimo) { ultimo = pode; try { window.EdiProfApp.permitirPuxarAtualizar(pode); } catch (x) { } }
    }, { passive: true, capture: true });
})();

let _painelRoboTimer = null;
let _painelRoboFiltro = 'todas';
let _painelRoboTudo = false;
let _painelRoboData = '';
let _painelRoboAparelho = '';

function abrirPainelRobo() {
    let modal = document.getElementById('modalPainelRobo');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modalPainelRobo';
        modal.className = 'modal';
        modal.innerHTML = `<div class="modal-content" style="max-width:720px; overscroll-behavior:contain;">
            <div class="modal-header"><h2>🤖 Painel do robô</h2><button class="close-btn" onclick="fecharPainelRobo()">×</button></div>
            <div id="painelRoboCorpo"></div></div>`;
        document.body.appendChild(modal);
    }
    enviarTarefasRoboApp();
    configurarSyncRoboApp();
    renderPainelRobo();
    modal.classList.add('active');
    atualizarAparelhosRobo(true);
    clearInterval(_painelRoboTimer);
    _painelRoboTimer = setInterval(() => {
        if (!document.getElementById('modalPainelRobo')?.classList.contains('active')) { clearInterval(_painelRoboTimer); return; }
        renderPainelRobo();
        atualizarAparelhosRobo();
    }, 5000);
}

function fecharPainelRobo() {
    clearInterval(_painelRoboTimer);
    closeModal('modalPainelRobo');
    const el = document.getElementById('roboEstadoApp'); if (el) el.innerHTML = _roboEstadoAppHtml();
}

// Há chamada salva no Edi para a turma da aula nesse dia? (alguma presença/falta registrada)
function chamadaSalvaNoEdi(t) {
    const ids = new Set((data.estudantes || []).filter(e => String(e.id_turma) === String(t.turmaId)).map(e => String(e.id)));
    return (data.presencas || []).some(p => p.data === t.data && ids.has(String(p.id_estudante)));
}

function _painelRoboEstado() {
    try { return JSON.parse(window.EdiProfApp.estadoRoboSalaFuturo() || '{}'); } catch (x) { return {}; }
}
function _painelRoboLog(todas) {
    try { return JSON.parse(window.EdiProfApp.logRoboSalaFuturo(!!todas) || '[]'); } catch (x) { return []; }
}

function renderPainelRobo() {
    const corpo = document.getElementById('painelRoboCorpo');
    if (!corpo) return;
    const e = _painelRoboEstado();
    const logLocal = _painelRoboLog(_painelRoboTudo);
    // Registro dos outros aparelhos junto, com o nome de cada um na frente.
    const aps = ((_roboNuvem.sync || {}).aparelhos) || {};
    const desde = logLocal.length && !_painelRoboTudo ? logLocal[0].em : 0;
    const outros = [];
    Object.keys(_roboNuvem.logs || {}).forEach(id => (_roboNuvem.logs[id] || []).forEach(l => {
        if (l && l.em >= desde && !/^FALHA /.test(l.t || '')) outros.push({ em: l.em, t: '[' + ((aps[id] || {}).nome || 'outro aparelho') + '] ' + l.t });
    }));
    let log = logLocal.concat(outros).sort((a, b) => a.em - b.em);
    if (_painelRoboAparelho === 'este') log = logLocal.slice();
    else if (_painelRoboAparelho) {
        const nomeAp = (aps[_painelRoboAparelho] || {}).nome || '';
        log = outros.filter(l => l.t.indexOf('[' + nomeAp + '] ') === 0).map(l => ({ em: l.em, t: l.t.slice(nomeAp.length + 3) }));
    }
    const feitos = e.feitos || {};
    const feitosPor = e.feitosPor || {};
    const hora = ms => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const diaTxt = ms => new Date(ms).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

    // Última falha de cada parte de cada aula (linhas "FALHA chamada <id>: motivo").
    const falhas = {};
    log.forEach(l => { const m = /^FALHA (chamada|registro) (\S+): (.*)$/.exec(l.t || ''); if (m) falhas[m[2] + ':' + m[1]] = { motivo: m[3], em: l.em }; });

    const trava = _roboTravaAtiva();
    const outroLancando = trava && trava.aparelho !== e.aparelho && !e.rodando;
    const situacao = e.rodando ? '<span style="color:#2b6cb0;">🔄 Lançando agora neste aparelho (veja a notificação)</span>'
        : (((_roboNuvem.sync || {}).principal || '') && (_roboNuvem.sync.principal !== e.aparelho) && e.aparelho) ? `<span style="color:#5f6b7f;">👀 Os lançamentos estão com o aparelho ${escapeHtmlColar((((_roboNuvem.sync.aparelhos || {})[_roboNuvem.sync.principal]) || {}).nome || '')}. Este só acompanha.</span>`
        : outroLancando ? `<span style="color:#2b6cb0;">🔄 Lançando agora no aparelho ${escapeHtmlColar(trava.nome || '')}. Este espera a vez.</span>`
        : e.pausado ? '<span style="color:#c05621;">⏸ Pausado: nada é lançado até você retomar</span>'
        : '<span style="color:#2f855a;">🟢 Ativo: lança na hora em que você salva a chamada no EdiProf; sem chamada salva, lança sozinho 2 minutos depois do início da aula; se você mudar os faltosos ou o registro depois, lança de novo</span>';

    const agora = new Date();
    const hhmm = String(agora.getHours()).padStart(2, '0') + ':' + String(agora.getMinutes()).padStart(2, '0');
    const hojeStr = getTodayString();
    const dataPainel = _painelRoboData && _painelRoboData < hojeStr ? _painelRoboData : hojeStr;
    const ehHoje = dataPainel === hojeStr;
    const tarefas = tarefasRoboSalaFuturo(dataPainel);
    const naFila = _roboDiasExtras().includes(dataPainel);
    const marca = (t, parte) => {
        const f = feitos[t.id] || {};
        if (f[parte]) return `<span title="${escapeHtmlColar(((feitosPor[t.id] || {})[parte]) ? 'Lançado pelo ' + feitosPor[t.id][parte] : '')}">✅</span> <button class="btn btn-secondary" style="padding:0 6px; font-size:11px;" title="Lançar de novo na próxima rodada" onclick="refazerRoboPainel('${t.id}','${parte}')">↺</button>`;
        const falha = falhas[t.id + ':' + parte];
        if (falha) return `<span style="color:#c53030;" title="${escapeHtmlColar(falha.motivo)}">❌</span>${typeof window.EdiProfApp.marcarFeitoRoboSalaFuturo === 'function' ? ` <button class="btn btn-secondary" style="padding:0 6px; font-size:11px;" title="Já está lançado na Sala do Futuro: o robô não faz de novo" onclick="marcarFeitoRoboPainel('${t.id}','${parte}')">✔</button>` : ''}`;
        const libera = t.libera || _somarMinutos(t.inicio, 2);
        if (!ehHoje) return '⏳';
        return (libera > hhmm && !(t.inicio <= hhmm && chamadaSalvaNoEdi(t))) ? `<span title="Lança às ${libera}, ou antes se você salvar a chamada no EdiProf">🕒</span>` : '⏳';
    };
    const origem = { dia: 'do dia', semana: 'da semana', generico: 'genérico', igual: 'registro igual do dia' };
    const linhasAulas = tarefas.map(t => `<tr>
            <td>${t.inicio}–${t.fim}</td><td>${escapeHtmlColar(t.turma)}<br><small style="color:#5f6b7f;">${escapeHtmlColar(t.disciplina)}</small></td>
            <td style="text-align:center;">${t.faltosos.length}</td><td style="text-align:center;">${marca(t, 'chamada')}</td>
            <td style="text-align:center;">${marca(t, 'registro')}<br><small style="color:#5f6b7f;">${origem[t.origemRegistro] || ''}</small></td></tr>`).join('');
    const motivos = tarefas.flatMap(t => ['chamada', 'registro'].map(p => {
        const f = falhas[t.id + ':' + p];
        return f && !(feitos[t.id] || {})[p] ? `<li>${t.inicio} ${escapeHtmlColar(t.turma)}, ${p}: ${escapeHtmlColar(f.motivo)}</li>` : '';
    })).join('');

    // Registro de operações, do mais novo para o mais velho, agrupado por dia.
    let linhas = log.filter(l => !/^FALHA /.test(l.t || ''));
    if (_painelRoboFiltro === 'falhas') linhas = linhas.filter(l => /❌|⚠️|não|Android não/i.test(l.t));
    if (_painelRoboFiltro === 'lancamentos') linhas = linhas.filter(l => /✅|Salvar|Finalizar|⏸|▶️|↺/.test(l.t));
    linhas = linhas.slice().reverse();
    let diaAtual = '';
    const htmlLog = linhas.map(l => {
        const d = diaTxt(l.em);
        const cab = d !== diaAtual ? `<div style="font-weight:bold; margin-top:8px; border-bottom:1px solid #e3e8ef;">${d}</div>` : '';
        diaAtual = d;
        const cor = /❌/.test(l.t) ? '#c53030' : /✅/.test(l.t) ? '#2f855a' : /⚠️|⏸/.test(l.t) ? '#c05621' : '#3d4759';
        return `${cab}<div style="color:${cor};"><span style="color:#8a94a6;">${hora(l.em)}</span> ${escapeHtmlColar(l.t)}</div>`;
    }).join('');

    const html = `
        <p style="margin:0 0 8px;">${situacao}</p>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:12px;">
            ${e.pausado ? `<button class="btn btn-success" onclick="pausarRoboPainel(false)">▶️ Retomar</button>`
                        : `<button class="btn btn-warning" onclick="pausarRoboPainel(true)">⏸ Pausar robô</button>`}
            <button class="btn btn-primary" onclick="rodarRoboSalaFuturoAgora(); setTimeout(renderPainelRobo, 1500);" ${e.pausado ? 'disabled' : ''}>${e.rodando ? '➕ Pôr as aulas na fila' : '🤖 Lançar agora'}</button>
            ${e.rodando && typeof window.EdiProfApp.cancelarRodadaSalaFuturo === 'function' ? `<button class="btn btn-danger" onclick="cancelarRodadaRoboPainel()" title="Para só o que está rodando agora; o robô continua ativo">⏹ Cancelar rodada</button>` : ''}
            <button class="btn btn-secondary" onclick="recomecarRoboPainel()" ${e.rodando ? 'disabled' : ''}>↺ Recomeçar hoje</button>
            <button class="btn btn-secondary" onclick="limparLogRoboPainel()">🧹 Limpar a tela</button>
        </div>
        ${_filaPedidosRoboHtml()}
        ${e.sincronizado === false ? '<p style="font-size:12px; color:#c05621; margin:0 0 8px;">⚠️ Este aparelho ainda não confere os outros. Feche e abra o EdiProf com a internet ligada.</p>' : ''}
        <div style="font-size:12px; margin:0 0 10px;">${_roboAparelhosHtml()}</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:0 0 4px;">
            <h3 style="margin:0;">Aulas de</h3>
            <input type="date" value="${dataPainel}" max="${hojeStr}" onchange="_painelRoboData=this.value; renderPainelRobo();" style="font-size:14px;">
            ${ehHoje ? '' : `<button class="btn btn-secondary" style="padding:2px 8px;" onclick="_painelRoboData=''; renderPainelRobo();">Hoje</button>`}
        </div>
        ${!ehHoje && tarefas.length ? `<div style="background:#ebf8ff; border:1px solid #90cdf4; border-radius:6px; padding:6px 10px; font-size:12px; margin:4px 0;">
            Dia anterior: o robô lança a chamada e o registro destas aulas que ainda não estão ✅ (use ↺ para lançar de novo uma que já está).
            Na chamada, se a Sala do Futuro já tiver a chamada gravada, ele não mexe.<br>
            <button class="btn btn-primary" style="margin-top:6px;" onclick="lancarDiaRoboPainel('${dataPainel}')" ${e.pausado ? 'disabled' : ''}>🤖 Lançar ${new Date(dataPainel + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} agora</button>
            ${naFila ? ' <span style="color:#2b6cb0;">Na fila do robô.</span>' : ''}</div>` : ''}
        ${tarefas.length ? `<table style="width:100%; font-size:13px;"><thead><tr><th>Horário</th><th>Turma</th><th>Faltosos</th><th>Chamada</th><th>Registro</th></tr></thead><tbody>${linhasAulas}</tbody></table>
            <p style="font-size:11px; color:#5f6b7f; margin:4px 0;">✅ lançado (↺ para lançar de novo) · ⏳ falta lançar · 🕒 ainda não é hora (lança 2 min depois do início, ou quando você salva a chamada) · ❌ deu falha (toque para ver o motivo; a próxima rodada tenta de novo; ✔ se já está lançado)</p>`
            : `<p style="font-size:13px;">${_motivoSemAulaRobo(dataPainel) ? `Sem aulas ${ehHoje ? 'hoje' : 'neste dia'}: ${escapeHtmlColar(_motivoSemAulaRobo(dataPainel))}. O robô não lança nada.` : `Sem aulas na grade ${ehHoje ? 'hoje' : 'neste dia'}.`}</p>`}
        ${motivos ? `<div style="background:#fff5f5; border:1px solid #feb2b2; border-radius:6px; padding:6px 10px; font-size:12px; margin:6px 0;"><b>Falhas</b><ul style="margin:4px 0 0 16px; padding:0;">${motivos}</ul></div>` : ''}
        <h3 style="margin:12px 0 4px;">Registro de operações</h3>
        <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; font-size:12px; margin-bottom:4px;">
            <select onchange="_painelRoboFiltro=this.value; renderPainelRobo();">
                <option value="todas" ${_painelRoboFiltro === 'todas' ? 'selected' : ''}>Todas as ações</option>
                <option value="lancamentos" ${_painelRoboFiltro === 'lancamentos' ? 'selected' : ''}>Só lançamentos e comandos</option>
                <option value="falhas" ${_painelRoboFiltro === 'falhas' ? 'selected' : ''}>Só falhas e avisos</option>
            </select>
            ${Object.keys(_roboNuvem.logs || {}).length ? `<select onchange="_painelRoboAparelho=this.value; renderPainelRobo();">
                <option value="" ${!_painelRoboAparelho ? 'selected' : ''}>Todos os aparelhos</option>
                <option value="este" ${_painelRoboAparelho === 'este' ? 'selected' : ''}>Só este (${escapeHtmlColar(e.aparelhoNome || 'este aparelho')})</option>
                ${Object.keys(_roboNuvem.logs).map(id => `<option value="${id}" ${_painelRoboAparelho === id ? 'selected' : ''}>Só ${escapeHtmlColar((aps[id] || {}).nome || 'outro aparelho')}</option>`).join('')}
            </select>` : ''}
            <label style="display:flex; gap:4px; align-items:center;"><input type="checkbox" ${_painelRoboTudo ? 'checked' : ''} onchange="_painelRoboTudo=this.checked; renderPainelRobo();"> Mostrar também o que já foi limpo</label>
        </div>
        <div class="painel-robo-log" style="max-height:40vh; overflow:auto; overscroll-behavior:contain; font-size:12px; border:1px solid #e3e8ef; border-radius:6px; padding:6px 8px;">${htmlLog || '<span style="color:#8a94a6;">Nada por aqui.</span>'}</div>
        <p style="font-size:11px; color:#5f6b7f; margin:6px 0 0;">"Limpar a tela" só esconde as linhas daqui. O registro completo fica guardado no celular por 12 meses, como pede o parecer da SEDUC (${e.totalLog || 0} linhas hoje).</p>`;
    // Atualiza a cada 5 s sem pular a rolagem: só redesenha se mudou, e devolve a posição.
    if (corpo._html === html) return;
    const caixa = corpo.closest('.modal-content');
    const topo = caixa ? caixa.scrollTop : 0;
    const logAntes = corpo.querySelector('.painel-robo-log');
    const topoLog = logAntes ? logAntes.scrollTop : 0;
    corpo.innerHTML = html;
    corpo._html = html;
    if (caixa) caixa.scrollTop = topo;
    const logDepois = corpo.querySelector('.painel-robo-log');
    if (logDepois) logDepois.scrollTop = topoLog;
}

// Pedidos na fila do robô (cadastrar atividades, ler notas, pente fino...). Ele reveza sozinho:
// chamada na frente, pente fino por último (dá passagem e continua de onde parou).
function _filaPedidosRoboHtml() {
    let pend = [];
    try { pend = JSON.parse(window.EdiProfApp.resultadosNotasSalaFuturo() || '{}').pendentes || []; } catch (x) { }
    if (!pend.length) return '';
    const nomes = { lancar: 'Cadastrar atividades', ler: 'Ler notas', media: 'Ler média', renomear: 'Acertar nomes', pente: 'Pente fino', abrir: 'Abrir tela' };
    const itens = pend.map(p => `<li>${nomes[p.tipo] || 'Pedido'}${p.tipo === 'pente' ? '' : ': ' + escapeHtmlColar([p.turma, p.disciplina].filter(Boolean).join(' '))}</li>`).join('');
    return `<div style="background:#ebf8ff; border:1px solid #90cdf4; border-radius:6px; padding:6px 10px; font-size:12px; margin:0 0 10px;"><b>Outros comandos na fila (${pend.length})</b><ul style="margin:4px 0 0 16px; padding:0;">${itens}</ul>Pode mandar mais: a chamada passa na frente e o pente fino continua de onde parou.</div>`;
}

function pausarRoboPainel(sim) {
    try { window.EdiProfApp.pausarRoboSalaFuturo(!!sim); } catch (x) { alert('Atualize o app.'); return; }
    setTimeout(renderPainelRobo, 600);
}
function lancarDiaRoboPainel(dataStr) {
    _roboAdicionarDia(dataStr);
    rodarRoboSalaFuturoAgora();
    setTimeout(renderPainelRobo, 1500);
}
function cancelarRodadaRoboPainel() {
    try { window.EdiProfApp.cancelarRodadaSalaFuturo(); } catch (x) { alert('Atualize o app.'); return; }
    setTimeout(renderPainelRobo, 800);
}
function recomecarRoboPainel() {
    if (!confirm('Recomeçar as aulas de hoje?\n\nO robô vai esquecer o que já lançou hoje e lançar tudo de novo na próxima rodada (chamada e registro).\nNa chamada, se a Sala do Futuro mostrar que já foi lançada, ele não mexe.')) return;
    try { window.EdiProfApp.recomecarRoboSalaFuturo(); window.EdiProfApp.limparLogRoboSalaFuturo(); } catch (x) { alert('Atualize o app.'); return; }
    if (confirm('Pronto. Lançar agora as aulas que já terminaram?')) rodarRoboSalaFuturoAgora();
    setTimeout(renderPainelRobo, 600);
}
function refazerRoboPainel(id, parte) {
    if (!confirm(`Lançar de novo a ${parte} desta aula na próxima rodada?`)) return;
    try { window.EdiProfApp.refazerRoboSalaFuturo(id, parte); } catch (x) { return; }
    renderPainelRobo();
}
function marcarFeitoRoboPainel(id, parte) {
    if (!confirm(`A ${parte} desta aula já está lançada na Sala do Futuro?\n\nO robô vai considerá-la feita e não tentar de novo.`)) return;
    try { window.EdiProfApp.marcarFeitoRoboSalaFuturo(id, parte); } catch (x) { return; }
    renderPainelRobo();
}
function limparLogRoboPainel() {
    try { window.EdiProfApp.limparLogRoboSalaFuturo(); } catch (x) { return; }
    renderPainelRobo();
}

function rodarRoboSalaFuturoAgora() {
    enviarTarefasRoboApp();
    try { window.EdiProfApp.rodarRoboSalaFuturo(); } catch (x) { alert('Atualize o app.'); return; }
    document.addEventListener('visibilitychange', function f() {
        if (!document.hidden) { const el = document.getElementById('roboEstadoApp'); if (el) el.innerHTML = _roboEstadoAppHtml(); document.removeEventListener('visibilitychange', f); }
    });
}

function testarLoginSalaFuturoApp() {
    try { window.EdiProfApp.abrirSalaFuturo(); } catch (x) { alert('Atualize o app para usar o teste.'); return; }
    // Ao voltar para o EdiProf, mostra o resultado.
    const atualizar = () => { const el = document.getElementById('roboTesteApp'); if (el) el.innerHTML = _roboTesteAppHtml(); };
    document.addEventListener('visibilitychange', function f() { if (!document.hidden) { atualizar(); document.removeEventListener('visibilitychange', f); } });
    setTimeout(atualizar, 3000);
}

// ============================================================================
// ROBÔ DA SALA DO FUTURO — tarefas do dia (montadas aqui, executadas pelo app Android)
// Regras combinadas com o professor (08/12/2026):
//  - Dispara quando o professor salva a chamada no Edi; sem isso, 2 min depois do INÍCIO da
//    aula (campo libera; pedido de 15/12, antes era 5 min antes do fim).
//  - Depois de lançada, se os faltosos ou o registro mudarem no Edi (ao salvar a chamada, por
//    exemplo), o app compara assinChamada/assinRegistro com o que lançou e lança de novo.
//  - Dobradinha: cada aula é uma tarefa com o seu horário; o robô marca só aquele horário.
//  - Sábado letivo e Registro igual (página Controle › Dias especiais, controle_dias.js):
//    o sábado segue a grade do dia da semana escolhido; o registro igual vale para todas as
//    aulas daquele dia (Saresp, Conselho de classe...).
//  - Chamada: na Sala do Futuro só os FALTOSOS (registro "Faltoso" vigente, Faltoso A
//    ou abaixo da presença mínima) levam falta, salvo se o professor deu presença a ele no
//    Edi naquele dia. Faltas dadas no Edi a quem não é faltoso ficam só no Edi.
//  - Registro de aula: texto do dia; senão, o da semana na mesma turma; senão, genérico.
// Os nomes saem só para o app no próprio aparelho; nada disto vai para o banco.
// ============================================================================
function _normRobo(s) { return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase(); }

function _inicioDaSemana(dataStr) {
    const d = new Date(dataStr + 'T12:00:00');
    const dia = d.getDay() || 7; // segunda = 1 ... domingo = 7
    d.setDate(d.getDate() - (dia - 1));
    return d.toISOString().slice(0, 10);
}

function _conteudoRegistroRobo(turmaId, dataStr, ordemNaSemana) {
    const igual = _registroIgualDoDia(dataStr);
    if (igual) return { texto: igual, origem: 'igual' };
    const regs = (data.registrosAula || []).filter(r => r.id_turma == turmaId && (r.conteudo || '').trim());
    const doDia = regs.find(r => r.data === dataStr);
    if (doDia) return { texto: doDia.conteudo.trim(), origem: 'dia' };
    const ini = _inicioDaSemana(dataStr);
    const fimSemana = new Date(ini + 'T12:00:00'); fimSemana.setDate(fimSemana.getDate() + 6);
    const fim = fimSemana.toISOString().slice(0, 10);
    const daSemana = regs.filter(r => r.data >= ini && r.data <= fim).sort((a, b) => (a.data < b.data ? 1 : -1))[0];
    if (daSemana) return { texto: daSemana.conteudo.trim(), origem: 'semana' };
    const genericos = ['Desenvolvimento das atividades propostas para a aula.',
        'Retomada dos conteúdos trabalhados nas aulas anteriores.',
        'Revisão dos conteúdos trabalhados, com resolução de atividades.'];
    return { texto: genericos[ordemNaSemana % genericos.length], origem: 'generico' };
}

function _faltososDaTurmaRobo(turmaId, dataStr) {
    const ativos = (data.estudantes || []).filter(e => e.id_turma == turmaId && estudanteAtivo(e));
    const vigentes = (data.registrosAdministrativos || []).filter(r => r.tipo === 'Faltoso' && !r.arquivado);
    const baixa = new Set((data.baixaFrequencia || []).map(b => String(b.id)));
    const ehFaltoso = e => baixa.has(String(e.id)) || vigentes.some(r =>
        String(r.estudanteId) === String(e.id) || (r.nomeEstudante && _normRobo(r.nomeEstudante) === _normRobo(e.nome_completo)));
    const presenteNoEdi = e => (data.presencas || []).some(p => p.id_estudante == e.id && p.data === dataStr && p.status === 'presente');
    return ativos.filter(e => ehFaltoso(e) && !presenteNoEdi(e)).map(e => e.nome_completo);
}

// Dias especiais do robô (data.controleAgenda.diasEspeciais, nuvem, sem estudante):
//   sabados: [{ data: 'AAAA-MM-DD', segue: 1..5 }]  sábado letivo com a grade de um dia da semana
//   registrosIguais: [{ data, texto }]              mesmo registro em todas as aulas do dia
function _diasEspeciaisRobo() {
    const a = (data && data.controleAgenda) || {};
    const d = a.diasEspeciais || {};
    return { sabados: Array.isArray(d.sabados) ? d.sabados : [], registrosIguais: Array.isArray(d.registrosIguais) ? d.registrosIguais : [] };
}
function _sabadoLetivoSegue(dataStr) {
    const s = _diasEspeciaisRobo().sabados.find(x => x && x.data === dataStr);
    return s ? parseInt(s.segue) || 0 : 0;
}
function _registroIgualDoDia(dataStr) {
    const r = _diasEspeciaisRobo().registrosIguais.find(x => x && x.data === dataStr && (x.texto || '').trim());
    return r ? r.texto.trim() : '';
}

// Assinatura curta (não dá para voltar ao texto): é o que o app guarda e sincroniza para saber
// se os faltosos ou o registro mudaram depois do lançamento. Nomes nunca vão para o banco.
function _assinaturaRobo(txt) {
    let h1 = 0x811c9dc5, h2 = 0x2545f491;
    for (let i = 0; i < txt.length; i++) {
        const c = txt.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
        h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function _somarMinutos(hhmm, min) {
    const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
    if (!m) return '';
    const t = (+m[1]) * 60 + (+m[2]) + min;
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

// Por que não há aula neste dia, ou '' se há. Pedido de 16/12/2026 (virada do ano): antes o robô
// olhava só a grade e o dia da semana, e nas férias tentaria lançar chamada todo dia útil.
//  - fora de todos os bimestres cadastrados: férias, recesso de julho, virada do ano;
//  - nenhum bimestre do ano da data: os bimestres do ano novo ainda não foram cadastrados;
//  - feriado nacional, regional conhecido ou cadastrado pela gestão (feriados.js).
// Sem bimestre nenhum cadastrado não dá para saber o calendário: segue só a grade, como antes.
function _motivoSemAulaRobo(dataStr) {
    const configs = (data.configBimestres || []).filter(c => c && c.inicio && c.fim);
    if (configs.length && !configs.some(c => dataStr >= c.inicio && dataStr <= c.fim)) {
        const ano = dataStr.slice(0, 4);
        const temDoAno = configs.some(c => c.inicio.slice(0, 4) === ano || c.fim.slice(0, 4) === ano);
        return temDoAno ? 'fora dos bimestres (férias ou recesso)' : `os bimestres de ${ano} ainda não foram cadastrados`;
    }
    if (typeof CalendarioEscolar !== 'undefined') {
        const ctx = CalendarioEscolar.montarContextoCalendario({
            configBimestres: configs, feriadosEscolares: data.feriadosEscolares || [],
            uf: data.escolaUF || '', cidade: data.escolaCidade || ''
        });
        if (CalendarioEscolar.ehFeriado(dataStr, ctx)) {
            const nome = CalendarioEscolar.nomeFeriado(dataStr, ctx);
            return 'feriado' + (nome ? ` (${nome})` : '');
        }
    }
    return '';
}

// Lista de tarefas de um dia: uma por aula (bloco da grade) de turma regular do professor.
function tarefasRoboSalaFuturo(dataStr) {
    dataStr = dataStr || getTodayString();
    const d = new Date(dataStr + 'T12:00:00');
    let diaSemana = d.getDay();
    if (diaSemana === 6) diaSemana = _sabadoLetivoSegue(dataStr);
    if (diaSemana === 0 || diaSemana === 6) return [];
    const grade = data.schoolGrade || data.gradeHoraria || [];
    const excecao = (data.schoolExceptions || data.gradeHorariaExcecoes || []).find(e => e.data === dataStr);
    // Dia com aula marcada à mão (exceção de grade com aulas ou sábado letivo) vale mesmo em feriado.
    const marcadoAMao = (excecao && (excecao.blocos || []).length) || d.getDay() === 6;
    if (!marcadoAMao && _motivoSemAulaRobo(dataStr)) return [];
    const blocos = (excecao ? (excecao.blocos || []) : grade.filter(g => g.diaSemana == diaSemana))
        .slice().sort((a, b) => (a.inicio || '').localeCompare(b.inicio || ''));
    const minhas = data.horariosAulas || [];
    const configs = (data.configBimestres || []).filter(c => c && c.inicio && c.fim);
    const bim = (configs.find(c => dataStr >= c.inicio && dataStr <= c.fim) || {}).bim || 0;
    const tarefas = [];
    const ordem = {};
    blocos.forEach(b => {
        const aula = minhas.find(a => a.id_bloco == b.id && a.tipo === 'aula');
        if (!aula) return;
        const turma = (data.turmas || []).find(t => String(t.id) === String(aula.id_turma));
        if (!turma || turma.tipo === 'eletiva' || turmaEstaArquivada(turma)) return;
        ordem[turma.id] = (ordem[turma.id] || 0);
        const ordemSemana = (data.registrosAula || []).filter(r => r.id_turma == turma.id && r.data >= _inicioDaSemana(dataStr) && r.data < dataStr).length + ordem[turma.id]++;
        const reg = _conteudoRegistroRobo(turma.id, dataStr, ordemSemana);
        const faltosos = _faltososDaTurmaRobo(turma.id, dataStr);
        tarefas.push({
            id: `${dataStr}_${b.id}_${turma.id}`,
            data: dataStr, inicio: b.inicio, fim: b.fim, bimestre: bim,
            libera: _somarMinutos(b.inicio, 2), // lança 2 min depois do início da aula
            turmaId: String(turma.id), turma: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '',
            faltosos,
            registro: reg.texto, origemRegistro: reg.origem,
            // Para relançar só quando mudar. Registro genérico não conta (o texto pode variar sozinho).
            assinChamada: _assinaturaRobo('c|' + faltosos.map(_normRobo).sort().join('|')),
            assinRegistro: reg.origem === 'generico' ? '' : _assinaturaRobo('r|' + reg.texto.trim())
        });
    });
    return tarefas;
}

// Dias anteriores que o professor mandou lançar pelo painel (pedido de 09/12): ficam na fila
// por 3 dias junto com as aulas de hoje; o que já foi lançado o app pula sozinho.
function _roboDiasExtras() {
    let l = [];
    try { l = JSON.parse(localStorage.getItem('robo_dias_extras') || '[]'); } catch (x) { }
    const agora = Date.now();
    const hoje = getTodayString();
    l = l.filter(x => x && x.data && x.data < hoje && agora - (x.em || 0) < 3 * 86400000);
    return [...new Set(l.map(x => x.data))];
}
function _roboAdicionarDia(dataStr) {
    let l = [];
    try { l = JSON.parse(localStorage.getItem('robo_dias_extras') || '[]'); } catch (x) { }
    l = l.filter(x => x && x.data !== dataStr).concat([{ data: dataStr, em: Date.now() }]);
    localStorage.setItem('robo_dias_extras', JSON.stringify(l.slice(-40)));
}

// Manda ao app as tarefas de hoje (o app agenda cada uma para 2 min depois do início). Roda ao abrir
// o EdiProf e a cada 10 minutos, para pegar chamadas feitas depois.
function enviarTarefasRoboApp() {
    if (!window.EdiProfApp || typeof window.EdiProfApp.agendarRoboSalaFuturo !== 'function') return;
    if (!(currentUser && currentUser.roboSalaFuturo === true) || !data) return;
    let tarefas = tarefasRoboSalaFuturo();
    _roboDiasExtras().forEach(d => { tarefas = tarefas.concat(tarefasRoboSalaFuturo(d)); });
    try { window.EdiProfApp.agendarRoboSalaFuturo(JSON.stringify(tarefas)); } catch (e) { console.warn('Robô: tarefas não enviadas', e); }
    configurarSyncRoboApp();
}
setInterval(enviarTarefasRoboApp, 10 * 60 * 1000);
setTimeout(enviarTarefasRoboApp, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(enviarTarefasRoboApp, 1500); });

// Modo mapear: o app guarda cada tela mapeada numa fila; ao voltar para o EdiProf, ela vai
// para system/robo_mapa_<hora> (só estrutura da página; nomes, e-mails e RA já saem
// mascarados pelo app) e entra no índice system/robo_mapas_sala_futuro.
let _enviandoMapasSF = false;
async function enviarMapasSalaFuturo() {
    if (_enviandoMapasSF || !window.EdiProfApp || typeof window.EdiProfApp.mapasSalaFuturo !== 'function') return;
    if (!(currentUser && currentUser.roboSalaFuturo === true) || typeof db === 'undefined' || !db) return;
    let fila = [];
    try { fila = JSON.parse(window.EdiProfApp.mapasSalaFuturo() || '[]'); } catch (x) { return; }
    if (!fila.length) return;
    _enviandoMapasSF = true;
    const enviados = [];
    try {
        for (const m of fila) {
            const id = 'robo_mapa_' + m.mapeadoEm;
            await db.collection('system').doc(id).set({
                mapa: JSON.stringify(m), url: m.url || '', titulo: m.titulo || '',
                mapeadoEm: m.mapeadoEm, versao: 1
            });
            await db.collection('system').doc('robo_mapas_sala_futuro').set({
                itens: firebase.firestore.FieldValue.arrayUnion({ id, url: (m.url || '').slice(0, 150), titulo: (m.titulo || '').slice(0, 80), mapeadoEm: m.mapeadoEm })
            }, { merge: true });
            enviados.push(m.mapeadoEm);
        }
    } catch (e) {
        console.warn('Mapas da Sala do Futuro: envio falhou', e);
    } finally {
        if (enviados.length) {
            try { window.EdiProfApp.confirmarMapasSalaFuturo(JSON.stringify(enviados)); } catch (x) { }
            alert(`🗺️ ${enviados.length} tela(s) da Sala do Futuro mapeada(s) e guardada(s) no EdiProf.`);
        }
        _enviandoMapasSF = false;
    }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(enviarMapasSalaFuturo, 800); });
setInterval(enviarMapasSalaFuturo, 60000);

// Registro do robô na nuvem (pedido do professor, 08/12): o app guarda o registro de cada ação
// e os retratos de tela (diagnóstico) tirados quando o robô erra ou empaca; o EdiProf manda
// as últimas 400 linhas e os retratos para system/robo_log_<uid>, para o suporte ler e corrigir.
// Não leva nome de estudante (o robô não registra nomes; o retrato pula cartões e tabela).
let _ultimoLogRoboEnviado = '';
async function enviarLogRoboNuvem() {
    if (!window.EdiProfApp || typeof window.EdiProfApp.logRoboSalaFuturo !== 'function') return;
    if (!(currentUser && currentUser.roboSalaFuturo === true && currentUser.uid) || typeof db === 'undefined' || !db) return;
    if (typeof window.EdiProfApp.sincronizarRobo === 'function' && _infoSyncRobo().configurado) { try { window.EdiProfApp.sincronizarRobo(); } catch (x) { } return; }
    let linhas = [], diags = [];
    try { linhas = JSON.parse(window.EdiProfApp.logRoboSalaFuturo(true) || '[]'); } catch (x) { return; }
    try { if (typeof window.EdiProfApp.diagnosticosRoboSalaFuturo === 'function') diags = JSON.parse(window.EdiProfApp.diagnosticosRoboSalaFuturo() || '[]'); } catch (x) { }
    const ultimas = linhas.slice(-400);
    const marca = ultimas.length + ':' + (ultimas.length ? ultimas[ultimas.length - 1].em : 0) + ':' + diags.length + ':' + (diags.length ? diags[diags.length - 1].em : 0);
    if (marca === _ultimoLogRoboEnviado) return;
    const hora = ms => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    try {
        await db.collection('system').doc('robo_log_' + currentUser.uid).set({
            em: Date.now(),
            linhas: ultimas.map(l => hora(l.em) + '  ' + l.t).join('\n'),
            diagnosticos: diags.map(d => '=== ' + hora(d.em) + '\n' + d.t).join('\n\n').slice(-200000)
        });
        _ultimoLogRoboEnviado = marca;
    } catch (e) { console.warn('Registro do robô: envio falhou', e); }
}
setInterval(enviarLogRoboNuvem, 60000);
setTimeout(enviarLogRoboNuvem, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(enviarLogRoboNuvem, 3000); });

function avisoExeRobo() {
    setTimeout(() => alert('Quando o download terminar, abra o arquivo EdiProf-Setup.exe. Ele instala e abre sozinho (sem perguntas).\n\n' +
        'Se o Windows mostrar "O Windows protegeu o computador": clique em "Mais informações" e depois em "Executar assim mesmo".\n' +
        'Se o navegador disser que o arquivo "não é baixado com frequência": clique nos três pontinhos do download e em "Manter".\n\n' +
        'Depois, no app, entre em Meu Perfil › Robô › Abrir a Sala do Futuro no app e faça o login do gov.br uma vez.'), 500);
}

function avisoApkRobo() {
    setTimeout(() => alert('Quando o download terminar, toque no arquivo profsis3-debug.apk.\n\n' +
        'Se o Android bloquear: toque em Configurações na mensagem e ligue "Permitir desta fonte" para o Chrome, depois volte e toque em Instalar.\n' +
        'Se o Play Protect avisar, toque em "Instalar mesmo assim".\n\n' +
        'Depois, abra o app EdiProf (o ícone novo) e entre em Meu Perfil › Robô › 📱 Testar login no app.'), 500);
}

// Lista da turma como a SED mostra (nome e situação): será alimentada pelo app na etapa 4.
// Cria quem falta, atualiza a situação e marca quem saiu; quem sai e está ativo em outra turma
// regular do professor vira Remanejado. Sem RA, nascimento ou e-mail.
async function atualizarListaTurmaRobo(d) {
    if (!d || !Array.isArray(d.alunos) || !d.alunos.length || typeof aplicarArquivoImportMassa !== 'function') return;
    const alvo = normalizarNomeImportMassa(d.turma);
    const regulares = turmasDoAnoAtivo().filter(t => t.tipo !== 'eletiva');
    const turma = regulares.find(t => normalizarNomeImportMassa(t.nomeSED || t.nome) === alvo)
        || regulares.find(t => alvo.indexOf(normalizarNomeImportMassa(t.nome)) !== -1);
    if (!turma) { avisoRobo(`Lista da SED: não achei a turma "${d.turma}" no EdiProf.`); return; }
    // Mesma turma física (várias disciplinas com o mesmo masterId): todas recebem a lista.
    const fisica = t => String(t.masterId || t.id);
    const doGrupo = regulares.filter(t => fisica(t) === fisica(turma));
    const idsGrupo = new Set(doGrupo.map(t => String(t.id)));
    const alunos = d.alunos.map(a => {
        const lido = statusDaSituacaoImportMassa(a.situacao || '');
        return { nome: a.nome, chave: normalizarNomeImportMassa(a.nome), status: lido.status, situacaoBruta: a.situacao || '' };
    });
    if (!data.estudantes) data.estudantes = [];
    // Ativo em OUTRA turma regular sua (fora deste grupo e fora das eletivas).
    const idsRegulares = new Set(regulares.map(t => String(t.id)));
    const ativoFora = chave => data.estudantes.find(e => idsRegulares.has(String(e.id_turma)) && !idsGrupo.has(String(e.id_turma))
        && (!e.status || e.status === 'Ativo') && normalizarNomeImportMassa(e.nome_completo) === chave);
    const novoId = criarGeradorIdImportMassa(data.estudantes);
    const tot = { criados: 0, alterados: 0, sumiram: 0, remanejados: 0 };
    doGrupo.forEach((t, n) => {
        const r = aplicarArquivoImportMassa(data.estudantes, t.id, alunos, novoId, { marcarAusentes: true });
        if (n === 0) { tot.criados = r.criados.length; tot.alterados = r.alterados.length; tot.sumiram = r.sumiram.length; }
        else if (!tot.criados && !tot.alterados && !tot.sumiram) { tot.alterados = r.criados.length + r.alterados.length + r.sumiram.length; }
        // Saiu daqui e está ativo em outra turma sua: remanejamento, não transferência.
        r.sumiram.forEach(x => {
            if (!ativoFora(x.chave)) return;
            const e = data.estudantes.find(y => y.id_turma == t.id && normalizarNomeImportMassa(y.nome_completo) === x.chave && y.status === 'Transferido');
            if (e) { definirStatusEstudante(e, 'Remanejado'); if (n === 0) tot.remanejados++; }
        });
        // Entrou aqui vindo de outra turma sua: a de origem fica "Remanejado".
        r.criados.filter(x => x.status === 'Ativo').forEach(x => {
            const origem = ativoFora(normalizarNomeImportMassa(x.nome));
            if (origem) { definirStatusEstudante(origem, 'Remanejado'); if (n === 0) tot.remanejados++; }
        });
    });
    if (!tot.criados && !tot.alterados && !tot.sumiram) return;
    await persistirDados();
    if (typeof renderEstudantes === 'function') { try { renderEstudantes(); } catch (e) { } }
    avisoRobo(`Lista de ${turma.nome} atualizada pela SED: ${tot.criados} novo(s), ${tot.alterados} com situação nova, ` +
        `${tot.sumiram} saíram${tot.remanejados ? `, ${tot.remanejados} remanejamento(s)` : ''}.`);
}

function avisoRobo(texto) {
    const t = document.createElement('div');
    t.style.cssText = 'position:fixed; right:16px; bottom:16px; z-index:100002; max-width:360px; background:#2f855a; color:#fff; padding:10px 14px; border-radius:6px; font-size:13px; box-shadow:0 4px 12px rgba(0,0,0,.2);';
    t.textContent = '🤖 ' + texto;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 9000);
}

function validarDataChamada(diasPermitidos) {
    const input = document.getElementById('chamadaData');
    if(!input) return;
    
    const diaSemana = new Date(input.value + 'T12:00:00').getDay(); // 0=Dom, 1=Seg...
    const btn = document.getElementById('btnSalvarChamada');
    const aviso = document.getElementById('avisoChamada');
    
    // Verifica se o dia selecionado está fora da grade de horários configurada
    const foraDaGrade = diasPermitidos.length > 0 && !diasPermitidos.includes(diaSemana);
    
    // O botão agora fica sempre habilitado para permitir a chamada em qualquer dia
    btn.disabled = false;
    
    if (foraDaGrade) {
        aviso.style.display = 'block';
        aviso.style.color = '#2563c9'; // Azul informativo em vez de vermelho de erro
        aviso.innerHTML = 'ℹ️ Não há aula prevista na grade para este dia da semana, mas o registro de chamada está liberado.';
    } else {
        aviso.style.display = 'none';
    }
}

async function salvarChamadaManual() {
    const dataChamada = document.getElementById('chamadaData').value;
    const checks = document.querySelectorAll('.presenca-check');
    const registroAulaConteudo = document.getElementById('chamadaRegistroAula').value;
    
    if (!data.presencas) data.presencas = [];

    // Faltosos vigentes (gestão): um faltoso PRESENTE precisa gravar um registro 'presente' explícito,
    // senão a regra de falta padrão (quem não tem registro no dia conta como ausente) volta a
    // considerá-lo ausente nos relatórios.
    const norm = (s) => s ? s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase() : "";
    const faltososVigentes = (data.registrosAdministrativos || []).filter(r => r.tipo === 'Faltoso' && !r.arquivado);
    const ehFaltosoVigente = (estId) => faltososVigentes.some(r => {
        if (String(r.estudanteId) === String(estId)) return true;
        if (!r.nomeEstudante) return false;
        const est = (data.estudantes || []).find(e => e.id == estId);
        return est && norm(est.nome_completo) === norm(r.nomeEstudante);
    });
    // Baixa frequência (<50% no ano) também entra na regra de falta padrão, então um presente
    // precisa gravar 'presente' explícito - mesma razão do faltoso vigente.
    const baixaFreqIds = new Set((data.baixaFrequencia || []).map(b => String(b.id)));
    const deveGravarPresente = (estId) => ehFaltosoVigente(estId) || baixaFreqIds.has(String(estId));

    checks.forEach(chk => {
        const estId = parseInt(chk.getAttribute('data-id'));
        const presente = chk.checked;

        // Remove anterior se houver
        data.presencas = data.presencas.filter(p => !(p.id_estudante == estId && p.data == dataChamada));

        if (!presente) { // Salva apenas faltas para economizar espaço ou conforme lógica
            data.presencas.push({
                id: novoId(),
                id_estudante: estId,
                data: dataChamada,
                status: 'falta'
            });
        } else if (deveGravarPresente(estId)) {
            // Presente E elegível a falta automática (faltoso ou <50%): grava 'presente' explícito
            // para a regra padrão não contá-lo como ausente.
            data.presencas.push({
                id: novoId(),
                id_estudante: estId,
                data: dataChamada,
                status: 'presente'
            });
        }
    });
    
    // Salva o Registro da Aula
    if (registroAulaConteudo.trim() !== '') {
        if (!data.registrosAula) data.registrosAula = [];
        const idxRegistro = data.registrosAula.findIndex(r => r.id_turma == turmaAtual && r.data == dataChamada);
        if (idxRegistro !== -1) {
            data.registrosAula[idxRegistro].conteudo = registroAulaConteudo;
        } else {
            data.registrosAula.push({
                id: novoId(),
                id_turma: turmaAtual,
                data: dataChamada,
                conteudo: registroAulaConteudo
            });
        }
    } else {
        // Remove localmente se a caixa de texto foi apagada
        if (data.registrosAula) {
             data.registrosAula = data.registrosAula.filter(r => !(r.id_turma == turmaAtual && r.data == dataChamada));
        }
    }

    await persistirDados();

    // Robô da Sala do Futuro (app Android): a chamada salva no Edi libera o lançamento desta
    // turma na hora, em segundo plano, sem esperar o fim da aula.
    if (window.EdiProfApp && typeof window.EdiProfApp.liberarRoboSalaFuturo === 'function' && currentUser && currentUser.roboSalaFuturo === true) {
        try { enviarTarefasRoboApp(); window.EdiProfApp.liberarRoboSalaFuturo(dataChamada, String(turmaAtual)); } catch (e) { console.warn('Robô: não liberou', e); }
    }

    // As faltas chegam aos colegas e à Busca Ativa da gestão pelo recorte cifrado do
    // professor no ambiente da escola (listaescola.js). O antigo `shared_attendance`
    // guardava a frequência em claro e deixou de ser gravado; ainda é LIDO, para os
    // dias registrados antes desta mudança.
    let compartilhou = null;
    if (typeof publicarContribuicaoProfessor === 'function') {
        try { compartilhou = await publicarContribuicaoProfessor(data); }
        catch (e) { compartilhou = { estado: 'erro' }; }
    }
    const chegou = !compartilhou || ['ok', 'igual', 'sem-vinculo', 'nao-e-professor', 'sem-escola'].indexOf(compartilhou.estado) !== -1;
    alert(chegou
        ? 'Chamada salva e compartilhada com a escola!'
        : 'Chamada salva. O compartilhamento com a escola não foi feito agora (' + compartilhou.estado + ') e será tentado de novo no próximo salvamento.');
    if (typeof limparCacheContribuicoes === 'function') limparCacheContribuicoes();
    renderChamada(); // Atualiza para refletir contagens
}

async function renderRelatorioMensalFaltas() {
    const today = new Date();
    const mesInput = document.getElementById('relFaltaMes');
    const anoInput = document.getElementById('relFaltaAno');
    
    const mesAtual = mesInput ? parseInt(mesInput.value) : today.getMonth();
    const anoAtual = anoInput ? parseInt(anoInput.value) : today.getFullYear();

    const container = document.getElementById('tabChamada');
    container.innerHTML = '<div class="card"><p>Carregando relatório e dados compartilhados do mês...</p></div>';

    const daysInMonth = new Date(anoAtual, mesAtual + 1, 0).getDate();
    // Só os dias úteis entram na tabela, então só eles são buscados na nuvem.
    const datasUteis = [];
    for (let d = 1; d <= daysInMonth; d++) {
        const dw = new Date(anoAtual, mesAtual, d).getDay();
        if (dw !== 0 && dw !== 6) datasUteis.push(`${anoAtual}-${String(mesAtual + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }

    // Antes eram ~31 buscas na nuvem UMA DEPOIS DA OUTRA (cada dia esperava o anterior), e era
    // isso que travava a abertura. Agora a lista de usuários e todos os dias vão juntos, de uma vez.
    let allUsers = [];
    let allSharedAbsences = {};
    const online = typeof db !== 'undefined' && db;
    await Promise.all([
        online ? getData('system', 'users_list').then(u => { if (u && u.list) allUsers = u.list; }).catch(() => {}) : null,
        (online && currentUser && currentUser.schoolId) ? getFaltasCompartilhadasDoPeriodo(datasUteis).then(m => { allSharedAbsences = m; }) : null
    ]);
    const nomeCurtoProf = {};
    allUsers.forEach(u => { if (u && u.id != null) nomeCurtoProf[String(u.id)] = String(u.nome || '').split(' ')[0] || 'Desconhecido'; });

    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e)).sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    const presencas = data.presencas || [];

    const diasUteis = datasUteis.map(ds => parseInt(ds.slice(8), 10)); // Apenas dias úteis (Seg-Sex)

    const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

    const html = `
        <button class="btn btn-secondary" style="margin-bottom:15px;" onclick="renderChamada()">← Voltar para Chamada Diária</button>
        <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;">
                <h3>Relatório Mensal de Faltas</h3>
                <button class="btn btn-primary btn-sm" onclick="window.print()">🖨️ Imprimir</button>
            </div>
            <div class="form-row" style="background:#f6f8fb; padding:10px; border-radius:8px; margin-bottom:15px;">
                <label>Mês: <select id="relFaltaMes" onchange="renderRelatorioMensalFaltas()">${meses.map((m, i) => `<option value="${i}" ${i === mesAtual ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
                <label>Ano: <input type="number" id="relFaltaAno" value="${anoAtual}" onchange="renderRelatorioMensalFaltas()" style="width:80px;"></label>
            </div>
            <div style="overflow-x:auto;">
                <table style="font-size: 12px; border-collapse: collapse; width: 100%; min-width: 800px;">
                    <thead>
                        <tr>
                            <th style="text-align:left; min-width: 200px; position:sticky; left:0; background:#fff; z-index:10; border-bottom:2px solid #cdd5e1;">Estudante</th>
                            ${diasUteis.map(d => `<th style="text-align:center; width: 25px; padding: 2px; border-bottom:2px solid #cdd5e1;"><button class="btn btn-sm btn-outline-secondary" onclick="verFaltasDoDia(${d}, ${mesAtual}, ${anoAtual})" style="padding:2px 5px; font-size:10px; min-width:25px; cursor:pointer;" title="Ver lista de faltas">${d}</button></th>`).join('')}
                            <th style="text-align:center; border-bottom:2px solid #cdd5e1;">Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${estudantes.map(e => {
                            let totalFaltas = 0;
                            const cols = diasUteis.map(d => {
                                const dataStr = `${anoAtual}-${String(mesAtual+1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                                
                                const sharedAbsencesOnDay = allSharedAbsences[dataStr] || {};
                                const reporters = sharedAbsencesOnDay[e.id] || [];
                                const reporterCount = reporters.length;

                                // [MODIFICADO] Mapeia os IDs dos professores que registraram falta para seus nomes.
                                const reporterNames = reporters.map(reporterId => nomeCurtoProf[String(reporterId)] || 'Desconhecido').join(', '); // só o primeiro nome

                                let cellContent = '<span style="color: #e3e8ef;">•</span>';
                                let cellStyle = '';
                                let cellTitle = '';
                                
                                // [CORREÇÃO] Lógica unificada para exibir faltas, baseada na fonte de dados da nuvem (reporters).
                                const iAmAReporter = reporters.includes(currentUser.id) || reporters.includes(String(currentUser.id));

                                if (iAmAReporter) {
                                    // Se eu registrei, mostra 'F' e conta no meu total.
                                    totalFaltas++;
                                    cellContent = 'F';
                                    cellStyle = 'background: #fed7d7; color: #c53030; font-weight: bold;';
                                    cellTitle = `Você registrou. Total de ${reporterCount} registro(s) por: ${reporterNames}`;
                                } else if (reporterCount > 0) {
                                    // Se não registrei, mas outros sim, mostra '!' ou '1'.
                                    cellContent = reporterCount >= 2 ? '!' : '1';
                                    cellStyle = `background: ${reporterCount >= 2 ? '#fff5f5' : '#fffaf0'}; color: ${reporterCount >= 2 ? '#c53030' : '#d69e2e'}; font-weight: bold; cursor: help;`;
                                    cellTitle = `${reporterCount} falta(s) registrada(s) por: ${reporterNames}`;
                                    
                                    // Para o gestor, o total de faltas do aluno considera qualquer registro.
                                    if (currentViewMode === 'gestor') {
                                        totalFaltas++;
                                    }
                                }

                                return `<td style="text-align:center; border: 1px solid #e3e8ef; padding: 4px; ${cellStyle}" title="${cellTitle}">${cellContent}</td>`;
                            }).join('');
                            return `<tr><td style="position:sticky; left:0; background:#fff; border-bottom: 1px solid #e3e8ef; font-weight:bold; padding: 8px;">${getAeePrefix(e)}${e.nome_completo}</td>${cols}<td style="text-align:center; font-weight:bold; color: ${totalFaltas > 0 ? '#e53e3e' : '#1c2536'}; border-bottom: 1px solid #e3e8ef;">${totalFaltas}</td></tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
    container.innerHTML = html;
}

function verFaltasDoDia(dia, mes, ano) {
    const dataStr = `${ano}-${String(mes+1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
    const dataFormatada = `${String(dia).padStart(2, '0')}/${String(mes+1).padStart(2, '0')}/${ano}`;
    
    // Filtra estudantes da turma atual
    const estudantesTurma = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e));
    
    // Busca quem faltou neste dia
    const faltosos = estudantesTurma.filter(e => {
        return (data.presencas || []).some(p => p.id_estudante == e.id && p.data == dataStr && p.status == 'falta');
    });

    const listaNomes = faltosos.map(e => e.nome_completo).sort();
    const textoCopia = `Faltas dia ${dataFormatada}:\n${listaNomes.join('\n')}`;

    const html = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px; border-bottom:1px solid #e3e8ef; padding-bottom:10px;">
            <h3 style="margin:0;">Faltas em ${dataFormatada}</h3>
            <div>
                <button class="btn btn-secondary" onclick="copiarTextoFaltas('${encodeURIComponent(textoCopia)}')" title="Copiar Lista">📋</button>
                <button class="btn btn-secondary" onclick="closeModal('modalDetalheFaltasDia')" title="Fechar" style="margin-left:5px;">✖</button>
            </div>
        </div>
        <div style="max-height:300px; overflow-y:auto;">
            ${listaNomes.length > 0 
                ? `<ul style="padding-left:20px;">${listaNomes.map(nome => `<li>${nome}</li>`).join('')}</ul>` 
                : '<p class="empty-state">Nenhuma falta registrada neste dia.</p>'}
        </div>
        <div style="margin-top:10px; font-size:12px; color:#5f6b7f; text-align:right;">Total: ${listaNomes.length}</div>
    `;

    document.getElementById('conteudoDetalheFaltasDia').innerHTML = html;
    showModal('modalDetalheFaltasDia');
}

function copiarTextoFaltas(textoEncoded) {
    const texto = decodeURIComponent(textoEncoded);
    navigator.clipboard.writeText(texto).then(() => alert('Lista copiada para a área de transferência!'));
}

// --- OCORRÊNCIAS ---
let tempOcorrenciaIds = []; // Variável temporária para armazenar seleção
let ocorrenciaEmEdicaoId = null; // Controle de estado para edição
let currentTurmaOcorrenciaTab = 'disciplinares'; // 'disciplinares' ou 'rapidas'
let currentTurmaOcorrenciaFiltro = 'pendente'; // 'pendente', 'confirmada' ou 'todas'

async function renderOcorrencias() {
    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    const isCoord = (turma && currentUser && currentUser.turmaCoordenacao == turma.masterId);
    
    const todasOcorrencias = (data.ocorrencias || []).filter(o => 
        o.id_turma == turmaAtual || (isCoord && o.id_turma == turma.masterId)
    ).sort((a, b) => new Date(b.data) - new Date(a.data));
    
    // Separa por tipo para os contadores das abas
    const disciplinares = todasOcorrencias.filter(o => o.tipo !== 'rapida');
    const rapidas = todasOcorrencias.filter(o => o.tipo === 'rapida');

    // Filtra disciplinares pelo status selecionado no filtro
    const disciplinaresFiltradas = disciplinares.filter(o => {
        if (currentTurmaOcorrenciaFiltro === 'todas') return true;
        const status = o.status || 'pendente';
        return status === currentTurmaOcorrenciaFiltro;
    });

    const listaExibir = currentTurmaOcorrenciaTab === 'disciplinares' ? disciplinaresFiltradas : rapidas;

    // Um aluno só uma vez: o mesmo id repetido na turma é o mesmo registro (sobra de
    // junção entre aparelhos), nunca duas pessoas. Homônimos têm ids diferentes e ficam.
    const todosEstudantes = estudantesSemRepetirId((data.estudantes || []).filter(e => e.id_turma == turmaAtual));
    
    const estudantesAtivos = todosEstudantes
        .filter(estudanteAtivo)
        .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    
    // Buscar opções de ocorrência rápida
    let opcoesRapidas = [];
    if (currentViewMode === 'gestor') {
        opcoesRapidas = data.opcoesOcorrenciaRapida || [];
    } else if (currentUser.schoolId) {
        // Professor busca da escola
        try {
            const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
            const gestorData = await getData('app_data', key);
            if (gestorData && gestorData.opcoesOcorrenciaRapida) {
                opcoesRapidas = gestorData.opcoesOcorrenciaRapida;
            }
        } catch(e) { console.log('Erro ao buscar opções rápidas'); }
    }

    // Filtra estudantes disponíveis e selecionados
    const escolhido = (e) => tempOcorrenciaIds.some(id => String(id) === String(e.id));
    const disponiveis = estudantesAtivos.filter(e => !escolhido(e));
    const selecionados = todosEstudantes.filter(escolhido);

    // Preserva o texto digitado caso haja re-renderização
    const textoAtual = document.getElementById('novaOcorrenciaTexto') ? document.getElementById('novaOcorrenciaTexto').value : '';
    const todayStr = getTodayString();

    const html = `
        <!-- OCORRÊNCIA RÁPIDA -->
        ${opcoesRapidas.length > 0 ? `
        <div class="card" style="margin-bottom: 20px; border: 1px solid #d3e2fa; background: #edf3fd;">
            <h3 style="color: #1b4488; margin-top:0;">⚡ Registro Rápido</h3>
            <div class="form-row" style="align-items: flex-end;">
                <label style="flex-grow:1;">Estudante:
                    <select id="selEstudanteRapido">
                        <option value="">Selecione...</option>
                        ${estudantesAtivos.map(e => `<option value="${e.id}">${isEstudanteFalta(e.id, todayStr) ? '(F) ' : ''}${e.nome_completo}</option>`).join('')}
                    </select>
                </label>
                <label style="flex-grow:1;">Ocorrência:
                    <select id="selOpcaoRapida">
                        <option value="">Selecione...</option>
                        ${opcoesRapidas.map(op => `<option value="${op}">${op}</option>`).join('')}
                    </select>
                </label>
                <button class="btn btn-info" onclick="salvarOcorrenciaRapida()">Registrar</button>
            </div>
        </div>
        ` : ''}

        <div class="card" style="margin-bottom: 20px; border: 1px solid #e3e8ef;">
            <h3>Nova Ocorrência</h3>
            
            <div style="margin-bottom: 10px;">
                <label style="font-weight:bold; display:block; margin-bottom:5px;">Adicionar Estudante:</label>
                <div style="display:flex; gap:5px;">
                    <select id="selEstudanteOcorrencia" style="flex-grow:1;">
                        <option value="">Selecione...</option>
                        ${disponiveis.map(e => `<option value="${e.id}">${isEstudanteFalta(e.id, todayStr) ? '(F) ' : ''}${e.nome_completo}</option>`).join('')}
                    </select>
                    <button class="btn btn-secondary" onclick="adicionarEstudanteOcorrencia()">Adicionar</button>
                </div>
            </div>

            <div style="margin-bottom: 10px;">
                <label style="font-weight:bold; display:block; margin-bottom:5px;">Estudantes Envolvidos:</label>
                <div style="background: #f6f8fb; padding: 10px; border-radius: 4px; border: 1px solid #e3e8ef; min-height: 40px;">
                    ${selecionados.length > 0 ? selecionados.map(e => `
                        <div style="display:inline-block; background:white; padding:2px 8px; border-radius:12px; border:1px solid #cdd5e1; margin-right:5px; margin-bottom:5px; font-size:12px;">
                            ${isEstudanteFalta(e.id, todayStr) ? '<strong style="color:#e53e3e;">F</strong> ' : ''}${e.nome_completo} <span style="cursor:pointer; color:red; font-weight:bold; margin-left:5px;" onclick="removerEstudanteOcorrencia('${e.id}')">×</span>
                        </div>
                    `).join('') : '<span style="color:#7a869a; font-size:12px;">Nenhum estudante selecionado.</span>'}
                </div>
            </div>

            <textarea id="novaOcorrenciaTexto" placeholder="Descreva a ocorrência..." rows="3" style="width:100%; margin-bottom:10px;">${textoAtual}</textarea>
            
            <div style="margin-bottom: 15px; background: #fffaf0; padding: 10px; border: 1px solid #e3e8ef; border-radius: 5px;">
                <label style="font-weight:bold; display:block; margin-bottom:5px; font-size:14px;">Classificação (Obrigatório):</label>
                <div style="display:flex; gap:20px;">
                    <label style="cursor:pointer; display:flex; align-items:center; gap:5px;">
                        <input type="radio" name="tipoOcorrencia" value="rapida" id="radioTipoRapida"> 
                        <span>📝 Registro (Informativo)</span>
                    </label>
                    <label style="cursor:pointer; display:flex; align-items:center; gap:5px;">
                        <input type="radio" name="tipoOcorrencia" value="disciplinar" id="radioTipoDisciplinar"> 
                        <span>⚠️ Atenção da Gestão</span>
                    </label>
                </div>
            </div>

            <div style="display:flex; gap:10px;">
                <button class="btn ${ocorrenciaEmEdicaoId ? 'btn-success' : 'btn-primary'}" onclick="salvarOcorrencia()">
                    ${ocorrenciaEmEdicaoId ? '💾 Salvar Alterações' : 'Registrar Ocorrência'}
                </button>
                ${ocorrenciaEmEdicaoId ? `<button class="btn btn-secondary" onclick="cancelarEdicaoOcorrencia()">Cancelar Edição</button>` : ''}
            </div>
        </div>

        <div style="margin-top: 30px;">
            <div style="margin-bottom: 20px; border-bottom: 1px solid #e3e8ef; display: flex; gap: 5px;">
                <button class="btn btn-sm ${currentTurmaOcorrenciaTab === 'disciplinares' ? 'btn-primary' : 'btn-secondary'}" 
                        style="border-radius: 8px 8px 0 0; padding: 10px 20px; border-bottom: none; font-weight: bold;"
                        onclick="currentTurmaOcorrenciaTab='disciplinares'; renderOcorrencias()">
                    ⚠️ Disciplinares (${disciplinares.length})
                </button>
                <button class="btn btn-sm ${currentTurmaOcorrenciaTab === 'rapidas' ? 'btn-primary' : 'btn-secondary'}" 
                        style="border-radius: 8px 8px 0 0; padding: 10px 20px; border-bottom: none; font-weight: bold;"
                        onclick="currentTurmaOcorrenciaTab='rapidas'; renderOcorrencias()">
                    ⚡ Registros Rápidos (${rapidas.length})
                </button>
            </div>

            ${currentTurmaOcorrenciaTab === 'disciplinares' ? `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 15px;">
                    <h3 style="margin:0; font-size:18px;">📋 Histórico Disciplinar</h3>
                    <div style="background: #eef2f7; padding: 5px 12px; border-radius: 20px; display: flex; align-items: center; gap: 10px;">
                        <span style="font-size: 11px; font-weight: bold; color: #3d4759; text-transform: uppercase;">Filtro:</span>
                        <label style="font-size: 12px; cursor:pointer; display:flex; align-items:center; gap:4px;">
                            <input type="radio" name="filtroTurmaOco" value="pendente" onclick="currentTurmaOcorrenciaFiltro='pendente'; renderOcorrencias()" ${currentTurmaOcorrenciaFiltro === 'pendente' ? 'checked' : ''}> Pendentes
                        </label>
                        <label style="font-size: 12px; cursor:pointer; display:flex; align-items:center; gap:4px;">
                            <input type="radio" name="filtroTurmaOco" value="confirmada" onclick="currentTurmaOcorrenciaFiltro='confirmada'; renderOcorrencias()" ${currentTurmaOcorrenciaFiltro === 'confirmada' ? 'checked' : ''}> Confirmadas
                        </label>
                        <label style="font-size: 12px; cursor:pointer; display:flex; align-items:center; gap:4px;">
                            <input type="radio" name="filtroTurmaOco" value="todas" onclick="currentTurmaOcorrenciaFiltro='todas'; renderOcorrencias()" ${currentTurmaOcorrenciaFiltro === 'todas' ? 'checked' : ''}> Todas
                        </label>
                    </div>
                </div>
            ` : `<h3 style="margin-bottom:15px; font-size:18px;">⚡ Histórico de Registros Rápidos</h3>`}

            <div id="listaOcorrenciasTurma">
                ${listaExibir.map(o => {
                    const nomes = (o.ids_estudantes || []).map(id => {
                        const est = todosEstudantes.find(e => e.id == id);
                        return est ? (getAeePrefix(est) + est.nome_completo) : 'Excluído';
                    }).join(', ');
                    
                    const isRapida = o.tipo === 'rapida';
                    const status = o.status || 'pendente';
                    // Estilos baseados no tipo e status
                    const cardStyle = isRapida ? 'background:#edf3fd; border-left:4px solid #2563c9;' : (status === 'pendente' ? 'background:#fff5f5; border-left:4px solid #e53e3e;' : 'background:#f0fff4; border-left:4px solid #38a169;');
                    const statusLabel = !isRapida ? `<span class="badge ${status === 'pendente' ? 'badge-warning' : 'badge-success'}" style="font-size:10px; margin-left:10px; padding: 2px 8px; border-radius: 10px;">${status === 'pendente' ? '⏳ Pendente' : '✅ Confirmada'}</span>` : '';

                    return `
                    <div class="card" style="${cardStyle} margin-bottom:12px; padding:15px; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                            <div>
                                <small style="font-weight:bold; color:#5f6b7f; text-transform: uppercase; font-size: 10px;">📅 ${formatDate(o.data)} ${isRapida ? '• REGISTRO RÁPIDO' : ''} ${o.autor ? ` • PROF: ${o.autor}` : ''}</small>
                                ${statusLabel}
                            </div>
                            <div class="no-print">
                                <button class="btn btn-sm btn-secondary" onclick="editarOcorrencia(${o.id})" title="Editar" style="padding: 2px 6px;">✏️</button>
                                <button class="btn btn-sm btn-secondary" onclick="imprimirOcorrencia('${o.id}')" title="Imprimir" style="padding: 2px 6px;">🖨️</button>
                                <button class="btn btn-sm btn-secondary" onclick="baixarPdfOcorrencia('${o.id}', this)" title="Baixar PDF" style="padding: 2px 6px;">📄</button>
                                <button class="btn btn-sm btn-danger" onclick="removerOcorrencia(${o.id})" title="Excluir" style="padding: 2px 6px;">🗑️</button>
                            </div>
                        </div>
                        <p style="margin: 10px 0; font-size: 13px; color: #1c2536;"><strong>Envolvidos:</strong> ${nomes || 'Nenhum selecionado'}</p>
                        <div style="background:rgba(255,255,255,0.6); padding:12px; border-radius:6px; font-size:14px; color:#3d4759; white-space:pre-wrap; border:1px solid rgba(0,0,0,0.05); line-height: 1.4;">${o.relato}</div>
                        
                        ${o.devolutiva ? `
                            <div style="margin-top:12px; padding:12px; background:#fff; border:1px solid #c6f6d5; border-radius:6px; font-size:13px; color:#276749; box-shadow: inset 0 1px 2px rgba(0,0,0,0.02);">
                                <strong style="display:flex; align-items:center; gap:5px;"><span style="font-size:16px;">✅</span> Devolutiva da Gestão:</strong>
                                <div style="margin-top:5px; white-space:pre-wrap;">${o.devolutiva}</div>
                            </div>
                        ` : ''}
                    </div>
                `}).join('')}
                ${listaExibir.length === 0 ? `<p class="empty-state" style="padding: 40px;">Nenhum registro encontrado nesta categoria.</p>` : ''}
            </div>
        </div>
    `;
    document.getElementById('tabOcorrencias').innerHTML = html;

    // Restaura foco se havia texto
    if(textoAtual) {
        const txt = document.getElementById('novaOcorrenciaTexto');
        if(txt) {
            txt.focus();
            txt.setSelectionRange(txt.value.length, txt.value.length);
        }
    }
}

// --- SISTEMA DE RECUPERAÇÃO AVANÇADA (VARREDURA POR IDENTIFICADORES) ---
async function abrirPainelRecuperacaoAvancada() {
    closeModal('modalPerfilUsuario');
    
    // Coleta todos os IDs possíveis do usuário para a varredura
    const uidsParaTestar = [...new Set([currentUser.uid, currentUser.id, String(currentUser.id)])].filter(x => x);
    
    const html = `
        <div id="modalRecuperacaoAvancada" class="modal active">
            <div class="modal-content" style="max-width: 500px;">
                <div class="modal-header">
                    <h2>🔍 Busca Avançada de Backups</h2>
                    <button class="close-btn" onclick="this.closest('.modal').remove()">×</button>
                </div>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:15px;">Vasculhando o banco de dados por arquivos vinculados aos seus identificadores antigos e novos...</p>
                <div id="statusBuscaBackups" style="padding:15px; text-align:center; background:#f6f8fb; border-radius:8px; margin-bottom:15px;">
                    <p id="msgStatusBusca">Iniciando varredura...</p>
                </div>
                <div id="resultadoBuscaBackups" style="max-height: 300px; overflow-y:auto; display:none; border: 1px solid #e3e8ef; border-radius:8px;"></div>
                <div style="margin-top:20px; display:flex; gap:10px;">
                    <button class="btn btn-secondary" style="flex:1;" onclick="this.closest('.modal').remove()">Fechar</button>
                    <button class="btn btn-info" style="flex:1;" onclick="pedirIDAntigoBusca()">Outro ID...</button>
                </div>
            </div>
        </div>
    `;
    
    const oldModal = document.getElementById('modalRecuperacaoAvancada');
    if (oldModal) oldModal.remove();
    document.body.insertAdjacentHTML('beforeend', html);
    
    const resDiv = document.getElementById('resultadoBuscaBackups');
    const statusMsg = document.getElementById('msgStatusBusca');
    
    let encontrados = [];

    for (const id of uidsParaTestar) {
        statusMsg.textContent = `Buscando rastros do ID: ${id}...`;
        
        // 1. Tenta pelo índice oficial primeiro
        try {
            const index = await getData('app_data', `backup_index_${id}`);
            if (index && index.slots) {
                index.slots.forEach(s => encontrados.push({...s, ownerId: id}));
            }
        } catch(e) {}
        
        // 2. Varredura de Força Bruta em todos os slots (ignora o índice)
        for (let i = 1; i <= BACKUP_MAX_DIAS; i++) {
            try {
                const bKey = `backup_${id}_slot_${i}`;
                const bData = await getData('app_data', bKey);
                if (bData && bData.turmas && bData.turmas.length > 0) {
                    const jaTem = encontrados.some(e => e.ownerId == id && e.id == i);
                    if (!jaTem) {
                        encontrados.push({
                            id: i, ownerId: id, timestamp: Date.now(), 
                            label: `Rastro recuperado no Slot ${i} (${bData.turmas.length} turmas)`
                        });
                    }
                }
            } catch(e) {}
        }
    }

    if (encontrados.length > 0) {
        statusMsg.innerHTML = `<span style="color:green; font-weight:bold;">✅ Localizamos ${encontrados.length} arquivos possíveis!</span>`;
        resDiv.style.display = 'block';
        resDiv.innerHTML = encontrados.map(b => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; border-bottom:1px solid #eef2f7; background:white;">
                <div>
                    <div style="font-size:12px; font-weight:bold; color:#1c2536;">${b.label}</div>
                    <div style="font-size:10px; color:#5f6b7f;">ID: ${b.ownerId}</div>
                </div>
                <button class="btn btn-sm btn-info" onclick="mesclarBackupNuvem(${b.id}, 'Recuperação', '${b.ownerId}')">🧩 Mesclar</button>
            </div>
        `).join('');
    } else {
        statusMsg.innerHTML = `<span style="color:#e53e3e; font-weight:bold;">❌ Nenhum backup localizado. Tente o botão "Outro ID".</span>`;
    }
}

function pedirIDAntigoBusca() {
    const idManual = prompt("Se você usava o sistema antes da migração, pode ter um ID numérico antigo. Digite-o se souber:");
    if (idManual) {
        const original = currentUser;
        currentUser = { ...currentUser, id: idManual, uid: idManual };
        abrirPainelRecuperacaoAvancada().then(() => currentUser = original);
    }
}

// Lista sem o mesmo id duas vezes (fica o primeiro).
function estudantesSemRepetirId(lista) {
    const vistos = new Set();
    return (lista || []).filter(e => {
        if (!e || e.id == null) return true;
        const k = String(e.id);
        if (vistos.has(k)) return false;
        vistos.add(k);
        return true;
    });
}

// O id do estudante como está no cadastro (o valor do <select> é sempre texto, e o
// parseInt antigo estragava id que não fosse número inteiro).
function idEstudanteDoSelect(valor) {
    if (valor === '' || valor == null) return null;
    const est = (data.estudantes || []).find(e => String(e.id) === String(valor));
    return est ? est.id : null;
}

function adicionarEstudanteOcorrencia() {
    const sel = document.getElementById('selEstudanteOcorrencia');
    const id = idEstudanteDoSelect(sel.value);
    if (id != null) {
        if (!tempOcorrenciaIds.some(x => String(x) === String(id))) tempOcorrenciaIds.push(id);
        renderOcorrencias();
    }
}

function removerEstudanteOcorrencia(id) {
    tempOcorrenciaIds = tempOcorrenciaIds.filter(x => String(x) !== String(id));
    renderOcorrencias();
}

function editarOcorrencia(id) {
    const o = data.ocorrencias.find(x => x.id == id);
    if (!o) return;

    // Carrega dados no estado e no formulário
    ocorrenciaEmEdicaoId = id;
    tempOcorrenciaIds = [...(o.ids_estudantes || [])];
    document.getElementById('novaOcorrenciaTexto').value = o.relato;

    // Marca o radio button correto
    if (o.tipo === 'rapida') {
        document.getElementById('radioTipoRapida').checked = true;
    } else {
        document.getElementById('radioTipoDisciplinar').checked = true;
    }

    renderOcorrencias(); // Re-renderiza para mostrar os alunos selecionados e mudar o botão
    document.getElementById('novaOcorrenciaTexto').focus();
}

function cancelarEdicaoOcorrencia() {
    ocorrenciaEmEdicaoId = null;
    tempOcorrenciaIds = [];
    document.getElementById('novaOcorrenciaTexto').value = '';
    // Limpa radios
    const radios = document.getElementsByName('tipoOcorrencia');
    radios.forEach(r => r.checked = false);
    renderOcorrencias();
}

async function salvarOcorrenciaRapida() {
    const idEstudante = document.getElementById('selEstudanteRapido').value;
    const opcao = document.getElementById('selOpcaoRapida').value;

    if (!idEstudante || !opcao) return alert('Selecione o estudante e a ocorrência.');

    // Reutiliza a lógica de salvamento, mas com tipo 'rapida'
    // Passamos o ID do estudante como array para manter compatibilidade
    await registrarOcorrenciaNoBanco({
        ids: [idEstudanteDoSelect(idEstudante)],
        texto: opcao,
        tipo: 'rapida'
    });
    
    alert('Registro rápido salvo!');
    renderOcorrencias();
}

async function salvarOcorrencia() {
    const texto = document.getElementById('novaOcorrenciaTexto').value;
    const ids = tempOcorrenciaIds;

    const tipoEl = document.querySelector('input[name="tipoOcorrencia"]:checked');
    if (!tipoEl) return alert('Selecione a classificação: "Registro" ou "Atenção da Gestão".');
    const tipo = tipoEl.value;

    if (!texto) return alert('Descreva a ocorrência.');
    
    await registrarOcorrenciaNoBanco({
        ids: ids,
        texto: texto,
        tipo: tipo,
        idToUpdate: ocorrenciaEmEdicaoId // Passa o ID se for edição
    });
    
    // Limpa estado
    tempOcorrenciaIds = [];
    ocorrenciaEmEdicaoId = null;
    document.getElementById('novaOcorrenciaTexto').value = '';
    renderOcorrencias();
}

// Função auxiliar para centralizar o salvamento
function anoLetivoDaOcorrenciaEditada(idToUpdate) {
    const antiga = idToUpdate ? (data.ocorrencias || []).find(o => o.id == idToUpdate) : null;
    if (antiga && antiga.anoLetivo) return antiga.anoLetivo;
    if (antiga && /^\d{4}-/.test(String(antiga.data || ''))) return parseInt(String(antiga.data).slice(0, 4), 10);
    return anoLetivoDeHoje();
}

async function registrarOcorrenciaNoBanco({ ids, texto, tipo, idToUpdate = null }) {
    // Identifica a turma correta para o contexto (Local vs Gestão)
    const turmaObj = (data.turmas || []).find(t => t.id == turmaAtual);
    const idTurmaGestao = (turmaObj && turmaObj.masterId) ? turmaObj.masterId : turmaAtual;
    const nomeTurmaCompleto = turmaObj ? `${turmaObj.nome} - ${turmaObj.disciplina || ''}` : 'Turma Desconhecida';
    const disciplina = turmaObj ? turmaObj.disciplina : '';

    const novaOcorrencia = {
        id: idToUpdate || Date.now(), // Usa ID existente ou cria novo
        id_turma: turmaAtual,
        data: getTodayString(),
        relato: texto,
        ids_estudantes: ids,
        autor: currentUser.nome,
        status: tipo === 'rapida' ? 'registrada' : 'pendente', // Rápidas não ficam pendentes
        tipo: tipo, // 'rapida' ou 'disciplinar'
        turma_snapshot: nomeTurmaCompleto, // Salva o nome como está agora
        disciplina: disciplina,
        // Editar não muda o ano da ocorrência: fica o que ela já tinha.
        anoLetivo: anoLetivoDaOcorrenciaEditada(idToUpdate)
    };

    if (!data.ocorrencias) data.ocorrencias = [];
    
    if (idToUpdate) {
        // Atualiza existente
        const idx = data.ocorrencias.findIndex(o => o.id == idToUpdate);
        if (idx !== -1) data.ocorrencias[idx] = novaOcorrencia;
    } else {
        // Cria nova
        data.ocorrencias.push(novaOcorrencia);
    }

    await persistirDados();

    // Chega à gestão pelo recorte cifrado do professor no ambiente da escola
    // (listaescola.js). Publica agora, sem esperar o intervalo de persistirDados:
    // quem registra uma ocorrência espera que a gestão já a veja.
    if (currentViewMode !== 'gestor' && typeof publicarContribuicaoProfessor === 'function') {
        publicarContribuicaoProfessor(data).then(r => {
            if (['ok', 'igual', 'sem-vinculo', 'nao-e-professor', 'sem-escola'].indexOf(r.estado) === -1) {
                console.warn('[Ocorrência] Não chegou à gestão agora (' + r.estado + '); vai no próximo salvamento.');
            }
        }).catch(e => console.warn('[Ocorrência] Publicação para a gestão falhou:', e));
    }

    // Conta isenta / antes do corte: o espelho antigo, em claro, no documento da gestão.
    if (currentViewMode !== 'gestor' && currentUser.schoolId
        && (typeof podeEnviarDadoPessoal !== 'function' || podeEnviarDadoPessoal())) {
        try {
            const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
            const gestorData = await getData('app_data', key);
            
            if (gestorData) {
                if (!gestorData.ocorrencias) gestorData.ocorrencias = [];
                
                // Verifica se já existe lá para atualizar ou adicionar
                const idxGestor = gestorData.ocorrencias.findIndex(o => o.id == novaOcorrencia.id);
                const ocorrenciaGestor = { ...novaOcorrencia, id_turma: idTurmaGestao };

                if (idxGestor !== -1) {
                    gestorData.ocorrencias[idxGestor] = ocorrenciaGestor;
                } else {
                    gestorData.ocorrencias.push(ocorrenciaGestor);
                }
                
                await saveData('app_data', key, gestorData);
            }
        } catch (e) {
            console.error('Erro ao sincronizar ocorrência:', e);
        }
    }
}

function removerOcorrencia(id) {
    if (confirm('Apagar?')) {
        data.ocorrencias = data.ocorrencias.filter(o => o.id != id);
        persistirDados();
        renderOcorrencias();
    }
}

// --- DOCUMENTO DA OCORRÊNCIA (imprimir e baixar PDF; o painel da gestão usa o mesmo) ---

// Os envolvidos, um por id. O mesmo aluno existe uma vez em CADA turma do professor ligada à
// mesma turma da gestão (mesmo id); procurar em todos os estudantes trazia o nome repetido
// na impressão. Fica o da turma da ocorrência quando existir.
function estudantesDaOcorrencia(o) {
    const vistos = new Set();
    const lista = [];
    (o && o.ids_estudantes || []).forEach(id => {
        const k = String(id);
        if (vistos.has(k)) return;
        vistos.add(k);
        const candidatos = (data.estudantes || []).filter(e => String(e.id) === k);
        const est = candidatos.find(e => o.id_turma != null && e.id_turma == o.id_turma)
                 || candidatos.find(e => typeof turmaAtual !== 'undefined' && e.id_turma == turmaAtual)
                 || candidatos[0];
        lista.push(est || { id: id, nome_completo: 'Excluído', excluido: true });
    });
    return lista;
}

function escHtmlOcorrencia(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function disciplinaDaOcorrencia(o) {
    if (o.disciplina) return o.disciplina;
    const turma = (data.turmas || []).find(t => t.id == o.id_turma);
    if (turma && turma.disciplina) return turma.disciplina;
    const snap = String(o.turma_snapshot || '');
    const i = snap.lastIndexOf(' - ');
    return i !== -1 ? snap.slice(i + 3).trim() : '';
}

// Nome do arquivo: primeiro nome dos envolvidos, data e disciplina.
// Ex.: "Ocorrência - Ana, Bruno - 10-11-2026 - Matemática" (o .pdf tira os acentos).
function tituloArquivoOcorrencia(o) {
    const primeiros = [];
    estudantesDaOcorrencia(o).filter(e => !e.excluido).forEach(e => {
        const p = String(e.nome_completo || '').trim().split(/\s+/)[0];
        if (!p) return;
        const bonito = p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
        if (primeiros.indexOf(bonito) === -1) primeiros.push(bonito);
    });
    let nomes = primeiros.join(', ');
    if (primeiros.length > 4) nomes = primeiros.slice(0, 3).join(', ') + ' e mais ' + (primeiros.length - 3);
    const dataTxt = String(formatDate(o.data) || '').replace(/\//g, '-');
    return ['Ocorrência', nomes, dataTxt, disciplinaDaOcorrencia(o)].filter(Boolean).join(' - ');
}

// Página completa da ocorrência. `autorPadrao`: o que aparece quando ela não tem autor.
function htmlDocumentoOcorrencia(o, autorPadrao) {
    const nomes = estudantesDaOcorrencia(o).map(e => escHtmlOcorrencia(e.nome_completo)).join(', ');
    const devolutivaHtml = o.devolutiva ? `
        <hr>
        <h3>Devolutiva da Gestão:</h3>
        <p style="white-space: pre-wrap; background: #f0fff4; padding: 15px; border: 1px solid #c6f6d5; color: #2f855a; border-radius: 5px;">${escHtmlOcorrencia(o.devolutiva)}</p>
    ` : '';
    return `<!DOCTYPE html><html style="background:#fff;"><head><meta charset="utf-8"><title>${escHtmlOcorrencia(tituloArquivoOcorrencia(o))}</title></head><body style="margin:0; background:#fff;">
        <div style="font-family: Arial, sans-serif; padding: 40px; color:#000;">
            <h1 style="text-align: center;">Registro de Ocorrência</h1>
            <hr>
            <p><strong>Data:</strong> ${formatDate(o.data)}</p>
            <p><strong>Professor/Autor:</strong> ${escHtmlOcorrencia(o.autor || autorPadrao)}</p>
            <p><strong>Turma/Disciplina:</strong> ${escHtmlOcorrencia(o.turma_snapshot || 'Turma Desconhecida')}</p>
            <p><strong>Estudantes Envolvidos:</strong> ${nomes || '-'}</p>
            <p><strong>Status:</strong> ${o.status ? escHtmlOcorrencia(o.status.toUpperCase()) : 'PENDENTE'}</p>
            <hr>
            <h3>Relato:</h3>
            <p style="white-space: pre-wrap; background: #f9f9f9; padding: 15px; border: 1px solid #cdd5e1; border-radius: 5px;">${escHtmlOcorrencia(o.relato)}</p>
            ${devolutivaHtml}
            <div style="display: flex; justify-content: space-between; margin-top: 90px;">
                <div style="border-top: 1px solid #000; width: 40%; text-align: center; padding-top: 5px;">Assinatura do Responsável</div>
                <div style="border-top: 1px solid #000; width: 40%; text-align: center; padding-top: 5px;">Assinatura da Coordenação</div>
            </div>
        </div>
    </body></html>`;
}

function imprimirDocumentoOcorrencia(o, autorPadrao) {
    const janela = window.open('', '', 'width=800,height=600');
    if (!janela) return alert('O navegador bloqueou a janela de impressão. Libere as janelas (pop-ups) deste site e tente de novo.');
    janela.document.write(htmlDocumentoOcorrencia(o, autorPadrao).replace('</body>', '<script>window.print();<\/script></body>'));
    janela.document.close();
}

async function baixarPdfDocumentoOcorrencia(o, autorPadrao, botao) {
    const textoBotao = botao ? botao.textContent : '';
    if (botao) { botao.disabled = true; botao.textContent = '⏳'; }
    try {
        await baixarPdfDocumentoEstagiario(htmlDocumentoOcorrencia(o, autorPadrao));
    } catch (e) {
        console.error('[Ocorrência] PDF:', e);
        alert((e && e.message) || 'Não consegui gerar o PDF. Tente o botão de imprimir e escolha "Salvar como PDF".');
    } finally {
        if (botao) { botao.disabled = false; botao.textContent = textoBotao; }
    }
}

function imprimirOcorrencia(id) {
    const o = (data.ocorrencias || []).find(x => x.id == id);
    if (o) imprimirDocumentoOcorrencia(o, 'Professor Desconhecido');
}

function baixarPdfOcorrencia(id, botao) {
    const o = (data.ocorrencias || []).find(x => x.id == id);
    if (o) return baixarPdfDocumentoOcorrencia(o, 'Professor Desconhecido', botao);
}

// --- ATRASOS ---
function renderAtrasos() {
    const todosEstudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual);
    const estudantesAtivos = todosEstudantes
        .filter(estudanteAtivo)
        .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    
    // Filtro de Meses
    const currentYear = new Date().getFullYear();
    const mesInicio = document.getElementById('filtroAtrasoMesInicio') ? parseInt(document.getElementById('filtroAtrasoMesInicio').value) : 0;
    const mesFim = document.getElementById('filtroAtrasoMesFim') ? parseInt(document.getElementById('filtroAtrasoMesFim').value) : 11;

    let atrasos = (data.atrasos || []).filter(a => a.id_turma == turmaAtual && estudanteAtivoPorId(a.id_estudante));
    atrasos = atrasos.filter(a => {
        const d = new Date(a.data + 'T12:00:00');
        return d.getMonth() >= mesInicio && d.getMonth() <= mesFim && d.getFullYear() === currentYear;
    });

    // Agrupamento por Estudante
    const agrupado = {};
    atrasos.forEach(a => {
        if (!agrupado[a.id_estudante]) agrupado[a.id_estudante] = [];
        agrupado[a.id_estudante].push(a);
    });

    // Ordenação dos IDs pelo nome do estudante
    const idsOrdenados = Object.keys(agrupado).sort((a, b) => {
        const estA = todosEstudantes.find(e => e.id == a)?.nome_completo || '';
        const estB = todosEstudantes.find(e => e.id == b)?.nome_completo || '';
        return estA.localeCompare(estB);
    });

    const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    const todayStr = getTodayString();
    
    const html = `
        <div class="card" style="background: #fffaf0; margin-bottom: 20px;">
            <h3>Registrar Atraso</h3>
            <div class="form-row" style="align-items: flex-end;">
                <label style="flex-grow:1;">Estudante:
                    <select id="atrasoEstudante">
                        <option value="">Selecione...</option>
                        ${estudantesAtivos.map(e => `<option value="${e.id}">${isEstudanteFalta(e.id, todayStr) ? '(F) ' : ''}${e.nome_completo}</option>`).join('')}
                    </select>
                </label>
                <button class="btn btn-warning" onclick="salvarAtraso()">Registrar</button>
            </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px; flex-wrap:wrap; gap:10px;">
            <h3 style="margin:0;">Histórico de Atrasos</h3>
            <div style="display: flex; gap: 10px; align-items: center; font-size:13px; flex-wrap:wrap;">
                <label>De: <select id="filtroAtrasoMesInicio" onchange="renderAtrasos()">${meses.map((m, i) => `<option value="${i}" ${i === mesInicio ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
                <label>Até: <select id="filtroAtrasoMesFim" onchange="renderAtrasos()">${meses.map((m, i) => `<option value="${i}" ${i === mesFim ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
            </div>
        </div>

        <table>
            <thead>
                <tr>
                    <th style="width:250px;">Estudante</th>
                    <th>Datas de Atraso</th>
                    <th style="text-align:center; width:60px;">Total</th>
                    <th style="text-align:center; width:80px;">Ações</th>
                </tr>
            </thead>
            <tbody>
                ${idsOrdenados.length > 0 ? idsOrdenados.map(estId => {
                    const est = todosEstudantes.find(e => e.id == estId);
                    const lista = agrupado[estId].sort((a,b) => b.data.localeCompare(a.data));
                    
                    const tagsHtml = lista.map(a => `
                        <span style="display:inline-flex; align-items:center; background:#eef2f7; border:1px solid #cdd5e1; padding:2px 8px; border-radius:12px; font-size:11px; margin:2px; color:#3d4759;">
                            ${formatDate(a.data)}
                            <span onclick="removerAtraso(${a.id})" style="margin-left:6px; cursor:pointer; color:#e53e3e; font-weight:bold; font-size:14px; line-height:1;" title="Remover este registro">×</span>
                        </span>
                    `).join('');

                    return `
                        <tr>
                            <td>${getAeePrefix(est)}<strong>${est ? est.nome_completo : 'Excluído'}</strong></td>
                            <td><div style="display:flex; flex-wrap:wrap;">${tagsHtml}</div></td>
                            <td style="text-align:center; font-weight:bold; font-size:14px; color:#d69e2e;">${lista.length}</td>
                            <td style="text-align:center;">
                                <button class="btn btn-sm btn-primary" style="padding:2px 8px; font-size:11px;" onclick="gerarOcorrenciaAtraso(${estId})" title="Gerar ocorrência de atrasos">⚠️ Gerar</button>
                            </td>
                        </tr>
                    `;
                }).join('') : '<tr><td colspan="4" style="text-align:center; color:#999; padding:20px;">Nenhum atraso registrado neste período.</td></tr>'}
            </tbody>
        </table>
    `;
    document.getElementById('tabAtrasos').innerHTML = html;
}

function salvarAtraso() {
    const estudanteId = document.getElementById('atrasoEstudante').value;
    
    if (!estudanteId) return alert('Selecione um estudante.');
    
    if (!data.atrasos) data.atrasos = [];
    data.atrasos.push({
        id: Date.now(),
        id_turma: turmaAtual,
        id_estudante: parseInt(estudanteId),
        data: getTodayString()
    });
    persistirDados();
    renderAtrasos();
}

function removerAtraso(id) {
    if (confirm('Remover este registro de atraso?')) {
        data.atrasos = data.atrasos.filter(a => a.id != id);
        persistirDados();
        renderAtrasos();
    }
}

async function gerarOcorrenciaAtraso(estudanteId) {
    const estudante = (data.estudantes || []).find(e => e.id == estudanteId);
    if (!estudante) return;
    
    const currentYear = new Date().getFullYear();
    const mesInicio = document.getElementById('filtroAtrasoMesInicio') ? parseInt(document.getElementById('filtroAtrasoMesInicio').value) : 0;
    const mesFim = document.getElementById('filtroAtrasoMesFim') ? parseInt(document.getElementById('filtroAtrasoMesFim').value) : 11;

    let atrasos = (data.atrasos || []).filter(a => a.id_turma == turmaAtual && a.id_estudante == estudanteId);
    atrasos = atrasos.filter(a => {
        const d = new Date(a.data + 'T12:00:00');
        return d.getMonth() >= mesInicio && d.getMonth() <= mesFim && d.getFullYear() === currentYear;
    }).sort((a,b) => a.data.localeCompare(b.data));

    if (atrasos.length === 0) return alert('Nenhum atraso para gerar ocorrência neste período.');

    const datasStr = atrasos.map(a => formatDate(a.data)).join(', ');
    const relato = `Estudante apresentou ${atrasos.length} atraso(s) nas seguintes datas: ${datasStr}.\n\nSolicitamos o comparecimento do responsável à escola para ciência e providências.`;
    
    if (!confirm(`Deseja gerar a seguinte ocorrência disciplinar para ${estudante.nome_completo}?\n\n"${relato}"`)) return;

    await registrarOcorrenciaNoBanco({
        ids: [estudanteId],
        texto: relato,
        tipo: 'disciplinar'
    });
    
    alert('Ocorrência de atraso gerada com sucesso!');
}

// --- SELETOR DE CARDS DO "MATERIAL DIGITAL" (qual aula do currículo foi dada) ---
// Catálogo compartilhado entre turmas/professores da mesma escola com a mesma disciplina+série
// (coleção Firestore shared_material_digital - ver processarAtualizacaoMaterialDigitalExtensao acima).
// Usado no Estagiário IA (revisão do Plano de Aula).
const LIMITE_CARDS_MATERIAL_DIGITAL = 2;

// Cache em memória (válido pela sessão) pra não bater no Firestore a cada re-render da aba Chamada -
// chave é schoolId+serieChave, já que essa é a granularidade da query (a comparação de disciplina por
// semelhança acontece em cima do resultado já cacheado).
const materialDigitalCacheCompartilhado = new Map();

// Busca o catálogo compartilhado da escola pra uma disciplina+série (a turma do professor só serve pra
// derivar esses dois valores - o catálogo em si não é mais amarrado a nenhum id_turma). Acha o cluster
// certo por semelhança de disciplina (disciplinasSaoSemelhantes) e devolve os cards já achatados e
// deduplicados por título (o mesmo card aparece em várias sessões/abas do catálogo extraído, só muda o
// id/horario/aba de uma sessão pra outra - pro professor escolher, só o título importa). Retorna [] se
// não houver catálogo pra essa combinação ou se estiver offline.
async function obterCardsCatalogoCompartilhado(disciplina, nomeTurmaOuSerie) {
    if (typeof db === 'undefined' || !db || !currentUser || !currentUser.schoolId || !disciplina) return [];

    const serieChave = extrairSerieChaveMaterialDigital(nomeTurmaOuSerie);
    const chaveCache = currentUser.schoolId + '|' + serieChave;

    try {
        let candidatosData = materialDigitalCacheCompartilhado.get(chaveCache);
        if (!candidatosData) {
            const snap = await db.collection('shared_material_digital')
                .where('schoolId', '==', currentUser.schoolId)
                .where('serieChave', '==', serieChave)
                .get();
            candidatosData = snap.docs.map(d => d.data());
            // Só cacheia quando ACHOU algo. Um array vazio é "truthy", então cachear [] deixava o
            // catálogo preso em vazio: se a página foi aberta antes do catálogo ser preenchido, os cards
            // extraídos depois nunca apareciam sem recarregar a página. Sem cachear o vazio, a próxima
            // abertura re-consulta o Firestore e já mostra o que foi extraído.
            if (candidatosData.length > 0) materialDigitalCacheCompartilhado.set(chaveCache, candidatosData);
        }

        const cluster = candidatosData.find(d => disciplinasSaoSemelhantes(disciplina, d.disciplinaOriginal));
        if (!cluster) return [];

        // Dedup por título. O mesmo card aparece em várias sessões/abas do catálogo; consolidamos os
        // metadados entre as ocorrências pra não perder informação de uma captura pra outra:
        // - temTarefa: se QUALQUER sessão marcou "aula com tarefa", o card mostra o marcador (antes,
        //   ficava só a 1ª ocorrência, que podia ter vindo sem o marcador e escondia o aviso de tarefa);
        // - bimestre: completa a partir de outra ocorrência se a 1ª estava sem.
        const cardsPorTitulo = new Map();
        (cluster.sessoes || []).forEach(sessao => {
            (sessao.cards || []).forEach(card => {
                const chaveTitulo = normalizarTextoComparacaoMaterialDigital(card.titulo);
                if (!chaveTitulo) return;
                const existente = cardsPorTitulo.get(chaveTitulo);
                if (!existente) {
                    cardsPorTitulo.set(chaveTitulo, Object.assign({}, card));
                } else {
                    if (card.temTarefa) existente.temTarefa = true;
                    if ((existente.bimestre == null || existente.bimestre === '') && card.bimestre != null && card.bimestre !== '') existente.bimestre = card.bimestre;
                }
            });
        });
        return Array.from(cardsPorTitulo.values());
    } catch (e) {
        console.warn('[Material Digital] Erro ao buscar catálogo compartilhado:', e);
        return [];
    }
}

// Gera o HTML do seletor (grid de cards/checkboxes, sem agrupamento por sessão - ver dedup acima).
// Retorna string vazia quando não há catálogo pra essa disciplina/série - assim a seção simplesmente
// não aparece pras disciplinas sem Material Digital.
function renderizarSeletorCardsMaterialDigitalDeLista(cards, selecionadosAtuais, containerId) {
    if (!cards || cards.length === 0) return '';

    const idsSelecionados = new Set((selecionadosAtuais || []).map(c => c.id));

    // Classifica os cards por BIMESTRE (salvo em cada card). Grupos 1..4 e, ao
    // final, "Sem bimestre definido" pros cards ainda sem essa marcação. A mesma função é usada na
    // aba Chamada da turma e na pré-visualização do Plano de Aula (Estagiário), então os dois passam
    // a exibir as aulas agrupadas por bimestre.
    const grupos = new Map(); // chave: 1|2|3|4 ou 'sem'
    cards.forEach(card => {
        const n = (card.bimestre != null && card.bimestre !== '') ? parseInt(card.bimestre, 10) : NaN;
        const chave = (!isNaN(n) && n >= 1 && n <= 4) ? n : 'sem';
        if (!grupos.has(chave)) grupos.set(chave, []);
        grupos.get(chave).push(card);
    });
    const ordemGrupos = [1, 2, 3, 4, 'sem'].filter(k => grupos.has(k));

    const renderCard = (card) => {
        const checked = idsSelecionados.has(card.id) ? 'checked' : '';
        const tituloAttr = (card.titulo || '').replace(/"/g, '&quot;');
        return `<label style="display:flex; align-items:flex-start; gap:6px; font-size:12px; padding:8px; border:1px solid #e3e8ef; border-radius:6px; background:#fff; cursor:pointer;">
            <input type="checkbox" class="chk-card-material-digital" data-id="${card.id}" data-titulo="${tituloAttr}" data-codigo="${card.codigo || ''}" ${checked} onchange="onToggleCardMaterialDigital(this, '${containerId}')">
            <span>${card.titulo}${card.temTarefa ? '<div style="margin-top:4px; display:inline-block; background:#fffaf0; color:#c05621; border:1px solid #fbd38d; font-size:10px; font-weight:bold; padding:2px 6px; border-radius:10px;">📌 Aula com Tarefa</div>' : ''}</span>
        </label>`;
    };

    // Aba ativa inicial: a que contém algum card já selecionado; senão a primeira.
    let abaAtiva = ordemGrupos[0];
    for (const chave of ordemGrupos) {
        if (grupos.get(chave).some(c => idsSelecionados.has(c.id))) { abaAtiva = chave; break; }
    }
    const rotuloBim = (chave) => chave === 'sem' ? 'Sem bimestre' : `${chave}º Bim`;

    let html = `<div id="${containerId}" style="margin-top:10px; border:1px solid #cdd5e1; border-radius:6px; padding:10px; background:#fafafa;">`;
    html += `<label style="font-weight:bold; display:block; margin-bottom:8px; color:#1c2536;">📚 Aula do Material Digital dada (máx. ${LIMITE_CARDS_MATERIAL_DIGITAL}):</label>`;

    // Barra de abas por bimestre (só quando há mais de um grupo). Clicar troca o grupo visível.
    if (ordemGrupos.length > 1) {
        html += `<div style="display:flex; gap:4px; flex-wrap:wrap; margin-bottom:8px;">`;
        ordemGrupos.forEach(chave => {
            const ativa = chave === abaAtiva;
            html += `<button type="button" class="md-aba-btn" data-chave="${chave}" onclick="mostrarAbaBimestreMaterialDigital('${containerId}', '${chave}')" style="border:none; background:${ativa ? '#2563c9' : '#e3e8ef'}; color:${ativa ? '#fff' : '#3d4759'}; font-size:12px; font-weight:bold; padding:6px 12px; border-radius:6px; cursor:pointer;">🗓️ ${rotuloBim(chave)} (${grupos.get(chave).length})</button>`;
        });
        html += `</div>`;
    }

    ordemGrupos.forEach(chave => {
        const mostrar = chave === abaAtiva;
        html += `<div class="md-aba-conteudo" data-chave="${chave}" style="display:${mostrar ? 'grid' : 'none'}; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:8px;">`;
        grupos.get(chave).forEach(card => { html += renderCard(card); });
        html += `</div>`;
    });
    html += `</div>`;
    return html;
}

// Troca a "aba" de bimestre visível dentro de um seletor de cards de Material Digital (o estado dos
// checkboxes é preservado mesmo nas abas ocultas, então a seleção não se perde ao trocar de aba).
function mostrarAbaBimestreMaterialDigital(containerId, chave) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.querySelectorAll('.md-aba-conteudo').forEach(el => {
        el.style.display = (el.getAttribute('data-chave') === String(chave)) ? 'grid' : 'none';
    });
    container.querySelectorAll('.md-aba-btn').forEach(btn => {
        const ativa = btn.getAttribute('data-chave') === String(chave);
        btn.style.background = ativa ? '#2563c9' : '#e3e8ef';
        btn.style.color = ativa ? '#fff' : '#3d4759';
    });
}

// Aplica o limite de cards marcados por vez: ao tentar marcar um a mais que o limite, desmarca de novo
// e avisa - não trava a lista (o professor sempre pode desmarcar um já marcado pra trocar por outro).
function onToggleCardMaterialDigital(checkbox, containerId) {
    if (!checkbox.checked) return;
    const container = document.getElementById(containerId);
    if (!container) return;
    const marcados = container.querySelectorAll('.chk-card-material-digital:checked');
    if (marcados.length > LIMITE_CARDS_MATERIAL_DIGITAL) {
        checkbox.checked = false;
        alert('Você já selecionou o máximo de ' + LIMITE_CARDS_MATERIAL_DIGITAL + ' aula(s) do Material Digital para este registro.');
    }
}

// Lê os cards marcados dentro do container do seletor. Retorna [] se o container não existir (turma
// sem catálogo, seção não renderizada).
function lerCardsMaterialDigitalSelecionados(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return [];
    return Array.from(container.querySelectorAll('.chk-card-material-digital:checked')).slice(0, LIMITE_CARDS_MATERIAL_DIGITAL).map(chk => ({
        id: chk.getAttribute('data-id'),
        titulo: chk.getAttribute('data-titulo'),
        codigo: chk.getAttribute('data-codigo')
    }));
}

// --- REGISTROS DE AULA (DIÁRIO DE CLASSE) ---
let registroAulaEmEdicaoId = null;

function renderTurmaRegistros() {
    // Busca registros específicos de aula (não administrativos)
    const registros = (data.registrosAula || []).filter(r => r.id_turma == turmaAtual);
    
    // Ordena por data (mais recente primeiro)
    registros.sort((a, b) => new Date(b.data) - new Date(a.data));
    
    const html = `
        <div style="margin-bottom: 20px;">
            <button class="btn btn-primary" onclick="abrirModalNovoRegistroAula()">+ Novo Registro de Aula</button>
        </div>

        <h3>Histórico de Aulas</h3>
        <div class="grid" style="grid-template-columns: 1fr;">
            ${registros.length > 0 ? registros.map(r => `
                <div class="card" style="border-left: 4px solid #2563c9; margin-bottom: 10px;">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                        <h4 style="margin:0 0 10px 0; color:#1b4488;">📅 ${formatDate(r.data)}</h4>
                        <div>
                            <button class="btn btn-sm btn-secondary" onclick="abrirModalNovoRegistroAula(${r.id})" title="Editar">✏️</button>
                            <button class="btn btn-sm btn-danger" onclick="removerRegistroAula(${r.id})">🗑️</button>
                        </div>
                    </div>
                    <p style="white-space: pre-wrap; margin:0; color:#3d4759;">${r.conteudo}</p>
                </div>
            `).join('') : '<p class="empty-state">Nenhum registro de aula encontrado.</p>'}
        </div>
    `;
    document.getElementById('tabRegistros').innerHTML = html;
}

async function abrirModalNovoRegistroAula(id = null) {
    registroAulaEmEdicaoId = id;
    const h3 = document.querySelector('#modalNovoRegistroAula h3');

    if (id) {
        const r = (data.registrosAula || []).find(x => x.id == id);
        if (r) {
            document.getElementById('regAulaData').value = r.data;
            document.getElementById('regAulaConteudo').value = r.conteudo;
            if (h3) h3.textContent = '✏️ Editar Registro de Aula';
        }
    } else {
        document.getElementById('regAulaData').value = getTodayString();
        document.getElementById('regAulaConteudo').value = '';
        if (h3) h3.textContent = '+ Novo Registro de Aula';
    }
    showModal('modalNovoRegistroAula');
}

async function salvarRegistroAula(e) {
    e.preventDefault();
    const dataReg = document.getElementById('regAulaData').value;
    const conteudo = document.getElementById('regAulaConteudo').value;
    
    if (!dataReg || !conteudo) return alert('Preencha todos os campos.');

    if (!data.registrosAula) data.registrosAula = [];

    if (registroAulaEmEdicaoId) {
        const idx = data.registrosAula.findIndex(r => r.id == registroAulaEmEdicaoId);
        if (idx !== -1) {
            data.registrosAula[idx].data = dataReg;
            data.registrosAula[idx].conteudo = conteudo;
        }
    } else {
        data.registrosAula.push({
            id: Date.now(),
            id_turma: turmaAtual,
            data: dataReg,
            conteudo: conteudo
        });
    }
    
    await persistirDados();
    registroAulaEmEdicaoId = null;
    closeModal('modalNovoRegistroAula');
    renderTurmaRegistros();
}

function removerRegistroAula(id) {
    if(confirm('Excluir este registro de aula?')) {
        data.registrosAula = data.registrosAula.filter(r => r.id !== id);
        persistirDados();
        renderTurmaRegistros();
    }
}

// --- TRABALHOS ---
let currentBimestreTrabalhos = 1;

// [NOVO] Helper para calcular o total de aulas previstas no período baseado na agenda do professor e grade da escola
function calcularTotalAulasPrevistas(turmaId, inicio, fim) {
    if (!inicio || !fim) return 0;
    
    // Tenta pegar da cache da escola (injetada no login/abertura de turma) ou dos dados locais se for gestor
    const gradeEscola = data.schoolGrade || data.gradeHoraria || [];
    const excecoesGrade = data.schoolExceptions || data.gradeHorariaExcecoes || [];
    const minhasAulas = data.horariosAulas || [];

    let totalAulas = 0;
    let d = new Date(inicio + 'T12:00:00');
    const dFim = new Date(fim + 'T12:00:00');

    while (d <= dFim) {
        const dataStr = d.toISOString().split('T')[0];
        const diaSemana = d.getDay(); // 0=Dom, 1=Seg...

        if (diaSemana >= 1 && diaSemana <= 5) { // Apenas dias úteis
            const excecao = excecoesGrade.find(e => e.data === dataStr);
            const blocosHoje = excecao ? (excecao.blocos || []) : gradeEscola.filter(g => g.diaSemana == diaSemana);

            blocosHoje.forEach(bloco => {
                const aula = minhasAulas.find(a => a.id_bloco == bloco.id);
                // Verifica se este bloco de horário está destinado à turma/disciplina atual
                // [REGRA] Apenas aulas da mesma turma/disciplina (filtrado por ID único)
                if (aula && aula.tipo === 'aula' && String(aula.id_turma) === String(turmaId)) {
                    totalAulas++;
                }
            });
        }
        d.setDate(d.getDate() + 1);
    }
    return totalAulas;
}

// Recalcula quem está abaixo da presença mínima da escola (padrão 50%; a gestão muda em
// Registros › Configurações) no ANO LETIVO (acumulado até hoje), DESCONTANDO atestados,
// e grava em data.baixaFrequencia = [{id, nome}]. Esses alunos entram na regra de falta padrão mesmo
// SEM estarem classificados como "Faltoso" pela gestão (regra complementar).
// Piso: só aciona a partir de 10 aulas previstas no período (evita falso-positivo no começo do ano).
function recalcularBaixaFrequencia() {
    if (!data) return;
    const configs = (data.configBimestres || []).filter(c => c && c.inicio && c.fim);
    if (configs.length === 0) { data.baixaFrequencia = []; return; }
    const inicioAno = configs.map(c => c.inicio).sort()[0];
    const hoje = getTodayString();
    if (hoje < inicioAno) { data.baixaFrequencia = []; return; }
    const limiteBaixa = (typeof limiteFaltosoA === 'function') ? limiteFaltosoA() : 0.5;

    const estudantes = (data.estudantes || []);
    const presencas = (data.presencas || []);
    const registros = (data.registrosAdministrativos || []);
    const totalAulasPorTurma = {}; // memoiza o walk da grade por turma

    const resultado = [];
    estudantes.forEach(e => {
        if (e.status && e.status !== 'Ativo') return; // ignora inativos
        const turmaId = e.id_turma;
        if (turmaId == null) return;

        if (totalAulasPorTurma[turmaId] === undefined) {
            totalAulasPorTurma[turmaId] = calcularTotalAulasPrevistas(turmaId, inicioAno, hoje);
        }
        const totalAulas = totalAulasPorTurma[turmaId];
        if (totalAulas < 10) return; // piso mínimo de aulas previstas

        // Dias (datas) cobertos por atestado do aluno dentro de [inicioAno, hoje] -> desconta as aulas.
        const atestados = registros.filter(r => r.tipo === 'Atestado' && !r.arquivado && String(r.estudanteId) === String(e.id) && r.data);
        const datasAtestado = new Set();
        let aulasAtestado = 0;
        atestados.forEach(r => {
            const ini = new Date(r.data + 'T12:00:00');
            const dias = Math.max(1, parseInt(r.dias) || 1);
            for (let i = 0; i < dias; i++) {
                const dCur = new Date(ini);
                dCur.setDate(dCur.getDate() + i);
                const ds = dCur.toISOString().split('T')[0];
                if (ds < inicioAno || ds > hoje) continue;
                if (datasAtestado.has(ds)) continue;
                datasAtestado.add(ds);
                aulasAtestado += getAulasNoDia(turmaId, ds);
            }
        });

        // Faltas efetivas (peso por aulas no dia), excluindo dias justificados por atestado.
        let faltasEfetivas = 0;
        presencas.forEach(p => {
            if (String(p.id_estudante) !== String(e.id)) return;
            if (p.status !== 'falta') return;
            if (p.data < inicioAno || p.data > hoje) return;
            if (datasAtestado.has(p.data)) return; // justificada
            faltasEfetivas += getAulasNoDia(turmaId, p.data);
        });

        const base = totalAulas - aulasAtestado;
        if (base <= 0) return;
        const presenca = (base - faltasEfetivas) / base;
        if (presenca < limiteBaixa) resultado.push({ id: e.id, nome: e.nome_completo });
    });

    data.baixaFrequencia = resultado;
}

// [NOVO] Helper para verificar peso da falta (1 para simples, 2 para dobradinha)
// [NOVO] Helper para verificar peso da falta (1 para simples, 2 para dobradinha)
function getAulasNoDia(turmaId, dataStr) {
    const parts = dataStr.split('-');
    const d = new Date(parts[0], parts[1]-1, parts[2]);
    const diaSemana = d.getDay(); 

    const gradeEscola = data.schoolGrade || data.gradeHoraria || [];
    const excecoesGrade = data.schoolExceptions || data.gradeHorariaExcecoes || [];
    const minhasAulas = data.horariosAulas || [];

    const excecao = excecoesGrade.find(e => e.data === dataStr);
    const blocosHoje = excecao ? (excecao.blocos || []) : gradeEscola.filter(g => g.diaSemana == diaSemana);

    // [REGRA] Dobradinha = 2 aulas da mesma TURMA e DISCIPLINA no mesmo dia.
    // O filtro por id_turma (ID único do professor) garante que disciplinas 
    // diferentes na mesma turma física sejam contadas como aulas separadas (peso 1).
    return blocosHoje.filter(bloco => {
        const aula = minhasAulas.find(a => a.id_bloco == bloco.id);
        return (aula && aula.tipo === 'aula' && String(aula.id_turma) === String(turmaId));
    }).length;
}

function getNotaCompensacao(estudanteId, bimestre) {
    const config = (data.configBimestres || []).find(c => c.bim === bimestre);
    if (!config || !config.inicio || !config.fim) return 10;

    let notaFinal = 10;

    // 1. Identifica todas as faltas e calcula a perda total (Peso 1 ou 2 por falta)
    const presencasNoBimestre = (data.presencas || []).filter(p => 
        String(p.id_estudante) === String(estudanteId) && 
        p.status === 'falta' &&
        p.data >= config.inicio && p.data <= config.fim
    );

    let perdaPorFaltas = 0;
    presencasNoBimestre.forEach(p => {
        perdaPorFaltas += getAulasNoDia(turmaAtual, p.data);
    });
    
    notaFinal -= perdaPorFaltas;

    // 2. Calcula recuperação e penalidades por compensações do bimestre
    const comps = (data.compensacoes || []).filter(c => {
        if (String(c.id_estudante) !== String(estudanteId)) return false;
        const refDate = `${c.ano_referencia}-${String(c.mes_referencia + 1).padStart(2, '0')}-15`;
        return refDate >= config.inicio && refDate <= config.fim;
    });

    comps.forEach(c => {
        const valorRecuperavel = c.peso_faltas ?? c.qtd_faltas ?? 0; 
        
        if (c.status === 'entregue') {
            notaFinal += valorRecuperavel;
        } else if (c.status === 'entregue_atraso') {
            notaFinal += (valorRecuperavel * 0.5);
        } else if (c.status === 'nao_fez_folha') {
            notaFinal -= 1; // Penalidade extra por não fazer nem entregar folha
        }
    });

    return Math.min(10, parseFloat(notaFinal.toFixed(1)));
}

function getNotaCaderno(estudanteId, bimestre) {
    // [REESCRITO] Lógica de Acúmulo de Pontos
    const config = (data.configBimestres || []).find(c => c.bim === bimestre);
    if (!config || !config.inicio || !config.fim) return ''; // Retorna vazio se não há bimestre configurado

    const totalAulasBimestre = calcularTotalAulasPrevistas(turmaAtual, config.inicio, config.fim);
    if (totalAulasBimestre === 0) return 10; // Se não há aulas, a nota é máxima por padrão

    const pontosPorAula = 10 / totalAulasBimestre;
    let notaAcumulada = 0;
    let pontosExtras = 0;

    // Itera sobre os dias do bimestre para verificar presença e registros
    let diaCorrente = new Date(config.inicio + 'T12:00:00');
    const fimBimestre = new Date(config.fim + 'T12:00:00');

    while(diaCorrente <= fimBimestre) {
        const dataStr = diaCorrente.toISOString().split('T')[0];
        const aulasNoDia = getAulasNoDia(turmaAtual, dataStr);

        if (aulasNoDia > 0) {
            const falta = (data.presencas || []).some(p => p.id_estudante == estudanteId && p.data === dataStr && p.status === 'falta');
            
            if (!falta) {
                // Aluno presente, verifica o caderno
                const registroCaderno = (data.caderno || []).find(c => c.id_estudante == estudanteId && c.data === dataStr);
                
                if (!registroCaderno || registroCaderno.status === 'completo') {
                    notaAcumulada += aulasNoDia * pontosPorAula;
                } else if (registroCaderno.status === 'incompleto') {
                    notaAcumulada += (aulasNoDia * pontosPorAula) / 2; // Ganha metade se incompleto
                }
                // Se 'nao_realizou', não ganha nada.

                if (registroCaderno && registroCaderno.extra_caderno) pontosExtras += 1.0;
            }
        }
        diaCorrente.setDate(diaCorrente.getDate() + 1);
    }

    return Math.min(10, parseFloat((notaAcumulada + pontosExtras).toFixed(1)));
}

function getNotaParticipacao(estudanteId, bimestre) {
    const config = (data.configBimestres || []).find(c => c.bim === bimestre);
    if (!config || !config.inicio || !config.fim) return '';

    // 1. Cálculo da Frequência na Turma Atual
    const faltasEstudante = (data.presencas || []).filter(p => 
        String(p.id_estudante) === String(estudanteId) && 
        p.status === 'falta' &&
        p.data >= config.inicio && p.data <= config.fim
    ).length;

    // [MODIFICAÇÃO] Cálculo da Base baseado na Agenda Prevista
    const totalAulas = calcularTotalAulasPrevistas(turmaAtual, config.inicio, config.fim);
    if (totalAulas === 0) return 10;

    const pontosPorAula = 10 / totalAulas;
    let notaAcumulada = 0;
    let pontosExtras = 0;

    // Itera sobre os dias do bimestre
    let diaCorrente = new Date(config.inicio + 'T12:00:00');
    const fimBimestre = new Date(config.fim + 'T12:00:00');

    while(diaCorrente <= fimBimestre) {
        const dataStr = diaCorrente.toISOString().split('T')[0];
        const aulasNoDia = getAulasNoDia(turmaAtual, dataStr);

        if (aulasNoDia > 0) {
            const falta = (data.presencas || []).some(p => p.id_estudante == estudanteId && p.data === dataStr && p.status === 'falta');
            
            if (!falta) {
                const registroCaderno = (data.caderno || []).find(c => c.id_estudante == estudanteId && c.data === dataStr);
                let modicadorEngajamento = 1; // Padrão é 100%
                if (registroCaderno) {
                    if (registroCaderno.engajamento === 'medio') modicadorEngajamento = 0.5; // Ganha metade
                    else if (registroCaderno.engajamento === 'nada') modicadorEngajamento = 0; // Não ganha
                    if (registroCaderno.extra_pratica) pontosExtras += 1.0;
                }
                notaAcumulada += (aulasNoDia * pontosPorAula) * modicadorEngajamento;
            }
        }
        diaCorrente.setDate(diaCorrente.getDate() + 1);
    }

    // 2. Penalidade por Ocorrências (Filtradas pela Turma Atual)
    const penalidade = (data.ocorrencias || []).filter(o => 
        o.id_turma == turmaAtual &&
        o.data >= config.inicio && o.data <= config.fim && 
        (o.ids_estudantes || []).map(id => String(id)).includes(String(estudanteId))
    ).reduce((acc, o) => acc + (o.tipo === 'disciplinar' ? 3 : 2), 0);

    const notaFinal = notaAcumulada + pontosExtras - penalidade;

    return Math.max(0, Math.min(10, parseFloat(notaFinal.toFixed(1))));
}

// --- AVALIAÇÕES DO GESTOR (ex: Prova Paulista) — usadas como tipo automático de atividade ---
// Vivem no doc do GESTOR (app_data_school_<schoolId>_gestor), separado do doc pessoal do professor,
// por isso precisam ser buscadas entre-documentos (mesmo padrão de getGradeEscola(), app.js:737-744).
let cacheAvaliacoesGestorEscola = null; // { avaliacoesGestor: [], notasAvaliacoesGestor: [] }

async function carregarCacheAvaliacoesGestor() {
    if (currentViewMode === 'gestor') {
        cacheAvaliacoesGestorEscola = {
            avaliacoesGestor: data.avaliacoesGestor || [],
            notasAvaliacoesGestor: data.notasAvaliacoesGestor || []
        };
        return;
    }
    if (!currentUser || !currentUser.schoolId) {
        cacheAvaliacoesGestorEscola = { avaliacoesGestor: [], notasAvaliacoesGestor: [] };
        return;
    }
    // As notas são campo pessoal: chegam pela lista publicada da escola (obterDadosGestor).
    const gestorData = await obterDadosGestor();
    cacheAvaliacoesGestorEscola = {
        avaliacoesGestor: (gestorData && gestorData.avaliacoesGestor) ? gestorData.avaliacoesGestor : [],
        notasAvaliacoesGestor: (gestorData && gestorData.notasAvaliacoesGestor) ? gestorData.notasAvaliacoesGestor : []
    };
}

// Turmas do professor guardam `masterId` apontando para a turma-base do gestor (app.js:2228,2240);
// turmas do próprio gestor não têm masterId, então usam o próprio id.
function getAvaliacoesGestorDaTurma() {
    if (!cacheAvaliacoesGestorEscola) return [];
    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    const idTurmaGrupo = turma ? (turma.masterId || turma.id) : null;
    if (!idTurmaGrupo) return [];
    return cacheAvaliacoesGestorEscola.avaliacoesGestor.filter(a => (a.id_turmas || []).some(id => id == idTurmaGrupo));
}

function getNotaAvaliacaoGestor(estudanteId, idAvaliacaoGestor, disciplinaDaTurma) {
    if (!cacheAvaliacoesGestorEscola || !idAvaliacaoGestor) return '';
    const estudante = (data.estudantes || []).find(e => e.id == estudanteId);
    if (!estudante) return '';
    const nomeNorm = normNomeNotasOficiais(estudante.nome_completo);

    const registros = cacheAvaliacoesGestorEscola.notasAvaliacoesGestor.filter(n =>
        n.id_avaliacao == idAvaliacaoGestor && normNomeNotasOficiais(n.nome_estudante_norm) === nomeNorm
    );
    if (registros.length === 0) return '';

    // Disciplina foi testada especificamente nesta avaliação -> usa a nota exata
    const especifico = registros.find(n => disciplinasSaoSemelhantes(n.disciplina, disciplinaDaTurma || ''));
    if (especifico) return especifico.valor;

    // Disciplina não testada (ex: Artes na Prova Paulista) -> usa a média geral do aluno nesta avaliação
    const soma = registros.reduce((acc, n) => acc + (parseFloat(String(n.valor).replace(',', '.')) || 0), 0);
    const media = soma / registros.length;
    return Math.min(10, parseFloat(media.toFixed(1)));
}

// Valor da nota que a planilha mostra: o lançado, ou, se vazio, o calculado dos tipos automáticos.
function valorNotaTrabalho(t, estudanteId, nota) {
    let valor = (nota && nota.valor !== undefined) ? nota.valor : '';
    if (valor === '') {
        if (t.tipo === 'compensacao') valor = getNotaCompensacao(estudanteId, currentBimestreTrabalhos);
        if (t.tipo === 'caderno_auto') valor = getNotaCaderno(estudanteId, currentBimestreTrabalhos);
        if (t.tipo === 'participacao') valor = getNotaParticipacao(estudanteId, currentBimestreTrabalhos);
        if (t.tipo === 'avaliacao_gestor') {
            const turmaObj = (data.turmas || []).find(tu => tu.id == turmaAtual);
            valor = getNotaAvaliacaoGestor(estudanteId, t.id_avaliacao_gestor, turmaObj ? turmaObj.disciplina : '');
        }
    }
    return valor;
}

// --- SUGESTÃO PARA A SALA DO FUTURO ---
// Resume as notas do bimestre em N notas (padrão: 3 inteiras de 0 a 10) cuja média é
// exatamente a média ponderada do estudante arredondada (padrão: para cima). As atividades
// são divididas nas colunas (padrão: na ordem da planilha, em partes iguais); cada nota
// sugerida parte da média do seu grupo e é ajustada de passo em passo até a soma fechar
// N × a média alvo. O lançamento é manual.
// O professor muda essas regras em "⚙ Ajustar regras" (data.configNotasSalaFuturo, no
// documento em claro: não identifica estudante). Sem configuração, vale o padrão de sempre.
let mostrarSugestaoSalaFuturo = false;

const CONFIG_NOTAS_SF_PADRAO = { colunas: 3, arredondar: 'cima', passo: 1, minimo: 0, maximo: 10, divisao: 'ordem' };
const ARREDONDAR_NOTAS_SF = { cima: 'Para cima', proximo: 'Para o mais próximo', baixo: 'Para baixo' };
const PASSOS_NOTAS_SF = { '1': 'Inteiras (7, 8, 9)', '0.5': 'Com meio ponto (7; 7,5; 8)', '0.1': 'Com uma casa (7,3; 7,4)' };

// A configuração em uso, sempre válida: o que faltar ou vier estranho volta ao padrão.
function configNotasSalaFuturo(cfgBruta) {
    const c = cfgBruta !== undefined ? cfgBruta : (typeof data !== 'undefined' && data ? data.configNotasSalaFuturo : null);
    const o = Object.assign({}, CONFIG_NOTAS_SF_PADRAO);
    if (!c || typeof c !== 'object') return o;
    const colunas = parseInt(c.colunas);
    if (colunas >= 1 && colunas <= 6) o.colunas = colunas;
    if (ARREDONDAR_NOTAS_SF[c.arredondar]) o.arredondar = c.arredondar;
    if (PASSOS_NOTAS_SF[String(c.passo)]) o.passo = parseFloat(c.passo);
    const min = parseFloat(String(c.minimo).replace(',', '.'));
    const max = parseFloat(String(c.maximo).replace(',', '.'));
    if (!isNaN(min) && min >= 0 && min <= 10) o.minimo = min;
    if (!isNaN(max) && max >= 0 && max <= 10) o.maximo = max;
    if (o.minimo > o.maximo) { o.minimo = CONFIG_NOTAS_SF_PADRAO.minimo; o.maximo = CONFIG_NOTAS_SF_PADRAO.maximo; }
    if (c.divisao === 'escolher' || c.divisao === 'cada') o.divisao = c.divisao;
    return o;
}

// Modo "como estão": cada atividade com peso vira uma coluna, com o nome, o peso e as notas
// dadas no EdiProf (sem a sugestão de N notas). Vale para a sugestão, o robô e o Controle.
function modoAtividadesSF(cfg) {
    return (cfg || configNotasSalaFuturo()).divisao === 'cada';
}

// Nomes que o EdiProf cadastrou na Sala do Futuro, por posição de coluna. Só valem no modo da
// sugestão (no modo "como estão" a coluna é a própria atividade, achada pelo nome). No modo
// "como estão" a lista fica em outra chave, só para a leitura não trazer de volta essas colunas.
function enviadasSFPos(turmaId, bim) {
    if (modoAtividadesSF()) return [];
    return ((data.notasSFEnviadas || {})[`${turmaId}_${bim}`]) || [];
}
function chaveEnviadasSF(turmaId, bim) {
    return `${turmaId}_${bim}` + (modoAtividadesSF() ? '_cada' : '');
}

function configNotasSalaFuturoEhPadrao(cfg) {
    const c = configNotasSalaFuturo(cfg);
    return Object.keys(CONFIG_NOTAS_SF_PADRAO).every(k => c[k] === CONFIG_NOTAS_SF_PADRAO[k]);
}

function arredondarNotaSF(x, modo) {
    // a folga de 1e-9 só evita que 6,0000000001 (erro de ponto flutuante) vire 7
    if (modo === 'baixo') return Math.floor(x + 1e-9);
    if (modo === 'proximo') return Math.floor(x + 0.5 + 1e-9);
    return Math.ceil(x - 1e-9);
}

// Nota com vírgula e sem zeros sobrando: 7 → "7", 7.5 → "7,5".
function formatarNotaSF(n) {
    if (n === null || n === undefined || n === '' || isNaN(n)) return '';
    return String(Math.round(n * 100) / 100).replace('.', ',');
}

function sugerirNotasSalaFuturo(itens, cfgBruta) {
    // itens: [{ valor: número, peso: número, coluna?: índice }] na ordem das atividades.
    // Sem `coluna`, as atividades são divididas em partes iguais, na ordem.
    const cfg = configNotasSalaFuturo(cfgBruta === undefined ? null : cfgBruta);
    const n = cfg.colunas;
    const validos = (itens || []).filter(i => i && !isNaN(i.valor) && (parseFloat(i.peso) || 0) > 0);
    const somaPesos = validos.reduce((a, i) => a + parseFloat(i.peso), 0);
    if (somaPesos <= 0) return null;
    const media = validos.reduce((a, i) => a + i.valor * parseFloat(i.peso), 0) / somaPesos;

    // Tudo em "passos" inteiros (passo 0,5: nota 7,5 = 15 passos), para a soma fechar exata.
    const p = cfg.passo;
    const lo = Math.ceil(cfg.minimo / p - 1e-9), hi = Math.floor(cfg.maximo / p + 1e-9);
    const prender = v => Math.min(hi, Math.max(lo, v));
    const alvoU = prender(arredondarNotaSF(media / p, cfg.arredondar));

    const grupos = Array.from({ length: n }, () => []);
    validos.forEach((i, idx) => {
        const k = (Number.isInteger(i.coluna) && i.coluna >= 0 && i.coluna < n) ? i.coluna : Math.floor(idx * n / validos.length);
        grupos[k].push(i);
    });
    const notas = grupos.map(g => {
        const sp = g.reduce((a, i) => a + parseFloat(i.peso), 0);
        const m = sp > 0 ? g.reduce((a, i) => a + i.valor * parseFloat(i.peso), 0) / sp : media;
        return prender(Math.round(m / p));
    });

    const somaAlvo = alvoU * n;
    let soma = notas.reduce((a, x) => a + x, 0);
    while (soma < somaAlvo) {
        let idx = -1;
        notas.forEach((x, k) => { if (x < hi && (idx < 0 || x < notas[idx])) idx = k; });
        notas[idx]++; soma++;
    }
    while (soma > somaAlvo) {
        let idx = -1;
        notas.forEach((x, k) => { if (x > lo && (idx < 0 || x > notas[idx])) idx = k; });
        notas[idx]--; soma--;
    }
    const emNota = u => Math.round(u * p * 100) / 100;
    return { notas: notas.map(emNota), media, alvo: emNota(alvoU) };
}

// Mesmos estudantes e atividades, na mesma ordem, que a planilha do bimestre mostra.
function estudantesPlanilhaTrabalhos() {
    return (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e)).sort((a,b) => a.nome_completo.localeCompare(b.nome_completo));
}
function trabalhosPlanilhaTrabalhos() {
    return (data.trabalhos || []).filter(t => t.id_turma == turmaAtual && (t.bimestre == currentBimestreTrabalhos || (!t.bimestre && currentBimestreTrabalhos == 1)));
}

function sugestaoSalaFuturoDoEstudante(e, trabalhos) {
    // Atividades trazidas da Sala do Futuro (ex.: Tarefas) já estão lá: não entram no resumo.
    trabalhos = trabalhos.filter(t => !t.origemSalaFuturo);
    const notas = data.notas || [];
    const cfg = configNotasSalaFuturo();
    if (cfg.divisao === 'cada') return notasComoEstaoSF(e, trabalhos, cfg);
    // A coluna de cada atividade vem da mesma divisão que dá nome às colunas.
    const colunaDe = {};
    gruposTrabalhosSalaFuturo(trabalhos, cfg).forEach((g, k) => g.forEach(t => { colunaDe[t.id] = k; }));
    const itens = trabalhos.map(t => {
        const valor = valorNotaTrabalho(t, e.id, notas.find(n => n.id_trabalho == t.id && n.id_estudante == e.id));
        const parsed = parseFloat(String(valor).replace(',', '.'));
        return { valor: isNaN(parsed) ? 0 : parsed, peso: parseFloat(t.peso) || 0, coluna: colunaDe[t.id] };
    });
    return sugerirNotasSalaFuturo(itens, cfg);
}

// Modo "como estão": a nota de cada coluna é a nota da atividade no EdiProf (vazia fica vazia).
// A média e a "Média SF" seguem a conta de sempre (sem nota conta 0).
function notasComoEstaoSF(e, trabalhos, cfg) {
    const grupos = gruposTrabalhosSalaFuturo(trabalhos, cfg);
    if (!grupos.length) return null;
    const notasDb = data.notas || [];
    let soma = 0, somaPesos = 0;
    const notas = grupos.map(([t]) => {
        const valor = valorNotaTrabalho(t, e.id, notasDb.find(n => n.id_trabalho == t.id && n.id_estudante == e.id));
        const v = parseFloat(String(valor).replace(',', '.'));
        const peso = parseFloat(t.peso) || 0;
        soma += (isNaN(v) ? 0 : v) * peso; somaPesos += peso;
        return isNaN(v) ? null : Math.round(v * 100) / 100;
    });
    const media = somaPesos > 0 ? soma / somaPesos : 0;
    const p = cfg.passo;
    const alvoU = Math.min(Math.floor(cfg.maximo / p + 1e-9), Math.max(Math.ceil(cfg.minimo / p - 1e-9), arredondarNotaSF(media / p, cfg.arredondar)));
    return { notas, media, alvo: Math.round(alvoU * p * 100) / 100, comoEstao: true };
}

// Pesos das colunas cadastradas na Sala do Futuro (que não deixa passar de 100%): no modo da
// sugestão, partes iguais do que sobra; no modo "como estão", o que sobra dividido na
// proporção dos pesos das atividades no EdiProf.
function pesosColunasSF(grupos, sobra) {
    if (!modoAtividadesSF()) return pesosIguaisSF(grupos.length, sobra);
    const base = grupos.map(g => g.reduce((a, t) => a + (parseFloat(t.peso) || 0), 0));
    const total = base.reduce((a, x) => a + x, 0) || 1;
    const brutos = base.map(x => x * sobra / total);
    const out = brutos.map(Math.floor);
    let resto = Math.round(sobra - out.reduce((a, x) => a + x, 0));
    brutos.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f).forEach(({ i }) => { if (resto > 0) { out[i]++; resto--; } });
    return out.map(x => Math.max(1, x));
}

// --- COPIAR NOTAS DE UMA COLUNA ---
// Uma nota por linha, na ordem alfabética da planilha, com vírgula decimal. Copia a turma
// inteira mesmo com o filtro de nomes ativo: colada de uma vez, cada linha precisa cair
// no estudante certo. Nota vazia vira linha vazia pelo mesmo motivo.
function formatarNotaParaCopiar(valor) {
    if (valor === '' || valor === null || valor === undefined) return '';
    const n = parseFloat(String(valor).replace(',', '.'));
    if (isNaN(n)) return String(valor).trim();
    return String(Math.round(n * 10) / 10).replace('.', ',');
}

function textoNotasAtividade(trabalhoId) {
    const t = (data.trabalhos || []).find(x => x.id == trabalhoId);
    if (!t) return '';
    const notas = data.notas || [];
    return estudantesPlanilhaTrabalhos().map(e =>
        formatarNotaParaCopiar(valorNotaTrabalho(t, e.id, notas.find(n => n.id_trabalho == t.id && n.id_estudante == e.id)))
    ).join('\n');
}

function textoNotasSugestaoSalaFuturo(coluna) {
    const trabalhos = trabalhosPlanilhaTrabalhos();
    return estudantesPlanilhaTrabalhos().map(e => {
        const sug = sugestaoSalaFuturoDoEstudante(e, trabalhos);
        if (!sug) return '';
        return formatarNotaSF(coluna === 'media' ? sug.alvo : sug.notas[coluna]);
    }).join('\n');
}

function copiarTextoNotas(texto, botao) {
    const original = botao ? botao.textContent : '';
    const avisar = (msg) => {
        if (!botao) return;
        botao.textContent = msg;
        setTimeout(() => { botao.textContent = original; }, 1500);
    };
    const reserva = () => {
        // Navegador antigo (e a WebView do aplicativo Android) não tem clipboard
        const campo = document.createElement('textarea');
        campo.value = texto;
        campo.style.position = 'fixed'; campo.style.opacity = '0';
        document.body.appendChild(campo);
        campo.select();
        try { document.execCommand('copy'); avisar('✓ Copiado'); } catch (_) { avisar('Falhou'); }
        campo.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(texto).then(() => avisar('✓ Copiado')).catch(reserva);
    } else {
        reserva();
    }
}

function copiarNotasAtividade(trabalhoId, botao) {
    copiarTextoNotas(textoNotasAtividade(trabalhoId), botao);
}

function copiarNotasSugestaoSalaFuturo(coluna, botao) {
    copiarTextoNotas(textoNotasSugestaoSalaFuturo(coluna), botao);
}

// As colunas da sugestão: as atividades com peso, na ordem da planilha, divididas em
// partes iguais (padrão: terços). Com a divisão "escolher", a atividade que tem coluna
// escolhida (t.colunaSalaFuturo) vai para ela; a que não tem segue a divisão automática.
function gruposTrabalhosSalaFuturo(trabalhos, cfgBruta) {
    const cfg = cfgBruta && cfgBruta.colunas ? cfgBruta : configNotasSalaFuturo();
    const n = cfg.colunas;
    const comPeso = trabalhos.filter(t => (parseFloat(t.peso) || 0) > 0 && !t.origemSalaFuturo);
    if (cfg.divisao === 'cada') return comPeso.map(t => [t]);
    const grupos = Array.from({ length: n }, () => []);
    const escolhidaDe = t => {
        const k = parseInt(t.colunaSalaFuturo);
        return (cfg.divisao === 'escolher' && k >= 0 && k < n) ? k : -1;
    };
    comPeso.forEach(t => { const k = escolhidaDe(t); if (k >= 0) grupos[k].push(t); });
    // As de divisão automática vão, na ordem, para as colunas que ninguém escolheu
    // (se todas já têm atividade escolhida, dividem-se entre todas).
    const livres = grupos.map((g, k) => g.length ? -1 : k).filter(k => k >= 0);
    const destino = livres.length ? livres : grupos.map((_, k) => k);
    const automaticas = comPeso.filter(t => escolhidaDe(t) < 0);
    automaticas.forEach((t, idx) => grupos[destino[Math.floor(idx * destino.length / automaticas.length)]].push(t));
    // dentro da coluna, a ordem da planilha (dá o nome da coluna)
    grupos.forEach(g => g.sort((a, b) => comPeso.indexOf(a) - comPeso.indexOf(b)));
    return grupos;
}

// Controle pessoal do que já foi lançado na Sala do Futuro. Fica gravado nas próprias
// atividades da coluna: se a divisão em terços mudar (atividade nova), a coluna só
// aparece marcada quando todas as atividades dela já estavam marcadas.
function colunaSalaFuturoLancada(grupo) {
    return grupo.length > 0 && grupo.every(t => t.lancadoSalaFuturo);
}

async function marcarLancadoSalaFuturo(coluna, marcado) {
    const grupo = gruposTrabalhosSalaFuturo(trabalhosPlanilhaTrabalhos())[coluna] || [];
    grupo.forEach(t => { t.lancadoSalaFuturo = !!marcado; });
    renderTrabalhos();
    await persistirDados();
}

function renderSugestaoSalaFuturo(estudantes, trabalhos) {
    const cfg = configNotasSalaFuturo();
    const botaoRegras = `<div class="no-print" style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin:0 0 8px;">
            <span style="font-size:12px; color:#3d4759;">${configNotasSalaFuturoEhPadrao(cfg) ? 'Regras: padrão do EdiProf.' : '<strong>Regras suas:</strong> ' + escapeHtmlColar(resumoConfigNotasSalaFuturo(cfg)) + '.'}</span>
            <select class="no-print" onchange="mudarModoNotasSF(this.value)" title="O que vai para a Sala do Futuro (robô, Copiar e Controle)" style="width:auto; margin:0; font-size:12px; padding:2px 6px;">
                <option value="sugestao" ${cfg.divisao !== 'cada' ? 'selected' : ''}>Lançar: sugestão (${cfg.colunas} ${cfg.colunas === 1 ? 'nota' : 'notas'})</option>
                <option value="cada" ${cfg.divisao === 'cada' ? 'selected' : ''}>Lançar: atividades como foram criadas</option>
            </select>
            <button type="button" id="btnRegrasSalaFuturo" class="btn btn-xs btn-secondary" onclick="abrirConfigNotasSalaFuturo()" title="Escolher quantas notas, o arredondamento, o tipo de nota e como as atividades se dividem">⚙ Ajustar regras</button>
        </div>`;
    const robo = painelRoboNotasSF();
    if (trabalhos.length === 0) return botaoRegras + robo + '<p style="font-size:12px; color:#5f6b7f; margin:0;">Crie atividades neste bimestre para ver a sugestão.</p>';
    const mediasSF = mediasSalaFuturoDaTurma(turmaAtual, currentBimestreTrabalhos);
    const grupos = gruposTrabalhosSalaFuturo(trabalhos, cfg);
    const lancadas = grupos.map(colunaSalaFuturoLancada);
    // Copiar e digitar só aparecem depois que a atividade existe na Sala do Futuro (o robô
    // cadastrou, ou a leitura "Trazer notas" achou a coluna lá).
    const cadastradas = grupos.map((g, k) => g.length > 0 && colunaCadastradaSF(turmaAtual, currentBimestreTrabalhos, g, k));
    const linhas = estudantes.map(e => {
        const sug = sugestaoSalaFuturoDoEstudante(e, trabalhos);
        const celulas = sug
            ? sug.notas.map((n, k) => `<td style="text-align:center; border:1px solid #e3e8ef; padding:6px; font-weight:bold;${lancadas[k] ? ' opacity:0.5;' : ''}">${formatarNotaSF(n)}</td>`).join('')
              + `<td style="text-align:center; border:1px solid #e3e8ef; padding:6px; color:#5f6b7f;">${sug.media.toFixed(2).replace('.', ',')}</td>`
              + `<td style="text-align:center; border:1px solid #e3e8ef; padding:6px; font-weight:bold; color:${sug.alvo < 5 ? '#e53e3e' : '#2563c9'};">${formatarNotaSF(sug.alvo)}</td>`
            : `<td colspan="${grupos.length + 2}" style="text-align:center; border:1px solid #e3e8ef; padding:6px; color:#7a869a;">-</td>`;
        const celulaMediaSF = mediasSF ? `<td style="text-align:center; border:1px solid #e3e8ef; padding:6px; color:#6b46c1;">${mediasSF.porEstudante[String(e.id)] != null ? mediasSF.porEstudante[String(e.id)].toFixed(1).replace('.', ',') : '-'}</td>` : '';
        return `<tr data-nome="${escapeHtmlColar(e.nome_completo)}"><td style="border:1px solid #e3e8ef; padding:6px 10px; font-weight:bold;">${escapeHtmlColar(e.nome_completo)}</td>${celulas}${celulaMediaSF}</tr>`;
    }).join('');

    const cab = grupos.map((g, k) => {
        // O nome da coluna é a referência das atividades que ela resume: "Pesquisa", "PD + Caderno"
        const nome = g.length ? g.map(t => t.titulo).join(' + ') : 'Média (sem atividade)';
        const chave = g.length
            ? `<input type="checkbox" class="no-print" ${lancadas[k] ? 'checked' : ''} onchange="marcarLancadoSalaFuturo(${k}, this.checked)" title="Marque quando já tiver lançado esta coluna na Sala do Futuro" style="margin:0; cursor:pointer;">`
            : '';
        return `<th title="${escapeHtmlColar(nome)}" style="border:1px solid #e3e8ef; padding:6px; max-width:180px;">
            <label style="display:inline-flex; align-items:center; gap:6px; cursor:${g.length ? 'pointer' : 'default'}; font-weight:bold;">${chave}<span style="${lancadas[k] ? 'opacity:0.5;' : ''}">${escapeHtmlColar(nome)}</span></label>${cadastradas[k] ? `<br><span style="white-space:nowrap;"><button type="button" class="btn btn-xs btn-secondary no-print" style="padding:1px 6px; font-size:10px; margin-top:3px;" onclick="copiarNotasSugestaoSalaFuturo(${k}, this)" title="Copiar as notas desta coluna, uma por linha, para colar na Sala do Futuro">📋 Copiar</button> <button type="button" class="btn btn-xs btn-primary no-print" style="padding:1px 6px; font-size:10px; margin-top:3px;" onclick="abrirDigitarNotasSF(${k})" title="Digitar na Sala do Futuro: mostra estas notas na ordem da lista de lá, para você digitar" aria-label="Digitar na Sala do Futuro">${ICONE_QUADRADOS_SF}</button></span>` : ''}</th>`;
    }).join('');

    const temDaSF = trabalhos.some(t => t.origemSalaFuturo);
    return `
        ${botaoRegras}
        ${robo}
        ${temDaSF ? '<p style="font-size:12px; color:#6b46c1; margin:0 0 8px;">As atividades trazidas da Sala do Futuro (🏫) já estão lá e não entram nesta sugestão.</p>' : ''}
        <p style="font-size:12px; color:#5f6b7f; margin:0 0 8px;">${frasePrincipalNotasSalaFuturo(cfg)} Cada coluna leva o nome das atividades que resume. Marque a caixa ao lado do nome quando já tiver lançado a coluna: as notas dela ficam apagadas. O botão 📋 Copiar copia a coluna inteira, uma nota por linha, na ordem alfabética. O lançamento na Sala do Futuro é feito manualmente por você.</p>
        <div class="sugestao-sala-futuro-box">
            <table class="sugestao-sala-futuro" style="font-size:13px; border-collapse:collapse; width:100%; min-width:480px;">
                <thead><tr>
                    <th style="border:1px solid #e3e8ef; padding:6px 10px; text-align:left;">Estudante</th>${cab}
                    <th style="border:1px solid #e3e8ef; padding:6px;">Média atual</th>
                    <th style="border:1px solid #e3e8ef; padding:6px;">Média SF<br><button type="button" class="btn btn-xs btn-secondary no-print" style="padding:1px 6px; font-size:10px; margin-top:3px;" onclick="copiarNotasSugestaoSalaFuturo('media', this)" title="Copiar as notas desta coluna, uma por linha, para colar na Sala do Futuro">📋 Copiar</button></th>
                    ${mediasSF ? `<th style="border:1px solid #e3e8ef; padding:6px; color:#6b46c1;" title="Média ponderada pelos pesos da Sala do Futuro, lida em ${new Date(mediasSF.em).toLocaleString('pt-BR')}">Média na Sala do Futuro<br><span style="font-weight:normal; font-size:10px;">lida em ${new Date(mediasSF.em).toLocaleDateString('pt-BR')}</span></th>` : ''}
                </tr></thead>
                <tbody>${linhas}</tbody>
            </table>
        </div>`;
}

// --- ROBÔ: NOTAS NA SALA DO FUTURO (app Android) ---
// Dois pedidos, feitos aqui no painel da sugestão e executados pelo robô do app em segundo plano
// (assets/robo/sala-futuro-acoes.js, card Avaliação da Sala do Futuro):
//  - "ler": traz as notas que já estão na Sala do Futuro (ex.: Tarefas, automáticas). Atividade
//    que o EdiProf não tem é criada (🏫, com o peso de lá); nota que o professor já deu no EdiProf
//    NUNCA é trocada, só as vazias são preenchidas. Guarda também a média ponderada da Sala do Futuro.
//  - "lancar": cadastra as atividades da sugestão (uma por coluna, peso dividido igualmente até
//    100%) e lança as notas sugeridas. Atividade que já existe lá com o mesmo nome só recebe as notas.
// O resultado volta pelo app (resultadosNotasSalaFuturo) e é importado aqui sozinho.
function roboNotasSFDisponivel() {
    return !!(window.EdiProfApp && typeof window.EdiProfApp.pedirNotasSalaFuturo === 'function' && currentUser && currentUser.roboSalaFuturo === true);
}

function pedidosNotasSFPendentes() {
    if (!roboNotasSFDisponivel()) return [];
    try { return JSON.parse(window.EdiProfApp.resultadosNotasSalaFuturo() || '{}').pendentes || []; } catch (e) { return []; }
}

function painelRoboNotasSF() {
    if (!roboNotasSFDisponivel()) return '';
    const pend = pedidosNotasSFPendentes().filter(p => String(p.turmaId) === String(turmaAtual));
    const aviso = pend.length
        ? `<span style="font-size:12px; color:#b7791f;">⏳ O robô está ${pend.some(p => p.tipo === 'lancar') ? 'cadastrando as atividades' : 'lendo as notas'} as notas desta turma. <a href="#" onclick="cancelarPedidosNotasSF(); return false;">cancelar</a></span>`
        : '';
    return `<div class="no-print" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin:0 0 10px; padding:8px; background:#f5f3ff; border:1px solid #ddd6fe; border-radius:8px;">
            <button type="button" class="btn btn-xs btn-secondary" onclick="pedirLeituraNotasSF()" title="O robô lê as notas da Sala do Futuro desta turma e traz para cá, sem apagar nenhuma nota sua">🤖 Trazer notas da Sala do Futuro</button>
            <button type="button" class="btn btn-xs btn-primary" onclick="pedirLancamentoNotasSF()" title="O robô cadastra estas atividades (nome, data, tipo e peso) na Sala do Futuro. As notas você digita lá: a Sala do Futuro recusa notas preenchidas por robô.">🤖 Cadastrar estas atividades na Sala do Futuro</button>
            ${aviso}
        </div>`;
}

function _turmaAtualRoboNotas() {
    const turma = (data.turmas || []).find(t => String(t.id) === String(turmaAtual));
    if (!turma) { alert('Escolha uma turma.'); return null; }
    return turma;
}

// Dia útil de hoje (ou a última sexta, no fim de semana): a data da atividade na Sala do Futuro.
function _diaUtilRoboNotas() {
    const d = new Date();
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function _enviarPedidoNotasSF(pedido) {
    // Robô pausado neste aparelho: o pedido ficaria parado. O toque do professor no botão vale
    // como "retomar", mas só depois de perguntar.
    let pausado = false;
    try { pausado = !!JSON.parse(window.EdiProfApp.estadoRoboSalaFuturo() || '{}').pausado; } catch (e) { }
    if (pausado && !confirm('O robô está PAUSADO neste aparelho, então o pedido ficaria parado.\n\nRetomar o robô agora para ele fazer este pedido?')) return false;
    try { window.EdiProfApp.pedirNotasSalaFuturo(JSON.stringify(pedido)); } catch (e) { alert('Atualize o app do EdiProf para usar o robô de notas.'); return false; }
    if (pausado) { try { window.EdiProfApp.pausarRoboSalaFuturo(false); } catch (e) { } }
    acompanharPedidosNotasSF();
    if (typeof renderTrabalhos === 'function') renderTrabalhos();
    return true;
}

function pedirLeituraNotasSF() {
    const turma = _turmaAtualRoboNotas();
    if (!turma) return;
    const bim = currentBimestreTrabalhos;
    if (!confirm(`O robô vai abrir a Sala do Futuro em segundo plano e ler as notas de ${turma.nome || turma.ano_serie} (${turma.disciplina || ''}), ${bim}º bimestre.\n\nAtividades que o EdiProf não tem serão criadas aqui. Nenhuma nota que você já deu no EdiProf será trocada.\n\nPode buscar?`)) return;
    if (_enviarPedidoNotasSF({
        id: `notas_ler_${turma.id}_${bim}_${Date.now()}`, tipo: 'ler',
        turmaId: String(turma.id), turma: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '', bimestre: bim
    })) alert('Pronto: o robô começou (veja a notificação). As notas aparecem aqui sozinhas quando ele terminar.');
}

// Nome da atividade na Sala do Futuro: os títulos que a coluna resume (até 40 letras).
function nomeAtividadeSF(grupo, k) {
    const nome = grupo.length ? grupo.map(t => t.titulo).join(' + ') : `Atividade ${k + 1}`;
    return nome.length > 40 ? nome.slice(0, 39).trim() + '…' : nome;
}

// A Sala do Futuro não aceita passar de 100% de peso: as atividades da sugestão dividem o
// que sobra depois das que já estão lá (as 🏫 trazidas, ex.: Tarefa SP). O robô confere de
// novo na tabela da Sala do Futuro antes de cadastrar e usa o que encontrar lá.
function pesosIguaisSF(n, total) {
    total = total === undefined ? 100 : total;
    const base = Math.floor(total / n);
    return Array.from({ length: n }, (_, k) => base + (k < total - base * n ? 1 : 0));
}

function pedirLancamentoNotasSF() {
    const turma = _turmaAtualRoboNotas();
    if (!turma) return;
    const bim = currentBimestreTrabalhos;
    const cfg = configNotasSalaFuturo();
    const trabalhos = trabalhosPlanilhaTrabalhos();
    const grupos = gruposTrabalhosSalaFuturo(trabalhos, cfg);
    if (!grupos.some(g => g.length)) return alert('Não há atividades com peso neste bimestre para resumir.');
    const ocupado = trabalhos.filter(t => t.origemSalaFuturo).reduce((acc, t) => acc + (parseFloat(t.peso) || 0), 0);
    const sobra = 100 - ocupado;
    if (sobra < grupos.length) return alert(`As atividades que já estão na Sala do Futuro (🏫) somam ${ocupado}% de peso. Não sobra peso para mais ${grupos.length} atividade(s): a Sala do Futuro não deixa passar de 100%. Diminua algum peso lá, traga as notas de novo e tente outra vez.`);
    const pesos = pesosColunasSF(grupos, sobra);
    const atividades = grupos.map((g, k) => ({ nome: nomeAtividadeSF(g, k), tipo: 'Atividade', peso: pesos[k], notas: [] }));
    let comNota = 0;
    estudantesPlanilhaTrabalhos().forEach(e => {
        const sug = sugestaoSalaFuturoDoEstudante(e, trabalhos);
        if (!sug) return;
        comNota++;
        sug.notas.forEach((n, k) => { if (n !== null) atividades[k].notas.push({ nome: e.nome_completo, nota: String(n) }); });
    });
    if (!comNota) return alert('Nenhum estudante tem nota para lançar.');
    const lista = atividades.map(a => `• "${a.nome}" (Atividade, peso ${a.peso}%)`).join('\n')
        + (ocupado ? `\n\n(${ocupado}% já estão ocupados pelas atividades 🏫 que vieram da Sala do Futuro; as novas dividem os ${sobra}% que sobram. O robô confere lá antes de cadastrar.)` : '');
    if (!confirm(`O robô vai cadastrar na Sala do Futuro, em ${turma.nome || turma.ano_serie} (${turma.disciplina || ''}), ${bim}º bimestre:\n\n${lista}\n\nAtividade que já existir lá com o mesmo nome não é cadastrada de novo.\n\nAs NOTAS você digita na Sala do Futuro (a tabela abaixo mostra as notas sugeridas): ela recusa notas preenchidas por robô.\n\nPode cadastrar?`)) return;
    // Atividades que o EdiProf já cadastrou lá com outro nome (antes de as atividades daqui
    // existirem): o robô corrige o nome antes, em vez de cadastrar outra.
    const renomear = renomeacoesSF(turma.id, bim, grupos);
    if (renomear.length) _enviarPedidoNotasSF(pedidoRenomearSF(turma, bim, renomear));
    if (!data.notasSFEnviadas) data.notasSFEnviadas = {};
    const chaveEnv = chaveEnviadasSF(turma.id, bim);
    data.notasSFEnviadas[chaveEnv] = modoAtividadesSF()
        ? Array.from(new Set([...(data.notasSFEnviadas[chaveEnv] || []), ...atividades.map(a => a.nome)]))
        : atividades.map(a => a.nome);
    persistirDados();
    if (_enviarPedidoNotasSF({
        id: `notas_lancar_${turma.id}_${bim}_${Date.now()}`, tipo: 'lancar', data: _diaUtilRoboNotas(),
        turmaId: String(turma.id), turma: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '', bimestre: bim,
        atividades, idsColunas: grupos.map(g => g.map(t => t.id)), pesoProporcional: modoAtividadesSF()
    })) alert('Pronto: o robô começou a cadastrar as atividades (veja a notificação). Depois é só digitar as notas sugeridas na Sala do Futuro e marcar a caixa da coluna aqui.');
}

function cancelarPedidosNotasSF() {
    if (!confirm('Cancelar os pedidos de notas que o robô ainda não terminou?')) return;
    try { window.EdiProfApp.cancelarNotasSalaFuturo(); } catch (e) { }
    renderTrabalhos();
}

function mediasSalaFuturoDaTurma(turmaId, bim) {
    return ((data && data.mediasSalaFuturo) || {})[`${turmaId}_${bim}`] || null;
}

// Coloca no EdiProf as notas lidas na Sala do Futuro. Nunca troca uma nota já dada no EdiProf.
function importarNotasSalaFuturo(pedido, tabela) {
    const turmaId = String(pedido.turmaId), bim = parseInt(pedido.bimestre) || 1;
    const turma = (data.turmas || []).find(t => String(t.id) === turmaId);
    const r = { criadas: 0, preenchidas: 0, mantidas: 0, semEstudante: 0, ignoradas: 0 };
    if (!turma || !tabela || !Array.isArray(tabela.colunas)) return r;
    const enviadas = [...(((data.notasSFEnviadas || {})[`${turmaId}_${bim}`]) || []), ...(((data.notasSFEnviadas || {})[`${turmaId}_${bim}_cada`]) || [])].map(_normRobo);
    const porNome = {};
    (data.estudantes || []).filter(e => String(e.id_turma) === turmaId && estudanteAtivo(e)).forEach(e => { porNome[_normRobo(e.nome_completo)] = e; });
    if (!data.trabalhos) data.trabalhos = [];
    if (!data.notas) data.notas = [];
    const semNome = new Set();
    tabela.colunas.forEach((c, i) => {
        // As colunas que o próprio EdiProf lançou (resumo da sugestão) não voltam.
        if (enviadas.includes(_normRobo(c.nome))) { r.ignoradas++; return; }
        const temNota = (tabela.alunos || []).some(a => a.notas[i] !== null && a.notas[i] !== undefined);
        let t = data.trabalhos.find(x => String(x.id_turma) === turmaId && (parseInt(x.bimestre) || 1) === bim && _normRobo(x.titulo) === _normRobo(c.nome));
        if (!t) {
            if (!temNota) return;
            t = carimbarRegistro({ id: Date.now() + i, id_turma: turma.id, titulo: c.nome, tipo: 'comum', peso: c.peso > 0 ? c.peso : 10,
                rubricas: [], bimestre: bim, anoLetivo: anoLetivoDeHoje(), origemSalaFuturo: true });
            data.trabalhos.push(t);
            r.criadas++;
        }
        (tabela.alunos || []).forEach(a => {
            const v = a.notas[i];
            if (v === null || v === undefined) return;
            const e = porNome[_normRobo(a.nome)];
            if (!e) { semNome.add(a.nome); return; }
            const n = data.notas.find(x => x.id_trabalho == t.id && x.id_estudante == e.id);
            if (n && String(n.valor == null ? '' : n.valor).trim() !== '') { r.mantidas++; return; }
            if (n) { n.valor = String(v); carimbarRegistro(n); }
            else data.notas.push(carimbarRegistro({ id: novoId(), id_trabalho: t.id, id_estudante: e.id, valor: String(v) }));
            r.preenchidas++;
        });
    });
    r.semEstudante = semNome.size;
    // Média ponderada da Sala do Futuro: soma(nota × peso) / soma(pesos); sem nota conta 0.
    const somaPesos = tabela.colunas.reduce((acc, c) => acc + (c.peso > 0 ? c.peso : 0), 0);
    {
        const porEstudante = {};
        (tabela.alunos || []).forEach(a => {
            const e = porNome[_normRobo(a.nome)];
            if (!e) return;
            const soma = tabela.colunas.reduce((acc, c, i) => acc + (c.peso > 0 && a.notas[i] != null ? a.notas[i] * c.peso : 0), 0);
            if (somaPesos > 0) porEstudante[String(e.id)] = Math.round(soma / somaPesos * 100) / 100;
        });
        // Quantos estudantes (os que o EdiProf tem nesta turma) ainda estão sem nota em cada
        // coluna: é o que diz, na página Controle, se a coluna já foi lançada.
        const daTurma = (tabela.alunos || []).filter(a => porNome[_normRobo(a.nome)]);
        const conferidos = daTurma.length ? daTurma : (tabela.alunos || []);
        const colunas = tabela.colunas.map((c, i) => Object.assign({}, c, {
            faltando: conferidos.filter(a => a.notas[i] === null || a.notas[i] === undefined).length
        }));
        // Fechamento (média calculada e salva na Sala do Futuro): só para a página Controle.
        let fechamento = null;
        if (tabela.fechamento) {
            const comMedia = conferidos.filter(a => a.media !== null && a.media !== undefined);
            fechamento = { coluna: !!tabela.fechamento.coluna, faltando: conferidos.length - comMedia.length,
                naoInteiras: comMedia.filter(a => Math.abs(a.media - Math.round(a.media)) > 1e-9).length };
            fechamento.feito = fechamento.coluna && fechamento.faltando === 0 && conferidos.length > 0;
        }
        if (!data.mediasSalaFuturo) data.mediasSalaFuturo = {};
        data.mediasSalaFuturo[`${turmaId}_${bim}`] = { em: Date.now(), colunas, porEstudante, fechamento,
            // ordem (e nº) da lista da Sala do Futuro, para o painel de digitar as notas
            ordem: (tabela.alunos || []).map((a, i) => ({ nome: a.nome, numero: a.numero != null ? a.numero : i + 1 })) };
    }
    return r;
}

// Busca no app os pedidos que o robô terminou e aplica aqui. Roda ao abrir, ao voltar para o
// EdiProf e a cada 20 s enquanto houver pedido na fila.
let _timerNotasSF = null;
// Colunas da sugestão que o EdiProf cadastrou na Sala do Futuro com um nome que não é mais o
// certo (ex.: o robô rodou antes de o professor criar as atividades e cadastrou "Atividade 2";
// hoje a coluna resume "P.D"). Devolve [{ k, de, para, naLeitura }]: naLeitura diz se o nome
// antigo apareceu na última leitura da Sala do Futuro.
function renomeacoesSF(turmaId, bim, grupos) {
    const chave = `${turmaId}_${bim}`;
    // No modo "como estão" a posição das colunas muda quando entra atividade nova: não renomeia.
    const enviadas = enviadasSFPos(turmaId, bim);
    const limpar = x => _normRobo(String(x || '').replace(/…$/, ''));
    const igual = (a, b) => a === b || (Math.min(a.length, b.length) >= 10 && (a.startsWith(b) || b.startsWith(a)));
    const lidas = (((data.mediasSalaFuturo || {})[chave] || {}).colunas || []).map(c => c && c.nome).filter(Boolean).map(limpar);
    const out = [];
    grupos.forEach((g, k) => {
        const de = enviadas[k];
        if (!g.length || !de) return;
        const para = nomeAtividadeSF(g, k);
        if (igual(limpar(de), limpar(para))) return;
        out.push({ k, de, para, naLeitura: lidas.some(n => igual(n, limpar(de))), paraNaLeitura: lidas.some(n => igual(n, limpar(para))) });
    });
    return out;
}

function pedidoRenomearSF(turma, bim, pares, extra) {
    return Object.assign({
        id: `notas_renomear_${turma.id}_${bim}_${Date.now()}`, tipo: 'renomear',
        turmaId: String(turma.id), turma: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '', bimestre: bim,
        renomear: pares.map(x => ({ k: x.k, de: x.de, para: x.para }))
    }, extra || {});
}

// Resultado do pedido "renomear": o EdiProf passa a conhecer as colunas pelo nome novo.
function aplicarRenomeacaoSF(p, res) {
    const chave = `${p.turmaId}_${p.bimestre}`;
    const pares = p.renomear || [];
    if (!data.notasSFEnviadas) data.notasSFEnviadas = {};
    if (!data.notasSFCadastradas) data.notasSFCadastradas = {};
    const env = (data.notasSFEnviadas[chave] || []).slice();
    const cad = new Set(data.notasSFCadastradas[chave] || []);
    const par = x => pares[x.i];
    (res.renomeadas || []).forEach(x => { const q = par(x); if (!q) return; env[q.k] = q.para; cad.delete(q.de); cad.add(q.para); });
    (res.jaCertas || []).forEach(x => { const q = par(x); if (!q) return; env[q.k] = q.para; cad.add(q.para); });
    (res.naoAchadas || []).forEach(x => { const q = par(x); if (!q) return; env[q.k] = q.para; cad.delete(q.de); });
    data.notasSFEnviadas[chave] = env;
    data.notasSFCadastradas[chave] = Array.from(cad);
    if (res.tabela) importarNotasSalaFuturo(p, res.tabela);
    return { renomeadas: (res.renomeadas || []).length };
}

// A coluna da sugestão já existe na Sala do Futuro? Vale o cadastro confirmado pelo robô ou a
// coluna achada na última leitura. Nomes comparados sem acento e pelo começo (a Sala do Futuro
// pode cortar nomes longos).
function colunaCadastradaSF(turmaId, bim, grupo, k) {
    const chave = `${turmaId}_${bim}`;
    const limpar = x => _normRobo(String(x || '').replace(/…$/, ''));
    const meus = [enviadasSFPos(turmaId, bim)[k], nomeAtividadeSF(grupo, k)].filter(Boolean).map(limpar);
    const la = [...((data.notasSFCadastradas || {})[chave] || []), ...((((data.mediasSalaFuturo || {})[chave] || {}).colunas || []).map(c => c && c.nome))]
        .filter(Boolean).map(limpar);
    const igual = (a, b) => a === b || (Math.min(a.length, b.length) >= 10 && (a.startsWith(b) || b.startsWith(a)));
    return meus.some(m => la.some(n => igual(m, n)));
}

async function verificarResultadosNotasSF() {
    if (!roboNotasSFDisponivel() || !data) return;
    let r;
    try { r = JSON.parse(window.EdiProfApp.resultadosNotasSalaFuturo() || '{}'); } catch (e) { return; }
    const resultados = r.resultados || [];
    const avisosGerais = [];
    let mudou = false;
    resultados.forEach(res => {
        const p = res.pedido || {};
        const nomeTurma = `${p.turma || ''} ${p.disciplina || ''}`.trim();
        // Pedidos da checagem da página Controle não abrem um aviso por turma: o resumo sai
        // no fim da checagem (controle.js).
        const avisos = p.controle ? [] : avisosGerais;
        if (!res.ok) {
            avisos.push(`❌ ${p.tipo === 'lancar' ? 'Lançar' : p.tipo === 'renomear' ? 'Corrigir nomes das' : 'Trazer'} notas de ${nomeTurma}: ${res.erro || 'falhou'}`);
        } else if (p.tipo === 'ler') {
            const x = importarNotasSalaFuturo(p, res.tabela);
            mudou = true;
            avisos.push(`✅ Notas da Sala do Futuro (${nomeTurma}, ${p.bimestre}º bim.): ${x.criadas} atividade(s) criada(s), ${x.preenchidas} nota(s) trazida(s)` +
                (x.mantidas ? `, ${x.mantidas} mantida(s) como estavam no EdiProf` : '') +
                (x.semEstudante ? `, ${x.semEstudante} estudante(s) da Sala do Futuro sem par no EdiProf` : '') + '.');
        } else if (p.tipo === 'renomear') {
            const x = aplicarRenomeacaoSF(p, res);
            mudou = true;
            if (x.renomeadas) avisos.push(`✅ Nomes corrigidos na Sala do Futuro (${nomeTurma}, ${p.bimestre}º bim.): ` + (res.renomeadas || []).map(y => `"${y.de}" → "${y.para}"`).join(', ') + '.');
        } else if (p.tipo === 'lancar' && res.soCadastro) {
            const chaveCad = `${p.turmaId}_${p.bimestre}`;
            if (!data.notasSFCadastradas) data.notasSFCadastradas = {};
            data.notasSFCadastradas[chaveCad] = Array.from(new Set([...(data.notasSFCadastradas[chaveCad] || []), ...(p.atividades || []).map(a => a.nome)]));
            mudou = true;
            avisos.push(`✅ Atividades cadastradas na Sala do Futuro: ${nomeTurma}, ${p.bimestre}º bimestre.\nAgora digite lá as notas sugeridas (a Sala do Futuro não aceita notas preenchidas por robô) e marque a caixa da coluna aqui quando terminar.`);
        } else if (p.tipo === 'lancar') {
            (p.idsColunas || []).forEach(ids => ids.forEach(id => {
                const t = (data.trabalhos || []).find(x => String(x.id) === String(id));
                if (t) { t.lancadoSalaFuturo = true; mudou = true; }
            }));
            avisos.push(`✅ Notas lançadas na Sala do Futuro: ${nomeTurma}, ${p.bimestre}º bimestre.`);
        }
        if (p.controle && typeof controleResultadoNotas === 'function') { controleResultadoNotas(p, res); mudou = true; }
        try { window.EdiProfApp.apagarResultadoNotasSalaFuturo(res.id); } catch (e) { }
    });
    if (mudou) await persistirDados();
    if (typeof avancarChecagemNotas === 'function') { try { await avancarChecagemNotas(); } catch (e) { console.warn('Controle:', e); } }
    if (resultados.length && typeof renderTrabalhos === 'function' && document.getElementById('tabTrabalhos') && turmaAtual) { try { renderTrabalhos(); } catch (e) { } }
    if (avisosGerais.length) alert(avisosGerais.join('\n\n'));
    if (!(r.pendentes || []).length && _timerNotasSF) { clearInterval(_timerNotasSF); _timerNotasSF = null; }
}
function acompanharPedidosNotasSF() {
    if (!_timerNotasSF) _timerNotasSF = setInterval(verificarResultadosNotasSF, 20000);
}
setTimeout(() => { verificarResultadosNotasSF(); if (pedidosNotasSFPendentes().length) acompanharPedidosNotasSF(); }, 25000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(verificarResultadosNotasSF, 2000); });

// Ícone do botão (dois quadrados sobrepostos), no lugar do texto "✍️ Digitar na SF".
const ICONE_QUADRADOS_SF = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><rect x="2" y="2" width="14" height="14" rx="2.5"/><path d="M19 7h1a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-1"/></svg>';

// --- DIGITAR AS NOTAS NA SALA DO FUTURO (painel de consulta, app Android) ---
// A Sala do Futuro recusa notas preenchidas por automação, então o professor digita. Para
// ficar rápido, o app abre a Sala do Futuro com um painel embaixo: as notas sugeridas de uma
// coluna, na ordem (e com o nº) da lista de lá — que o "🤖 Trazer notas" guarda. Sem essa
// leitura, vai em ordem alfabética. O app só MOSTRA as notas; não toca nos campos.
function itensDigitarNotasSF(coluna, turmaId, bim) {
    const trabalhos = trabalhosPlanilhaTrabalhos();
    const estudantes = estudantesPlanilhaTrabalhos();
    const notaDe = e => {
        const sug = sugestaoSalaFuturoDoEstudante(e, trabalhos);
        return sug ? formatarNotaSF(coluna === 'media' ? sug.alvo : sug.notas[coluna]) : '';
    };
    const porNome = {};
    estudantes.forEach(e => { porNome[_normRobo(e.nome_completo)] = e; });
    const ordem = (mediasSalaFuturoDaTurma(turmaId, bim) || {}).ordem;
    if (!ordem || !ordem.length) return { naOrdemSF: false, itens: estudantes.map(e => ({ numero: null, nome: e.nome_completo, nota: notaDe(e) })) };
    const usados = new Set();
    const itens = ordem.map(o => {
        const e = porNome[_normRobo(o.nome)];
        if (e) usados.add(e.id);
        return { numero: o.numero, nome: e ? e.nome_completo : o.nome, nota: e ? notaDe(e) : '' };
    });
    estudantes.filter(e => !usados.has(e.id)).forEach(e => itens.push({ numero: null, nome: e.nome_completo + ' (não está na lista da SF)', nota: notaDe(e) }));
    return { naOrdemSF: true, itens };
}

function abrirDigitarNotasSF(coluna) {
    const turma = (data.turmas || []).find(t => String(t.id) === String(turmaAtual));
    if (!turma) return;
    const bim = currentBimestreTrabalhos;
    const grupos = gruposTrabalhosSalaFuturo(trabalhosPlanilhaTrabalhos());
    const nomeAtiv = enviadasSFPos(turma.id, bim)[coluna] || nomeAtividadeSF(grupos[coluna] || [], coluna);
    const r = itensDigitarNotasSF(coluna, turma.id, bim);
    if (!r.naOrdemSF && !confirm('O painel vai em ordem alfabética: a ordem da lista da Sala do Futuro ainda não foi lida nesta turma (use "🤖 Trazer notas da Sala do Futuro" uma vez para ela vir com o nº de cada aluno).\n\nAbrir assim mesmo?')) return;
    const nomeTurma = `${turma.nome || turma.ano_serie || ''} ${turma.disciplina || ''}`.trim();
    if (window.EdiProfApp && typeof window.EdiProfApp.abrirColaNotasSalaFuturo === 'function') {
        try { window.EdiProfApp.abrirColaNotasSalaFuturo(JSON.stringify({ atividade: nomeAtiv, turma: nomeTurma, turmaNome: turma.nome || turma.ano_serie || '', disciplina: turma.disciplina || '', bimestre: bim, itens: r.itens })); return; } catch (e) { }
    }
    abrirJanelaDigitarNotasSF(nomeAtiv, nomeTurma, r.itens);
}

// Versão web: janelinha estreita para deixar ao lado da Sala do Futuro. Clicar numa linha
// risca (já digitada). Só leitura: quem digita (nota + Tab) é o professor.
function abrirJanelaDigitarNotasSF(atividade, turma, itens) {
    const w = window.open('', 'notasSF', 'width=380,height=760');
    if (!w) return alert('O navegador bloqueou a janela. Permita janelas (pop-ups) para o EdiProf e tente de novo.');
    const linhas = itens.map((i, k) => `<tr onclick="this.classList.toggle('ok')"><td class="n">${i.numero != null ? String(i.numero).padStart(2, '0') : ''}</td><td class="nome">${escapeHtmlColar(i.nome)}</td><td class="nota">${i.nota === '' ? '—' : escapeHtmlColar(i.nota)}${i.minimo ? `<div style="font-size:11px; font-weight:normal; color:#b7791f;">${escapeHtmlColar(i.minimo)}</div>` : ''}</td></tr>`).join('');
    w.document.open();
    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Notas: ${escapeHtmlColar(atividade)}</title><style>
        body{font-family:system-ui,sans-serif;margin:0;padding:10px;background:#fff}
        h1{font-size:15px;margin:0 0 4px} p{font-size:12px;color:#555;margin:0 0 8px}
        table{border-collapse:collapse;width:100%} td{padding:7px 6px;border-bottom:1px solid #e2e8f0;font-size:18px;cursor:pointer}
        tr:nth-child(odd){background:#f7fafc} td.n{color:#718096;width:2.2em} td.nome{font-size:14px} td.nota{font-weight:bold;text-align:right;font-size:22px;width:3em}
        tr.ok td{color:#cbd5e0;text-decoration:line-through}
    </style></head><body><h1>${escapeHtmlColar(atividade)}</h1><p>${escapeHtmlColar(turma)} · digite nota + Tab na Sala do Futuro. Clique na linha para riscar.</p><table>${linhas}</table></body></html>`);
    w.document.close();
    w.focus();
}

// --- REGRAS DA SUGESTÃO (⚙ Ajustar regras) ---
const NUMEROS_EXTENSO_SF = ['', 'Uma', 'Duas', 'Três', 'Quatro', 'Cinco', 'Seis'];

// "Três notas inteiras cuja média é a média do bimestre arredondada para cima." (o texto de sempre)
function frasePrincipalNotasSalaFuturo(cfg) {
    if (cfg.divisao === 'cada') return 'Cada atividade com peso vai como foi criada: o mesmo nome, as notas dadas aqui e o peso proporcional ao daqui (a Sala do Futuro não passa de 100%).';
    const um = cfg.colunas === 1;
    const tipo = cfg.passo === 1 ? (um ? 'inteira' : 'inteiras') : cfg.passo === 0.5 ? 'com meio ponto' : 'com uma casa decimal';
    const faixa = (cfg.minimo !== 0 || cfg.maximo !== 10) ? ` entre ${formatarNotaSF(cfg.minimo)} e ${formatarNotaSF(cfg.maximo)}` : '';
    const arred = { cima: 'arredondada para cima', proximo: 'arredondada para o mais próximo', baixo: 'arredondada para baixo' }[cfg.arredondar];
    return um
        ? `Uma nota ${tipo}${faixa}: a média do bimestre ${arred}.`
        : `${NUMEROS_EXTENSO_SF[cfg.colunas]} notas ${tipo}${faixa} cuja média é a média do bimestre ${arred}.`;
}

function resumoConfigNotasSalaFuturo(cfg) {
    const partes = [`${cfg.colunas} ${cfg.colunas === 1 ? 'nota' : 'notas'}`, PASSOS_NOTAS_SF[String(cfg.passo)].split(' (')[0].toLowerCase(),
        'média ' + ARREDONDAR_NOTAS_SF[cfg.arredondar].toLowerCase()];
    if (cfg.minimo !== 0 || cfg.maximo !== 10) partes.push(`de ${formatarNotaSF(cfg.minimo)} a ${formatarNotaSF(cfg.maximo)}`);
    if (cfg.divisao === 'escolher') partes.push('colunas escolhidas por você');
    if (cfg.divisao === 'cada') return 'sem sugestão, cada atividade como foi criada (nome, peso e notas do EdiProf)';
    return partes.join(', ');
}

// Lista das atividades do bimestre com a coluna de cada uma (só na divisão "escolher").
function htmlColunasAtividadesSalaFuturo(n) {
    const trabalhos = trabalhosPlanilhaTrabalhos().filter(t => (parseFloat(t.peso) || 0) > 0);
    if (!trabalhos.length) return '<p style="font-size:12px; color:#5f6b7f; margin:6px 0 0;">Este bimestre ainda não tem atividades com peso.</p>';
    return `<p style="font-size:12px; color:#5f6b7f; margin:6px 0;">Atividades do ${currentBimestreTrabalhos}º bimestre desta turma. "Automática" segue a ordem da planilha.</p>
        <div style="max-height:220px; overflow-y:auto; border:1px solid #e3e8ef; border-radius:8px; padding:6px 8px;">
        ${trabalhos.map(t => {
            const atual = parseInt(t.colunaSalaFuturo);
            return `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:4px 0;">
                <span style="font-size:13px;">${escapeHtmlColar(t.titulo)}</span>
                <select class="cfgSfColunaAtividade" data-id="${t.id}" style="width:auto; margin:0;">
                    <option value="">Automática</option>
                    ${Array.from({ length: n }, (_, k) => `<option value="${k}" ${atual === k ? 'selected' : ''}>Coluna ${k + 1}</option>`).join('')}
                </select>
            </div>`;
        }).join('')}
        </div>`;
}

function atualizarColunasCfgSalaFuturo() {
    const n = parseInt(document.getElementById('cfgSfColunas').value) || 3;
    const escolher = document.getElementById('cfgSfDivisao').value === 'escolher';
    const cada = document.getElementById('cfgSfDivisao').value === 'cada';
    const labelColunas = document.getElementById('cfgSfColunas').closest('label');
    if (labelColunas) labelColunas.style.display = cada ? 'none' : '';
    const caixa = document.getElementById('cfgSfListaAtividades');
    // guarda o que já foi escolhido na tela antes de redesenhar
    document.querySelectorAll('.cfgSfColunaAtividade').forEach(sel => {
        const t = (data.trabalhos || []).find(x => String(x.id) === sel.dataset.id);
        if (t) t._colunaSfTela = sel.value;
    });
    caixa.style.display = escolher ? 'block' : 'none';
    if (escolher) {
        caixa.innerHTML = htmlColunasAtividadesSalaFuturo(n);
        caixa.querySelectorAll('.cfgSfColunaAtividade').forEach(sel => {
            const t = (data.trabalhos || []).find(x => String(x.id) === sel.dataset.id);
            if (t && t._colunaSfTela !== undefined && (t._colunaSfTela === '' || parseInt(t._colunaSfTela) < n)) sel.value = t._colunaSfTela;
        });
    }
}

function abrirConfigNotasSalaFuturo() {
    const cfg = configNotasSalaFuturo();
    (data.trabalhos || []).forEach(t => { delete t._colunaSfTela; });
    const modal = document.getElementById('modalNovoTrabalho');
    const opcoes = (obj, atual) => Object.keys(obj).map(k => `<option value="${k}" ${String(atual) === k ? 'selected' : ''}>${obj[k]}</option>`).join('');
    modal.querySelector('.modal-content').innerHTML = `
        <h3>⚙ Regras da sugestão de notas</h3>
        <p style="font-size:12px; color:#5f6b7f; margin-top:0;">Valem para todas as suas turmas. Quem não mexer fica com o padrão: 3 notas inteiras, de 0 a 10, com a média arredondada para cima, e as atividades divididas na ordem da planilha.</p>
        <label>Quantas notas (colunas):
            <select id="cfgSfColunas" onchange="atualizarColunasCfgSalaFuturo()">
                ${[1, 2, 3, 4, 5, 6].map(k => `<option value="${k}" ${cfg.colunas === k ? 'selected' : ''}>${k}</option>`).join('')}
            </select>
        </label>
        <label>Arredondar a média do bimestre:
            <select id="cfgSfArredondar">${opcoes(ARREDONDAR_NOTAS_SF, cfg.arredondar)}</select>
        </label>
        <label>Tipo de nota:
            <select id="cfgSfPasso">${opcoes(PASSOS_NOTAS_SF, cfg.passo)}</select>
        </label>
        <div style="display:flex; gap:10px;">
            <label style="flex:1;">Nota mínima:
                <input type="number" id="cfgSfMinimo" min="0" max="10" step="0.1" value="${cfg.minimo}">
            </label>
            <label style="flex:1;">Nota máxima:
                <input type="number" id="cfgSfMaximo" min="0" max="10" step="0.1" value="${cfg.maximo}">
            </label>
        </div>
        <label>Como dividir as atividades nas colunas:
            <select id="cfgSfDivisao" onchange="atualizarColunasCfgSalaFuturo()">
                <option value="ordem" ${cfg.divisao === 'ordem' ? 'selected' : ''}>Automático, na ordem da planilha</option>
                <option value="escolher" ${cfg.divisao === 'escolher' ? 'selected' : ''}>Eu escolho a coluna de cada atividade</option>
                <option value="cada" ${cfg.divisao === 'cada' ? 'selected' : ''}>Sem sugestão: cada atividade como foi criada (nome, peso e notas)</option>
            </select>
        </label>
        <div id="cfgSfListaAtividades" style="display:none;"></div>
        <p id="cfgSfErro" style="color:#c53030; font-size:12px; display:none; margin:8px 0 0;"></p>
        <div style="margin-top:20px; display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary" onclick="voltarPadraoNotasSalaFuturo()">Voltar ao padrão</button>
            <div style="display:flex; gap:10px;">
                <button type="button" class="btn btn-secondary" onclick="closeModal('modalNovoTrabalho')">Cancelar</button>
                <button type="button" class="btn btn-primary" id="btnSalvarRegrasSalaFuturo" onclick="salvarConfigNotasSalaFuturo()">Salvar</button>
            </div>
        </div>
    `;
    showModal('modalNovoTrabalho');
    atualizarColunasCfgSalaFuturo();
}

async function salvarConfigNotasSalaFuturo() {
    const num = id => parseFloat(String(document.getElementById(id).value).replace(',', '.'));
    const minimo = num('cfgSfMinimo'), maximo = num('cfgSfMaximo');
    const erro = document.getElementById('cfgSfErro');
    if (isNaN(minimo) || isNaN(maximo) || minimo < 0 || maximo > 10 || minimo > maximo) {
        erro.textContent = 'A nota mínima e a máxima precisam ficar entre 0 e 10, e a mínima não pode passar da máxima.';
        erro.style.display = 'block';
        return;
    }
    const nova = configNotasSalaFuturo({
        colunas: document.getElementById('cfgSfColunas').value,
        arredondar: document.getElementById('cfgSfArredondar').value,
        passo: document.getElementById('cfgSfPasso').value,
        minimo, maximo,
        divisao: document.getElementById('cfgSfDivisao').value
    });
    // A coluna escolhida fica gravada na própria atividade (como a marca de "lançado").
    if (nova.divisao === 'escolher') {
        document.querySelectorAll('.cfgSfColunaAtividade').forEach(sel => {
            const t = (data.trabalhos || []).find(x => String(x.id) === sel.dataset.id);
            if (!t) return;
            if (sel.value === '') delete t.colunaSalaFuturo; else t.colunaSalaFuturo = parseInt(sel.value);
        });
    }
    (data.trabalhos || []).forEach(t => { delete t._colunaSfTela; });
    if (configNotasSalaFuturoEhPadrao(nova)) delete data.configNotasSalaFuturo;
    else data.configNotasSalaFuturo = nova;
    closeModal('modalNovoTrabalho');
    renderTrabalhos();
    await persistirDados();
}

// Troca rápida, no painel da sugestão: sugestão de N notas x atividades como foram criadas.
async function mudarModoNotasSF(modo) {
    const atual = configNotasSalaFuturo();
    const usaEscolha = (data.trabalhos || []).some(t => t.colunaSalaFuturo !== undefined && t.colunaSalaFuturo !== null);
    const nova = configNotasSalaFuturo(Object.assign({}, atual, { divisao: modo === 'cada' ? 'cada' : (usaEscolha ? 'escolher' : 'ordem') }));
    if (configNotasSalaFuturoEhPadrao(nova)) delete data.configNotasSalaFuturo;
    else data.configNotasSalaFuturo = nova;
    if (document.getElementById('tabTrabalhos') && turmaAtual) { try { renderTrabalhos(); } catch (e) { } }
    if (typeof rerenderControle === 'function') rerenderControle();
    await persistirDados();
}

async function voltarPadraoNotasSalaFuturo() {
    delete data.configNotasSalaFuturo;
    (data.trabalhos || []).forEach(t => { delete t._colunaSfTela; });
    closeModal('modalNovoTrabalho');
    renderTrabalhos();
    await persistirDados();
}

// Abas do topo de Trabalhos: os 4 bimestres + "Fechamentos" (boletim da turma, mapao.js).
let verFechamentosTrabalhos = false;
function abasBimestreTrabalhosHtml() {
    return `
        <div style="margin-bottom: 15px; display: flex; gap: 5px; background: #f1f5f9; padding: 5px; border-radius: 8px; flex-wrap: wrap;" class="no-print">
            ${[1, 2, 3, 4].map(b => `
                <button class="btn btn-sm ${!verFechamentosTrabalhos && currentBimestreTrabalhos === b ? 'btn-primary' : 'btn-secondary'}"
                        style="flex:1; font-weight:bold;"
                        onclick="verFechamentosTrabalhos=false; currentBimestreTrabalhos=${b}; renderTrabalhos()">
                    ${b}º Bimestre
                </button>
            `).join('')}
            <button class="btn btn-sm ${verFechamentosTrabalhos ? 'btn-primary' : 'btn-secondary'}" style="flex:1; font-weight:bold;"
                    onclick="verFechamentosTrabalhos=true; renderTrabalhos()" title="Notas dos mapões da SED da sua disciplina, com a nota mínima para não reprovar">
                📋 Fechamentos
            </button>
        </div>`;
}

function renderTrabalhos() {
    if (verFechamentosTrabalhos && typeof renderFechamentosTurma === 'function') {
        document.getElementById('tabTrabalhos').innerHTML = abasBimestreTrabalhosHtml() + '<div id="fechamentosTurma"><p class="empty-state">Carregando os fechamentos...</p></div>';
        renderFechamentosTurma();
        return;
    }
    const estudantes = estudantesPlanilhaTrabalhos();
    const trabalhos = trabalhosPlanilhaTrabalhos();
    const notas = data.notas || [];

    // [NOVO] Cálculo do total de aulas para exibição no cabeçalho
    const configBim = (data.configBimestres || []).find(c => c.bim === currentBimestreTrabalhos);
    const totalAulasBim = configBim ? calcularTotalAulasPrevistas(turmaAtual, configBim.inicio, configBim.fim) : 0;
    const todayStr = getTodayString();

    const html = `
        ${abasBimestreTrabalhosHtml()}

        <div class="no-print" style="margin-bottom:15px;">
            <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer; font-size:13px; font-weight:bold;">
                <input type="checkbox" id="chaveSugestaoSalaFuturo" role="switch" ${mostrarSugestaoSalaFuturo ? 'checked' : ''}
                       onchange="mostrarSugestaoSalaFuturo=this.checked; renderTrabalhos()">
                💡 Sugestão de notas para a Sala do Futuro (${configNotasSalaFuturo().colunas} ${configNotasSalaFuturo().colunas === 1 ? 'atividade' : 'atividades'})
            </label>
            ${mostrarSugestaoSalaFuturo ? `<div id="painelSugestaoSalaFuturo" style="margin-top:10px; background:white; border:1px solid #e3e8ef; border-radius:8px; padding:12px;">${renderSugestaoSalaFuturo(estudantes, trabalhos)}</div>` : ''}
        </div>

        <div style="margin-bottom:15px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div>
                <h3 style="margin:0;">📊 Planilha de Notas - ${currentBimestreTrabalhos}º Bimestre</h3>
                ${totalAulasBim > 0 ? `<div style="font-size:12px; color:#5f6b7f; margin-top:2px;">📅 Total de aulas previstas no período: <strong>${totalAulasBim}</strong></div>` : ''}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;" class="no-print">
                <button class="btn btn-secondary btn-sm" onclick="abrirEntregasEtiquetas()" title="Etiquetas com QR para pesquisa, compensação e advertência; lançar notas pelas fotos das folhas">🏷️ Etiquetas e entregas</button>
                <button class="btn btn-secondary btn-sm" onclick="abrirModalImportarPlanilhaNotas()" title="Lançar as notas de uma planilha (uma aba por turma): cria as atividades e atribui as notas">📊 Importar planilha</button>
                <button class="btn btn-secondary btn-sm" onclick="abrirModalImportarAtividades()" title="Copiar atividades (nome, tipo, peso e critérios) de outra turma, sem as notas">📥 Importar de outra turma</button>
                <button class="btn btn-primary btn-sm" onclick="abrirModalNovoTrabalho()">+ Criar Nova Atividade</button>
            </div>
        </div>
        
        ${campoFiltroAlunos('tabTrabalhos')}
        <div class="planilha-notas-box" style="background: white; border-radius: 8px; border: 1px solid #e3e8ef; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
            <table class="planilha-notas" style="font-size:13px; min-width: 600px; border-collapse: collapse; width: 100%;">
                <thead>
                    <!-- Linha 1: ações e peso. Rola junto e some ao descer a planilha. -->
                    <tr class="planilha-acoes">
                        <th class="col-nome-fixa" style="border-right: 2px solid #cdd5e1;"></th>
                        ${trabalhos.map(t => `
                            <th style="text-align:center; min-width: ${t.tipo === 'rubrica' ? (t.rubricas.length * 35 + 60) : 100}px; padding: 8px 10px 2px; background: #f6f8fb;">
                                <div style="display:flex; align-items:center; justify-content:center; gap:6px;">
                                    <button class="btn btn-xs btn-secondary no-print" style="padding:0 5px; font-size:10px; opacity: 0.6;" onclick="abrirModalNovoTrabalho(${t.id})" title="Editar Atividade">✏️</button>
                                    <span style="font-size: 10px; color: #5f6b7f; font-weight: normal;">Peso: ${t.peso}</span>
                                    <button class="btn btn-xs btn-secondary no-print" style="padding:0 5px; font-size:10px; opacity: 0.6;" onclick="copiarNotasAtividade(${t.id}, this)" title="Copiar as notas desta atividade, uma por linha, para colar na Sala do Futuro">📋</button>
                                    ${atividadeAceitaGrupos(t) ? `<button class="btn btn-xs btn-secondary no-print btn-grupos" style="padding:0 5px; font-size:10px; ${(t.grupos || []).length ? 'opacity:1; background:#efe9fb; border-color:#c9b8f0;' : 'opacity: 0.6;'}" onclick="abrirModalGrupos(${t.id})" title="Grupos: a nota de um vai para todos do grupo">👥${(t.grupos || []).length ? ' ' + t.grupos.length : ''}</button>` : ''}
                                    <button class="btn btn-xs btn-danger no-print" style="padding:0 5px; font-size:10px; border-radius: 50%; opacity: 0.6;" onclick="removerTrabalho(${t.id})" title="Excluir Atividade">×</button>
                                </div>
                            </th>
                        `).join('')}
                        <th class="col-media-fixa" style="border-left: 2px solid #cdd5e1;"></th>
                        <th class="col-faltas-fixa" style="border-left: 1px solid #cdd5e1;"></th>
                    </tr>
                    <!-- Linha 2: só os nomes. Fica congelada no topo ao rolar para baixo. -->
                    <tr class="planilha-titulos">
                        <th class="col-nome-fixa" style="text-align:left; border-bottom:2px solid #cdd5e1; padding: 8px 15px 10px; border-right: 2px solid #cdd5e1;">Estudante</th>
                        ${trabalhos.map(t => `
                            <th title="${escapeHtmlColar(t.titulo)}" style="text-align:center; border-bottom:2px solid #cdd5e1; padding: 4px 10px 10px; background: #f6f8fb; white-space: nowrap; font-weight: bold; color: #1c2536;">${t.origemSalaFuturo ? '<span title="Trazida da Sala do Futuro">🏫</span> ' : ''}${escapeHtmlColar(t.titulo.substring(0,12))}</th>
                        `).join('')}
                        <th class="col-media-fixa" style="border-bottom:2px solid #cdd5e1; border-left: 2px solid #cdd5e1;">MÉDIA</th>
                        <th class="col-faltas-fixa" style="border-bottom:2px solid #cdd5e1; border-left: 1px solid #cdd5e1;">FALTAS/AT.</th>
                    </tr>
                </thead>
                <tbody>
                    ${estudantes.map(e => {
                        let somaPesos = 0;
                        let somaProdutos = 0;
                        
                        // Lógica para exibir tag Faltoso e Atestados
                        const registrosGeral = data.registrosAdministrativos || [];
                        const regFaltoso = registrosGeral.filter(r => String(r.estudanteId) === String(e.id) && r.tipo === 'Faltoso' && !r.arquivado);
                        const isFaltoso = regFaltoso.length > 0;
                        const soAutomatico = isFaltoso && regFaltoso.every(r => r.automatico);
                        const tagFaltoso = isFaltoso ? `<span style="background:#fed7d7; color:#c53030; font-size:10px; padding:2px 6px; border-radius:4px; margin-left:8px; font-weight:bold; border:1px solid #feb2b2;" title="${soAutomatico ? 'Faltoso A (automático): menos de ' + (typeof presencaMinimaPerc === 'function' ? presencaMinimaPerc() : 50) + '% de presença' : 'Aluno com alerta de Faltoso na Gestão'}">${soAutomatico ? 'Faltoso A' : 'Faltoso'}</span>` : '';

                        // [CORREÇÃO] Lógica robusta para exibir atestados e faltas no bimestre atual
                        const configAtualBimestre = data.configBimestres.find(c => c.bim === currentBimestreTrabalhos);
                        let totalDiasAtestado = 0;
                        let totalFaltasBimestre = 0;

                        if (configAtualBimestre) {
                            // Calcula dias de atestado considerando sobreposição com o período do bimestre
                            const atestadosEstudante = registrosGeral.filter(r => String(r.estudanteId) === String(e.id) && r.tipo === 'Atestado' && !r.arquivado);
                            
                            const bStart = new Date(configAtualBimestre.inicio + 'T12:00:00');
                            const bEnd = new Date(configAtualBimestre.fim + 'T12:00:00');

                            totalDiasAtestado = atestadosEstudante.reduce((acc, r) => {
                                const cStart = new Date(r.data + 'T12:00:00');
                                const cEnd = new Date(cStart);
                                cEnd.setDate(cEnd.getDate() + (parseInt(r.dias) || 1) - 1);

                                // Intersecção entre período do atestado e do bimestre
                                const start = cStart > bStart ? cStart : bStart;
                                const end = cEnd < bEnd ? cEnd : bEnd;

                                if (start <= end) {
                                    const diffDays = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;
                                    return acc + diffDays;
                                }
                                return acc;
                            }, 0);
                            
                            // Conta faltas no intervalo
                            totalFaltasBimestre = (data.presencas || []).filter(p => p.id_estudante == e.id && p.status === 'falta' && p.data >= configAtualBimestre.inicio && p.data <= configAtualBimestre.fim).length;
                        }

                        const gradeCells = trabalhos.map(t => {
                            const nota = notas.find(n => n.id_trabalho == t.id && n.id_estudante == e.id);
                            // Sugestão dinâmica: se estiver vazio e for automático, usa o cálculo
                            const valor = valorNotaTrabalho(t, e.id, nota);

                            const peso = parseFloat(t.peso) || 0;
                            const parsed = parseFloat(valor.toString().replace(',', '.'));
                            const valorNum = (!isNaN(parsed)) ? parsed : 0;
                            somaProdutos += valorNum * peso;
                            somaPesos += peso;

                            if (t.tipo === 'rubrica') {
                                const rubricas = t.rubricas || [];
                                const marcadas = (nota && nota.rubricas_marcadas) ? nota.rubricas_marcadas.map(id => Number(id)) : [];
                                const hasValue = (nota && nota.valor !== undefined && nota.valor !== "");
                                const displayRub = hasValue ? parseFloat(nota.valor).toFixed(1).replace('.0', '').replace('.', ',') : '-';
                                return `
                                    <td style="text-align:center; border: 1px solid #e3e8ef; padding: 5px; position:relative;">
                                        ${etiquetaGrupoCelula(t, e.id, nota)}
                                        <div style="display:flex; align-items:center; justify-content:center; gap:8px;">
                                            <div style="display:flex; gap:5px;">
                                                ${t.rubricas.map(r => `
                                                    <label style="display:flex; flex-direction:column; align-items:center; cursor:pointer;" title="${r.nome} (Peso: ${r.peso})">
                                                        <input type="checkbox" onchange="toggleRubrica(${t.id}, '${e.id}', ${r.id}, this.checked)" ${marcadas.includes(r.id) ? 'checked' : ''}>
                                                        <span style="font-size:9px; color:#7a869a;">${r.id}</span>
                                                    </label>
                                                `).join('')}
                                            </div>
                                            <div id="rub-total-${t.id}-${e.id}" style="font-weight:bold; color:#2563c9; border-left:1px solid #e3e8ef; padding-left:8px; min-width:25px;">${displayRub}</div>
                                        </div>
                                    </td>
                                `;
                            }

                            // Formata o valor para exibição (usa vírgula se for número)
                            const displayValor = (typeof valor === 'number') ? valor.toFixed(1).replace('.', ',').replace(',0', '') : valor;

                            return `
                                <td style="text-align:center; border: 1px solid #e3e8ef; padding: 0; position:relative;">
                                    ${etiquetaGrupoCelula(t, e.id, nota)}
                                    <input type="text" value="${displayValor}" data-nota="${t.id}|${e.id}" 
                                        style="width:100%; border:none; text-align:center; padding: 12px 0; background:transparent; font-size:13px; outline: none;"
                                        placeholder="-"
                                        onfocus="this.parentElement.style.background='#edf3fd'; this.dataset.antes = this.value;"
                                        onblur="this.parentElement.style.background='transparent'; salvarNota(${t.id}, '${e.id}', this.value, this.dataset.antes)">
                                </td>
                            `;
                        }).join('');

                        const media = somaPesos > 0 ? (somaProdutos / somaPesos).toFixed(1) : '-';
                        const corMedia = (media !== '-' && parseFloat(media) < 5) ? '#e53e3e' : '#1c2536';

                        return `
                            <tr data-nome="${escapeHtmlColar(e.nome_completo)}" onmouseover="this.style.background='#f6f8fb'" onmouseout="this.style.background='transparent'">
                            <td class="col-nome-fixa" style="border-bottom: 1px solid #e3e8ef; font-weight:bold; padding: 10px 15px; border-right: 2px solid #cdd5e1;">${getFaltaBadgeHtml(e.id, todayStr)}${getAeePrefix(e)}${e.nome_completo} ${tagFaltoso}</td>
                                ${gradeCells}                                
                                <td id="media-est-current-${e.id}" data-media="${media}" style="text-align:center; font-weight:bold; color: ${corMedia}; background: #f6f8fb; border-bottom: 1px solid #e3e8ef; position: sticky; right: 80px; z-index: 5; border-left: 2px solid #cdd5e1;">
                                    <span class="media-valor">${media}</span><div class="meta-bim" data-est="${e.id}"></div>
                                </td>
                                <td style="text-align:center; background: #f6f8fb; border-bottom: 1px solid #e3e8ef; position: sticky; right: 0; z-index: 5; border-left: 1px solid #cdd5e1; font-size: 12px; color: #3d4759;">
                                    <span style="color: ${totalFaltasBimestre > 0 ? '#e53e3e' : 'inherit'}; font-weight: bold;">${totalFaltasBimestre}</span>
                                    <span style="color: #5f6b7f; font-size: 10px;">(${totalDiasAtestado}d)</span>
                                </td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        </div>
        ${trabalhos.length === 0 ? '<p class="empty-state">Crie uma atividade para começar a lançar notas.</p>' : ''}
    `;
    document.getElementById('tabTrabalhos').innerHTML = html;
    filtrarAlunosNaTela('tabTrabalhos', filtroAlunosTexto['tabTrabalhos:' + turmaAtual]);
    // Meta do bimestre (nota mínima pelos mapões da SED, mapao.js) embaixo de cada média.
    if (typeof carregarMetasTrabalhos === 'function') carregarMetasTrabalhos();
}

// Os botões e campos passam o id entre aspas: ids gerados por novoId() têm letras e
// hífen ("mg3k2-a1b2") e, sem aspas, o onclick vira uma conta e quebra. Aqui o id volta
// ao valor gravado no estudante (número ou texto), para não mudar o tipo nos registros.
function idEstudanteGravado(id) {
    const est = (data.estudantes || []).find(e => String(e.id) === String(id));
    return est ? est.id : id;
}

async function salvarNota(trabalhoId, estudanteId, valor, valorAoEntrar) {
    estudanteId = idEstudanteGravado(estudanteId);
    if (!data.notas) data.notas = [];
    // Passou pela célula sem digitar nada: não grava. Sem isto, a célula de um colega de
    // grupo que ainda mostrava vazio (a nota do grupo chegou enquanto o cursor estava
    // nela) gravava "vazio" ao sair e apagava a nota do grupo inteiro.
    if (valorAoEntrar !== undefined && String(valor == null ? '' : valor).trim() === String(valorAoEntrar).trim()) return;
    // Estudante num grupo desta atividade (e sem nota própria): a nota vai para o grupo todo
    const trabalhoDoGrupo = (data.trabalhos || []).find(t => t.id == trabalhoId);
    const grupo = trabalhoDoGrupo ? grupoDoEstudante(trabalhoDoGrupo, estudanteId) : null;
    if (grupo) return salvarNotaNoGrupo(trabalhoDoGrupo, grupo, estudanteId, String(valor == null ? '' : valor).trim());
    let nota = data.notas.find(n => n.id_trabalho == trabalhoId && n.id_estudante == estudanteId);
    if (nota) {
        if (String(nota.valor) === String(valor).trim()) return;
        nota.valor = String(valor).trim();
        carimbarRegistro(nota);
    } else {
        if (valor === "" || valor === null || valor === undefined) return;
        data.notas.push(carimbarRegistro({ id: novoId(), id_trabalho: trabalhoId, id_estudante: estudanteId, valor: String(valor).trim() }));
    }
    await persistirDados();
    // Atualiza apenas a média do estudante no DOM para não perder o foco no input
    recalcularMediaUI(estudanteId);
}

function abrirModalNovoTrabalho(trabalhoId = null) {
    const modal = document.getElementById('modalNovoTrabalho');
    const t = trabalhoId ? data.trabalhos.find(x => x.id == trabalhoId) : null;

    modal.querySelector('.modal-content').innerHTML = `
        <h3>${t ? 'Editar Atividade' : 'Nova Atividade'}</h3>
        <form onsubmit="salvarTrabalho(event)">
            <input type="hidden" id="trabalhoIdEdit" value="${trabalhoId || ''}">
            <label>Título da Atividade:
                <input type="text" id="trabalhoTitulo" required value="${t ? t.titulo : ''}" placeholder="Ex: Prova Mensal">
            </label>
            
            <label>Bimestre:
                <select id="trabalhoBimestre">
                    ${[1, 2, 3, 4].map(b => `<option value="${b}" ${(t ? (parseInt(t.bimestre) || 1) : currentBimestreTrabalhos) === b ? 'selected' : ''}>${b}º Bimestre</option>`).join('')}
                </select>
            </label>
            ${t ? `<p style="font-size:11px; color:#5f6b7f; margin:-6px 0 12px 0;">Ao mudar o bimestre, a atividade é movida com todas as notas e critérios já lançados.${(t.tipo === 'compensacao' || t.tipo === 'caderno_auto' || t.tipo === 'participacao') ? ' Notas ainda não ajustadas à mão passam a ser calculadas pelos registros do novo bimestre.' : ''}</p>` : ''}

            <label>Tipo de Avaliação:
                <select id="trabalhoTipo" onchange="toggleCamposTrabalho(this.value)" ${t ? 'disabled' : ''}>
                    <option value="comum" ${t?.tipo === 'comum' ? 'selected' : ''}>Comum (Nota Direta)</option>
                    <option value="colar" ${t?.tipo === 'colar' ? 'selected' : ''}>Colar do Excel (Nome + Nota)</option>
                    <option value="rubrica" ${t?.tipo === 'rubrica' ? 'selected' : ''}>Rubrica (Critérios Ponderados)</option>
                    <option value="compensacao" ${t?.tipo === 'compensacao' ? 'selected' : ''}>Compensação de Faltas</option>
                    <option value="caderno_auto" ${t?.tipo === 'caderno_auto' ? 'selected' : ''}>Caderno (Automático)</option>
                    <option value="participacao" ${t?.tipo === 'participacao' ? 'selected' : ''}>Participação (Automático)</option>
                    ${t?.tipo === 'avaliacao_gestor' ? `<option value="avaliacao_gestor" selected>Avaliação do Gestor (Automático)</option>` : ''}
                </select>
            </label>

            <div id="campoPesoComum">
                <label>Peso Total (Valor):
                    <input type="number" id="trabalhoPeso" step="0.1" value="${t ? t.peso : '10'}">
                </label>
            </div>

            <div id="camposColar" style="display:none; margin-top:15px; background:#f0fff4; padding:15px; border-radius:8px; border:1px solid #c6f6d5;">
                <p style="font-size:12px; color:#276749; margin:0 0 8px 0;">Copie do Excel as duas colunas (nome do estudante e nota) e cole abaixo, uma linha por estudante. O sistema identifica cada estudante pelo nome e lança a nota.${t ? ' Colar de novo substitui as notas dos estudantes encontrados; deixe vazio para manter as atuais.' : ''}</p>
                <textarea id="trabalhoColarTexto" rows="10" placeholder="AGATHA SOARES DA SILVA&#9;8.5&#10;ALICIA OLIVEIRA DE ANDRADE&#9;9.5" oninput="previaColarNotas()" style="width:100%; box-sizing:border-box; font-family:monospace; font-size:12px; padding:8px;"></textarea>
                <div id="previaColar" style="font-size:12px; margin-top:8px;"></div>
            </div>

            <div id="camposRubrica" style="display:none; margin-top:15px; background:#f6f8fb; padding:15px; border-radius:8px; border:1px solid #e3e8ef;">
                <p style="font-size:12px; color:#3d4759; margin-bottom:10px;">Defina os critérios e seus pesos. A nota final será a soma das rubricas marcadas.</p>
                <div id="listaRubricasInputs"></div>
                <button type="button" class="btn btn-sm btn-secondary" onclick="adicionarRubricaInput()">+ Adicionar Critério</button>
            </div>
            
            <div id="infoCompensacao" style="display:none; margin-top:15px; background:#edf3fd; padding:15px; border-radius:8px; border:1px solid #d3e2fa;">
                <p style="font-size:12px; color:#1b4488; margin:0;">Esta atividade terá peso 10. A nota será calculada automaticamente com base nas entregas de compensação do bimestre.</p>
            </div>

            <div id="infoCadernoAuto" style="display:none; margin-top:15px; background:#f0fff4; padding:15px; border-radius:8px; border:1px solid #c6f6d5;">
                <p style="font-size:12px; color:#276749; margin:0;">A nota será calculada com base nos registros da aba "Caderno": inicia em 10, -1 por "Não Realizou" e -0,5 por "Incompleto".</p>
            </div>

            <div id="infoParticipacao" style="display:none; margin-top:15px; background:#fff5f5; padding:15px; border-radius:8px; border:1px solid #feb2b2;">
                <p style="font-size:12px; color:#c53030; margin:0;">Inicia em 10. Queda para 5 se faltas > 30%. Deduções: -2 por Ocorrência Rápida e -3 por Disciplinar.</p>
                <p style="font-size:12px; color:#c53030; margin:0;">Inicia em 10. Queda para 5 se faltas > 30%. Deduções: -2 por Ocorrência Rápida, -3 por Disciplinar, -0,5 por Engajamento Médio (M) e -1 por Não desenvolveu (N).</p>
            </div>

            <div id="infoAvaliacaoGestor" style="display:none; margin-top:15px; background:#faf5ff; padding:15px; border-radius:8px; border:1px solid #e9d8fd;">
                <p style="font-size:12px; color:#553c9a; margin:0 0 10px 0;">Puxa as notas de uma avaliação enviada pela gestão (ex: Prova Paulista). Se sua disciplina não foi testada nessa avaliação, a nota do aluno será a média geral dele nas disciplinas que foram.</p>
                <label>Avaliação:
                    <select id="trabalhoAvaliacaoGestorRef">
                        ${getAvaliacoesGestorDaTurma().map(a => `<option value="${a.id}" ${t?.id_avaliacao_gestor == a.id ? 'selected' : ''}>${a.nome} (${a.bimestre}º Bim.)</option>`).join('') || '<option value="">Nenhuma avaliação da gestão encontrada para esta turma</option>'}
                    </select>
                </label>
            </div>

            ${(t && (t.tipo === 'compensacao' || t.tipo === 'caderno_auto' || t.tipo === 'participacao' || t.tipo === 'avaliacao_gestor')) ? `
                <div style="margin-top:15px; padding:12px; background:#fff5f5; border:1px solid #feb2b2; border-radius:8px; text-align:center;">
                    <p style="font-size:11px; color:#c53030; margin-bottom:10px; font-weight:bold;">⚠️ Ajustes manuais detectados?</p>
                    <p style="font-size:10px; color:#742a2a; margin-bottom:10px;">Clique abaixo para apagar suas edições manuais e voltar a seguir o cálculo dinâmico do sistema.</p>
                    <button type="button" class="btn btn-sm btn-danger" onclick="recalcularNotasAtividade(${t.id})">🔄 Restaurar Cálculo Automático</button>
                </div>
            ` : ''}

            <div style="margin-top:20px; display:flex; justify-content:flex-end; gap:10px;">
                <button type="button" class="btn btn-secondary" onclick="closeModal('modalNovoTrabalho')">Cancelar</button>
                <button type="submit" class="btn btn-primary">Salvar Atividade</button>
            </div>
        </form>
    `;
    if (t && t.tipo === 'rubrica') {
        toggleCamposTrabalho('rubrica');
        const container = document.getElementById('listaRubricasInputs');
        container.innerHTML = '';
        t.rubricas.forEach(r => adicionarRubricaInput(r.nome, r.peso));
    } else if (t && t.tipo === 'compensacao') {
        toggleCamposTrabalho('compensacao');
    } else if (t && t.tipo === 'caderno_auto') {
        toggleCamposTrabalho('caderno_auto');
    } else if (t && t.tipo === 'participacao') {
        toggleCamposTrabalho('participacao');
    } else if (t && t.tipo === 'avaliacao_gestor') {
        toggleCamposTrabalho('avaliacao_gestor');
    } else if (t && t.tipo === 'colar') {
        toggleCamposTrabalho('colar');
    } else if (!t) {
        toggleCamposTrabalho('comum');
    }

    // Se estiver editando uma compensação, o tipo não pode ser alterado
    if (t && (t.tipo === 'compensacao' || t.tipo === 'caderno_auto' || t.tipo === 'participacao' || t.tipo === 'avaliacao_gestor')) {
        document.getElementById('trabalhoTipo').disabled = true;
    }

    showModal('modalNovoTrabalho');
}

function toggleCamposTrabalho(tipo) {
    document.getElementById('campoPesoComum').style.display = (tipo === 'rubrica' || tipo === 'compensacao' || tipo === 'caderno_auto' || tipo === 'participacao' || tipo === 'avaliacao_gestor') ? 'none' : 'block';
    document.getElementById('camposRubrica').style.display = tipo === 'rubrica' ? 'block' : 'none';
    document.getElementById('camposColar').style.display = tipo === 'colar' ? 'block' : 'none';
    document.getElementById('infoCompensacao').style.display = tipo === 'compensacao' ? 'block' : 'none';
    document.getElementById('infoCadernoAuto').style.display = tipo === 'caderno_auto' ? 'block' : 'none';
    document.getElementById('infoParticipacao').style.display = tipo === 'participacao' ? 'block' : 'none';
    document.getElementById('infoAvaliacaoGestor').style.display = tipo === 'avaliacao_gestor' ? 'block' : 'none';

    if (tipo === 'rubrica' && document.getElementById('listaRubricasInputs').children.length === 0) {
        adicionarRubricaInput();
    }
}

function adicionarRubricaInput(nome = '', peso = '') {
    const container = document.getElementById('listaRubricasInputs');
    const id = container.children.length + 1;
    const div = document.createElement('div');
    div.style = "display:flex; gap:10px; margin-bottom:8px; align-items:center;";
    div.innerHTML = `
        <span style="font-weight:bold; color:#5f6b7f; width:20px;">${id}.</span>
        <input type="text" class="rubrica-nome" placeholder="Nome do critério" value="${nome}" style="flex:2; padding:5px; font-size:13px;">
        <input type="number" class="rubrica-peso" placeholder="Peso" step="0.1" value="${peso}" style="flex:1; padding:5px; font-size:13px;">
        <button type="button" class="btn btn-xs btn-danger" onclick="this.parentElement.remove()" style="padding:0 8px;">×</button>
    `;
    container.appendChild(div);
}

// --- COLAR NOTAS DO EXCEL ---
// Cada linha "NOME<tab>NOTA" (ou nome seguido da nota separados por espaço/;) vira a nota
// do estudante da turma com o mesmo nome. Acento, caixa e espaços sobrando não importam.
function normNomeColar(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function interpretarNotasColadas(texto, estudantes) {
    const porNome = {};
    estudantes.forEach(e => {
        const k = normNomeColar(e.nome_completo);
        (porNome[k] = porNome[k] || []).push(e);
    });
    const achados = [], naoEncontrados = [], semNota = [];
    const usados = new Set();
    String(texto || '').split(/\r?\n/).forEach(linha => {
        if (!linha.trim()) return;
        let nome, nota;
        const cols = linha.split('\t').map(c => c.trim()).filter(c => c !== '');
        if (cols.length >= 2) {
            nome = cols[0];
            nota = cols[cols.length - 1];
        } else {
            const m = linha.trim().match(/^(.*?)[\s;]+(-?\d+(?:[.,]\d+)?)$/);
            if (m) { nome = m[1]; nota = m[2]; } else { nome = linha.trim(); nota = ''; }
        }
        const notaNum = parseFloat(String(nota).replace(',', '.'));
        if (isNaN(notaNum)) { semNota.push(linha.trim()); return; }
        const k = normNomeColar(nome);
        let cand = porNome[k] || [];
        // Nome cortado ou completado numa das pontas (ex.: célula estreita no Excel):
        // aceita só quando um único estudante da turma bate.
        if (cand.length === 0 && k.length >= 8) {
            cand = estudantes.filter(e => {
                const n = normNomeColar(e.nome_completo);
                return n.startsWith(k) || k.startsWith(n);
            });
        }
        if (cand.length === 1 && !usados.has(String(cand[0].id))) {
            usados.add(String(cand[0].id));
            achados.push({ estudante: cand[0], nome: nome, valor: String(notaNum).replace('.', ',') });
        } else {
            naoEncontrados.push(nome + (cand.length > 1 ? ' (mais de um estudante com esse nome)' : (cand.length === 1 ? ' (repetido)' : '')));
        }
    });
    const semLinha = estudantes.filter(e => !usados.has(String(e.id)));
    return { achados, naoEncontrados, semNota, semLinha };
}

function estudantesDaTurmaParaNotas() {
    return (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e));
}

function previaColarNotas() {
    const box = document.getElementById('previaColar');
    const texto = document.getElementById('trabalhoColarTexto').value;
    if (!box) return;
    if (!texto.trim()) { box.innerHTML = ''; return; }
    const r = interpretarNotasColadas(texto, estudantesDaTurmaParaNotas());
    const lista = (itens) => itens.slice(0, 30).map(x => `<li>${escapeHtmlColar(x)}</li>`).join('') + (itens.length > 30 ? `<li>… e mais ${itens.length - 30}</li>` : '');
    box.innerHTML = `
        <div style="color:#276749; font-weight:bold;">✔ ${r.achados.length} estudante(s) identificado(s)</div>
        ${r.naoEncontrados.length ? `<div style="color:#c53030; margin-top:6px;"><strong>✖ ${r.naoEncontrados.length} nome(s) não encontrado(s) nesta turma (ignorados):</strong><ul style="margin:4px 0 0 18px; padding:0;">${lista(r.naoEncontrados)}</ul></div>` : ''}
        ${r.semNota.length ? `<div style="color:#b7791f; margin-top:6px;"><strong>⚠ ${r.semNota.length} linha(s) sem nota (ignoradas):</strong><ul style="margin:4px 0 0 18px; padding:0;">${lista(r.semNota)}</ul></div>` : ''}
        ${r.semLinha.length ? `<div style="color:#5f6b7f; margin-top:6px;"><strong>${r.semLinha.length} estudante(s) da turma ficaram sem nota colada:</strong><ul style="margin:4px 0 0 18px; padding:0;">${lista(r.semLinha.map(e => e.nome_completo))}</ul></div>` : ''}
    `;
}

function escapeHtmlColar(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

async function salvarTrabalho(e) {
    e.preventDefault();
    const idEdit = document.getElementById('trabalhoIdEdit').value;
    const titulo = document.getElementById('trabalhoTitulo').value;
    const tipo = document.getElementById('trabalhoTipo').value;
    const bimestre = parseInt(document.getElementById('trabalhoBimestre').value) || currentBimestreTrabalhos;
    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e));
    
    let pesoTotal = 0;
    let rubricas = [];
    let idAvaliacaoGestor = null;

    if (tipo === 'rubrica') {
        const nomes = document.querySelectorAll('.rubrica-nome');
        const pesos = document.querySelectorAll('.rubrica-peso');
        nomes.forEach((input, i) => {
            if (input.value) {
                const w = parseFloat(pesos[i].value) || 0;
                rubricas.push({ id: i + 1, nome: input.value, peso: w });
                pesoTotal += w;
            }
        });
    } else if (tipo === 'compensacao' || tipo === 'caderno_auto' || tipo === 'participacao') {
        pesoTotal = 10; // Peso fixo para compensação
        rubricas = []; // Sem rubricas para compensação
    } else if (tipo === 'avaliacao_gestor') {
        pesoTotal = 10; // Peso fixo, mesma convenção dos demais tipos automáticos
        rubricas = [];
        idAvaliacaoGestor = document.getElementById('trabalhoAvaliacaoGestorRef').value;
        if (!idAvaliacaoGestor) return alert('Selecione uma avaliação da gestão.');
    } else {
        pesoTotal = parseFloat(document.getElementById('trabalhoPeso').value) || 0;
    }

    // Colar do Excel: confere os nomes antes de gravar qualquer coisa
    let colados = null;
    if (tipo === 'colar') {
        const texto = document.getElementById('trabalhoColarTexto').value;
        if (texto.trim()) {
            colados = interpretarNotasColadas(texto, estudantes);
            if (colados.achados.length === 0) return alert('Nenhum estudante desta turma foi identificado no texto colado. Confira se copiou as colunas de nome e nota.');
            if (colados.naoEncontrados.length && !confirm(`${colados.achados.length} nota(s) serão lançadas.\n${colados.naoEncontrados.length} nome(s) não foram encontrados nesta turma e serão ignorados:\n\n${colados.naoEncontrados.slice(0, 15).join('\n')}${colados.naoEncontrados.length > 15 ? '\n…' : ''}\n\nContinuar?`)) return;
        } else if (!idEdit) {
            return alert('Cole as linhas do Excel (nome e nota) na caixa de texto.');
        }
    }

    if (!data.trabalhos) data.trabalhos = [];
    let idTrabalhoSalvo = idEdit;

    if (idEdit) {
        const t = data.trabalhos.find(x => x.id == idEdit);
        if (t) {
            carimbarRegistro(t);
            t.titulo = titulo;
            t.peso = pesoTotal; // Atualiza peso (será 10 para compensação)
            t.rubricas = rubricas; // Atualiza rubricas (vazio para compensação)
            if (t.tipo === 'avaliacao_gestor') t.id_avaliacao_gestor = idAvaliacaoGestor;
            // Mudar o bimestre só troca o campo da atividade: as notas (e rubricas marcadas)
            // apontam para o id dela, então vão junto sem copiar nem apagar nada.
            if ((parseInt(t.bimestre) || 1) !== bimestre) {
                t.bimestre = bimestre;
                currentBimestreTrabalhos = bimestre;
            }

            if (t.tipo === 'rubrica') {
                atualizarNotasRubricaPosEdicao(t.id);
            }
        }
    } else { // Nova atividade
        const novoTrabalho = {
            id: Date.now(),
            id_turma: turmaAtual,
            titulo: titulo,
            tipo: tipo,
            peso: pesoTotal,
            rubricas: rubricas,
            bimestre: bimestre,
            anoLetivo: anoLetivoDeHoje()
        };
        if (tipo === 'avaliacao_gestor') novoTrabalho.id_avaliacao_gestor = idAvaliacaoGestor;
        data.trabalhos.push(novoTrabalho);
        idTrabalhoSalvo = novoTrabalho.id;
        currentBimestreTrabalhos = bimestre;
    }

    if (colados) {
        if (!data.notas) data.notas = [];
        const idT = Number(idTrabalhoSalvo);
        colados.achados.forEach(a => {
            const nota = data.notas.find(n => n.id_trabalho == idT && n.id_estudante == a.estudante.id);
            if (nota) { nota.valor = a.valor; carimbarRegistro(nota); }
            else data.notas.push(carimbarRegistro({ id: novoId(), id_trabalho: idT, id_estudante: a.estudante.id, valor: a.valor }));
        });
    }
    
    await persistirDados();
    closeModal('modalNovoTrabalho');
    renderTrabalhos();
    if (colados) alert(`${colados.achados.length} nota(s) lançada(s).` + (colados.semLinha.length ? `\n${colados.semLinha.length} estudante(s) da turma ficaram sem nota.` : ''));
}

// --- IMPORTAR ATIVIDADES DE OUTRA TURMA ---
// Copia só a estrutura (título, tipo, peso, critérios da rubrica). Notas, rubricas
// marcadas e ajustes ficam na turma de origem: a cópia nasce vazia.
const TIPOS_ATIVIDADE_ROTULO = { comum: 'Comum', colar: 'Colar do Excel', rubrica: 'Rubrica', compensacao: 'Compensação',
    caderno_auto: 'Caderno', participacao: 'Participação', avaliacao_gestor: 'Avaliação do Gestor' };

function abrirModalImportarAtividades() {
    const turmas = (data.turmas || []).filter(t => t.id != turmaAtual);
    const grupos = turmas.map(tu => ({
        turma: tu,
        atividades: (data.trabalhos || []).filter(t => t.id_turma == tu.id)
            .sort((a, b) => (parseInt(a.bimestre) || 1) - (parseInt(b.bimestre) || 1) || a.id - b.id)
    })).filter(g => g.atividades.length);

    const descricao = t => {
        const partes = [TIPOS_ATIVIDADE_ROTULO[t.tipo] || t.tipo, `${parseInt(t.bimestre) || 1}º bim.`, `peso ${t.peso}`];
        if (t.tipo === 'rubrica') partes.push(`${(t.rubricas || []).length} critério(s): ${(t.rubricas || []).map(r => escapeHtmlColar(r.nome)).join(', ')}`);
        return partes.join(' · ');
    };

    const modal = document.getElementById('modalNovoTrabalho');
    modal.querySelector('.modal-content').innerHTML = `
        <h3>📥 Importar atividades de outra turma</h3>
        <p style="font-size:12px; color:#5f6b7f; margin-top:0;">Copia o nome, o tipo, o peso e os critérios das rubricas. <strong>As notas não são copiadas</strong>: as atividades chegam vazias nesta turma.</p>
        ${grupos.length === 0 ? '<p class="empty-state">Nenhuma outra turma tem atividades criadas.</p>' : `
            <label>Turma de origem:
                <select id="importarTurmaOrigem" onchange="document.querySelectorAll('.importar-grupo').forEach(d => d.style.display = d.dataset.turma === this.value ? 'block' : 'none')">
                    ${grupos.map((g, i) => `<option value="${g.turma.id}" ${i === 0 ? 'selected' : ''}>${escapeHtmlColar(g.turma.nome)}${g.turma.disciplina ? ' - ' + escapeHtmlColar(g.turma.disciplina) : ''} (${g.atividades.length})</option>`).join('')}
                </select>
            </label>
            ${grupos.map((g, i) => `
                <div class="importar-grupo" data-turma="${g.turma.id}" style="display:${i === 0 ? 'block' : 'none'}; max-height:300px; overflow-y:auto; border:1px solid #e3e8ef; border-radius:8px; padding:8px; margin-top:8px;">
                    <label style="display:flex; gap:8px; align-items:center; font-size:12px; color:#3d4759; border-bottom:1px solid #e3e8ef; padding-bottom:6px; margin-bottom:6px;">
                        <input type="checkbox" onchange="this.closest('.importar-grupo').querySelectorAll('.importar-item').forEach(c => c.checked = this.checked)"> Selecionar todas
                    </label>
                    ${g.atividades.map(t => `
                        <label style="display:flex; gap:8px; align-items:flex-start; padding:6px 0; cursor:pointer;">
                            <input type="checkbox" class="importar-item" value="${t.id}" style="margin-top:3px;">
                            <span><strong>${escapeHtmlColar(t.titulo)}</strong><br><span style="font-size:11px; color:#5f6b7f;">${descricao(t)}</span></span>
                        </label>
                    `).join('')}
                </div>
            `).join('')}
            <label style="margin-top:12px;">Colocar no bimestre:
                <select id="importarBimestreDestino">
                    <option value="mesmo">O mesmo da atividade original</option>
                    ${[1, 2, 3, 4].map(b => `<option value="${b}" ${b === currentBimestreTrabalhos ? 'selected' : ''}>${b}º Bimestre</option>`).join('')}
                </select>
            </label>
        `}
        <div style="margin-top:20px; display:flex; justify-content:flex-end; gap:10px;">
            <button type="button" class="btn btn-secondary" onclick="closeModal('modalNovoTrabalho')">Cancelar</button>
            ${grupos.length ? '<button type="button" class="btn btn-primary" onclick="importarAtividadesSelecionadas()">Importar selecionadas</button>' : ''}
        </div>
    `;
    showModal('modalNovoTrabalho');
}

async function importarAtividadesSelecionadas() {
    const origem = document.getElementById('importarTurmaOrigem').value;
    const grupo = document.querySelector(`.importar-grupo[data-turma="${origem}"]`);
    const ids = Array.from(grupo.querySelectorAll('.importar-item:checked')).map(c => c.value);
    if (!ids.length) return alert('Marque pelo menos uma atividade.');
    const destinoBim = document.getElementById('importarBimestreDestino').value;
    const avaliacoesDaTurma = getAvaliacoesGestorDaTurma().map(a => String(a.id));

    if (!data.trabalhos) data.trabalhos = [];
    const base = Date.now();
    const puladas = [];
    let importadas = 0;
    ids.forEach(id => {
        const orig = data.trabalhos.find(t => t.id == id);
        if (!orig) return;
        // Avaliação do gestor só vale se a mesma avaliação foi aplicada nesta turma
        if (orig.tipo === 'avaliacao_gestor' && !avaliacoesDaTurma.includes(String(orig.id_avaliacao_gestor))) {
            puladas.push(orig.titulo);
            return;
        }
        const copia = {
            id: base + importadas,
            id_turma: turmaAtual,
            titulo: orig.titulo,
            tipo: orig.tipo || 'comum',
            peso: orig.peso,
            rubricas: (orig.rubricas || []).map(r => ({ id: r.id, nome: r.nome, peso: r.peso })),
            bimestre: destinoBim === 'mesmo' ? (parseInt(orig.bimestre) || 1) : parseInt(destinoBim),
            anoLetivo: anoLetivoDeHoje()
        };
        if (orig.tipo === 'avaliacao_gestor') copia.id_avaliacao_gestor = orig.id_avaliacao_gestor;
        data.trabalhos.push(copia);
        importadas++;
    });

    if (importadas) {
        if (destinoBim !== 'mesmo') currentBimestreTrabalhos = parseInt(destinoBim);
        await persistirDados();
    }
    closeModal('modalNovoTrabalho');
    renderTrabalhos();
    alert(`${importadas} atividade(s) importada(s).` + (puladas.length ? `\n\nNão importadas (a avaliação da gestão não foi aplicada nesta turma):\n${puladas.join('\n')}` : ''));
}

async function toggleRubrica(trabalhoId, estudanteId, rubricId, isChecked) {
    estudanteId = idEstudanteGravado(estudanteId);
    if (!data.notas) data.notas = [];
    const trabalhoDoGrupo = (data.trabalhos || []).find(t => t.id == trabalhoId);
    const grupoRub = trabalhoDoGrupo ? grupoDoEstudante(trabalhoDoGrupo, estudanteId) : null;
    if (grupoRub && !notaPropriaDe(trabalhoId, estudanteId)) return marcarRubricaNoGrupo(trabalhoDoGrupo, grupoRub, estudanteId, rubricId, isChecked);
    let nota = data.notas.find(n => n.id_trabalho == trabalhoId && n.id_estudante == estudanteId);
    const trabalho = data.trabalhos.find(t => t.id == trabalhoId);
    
    if (!nota) {
        nota = { id: novoId(), id_trabalho: trabalhoId, id_estudante: estudanteId, valor: 0, rubricas_marcadas: [] };
        data.notas.push(nota);
    }
    
    if (!nota.rubricas_marcadas) nota.rubricas_marcadas = [];
    
    if (isChecked) {
        if (!nota.rubricas_marcadas.includes(rubricId)) nota.rubricas_marcadas.push(rubricId);
    } else {
        nota.rubricas_marcadas = nota.rubricas_marcadas.filter(id => id != rubricId);
    }
    
    let total = 0;
    trabalho.rubricas.forEach(r => { if (nota.rubricas_marcadas.includes(r.id)) total += parseFloat(String(r.peso).replace(',', '.')) || 0; });
    nota.valor = total;
    carimbarRegistro(nota);

    const totalEl = document.getElementById(`rub-total-${trabalhoId}-${estudanteId}`);
    if (totalEl) totalEl.textContent = total.toFixed(1).replace('.0', '').replace('.', ',');

    await persistirDados();
    recalcularMediaUI(estudanteId);
}

async function atualizarNotasRubricaPosEdicao(trabalhoId) {
    const trabalho = data.trabalhos.find(t => t.id == trabalhoId);
    if (!trabalho || trabalho.tipo !== 'rubrica') return;
    
    (data.notas || []).forEach(nota => {
        if (nota.id_trabalho == trabalhoId && nota.rubricas_marcadas) {
            let novoTotal = 0;
            trabalho.rubricas.forEach(r => {
                if (nota.rubricas_marcadas.includes(r.id)) {
                    novoTotal += parseFloat(String(r.peso).replace(',', '.')) || 0;
                }
            });
            if (nota.valor !== novoTotal) { nota.valor = novoTotal; carimbarRegistro(nota); }
        }
    });
}

// Função auxiliar para recalcular e atualizar a média e o badge de atestados na UI
function recalcularMediaUI(estudanteId) {
    const trabalhos = (data.trabalhos || []).filter(t => t.id_turma == turmaAtual && (t.bimestre == currentBimestreTrabalhos || (!t.bimestre && currentBimestreTrabalhos == 1)));
    const notas = data.notas || [];
    let somaPesos = 0, somaProdutos = 0;

    trabalhos.forEach(t => {
        const n = notas.find(nota => nota.id_trabalho == t.id && nota.id_estudante == estudanteId);
        let valor = (n && n.valor !== undefined) ? n.valor : '';
        
        // Aplica a mesma lógica de sugestão dinâmica na média
        if (valor === '') {
            if (t.tipo === 'compensacao') valor = getNotaCompensacao(estudanteId, currentBimestreTrabalhos);
            if (t.tipo === 'caderno_auto') valor = getNotaCaderno(estudanteId, currentBimestreTrabalhos);
            if (t.tipo === 'participacao') valor = getNotaParticipacao(estudanteId, currentBimestreTrabalhos);
            if (t.tipo === 'avaliacao_gestor') {
                const turmaObj = (data.turmas || []).find(tu => tu.id == turmaAtual);
                valor = getNotaAvaliacaoGestor(estudanteId, t.id_avaliacao_gestor, turmaObj ? turmaObj.disciplina : '');
            }
        }

        const peso = parseFloat(t.peso) || 0;
        const parsed = parseFloat(valor.toString().replace(',', '.'));
        const valorNum = (!isNaN(parsed)) ? parsed : 0;
        somaProdutos += valorNum * peso;
        somaPesos += peso;
    });
    const media = somaPesos > 0 ? (somaProdutos / somaPesos).toFixed(1) : '-';
    const el = document.getElementById(`media-est-current-${estudanteId}`);

    if (el) {
        const span = el.querySelector('.media-valor');
        if (span) span.textContent = media; else el.textContent = media;
        el.dataset.media = media;
        el.style.color = (media !== '-' && parseFloat(media) < 5) ? '#e53e3e' : '#1c2536';
        if (typeof pintarMetasTrabalhos === 'function') pintarMetasTrabalhos(estudanteId);
    }
}

async function recalcularNotasAtividade(trabalhoId) {
    if (!confirm('Deseja remover todos os ajustes manuais desta atividade? Ela voltará a ser calculada automaticamente com base nas entregas e faltas.')) return;
    
    if (data.notas) {
        // Remove as notas salvas para este trabalho, forçando o sistema a usar o cálculo dinâmico novamente
        data.notas = data.notas.filter(n => n.id_trabalho != trabalhoId);
        await persistirDados();
    }
    
    closeModal('modalNovoTrabalho');
    renderTrabalhos();
    alert('Notas restauradas para o modo automático!');
}

function removerTrabalho(id) {
    if (confirm('Excluir esta atividade e todas as notas vinculadas a ela?')) {
        data.trabalhos = data.trabalhos.filter(t => t.id != id);
        if (data.notas) data.notas = data.notas.filter(n => n.id_trabalho != id);
        persistirDados();
        renderTrabalhos();
    }
}

// --- TRABALHO EM GRUPO: A NOTA DE UM VAI PARA O GRUPO TODO ---
// Cada atividade (Comum, Colar do Excel ou Rubrica) pode ter grupos de estudantes,
// guardados nela mesma: t.grupos = [{ id, nome, membros: [ids], nota }]. As notas
// continuam uma por estudante em data.notas (média, cópia e Sala do Futuro não mudam).
// Lançar a nota de um estudante do grupo lança a mesma para os outros; quem tem
// "nota própria" (nota.notaPropria) não é mexido e só muda quando o professor digita nele.
// Logo depois de lançar aparece "Só para Fulano", que desfaz nos outros e deixa a nota
// própria só nele. Grupos de uma atividade podem ser copiados para outra da turma.
const TIPOS_COM_GRUPO = ['comum', 'colar', 'rubrica'];

// Carimbo de alteração. Na junção entre aparelhos (unirCamadaPessoal, shared.js), quando
// o mesmo registro existe dos dois lados vale o de `atualizadoEm` mais novo; sem carimbo
// vale sempre a cópia do aparelho que abre. Por isso a atividade que ganhou grupos (e as
// notas mudadas) precisam do carimbo, senão o outro aparelho fica com a cópia sem grupos
// e ainda a sobe de volta para a nuvem.
function carimbarRegistro(r) {
    if (r && typeof r === 'object') r.atualizadoEm = new Date().toISOString();
    return r;
}

// Carimba a atividade e as notas dos estudantes indicados (ou de todos dos grupos dela).
function carimbarAtividade(t, ids) {
    if (!t) return;
    carimbarRegistro(t);
    const lista = ids || [].concat(...(t.grupos || []).map(g => g.membros || []));
    lista.forEach(id => carimbarRegistro(notaDoEstudante(t.id, id)));
}
let avisoGrupoDesfazer = null;
let avisoGrupoTimer = null;

function atividadeAceitaGrupos(t) {
    return !!t && TIPOS_COM_GRUPO.includes(t.tipo || 'comum');
}

function grupoDoEstudante(t, estudanteId) {
    if (!atividadeAceitaGrupos(t)) return null;
    return (t.grupos || []).find(g => (g.membros || []).some(m => String(m) === String(estudanteId))) || null;
}

function notaDoEstudante(trabalhoId, estudanteId) {
    return (data.notas || []).find(n => n.id_trabalho == trabalhoId && String(n.id_estudante) === String(estudanteId)) || null;
}

function notaPropriaDe(trabalhoId, estudanteId) {
    const n = notaDoEstudante(trabalhoId, estudanteId);
    return !!(n && n.notaPropria);
}

function nomeCurtoEstudante(id) {
    const e = (data.estudantes || []).find(x => String(x.id) === String(id));
    return e ? String(e.nome_completo || '').split(' ')[0] : 'estudante';
}

// Etiqueta no canto da célula da planilha: nome do grupo e, se for o caso, "✎" de nota própria.
function etiquetaGrupoCelula(t, estudanteId, nota) {
    const g = grupoDoEstudante(t, estudanteId);
    if (!g) return '';
    const propria = !!(nota && nota.notaPropria);
    const nome = escapeHtmlColar(String(g.nome || 'Grupo').substring(0, 10));
    const dica = propria ? `${g.nome}: nota própria (não segue o grupo)` : `${g.nome}: a nota vai para o grupo todo`;
    return `<span class="etiqueta-grupo no-print" title="${escapeHtmlColar(dica)}" style="position:absolute; top:1px; left:3px; font-size:9px; line-height:1; pointer-events:none; color:${propria ? '#b45309' : '#6b46c1'};">${propria ? '✎ ' : '👥 '}${nome}</span>`;
}

// Fotografia das notas dos estudantes, para poder desfazer.
function retratoNotas(trabalhoId, ids) {
    const r = {};
    ids.forEach(id => {
        const n = notaDoEstudante(trabalhoId, id);
        r[String(id)] = n ? { valor: n.valor, rubricas_marcadas: n.rubricas_marcadas ? n.rubricas_marcadas.slice() : undefined, notaPropria: !!n.notaPropria } : null;
    });
    return r;
}

function voltarRetratoNotas(trabalhoId, retrato) {
    Object.keys(retrato).forEach(id => {
        const antes = retrato[id];
        const n = notaDoEstudante(trabalhoId, id);
        if (!n) return;
        carimbarRegistro(n);
        if (!antes) {
            // Apagar não passa para o outro aparelho; deixar vazia passa.
            n.valor = '';
            delete n.rubricas_marcadas;
            delete n.notaPropria;
            return;
        }
        n.valor = antes.valor;
        if (antes.rubricas_marcadas) n.rubricas_marcadas = antes.rubricas_marcadas.slice(); else delete n.rubricas_marcadas;
        if (antes.notaPropria) n.notaPropria = true; else delete n.notaPropria;
    });
}

function gravarNotaDoEstudante(trabalhoId, estudanteId, valor) {
    let n = notaDoEstudante(trabalhoId, estudanteId);
    if (n) { n.valor = valor; return carimbarRegistro(n); }
    if (valor === '') return null;
    n = carimbarRegistro({ id: novoId(), id_trabalho: trabalhoId, id_estudante: idEstudanteGravado(estudanteId), valor: valor });
    data.notas.push(n);
    return n;
}

function valorParaCelula(valor) {
    return (typeof valor === 'number') ? valor.toFixed(1).replace('.', ',').replace(',0', '') : (valor == null ? '' : String(valor));
}

// Atualiza na tela as células dos colegas sem redesenhar (não perde o foco de quem digita).
function atualizarCelulasGrupo(t, ids) {
    ids.forEach(id => {
        const n = notaDoEstudante(t.id, id);
        const input = document.querySelector(`#tabTrabalhos input[data-nota="${t.id}|${id}"]`);
        if (input) {
            const novo = valorParaCelula(n ? n.valor : '');
            if (document.activeElement !== input) input.value = novo;
            else if (input.value === (input.dataset.antes || '')) {
                // O cursor já foi para a célula do colega (Tab) e ele ainda não digitou:
                // mostra a nota do grupo ali e deixa selecionada, pronta para trocar.
                input.value = novo;
                input.dataset.antes = novo;
                try { input.select(); } catch (e) {}
            }
        }
        recalcularMediaUI(idEstudanteGravado(id));
    });
}

// Membros que seguem a nota do grupo (sem nota própria), menos o próprio autor.
function colegasQueSeguemGrupo(t, g, autorId) {
    return (g.membros || []).filter(m => String(m) !== String(autorId) && !notaPropriaDe(t.id, m));
}

async function salvarNotaNoGrupo(t, g, autorId, valor) {
    const atual = notaDoEstudante(t.id, autorId);
    // Nota própria: muda só ele. Se digitou a mesma do grupo, volta a seguir o grupo.
    if (atual && atual.notaPropria) {
        if (String(atual.valor) === valor) return;
        atual.valor = valor;
        if (valor !== '' && String(g.nota || '') === valor) delete atual.notaPropria;
        carimbarRegistro(atual);
        await persistirDados();
        recalcularMediaUI(autorId);
        if (!atual.notaPropria) renderTrabalhos();
        return;
    }
    if ((atual ? String(atual.valor) : '') === valor) return;

    const colegas = colegasQueSeguemGrupo(t, g, autorId);
    const retrato = retratoNotas(t.id, colegas);
    const notaGrupoAntes = g.nota;
    g.nota = valor;
    gravarNotaDoEstudante(t.id, autorId, valor);
    colegas.forEach(m => gravarNotaDoEstudante(t.id, m, valor));
    carimbarRegistro(t);
    // A tela primeiro: gravar na nuvem demora, e nesse meio tempo o professor já está
    // na célula do próximo colega.
    recalcularMediaUI(autorId);
    atualizarCelulasGrupo(t, colegas);
    await persistirDados();

    if (colegas.length) {
        mostrarAvisoGrupo(
            `Nota ${valor === '' ? 'apagada' : '<strong>' + escapeHtmlColar(valor) + '</strong> lançada'} para o grupo <strong>${escapeHtmlColar(g.nome)}</strong> (${colegas.length + 1} estudantes).`,
            `Só para ${escapeHtmlColar(nomeCurtoEstudante(autorId))}`,
            async () => {
                voltarRetratoNotas(t.id, retrato);
                g.nota = notaGrupoAntes;
                const n = notaDoEstudante(t.id, autorId);
                if (n) n.notaPropria = true;
                carimbarAtividade(t, [autorId].concat(colegas));
                await persistirDados();
                renderTrabalhos();
            });
    }
}

async function marcarRubricaNoGrupo(t, g, autorId, rubricId, marcado) {
    const colegas = colegasQueSeguemGrupo(t, g, autorId);
    const todos = [autorId].concat(colegas);
    const retrato = retratoNotas(t.id, todos);
    const base = notaDoEstudante(t.id, autorId);
    let marcadas = (base && base.rubricas_marcadas ? base.rubricas_marcadas : []).filter(id => id != rubricId);
    if (marcado) marcadas.push(rubricId);
    let total = 0;
    (t.rubricas || []).forEach(r => { if (marcadas.includes(r.id)) total += parseFloat(String(r.peso).replace(',', '.')) || 0; });
    todos.forEach(m => {
        let n = notaDoEstudante(t.id, m);
        if (!n) { n = { id: novoId(), id_trabalho: t.id, id_estudante: idEstudanteGravado(m), valor: 0 }; data.notas.push(n); }
        n.rubricas_marcadas = marcadas.slice();
        n.valor = total;
    });
    g.nota = String(total);
    carimbarAtividade(t, todos);
    await persistirDados();
    renderTrabalhos();
    if (colegas.length) {
        mostrarAvisoGrupo(
            `Critério ${marcado ? 'marcado' : 'desmarcado'} para o grupo <strong>${escapeHtmlColar(g.nome)}</strong> (${todos.length} estudantes).`,
            `Só para ${escapeHtmlColar(nomeCurtoEstudante(autorId))}`,
            async () => {
                const doAutor = notaDoEstudante(t.id, autorId);
                const copiaAutor = doAutor ? { valor: doAutor.valor, rubricas_marcadas: (doAutor.rubricas_marcadas || []).slice() } : null;
                const soColegas = {}; colegas.forEach(m => { soColegas[String(m)] = retrato[String(m)]; });
                voltarRetratoNotas(t.id, soColegas);
                const n = notaDoEstudante(t.id, autorId);
                if (n && copiaAutor) { n.valor = copiaAutor.valor; n.rubricas_marcadas = copiaAutor.rubricas_marcadas; n.notaPropria = true; }
                carimbarAtividade(t, todos);
                await persistirDados();
                renderTrabalhos();
            });
    }
}

// Faixa no rodapé com a ação de desfazer. Some sozinha depois de 15 s.
function mostrarAvisoGrupo(textoHtml, rotuloBotao, acao) {
    let el = document.getElementById('avisoGrupoNota');
    if (!el) {
        el = document.createElement('div');
        el.id = 'avisoGrupoNota';
        el.className = 'no-print';
        el.setAttribute('role', 'status');
        el.style.cssText = 'position:fixed; left:50%; bottom:18px; transform:translateX(-50%); width:max-content; z-index:1100; background:#1c2536; color:#fff; padding:10px 12px; border-radius:10px; box-shadow:0 6px 20px rgba(0,0,0,.25); display:flex; gap:10px; align-items:center; flex-wrap:wrap; font-size:13px; max-width:calc(100vw - 32px);';
        document.body.appendChild(el);
    }
    avisoGrupoDesfazer = acao;
    el.innerHTML = `<span>👥 ${textoHtml}</span>
        <button type="button" class="btn btn-sm" style="background:#fbbf24; color:#1c2536; border:none; font-weight:bold;" onclick="desfazerAvisoGrupo()">${rotuloBotao}</button>
        <button type="button" class="btn btn-sm" style="background:transparent; color:#cbd5e1; border:1px solid #475569;" onclick="fecharAvisoGrupo()">OK</button>`;
    el.style.display = 'flex';
    clearTimeout(avisoGrupoTimer);
    avisoGrupoTimer = setTimeout(fecharAvisoGrupo, 15000);
}

function fecharAvisoGrupo() {
    clearTimeout(avisoGrupoTimer);
    avisoGrupoDesfazer = null;
    const el = document.getElementById('avisoGrupoNota');
    if (el) el.style.display = 'none';
}

async function desfazerAvisoGrupo() {
    const acao = avisoGrupoDesfazer;
    fecharAvisoGrupo();
    if (acao) await acao();
}

// ---- Janela "👥 Grupos" da atividade
let grupoTrabalhoAberto = null;

function abrirModalGrupos(trabalhoId) {
    grupoTrabalhoAberto = trabalhoId;
    renderModalGrupos();
    showModal('modalNovoTrabalho');
}

function trabalhoDosGrupos() {
    return (data.trabalhos || []).find(t => t.id == grupoTrabalhoAberto) || null;
}

function renderModalGrupos() {
    const t = trabalhoDosGrupos();
    const modal = document.getElementById('modalNovoTrabalho');
    if (!t || !modal) return;
    const grupos = t.grupos || [];
    const estudantes = estudantesPlanilhaTrabalhos();
    const nomeDe = id => { const e = estudantes.find(x => String(x.id) === String(id)) || (data.estudantes || []).find(x => String(x.id) === String(id)); return e ? e.nome_completo : '(estudante saiu da turma)'; };
    const semGrupo = estudantes.filter(e => !grupoDoEstudante(t, e.id));
    const ehRubrica = t.tipo === 'rubrica';
    const outrasComGrupos = (data.trabalhos || []).filter(x => x.id != t.id && x.id_turma == turmaAtual && (x.grupos || []).length);
    const perfis = grupos.length ? perfisParaGrupos(t, [].concat(...grupos.map(g => g.membros || []))) : {};

    modal.querySelector('.modal-content').innerHTML = `
        <h3 style="margin-bottom:4px;">👥 Grupos — ${escapeHtmlColar(t.titulo)}</h3>
        <p style="font-size:12px; color:#5f6b7f; margin:0 0 12px 0;">${ehRubrica ? 'Marque os critérios de um estudante na planilha e eles valem para o grupo todo.' : 'Lance a nota de um estudante na planilha (ou aqui, em "Nota do grupo") e ela vai para o grupo todo.'} Para mudar a nota de um só, use o ✎ ao lado do nome ou o botão "Só para…" que aparece depois de lançar.</p>

        <div id="listaGrupos">
        ${grupos.length === 0 ? '<p class="empty-state" style="margin:8px 0;">Nenhum grupo ainda. Monte abaixo.</p>' : grupos.map(g => `
            <div class="grupo-card" data-grupo="${escapeHtmlColar(g.id)}" style="border:1px solid #e3e8ef; border-radius:8px; padding:10px; margin-bottom:10px; background:#faf8ff;">
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                    <input type="text" value="${escapeHtmlColar(g.nome)}" aria-label="Nome do grupo" onchange="renomearGrupo('${escapeHtmlColar(g.id)}', this.value)" style="flex:1; min-width:120px; font-weight:bold; margin:0;">
                    ${ehRubrica ? '' : `<div style="display:flex; align-items:center; gap:4px; font-size:12px;">Nota do grupo
                        <input type="text" class="nota-do-grupo" value="${escapeHtmlColar(g.nota || '')}" placeholder="-" style="width:60px; text-align:center; margin:0;" onchange="lancarNotaDoGrupo('${escapeHtmlColar(g.id)}', this.value)"></div>`}
                    <button type="button" class="btn btn-xs btn-danger" onclick="excluirGrupo('${escapeHtmlColar(g.id)}')" title="Desfaz o grupo. As notas já lançadas ficam.">Desfazer grupo</button>
                </div>
                ${resumoPerfilGrupoHtml(g, perfis)}
                <ul style="list-style:none; padding:0; margin:8px 0 0 0;">
                    ${(g.membros || []).map(m => {
                        const n = notaDoEstudante(t.id, m);
                        const propria = !!(n && n.notaPropria);
                        const valor = n && n.valor !== '' && n.valor != null ? valorParaCelula(n.valor) : '-';
                        return `<li class="membro-grupo" style="display:flex; align-items:center; gap:6px; padding:4px 0; border-bottom:1px dashed #e3e8ef; font-size:13px;">
                            <span style="flex:1;">${getAeePrefix((data.estudantes || []).find(x => String(x.id) === String(m)))}${escapeHtmlColar(nomeDe(m))}</span>
                            <span style="font-weight:bold; min-width:28px; text-align:center; color:${propria ? '#b45309' : '#1c2536'};" title="${propria ? 'Nota própria' : 'Segue o grupo'}">${escapeHtmlColar(valor)}</span>
                            ${propria
                                ? `<span style="font-size:11px; color:#b45309;">✎ própria</span><button type="button" class="btn btn-xs btn-secondary" onclick="voltarNotaDoGrupo('${escapeHtmlColar(String(m))}')" title="Volta a receber a nota do grupo">↺ do grupo</button>`
                                : (ehRubrica ? '' : `<button type="button" class="btn btn-xs btn-secondary" onclick="darNotaPropria('${escapeHtmlColar(String(m))}')" title="Dar uma nota diferente só para este estudante">✎</button>`)}
                            <button type="button" class="btn btn-xs btn-secondary" onclick="tirarDoGrupo('${escapeHtmlColar(String(m))}')" title="Tirar do grupo (a nota dele fica)">×</button>
                        </li>`;
                    }).join('')}
                </ul>
            </div>
        `).join('')}
        </div>

        <div style="border-top:1px solid #e3e8ef; margin-top:6px; padding-top:10px;">
            <strong style="font-size:13px;">Estudantes sem grupo (${semGrupo.length})</strong>
            ${semGrupo.length === 0 ? '<p style="font-size:12px; color:#5f6b7f; margin:6px 0;">Todos já estão em algum grupo.</p>' : `
                <div id="semGrupoLista" style="max-height:220px; overflow-y:auto; border:1px solid #e3e8ef; border-radius:8px; padding:6px 8px; margin:6px 0;">
                    ${semGrupo.map(e => `<label style="display:flex; gap:8px; align-items:center; padding:3px 0; cursor:pointer; font-size:13px;"><input type="checkbox" class="sem-grupo-item" value="${escapeHtmlColar(String(e.id))}"> ${getAeePrefix(e)}${escapeHtmlColar(e.nome_completo)}</label>`).join('')}
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <button type="button" class="btn btn-sm btn-primary" onclick="criarGrupoComMarcados()">+ Criar grupo com os marcados</button>
                    ${grupos.length ? `<select id="grupoDestino" style="width:auto; margin:0;">${grupos.map(g => `<option value="${escapeHtmlColar(g.id)}">${escapeHtmlColar(g.nome)}</option>`).join('')}</select>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="colocarMarcadosNoGrupo()">Pôr no grupo</button>` : ''}
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin-top:10px; font-size:12px;">
                    🎲 Sortear os sem grupo em grupos de
                    <input type="number" id="tamanhoSorteio" min="2" max="15" value="4" style="width:60px; margin:0;">
                    <button type="button" class="btn btn-sm btn-secondary" onclick="sortearGrupos()">Sortear</button>
                </div>
                <label style="display:flex; gap:6px; align-items:flex-start; font-size:12px; margin-top:6px; cursor:pointer;">
                    <input type="checkbox" id="sorteioEquilibrado" ${sorteioEquilibradoLigado ? 'checked' : ''} onchange="sorteioEquilibradoLigado=this.checked" style="margin-top:2px;">
                    <span>⚖️ <strong>Equilibrar</strong> pelos registros: notas, caderno, participação, faltas e ocorrências. Continua aleatório, mas cada grupo fica com desempenho parecido, quem tem mais faltas ou ocorrências fica espalhado e os estudantes AEE ficam em grupos diferentes.</span>
                </label>`}
            ${outrasComGrupos.length ? `
                <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin-top:10px; font-size:12px;">
                    📋 Usar os grupos de
                    <select id="copiarGruposDe" style="width:auto; margin:0;">${outrasComGrupos.map(x => `<option value="${x.id}">${escapeHtmlColar(x.titulo)} (${parseInt(x.bimestre) || 1}º bim., ${x.grupos.length} grupos)</option>`).join('')}</select>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="copiarGruposDeOutra()">Copiar</button>
                </div>` : ''}
        </div>

        <div style="margin-top:16px; display:flex; justify-content:flex-end;">
            <button type="button" class="btn btn-primary" onclick="closeModal('modalNovoTrabalho'); renderTrabalhos();">Pronto</button>
        </div>
    `;
}

async function salvarGruposEAtualizar(idsExtras) {
    carimbarAtividade(trabalhoDosGrupos());
    if (idsExtras) idsExtras.forEach(id => carimbarRegistro(notaDoEstudante(grupoTrabalhoAberto, id)));
    await persistirDados();
    renderModalGrupos();
    renderTrabalhos();
}

function proximoNomeGrupo(t) {
    let n = (t.grupos || []).length + 1;
    while ((t.grupos || []).some(g => g.nome === 'Grupo ' + n)) n++;
    return 'Grupo ' + n;
}

function marcadosSemGrupo() {
    return Array.from(document.querySelectorAll('#semGrupoLista .sem-grupo-item:checked')).map(c => idEstudanteGravado(c.value));
}

// Quem entra num grupo que já tem nota recebe essa nota (se não tiver nota própria).
function aplicarNotaDoGrupoEm(t, g, ids) {
    if (t.tipo === 'rubrica' || g.nota == null || g.nota === '') return;
    ids.forEach(id => { if (!notaPropriaDe(t.id, id)) gravarNotaDoEstudante(t.id, id, String(g.nota)); });
}

async function criarGrupoComMarcados() {
    const t = trabalhoDosGrupos(); if (!t) return;
    const ids = marcadosSemGrupo();
    if (!ids.length) return alert('Marque os estudantes do grupo.');
    if (!t.grupos) t.grupos = [];
    t.grupos.push({ id: novoId(), nome: proximoNomeGrupo(t), membros: ids, nota: '' });
    await salvarGruposEAtualizar();
}

async function colocarMarcadosNoGrupo() {
    const t = trabalhoDosGrupos(); if (!t) return;
    const ids = marcadosSemGrupo();
    if (!ids.length) return alert('Marque os estudantes.');
    const g = (t.grupos || []).find(x => String(x.id) === document.getElementById('grupoDestino').value);
    if (!g) return;
    g.membros = (g.membros || []).concat(ids);
    aplicarNotaDoGrupoEm(t, g, ids);
    await salvarGruposEAtualizar();
}

// ---- Sorteio equilibrado
// Cada estudante ganha um perfil tirado dos registros da turma: média das notas (todas
// as atividades do ano, menos esta), Caderno e Participação do bimestre da atividade,
// faltas no ano e ocorrências (disciplinar conta 2, rápida 1). O sorteio começa
// aleatório e troca estudantes entre grupos enquanto isso deixar os grupos mais
// parecidos entre si: desempenho médio igual e faltas/ocorrências espalhadas. Faz
// várias rodadas e escolhe ao acaso entre as melhores, então sortear de novo dá outra
// formação, também equilibrada. Sem registro nenhum (começo do ano), é sorteio puro.
let sorteioEquilibradoLigado = true;

function numeroOuNulo(v) {
    const n = parseFloat(String(v == null ? '' : v).replace(',', '.'));
    return isNaN(n) ? null : n;
}

function perfisParaGrupos(t, ids) {
    const bim = parseInt(t.bimestre) || 1;
    const anteriorBim = currentBimestreTrabalhos;
    const outras = (data.trabalhos || []).filter(x => x.id_turma == turmaAtual && x.id != t.id && (parseFloat(x.peso) || 0) > 0);
    const perfis = {};
    ids.forEach(id => {
        // Média ponderada das atividades com nota (a vazia não conta como zero aqui).
        let soma = 0, pesos = 0;
        outras.forEach(x => {
            currentBimestreTrabalhos = parseInt(x.bimestre) || 1;
            const v = numeroOuNulo(valorNotaTrabalho(x, id, notaDoEstudante(x.id, id)));
            if (v === null) return;
            const p = parseFloat(x.peso) || 0;
            soma += Math.min(10, Math.max(0, v)) * p; pesos += p;
        });
        currentBimestreTrabalhos = bim;
        let caderno = null, participacao = null;
        try { caderno = numeroOuNulo(getNotaCaderno(id, bim)); } catch (e) {}
        try { participacao = numeroOuNulo(getNotaParticipacao(id, bim)); } catch (e) {}
        // Faltas só do ano ativo; ocorrências de todos os anos (perfil e comportamento, decisão de nov/2026).
        const faltas = (data.presencas || []).filter(p => String(p.id_estudante) === String(id) && p.status === 'falta' && dataEhDoAnoAtivo(p.data)).length;
        let ocorrencias = 0;
        (data.ocorrencias || []).forEach(o => {
            if ((o.ids_estudantes || []).some(x => String(x) === String(id))) ocorrencias += (o.tipo === 'rapida' ? 1 : 2);
        });
        const est = (data.estudantes || []).find(x => String(x.id) === String(id));
        perfis[String(id)] = { media: pesos ? soma / pesos : null, caderno, participacao, faltas, ocorrencias, aee: estudanteEhAee(est) };
    });
    currentBimestreTrabalhos = anteriorBim;
    return perfis;
}

// Desempenho de 0 a 10: média do que existir entre notas, caderno e participação.
function desempenhoDoPerfil(p) {
    const v = [p.media, p.caderno, p.participacao].filter(x => x !== null && x !== undefined);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

// Monta os grupos equilibrados. ids: estudantes a dividir; qtd: quantos grupos.
// Devolve uma lista de listas de ids. `aleatorio` permite repetir o resultado no teste.
function montarGruposEquilibrados(ids, qtd, perfis, aleatorio) {
    const rnd = aleatorio || Math.random;
    const n = ids.length;
    // Medidas normalizadas (z): desempenho, faltas e ocorrências.
    const brutos = ids.map(id => {
        const p = perfis[String(id)] || {};
        return [desempenhoDoPerfil(p), p.faltas || 0, p.ocorrencias || 0];
    });
    const dims = [0, 1, 2].map(d => {
        const vals = brutos.map(b => b[d]).filter(v => v !== null);
        const media = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
        const dp = vals.length ? Math.sqrt(vals.reduce((a, b) => a + (b - media) * (b - media), 0) / vals.length) : 0;
        return brutos.map(b => (b[d] === null || dp === 0) ? 0 : (b[d] - media) / dp);
    });
    const pesoDim = [1.0, 0.6, 0.8];
    const ehAee = ids.map(id => !!(perfis[String(id)] || {}).aee);
    const tamanhos = Array.from({ length: qtd }, (_, g) => Math.floor(n / qtd) + (g < n % qtd ? 1 : 0));

    const custo = (grupo) => {
        // Para cada grupo e medida: (média do grupo)^2, pesado pelo tamanho. Grupos todos
        // iguais à turma = 0. As ocorrências ganham um extra quando se acumulam.
        let c = 0;
        for (let g = 0; g < qtd; g++) {
            const membros = grupo[g];
            for (let d = 0; d < 3; d++) {
                let soma = 0;
                membros.forEach(i => { soma += dims[d][i]; });
                const m = soma / membros.length;
                c += pesoDim[d] * m * m * membros.length;
            }
            const comOcorrencia = membros.filter(i => brutos[i][2] > 0).length;
            if (comOcorrencia > 1) c += 0.5 * (comOcorrencia - 1) * (comOcorrencia - 1);
            // AEE: um por grupo enquanto houver grupo. Pesa mais que tudo o resto; com mais
            // estudantes AEE do que grupos, o quadrado divide por igual (2 e 2, não 3 e 1).
            const aee = membros.filter(i => ehAee[i]).length;
            if (aee > 1) c += 50 * (aee - 1) * (aee - 1);
        }
        return c;
    };

    const rodada = () => {
        const ordem = ids.map((_, i) => i);
        for (let i = ordem.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ordem[i], ordem[j]] = [ordem[j], ordem[i]]; }
        const grupo = []; let k = 0;
        tamanhos.forEach(tm => { grupo.push(ordem.slice(k, k + tm)); k += tm; });
        let atual = custo(grupo);
        let semMelhora = 0;
        while (semMelhora < 300) {
            const a = Math.floor(rnd() * qtd), b = Math.floor(rnd() * qtd);
            if (a === b) { semMelhora++; continue; }
            const ia = Math.floor(rnd() * grupo[a].length), ib = Math.floor(rnd() * grupo[b].length);
            [grupo[a][ia], grupo[b][ib]] = [grupo[b][ib], grupo[a][ia]];
            const novo = custo(grupo);
            if (novo < atual - 1e-9) { atual = novo; semMelhora = 0; }
            else { [grupo[a][ia], grupo[b][ib]] = [grupo[b][ib], grupo[a][ia]]; semMelhora++; }
        }
        return { grupo, custo: atual };
    };

    const resultados = [];
    for (let r = 0; r < 12; r++) resultados.push(rodada());
    const melhor = Math.min(...resultados.map(x => x.custo));
    const bons = resultados.filter(x => x.custo <= melhor * 1.15 + 0.05);
    const escolhido = bons[Math.floor(rnd() * bons.length)];
    return escolhido.grupo.map(g => g.map(i => ids[i]));
}

// Linha embaixo do nome do grupo: como ele ficou.
function resumoPerfilGrupoHtml(g, perfis) {
    const membros = (g.membros || []).map(m => perfis[String(m)]).filter(Boolean);
    if (!membros.length) return '';
    const desemp = membros.map(desempenhoDoPerfil).filter(v => v !== null);
    const media = desemp.length ? (desemp.reduce((a, b) => a + b, 0) / desemp.length).toFixed(1).replace('.', ',') : '–';
    const faltas = membros.reduce((a, p) => a + (p.faltas || 0), 0);
    const oc = membros.filter(p => p.ocorrencias > 0).length;
    const aee = membros.filter(p => p.aee).length;
    return `<div class="resumo-grupo" style="font-size:11px; color:#5f6b7f; margin-top:6px;" title="Desempenho = média entre notas, caderno e participação dos estudantes do grupo">📊 Desempenho ${media} · Faltas ${faltas} · Com ocorrência ${oc}${aee ? ` · <span style="color:#276749; font-weight:bold;">AEE ${aee}</span>` : ''}</div>`;
}

async function sortearGrupos() {
    const t = trabalhoDosGrupos(); if (!t) return;
    const tam = Math.max(2, parseInt(document.getElementById('tamanhoSorteio').value) || 4);
    const sobra = estudantesPlanilhaTrabalhos().filter(e => !grupoDoEstudante(t, e.id)).map(e => e.id);
    if (sobra.length < 2) return alert('Precisa de pelo menos 2 estudantes sem grupo.');
    // Divide por igual: 10 alunos em grupos de 4 viram 4 + 3 + 3, não 4 + 4 + 2.
    const qtd = Math.ceil(sobra.length / tam);
    const caixa = document.getElementById('sorteioEquilibrado');
    const equilibrar = caixa ? caixa.checked : sorteioEquilibradoLigado;
    let novos;
    if (equilibrar && qtd > 1) {
        novos = montarGruposEquilibrados(sobra, qtd, perfisParaGrupos(t, sobra));
    } else {
        for (let i = sobra.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [sobra[i], sobra[j]] = [sobra[j], sobra[i]]; }
        novos = Array.from({ length: qtd }, () => []);
        sobra.forEach((id, i) => novos[i % qtd].push(id));
    }
    if (!t.grupos) t.grupos = [];
    novos.forEach(membros => t.grupos.push({ id: novoId(), nome: proximoNomeGrupo(t), membros, nota: '' }));
    await salvarGruposEAtualizar();
}

async function copiarGruposDeOutra() {
    const t = trabalhoDosGrupos(); if (!t) return;
    const origem = (data.trabalhos || []).find(x => String(x.id) === document.getElementById('copiarGruposDe').value);
    if (!origem) return;
    if ((t.grupos || []).length && !confirm('Esta atividade já tem grupos. Trocar pelos grupos de "' + origem.titulo + '"? As notas já lançadas ficam.')) return;
    const daTurma = new Set(estudantesPlanilhaTrabalhos().map(e => String(e.id)));
    t.grupos = (origem.grupos || []).map(g => ({ id: novoId(), nome: g.nome, membros: (g.membros || []).filter(m => daTurma.has(String(m))), nota: '' }))
        .filter(g => g.membros.length);
    await salvarGruposEAtualizar();
}

async function renomearGrupo(grupoId, nome) {
    const t = trabalhoDosGrupos(); if (!t) return;
    const g = (t.grupos || []).find(x => String(x.id) === String(grupoId));
    if (!g) return;
    g.nome = String(nome || '').trim() || proximoNomeGrupo(t);
    await salvarGruposEAtualizar();
}

async function excluirGrupo(grupoId) {
    const t = trabalhoDosGrupos(); if (!t) return;
    if (!confirm('Desfazer este grupo? As notas já lançadas continuam.')) return;
    t.grupos = (t.grupos || []).filter(x => String(x.id) !== String(grupoId));
    await salvarGruposEAtualizar();
}

async function tirarDoGrupo(estudanteId) {
    const t = trabalhoDosGrupos(); if (!t) return;
    const g = grupoDoEstudante(t, estudanteId);
    if (!g) return;
    g.membros = g.membros.filter(m => String(m) !== String(estudanteId));
    const n = notaDoEstudante(t.id, estudanteId);
    if (n) delete n.notaPropria;
    if (!g.membros.length) t.grupos = t.grupos.filter(x => x !== g);
    await salvarGruposEAtualizar([estudanteId]);
}

async function lancarNotaDoGrupo(grupoId, valor) {
    const t = trabalhoDosGrupos(); if (!t) return;
    const g = (t.grupos || []).find(x => String(x.id) === String(grupoId));
    if (!g) return;
    valor = String(valor || '').trim();
    g.nota = valor;
    const pulados = [];
    (g.membros || []).forEach(m => {
        if (notaPropriaDe(t.id, m)) pulados.push(nomeCurtoEstudante(m));
        else gravarNotaDoEstudante(t.id, m, valor);
    });
    await salvarGruposEAtualizar();
    if (pulados.length) mostrarAvisoGrupo(`Nota do grupo lançada. Com nota própria, não mudou: ${escapeHtmlColar(pulados.join(', '))}.`, 'Aplicar neles também', async () => {
        (g.membros || []).forEach(m => { const n = notaDoEstudante(t.id, m); if (n) delete n.notaPropria; gravarNotaDoEstudante(t.id, m, valor); });
        await salvarGruposEAtualizar();
    });
}

async function darNotaPropria(estudanteId) {
    const t = trabalhoDosGrupos(); if (!t) return;
    const atual = notaDoEstudante(t.id, estudanteId);
    const resp = prompt(`Nota só de ${nomeCurtoEstudante(estudanteId)} (o resto do grupo não muda):`, atual ? valorParaCelula(atual.valor) : '');
    if (resp === null) return;
    const n = gravarNotaDoEstudante(t.id, estudanteId, String(resp).trim()) ||
        (data.notas.push({ id: novoId(), id_trabalho: t.id, id_estudante: idEstudanteGravado(estudanteId), valor: '' }), notaDoEstudante(t.id, estudanteId));
    n.notaPropria = true;
    await salvarGruposEAtualizar();
}

async function voltarNotaDoGrupo(estudanteId) {
    const t = trabalhoDosGrupos(); if (!t) return;
    const g = grupoDoEstudante(t, estudanteId);
    const n = notaDoEstudante(t.id, estudanteId);
    if (!g || !n) return;
    delete n.notaPropria;
    if (t.tipo === 'rubrica') {
        const ref = (g.membros || []).map(m => notaDoEstudante(t.id, m)).find(x => x && x !== n && !x.notaPropria);
        if (ref) { n.rubricas_marcadas = (ref.rubricas_marcadas || []).slice(); n.valor = ref.valor; }
    } else if (g.nota != null && g.nota !== '') {
        n.valor = String(g.nota);
    }
    await salvarGruposEAtualizar();
}

// --- COMPENSAÇÕES DE AUSÊNCIAS ---
// --- FILTRO DE ESTUDANTES POR NOME NAS TELAS DE LANÇAMENTO ---
// Mostra só as linhas cujo nome contém o trecho digitado (sem diferença de acento ou
// caixa). Esconde/mostra as linhas já desenhadas, sem redesenhar a tela: assim o
// campo não perde o foco e o que está sendo digitado numa nota não se perde.
// O texto fica guardado por tela e turma e é reaplicado quando ela é redesenhada.
const filtroAlunosTexto = {};

function campoFiltroAlunos(containerId) {
    const valor = escapeHtmlColar(filtroAlunosTexto[containerId + ':' + turmaAtual] || '');
    return `
        <div class="no-print" style="display:flex; align-items:center; gap:8px; margin-bottom:10px;">
            <input type="search" class="filtro-alunos" value="${valor}" placeholder="🔎 Filtrar estudante pelo nome..."
                oninput="filtrarAlunosNaTela('${containerId}', this.value)"
                style="flex:1; max-width:340px; padding:7px 10px; border:1px solid #cdd5e1; border-radius:6px; font-size:13px;">
            <span class="filtro-alunos-contagem" style="font-size:12px; color:#5f6b7f;"></span>
        </div>`;
}

function filtrarAlunosNaTela(containerId, valor) {
    filtroAlunosTexto[containerId + ':' + turmaAtual] = valor || '';
    const container = document.getElementById(containerId);
    if (!container) return;
    const q = normNomeColar(valor);
    const linhas = container.querySelectorAll('tr[data-nome]');
    let visiveis = 0;
    linhas.forEach(tr => {
        const mostra = !q || normNomeColar(tr.dataset.nome).includes(q);
        tr.style.display = mostra ? '' : 'none';
        if (mostra) visiveis++;
    });
    const contagem = container.querySelector('.filtro-alunos-contagem');
    if (contagem) contagem.textContent = q ? `${visiveis} de ${linhas.length}` : '';
}

function renderCompensacoes() {
    const today = new Date();
    // Padrão: Mês anterior para "consolidado", ou atual se for dia 20+
    let defaultMes = today.getMonth() - 1; 
    let defaultAno = today.getFullYear();
    if (defaultMes < 0) { defaultMes = 11; defaultAno--; }

    // Recupera seleção anterior se houver (para não resetar ao clicar em status)
    const selMes = document.getElementById('compMes') ? parseInt(document.getElementById('compMes').value) : defaultMes;
    const selAno = document.getElementById('compAno') ? parseInt(document.getElementById('compAno').value) : defaultAno;

    // Filtros da Tabela (Recupera estado ou define padrão "Todos")
    const selMesFiltro = document.getElementById('filtroCompMes') ? parseInt(document.getElementById('filtroCompMes').value) : -1;
    const selAnoFiltro = document.getElementById('filtroCompAno') ? parseInt(document.getElementById('filtroCompAno').value) : defaultAno;

    const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    const todayStr = getTodayString();

    // 1. Buscar Compensações Já Criadas para esta turma
    let compensacoes = (data.compensacoes || []).filter(c => c.id_turma == turmaAtual && estudanteAtivoPorId(c.id_estudante));
    
    // Aplica Filtro na Tabela
    if (selMesFiltro !== -1) {
        compensacoes = compensacoes.filter(c => c.mes_referencia === selMesFiltro && c.ano_referencia === selAnoFiltro);
    }
    
    compensacoes.sort((a,b) => b.id - a.id);

    const html = `
        <div class="card" style="background: #f0fff4; border: 1px solid #c6f6d5; margin-bottom: 20px;">
            <h3 style="margin-top:0; color: #276749;">Nova Atribuição de Compensação</h3>
            <p style="font-size:12px; color:#555;">Selecione o mês e defina a atividade. O sistema atribuirá automaticamente para todos os alunos com faltas no período.</p>
            
            <div class="form-row" style="align-items: flex-end; margin-bottom: 10px;">
                <label>Mês Referência: <select id="compMes">${meses.map((m, i) => `<option value="${i}" ${i === selMes ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
                <label>Ano: <input type="number" id="compAno" value="${selAno}" style="width:80px;"></label>
            </div>

            <div style="margin-bottom: 10px;">
                <label style="display:block; margin-bottom:5px; font-weight:bold;">Atividade de Compensação:</label>
                <input type="text" id="atividadeCompensacao" placeholder="Ex: Resumo do Cap. 5, Lista de Exercícios..." style="width:100%;">
            </div>

            <button class="btn btn-success" onclick="gerarCompensacoesAutomatico()">🚀 Gerar Compensações</button>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:20px; margin-bottom:10px;">
            <h3 style="margin:0;">Controle de Entregas</h3>
            <div style="font-size:13px;">
                <label>Filtrar: <select id="filtroCompMes" onchange="renderCompensacoes()" style="padding:2px;">
                    <option value="-1" ${selMesFiltro === -1 ? 'selected' : ''}>Todos</option>
                    ${meses.map((m, i) => `<option value="${i}" ${i === selMesFiltro ? 'selected' : ''}>${m}</option>`).join('')}
                </select></label>
                <input type="number" id="filtroCompAno" value="${selAnoFiltro}" onchange="renderCompensacoes()" style="width:50px; padding:2px;">
            </div>
        </div>
        ${campoFiltroAlunos('tabCompensacoes')}
        <div style="overflow-x:auto;">
            <table>
                <thead>
                    <tr>
                        <th>Estudante</th>
                        <th>Ref.</th>
                        <th>Atividade</th>
                        <th>Status (toque para escolher)</th>
                        <th>Ações</th>
                    </tr>
                </thead>
                <tbody>
                    ${compensacoes.length > 0 ? compensacoes.map(c => {
                        const est = (data.estudantes || []).find(e => e.id == c.id_estudante);
                        const nomeEst = est ? est.nome_completo : 'Excluído';
                        const statusMap = STATUS_COMPENSACAO;
                        const st = statusMap[c.status] || statusMap['pendente'];

                        // [AJUSTE] Mantém Pendente e Notificado visíveis, mas sobrepõe os estados de entrega/finalização
                        const finalStatuses = ['entregue', 'entregue_atraso', 'nao_entregue', 'nao_fez_folha'];
                        const hist = c.historico || [];
                        const lastFinalIdx = hist.map(h => finalStatuses.includes(h.status)).lastIndexOf(true);

                        const logMinimizado = hist.filter((h, idx) => 
                            h.status === 'pendente' || h.status === 'notificado' || idx === lastFinalIdx
                        ).map(h => {
                            if (!h.data) return '';
                            // Lê dia e mês do texto "AAAA-MM-DD". new Date(texto) vira meia-noite UTC
                            // e, no fuso do Brasil, mostrava o dia anterior.
                            const [, mesTxt, diaTxt] = String(h.data).slice(0, 10).split('-');
                            const dia = parseInt(diaTxt, 10);
                            const mes = parseInt(mesTxt, 10);
                            const mapSigla = { 'pendente': 'A', 'notificado': 'Notf', 'entregue': 'E', 'entregue_atraso': 'EA', 'nao_entregue': 'X', 'nao_fez_folha': 'NF' };
                            return `<span style="margin-right:4px;">${mapSigla[h.status] || '?'} ${dia}/${mes}</span>`;
                        }).join('');

                        return `
                            <tr data-nome="${escapeHtmlColar(nomeEst)}">
                                <td>
                                    ${getFaltaBadgeHtml(est ? est.id : null, todayStr)}${getAeePrefix(est)}<strong>${nomeEst}</strong>
                                    <div style="font-size:10px; color:#5f6b7f; margin-top:2px;">${logMinimizado}</div>
                                </td>
                                <td style="font-size:12px;">${meses[c.mes_referencia]}/${c.ano_referencia}${diasFaltaCompensacaoHtml(c)}</td>
                                <td>${c.atividade} <br><span style="font-size:10px; color:#5f6b7f;">Aulas comp.: ${c.peso_faltas ?? c.qtd_faltas}</span></td>
                                <td>
                                    <button onclick="abrirMenuStatusCompensacao('${c.id}', this)" aria-haspopup="true" title="Escolher a situação" style="border:1px solid ${st.color}; background:${st.bg}; color:${st.color}; padding:5px 10px; border-radius:15px; font-weight:bold; cursor:pointer; width: 130px;">
                                        ${st.label}
                                    </button>
                                </td>
                                <td><button class="btn btn-danger btn-sm" onclick="removerCompensacao('${c.id}')">🗑️</button></td>
                            </tr>
                        `;
                    }).join('') : '<tr><td colspan="5" style="text-align:center; color:#999;">Nenhuma compensação registrada.</td></tr>'}
                </tbody>
            </table>
        </div>
    `;
    document.getElementById('tabCompensacoes').innerHTML = html;
    filtrarAlunosNaTela('tabCompensacoes', filtroAlunosTexto['tabCompensacoes:' + turmaAtual]);
}

function gerarCompensacoesAutomatico() {
    const mes = parseInt(document.getElementById('compMes').value);
    const ano = parseInt(document.getElementById('compAno').value);
    const atividade = document.getElementById('atividadeCompensacao').value;

    if (!atividade) return alert('Digite a descrição da atividade.');

    // Filtra presenças do mês/ano selecionado
    // Lê ano e mês direto do texto "AAAA-MM-DD": new Date("AAAA-MM-DD") é meia-noite em
    // UTC e, no fuso do Brasil, a falta do dia 1º caía no mês anterior.
    const presencas = (data.presencas || []).filter(p => p.status === 'falta' && dataNoMesCompensacao(p.data, mes, ano));

    // Agrupa por estudante calculando quantidade e peso (dobradinhas)
    // Só conta falta em dia em que a TURMA tem aula (getAulasNoDia > 0). Falta em dia sem
    // aula dessa turma não gera compensação nem aparece na lista de dias.
    const mapaFaltas = {};
    presencas.forEach(p => {
        const aulas = getAulasNoDia(turmaAtual, p.data);
        if (aulas <= 0) return;
        const key = String(p.id_estudante);
        if (!mapaFaltas[key]) mapaFaltas[key] = { qtd: 0, peso: 0, dias: [] };
        mapaFaltas[key].qtd++;
        mapaFaltas[key].peso += aulas;
        mapaFaltas[key].dias.push({ data: String(p.data).slice(0, 10), aulas });
    });

    // Filtra estudantes da turma atual que têm faltas em dia de aula
    const estudantesComFalta = (data.estudantes || [])
        .filter(e => e.id_turma == turmaAtual && estudanteAtivo(e) && mapaFaltas[String(e.id)])
        .map(e => ({ ...e, faltas: mapaFaltas[String(e.id)].qtd, peso: mapaFaltas[String(e.id)].peso, dias: mapaFaltas[String(e.id)].dias }))
        .sort((a,b) => b.peso - a.peso);

    if (estudantesComFalta.length === 0) {
        return alert('Nenhuma falta registrada para esta turma neste mês.');
    }

    if (!confirm(`Encontrados ${estudantesComFalta.length} estudantes com faltas. Confirmar atribuição da atividade "${atividade}" para todos?`)) return;

    if (!data.compensacoes) data.compensacoes = [];

    let count = 0;
    estudantesComFalta.forEach(e => {
        // Evita duplicidade exata (mesmo aluno, mês, ano e atividade)
        const jaExiste = data.compensacoes.some(c => 
            c.id_estudante == e.id && 
            c.mes_referencia == mes && 
            c.ano_referencia == ano && 
            c.atividade === atividade
        );

        if (jaExiste) return;

        data.compensacoes.push({
            id: novoId(),
            id_turma: turmaAtual,
            id_estudante: e.id,
            mes_referencia: mes,
            ano_referencia: ano,
            atividade: atividade,
            qtd_faltas: e.faltas,
            peso_faltas: e.peso, // Armazena o valor total em pontos para recuperação
            dias_faltas: e.dias.sort((a, b) => a.data.localeCompare(b.data)), // Dias de aula em que faltou, com aulas de cada dia
            status: 'pendente', // pendente -> notificado -> entregue -> nao_entregue
            data_criacao: getTodayString(),
            historico: [{ status: 'pendente', data: getTodayString() }] // Log inicial
        });
        count++;
    });

    persistirDados();
    alert(`${count} compensações atribuídas com sucesso!`);
    renderCompensacoes();
}

const STATUS_COMPENSACAO = {
    'pendente': { label: '⏳ Pendente', curto: 'Pendente', icone: '⏳', color: '#d69e2e', bg: '#fffaf0' },
    'notificado': { label: '📩 Notificado', curto: 'Notificado', icone: '📩', color: '#2563c9', bg: '#edf3fd' },
    'entregue': { label: '✅ Entregue', curto: 'Entregue', icone: '✅', color: '#2f855a', bg: '#f0fff4' },
    'entregue_atraso': { label: '⏰ Entregue c/ Atraso', curto: 'C/ atraso', icone: '⏰', color: '#f59e0b', bg: '#fffaf0' },
    'nao_entregue': { label: '❌ Não Entregue', curto: 'Não entregue', icone: '❌', color: '#e53e3e', bg: '#fff5f5' },
    'nao_fez_folha': { label: '📄 Não Fez / S. Folha', curto: 'Não fez / s. folha', icone: '📄', color: '#5f6b7f', bg: '#eef2f7' }
};

function dataNoMesCompensacao(dataStr, mes, ano) {
    const partes = String(dataStr || '').slice(0, 10).split('-');
    return partes.length === 3 && parseInt(partes[0], 10) === ano && parseInt(partes[1], 10) - 1 === mes;
}

// Dias em que o estudante faltou no mês de referência da compensação, em ordem.
// Usa a lista gravada na geração (dias_faltas). Registros antigos, sem a lista, são
// recalculados pela grade atual, só com dias em que a turma tem aula.
function diasFaltaCompensacao(c) {
    if (Array.isArray(c.dias_faltas)) return c.dias_faltas;
    const mes = parseInt(c.mes_referencia, 10), ano = parseInt(c.ano_referencia, 10);
    const dias = (data.presencas || [])
        .filter(p => p.status === 'falta' && String(p.id_estudante) === String(c.id_estudante) && dataNoMesCompensacao(p.data, mes, ano))
        .map(p => String(p.data).slice(0, 10));
    return [...new Set(dias)].sort()
        .map(d => ({ data: d, aulas: getAulasNoDia(c.id_turma, d) }))
        .filter(x => x.aulas > 0);
}

function diasFaltaCompensacaoHtml(c) {
    const dias = diasFaltaCompensacao(c);
    if (!dias.length) return '';
    const textos = dias.map(({ data: d, aulas }) => {
        const dia = parseInt(d.split('-')[2], 10);
        return `${dia}${aulas > 1 ? ` (${aulas} aulas)` : ''}`;
    });
    return `<div class="comp-dias-falta" style="font-size:10px; color:#8a5a14; margin-top:2px;">dia… ${textos.join(', ')}</div>`;
}

// Menu satélite: as situações aparecem em volta do botão e o toque escolhe direto,
// sem passar pelas outras (cada passagem gravava uma linha no histórico).
function fecharMenuStatusCompensacao() {
    const m = document.getElementById('compSatelite');
    if (m) m.remove();
    document.removeEventListener('keydown', teclaMenuStatusCompensacao);
}

function teclaMenuStatusCompensacao(e) {
    if (e.key === 'Escape') fecharMenuStatusCompensacao();
}

function abrirMenuStatusCompensacao(id, botao) {
    fecharMenuStatusCompensacao();
    const comp = (data.compensacoes || []).find(c => String(c.id) === String(id));
    if (!comp || !botao) return;

    const chaves = Object.keys(STATUS_COMPENSACAO);
    const r = botao.getBoundingClientRect();
    const raio = 82, folga = 46;
    const vw = window.innerWidth, vh = window.innerHeight;
    const cx = Math.min(Math.max(r.left + r.width / 2, raio + folga), vw - raio - folga);
    const cy = Math.min(Math.max(r.top + r.height / 2, raio + folga), vh - raio - folga);

    const itens = chaves.map((k, i) => {
        const st = STATUS_COMPENSACAO[k];
        const ang = -Math.PI / 2 + i * (2 * Math.PI / chaves.length);
        const x = Math.round(Math.cos(ang) * raio), y = Math.round(Math.sin(ang) * raio);
        const atual = (comp.status || 'pendente') === k;
        return `<button type="button" class="comp-sat-item${atual ? ' atual' : ''}" data-status="${k}"
                    onclick="definirStatusCompensacao('${String(comp.id).replace(/'/g, "\\'")}', '${k}')"
                    title="${st.label}${atual ? ' (atual)' : ''}"
                    style="--x:${x}px; --y:${y}px; --cor:${st.color}; --fundo:${st.bg};">
                    <span class="comp-sat-icone">${st.icone}</span>
                    <span class="comp-sat-rotulo">${st.curto}</span>
                </button>`;
    }).join('');

    const menu = document.createElement('div');
    menu.id = 'compSatelite';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = `
        <style>
            #compSatelite { position:fixed; inset:0; z-index:995; background:rgba(15,23,42,.18); }
            #compSatelite .comp-sat-centro { position:fixed; transform:translate(-50%,-50%); width:44px; height:44px; border-radius:50%;
                border:none; background:#1f2937; color:#fff; font-size:18px; cursor:pointer; box-shadow:0 4px 14px rgba(0,0,0,.25); }
            #compSatelite .comp-sat-item { position:fixed; transform:translate(-50%,-50%) translate(0,0) scale(.3); opacity:0;
                width:62px; height:62px; border-radius:50%; border:2px solid var(--cor); background:var(--fundo); color:var(--cor);
                display:flex; flex-direction:column; align-items:center; justify-content:center; gap:1px; padding:2px; cursor:pointer;
                box-shadow:0 4px 12px rgba(0,0,0,.18); transition:transform .18s ease-out, opacity .18s ease-out; font-family:inherit; }
            #compSatelite.aberto .comp-sat-item { transform:translate(-50%,-50%) translate(var(--x),var(--y)) scale(1); opacity:1; }
            #compSatelite .comp-sat-item:hover, #compSatelite .comp-sat-item:focus-visible { transform:translate(-50%,-50%) translate(var(--x),var(--y)) scale(1.1); outline:none; }
            #compSatelite .comp-sat-item.atual { background:var(--cor); color:#fff; }
            #compSatelite .comp-sat-icone { font-size:18px; line-height:1; }
            #compSatelite .comp-sat-rotulo { font-size:9px; font-weight:bold; line-height:1.05; text-align:center; max-width:56px; }
        </style>
        <button type="button" class="comp-sat-centro" title="Fechar" aria-label="Fechar" style="left:${cx}px; top:${cy}px;">✕</button>
        <div style="position:fixed; left:${cx}px; top:${cy}px;">${itens}</div>`;
    // Itens ficam com left/top no centro; o deslocamento vem de --x/--y.
    menu.querySelectorAll('.comp-sat-item').forEach(b => { b.style.left = cx + 'px'; b.style.top = cy + 'px'; });
    menu.addEventListener('click', e => {
        if (e.target === menu || e.target.closest('.comp-sat-centro')) fecharMenuStatusCompensacao();
    });
    document.body.appendChild(menu);
    document.addEventListener('keydown', teclaMenuStatusCompensacao);
    requestAnimationFrame(() => menu.classList.add('aberto'));
    const atual = menu.querySelector('.comp-sat-item.atual') || menu.querySelector('.comp-sat-item');
    if (atual) atual.focus({ preventScroll: true });
}

function definirStatusCompensacao(id, status) {
    fecharMenuStatusCompensacao();
    const comp = (data.compensacoes || []).find(c => String(c.id) === String(id));
    if (!comp || !STATUS_COMPENSACAO[status]) return;
    // Escolher a mesma situação não grava nada.
    if ((comp.status || 'pendente') === status) return;

    comp.status = status;
    if (!comp.historico) comp.historico = [];
    comp.historico.push({ status, data: getTodayString() });

    persistirDados();
    renderCompensacoes();
}

function removerCompensacao(id) {
    if(confirm('Excluir esta atribuição?')) {
        data.compensacoes = data.compensacoes.filter(c => String(c.id) !== String(id));
        persistirDados();
        renderCompensacoes();
    }
}

// --- CADERNO (DIÁRIO DE ATIVIDADES) ---
function renderCaderno() {
    const container = document.getElementById('tabCaderno');
    if (!container) return; // Proteção contra erro de container ausente

    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e)).sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    const dataSelecionada = container.querySelector('#cadernoData') ? container.querySelector('#cadernoData').value : getTodayString();

    const html = `
        <div style="margin-bottom:15px; display:flex; gap:10px; flex-wrap:wrap;">
            <button class="btn btn-info" onclick="renderRelatorioMensalCaderno()">📅 Resumo Mensal do Caderno</button>
            <button class="btn btn-info" onclick="renderRelatorioMensalParticipacao()">📊 Resumo Mensal Participação</button>
        </div>
        <div class="form-row">
            <label>Data da Atividade: <input type="date" id="cadernoData" value="${dataSelecionada}" onchange="renderCaderno()"></label>
        </div>
        ${campoFiltroAlunos('tabCaderno')}
        <table style="margin-top:10px;">
            <thead>
                <tr>
                    <th>Estudante</th>
                    <th style="text-align:center;">Situação Caderno (CIN)</th>
                    <th style="text-align:center;">Engajamento (TMN)</th>
                    <th style="text-align:center;">Ponto Extra (+1)</th>
                </tr>
            </thead>
            <tbody>
                ${estudantes.map(e => {
                    const reg = (data.caderno || []).find(c => c.id_estudante == e.id && c.data == dataSelecionada);
                    const status = reg ? reg.status : 'completo'; // Padrão: Completo
                    const engajamento = (reg && reg.engajamento) ? reg.engajamento : 'total';
                    const extraCad = reg ? reg.extra_caderno : false;
                    const extraPrat = reg ? reg.extra_pratica : false;

                    return `
                    <tr data-nome="${escapeHtmlColar(e.nome_completo)}">
                        <td>${getFaltaBadgeHtml(e.id, dataSelecionada)}${getAeePrefix(e)}${e.nome_completo}</td>
                        <td style="text-align:center;">
                            <div style="display:flex; justify-content:center; gap:15px;">
                                <label style="font-size:12px; cursor:pointer;"><input type="radio" name="status_${e.id}" value="completo" onchange="salvarStatusCaderno('${e.id}', this.value, 'status')" ${status === 'completo' ? 'checked' : ''}> C</label>
                                <label style="font-size:12px; cursor:pointer; color:#d69e2e;"><input type="radio" name="status_${e.id}" value="incompleto" onchange="salvarStatusCaderno('${e.id}', this.value, 'status')" ${status === 'incompleto' ? 'checked' : ''}> I</label>
                                <label style="font-size:12px; cursor:pointer; color:#e53e3e;"><input type="radio" name="status_${e.id}" value="nao_realizou" onchange="salvarStatusCaderno('${e.id}', this.value, 'status')" ${status === 'nao_realizou' ? 'checked' : ''}> N</label>
                            </div>
                        </td>
                        <td style="text-align:center;">
                            <div style="display:flex; justify-content:center; gap:15px;">
                                <label style="font-size:12px; cursor:pointer;"><input type="radio" name="eng_${e.id}" value="total" onchange="salvarStatusCaderno('${e.id}', this.value, 'engajamento')" ${engajamento === 'total' ? 'checked' : ''}> T</label>
                                <label style="font-size:12px; cursor:pointer; color:#d69e2e;"><input type="radio" name="eng_${e.id}" value="medio" onchange="salvarStatusCaderno('${e.id}', this.value, 'engajamento')" ${engajamento === 'medio' ? 'checked' : ''}> M</label>
                                <label style="font-size:12px; cursor:pointer; color:#e53e3e;"><input type="radio" name="eng_${e.id}" value="nada" onchange="salvarStatusCaderno('${e.id}', this.value, 'engajamento')" ${engajamento === 'nada' ? 'checked' : ''}> N</label>
                            </div>
                        </td>
                        <td style="text-align:center;">
                            <div style="display:flex; justify-content:center; gap:10px;">
                                <label style="font-size:11px; cursor:pointer; color:#2563c9;"><input type="checkbox" onchange="salvarStatusCaderno('${e.id}', this.checked, 'extra_caderno')" ${extraCad ? 'checked' : ''}> Cad.</label>
                                <label style="font-size:11px; cursor:pointer; color:#38a169;"><input type="checkbox" onchange="salvarStatusCaderno('${e.id}', this.checked, 'extra_pratica')" ${extraPrat ? 'checked' : ''}> Prat.</label>
                            </div>
                        </td>
                    </tr>
                `}).join('')}
            </tbody>
        </table>
    `;
    container.innerHTML = html;
    filtrarAlunosNaTela('tabCaderno', filtroAlunosTexto['tabCaderno:' + turmaAtual]);
}

async function salvarStatusCaderno(estudanteId, valor, campo) {
    estudanteId = idEstudanteGravado(estudanteId);
    const container = document.getElementById('tabCaderno');
    const dataReg = container.querySelector('#cadernoData').value;
    
    if (!data.caderno) data.caderno = [];

    let reg = data.caderno.find(c => c.id_estudante == estudanteId && c.data == dataReg);
    
    if (reg) {
        reg[campo] = valor;
    } else {
        const novo = {
            id: novoId(),
            id_estudante: estudanteId,
            id_turma: turmaAtual,
            data: dataReg,
            status: campo === 'status' ? valor : 'completo',
            engajamento: campo === 'engajamento' ? valor : 'total',
            extra_caderno: campo === 'extra_caderno' ? valor : false,
            extra_pratica: campo === 'extra_pratica' ? valor : false
        };
        data.caderno.push(novo);
    }

    await persistirDados();
    // Salvamento automático e silencioso
}

async function renderRelatorioMensalCaderno() {
    const today = new Date();
    const mesInput = document.getElementById('relCadernoMes');
    const mesAtual = mesInput ? parseInt(mesInput.value) : today.getMonth();
    const anoAtual = today.getFullYear();

    const container = document.getElementById('tabCaderno');
    if (!container) return;

    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e)).sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    const registros = data.caderno || [];

    const daysInMonth = new Date(anoAtual, mesAtual + 1, 0).getDate();
    const diasUteis = [];
    for (let d = 1; d <= daysInMonth; d++) {
        const date = new Date(anoAtual, mesAtual, d);
        if (date.getDay() !== 0 && date.getDay() !== 6) diasUteis.push(d);
    }

    const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

    const html = `
        <button class="btn btn-secondary" style="margin-bottom:15px;" onclick="renderCaderno()">← Voltar para Lançamento</button>
        <div class="card">
            <h3>Resumo Mensal do Caderno</h3>
            <div class="form-row" style="background:#f6f8fb; padding:10px; border-radius:8px; margin-bottom:15px;">
                <label>Mês: <select id="relCadernoMes" onchange="renderRelatorioMensalCaderno()">${meses.map((m, i) => `<option value="${i}" ${i === mesAtual ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
                <span style="font-size:12px; margin-left:15px;">Legenda: <strong>C</strong> (OK), <strong style="color:#d69e2e;">I</strong> (Incomp.), <strong style="color:#e53e3e;">N</strong> (Não fez)</span>
            </div>
            <div style="overflow-x:auto;">
                <table style="font-size: 11px; border-collapse: collapse; width: 100%;">
                    <thead>
                        <tr>
                            <th style="text-align:left; min-width: 150px; position:sticky; left:0; background:#fff; z-index:10;">Estudante</th>
                            ${diasUteis.map(d => `<th style="text-align:center; width:20px; padding:2px;">${d}</th>`).join('')}
                        </tr>
                    </thead>
                    <tbody>
                        ${estudantes.map(e => {
                            const cols = diasUteis.map(d => {
                                const dataStr = `${anoAtual}-${String(mesAtual+1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                                const reg = registros.find(c => c.id_estudante == e.id && c.data == dataStr);
                                
                                let char = 'C';
                                let style = 'color: #cdd5e1;'; // Cinza claro se for o padrão "automático"
                                
                                if (reg) {
                                    style = 'font-weight:bold;';
                                    if (reg.status === 'incompleto') { char = 'I'; style += 'color:#d69e2e;'; }
                                    else if (reg.status === 'nao_realizou') { char = 'N'; style += 'color:#e53e3e;'; }
                                    else { style += 'color:#2f855a;'; }
                                }

                                return `<td style="text-align:center; border: 1px solid #e3e8ef; padding: 2px; ${style}">${char}</td>`;
                            }).join('');
                            return `<tr><td style="position:sticky; left:0; background:#fff; border-bottom: 1px solid #e3e8ef; font-weight:bold; padding: 4px;">${getAeePrefix(e)}${e.nome_completo}</td>${cols}</tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
    container.innerHTML = html;
}

async function renderRelatorioMensalParticipacao() {
    const today = new Date();
    const mesInput = document.getElementById('relParticipacaoMes');
    const mesAtual = mesInput ? parseInt(mesInput.value) : today.getMonth();
    const anoAtual = today.getFullYear();

    const container = document.getElementById('tabCaderno');
    if (!container) return;

    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e)).sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    const registros = data.caderno || [];

    const daysInMonth = new Date(anoAtual, mesAtual + 1, 0).getDate();
    const diasUteis = [];
    for (let d = 1; d <= daysInMonth; d++) {
        const date = new Date(anoAtual, mesAtual, d);
        if (date.getDay() !== 0 && date.getDay() !== 6) diasUteis.push(d);
    }

    const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

    const html = `
        <button class="btn btn-secondary" style="margin-bottom:15px;" onclick="renderCaderno()">← Voltar para Lançamento</button>
        <div class="card">
            <h3>Resumo Mensal Participação (TMN)</h3>
            <div class="form-row" style="background:#f6f8fb; padding:10px; border-radius:8px; margin-bottom:15px;">
                <label>Mês: <select id="relParticipacaoMes" onchange="renderRelatorioMensalParticipacao()">${meses.map((m, i) => `<option value="${i}" ${i === mesAtual ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
                <span style="font-size:12px; margin-left:15px;">Legenda: <strong>T</strong> (Total), <strong style="color:#d69e2e;">M</strong> (Médio), <strong style="color:#e53e3e;">N</strong> (Não desenvolveu)</span>
            </div>
            <div style="overflow-x:auto;">
                <table style="font-size: 11px; border-collapse: collapse; width: 100%;">
                    <thead>
                        <tr>
                            <th style="text-align:left; min-width: 150px; position:sticky; left:0; background:#fff; z-index:10;">Estudante</th>
                            ${diasUteis.map(d => `<th style="text-align:center; width:20px; padding:2px;">${d}</th>`).join('')}
                        </tr>
                    </thead>
                    <tbody>
                        ${estudantes.map(e => {
                            const cols = diasUteis.map(d => {
                                const dataStr = `${anoAtual}-${String(mesAtual+1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                                const reg = registros.find(c => c.id_estudante == e.id && c.data == dataStr);
                                
                                let char = 'T';
                                let style = 'color: #cdd5e1;'; 
                                
                                if (reg && reg.engajamento) {
                                    style = 'font-weight:bold;';
                                    if (reg.engajamento === 'medio') { char = 'M'; style += 'color:#d69e2e;'; }
                                    else if (reg.engajamento === 'nada') { char = 'N'; style += 'color:#e53e3e;'; }
                                    else { char = 'T'; style += 'color:#2f855a;'; }
                                }

                                return `<td style="text-align:center; border: 1px solid #e3e8ef; padding: 2px; ${style}">${char}</td>`;
                            }).join('');
                            return `<tr><td style="position:sticky; left:0; background:#fff; border-bottom: 1px solid #e3e8ef; font-weight:bold; padding: 4px;">${getAeePrefix(e)}${e.nome_completo}</td>${cols}</tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
    container.innerHTML = html;
}
// --- TUTORIA ---
let agendaLimit = 50; // Controle de paginação da agenda (Aumentado para mostrar mais dias)

// Normaliza nome para casar tutorado x estudante (sobrevive a remanejamento, que troca o id).
function normNomeTut(s) { return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase().replace(/\s+/g, ' '); }

// Estudante ATIVO correspondente ao tutorado: por id_estudante_origem (se ainda ativo) ou, como o
// remanejamento cria um id novo e marca o antigo como inativo, por NOME em qualquer turma. Retorna
// o estudante ativo ou null.
function estudanteAtivoDoTutorado(t) {
    const ests = data.estudantes || [];
    let est = ests.find(e => e.id == t.id_estudante_origem);
    if (est && (!est.status || est.status === 'Ativo')) return est;
    const nome = normNomeTut(t.nome_estudante);
    return ests.find(e => (!e.status || e.status === 'Ativo') && normNomeTut(e.nome_completo) === nome) || null;
}

// Tutorados válidos para exibir/agendar/imprimir. IMPORTANTE: um tutor atende alunos de turmas que ele
// NÃO leciona - esses alunos não estão na data.estudantes dele. Por isso só descartamos um tutorado
// quando o aluno é ENCONTRADO na base do professor E está comprovadamente inativo (sem um ativo de mesmo
// nome). Quando não dá pra verificar (aluno de outra turma), MANTÉM (comportamento anterior à regressão).
// Deduplica por nome, preferindo o comprovadamente ativo (remanejamento gerava duplicata).
function getTutoradosValidos() {
    const ests = data.estudantes || [];
    // true = comprovadamente ativo | false = encontrado e inativo (sem ativo por nome) | null = não verificável
    const statusTut = (t) => {
        if (!t.id_estudante_origem) return null;
        const porId = ests.find(e => e.id == t.id_estudante_origem);
        if (!porId) return null; // aluno não está na base do professor -> não verifica (mantém)
        if (!porId.status || porId.status === 'Ativo') return true;
        const nome = normNomeTut(t.nome_estudante); // remanejado: pode existir ativo com id novo
        return ests.some(e => (!e.status || e.status === 'Ativo') && normNomeTut(e.nome_completo) === nome);
    };
    const porNome = new Map();
    (data.tutorados || []).forEach(t => {
        const st = statusTut(t);
        if (st === false) return; // só descarta o comprovadamente inativo
        const chave = normNomeTut(t.nome_estudante);
        const jaTem = porNome.get(chave);
        if (!jaTem) { porNome.set(chave, t); return; }
        if (st === true && statusTut(jaTem) !== true) porNome.set(chave, t); // dedup: prefere o ativo
    });
    return Array.from(porNome.values());
}

function renderTutoria() {
    // Registros de lote de tutoria desfeito que voltaram de outro aparelho saem de novo (tutoria_lote.js).
    if (typeof tlAplicarLotesDesfeitos === 'function') tlAplicarLotesDesfeitos();
    const screen = document.getElementById('tutoria');
    const title = screen ? screen.querySelector('h2') : null;
    const leftPanel = document.getElementById('listaTutorados');
    const rightPanel = document.getElementById('listaEncontros');
    // Só tutorados válidos: estudante ativo (por id ou nome, sobrevivendo ao remanejamento) e sem duplicatas.
    const tutorados = getTutoradosValidos();

    // Parte comum: listar estudantes/tutorados/alunos
    const porTurma = {};
    tutorados.forEach(t => {
        if (!porTurma[t.turma]) porTurma[t.turma] = [];
        porTurma[t.turma].push(t);
    });
    const turmasOrdenadas = Object.keys(porTurma).sort();
    let htmlTutoradosList = '';
    const todayStr = getTodayString();
    if (turmasOrdenadas.length > 0) {
        turmasOrdenadas.forEach(turma => {
            porTurma[turma].sort((a, b) => a.nome_estudante.localeCompare(b.nome_estudante));
            htmlTutoradosList += `<h4 style="margin-top:15px; margin-bottom:5px; color:#1b4488; border-bottom:1px solid #e3e8ef;">${turma}</h4>`;
            htmlTutoradosList += `<table style="margin-top:0;"><tbody>`;
            // Botão rápido de "Enviar Arquivo" do Anexo III - PAEE direto na lista (só em Modo AEE) -
            // mesma análise por IA da ficha individual (ia_estagiario.js: analisarAnexoPaeeWord), mas
            // já sabendo o estudante pela própria linha, sem precisar abrir a ficha pra achá-lo.
            htmlTutoradosList += porTurma[turma].map(t => {
                // Marcador de quantidade de registros de tutoria (data.encontros) - só na visão do
                // professor (não AEE/Projeto), à frente do nome, para ver quem está com defasagem.
                // Cores: 0 = vermelho, 1-2 = laranja, 3+ = verde (limiares ajustáveis).
                const ehProfessor = currentViewMode !== 'aee' && currentViewMode !== 'projeto';
                const numRegistros = (data.encontros || []).filter(e => e.tutoradoId == t.id).length;
                const corReg = numRegistros === 0 ? '#c53030' : (numRegistros <= 2 ? '#dd6b20' : '#2f855a');
                const bgReg = numRegistros === 0 ? '#fed7d7' : (numRegistros <= 2 ? '#feebc8' : '#c6f6d5');
                const regBadge = ehProfessor
                    ? `<span title="${numRegistros} registro(s) de tutoria" style="display:inline-block; min-width:22px; text-align:center; background:${bgReg}; color:${corReg}; font-size:11px; font-weight:bold; padding:1px 6px; border-radius:10px; margin-right:6px;">${numRegistros}</span>`
                    : '';
                const anexoPaeeQuickHtml = currentViewMode === 'aee' ? `
                    <span style="margin-left:8px; white-space:nowrap;">
                        ${t.anexoPaee ? '<span title="Anexo III - PAEE já enviado" style="color:#2f855a; font-size:12px;">✅</span>' : ''}
                        <label for="quickAnexoFile_${t.id}" class="btn btn-sm btn-primary" style="padding:1px 6px; font-size:11px; margin-left:4px;" title="Enviar Anexo III (Word)" onclick="event.stopPropagation();">📤</label>
                        <input type="file" id="quickAnexoFile_${t.id}" accept=".doc,.docx" style="display:none;" onchange="analisarAnexoPaeeWord(${t.id}, 'quickAnexoFile_${t.id}', 'quickAnexoStatus_${t.id}')" onclick="event.stopPropagation();">
                        <span id="quickAnexoStatus_${t.id}" style="font-size:11px; color:#3d4759;"></span>
                    </span>
                ` : '';
                return `
                    <tr>
                        <td>${getFaltaBadgeHtml(t.id_estudante_origem, todayStr)}${regBadge}${getAeePrefix(t)}<a href="#" onclick="abrirFichaTutorado(${t.id})">${t.nome_estudante}</a>${anexoPaeeQuickHtml}</td>
                    </tr>
                `;
            }).join('');
            htmlTutoradosList += `</tbody></table>`;
        });
    } else {
        htmlTutoradosList = '<p class="empty-state">Nenhum estudante.</p>';
    }

    if (currentViewMode === 'aee' || currentViewMode === 'projeto') {
        // Visualização AEE ou Projeto
        if (title) title.textContent = currentViewMode === 'aee' ? 'AEE' : 'Projeto';
        
        const htmlTop = `
            <div style="display:flex; gap:10px; margin-bottom:15px; flex-wrap:wrap;">
                <button class="btn btn-primary" onclick="abrirModalNovoTutorado()">+ Novo Estudante</button>
                <button class="btn btn-secondary" onclick="imprimirListaTutorados()">🖨️ Lista por Turma</button>
            </div>
        `;
        
        if (leftPanel) leftPanel.innerHTML = htmlTop + htmlTutoradosList;
        if (rightPanel) rightPanel.innerHTML = ''; // Limpa o painel direito

        // Ajusta o grid para uma única coluna
        const gridContainer = screen.querySelector('.grid');
        if (gridContainer) {
            gridContainer.style.gridTemplateColumns = '1fr';
        }

    } else {
        // Visualização Professor (Tutoria) - Lógica Original
        if (title) title.textContent = 'Tutoria';

        // Volta ao grid padrão (.grid: duas colunas no computador, uma no celular). Antes forçava
        // '1fr 1fr' e no celular a agenda ficava espremida e cortada ao lado da lista.
        const gridContainer = screen.querySelector('.grid');
        if (gridContainer) {
            gridContainer.style.gridTemplateColumns = '';
        }

        const htmlTop = `
            <style>
                .tut-menu { display:grid; gap:10px; margin-bottom:15px; }
                .tut-menu-grupo { border:1px solid var(--border, #e2e8f0); border-radius:12px; padding:10px 12px; background:var(--surface-2, #fbfcfe); }
                .tut-menu-grupo h4 { margin:0 0 8px; font-size:12px; letter-spacing:.04em; text-transform:uppercase; color:var(--text-3, #5f6b7f); }
                .tut-menu-grupo .tut-menu-botoes { display:flex; gap:8px; flex-wrap:wrap; }
                .tut-menu-grupo .btn { margin:0; }
            </style>
            <div class="tut-menu">
                <div class="tut-menu-grupo">
                    <h4>Registrar</h4>
                    <div class="tut-menu-botoes">
                        <button class="btn btn-success" onclick="showModal('modalNovoEncontro')">Registrar Encontro</button>
                        <button class="btn btn-warning" onclick="abrirModalTutoriaColetiva()">👥 Tutoria Coletiva</button>
                        <button class="btn btn-info" onclick="abrirModalFichaRapida()">📝 Ficha de Tutoria</button>
                        <button class="btn btn-primary" onclick="abrirModalNovoTutorado()">+ Novo Tutorado</button>
                    </div>
                </div>
                <div class="tut-menu-grupo">
                    <h4>Em lote</h4>
                    <div class="tut-menu-botoes">
                        <button class="btn btn-primary" id="btnTutoriaLote" onclick="abrirTutoriaLote()" title="Cria de uma vez os registros que faltam (coletivos, individuais e faltas)">⚡ Preencher em lote</button>
                        ${typeof revisarGeneroTutoria === 'function' ? (() => { const n = tlEncontrosParaRevisar().length; return '<button class="btn btn-info" id="btnRevisarGeneroTutoria" onclick="revisarGeneroTutoria()" title="Revisa todos os registros de uma vez: tira o(a) estudante, do(a), ele(a)... e concorda o texto com o gênero do tutorado (pelo nome; sem certeza, sem marca de gênero)">✍ Revisar todos os textos' + (n ? ' (' + n + ')' : ' ✓') + '</button>'; })() : ''}
                        ${(data.encontros || []).some(e => e && e.lote) ? '<button class="btn btn-danger" id="btnDesfazerLoteTutoria" onclick="abrirDesfazerLotesTutoria()" title="Apaga registros criados pelo Preencher em lote">↩ Desfazer lote</button>' : ''}
                    </div>
                </div>
                <div class="tut-menu-grupo">
                    <h4>Imprimir</h4>
                    <div class="tut-menu-botoes">
                        <button class="btn btn-secondary" onclick="imprimirListaTutorados()">🖨️ Lista por Turma</button>
                        <button class="btn btn-secondary" onclick="imprimirAgendamentosTutorados()">🖨️ Cartões Agendamento</button>
                        <button class="btn btn-secondary" id="btnFichasTutoriaPdf" onclick="abrirFichasTutoriaLote()" title="Um PDF com a ficha de todos os tutorados, cada um em página nova">📄 Fichas em PDF</button>
                    </div>
                </div>
            </div>
        `;
        
        if (leftPanel) leftPanel.innerHTML = htmlTop + htmlTutoradosList;

        // Lógica do painel direito (agendamento)
        const agendamentos = (data.agendamentos || []).sort((a,b) => a.data.localeCompare(b.data) || a.inicio.localeCompare(b.inicio));
        const today = getTodayString();
        const futuros = agendamentos.filter(a => a.data >= today);

        const htmlAgendaControls = `
            <div class="card" style="background: #fff5f5; margin-bottom: 15px; border: 1px solid #feb2b2;">
                <h3 style="margin-top:0; font-size:16px; color: #c53030;">🗑️ Limpeza Manual</h3>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:10px;">Use este botão se a agenda não estiver atualizando. Ele apagará todos os agendamentos futuros para recomeçar.</p>
                <button class="btn btn-danger" onclick="limparAgendamentosFuturos()">Apagar Agendamentos Futuros</button>
            </div>
            
            <div class="card" style="background: #f0fff4; margin-bottom: 15px; border: 1px solid #c6f6d5;">
                <h3 style="margin-top:0; font-size:16px;">Organização Automática</h3>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:10px;">Limpa agendamentos futuros e reorganiza todos os tutorados nos horários disponíveis.</p>
                <button class="btn btn-info" onclick="showModal('modalOpcoesAgendamento')">🔄 Reorganizar e Agendar Todos</button>
            </div>
            
            <div style="margin-bottom: 10px; display:flex; justify-content:space-between; align-items:center;">
                <h3 style="margin:0;">Próximas Janelas</h3>
            </div>
        `;

        const visibleAgenda = futuros.slice(0, agendaLimit);
        const htmlAgendaList = visibleAgenda.length > 0 ? `
            <div style="max-height: 600px; overflow-y: auto;">
                ${visibleAgenda.map(a => {
                    let statusLabel = 'Livre';
                    let statusColor = '#5f6b7f';
                    let cardBorder = '#cdd5e1';
                    
                    if (a.tutoradoId) {
                        const t = tutorados.find(x => x.id == a.tutoradoId);
                        statusLabel = t ? t.nome_estudante : 'Tutorado (Excluído)';
                        statusColor = '#2f855a';
                        cardBorder = '#22c55e';
                    }

                    return `
                    <div class="card" style="padding: 10px; margin-bottom: 8px; border-left: 4px solid ${cardBorder}; background: #fff;">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <div>
                                <strong>${formatDate(a.data)}</strong> <span style="font-size:12px; color:#5f6b7f;">${a.inicio} - ${a.fim}</span>
                                <div style="font-size:14px; font-weight:bold; color:${statusColor}; margin-top:2px;">${statusLabel}</div>
                            </div>
                            ${!a.tutoradoId ? `<button class="btn btn-sm btn-danger" onclick="removerAgendamento(${a.id})">🗑️</button>` : ''}
                        </div>
                    </div>
                `}).join('')}
            </div>
            ${futuros.length > agendaLimit ? `<button class="btn btn-secondary" style="width:100%; margin-top:10px;" onclick="expandirAgendaTutoria()">Ampliar (+10)</button>` : ''}
        ` : '<p class="empty-state">Nenhuma agenda gerada.</p>';
        
        if (rightPanel) rightPanel.innerHTML = htmlAgendaControls + htmlAgendaList;
    }
}

function expandirAgendaTutoria() {
    agendaLimit += 10;
    renderTutoria();
}

async function limparAgendamentosFuturos() {
    if (!confirm('ATENÇÃO: Isso apagará TODOS os agendamentos de tutoria futuros (de hoje em diante) para TODOS os seus tutorados.\n\nEsta ação não pode ser desfeita. Deseja continuar?')) return;

    if (!data.agendamentos) data.agendamentos = [];
    const today = getTodayString();
    const agendamentosAntes = data.agendamentos.length;

    // Filtra, mantendo apenas os agendamentos passados.
    data.agendamentos = data.agendamentos.filter(a => a.data < today);

    const agendamentosDepois = data.agendamentos.length;
    const removidos = agendamentosAntes - agendamentosDepois;

    await persistirDados();
    alert(`${removidos} agendamentos futuros foram removidos com sucesso!`);
    renderTutoria(); // Re-renderiza a tela para mostrar a lista de agendamentos vazia.
}

function agendarProximoTutorado() {
    const id = document.getElementById('selAgendarTutorado').value;
    if (!id) return alert('Selecione um tutorado.');
    
    const today = getTodayString();
    // Encontra o primeiro slot livre no futuro
    const slot = (data.agendamentos || [])
        .sort((a,b) => a.data.localeCompare(b.data) || a.inicio.localeCompare(b.inicio))
        .find(a => !a.tutoradoId && a.data >= today);
        
    if (slot) {
        slot.tutoradoId = parseInt(id);
        persistirDados();
        renderTutoria();
        alert('Agendado para ' + formatDate(slot.data) + ' às ' + slot.inicio);
    } else {
        alert('Não há horários livres na agenda. Gere mais horários.');
    }
}

// --- NOVO SISTEMA DE ORDENAÇÃO DE AGENDAMENTO ---

async function prepararAgendamentoAuto(criterio) {
    let lista = [...(data.tutorados || [])];
    if (lista.length === 0) return alert('Você não possui tutorados cadastrados.');

    closeModal('modalOpcoesAgendamento');

    if (criterio === 'alfabetica') {
        lista.sort((a, b) => a.nome_estudante.localeCompare(b.nome_estudante));
    } else if (criterio === 'turma') {
        lista.sort((a, b) => a.turma.localeCompare(b.turma) || a.nome_estudante.localeCompare(b.nome_estudante));
    } else if (criterio === 'atencao') {
        // Conta encontros realizados para cada tutorado
        const contagem = {};
        (data.encontros || []).forEach(e => {
            contagem[e.tutoradoId] = (contagem[e.tutoradoId] || 0) + 1;
        });
        
        lista.sort((a, b) => {
            const countA = contagem[a.id] || 0;
            const countB = contagem[b.id] || 0;
            return countA - countB || a.nome_estudante.localeCompare(b.nome_estudante);
        });
    } else if (criterio === 'manual') {
        return abrirModalOrdenacaoManual();
    }

    agendarTodosTutorados(lista);
}

function abrirModalOrdenacaoManual() {
    const container = document.getElementById('listaManualTutorados');
    const lista = [...(data.tutorados || [])].sort((a, b) => a.nome_estudante.localeCompare(b.nome_estudante));
    
    container.innerHTML = lista.map(t => `
        <div class="manual-sort-item" draggable="true" data-id="${t.id}" 
             ondragstart="dragStartSort(event)" ondragover="allowDropMap(event)" ondrop="dropSort(event)"
             style="background:white; padding:10px; margin-bottom:5px; border:1px solid #cdd5e1; border-radius:5px; cursor:move; display:flex; align-items:center; gap:10px;">
            <span style="color:#cdd5e1;">☰</span>
            <div style="flex-grow:1;">
                <strong>${t.nome_estudante}</strong>
                <div style="font-size:11px; color:#5f6b7f;">${t.turma}</div>
            </div>
        </div>
    `).join('');
    
    showModal('modalOrdenacaoManual');
}

let draggedItem = null;
function dragStartSort(e) {
    draggedItem = e.currentTarget;
    e.dataTransfer.effectAllowed = 'move';
}

function dropSort(e) {
    e.preventDefault();
    const target = e.currentTarget;
    if (draggedItem && draggedItem !== target) {
        const container = document.getElementById('listaManualTutorados');
        const allItems = [...container.querySelectorAll('.manual-sort-item')];
        const draggedIdx = allItems.indexOf(draggedItem);
        const targetIdx = allItems.indexOf(target);

        if (draggedIdx < targetIdx) {
            target.after(draggedItem);
        } else {
            target.before(draggedItem);
        }
    }
}

function confirmarAgendamentoManual() {
    const container = document.getElementById('listaManualTutorados');
    const ids = Array.from(container.querySelectorAll('.manual-sort-item')).map(el => el.dataset.id);
    
    const listaOrdenada = ids.map(id => data.tutorados.find(t => t.id == id));
    
    closeModal('modalOrdenacaoManual');
    agendarTodosTutorados(listaOrdenada);
}

// --- ENCONTROS: EDIÇÃO E EXCLUSÃO ---

function editarEncontro(id) {
    const e = (data.encontros || []).find(x => x.id == id);
    if (!e) return;

    document.getElementById('encontroId').value = e.id;
    document.getElementById('encontroTutorado').value = e.tutoradoId;
    document.getElementById('encontroData').value = e.data;
    document.getElementById('encontroTema').value = e.tema;
    document.getElementById('encontroResumo').value = e.resumo;
    
    document.getElementById('tituloModalEncontro').textContent = '✏️ Editar Encontro';
    showModal('modalNovoEncontro');
}

function removerEncontro(id) {
    if (!confirm('Excluir permanentemente este registro de encontro?')) return;
    
    data.encontros = (data.encontros || []).filter(e => e.id != id);
    persistirDados();
    // Remove também do histórico compartilhado da escola (espelho para os demais tutores).
    removerEncontroHistoricoCompartilhado(id).catch(e => console.warn('Erro ao remover do histórico compartilhado:', e));

    // Se estiver na ficha do aluno, atualiza a lista
    const currentFichaId = document.getElementById('tutoradoFichaNome').dataset.tutoradoId;
    if (currentFichaId) abrirFichaTutorado(currentFichaId);
}

async function agendarTodosTutorados(listaOrdenada = null) {
    if (!listaOrdenada) {
        if (!confirm('Deseja refazer completamente a agenda usando a ordem alfabética padrão?')) return;
        listaOrdenada = getTutoradosValidos().sort((a, b) => a.nome_estudante.localeCompare(b.nome_estudante));
    } else {
         if (!confirm('ATENÇÃO: O sistema irá APAGAR e REFAZER completamente a agenda de tutorias futuras para todos os tutorados baseando-se na ordem selecionada.\n\nDeseja continuar?')) return;
    }

    // Só agenda tutorados válidos (ativos, sem duplicata de remanejamento), mesmo quando vem uma lista ordenada.
    const validosIds = new Set(getTutoradosValidos().map(t => t.id));
    const tutorados = listaOrdenada.filter(t => validosIds.has(t.id));
    if (tutorados.length === 0) return alert('Você não possui tutorados ativos cadastrados.');

    // 1. Carregar calendário escolar (bimestres, exceções e feriados) definido pela gestão.
    let excecoesGrade = [], configBimestres = [], feriadosEscolares = [], escolaUF = '', escolaCidade = '';
    if (currentUser && currentUser.schoolId) {
        const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
        const gestorData = await getData('app_data', key);
        if (gestorData) {
            excecoesGrade = gestorData.gradeHorariaExcecoes || [];
            configBimestres = gestorData.configBimestres || [];
            feriadosEscolares = gestorData.feriadosEscolares || [];
            escolaUF = gestorData.escolaUF || '';
            escolaCidade = gestorData.escolaCidade || '';
        }
    }

    // Contexto de dia letivo: usado para pular feriados/férias/recesso ao gerar a agenda.
    const calCtx = (typeof CalendarioEscolar !== 'undefined')
        ? CalendarioEscolar.montarContextoCalendario({ configBimestres, feriadosEscolares, gradeHorariaExcecoes: excecoesGrade, uf: escolaUF, cidade: escolaCidade })
        : null;

    // Definir Fim do ano letivo (usa o fim do último bimestre; se não houver, cai no fim de semestre padrão).
    const hoje = new Date();
    const ano = hoje.getFullYear();
    const mes = hoje.getMonth(); // 0-11
    let dataFim;
    const fimLetivo = calCtx && typeof CalendarioEscolar !== 'undefined' ? CalendarioEscolar.fimDoAnoLetivo(calCtx) : null;
    if (fimLetivo) {
        dataFim = new Date(fimLetivo + 'T23:59:59Z');
    } else if (mes < 6) { // 1º Semestre (até 30 de Junho)
        dataFim = new Date(Date.UTC(ano, 5, 30, 23, 59, 59));
    } else { // 2º Semestre (até 20 de Dezembro)
        dataFim = new Date(Date.UTC(ano, 11, 20, 23, 59, 59));
    }

    // 2. Obter Grade de Horários (Tutoria)
    const gradeEscola = await getGradeEscola();
    const meusHorarios = data.horariosAulas || [];

    const blocosTutoriaNormais = gradeEscola.filter(g => 
        (g.tipo === 'tutoria') ||
        ((!g.tipo || g.tipo === '') && meusHorarios.some(a => a.id_bloco == g.id && a.tipo === 'tutoria'))
    );

    if (blocosTutoriaNormais.length === 0) return alert('Não há horários de Tutoria definidos na sua Agenda (Grade). Configure-os primeiro na tela de Agenda.');

    // 3. [REESCRITO] Inicia uma NOVA lista de agendamentos, mantendo apenas os que já passaram.
    const todayStr = new Date().toISOString().split('T')[0];
    let novosAgendamentos = (data.agendamentos || []).filter(a => a.data < todayStr);

    // 4. [REESCRITO] Gera todos os novos slots futuros usando um loop UTC-safe.
    let cursor = new Date(todayStr + 'T12:00:00Z'); // Começa hoje ao meio-dia UTC

    while (cursor <= dataFim) {
        const dataStr = cursor.toISOString().split('T')[0];
        const diaSemana = cursor.getUTCDay(); // 0=Dom, 1=Seg...

        // Pula feriados, férias e recessos (fora dos bimestres cadastrados pela gestão).
        if (calCtx && !CalendarioEscolar.estaEmPeriodoLetivo(dataStr, calCtx)) {
            cursor.setUTCDate(cursor.getUTCDate() + 1);
            continue;
        }

        const excecaoDoDia = excecoesGrade.find(e => e.data === dataStr);

        let blocosDeTutoriaParaHoje = [];

        if (excecaoDoDia) {
            blocosDeTutoriaParaHoje = excecaoDoDia.blocos.filter(b => b.tipo === 'tutoria');
        } else if (diaSemana >= 1 && diaSemana <= 5) {
            blocosDeTutoriaParaHoje = blocosTutoriaNormais.filter(b => b.diaSemana == diaSemana);
        }

        if (blocosDeTutoriaParaHoje.length > 0) {
            blocosDeTutoriaParaHoje.forEach(b => {
                // Adiciona o novo slot diretamente na nova lista, sem verificar existência.
                novosAgendamentos.push({ id: novoId(), data: dataStr, inicio: b.inicio, fim: b.fim, tutoradoId: null });
            });
        }
        // Avança o cursor para o próximo dia de forma segura
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    // 5. Distribuir Alunos (Round Robin / Rotativo)
    const slotsLivres = novosAgendamentos
        .filter(a => a.data >= todayStr)
        .sort((a,b) => a.data.localeCompare(b.data) || a.inicio.localeCompare(b.inicio));

    if (slotsLivres.length === 0) return alert('Nenhum horário disponível gerado.');

    let tIndex = 0;

    slotsLivres.forEach(slot => {
        slot.tutoradoId = tutorados[tIndex].id;
        tIndex = (tIndex + 1) % tutorados.length;
    });

    // 6. [REESCRITO] Substitui a lista de agendamentos antiga pela nova, de uma só vez.
    data.agendamentos = novosAgendamentos;

    await persistirDados();
    renderTutoria();
    alert(`Agenda gerada até ${formatDate(dataFim.toISOString().split('T')[0])}.\n${slotsLivres.length} atendimentos agendados e distribuídos.`);
}

async function abrirModalNovoTutorado() {
    // Carregar dados da escola (Gestor)
    let turmasEscola = [];
    let estudantesEscola = [];
    
    if (currentUser && currentUser.schoolId) {
        // `estudantes` chega pela lista publicada da escola (ver obterDadosGestor).
        const gestorData = await obterDadosGestor();
        if (gestorData) {
            turmasEscola = gestorData.turmas || [];
            estudantesEscola = gestorData.estudantes || [];
        }
    }

    // Altera o título do modal conforme a visão
    const modalTitle = document.querySelector('#modalNovoTutorado h3');
    if (modalTitle) { // Este seletor pode não existir, então verificamos
        if (currentViewMode === 'aee') modalTitle.textContent = 'Adicionar Novo Estudante (AEE)';
        else if (currentViewMode === 'projeto') modalTitle.textContent = 'Adicionar Novo Estudante (Projeto)';
        else modalTitle.textContent = 'Adicionar Novo Tutorado';
    }

    // Salva temporariamente no DOM para acesso no onchange
    const modal = document.getElementById('modalNovoTutorado');
    modal.dataset.estudantes = JSON.stringify(estudantesEscola);

    const selectTurma = document.getElementById('tutoradoTurmaSelect');
    selectTurma.innerHTML = '<option value="">Selecione a Turma...</option>' + 
        turmasEscola.map(t => `<option value="${t.id}">${t.nome}</option>`).join('');
    
    const selectEstudante = document.getElementById('tutoradoEstudanteSelect');
    selectEstudante.innerHTML = '<option value="">Selecione a Turma primeiro...</option>';
    selectEstudante.disabled = true;

    showModal('modalNovoTutorado');
}

function carregarEstudantesTutorado() {
    const modal = document.getElementById('modalNovoTutorado');
    const estudantesEscola = JSON.parse(modal.dataset.estudantes || '[]');
    const turmaId = document.getElementById('tutoradoTurmaSelect').value;
    const selectEstudante = document.getElementById('tutoradoEstudanteSelect');

    if (!turmaId) {
        selectEstudante.innerHTML = '<option value="">Selecione a Turma primeiro...</option>';
        selectEstudante.disabled = true;
        return;
    }

    const filtrados = estudantesEscola
        .filter(e => e.id_turma == turmaId && e.status === 'Ativo')
        .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
    selectEstudante.innerHTML = '<option value="">Selecione o Estudante...</option>' + 
        filtrados.map(e => `<option value="${e.id}">${e.nome_completo}</option>`).join('');
    selectEstudante.disabled = false;
}

function salvarTutorado(e) {
    e.preventDefault();
    const selectTurma = document.getElementById('tutoradoTurmaSelect');
    const selectEstudante = document.getElementById('tutoradoEstudanteSelect');
    
    const turmaNome = selectTurma.options[selectTurma.selectedIndex].text;
    const estudanteNome = selectEstudante.options[selectEstudante.selectedIndex].text;
    const estudanteId = selectEstudante.value;

    if (!estudanteId) return alert('Selecione um estudante.');
    
    if (!data.tutorados) data.tutorados = [];

    // Evitar duplicidade casando por id OU por nome (remanejamento troca o id: o tutorado pode existir
    // apontando pro id antigo). Se já existir, RE-VINCULA ao estudante ativo selecionado (cura o vínculo
    // quebrado e faz o tutorado voltar a aparecer) em vez de só alertar.
    const nomeNorm = normNomeTut(estudanteNome);
    const existente = data.tutorados.find(t => t.id_estudante_origem == estudanteId || normNomeTut(t.nome_estudante) === nomeNorm);
    if (existente) {
        existente.id_estudante_origem = estudanteId;
        existente.turma = turmaNome;
        existente.nome_estudante = estudanteNome;
        persistirDados();
        closeModal('modalNovoTutorado');
        renderTutoria();
        return alert('Este estudante já é seu tutorado — o vínculo foi atualizado para a turma atual.');
    }

    const novoTutorado = {
        id: Date.now(),
        nome_estudante: estudanteNome,
        turma: turmaNome,
        id_estudante_origem: estudanteId
    };
    data.tutorados.push(novoTutorado);

    persistirDados();
    sincronizarTutoradoComPainelAeeCompartilhado(novoTutorado).catch(e => console.warn('Erro ao sincronizar com Painel AEE:', e));
    closeModal('modalNovoTutorado');
    renderTutoria();
}

function abrirFichaTutorado(id) {
    if (typeof tlAplicarLotesDesfeitos === 'function') tlAplicarLotesDesfeitos();
    const t = data.tutorados.find(x => x.id == id);
    if (!t) return;
    
    const titleEl = document.getElementById('tutoradoFichaNome');
    titleEl.textContent = t.nome_estudante;
    titleEl.dataset.tutoradoId = id; // Armazena para recarregamento dinâmico
    
    // Injeta botão de desvincular se não existir
    let actionContainer = document.getElementById('tutoradoAcoesContainer');
    if (!actionContainer) {
        actionContainer = document.createElement('div');
        actionContainer.id = 'tutoradoAcoesContainer';
        actionContainer.style.marginTop = '10px';
        titleEl.parentNode.insertBefore(actionContainer, titleEl.nextSibling);
    }

    // Container para Info Extra (Professor)
    let infoContainer = document.getElementById('tutoradoInfoContainer');
    if (!infoContainer) {
        infoContainer = document.createElement('div');
        infoContainer.id = 'tutoradoInfoContainer';
        actionContainer.parentNode.insertBefore(infoContainer, actionContainer.nextSibling);
    }

    if (currentViewMode === 'aee' || currentViewMode === 'projeto') {
        // --- VISÃO AEE / PROJETO ---
        actionContainer.innerHTML = `
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button class="btn btn-danger btn-sm" onclick="desvincularTutorado(${t.id})">Desvincular</button>
            </div>
        `;

        if (infoContainer) infoContainer.style.display = 'none';

        // Oculta seções padrão (Agendamentos e Histórico)
        const agendamentosDiv = document.getElementById('tutoradoFichaAgendamentos');
        const historicoDiv = document.getElementById('tutoradoFichaHistorico');
        
        // Tenta ocultar os títulos (H3/H4) anteriores aos divs para limpar a tela
        if (agendamentosDiv) {
            agendamentosDiv.style.display = 'none';
            if (agendamentosDiv.previousElementSibling && /^H[1-6]$/.test(agendamentosDiv.previousElementSibling.tagName)) {
                agendamentosDiv.previousElementSibling.style.display = 'none';
            }
        }
        if (historicoDiv) {
            historicoDiv.style.display = 'none';
            if (historicoDiv.previousElementSibling && /^H[1-6]$/.test(historicoDiv.previousElementSibling.tagName)) {
                historicoDiv.previousElementSibling.style.display = 'none';
            }
        }
        // Limpa o histórico de tutores anteriores (só faz sentido na visão de Tutoria)
        const histAnteriorDiv = document.getElementById('tutoradoFichaHistoricoAnterior');
        if (histAnteriorDiv) histAnteriorDiv.innerHTML = '';

        // Injeta container AEE (Campos de Diagnóstico e Relatório)
        let aeeContainer = document.getElementById('aeeEstudanteContainer');
        if (!aeeContainer) {
            aeeContainer = document.createElement('div');
            aeeContainer.id = 'aeeEstudanteContainer';
            // Insere após o container de ações
            actionContainer.parentNode.insertBefore(aeeContainer, actionContainer.nextSibling);
        }
        aeeContainer.style.display = 'block';
        
        const anexoPaee = t.anexoPaee;
        // Controle de envio do Anexo III já preenchido em Word - lê o texto no navegador e pede pra IA
        // ESTRUTURAR os campos (ia_estagiario.js: analisarAnexoPaeeWord); o arquivo em si nunca é
        // enviado a lugar nenhum (nem IA, nem Drive). Reaproveitado no estado "nada enviado" abaixo; o
        // estado "já salvo" mostra Editar (que reabre a mesma tela de revisão) em vez de reenviar.
        const anexoPaeeUploadHtml = `
            <div style="margin-top:12px; border-top:1px dashed #cdd5e1; padding-top:12px;">
                <label for="anexoPaeeArquivoFile_${t.id}" class="btn btn-sm btn-primary" style="padding:2px 8px; font-size:12px;">📤 Enviar Anexo III (Word)</label>
                <input type="file" id="anexoPaeeArquivoFile_${t.id}" accept=".doc,.docx" style="display:none;" onchange="analisarAnexoPaeeWord(${t.id}, 'anexoPaeeArquivoFile_${t.id}', 'anexoPaeeUploadStatus_${t.id}')">
                <span id="anexoPaeeUploadStatus_${t.id}" style="margin-left:10px; font-size:12px; color:#3d4759;"></span>
                <p style="margin:8px 0 0 0; font-size:11px; color:#7a869a;">Envie o Anexo III já preenchido em Word: a IA lê e preenche os campos abaixo pra você revisar e salvar (sem impressão automática).</p>
            </div>
        `;
        // Substitui os antigos campos de texto livre "Diagnóstico / Voar" e "Relatório" - agora esse
        // espaço mostra o Anexo III-PAEE (enviado como arquivo Word ou estruturado pelo wizard
        // Estagiário) direto na página, sempre visível (sem precisar expandir nenhuma seta).
        const anexoPaeeSectionHtml = anexoPaee ? (() => {
            const db = anexoPaee.dadosBasicos || {};
            const elegibilidadeLabels = (typeof ANEXO_PAEE_ELEGIBILIDADE !== 'undefined')
                ? ANEXO_PAEE_ELEGIBILIDADE.filter(o => (db.elegibilidade || []).includes(o.token)).map(o => o.label)
                : [];
            const apoiosLabels = (typeof ANEXO_PAEE_APOIOS !== 'undefined')
                ? ANEXO_PAEE_APOIOS.filter(o => (db.apoios || []).includes(o.token)).map(o => o.label)
                : [];
            const sexoLabel = db.sexo === 'F' ? 'Feminino' : (db.sexo === 'M' ? 'Masculino' : 'Não informado');
            const camposIaHtml = (typeof ANEXO_PAEE_CAMPOS_IA !== 'undefined')
                ? ANEXO_PAEE_CAMPOS_IA.map(c => `
                    <div style="margin-top:12px;">
                        <label style="font-weight:bold; display:block; margin-bottom:4px; font-size:12px; color:#1b4488;">${c.label}</label>
                        <textarea readonly rows="3" style="width:100%; border:1px solid #cdd5e1; padding:8px; border-radius:4px; font-family:inherit; font-size:12px; background-color:white;">${(anexoPaee.dados || {})[c.key] || ''}</textarea>
                    </div>
                `).join('')
                : '';

            return `
                <div style="margin-top:20px;">
                    <label style="font-weight:bold; display:block; margin-bottom:5px; color:#1b4488;">Anexo III - PAEE</label>
                    <div style="background:#f6f8fb; padding:15px; border-radius:6px; border:1px solid #e3e8ef;">
                        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                            <span style="font-size:12px; color:#2f855a;">✅ Salvo (atualizado em ${formatDate(anexoPaee.atualizadoEm)})</span>
                            <button class="btn btn-sm btn-secondary" style="padding:2px 8px; font-size:12px;" onclick="reimprimirAnexoPaeeSalvo(${t.id}, 'pdf')">📄 PDF</button>
                            <button class="btn btn-sm btn-info" style="padding:2px 8px; font-size:12px;" onclick="reimprimirAnexoPaeeSalvo(${t.id})">🖨️ Reimprimir</button>
                            <button class="btn btn-sm btn-secondary" style="padding:2px 8px; font-size:12px;" onclick="editarAnexoPaeeSalvo(${t.id})">✏️ Editar</button>
                        </div>
                        <div style="margin-top:12px; display:grid; grid-template-columns: 1fr 1fr; gap:8px; font-size:12px;">
                            <div><strong>Nascimento:</strong> ${db.dataNascimento || 'Não informado'}</div>
                            <div><strong>Escolaridade:</strong> ${db.escolaridade || 'Não informado'}</div>
                            <div><strong>Turno:</strong> ${db.turno || 'Não informado'}</div>
                            <div><strong>Sexo:</strong> ${sexoLabel}</div>
                            <div><strong>Nível de Apoio:</strong> ${db.nivelApoio ? 'Nível ' + db.nivelApoio : 'Não informado'}</div>
                        </div>
                        <div style="margin-top:8px; font-size:12px;">
                            <strong>Elegibilidade:</strong> ${elegibilidadeLabels.join(', ') || 'Não informado'}<br>
                            <strong>Apoios/Recursos/Serviços:</strong> ${apoiosLabels.join(', ') || 'Nenhum'}
                        </div>
                        ${camposIaHtml}
                    </div>
                </div>
            `;
        })() : `
            <div style="margin-top:20px;">
                <label style="font-weight:bold; display:block; margin-bottom:5px; color:#1b4488;">Anexo III - PAEE</label>
                <div style="background:#f6f8fb; padding:15px; border-radius:6px; border:1px solid #e3e8ef;">
                    <p style="margin:0; font-size:13px; color:#5f6b7f;">Nenhum Anexo III-PAEE enviado ainda. Envie o Word já preenchido abaixo, ou gere pelo "✨ Estagiário".</p>
                    ${anexoPaeeUploadHtml}
                </div>
            </div>
        `;
        const isDiagnostico = t.aee_categoria_diagnostico || false;
        const isProjeto = t.aee_categoria_projeto || false;

        aeeContainer.innerHTML = `
            <div style="margin-top:20px; margin-bottom: 20px; background: #f0fff4; padding: 10px; border: 1px solid #c6f6d5; border-radius: 5px;">
                <label style="font-weight:bold; display:block; margin-bottom:5px; font-size:14px; color:#276749;">Categoria:</label>
                <div style="display:flex; gap:20px;">
                    <label style="cursor:pointer; display:flex; align-items:center; gap:5px;">
                        <input type="checkbox" id="aeeCategoriaDiagnostico" onchange="salvarDadosAee(${t.id})" ${isDiagnostico ? 'checked' : ''}> 
                        <span>Diagnóstico</span>
                    </label>
                    <label style="cursor:pointer; display:flex; align-items:center; gap:5px;">
                        <input type="checkbox" id="aeeCategoriaProjeto" onchange="salvarDadosAee(${t.id})" ${isProjeto ? 'checked' : ''}> 
                        <span>Projeto</span>
                    </label>
                </div>
            </div>
            ${anexoPaeeSectionHtml}
            ${renderAnexosIVHtml(t, true)}
        `;

    } else {
        // --- VISÃO PADRÃO (PROFESSOR) ---
        actionContainer.innerHTML = `
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button class="btn btn-success btn-sm" onclick="registrarEncontroAtalho(${t.id})">📅 Registrar Encontro</button>
                <button class="btn btn-primary btn-sm" onclick="imprimirRelatorioTutorado(${t.id}, '${t.nome_estudante}')">🖨️ Relatório Semestral</button>
                <button class="btn btn-danger btn-sm" onclick="desvincularTutorado(${t.id})">Desvincular Tutorado</button>
            </div>
        `;

        // Restaura seções padrão
        const agendamentosDiv = document.getElementById('tutoradoFichaAgendamentos');
        const historicoDiv = document.getElementById('tutoradoFichaHistorico');
        
        if (agendamentosDiv) {
            agendamentosDiv.style.display = 'block';
            if (agendamentosDiv.previousElementSibling && /^H[1-6]$/.test(agendamentosDiv.previousElementSibling.tagName)) {
                agendamentosDiv.previousElementSibling.style.display = 'block';
            }
        }
        if (historicoDiv) {
            historicoDiv.style.display = 'block';
            if (historicoDiv.previousElementSibling && /^H[1-6]$/.test(historicoDiv.previousElementSibling.tagName)) {
                historicoDiv.previousElementSibling.style.display = 'block';
            }
        }
        
        // Oculta container AEE se existir
        const aeeContainer = document.getElementById('aeeEstudanteContainer');
        if (aeeContainer) aeeContainer.style.display = 'none';

        // Exibe container de Info Extra
        if (infoContainer) {
            infoContainer.style.display = 'block';
            const dataNasc = t.data_nascimento || '';
            
            let idade = '';
            if (dataNasc) {
                const today = new Date();
                const birthDate = new Date(dataNasc);
                let age = today.getFullYear() - birthDate.getFullYear();
                const m = today.getMonth() - birthDate.getMonth();
                if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
                idade = age;
            }

            infoContainer.innerHTML = `
                <div class="card" style="margin-top:15px; background:#fff; border:1px solid #e3e8ef; padding:15px;">
                    <h4 style="margin-top:0; color:#1b4488; border-bottom:1px solid #e3e8ef; padding-bottom:5px; margin-bottom:15px;">📝 Ficha do Estudante</h4>
                    
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-bottom:15px;">
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Data de Nascimento:</label>
                            <div style="display:flex; gap:5px;">
                                <input type="date" id="tutDataNasc" value="${dataNasc}" onchange="calcularIdadeTutorado(); salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">
                                <input type="text" id="tutIdade" value="${idade}" readonly placeholder="Idade" style="width:60px; padding:5px; background:#f6f8fb; color:#5f6b7f; border:1px solid #cdd5e1; border-radius:4px; text-align:center;">
                            </div>
                        </div>
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Telefone do Aluno:</label>
                            <input type="text" id="tutTelAluno" value="${t.telefone_aluno || ''}" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">
                        </div>
                    </div>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-bottom:15px;">
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Nome do Responsável:</label>
                            <input type="text" id="tutNomeResp" value="${t.nome_responsavel || ''}" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">
                        </div>
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Telefone do Responsável:</label>
                            <input type="text" id="tutTelResp" value="${t.telefone_responsavel || ''}" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">
                        </div>
                    </div>
                    <div style="margin-bottom:15px;">
                        <label style="font-size:12px; font-weight:bold; display:block;">Projeto de Vida:</label>
                        <textarea id="tutProjetoVida" rows="2" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">${t.projeto_vida || ''}</textarea>
                    </div>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-bottom:15px;">
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Clube (1º Semestre):</label><input type="text" id="tutClube1" value="${t.clube_1 || ''}" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Clube (2º Semestre):</label><input type="text" id="tutClube2" value="${t.clube_2 || ''}" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                    </div>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px;">
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Eletiva (1º Semestre):</label><input type="text" id="tutEletiva1" value="${t.eletiva_1 || ''}" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Eletiva (2º Semestre):</label><input type="text" id="tutEletiva2" value="${t.eletiva_2 || ''}" onblur="salvarDadosTutorado(${t.id})" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                    </div>
                    <div id="boletimTutoradoFicha" style="margin-top:15px;"></div>
                </div>
            `;
            preencherBoletimTutorado(t);
        }

        // Preencher listas (Agendamentos e Histórico)
        const agendamentos = (data.agendamentos || []).filter(a => a.tutoradoId == id && a.data >= getTodayString()).sort((a,b) => a.data.localeCompare(b.data));
        const encontros = (data.encontros || []).filter(e => e.tutoradoId == id).sort((a,b) => b.data.localeCompare(a.data)); // Decrescente

        document.getElementById('tutoradoFichaAgendamentos').innerHTML = agendamentos.length > 0 
            ? agendamentos.map(a => `<div class="card" style="padding:10px; margin-bottom:5px; border-left:4px solid #2563c9; background:#fff;"><strong>${formatDate(a.data)}</strong> às ${a.inicio}</div>`).join('')
            : '<p class="empty-state">Nenhum agendamento futuro.</p>';

        document.getElementById('tutoradoFichaHistorico').innerHTML = encontros.length > 0
            ? encontros.map(e => `
                <div class="card" style="padding:15px; margin-bottom:10px; background:#f6f8fb; border:1px solid #e3e8ef; position:relative;">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
                        <div style="font-weight:bold; color:#1c2536;">📅 ${formatDate(e.data)} - ${e.tema}${e.coletiva ? ' <span style="background:#edf3fd; color:#1f55ad; font-size:10px; padding:1px 6px; border-radius:4px; font-weight:bold;">COLETIVA</span>' : ''}${e.faltou ? ' <span style="background:#fed7d7; color:#9b2c2c; font-size:10px; padding:1px 6px; border-radius:4px; font-weight:bold;">FALTOU</span>' : ''}</div>
                        <div class="no-print">
                            <button class="btn btn-xs btn-secondary" onclick="editarEncontro(${e.id})" style="padding:2px 6px; font-size:10px;">✏️</button>
                            <button class="btn btn-xs btn-danger" onclick="removerEncontro(${e.id})" style="padding:2px 6px; font-size:10px;">🗑️</button>
                        </div>
                    </div>
                    <p style="margin:0; font-size:13px; color:#3d4759; white-space:pre-wrap;">${e.resumo}</p>
                </div>`).join('')
            : '<p class="empty-state">Nenhum encontro registrado.</p>';

        // Espelha os encontros deste tutorado no histórico compartilhado (inclui registros antigos) e,
        // em seguida, carrega os registros feitos por tutores anteriores deste mesmo estudante.
        backfillHistoricoTutorado(t)
            .catch(err => console.warn('Erro no backfill do histórico:', err))
            .finally(() => carregarHistoricoTutoresAnteriores(t).catch(err => console.warn('Erro ao carregar histórico anterior:', err)));
    }

    showScreen('tutoradoDetalhe');
}

function calcularIdadeTutorado() {
    const dataNasc = document.getElementById('tutDataNasc').value;
    const idadeInput = document.getElementById('tutIdade');
    if (!dataNasc) {
        idadeInput.value = '';
        return;
    }
    const today = new Date();
    const birthDate = new Date(dataNasc);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    idadeInput.value = age;
}

function salvarDadosTutorado(id) {
    const t = data.tutorados.find(x => x.id == id);
    if (!t) return;
    t.data_nascimento = document.getElementById('tutDataNasc').value;
    t.telefone_aluno = document.getElementById('tutTelAluno').value;
    t.nome_responsavel = document.getElementById('tutNomeResp').value;
    t.telefone_responsavel = document.getElementById('tutTelResp').value;
    t.projeto_vida = document.getElementById('tutProjetoVida').value;
    t.clube_1 = document.getElementById('tutClube1').value;
    t.clube_2 = document.getElementById('tutClube2').value;
    t.eletiva_1 = document.getElementById('tutEletiva1').value;
    t.eletiva_2 = document.getElementById('tutEletiva2').value;
    
    // Sincroniza com o cadastro principal do estudante
    if (t.id_estudante_origem) {
        const est = data.estudantes.find(e => e.id == t.id_estudante_origem);
        if (est) {
            est.data_nascimento = t.data_nascimento;
            est.telefone_aluno = t.telefone_aluno;
            est.nome_responsavel = t.nome_responsavel;
            est.telefone_responsavel = t.telefone_responsavel;
            est.projeto_vida = t.projeto_vida;
            est.clube_1 = t.clube_1;
            est.clube_2 = t.clube_2;
            est.eletiva_1 = t.eletiva_1;
            est.eletiva_2 = t.eletiva_2;
        }
    }

    persistirDados();
}

// Sincroniza um tutorado editado em "Meus Alunos" (Modo AEE) com o Painel AEE compartilhado da escola
// (app_data_school_{schoolId}_aee) - sem isso, edições feitas aqui (categoria, upload/exclusão de
// relatório, novo aluno adicionado) ficavam só no documento pessoal do professor (app_data_{uid},
// gravado por persistirDados) e nunca apareciam pro Gestor/colegas no Painel AEE nem entravam no
// contexto do Anexo IV - só existia uma migração manual única (admin.js: migrarDadosAEECompartilhado)
// que copiou uma foto antiga uma única vez, sem manter isso sincronizado depois.
// Casa a entrada pelo id_estudante_origem (estável entre a cópia pessoal e a compartilhada, é o que a
// migração usa) e cai pro id local só se não houver id_estudante_origem. Nunca mexe em anexoPaee/
// anexosIV (só a wizard do Estagiário escreve neles).
async function sincronizarTutoradoComPainelAeeCompartilhado(tutorado) {
    if (!tutorado || !currentUser || !currentUser.schoolId || currentViewMode !== 'aee') return;

    const camposSincronizados = ['nome_estudante', 'turma', 'id_estudante_origem', 'data_nascimento',
        'aee_diagnostico', 'aee_relatorio', 'aee_categoria_diagnostico', 'aee_categoria_projeto'];

    // [ADEQUAÇÃO SEDUC] O painel AEE da escola guarda nome e diagnóstico do estudante
    // num documento compartilhado. Depois do corte esse espelho para; a ficha continua
    // completa no aparelho de cada professor especializado.
    if (typeof podeEnviarDadoPessoal === 'function' && !podeEnviarDadoPessoal()) return;

    try {
        const aeeKey = `app_data_school_${currentUser.schoolId}_aee`;
        const aeeData = await getData('app_data', aeeKey) || {};
        if (!Array.isArray(aeeData.tutorados)) aeeData.tutorados = [];

        let entry = tutorado.id_estudante_origem
            ? aeeData.tutorados.find(t => t.id_estudante_origem == tutorado.id_estudante_origem)
            : aeeData.tutorados.find(t => t.id == tutorado.id);

        if (!entry) {
            entry = { id: tutorado.id };
            aeeData.tutorados.push(entry);
        }
        camposSincronizados.forEach(campo => {
            if (tutorado[campo] !== undefined) entry[campo] = tutorado[campo];
        });

        await saveData('app_data', aeeKey, aeeData);
    } catch (e) {
        console.warn('Erro ao sincronizar tutorado com o Painel AEE compartilhado:', e);
    }
}

// --- HISTÓRICO DE TUTORIA COMPARTILHADO (viaja com o estudante entre tutores) ---
// Cada registro de encontro de um tutorado vinculado a um estudante da escola (id_estudante_origem)
// é espelhado num documento compartilhado da escola (app_data_school_<schoolId>_tutoria). Assim, ao
// trocar de tutor, o novo professor vê os registros feitos pelos tutores anteriores para conhecer o
// estudante. O documento pessoal do professor (app_data_<uid>) continua sendo a fonte editável dos
// seus próprios encontros; o compartilhado é só um espelho de leitura para os demais tutores.
function getAutorUidAtual() {
    return currentUser ? String(currentUser.uid || currentUser.id || '') : '';
}

async function sincronizarEncontroHistoricoCompartilhado(encontro, tutorado) {
    if (!encontro || !tutorado || !tutorado.id_estudante_origem) return;
    if (!currentUser || !currentUser.schoolId) return;
    try {
        const key = `app_data_school_${currentUser.schoolId}_tutoria`;
        const shared = await getData('app_data', key) || {};
        if (!Array.isArray(shared.historico)) shared.historico = [];
        const autorUid = getAutorUidAtual();

        let entry = shared.historico.find(h => h.encontroId == encontro.id && String(h.autorUid) === autorUid);
        if (!entry) {
            entry = { encontroId: encontro.id, autorUid };
            shared.historico.push(entry);
        }
        entry.id_estudante_origem = tutorado.id_estudante_origem;
        entry.data = encontro.data;
        entry.tema = encontro.tema;
        entry.resumo = encontro.resumo;
        entry.coletiva = !!encontro.coletiva;
        entry.autorNome = currentUser.nome || 'Professor';
        entry.atualizadoEm = getTodayString();

        await saveData('app_data', key, shared);
    } catch (e) {
        console.warn('Erro ao sincronizar histórico de tutoria compartilhado:', e);
    }
}

async function removerEncontroHistoricoCompartilhado(encontroId) {
    if (!currentUser || !currentUser.schoolId) return;
    try {
        const key = `app_data_school_${currentUser.schoolId}_tutoria`;
        const shared = await getData('app_data', key);
        if (!shared || !Array.isArray(shared.historico)) return;
        const autorUid = getAutorUidAtual();
        const antes = shared.historico.length;
        shared.historico = shared.historico.filter(h => !(h.encontroId == encontroId && String(h.autorUid) === autorUid));
        if (shared.historico.length !== antes) await saveData('app_data', key, shared);
    } catch (e) {
        console.warn('Erro ao remover registro do histórico de tutoria compartilhado:', e);
    }
}

// Preenche, na ficha do tutorado, os registros feitos por OUTROS tutores deste mesmo estudante
// (somente leitura). Os encontros do próprio professor já aparecem, editáveis, em tutoradoFichaHistorico.
async function carregarHistoricoTutoresAnteriores(tutorado) {
    const container = document.getElementById('tutoradoFichaHistoricoAnterior');
    if (!container) return;
    container.innerHTML = '';
    if (!tutorado || !tutorado.id_estudante_origem || !currentUser || !currentUser.schoolId) return;

    let historico = [];
    try {
        const key = `app_data_school_${currentUser.schoolId}_tutoria`;
        const shared = await getData('app_data', key);
        const autorUid = getAutorUidAtual();
        historico = ((shared && shared.historico) || [])
            .filter(h => h.id_estudante_origem == tutorado.id_estudante_origem && String(h.autorUid) !== autorUid)
            .sort((a, b) => (b.data || '').localeCompare(a.data || ''));
    } catch (e) {
        console.warn('Erro ao carregar histórico de tutores anteriores:', e);
        return;
    }

    if (historico.length === 0) return;

    container.innerHTML = `
        <h3 style="margin-top:25px; border-top:1px solid #e3e8ef; padding-top:15px;">📚 Histórico de Tutores Anteriores</h3>
        <p style="font-size:12px; color:#5f6b7f; margin-top:0;">Registros feitos por outros tutores deste estudante (somente leitura).</p>
        ${historico.map(h => `
            <div class="card" style="padding:15px; margin-bottom:10px; background:#fffaf0; border:1px solid #feebc8;">
                <div style="font-weight:bold; color:#1c2536; margin-bottom:6px;">📅 ${formatDate(h.data)} - ${h.tema || ''}${h.coletiva ? ' <span style="background:#edf3fd; color:#1f55ad; font-size:10px; padding:1px 6px; border-radius:4px; font-weight:bold;">COLETIVA</span>' : ''}</div>
                <p style="margin:0 0 8px 0; font-size:13px; color:#3d4759; white-space:pre-wrap;">${h.resumo || ''}</p>
                <div style="font-size:11px; color:#7a869a;">Tutor(a): ${h.autorNome || 'Não informado'}</div>
            </div>
        `).join('')}
    `;
}

// Espelha, de uma vez, os encontros que o professor atual já tem deste tutorado no histórico
// compartilhado - garante que registros antigos (feitos antes deste recurso) também fiquem
// disponíveis para o próximo tutor. Faz no máximo uma escrita e só se algo mudou.
async function backfillHistoricoTutorado(tutorado) {
    if (!tutorado || !tutorado.id_estudante_origem || !currentUser || !currentUser.schoolId) return;
    const encontros = (data.encontros || []).filter(e => e.tutoradoId == tutorado.id);
    if (encontros.length === 0) return;
    try {
        const key = `app_data_school_${currentUser.schoolId}_tutoria`;
        const shared = await getData('app_data', key) || {};
        if (!Array.isArray(shared.historico)) shared.historico = [];
        const autorUid = getAutorUidAtual();
        let mudou = false;

        encontros.forEach(enc => {
            let entry = shared.historico.find(h => h.encontroId == enc.id && String(h.autorUid) === autorUid);
            if (!entry) {
                entry = { encontroId: enc.id, autorUid };
                shared.historico.push(entry);
                mudou = true;
            }
            if (entry.id_estudante_origem != tutorado.id_estudante_origem || entry.data != enc.data
                || entry.tema != enc.tema || entry.resumo != enc.resumo || !!entry.coletiva != !!enc.coletiva) {
                entry.id_estudante_origem = tutorado.id_estudante_origem;
                entry.data = enc.data;
                entry.tema = enc.tema;
                entry.resumo = enc.resumo;
                entry.coletiva = !!enc.coletiva;
                entry.autorNome = currentUser.nome || 'Professor';
                entry.atualizadoEm = getTodayString();
                mudou = true;
            }
        });

        if (mudou) await saveData('app_data', key, shared);
    } catch (e) {
        console.warn('Erro no backfill do histórico de tutoria:', e);
    }
}

function salvarDadosAee(id) {
    const t = data.tutorados.find(x => x.id == id);
    if (!t) return;
    
    // Os campos de texto livre "Diagnóstico/Voar" e "Relatório" saíram da ficha (substituídos pelos
    // dados estruturados do Anexo III-PAEE) - só atualiza t.aee_diagnostico/aee_relatorio se os
    // elementos ainda existirem na tela (ex: outra tela que ainda os use), preservando o valor salvo
    // caso contrário, já que essa função também é chamada pelos checkboxes de Categoria.
    const elDiagnostico = document.getElementById('aeeDiagnostico');
    const elRelatorio = document.getElementById('aeeRelatorio');
    if (elDiagnostico) t.aee_diagnostico = elDiagnostico.value;
    if (elRelatorio) t.aee_relatorio = elRelatorio.value;
    t.aee_categoria_diagnostico = document.getElementById('aeeCategoriaDiagnostico').checked;
    t.aee_categoria_projeto = document.getElementById('aeeCategoriaProjeto').checked;

    // Sincroniza com o cadastro principal do estudante para aparecer nas listas gerais
    if (t.id_estudante_origem) {
        const est = data.estudantes.find(e => e.id == t.id_estudante_origem);
        if (est) {
            est.aee_diagnostico = t.aee_diagnostico;
            est.aee_relatorio = t.aee_relatorio;
            // Sincroniza categorias também
            est.aee_categoria_diagnostico = t.aee_categoria_diagnostico;
            est.aee_categoria_projeto = t.aee_categoria_projeto;
        }
    }

    persistirDados();
    sincronizarTutoradoComPainelAeeCompartilhado(t).catch(e => console.warn('Erro ao sincronizar com Painel AEE:', e));
}

// Boletim (mapões da gestão) dentro da "Ficha do Estudante" da tela de Tutoria. Os dados vêm do
// painel da gestão: quem é gestor já os tem em `data`; o professor recebe pela lista publicada da
// escola (obterDadosGestor). Só na tela — o relatório impresso não leva o boletim.
async function preencherBoletimTutorado(t) {
    const el = document.getElementById('boletimTutoradoFicha');
    if (!el || !t || typeof montarTabelaNotasOficiaisHtml !== 'function') return;
    el.innerHTML = '';
    let fonte = null;
    try {
        fonte = (typeof currentViewMode !== 'undefined' && currentViewMode === 'gestor') ? data : await obterDadosGestor();
    } catch (e) { console.warn('[Tutoria] Boletim não carregou:', e); }
    if (!fonte) return;
    const html = montarTabelaNotasOficiaisHtml({
        notasBimestraisOficiais: fonte.notasBimestraisOficiais,
        avaliacoesGestor: fonte.avaliacoesGestor,
        notasAvaliacoesGestor: fonte.notasAvaliacoesGestor
    }, t.nome_estudante);
    // O professor pode ter aberto outro tutorado enquanto a busca rodava.
    const atual = document.getElementById('boletimTutoradoFicha');
    if (atual && atual === el) el.innerHTML = html ? `<div style="border-top:1px solid #e3e8ef; padding-top:12px;">${html}</div>` : '';
}

async function imprimirRelatorioTutorado(id, nome) {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth(); // 0-11
    const defaultSem = currentMonth < 6 ? 1 : 2;
    
    const input = prompt(`Digite o Semestre e Ano para o relatório (ex: ${defaultSem}/${currentYear}):`, `${defaultSem}/${currentYear}`);
    if (!input) return;
    
    const parts = input.split('/');
    if (parts.length !== 2) return alert('Formato inválido. Use Semestre/Ano (ex: 1/2026).');
    
    const semestre = parseInt(parts[0]);
    const ano = parseInt(parts[1]);
    
    if (![1, 2].includes(semestre) || isNaN(ano)) {
        return alert('Semestre deve ser 1 ou 2, e Ano deve ser válido.');
    }

    const t = data.tutorados.find(x => x.id == id);
    const encontros = encontrosDoSemestreTutorado(id, semestre, ano);
    if (encontros.length === 0) return alert('Nenhum registro encontrado para este período.');

    // A janela abre já (antes de qualquer espera), senão o navegador a bloqueia como pop-up.
    const win = window.open('', '', 'width=900,height=800');
    if (!win) return alert('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.');
    win.document.write('<p style="font-family:Arial; padding:40px;">Montando o relatório...</p>');

    // O boletim (mapão) fica só na ficha de tutoria da TELA: o relatório impresso não leva notas.
    const html = `
        <html>
        <head>
            <title>Relatório de Tutoria - ${nome}</title>
            <style>${CSS_RELATORIO_TUTORIA}</style>
        </head>
        <body>
            ${htmlRelatorioTutoriaTutorado(t, nome, encontros, semestre, ano)}
            <script>window.print();</script>
        </body>
        </html>
    `;

    win.document.open();
    win.document.write(html);
    win.document.close();
}

// Encontros de um tutorado num semestre (1 ou 2) do ano, em ordem de data. semestre 0 = ano todo.
function encontrosDoSemestreTutorado(id, semestre, ano) {
    return (data.encontros || []).filter(e => {
        if (e.tutoradoId != id || !e.data) return false;
        const anoEnc = parseInt(String(e.data).slice(0, 4), 10);
        const mes = parseInt(String(e.data).slice(5, 7), 10) - 1;
        if (anoEnc !== ano) return false;
        if (semestre === 1) return mes <= 5;
        if (semestre === 2) return mes >= 6;
        return true;
    }).sort((a, b) => String(a.data).localeCompare(String(b.data)));
}

const CSS_RELATORIO_TUTORIA = `
    body { font-family: Arial, sans-serif; padding: 40px; color: #000; line-height: 1.5; }
    h1 { text-align: center; font-size: 22px; margin: 0 0 5px 0; text-transform: uppercase; }
    .header { text-align: center; margin-bottom: 40px; border-bottom: 2px solid #000; padding-bottom: 20px; }
    .sub-header { font-size: 16px; margin-top: 5px; }
    .info { margin-bottom: 30px; font-size: 14px; border: 1px solid #ccc; padding: 15px; border-radius: 5px; }
    .registro { margin-bottom: 25px; }
    .registro-titulo { font-weight: bold; font-size: 15px; margin-bottom: 5px; text-decoration: underline; }
    .registro-texto { white-space: pre-wrap; text-align: justify; }
`;

// O relatório (ficha) de UM tutorado: usado no relatório semestral e nas fichas em lote.
function htmlRelatorioTutoriaTutorado(t, nome, encontros, semestre, ano) {
    t = t || {};
    const calcIdade = (dn) => {
        if(!dn) return '';
        const today = new Date();
        const bd = new Date(dn);
        let age = today.getFullYear() - bd.getFullYear();
        const m = today.getMonth() - bd.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < bd.getDate())) age--;
        return age;
    };
    // Nome da Escola (Pega do cabeçalho)
    const nomeEscola = document.querySelector('header h1') ? document.querySelector('header h1').textContent.replace('EdiProf - ', '') : 'Escola';
    const periodo = semestre ? `${semestre}º Semestre de ${ano}` : `Ano de ${ano}`;
    return `
            <div class="header">
                <h1>${nomeEscola}</h1>
                <div class="sub-header">Relatório de Tutoria - ${periodo}</div>
            </div>
            
            <div class="info">
                <table style="width:100%; border-collapse:collapse;">
                    <tr><td colspan="2"><strong>Professor Tutor:</strong> ${currentUser.nome}</td></tr>
                    <tr><td colspan="2"><strong>Estudante Tutorado:</strong> ${nome}</td></tr>
                    <tr>
                        <td><strong>Data Nasc:</strong> ${formatDate(t.data_nascimento)} (${calcIdade(t.data_nascimento)} anos)</td>
                        <td><strong>Tel. Aluno:</strong> ${t.telefone_aluno || '-'}</td>
                    </tr>
                    <tr>
                        <td><strong>Responsável:</strong> ${t.nome_responsavel || '-'}</td>
                        <td><strong>Tel. Resp:</strong> ${t.telefone_responsavel || '-'}</td>
                    </tr>
                </table>
                <div style="margin-top:10px; padding-top:10px; border-top:1px dashed #ccc;">
                    <p style="margin:2px 0;"><strong>Projeto de Vida:</strong> ${t.projeto_vida || '-'}</p>
                    <p style="margin:2px 0;"><strong>Clube:</strong> ${t.clube_1 || '-'} / ${t.clube_2 || '-'}</p>
                    <p style="margin:2px 0;"><strong>Eletiva:</strong> ${t.eletiva_1 || '-'} / ${t.eletiva_2 || '-'}</p>
                </div>
            </div>

            ${encontros.length ? encontros.map(e => `
                <div class="registro">
                    <div class="registro-titulo">${e.tema || 'Sem Título'}</div>
                    <div class="registro-texto">${e.resumo || ''}</div>
                </div>
            `).join('') : '<p><em>Nenhum encontro registrado no período.</em></p>'}
    `;
}

function desvincularTutorado(id) {
    if (confirm('Tem certeza? O estudante sairá da sua lista, mas os registros de encontros passados serão mantidos.')) {
        data.tutorados = data.tutorados.filter(t => t.id != id);
        persistirDados();
        showScreen('tutoria');
    }
}

function imprimirListaTutorados() {
    const tutorados = getTutoradosValidos(); // só ativos, sem duplicata de remanejamento
    if (tutorados.length === 0) return alert('Nenhum tutorado para imprimir.');

    // Agrupar por turma
    const porTurma = {};
    tutorados.forEach(t => {
        if (!porTurma[t.turma]) porTurma[t.turma] = [];
        porTurma[t.turma].push(t);
    });

    const turmasOrdenadas = Object.keys(porTurma).sort();
    const isAeeOrProjeto = (currentViewMode === 'aee' || currentViewMode === 'projeto');
    const titulo = isAeeOrProjeto ? (currentViewMode === 'aee' ? 'Relatório AEE' : 'Relatório de Projeto') : 'Lista de Tutorados';

    let html = `
        <div style="font-family: Arial, sans-serif; padding: 20px; font-size: 12px;">
            <h2 style="text-align: center; margin: 0 0 10px 0;">${titulo}</h2>
            <p style="text-align: center; margin-bottom: 15px;">Responsável: ${currentUser.nome}</p>
            <div style="${isAeeOrProjeto ? '' : 'column-count: 2; column-gap: 20px;'}">
    `;

    turmasOrdenadas.forEach(turma => {
        html += `
            <div style="break-inside: avoid; margin-bottom: 15px;">
                <h3 style="border-bottom: 2px solid #000; padding-bottom: 2px; margin: 0 0 10px 0; font-size: 14px; background:#f0f0f0;">${turma}</h3>
                <ul style="margin: 0; padding-left: ${isAeeOrProjeto ? '0' : '20px'}; list-style: ${isAeeOrProjeto ? 'none' : 'disc'};">
        `;
        
        porTurma[turma].sort((a,b) => a.nome_estudante.localeCompare(b.nome_estudante)).forEach(t => {
            if (isAeeOrProjeto) {
                const diag = t.aee_diagnostico ? ` / <span style="color:#1b4488;">${t.aee_diagnostico}</span>` : '';
                const rel = t.aee_relatorio ? `<div style="margin-top: 5px; padding: 8px; background: #f9f9f9; border: 1px solid #e3e8ef; border-radius: 4px; white-space: pre-wrap; color: #444;">${t.aee_relatorio}</div>` : '<div style="margin-top:5px; color:#999; font-style:italic;">Sem relatório.</div>';
                
                html += `
                    <li style="margin-bottom: 15px; border-bottom: 1px dashed #ccc; padding-bottom: 15px;">
                        <div style="font-size: 13px; font-weight: bold;">👤 ${t.nome_estudante}${diag}</div>
                        ${rel}
                    </li>
                `;
            } else {
                html += `
                    <li style="margin-bottom: 2px;">${t.nome_estudante}</li>
                `;
            }
        });

        html += `</ul></div>`;
    });

    html += `</div></div>`;

    const janela = window.open('', '', 'width=800,height=600');
    janela.document.write('<html><head><title>Lista de Tutorados</title></head><body>');
    janela.document.write(html);
    janela.document.write('<script>window.print();</script>');
    janela.document.write('</body></html>');
    janela.document.close();
}

// Cartões de agendamento da tutoria: o mesmo papel das etiquetas de entrega
// (Pimaco A4356 ou impressora térmica), num PDF que funciona também no app.
function _cartoesAgendamentoLista() {
    const tutorados = getTutoradosValidos(); // só ativos, sem duplicata
    const idsValidos = new Set(tutorados.map(t => t.id));
    const agendamentos = (data.agendamentos || []).filter(a => a.tutoradoId && idsValidos.has(a.tutoradoId));
    const today = getTodayString();
    const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const porAluno = {};
    agendamentos.filter(a => a.data >= today).forEach(a => {
        (porAluno[a.tutoradoId] = porAluno[a.tutoradoId] || []).push(a);
    });
    return tutorados
        .filter(t => porAluno[t.id])
        .map(t => ({
            nome: t.nome_estudante,
            turma: t.turma,
            horarios: porAluno[t.id]
                .sort((a, b) => a.data.localeCompare(b.data) || String(a.inicio).localeCompare(String(b.inicio)))
                .slice(0, 3)
                .map(a => {
                    const [y, m, d] = a.data.split('-').map(Number);
                    return `${dias[new Date(y, m - 1, d).getDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')} às ${a.inicio}`;
                })
        }))
        .sort((a, b) => String(a.turma).localeCompare(String(b.turma)) || String(a.nome).localeCompare(String(b.nome)));
}

function imprimirAgendamentosTutorados() {
    const cartoes = _cartoesAgendamentoLista();
    if (!cartoes.length) return alert('Nenhum agendamento futuro com tutorado ativo para imprimir.');
    if (typeof ENTREGAS_OPS === 'undefined') return alert('Ainda carregando, tente de novo em alguns segundos.');
    let fundo = document.getElementById('modalCartoesAgendamento');
    if (fundo) fundo.remove();
    fundo = document.createElement('div');
    fundo.id = 'modalCartoesAgendamento';
    fundo.className = 'modal';
    fundo.style.display = 'flex';
    let formato = 'pimaco';
    try { formato = localStorage.getItem('ediprof_etq_formato') || 'pimaco'; } catch (e) {}
    if (!ENTREGAS_OPS.FORMATOS[formato]) formato = 'pimaco';
    const opcoes = Object.entries(ENTREGAS_OPS.FORMATOS)
        .map(([k, f]) => `<option value="${k}" ${k === formato ? 'selected' : ''}>${f.nome}</option>`).join('');
    const linhas = cartoes.map((c, i) => `
        <label style="display:flex; gap:8px; align-items:center; padding:4px 8px; border-bottom:1px solid #eef1f5; font-size:13px;">
            <input type="checkbox" class="cartaoAgSel" value="${i}" checked>
            <span style="flex:1;">${c.nome} <span style="color:#7a869a;">(${c.turma})</span></span>
            <span style="font-size:11px; color:#5f6b7f;">${c.horarios[0]}${c.horarios.length > 1 ? ' +' + (c.horarios.length - 1) : ''}</span>
        </label>`).join('');
    fundo.innerHTML = `
        <div class="modal-content" style="max-width:520px;">
            <h3>🖨️ Cartões de agendamento</h3>
            <p style="font-size:12px; color:#5f6b7f;">Um cartão por tutorado, com os próximos 3 atendimentos.</p>
            <div style="max-height:40vh; overflow-y:auto; border:1px solid #e3e8ef; border-radius:6px; margin-bottom:10px;">${linhas}</div>
            <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
                <label style="font-size:13px;">Papel <select id="cartaoAgFormato" style="max-width:240px;"
                    onchange="try{localStorage.setItem('ediprof_etq_formato',this.value)}catch(e){}; document.getElementById('cartaoAgInicioBox').style.display = this.value==='pimaco' ? '' : 'none';">${opcoes}</select></label>
                <label id="cartaoAgInicioBox" style="font-size:13px; ${formato === 'pimaco' ? '' : 'display:none;'}">Começar na etiqueta nº
                    <input type="number" id="cartaoAgInicio" min="1" max="33" value="1" style="width:60px;"></label>
            </div>
            <p style="font-size:11px; color:#7a869a; margin-top:8px;">Pimaco: impressora comum, escala 100%. Térmica: um cartão por página; imprima pelo app da impressora (ex.: RawBT).</p>
            <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:12px;">
                <button class="btn btn-secondary" onclick="document.getElementById('modalCartoesAgendamento').remove()">Fechar</button>
                <button class="btn btn-success" id="cartaoAgGerar" onclick="gerarPdfCartoesAgendamento()">🖨️ Gerar PDF</button>
            </div>
        </div>`;
    fundo._cartoes = cartoes;
    document.body.appendChild(fundo);
}

async function gerarPdfCartoesAgendamento() {
    const fundo = document.getElementById('modalCartoesAgendamento');
    if (!fundo) return;
    const sel = [...fundo.querySelectorAll('.cartaoAgSel:checked')].map(x => fundo._cartoes[+x.value]);
    if (!sel.length) return alert('Marque pelo menos um tutorado.');
    const formato = document.getElementById('cartaoAgFormato').value;
    const inicio = parseInt(document.getElementById('cartaoAgInicio').value, 10) || 1;
    const btn = document.getElementById('cartaoAgGerar');
    btn.disabled = true; btn.textContent = 'Gerando...';
    try {
        const PDFLib = await PDFOPS.lib.pdfLib();
        const qrcode = await PDFOPS.lib.qr();
        const bytes = await ENTREGAS_OPS.gerarPdfCartoes(sel, { PDFLib, qrcode }, { formato, inicio });
        const nome = `cartoes-agendamento-${getTodayString()}.pdf`;
        if (typeof _entEntregarPdf === 'function') _entEntregarPdf(bytes, nome);
        else {
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        }
        if (formato === 'pimaco') document.getElementById('cartaoAgInicio').value = ((inicio - 1 + sel.length) % 33) + 1;
    } catch (e) {
        alert('Não consegui gerar o PDF dos cartões: ' + (e.message || e));
    }
    btn.disabled = false; btn.textContent = '🖨️ Gerar PDF';
}

// --- FICHA DE TUTORIA RÁPIDA ---
function abrirModalFichaRapida() {
    // Cria o modal se não existir
    if (!document.getElementById('modalFichaRapida')) {
        const div = document.createElement('div');
        div.id = 'modalFichaRapida';
        div.className = 'modal';
        div.innerHTML = `
            <div class="modal-content" style="max-width: 600px;">
                <h3>📝 Ficha de Tutoria Rápida</h3>
                <p style="font-size:13px; color:#5f6b7f;">Selecione um estudante para editar seus dados cadastrais rapidamente.</p>
                
                <div style="margin-bottom: 15px; background:#f6f8fb; padding:10px; border-radius:6px;">
                    <label style="font-weight:bold;">Selecione o Tutorado:</label>
                    <select id="selFichaRapidaTutorado" onchange="carregarDadosFichaRapida()" style="width:100%; padding:8px; margin-top:5px; border:1px solid #cdd5e1; border-radius:4px;">
                        <option value="">Selecione...</option>
                    </select>
                </div>
                
                <div id="formFichaRapida" style="display:none;">
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-bottom:15px;">
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Data de Nascimento:</label>
                            <div style="display:flex; gap:5px;">
                                <input type="date" id="frDataNasc" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;" onchange="calcIdadeFichaRapida()">
                                <input type="text" id="frIdade" readonly placeholder="Idade" style="width:60px; padding:5px; background:#f6f8fb; color:#5f6b7f; border:1px solid #cdd5e1; border-radius:4px; text-align:center;">
                            </div>
                        </div>
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Telefone do Aluno:</label>
                            <input type="text" id="frTelAluno" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">
                        </div>
                    </div>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-bottom:15px;">
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Nome do Responsável:</label>
                            <input type="text" id="frNomeResp" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">
                        </div>
                        <div>
                            <label style="font-size:12px; font-weight:bold; display:block;">Telefone do Responsável:</label>
                            <input type="text" id="frTelResp" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;">
                        </div>
                    </div>
                    <div style="margin-bottom:15px;">
                        <label style="font-size:12px; font-weight:bold; display:block;">Projeto de Vida:</label>
                        <textarea id="frProjetoVida" rows="2" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></textarea>
                    </div>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-bottom:15px;">
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Clube (1º Semestre):</label><input type="text" id="frClube1" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Clube (2º Semestre):</label><input type="text" id="frClube2" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                    </div>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px;">
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Eletiva (1º Semestre):</label><input type="text" id="frEletiva1" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                        <div><label style="font-size:12px; font-weight:bold; display:block;">Eletiva (2º Semestre):</label><input type="text" id="frEletiva2" style="width:100%; padding:5px; border:1px solid #cdd5e1; border-radius:4px;"></div>
                    </div>
                    
                    <div style="margin-top:20px; text-align:right; border-top:1px solid #e3e8ef; padding-top:15px;">
                        <button class="btn btn-success" onclick="salvarFichaRapida()">💾 Salvar Dados</button>
                    </div>
                </div>

                <div style="margin-top: 10px; text-align: right;">
                    <button class="btn btn-secondary" onclick="closeModal('modalFichaRapida')">Fechar</button>
                </div>
            </div>
        `;
        document.body.appendChild(div);
    }

    // Popula o Select
    const select = document.getElementById('selFichaRapidaTutorado');
    const tutorados = (data.tutorados || []).sort((a,b) => a.nome_estudante.localeCompare(b.nome_estudante));
    
    select.innerHTML = '<option value="">Selecione...</option>' + 
        tutorados.map(t => `<option value="${t.id}">${t.nome_estudante}</option>`).join('');
    
    document.getElementById('formFichaRapida').style.display = 'none';
    showModal('modalFichaRapida');
}

function carregarDadosFichaRapida() {
    const id = document.getElementById('selFichaRapidaTutorado').value;
    const form = document.getElementById('formFichaRapida');
    
    if (!id) {
        form.style.display = 'none';
        return;
    }
    
    const t = data.tutorados.find(x => x.id == id);
    if (!t) return;

    document.getElementById('frDataNasc').value = t.data_nascimento || '';
    document.getElementById('frTelAluno').value = t.telefone_aluno || '';
    document.getElementById('frNomeResp').value = t.nome_responsavel || '';
    document.getElementById('frTelResp').value = t.telefone_responsavel || '';
    document.getElementById('frProjetoVida').value = t.projeto_vida || '';
    document.getElementById('frClube1').value = t.clube_1 || '';
    document.getElementById('frClube2').value = t.clube_2 || '';
    document.getElementById('frEletiva1').value = t.eletiva_1 || '';
    document.getElementById('frEletiva2').value = t.eletiva_2 || '';
    
    calcIdadeFichaRapida();
    
    form.style.display = 'block';
}

function calcIdadeFichaRapida() {
    const dataNasc = document.getElementById('frDataNasc').value;
    const idadeInput = document.getElementById('frIdade');
    if (!dataNasc) {
        idadeInput.value = '';
        return;
    }
    const today = new Date();
    const birthDate = new Date(dataNasc);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    idadeInput.value = age;
}

function salvarFichaRapida() {
    const id = document.getElementById('selFichaRapidaTutorado').value;
    const t = data.tutorados.find(x => x.id == id);
    if (!t) return;

    t.data_nascimento = document.getElementById('frDataNasc').value;
    t.telefone_aluno = document.getElementById('frTelAluno').value;
    t.nome_responsavel = document.getElementById('frNomeResp').value;
    t.telefone_responsavel = document.getElementById('frTelResp').value;
    t.projeto_vida = document.getElementById('frProjetoVida').value;
    t.clube_1 = document.getElementById('frClube1').value;
    t.clube_2 = document.getElementById('frClube2').value;
    t.eletiva_1 = document.getElementById('frEletiva1').value;
    t.eletiva_2 = document.getElementById('frEletiva2').value;
    
    // Sincroniza com o cadastro principal do estudante
    if (t.id_estudante_origem) {
        const est = data.estudantes.find(e => e.id == t.id_estudante_origem);
        if (est) {
            est.data_nascimento = t.data_nascimento;
            est.telefone_aluno = t.telefone_aluno;
            est.nome_responsavel = t.nome_responsavel;
            est.telefone_responsavel = t.telefone_responsavel;
            est.projeto_vida = t.projeto_vida;
            est.clube_1 = t.clube_1;
            est.clube_2 = t.clube_2;
            est.eletiva_1 = t.eletiva_1;
            est.eletiva_2 = t.eletiva_2;
        }
    }

    persistirDados();
    alert('Dados atualizados com sucesso!');
}

async function gerarAgendamentosTutoria() {
    if (!confirm('Gerar janelas de atendimento para os próximos 6 meses baseadas na sua Grade de Horários?')) return;

    const gradeEscola = await getGradeEscola();
    const meusHorarios = data.horariosAulas || [];
    
    // Filtra blocos onde o professor marcou 'tutoria'
    const blocosTutoria = gradeEscola.filter(g => 
        // Se o gestor definiu como tutoria, é um bloco de tutoria
        (g.tipo === 'tutoria') ||
        // Se o gestor deixou livre (sem tipo) E o professor definiu como tutoria
        ((!g.tipo || g.tipo === '') && meusHorarios.some(a => a.id_bloco == g.id && a.tipo === 'tutoria'))
    );

    if (blocosTutoria.length === 0) {
        alert('Você não definiu horários de Tutoria na sua Grade de Horários (Agenda).');
        return;
    }

    if (!data.agendamentos) data.agendamentos = [];

    const hoje = new Date();
    let count = 0;

    // Gera para os próximos 6 meses (~180 dias)
    for (let i = 0; i < 180; i++) {
        const d = new Date();
        d.setDate(hoje.getDate() + i);
        const diaSemana = d.getDay(); // 0=Dom, 1=Seg...

        const blocosHoje = blocosTutoria.filter(b => b.diaSemana == diaSemana);

        blocosHoje.forEach(b => {
            const dataStr = d.toISOString().split('T')[0];
            // Verifica se já existe agendamento neste dia/horario
            const exists = data.agendamentos.find(a => a.data === dataStr && a.inicio === b.inicio);
            if (!exists) {
                data.agendamentos.push({
                    id: novoId(),
                    data: dataStr,
                    inicio: b.inicio,
                    fim: b.fim,
                    tutoradoId: null // Livre
                });
                count++;
            }
        });
    }

    persistirDados();
    alert(`${count} janelas de tutoria geradas.`);
    renderTutoria();
}

function removerAgendamento(id) {
    if (confirm('Remover esta janela de atendimento?')) {
        data.agendamentos = data.agendamentos.filter(a => a.id != id);
        persistirDados();
        renderTutoria();
    }
}

// --- DOCUMENTOS (antiga tela "Agenda") ---
// Uma tela só, em abas: a grade de horários da semana ("Minha Agenda"), os Planos de Aula já
// impressos, os Anexos IV - PEI para consulta/reimpressão e o histórico completo do que o professor
// gerou pelo Estagiário. O botão "✨ Estagiário" mora no cabeçalho da tela (index.html), fora das
// abas, então continua disponível em todas elas.
const ABAS_DOCUMENTOS = [
    { id: 'agenda',    container: 'tabDocAgenda',    icone: '📅', label: 'Minha Agenda' },
    { id: 'planos',    container: 'tabDocPlanos',    icone: '📝', label: 'Planos de Aula' },
    { id: 'anexoIV',   container: 'tabDocAnexoIV',   icone: '📘', label: 'Anexo IV - PEI' },
    { id: 'historico', container: 'tabDocHistorico', icone: '🗂️', label: 'Histórico' }
];
let abaDocumentosAtual = 'agenda';
// Anexo IV - PEI é preenchido por cada professor de componente curricular sobre o mesmo estudante:
// por padrão a aba mostra só os desta conta, com o botão pra ver os da escola inteira.
let documentosAnexoIVTodosProfessores = false;

async function renderDocumentos(aba) {
    const alvo = aba || abaDocumentosAtual;
    const nav = document.getElementById('navDocumentos');

    if (nav) {
        nav.innerHTML = `
            <style>
                .doc-nav-btn {
                    display: inline-flex; align-items: center; gap: 8px; padding: 9px 12px;
                    background: transparent; border: none; cursor: pointer;
                    color: var(--text-3); font-size: 16px;
                    transition: background-color 160ms ease, color 160ms ease, box-shadow 160ms ease;
                }
                .doc-nav-btn.active { color: var(--accent-text); box-shadow: inset 0 -2px 0 var(--accent); background: transparent; }
                .doc-nav-btn:hover { background: var(--surface-3); }
                /* O nome da aba fica sempre visível - a regra geral de <nav> esconde rótulo de botão
                   que não está ativo, e aqui as quatro abas precisam se identificar de uma vez. */
                #navDocumentos .doc-nav-btn .label {
                    font-size: 14px; font-weight: 600;
                    max-width: none; opacity: 1; margin-left: 0;
                }
                /* Em tela estreita não cabem os quatro nomes: fica só o ícone, e o nome aparece na
                   aba aberta (mesmo comportamento das abas da turma). */
                @media (max-width: 760px) {
                    #navDocumentos .doc-nav-btn .label { display: none; }
                    #navDocumentos .doc-nav-btn.active .label { display: inline; }
                }
            </style>
            ${ABAS_DOCUMENTOS.map(a => `
                <button class="doc-nav-btn" data-aba="${a.id}" onclick="showDocumentosTab('${a.id}')">
                    <span class="icon">${a.icone}</span><span class="label">${a.label}</span>
                </button>
            `).join('')}
        `;
    }

    await showDocumentosTab(alvo);
}

// Mantém o nome antigo funcionando (quem chamava renderAgenda continua chamando).
async function renderAgenda() {
    await renderDocumentos();
}

async function showDocumentosTab(aba) {
    const def = ABAS_DOCUMENTOS.find(a => a.id === aba) || ABAS_DOCUMENTOS[0];
    abaDocumentosAtual = def.id;

    document.querySelectorAll('.documentos-tab').forEach(t => t.style.display = 'none');
    const el = document.getElementById(def.container);
    if (el) el.style.display = 'block';

    // A aba aberta se marca pelo id, não pelo clique: assim quem chama pelo código (a abertura da
    // tela, por exemplo) também deixa o destaque no lugar certo.
    document.querySelectorAll('#navDocumentos .doc-nav-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.aba === def.id);
    });

    if (def.id === 'agenda') {
        if (typeof renderCompromissosAgenda === 'function') renderCompromissosAgenda();
        await renderGradeHorariaProfessor();
        // Card de integração com o Google Agenda + tentativa de sincronização silenciosa ao abrir.
        if (typeof gcalAoAbrirAgenda === 'function') gcalAoAbrirAgenda();
    }
    if (def.id === 'planos') renderDocumentosPlanos();
    if (def.id === 'anexoIV') await renderDocumentosAnexosIV();
    if (def.id === 'historico') renderDocumentosHistorico();
}

// dd/mm/aaaa a partir do AAAA-MM-DD que o sistema guarda.
function formatarDataDocumentos(iso) {
    if (!iso) return '—';
    const partes = String(iso).split('-');
    return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : iso;
}

// --- ABA: PLANOS DE AULA ---
// Lista os planos já impressos (ia_estagiario.js: lerHistoricoPlanoAulaEstagiario), do mais recente
// pro mais antigo, com o texto à mão para consulta e o botão de reimprimir sem rodar a IA de novo.
function renderDocumentosPlanos() {
    const container = document.getElementById('tabDocPlanos');
    if (!container) return;

    const planos = (typeof lerHistoricoPlanoAulaEstagiario === 'function') ? lerHistoricoPlanoAulaEstagiario() : [];

    if (planos.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <p>Nenhum plano de aula gerado ainda.</p>
                <p style="font-size:12px; color:#5f6b7f;">Os planos que você salvar, baixar ou imprimir pelo "✨ Estagiário" ficam guardados aqui, prontos para consultar, baixar em PDF, reimprimir e reaproveitar.</p>
            </div>`;
        return;
    }

    const campos = (typeof PLANO_AULA_CAMPOS_IA !== 'undefined') ? PLANO_AULA_CAMPOS_IA : [];

    container.innerHTML = `
        <p style="color:#5f6b7f; font-size:14px; margin-top:0;">${planos.length} plano(s) de aula guardado(s). Clique em um deles para ver o conteúdo.</p>
        ${planos.map(p => {
            const titulo = `${escapeHtmlEstagiario(p.disciplina || 'Sem disciplina')}${p.serie ? ' · ' + escapeHtmlEstagiario(p.serie) : ''}`;
            const detalhe = [p.tema ? `Tema: ${p.tema}` : '', p.semana ? `Semana ${p.semana}` : ''].filter(Boolean).join(' · ');
            const preenchidos = campos.filter(c => (p.dados && (p.dados[c.key] || '').toString().trim()));
            const temTexto = preenchidos.length > 0;
            const corpo = temTexto
                ? preenchidos.map(c => `
                    <div style="margin-bottom:10px;">
                        <div style="font-size:12px; font-weight:bold; color:#1b4488;">${escapeHtmlEstagiario(c.label)}</div>
                        <div style="font-size:13px; color:#3d4759;">${textoParaHtmlEstagiario(p.dados[c.key])}</div>
                    </div>`).join('')
                : '<p style="font-size:13px; color:#5f6b7f;">O texto deste plano não está mais guardado (o sistema mantém o texto completo dos planos mais recentes). A ficha dele continua aqui no histórico.</p>';

            return `
                <div style="border:1px solid #e3e8ef; border-radius:8px; padding:12px; margin-bottom:10px;">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap;">
                        <div>
                            <div style="font-weight:bold; color:#1c2536;">📝 ${titulo}</div>
                            <div style="font-size:13px; color:#5f6b7f;">${escapeHtmlEstagiario(detalhe) || '&nbsp;'}</div>
                            <div style="font-size:12px; color:#7a869a;">Gerado em ${formatarDataDocumentos(p.salvoEm)}</div>
                            ${p.id ? `<label style="display:flex; align-items:center; gap:6px; margin-top:6px; font-size:12px; color:#1c2536;" title="Clique num dia: o plano passa para a semana (Seg a Sex) desse dia">
                                📅 Data do plano:
                                <input type="date" value="${escapeAttrEstagiario((p.payload && p.payload.semanaInicio) || '')}" onchange="alterarDataPlanoAulaHistoricoEstagiario('${escapeAttrEstagiario(p.id)}', this.value)" style="padding:2px 6px; border:1px solid #cdd5e1; border-radius:4px; font-size:12px;">
                            </label>` : ''}
                        </div>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            ${temTexto ? `<button class="btn btn-sm btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="reimprimirPlanoAulaHistoricoEstagiario('${escapeAttrEstagiario(p.id || '')}', 'pdf')">📄 PDF</button>
                                         <button class="btn btn-sm btn-info" style="padding:4px 10px; font-size:12px;" onclick="reimprimirPlanoAulaHistoricoEstagiario('${escapeAttrEstagiario(p.id || '')}')">🖨️ Reimprimir</button>` : ''}
                            <button class="btn btn-sm btn-danger" style="padding:4px 10px; font-size:12px;" onclick="excluirPlanoAulaHistoricoEstagiario('${escapeAttrEstagiario(p.id || '')}')">🗑️ Excluir</button>
                        </div>
                    </div>
                    <details style="margin-top:8px;">
                        <summary style="cursor:pointer; font-size:13px; color:#2563c9;">Ver conteúdo do plano</summary>
                        <div style="margin-top:10px; background:#f6f8fb; border-radius:6px; padding:12px;">${corpo}</div>
                    </details>
                </div>`;
        }).join('')}
    `;
}

// --- ABA: ANEXO IV - PEI ---
// Consulta e reimpressão dos PEIs já gerados. A fonte é o Painel AEE compartilhado da escola
// (app_data_school_<id>_aee, lista `anexosIV` de cada estudante) - o mesmo lugar onde o Estagiário
// grava (ia_estagiario.js: salvarAnexoIVSchoolWide), então o que aparece aqui está sempre atual.
async function renderDocumentosAnexosIV() {
    const container = document.getElementById('tabDocAnexoIV');
    if (!container) return;
    container.innerHTML = '<p>Carregando os Anexos IV - PEI da escola...</p>';

    if (!currentUser || !currentUser.schoolId) {
        container.innerHTML = '<p class="empty-state" style="color:red;">Sua conta não está vinculada a uma escola, então não há Painel AEE para consultar.</p>';
        return;
    }

    let tutorados = [];
    try {
        const aeeKey = `app_data_school_${currentUser.schoolId}_aee`;
        // lerDocUsuario junta as duas camadas: os Anexos III/IV ficam no aparelho depois do corte.
        const aeeData = (typeof lerDocUsuario === 'function')
            ? await lerDocUsuario(aeeKey)
            : await getData('app_data', aeeKey);
        tutorados = (aeeData && Array.isArray(aeeData.tutorados)) ? aeeData.tutorados : [];
        // Guarda a lista pra reimpressão (encontrarTutoradoAeeEmQualquerContexto): o professor comum
        // não mantém `data.tutorados`, então sem isto o botão "Reimprimir" não acharia o documento.
        container.dataset.aeeTutorados = JSON.stringify(tutorados);
    } catch (e) {
        console.error(e);
        container.innerHTML = `<p class="empty-state" style="color:red;">Erro ao buscar os Anexos IV - PEI: ${escapeHtmlEstagiario(e.message)}</p>`;
        return;
    }

    // Achata a lista: um item por Anexo IV (o estudante pode ter vários, um por disciplina+bimestre).
    const todos = [];
    tutorados.forEach(t => {
        (Array.isArray(t.anexosIV) ? t.anexosIV : []).forEach(a => {
            if (a && a.dadosBasicos) todos.push({ tutoradoId: t.id, nomeEstudante: t.nome_estudante, turma: t.turma, anexo: a });
        });
    });

    const meuNome = (currentUser.nome || '').trim();
    const meus = todos.filter(x => (x.anexo.dadosBasicos.professorRegente || '').trim() === meuNome);
    const lista = documentosAnexoIVTodosProfessores ? todos : meus;

    lista.sort((a, b) => (a.nomeEstudante || '').localeCompare(b.nomeEstudante || '')
        || String(a.anexo.dadosBasicos.bimestre || '').localeCompare(String(b.anexo.dadosBasicos.bimestre || '')));

    const campos = (typeof ANEXO_PEI_CAMPOS_IA !== 'undefined') ? ANEXO_PEI_CAMPOS_IA : [];
    // Os rótulos do modelo são a pergunta inteira do formulário oficial (uma linha e meia cada). Pra
    // consulta em lista, um nome curto lê melhor; o documento impresso continua com o texto oficial.
    const nomesCurtos = {
        habilidades_curriculo: 'Conteúdos e habilidades do bimestre',
        estrategias_intervencoes: 'Estratégias, intervenções e acessibilidade',
        instrumentos: 'Instrumentos de acompanhamento'
    };

    const cabecalho = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:12px;">
            <p style="color:#5f6b7f; font-size:14px; margin:0;">
                ${documentosAnexoIVTodosProfessores
                    ? `Todos os Anexos IV - PEI da escola (${todos.length}).`
                    : `Seus Anexos IV - PEI (${meus.length} de ${todos.length} na escola).`}
            </p>
            <button class="btn btn-sm btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="alternarAnexosIVTodosProfessores()">
                ${documentosAnexoIVTodosProfessores ? '👤 Ver só os meus' : '🏫 Ver os da escola'}
            </button>
        </div>`;

    if (lista.length === 0) {
        container.innerHTML = cabecalho + `
            <div class="empty-state">
                <p>Nenhum Anexo IV - PEI ${documentosAnexoIVTodosProfessores ? 'gerado na escola' : 'gerado por você'} ainda.</p>
                <p style="font-size:12px; color:#5f6b7f;">Gere pelo "✨ Estagiário" — o documento fica guardado no perfil do estudante e aparece aqui para consulta e reimpressão.</p>
            </div>`;
        return;
    }

    container.innerHTML = cabecalho + lista.map(item => {
        const b = item.anexo.dadosBasicos || {};
        const d = item.anexo.dados || {};
        const corpo = campos
            .filter(c => (d[c.key] || '').toString().trim())
            .map(c => `
                <div style="margin-bottom:10px;">
                    <div style="font-size:12px; font-weight:bold; color:#1b4488;">${escapeHtmlEstagiario(nomesCurtos[c.key] || c.label)}</div>
                    <div style="font-size:13px; color:#3d4759;">${textoParaHtmlEstagiario(d[c.key])}</div>
                </div>`).join('') || '<p style="font-size:13px; color:#5f6b7f;">Sem texto preenchido neste Anexo IV.</p>';

        return `
            <div style="border:1px solid #e3e8ef; border-radius:8px; padding:12px; margin-bottom:10px;">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap;">
                    <div>
                        <div style="font-weight:bold; color:#1c2536;">📘 ${escapeHtmlEstagiario(item.nomeEstudante || 'Estudante')}${item.turma ? ` <span style="font-weight:normal; color:#5f6b7f;">(${escapeHtmlEstagiario(item.turma)})</span>` : ''}</div>
                        <div style="font-size:13px; color:#5f6b7f;">${escapeHtmlEstagiario(b.disciplina || 'Sem disciplina')}${b.bimestre ? ` · ${escapeHtmlEstagiario(b.bimestre)}º bimestre` : ''}</div>
                        <div style="font-size:12px; color:#7a869a;">Professor: ${escapeHtmlEstagiario(b.professorRegente || '—')} · Atualizado em ${formatarDataDocumentos(item.anexo.atualizadoEm)}</div>
                    </div>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        <button class="btn btn-sm btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="reimprimirAnexoIVSalvo(${item.tutoradoId}, ${item.anexo.id}, 'pdf')">📄 PDF</button>
                        <button class="btn btn-sm btn-info" style="padding:4px 10px; font-size:12px;" onclick="reimprimirAnexoIVSalvo(${item.tutoradoId}, ${item.anexo.id})">🖨️ Reimprimir</button>
                    </div>
                </div>
                <details style="margin-top:8px;">
                    <summary style="cursor:pointer; font-size:13px; color:#2563c9;">Ver conteúdo do PEI</summary>
                    <div style="margin-top:10px; background:#f6f8fb; border-radius:6px; padding:12px;">${corpo}</div>
                </details>
            </div>`;
    }).join('');
}

function alternarAnexosIVTodosProfessores() {
    documentosAnexoIVTodosProfessores = !documentosAnexoIVTodosProfessores;
    renderDocumentosAnexosIV();
}

// --- ABA: HISTÓRICO ---
// Tudo que o professor gerou pelo Estagiário, em ordem, sem separar por tipo: o registro de que o
// documento existiu, quando saiu e sobre quem/o quê (ia_estagiario.js: histórico do professor).
function renderDocumentosHistorico() {
    const container = document.getElementById('tabDocHistorico');
    if (!container) return;

    const historico = (typeof lerHistoricoDocumentosProfessor === 'function') ? lerHistoricoDocumentosProfessor() : [];

    if (historico.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <p>Nenhum documento gerado ainda.</p>
                <p style="font-size:12px; color:#5f6b7f;">Plano de Aula, Agenda Mensal, Anexo III - PAEE, Anexo IV, Documento em branco e Relatório comportamental ficam registrados aqui conforme você os gera pelo "✨ Estagiário".</p>
            </div>`;
        return;
    }

    const icones = { plano_aula: '📝', agenda_mensal: '📅', anexo3_paee: '📋', anexo4_pei: '📘', anexo4_dua: '📘', doc_branco: '📄', relatorio_comportamental: '🧑‍🎓' };
    const nomesTipo = { plano_aula: 'Plano de Aula', agenda_mensal: 'Agenda Mensal', anexo3_paee: 'Anexo III - PAEE', anexo4_pei: 'Anexo IV - PEI', anexo4_dua: 'Anexo IV (novo modelo)', doc_branco: 'Documento em branco', relatorio_comportamental: 'Relatório comportamental' };

    // Agrupa por mês pra o histórico continuar legível quando o ano avança.
    const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    const porMes = {};
    historico.forEach(h => {
        const partes = String(h.criadoEm || '').split('-');
        const chave = partes.length === 3 ? `${meses[parseInt(partes[1], 10) - 1] || partes[1]} de ${partes[0]}` : 'Sem data';
        if (!porMes[chave]) porMes[chave] = [];
        porMes[chave].push(h);
    });

    container.innerHTML = `
        <p style="color:#5f6b7f; font-size:14px; margin-top:0;">${historico.length} documento(s) no seu histórico.</p>
        ${Object.keys(porMes).map(mes => `
            <h4 style="margin:15px 0 5px; color:#1b4488; border-bottom:1px solid #e3e8ef;">${escapeHtmlEstagiario(mes)}</h4>
            ${porMes[mes].map(h => `
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; border-bottom:1px solid #eef2f7; padding:8px 0;">
                    <div>
                        <div style="color:#1c2536;">${icones[h.tipo] || '📄'} ${escapeHtmlEstagiario(h.titulo || nomesTipo[h.tipo] || 'Documento')}</div>
                        ${h.subtitulo ? `<div style="font-size:13px; color:#5f6b7f;">${escapeHtmlEstagiario(h.subtitulo)}</div>` : ''}
                        <div style="font-size:12px; color:#7a869a;">${escapeHtmlEstagiario(nomesTipo[h.tipo] || h.tipo || '')} · ${formatarDataDocumentos(h.criadoEm)}</div>
                    </div>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        ${h.tipo === 'plano_aula' && h.payload ? `<button class="btn btn-sm btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="reimprimirPlanoAulaHistoricoEstagiario('${escapeAttrEstagiario(h.id)}', 'pdf')">📄 PDF</button>
                            <button class="btn btn-sm btn-info" style="padding:4px 10px; font-size:12px;" onclick="reimprimirPlanoAulaHistoricoEstagiario('${escapeAttrEstagiario(h.id)}')">🖨️ Reimprimir</button>` : ''}
                        ${h.tipo === 'anexo4_pei' && h.refTutoradoId && h.refAnexoId ? `<button class="btn btn-sm btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="reimprimirAnexoIVSalvo(${h.refTutoradoId}, ${h.refAnexoId}, 'pdf')">📄 PDF</button>
                            <button class="btn btn-sm btn-info" style="padding:4px 10px; font-size:12px;" onclick="reimprimirAnexoIVSalvo(${h.refTutoradoId}, ${h.refAnexoId})">🖨️ Reimprimir</button>` : ''}
                        ${h.tipo === 'anexo4_dua' && h.payload ? `<button class="btn btn-sm btn-info" style="padding:4px 10px; font-size:12px;" onclick="abrirAnexo4DuaHistorico('${escapeAttrEstagiario(h.id)}')">📋 Abrir e copiar</button>` : ''}
                        ${(h.tipo === 'doc_branco' || h.tipo === 'relatorio_comportamental') && h.payload ? `<button class="btn btn-sm btn-primary" style="padding:4px 10px; font-size:12px;" onclick="abrirDocBrancoHistorico('${escapeAttrEstagiario(h.id)}')">✏️ Abrir</button>
                            <button class="btn btn-sm btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="reimprimirDocBrancoHistorico('${escapeAttrEstagiario(h.id)}', 'pdf')">📄 PDF</button>
                            <button class="btn btn-sm btn-info" style="padding:4px 10px; font-size:12px;" onclick="reimprimirDocBrancoHistorico('${escapeAttrEstagiario(h.id)}')">🖨️ Reimprimir</button>` : ''}
                        ${h.tipo === 'anexo3_paee' && h.refTutoradoId ? `<button class="btn btn-sm btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="reimprimirAnexoPaeeSalvo(${h.refTutoradoId}, 'pdf')">📄 PDF</button>
                            <button class="btn btn-sm btn-info" style="padding:4px 10px; font-size:12px;" onclick="reimprimirAnexoPaeeSalvo(${h.refTutoradoId})">🖨️ Reimprimir</button>` : ''}
                    </div>
                </div>
            `).join('')}
        `).join('')}
    `;
}


// --- PREVIEW AGENDAMENTO (Placeholder) ---
async function previewHorariosAuto(e) {
    e.preventDefault();
    
    const usarGrade = document.getElementById('usarGradeTutoria').checked;
    
    if (usarGrade) {
        const gradeEscola = await getGradeEscola();
        const meusHorarios = data.horariosAulas || [];
        
        // Encontra blocos marcados como 'tutoria'
        const blocosTutoria = gradeEscola.filter(g => 
            meusHorarios.some(a => a.id_bloco == g.id && a.tipo === 'tutoria')
        );

        if (blocosTutoria.length === 0) {
            alert('Você não definiu horários de Tutoria na sua Grade de Horários.');
            return;
        }

        const dias = ['Dom','Seg','Ter','Qua','Qui','Sex','Sab'];
        const lista = document.getElementById('listaHorariosPreview');
        lista.innerHTML = blocosTutoria.map(b => `<div style="padding:5px; border-bottom:1px solid #e3e8ef;">${dias[b.diaSemana]}: ${b.inicio} - ${b.fim}</div>`).join('');
        document.getElementById('qtdHorariosGerados').textContent = blocosTutoria.length + ' blocos/semana';
    } else {
        document.getElementById('listaHorariosPreview').innerHTML = '<p>Geração manual (sem grade).</p>';
    }
    
    document.getElementById('areaPreviewAgendamento').style.display = 'block';
}

function confirmarDistribuicaoAuto() {
    alert('Agendamentos gerados!');
    closeModal('modalGerarAgendamento');
}

function toggleRecorrenciaUI() {
    const val = document.getElementById('eventoRecorrenciaTipo').value;
    document.getElementById('divRecorrenciaFim').style.display = val !== 'nao' ? 'block' : 'none';
}

function toggleAgendamentoRecorrenciaUI() {
    // Placeholder
}

// Importação de UMA turma, pela tela da turma. Usa o mesmo leitor e o mesmo reconhecimento de
// colunas da importação em massa (gestor.js): CSV com qualquer separador, .xlsx ou .htm, e só as
// colunas de nome e situação são lidas. Diferente da importação em massa, quem não veio no arquivo
// NÃO é desativado: aqui o arquivo acrescenta e atualiza, não substitui a turma.
let importarEstudantesArquivo = null; // { linhas, colunas, rotulos }

async function lerArquivoImportarEstudantes() {
    const input = document.getElementById('arquivoEstudantes');
    const area = document.getElementById('mapeamentoImportarEstudantes');
    const btn = document.getElementById('btnImportarEstudantes');
    importarEstudantesArquivo = null;
    btn.disabled = true;
    area.innerHTML = '';
    const file = input.files && input.files[0];
    if (!file) return;

    try {
        const linhas = await lerMatrizArquivoImportMassa(file);
        if (!linhas.length) throw new Error('O arquivo está vazio.');
        const colunas = detectarColunasImportMassa(linhas) || colunasManuaisImportMassa(linhas);
        importarEstudantesArquivo = { linhas, colunas, rotulos: rotulosColunasImportMassa(linhas, colunas.linhaHeader) };
        renderMapeamentoImportarEstudantes();
    } catch (e) {
        area.innerHTML = `<p style="color:#c53030; font-size:12px;">❌ ${e.message}</p>`;
    }
}

function alterarColunaImportarEstudantes(campo, valor) {
    if (!importarEstudantesArquivo) return;
    const n = parseInt(valor, 10);
    if (campo === 'nome') importarEstudantesArquivo.colunas.idxNome = isNaN(n) ? -1 : n;
    if (campo === 'situacao') importarEstudantesArquivo.colunas.idxSituacao = isNaN(n) ? -1 : n;
    renderMapeamentoImportarEstudantes();
}

function renderMapeamentoImportarEstudantes() {
    const area = document.getElementById('mapeamentoImportarEstudantes');
    const btn = document.getElementById('btnImportarEstudantes');
    const arq = importarEstudantesArquivo;
    if (!arq) return;

    const opcoes = (atual, vazio) => [`<option value="">${vazio}</option>`].concat(
        arq.rotulos.map((r, i) => `<option value="${i}" ${i === atual ? 'selected' : ''}>${escaparHtmlImportMassa(r)}</option>`)
    ).join('');

    const alunos = arq.colunas.idxNome === -1 ? [] : extrairAlunosImportMassa(arq.linhas, arq.colunas);
    let resumo;
    if (arq.colunas.idxNome === -1) {
        resumo = '<span style="color:#c53030;">Não reconheci a coluna do nome — escolha qual é.</span>';
    } else if (!alunos.length) {
        resumo = '<span style="color:#c53030;">Nenhum nome nessa coluna.</span>';
    } else {
        const exemplos = alunos.slice(0, 3).map(a => escaparHtmlImportMassa(a.nome)).join(', ');
        resumo = `<span style="color:#276749;">${alunos.length} aluno(s) encontrados</span> — ${exemplos}${alunos.length > 3 ? '…' : ''}`;
        const grupos = agruparTurmasFisicasImportMassa();
        const grupoAtual = grupos.find(g => g.ids.some(id => id == turmaAtual));
        const cas = casarTurmaImportMassa(alunos, grupos);
        if (cas.grupo && grupoAtual && cas.grupo.chave !== grupoAtual.chave) {
            resumo += `<br><span style="color:#b7791f;">⚠️ Pelos nomes, esta lista parece ser da turma <strong>${escaparHtmlImportMassa(cas.grupo.rotulo)}</strong>. Ao importar, você escolhe onde.</span>`;
        }
    }

    area.innerHTML = `
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin:8px 0; font-size:12px;">
            <label style="flex:1; min-width:180px;">Coluna do nome
                <select onchange="alterarColunaImportarEstudantes('nome', this.value)">${opcoes(arq.colunas.idxNome, '— escolher —')}</select>
            </label>
            <label style="flex:1; min-width:180px;">Coluna da situação
                <select onchange="alterarColunaImportarEstudantes('situacao', this.value)">${opcoes(arq.colunas.idxSituacao, '(nenhuma — todos Ativos)')}</select>
            </label>
        </div>
        <p style="font-size:12px; margin:0 0 10px;">${resumo}</p>`;
    btn.disabled = alunos.length === 0;
}

// Devolve { turmaId, rotulo } onde importar, ou null se a pessoa desistiu.
function escolherTurmaDestinoImportacao(alunos) {
    const grupos = agruparTurmasFisicasImportMassa();
    const grupoAtual = grupos.find(g => g.ids.some(id => id == turmaAtual));
    const casamento = casarTurmaImportMassa(alunos, grupos);
    if (!casamento.grupo || !grupoAtual || casamento.grupo.chave === grupoAtual.chave) {
        return { turmaId: turmaAtual, rotulo: '' };
    }

    const pct = (g) => Math.round((((casamento.placar || []).find(p => p.grupo.chave === g.chave) || {}).score || 0) * 100);
    const irPara = confirm(`Esta lista parece ser da turma "${casamento.grupo.rotulo}" (${pct(casamento.grupo)}% de semelhança nos nomes), ` +
        `e não desta (${pct(grupoAtual)}%).\n\nOK = importar em "${casamento.grupo.rotulo}"\nCancelar = decidir de novo`);
    if (irPara) return { turmaId: casamento.grupo.turmaId, rotulo: '"' + casamento.grupo.rotulo + '"' };
    if (confirm(`Importar nesta turma mesmo ("${grupoAtual.rotulo}")?`)) return { turmaId: turmaAtual, rotulo: '' };
    return null;
}

async function importarEstudantes(e) {
    e.preventDefault();
    const arq = importarEstudantesArquivo;
    if (!arq || arq.colunas.idxNome === -1) return alert('Selecione o arquivo e a coluna do nome.');

    const alunos = extrairAlunosImportMassa(arq.linhas, arq.colunas);
    if (!alunos.length) return alert('Nenhum aluno encontrado na coluna escolhida.');

    // A turma também é conferida pelos nomes: uma lista aberta na turma errada (os arquivos
    // costumam ter todos o mesmo nome) iria parar aqui. Se ela combina claramente com outra
    // turma, pergunta antes.
    const destino = escolherTurmaDestinoImportacao(alunos);
    if (destino === null) return;

    if (!data.estudantes) data.estudantes = [];
    const novoId = criarGeradorIdImportMassa(data.estudantes);
    const r = aplicarArquivoImportMassa(data.estudantes, destino.turmaId, alunos, novoId, { marcarAusentes: false });
    filtrarAtivosEmOutraImportMassa(r, data.estudantes);
    importarEstudantesArquivo = null; // clique duplo não aplica duas vezes

    await persistirDados();
    let aviso = '';
    if (r.ativosEmOutra.length) {
        aviso += `\n\n${r.ativosEmOutra.length} aluno(s) seguem ativos também em outra turma ` +
                 `(${[...new Set(r.ativosEmOutra.map(a => a.turma))].join(', ')}): importe a lista dela para concluir o remanejamento.`;
    }
    if (r.duplicados.length) aviso += `\n\nA turma já tinha ${r.duplicados.length} nome(s) repetido(s): use Registros › Configurações › Limpeza de Duplicados.`;
    alert(`Importação concluída${destino.rotulo ? ' em ' + destino.rotulo : ''}!\n\n${r.criados.length} aluno(s) adicionado(s)\n${r.alterados.length} com a situação atualizada${aviso}`);
    closeModal('modalImportarEstudantes');
    document.getElementById('arquivoEstudantes').value = '';
    document.getElementById('mapeamentoImportarEstudantes').innerHTML = '';
    document.getElementById('btnImportarEstudantes').disabled = true;
    importarEstudantesArquivo = null;
    renderEstudantes();
}

async function salvarEncontro(e) {
    e.preventDefault();
    const id = document.getElementById('encontroId').value;
    const tutoradoId = document.getElementById('encontroTutorado').value;
    const dataEncontro = document.getElementById('encontroData').value;
    const tema = document.getElementById('encontroTema').value;
    const resumo = document.getElementById('encontroResumo').value;

    if (!data.encontros) data.encontros = [];

    let encontroSalvo = null;
    if (id) {
        const idx = data.encontros.findIndex(x => x.id == id);
        if (idx !== -1) {
            data.encontros[idx] = { ...data.encontros[idx], tutoradoId, data: dataEncontro, tema, resumo };
            // Editado à mão: deixa de ser do lote (tutoria_lote.js), e "Desfazer lote" não o apaga.
            delete data.encontros[idx].lote;
            encontroSalvo = data.encontros[idx];
        }
    } else {
        encontroSalvo = {
            id: Date.now(),
            tutoradoId: tutoradoId,
            data: dataEncontro,
            tema: tema,
            resumo: resumo
        };
        data.encontros.push(encontroSalvo);
    }

    await persistirDados();

    // Espelha o registro no histórico compartilhado da escola, para que viaje com o estudante
    // quando ele trocar de tutor (o próximo professor verá este registro na ficha do tutorado).
    if (encontroSalvo) {
        const tut = (data.tutorados || []).find(t => t.id == encontroSalvo.tutoradoId);
        if (tut) await sincronizarEncontroHistoricoCompartilhado(encontroSalvo, tut);
    }

    alert('Encontro salvo com sucesso!');
    closeModal('modalNovoEncontro');
    
    // Limpa campos para o próximo
    document.getElementById('encontroId').value = '';
    document.getElementById('tituloModalEncontro').textContent = 'Registrar Encontro';

    // Atualiza a ficha se estiver aberta
    const currentFichaId = document.getElementById('tutoradoFichaNome').dataset.tutoradoId;
    if (currentFichaId) abrirFichaTutorado(currentFichaId);
}

// --- TUTORIA COLETIVA ---
// Registra um mesmo encontro (data/tema/resumo) para TODOS os tutorados ativos de uma vez, já que é
// um encontro em grupo. Cada tutorado recebe seu próprio registro (marcado como coletiva) e todos são
// espelhados no histórico compartilhado, para viajarem com o estudante ao trocar de tutor.
function tutoradosAtivos() {
    return (data.tutorados || []).filter(t => {
        if (!t.id_estudante_origem) return true;
        const est = (data.estudantes || []).find(x => x.id == t.id_estudante_origem);
        return !est || !est.status || est.status === 'Ativo';
    });
}

function abrirModalTutoriaColetiva() {
    const ativos = tutoradosAtivos();
    if (ativos.length === 0) return alert('Você não possui tutorados cadastrados.');

    document.getElementById('coletivaData').value = getTodayString();
    document.getElementById('coletivaTema').value = '';
    document.getElementById('coletivaResumo').value = '';

    const info = document.getElementById('coletivaInfoQtd');
    if (info) info.textContent = `Será criado um registro para os seus ${ativos.length} tutorado(s) ativos.`;

    showModal('modalTutoriaColetiva');
}

async function salvarTutoriaColetiva(e) {
    e.preventDefault();
    const dataEnc = document.getElementById('coletivaData').value;
    const tema = document.getElementById('coletivaTema').value;
    const resumo = document.getElementById('coletivaResumo').value;

    const ativos = tutoradosAtivos();
    if (ativos.length === 0) return alert('Você não possui tutorados ativos.');

    if (!confirm(`Isso vai registrar este encontro coletivo para ${ativos.length} tutorado(s). Continuar?`)) return;

    if (!data.encontros) data.encontros = [];
    const criados = [];
    ativos.forEach((t, i) => {
        const encontro = {
            id: Date.now() + i,
            tutoradoId: t.id,
            data: dataEnc,
            tema: tema,
            resumo: resumo,
            coletiva: true
        };
        data.encontros.push(encontro);
        criados.push({ encontro, tutorado: t });
    });

    await persistirDados();

    // Espelha cada registro no histórico compartilhado da escola.
    for (const { encontro, tutorado } of criados) {
        await sincronizarEncontroHistoricoCompartilhado(encontro, tutorado);
    }

    closeModal('modalTutoriaColetiva');
    alert(`Encontro coletivo registrado para ${ativos.length} tutorado(s)!`);
    renderTutoria();
}

function registrarEncontroAtalho(tutoradoId) {
    showModal('modalNovoEncontro');
    // Garante que é um encontro NOVO (não reaproveita um id de uma edição anterior que ficou no form)
    // com o aluno certo já selecionado e a data de hoje - o professor só preenche tema/resumo.
    document.getElementById('encontroId').value = '';
    document.getElementById('encontroTema').value = '';
    document.getElementById('encontroResumo').value = '';
    document.getElementById('tituloModalEncontro').textContent = 'Registrar Encontro';
    const select = document.getElementById('encontroTutorado');
    if (select) select.value = tutoradoId;
    document.getElementById('encontroData').value = getTodayString();
}

function salvarDetalhesEvento(e) {
    e.preventDefault();
    alert('Detalhes salvos');
    closeModal('modalDetalhesEvento');
}

function excluirEventoAtual() {
    alert('Excluído');
    closeModal('modalDetalhesEvento');
}

// --- DETALHES DO ESTUDANTE (Painel Unificado por Nome) ---
let estudanteAtualDetalhe = null;

function abrirEstudanteDetalhe(id) {
    // Encontra o estudante clicado
    const estudante = data.estudantes.find(e => e.id == id);
    if (!estudante) return;

    estudanteAtualDetalhe = estudante;
    showScreen('estudanteDetalhe');
    renderEstudanteGeral();
}

function renderEstudanteGeral() {
    if (!estudanteAtualDetalhe) return;
    
    const nome = estudanteAtualDetalhe.nome_completo;
    
    // Verifica se é tutorado do usuário atual
    const tutoradoEntry = (data.tutorados || []).find(t => t.id_estudante_origem == estudanteAtualDetalhe.id);
    
    let htmlNome = nome;
    if (tutoradoEntry) { // Se o aluno é acompanhado pelo usuário atual
        // A badge muda conforme o modo de visualização ATUAL do usuário
        if (currentViewMode === 'aee') {
            htmlNome = `${nome} <div style="font-size: 14px; color: #38a169; font-weight: normal; margin-top: 4px;">🧩 AEE</div>`;
        } else if (currentViewMode === 'projeto') {
            htmlNome = `${nome} <div style="font-size: 14px; color: #805ad5; font-weight: normal; margin-top: 4px;">🚀 Projeto</div>`;
        } else if (currentViewMode === 'professor') {
            htmlNome = `${nome} <div style="font-size: 14px; color: #2563c9; font-weight: normal; margin-top: 4px;">🎓 Tutor: ${currentUser.nome}</div>`;
        }
        // Gestor não tem badge de tutoria direta, então não precisa de 'else'
    }

    document.getElementById('estudanteGeralNome').innerHTML = htmlNome;
    
    const isGestor = currentViewMode === 'gestor';

    // LÓGICA DE UNIFICAÇÃO:
    // Encontra TODOS os IDs que esse aluno possui no sistema (em qualquer turma), baseado no Nome Completo.
    // Isso permite que registros de quando ele era "Remanejado" em outra turma apareçam aqui.
    const nomeNorm = nome.trim().toUpperCase();
    const todosRegistrosAluno = data.estudantes.filter(e => e.nome_completo.trim().toUpperCase() === nomeNorm);
    const todosIds = todosRegistrosAluno.map(e => e.id);

    // 1. Frequência (Soma de todas as turmas DO ANO ATIVO; anos anteriores aparecem à parte)
    const turmaDe = e => (data.turmas || []).find(t => t.id == e.id_turma);
    const idsAnoAtivo = todosRegistrosAluno.filter(e => !turmaEstaArquivada(turmaDe(e))).map(e => e.id);
    const faltas = (data.presencas || [])
        .filter(p => idsAnoAtivo.includes(p.id_estudante) && p.status === 'falta' && dataEhDoAnoAtivo(p.data))
        .length;
    const anosAnteriores = {};
    todosRegistrosAluno.forEach(e => {
        const t = turmaDe(e);
        if (!turmaEstaArquivada(t)) return;
        const ano = anoDaTurma(t);
        const r = anosAnteriores[ano] || (anosAnteriores[ano] = { faltas: 0, turmas: [] });
        r.turmas.push(t.nome);
        r.faltas += (data.presencas || []).filter(p => p.id_estudante == e.id && p.status === 'falta').length;
    });
    const linhaAnteriores = Object.keys(anosAnteriores).sort().reverse()
        .map(a => `${a} (${anosAnteriores[a].turmas.join(', ')}): ${anosAnteriores[a].faltas} falta(s)`).join('<br>');
    
    document.getElementById('estudanteGeralFrequencia').innerHTML = `
        <div style="font-size: 24px; color: #e53e3e; font-weight: bold;">${faltas} <span style="font-size:14px; color:#5f6b7f; font-weight:normal;">faltas ${anoLetivoAtivo() ? 'em ' + anoLetivoAtivo() : 'totais'}</span></div>
        <p style="font-size:12px; color:#5f6b7f;">(Soma de todos os registros deste nome${anoLetivoAtivo() ? ' no ano' : ''})</p>
        ${linhaAnteriores ? `<p style="font-size:12px; color:#5f6b7f; margin-top:4px;">📦 Anos anteriores, só consulta:<br>${linhaAnteriores}</p>` : ''}
    `;

    // 2. Atrasos (do ano ativo)
    const atrasos = (data.atrasos || [])
        .filter(a => idsAnoAtivo.includes(a.id_estudante) && dataEhDoAnoAtivo(a.data))
        .length;
    
    document.getElementById('estudanteGeralAtrasos').innerHTML = `
        <div style="font-size: 24px; color: #d69e2e; font-weight: bold;">${atrasos} <span style="font-size:14px; color:#5f6b7f; font-weight:normal;">atrasos</span></div>
    `;

    // 3. Ocorrências
    let ocorrenciasAluno = (data.ocorrencias || []).filter(o => {
        return (o.ids_estudantes || []).some(id => todosIds.includes(id));
    });

    // Filtro por Perfil: Professor vê apenas as suas; Gestor vê todas
    if (!isGestor && currentUser) {
        const tEst = (data.turmas || []).find(t => t.id == estudanteAtualDetalhe.id_turma);
        const isCoord = (tEst && tEst.masterId == currentUser.turmaCoordenacao);
        
        if (!isCoord) {
            ocorrenciasAluno = ocorrenciasAluno.filter(o => o.autor === currentUser.nome);
        }
    }
    
    ocorrenciasAluno.sort((a,b) => new Date(b.data) - new Date(a.data));

    // Resumo do ano no topo da ficha (só junta o que já está registrado; não muda nenhum dado).
    let elResumo = document.getElementById('estudanteGeralResumo');
    if (!elResumo) {
        const grade = document.querySelector('#estudanteDetalhe .grid');
        if (grade) { elResumo = document.createElement('div'); elResumo.id = 'estudanteGeralResumo'; grade.parentNode.insertBefore(elResumo, grade); }
    }
    if (elResumo) elResumo.innerHTML = montarResumoEstudanteHtml({ nome, todosIds, ocorrencias: ocorrenciasAluno });

    const historicoTurmas = todosRegistrosAluno.map(e => {
        const t = data.turmas.find(turma => turma.id == e.id_turma);
        return `<div class="badge badge-info" style="margin-right:5px;">${t ? t.nome : 'Turma Excluída'} (${e.status})</div>`;
    }).join('');
    
    // Histórico de Atestados (Incluindo expirados)
    const atestadosAluno = (data.registrosAdministrativos || [])
        .filter(r => todosIds.includes(r.estudanteId) && r.tipo === 'Atestado' && !r.arquivado)
        .sort((a,b) => new Date(b.data) - new Date(a.data));

    const htmlAtestados = atestadosAluno.length > 0 ? `
        <p><strong>Histórico de Atestados:</strong></p>
        <ul style="margin-bottom:15px; padding-left:20px; font-size:13px; color:#1b4488;">
            ${atestadosAluno.map(a => `<li><strong>${formatDate(a.data)}</strong> (${a.dias} dias): ${a.descricao || 'Sem observações'}</li>`).join('')}
        </ul>
    ` : '<p style="font-size:13px; color:#5f6b7f; margin-bottom:15px;">Nenhum atestado registrado.</p>';

    // Informações AEE (Diagnóstico e Relatório)
    // Procura em todos os registros do aluno se há alguma info de AEE preenchida
    const registroAee = todosRegistrosAluno.find(e => e.aee_diagnostico || e.aee_relatorio) || 
                        ((estudanteAtualDetalhe.aee_diagnostico || estudanteAtualDetalhe.aee_relatorio) ? estudanteAtualDetalhe : null);
    const htmlAee = registroAee ? `
        <div class="card" style="margin-bottom:20px; border-left:4px solid #38a169; background:#f0fff4;">
            <h4 style="margin-top:0; color:#2f855a;">🧩 AEE / Projeto</h4>
            ${registroAee.aee_diagnostico ? `<p style="margin-bottom:10px;"><strong>Diagnóstico/Voar:</strong> ${registroAee.aee_diagnostico}</p>` : ''}
            ${registroAee.aee_relatorio ? `
                <p><strong>Relatório:</strong></p>
                <div style="background:white; padding:10px; border:1px solid #c6f6d5; border-radius:5px; font-size:13px; white-space:pre-wrap; color:#1c2536;">${registroAee.aee_relatorio}</div>
            ` : ''}
        </div>
    ` : '';

    // Ficha de Tutoria (Visualização para todos se houver dados)
    let htmlTutoriaInfo = '';
    const dadosTutoria = tutoradoEntry || estudanteAtualDetalhe;

    if (dadosTutoria && (dadosTutoria.data_nascimento || dadosTutoria.projeto_vida || dadosTutoria.telefone_aluno)) {
        const t = dadosTutoria;
        const calcIdade = (dn) => {
            if(!dn) return '';
            const today = new Date();
            const bd = new Date(dn);
            let age = today.getFullYear() - bd.getFullYear();
            const m = today.getMonth() - bd.getMonth();
            if (m < 0 || (m === 0 && today.getDate() < bd.getDate())) age--;
            return age;
        };
        
        htmlTutoriaInfo = `
            <div class="card" style="margin-bottom:20px; border-left:4px solid #2563c9; background:#edf3fd;">
                <h4 style="margin-top:0; color:#1b4488;">🎓 Ficha de Tutoria</h4>
                <table style="width:100%; font-size:13px; margin-bottom:10px;">
                    <tr>
                        <td><strong>Data Nasc:</strong> ${formatDate(t.data_nascimento)} (${calcIdade(t.data_nascimento)} anos)</td>
                        <td><strong>Tel. Aluno:</strong> ${t.telefone_aluno || '-'}</td>
                    </tr>
                    <tr>
                        <td><strong>Responsável:</strong> ${t.nome_responsavel || '-'}</td>
                        <td><strong>Tel. Resp:</strong> ${t.telefone_responsavel || '-'}</td>
                    </tr>
                </table>
                <div style="font-size:13px;">
                    <p style="margin:2px 0;"><strong>Projeto de Vida:</strong> ${t.projeto_vida || '-'}</p>
                    <p style="margin:2px 0;"><strong>Clube:</strong> ${t.clube_1 || '-'} / ${t.clube_2 || '-'}</p>
                    <p style="margin:2px 0;"><strong>Eletiva:</strong> ${t.eletiva_1 || '-'} / ${t.eletiva_2 || '-'}</p>
                </div>
                <div id="notasOficiaisTutoriaCard" style="margin-top:8px;"></div>
            </div>
        `;
    }

    // Botão de Busca Global para Gestor (caso não tenha encontrado localmente)
    if (!htmlTutoriaInfo && isGestor) {
        htmlTutoriaInfo = `
            <div id="areaBuscaTutoriaGlobal" style="margin-bottom:20px;">
                <button class="btn btn-sm btn-info" onclick="buscarFichaTutoriaGlobal(${estudanteAtualDetalhe.id})">🔍 Buscar Ficha de Tutoria (Outros Professores)</button>
            </div>
        `;
    }

    document.getElementById('estudanteGeralOcorrencias').innerHTML = `
        ${htmlTutoriaInfo}
        <p><strong>Histórico de Matrículas:</strong></p>
        <div style="margin-bottom:15px;">${historicoTurmas}</div>
        
        ${htmlAee}

        ${htmlAtestados}
        
        ${ocorrenciasAluno.length > 0 ? `
            <table style="font-size:13px;">
                <thead><tr><th>Data</th><th>Tipo</th><th>Relato</th><th>Autor</th></tr></thead>
                <tbody>
                    ${ocorrenciasAluno.map(o => `
                        <tr style="${o.tipo === 'rapida' ? 'background:#edf3fd;' : 'background:#fff5f5;'}">
                            <td>${formatDate(o.data)}</td>
                            <td>${o.tipo === 'rapida' ? '⚡ Rápida' : '⚠️ Disciplinar'}</td>
                            <td>
                                <div>${o.relato}</div>
                                ${o.devolutiva ? `<div style="margin-top:5px; font-size:11px; color:#276749; background:#f0fff4; padding:4px; border-radius:4px; border:1px solid #c6f6d5;"><strong>✅ Devolutiva:</strong> ${o.devolutiva}</div>` : ''}
                            </td>
                            <td>${o.autor || '-'}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        ` : '<p class="empty-state">Nenhuma ocorrência registrada para este estudante (neste perfil).</p>'}
    `;

    // VISIBILIDADE POR PERFIL
    // Gestor vê apenas: Faltas, Atrasos, Ocorrências.
    // Professor vê tudo (Notas, Compensações, etc).
    // ATUALIZAÇÃO: Gestor agora vê TUDO também (Visualização Unificada).
    
    const divNotas = document.getElementById('estudanteGeralNotas');
    const h3Notas = divNotas.previousElementSibling; // Seleciona o título <h3>Notas...

    const divComp = document.getElementById('estudanteGeralCompensacoes');
    const h3Comp = divComp.previousElementSibling; // Seleciona o título <h3>Compensações...

    // Garante que tudo esteja visível para Professor e Gestor
    if(h3Notas) h3Notas.style.display = 'block';
    divNotas.style.display = 'block';

    if(h3Comp) h3Comp.style.display = 'block';
    divComp.style.display = 'block';

    // Notas Oficiais (Mapão Bimestral / Avaliações da Gestão): vivem no doc do gestor. Se o usuário
    // atual JÁ é o gestor, os dados estão em `data` direto; senão, busca entre-documentos (assíncrono).
    if (isGestor) {
        const htmlNotasOficiais = montarTabelaNotasOficiaisHtml({
            notasBimestraisOficiais: data.notasBimestraisOficiais,
            avaliacoesGestor: data.avaliacoesGestor,
            notasAvaliacoesGestor: data.notasAvaliacoesGestor
        }, nomeNorm);
        divNotas.innerHTML = htmlNotasOficiais;
        const elNotasTutoria = document.getElementById('notasOficiaisTutoriaCard');
        if (elNotasTutoria) elNotasTutoria.innerHTML = htmlNotasOficiais;
    } else {
        preencherNotasOficiaisEstudante(nomeNorm);
    }

    // Preenche com placeholders se estiver vazio (caso o gestor não tenha dados de notas carregados)
    if (!divNotas.innerHTML || divNotas.innerHTML.trim() === '') {
        divNotas.innerHTML = '<p class="empty-state">Sem notas registradas.</p>';
    }
    if (!divComp.innerHTML || divComp.innerHTML.trim() === '') {
        divComp.innerHTML = '<p class="empty-state">Sem compensações.</p>';
    }
    // Contatos com a família, observações e pré-conselho (acompanhamento.js)
    if (typeof renderAcompFichaEstudante === 'function') {
        try { renderAcompFichaEstudante(); } catch (e) { console.warn('[Acompanhamento] ficha:', e); }
    }
}

// --- RESUMO DO ESTUDANTE (topo da ficha) ---
// Junta, só do ano atual, o que já está registrado sobre o estudante: faltas (por bimestre), atrasos,
// ocorrências (as mesmas que a ficha mostra para este perfil), atestados, relatórios do Estagiário
// (data.historicoDocumentos: relatório comportamental, Anexo III/IV) e registros de tutoria
// (data.encontros). Os relatórios são da camada pessoal de quem está usando: os de outros professores
// não chegam aqui. Não chama IA e não grava nada.
function montarResumoEstudanteHtml({ nome, todosIds, ocorrencias }) {
    const esc = escHtmlOcorrencia;
    const ano = String(getTodayString()).slice(0, 4);
    const doAno = (d) => String(d || '').slice(0, 4) === ano;
    const ids = (todosIds || []).map(String);
    const temId = (id) => ids.includes(String(id));
    const nomeNorm = String(nome || '').trim().toUpperCase();
    const mesmoNome = (n) => String(n || '').trim().toUpperCase() === nomeNorm;

    const faltas = (data.presencas || []).filter(p => temId(p.id_estudante) && p.status === 'falta' && doAno(p.data));
    const atrasos = (data.atrasos || []).filter(a => temId(a.id_estudante) && doAno(a.data));
    const ocs = (ocorrencias || []).filter(o => doAno(o.data));
    const disciplinares = ocs.filter(o => o.tipo !== 'rapida').length;
    const rapidas = ocs.length - disciplinares;
    const atestados = (data.registrosAdministrativos || [])
        .filter(r => temId(r.estudanteId) && r.tipo === 'Atestado' && !r.arquivado && doAno(r.data));

    // Faltas por bimestre (calendário da gestão), só os bimestres deste ano.
    const bims = (data.configBimestres || []).filter(c => c && c.bim && c.inicio && c.fim && (doAno(c.inicio) || doAno(c.fim)))
        .slice().sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
    const porBim = bims.map(c => ({ bim: c.bim, n: faltas.filter(f => f.data >= c.inicio && f.data <= c.fim).length }));

    // Relatórios do Estagiário sobre este estudante.
    const TIPOS_REL = { relatorio_comportamental: '🧑‍🎓 Relatório comportamental', anexo3_paee: '🧩 Anexo III - PAEE', anexo4_pei: '🧩 Anexo IV - PEI' };
    const relatorios = (data.historicoDocumentos || []).filter(h => {
        if (!h || !TIPOS_REL[h.tipo] || !doAno(h.criadoEm)) return false;
        if (h.tipo === 'relatorio_comportamental') {
            const p = h.payload || {};
            if (p.alunoId !== undefined && p.alunoId !== '') return temId(p.alunoId);
            return mesmoNome(p.aluno) || mesmoNome(String(h.subtitulo || '').split(' · ')[0]);
        }
        return mesmoNome(h.nomeEstudante);
    });

    // Registros de tutoria (encontros) deste estudante.
    const idsTutorado = (data.tutorados || []).filter(t => temId(t.id_estudante_origem)).map(t => String(t.id));
    const encontros = (data.encontros || []).filter(e => idsTutorado.includes(String(e.tutoradoId)) && doAno(e.data));

    // Texto corrido de relatório, montado só com os registros (sem IA).
    const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
    const listaE = (itens) => itens.length <= 1 ? (itens[0] || '') : itens.slice(0, -1).join(', ') + ' e ' + itens[itens.length - 1];
    const curto = (t, max) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > max ? x.slice(0, max).replace(/\s+\S*$/, '') + '…' : x; };
    const recentes = (lista) => lista.slice().sort((x, y) => String(y.data || y.criadoEm).localeCompare(String(x.data || x.criadoEm)));
    const paragrafos = [];

    // 1. Frequência e pontualidade
    let p1;
    if (!faltas.length && !atrasos.length) {
        p1 = `Em ${ano}, ${nome} não tem faltas nem atrasos registrados.`;
    } else {
        const bimsComFalta = porBim.filter(x => x.n > 0).map(x => `${x.n} no ${x.bim}º bimestre`);
        const ultFalta = recentes(faltas)[0];
        const ultAtraso = recentes(atrasos)[0];
        const partesF = faltas.length
            ? `${plural(faltas.length, 'falta', 'faltas')}${bimsComFalta.length ? ' (' + listaE(bimsComFalta) + ')' : ''}, a mais recente em ${formatDate(ultFalta.data)}`
            : 'nenhuma falta';
        const partesA = atrasos.length
            ? `${plural(atrasos.length, 'atraso', 'atrasos')}, o último em ${formatDate(ultAtraso.data)}`
            : 'nenhum atraso';
        p1 = `Em ${ano}, ${nome} registrou ${partesF}, e ${partesA}.`;
    }
    if (atestados.length) {
        const at = recentes(atestados).map(x => `${formatDate(x.data)}${x.dias ? ', ' + plural(Number(x.dias) || 0, 'dia', 'dias') : ''}${x.descricao ? ', ' + curto(x.descricao, 60) : ''}`);
        p1 += ` Apresentou ${plural(atestados.length, 'atestado', 'atestados')} (${listaE(at)}).`;
    }
    paragrafos.push({ titulo: 'Frequência', texto: p1 });

    // 2. Comportamento (ocorrências)
    let p2;
    if (!ocs.length) {
        p2 = `Não há ocorrências registradas sobre ${nome} neste ano.`;
    } else {
        const tipos = [];
        if (disciplinares) tipos.push(plural(disciplinares, 'disciplinar', 'disciplinares'));
        if (rapidas) tipos.push(plural(rapidas, 'rápida', 'rápidas'));
        p2 = `Foram registradas ${plural(ocs.length, 'ocorrência', 'ocorrências')} (${listaE(tipos)}).`;
        const mostrar = recentes(ocs).slice(0, 4);
        mostrar.forEach(o => {
            const quem = [o.autor, o.disciplina].filter(Boolean).join(', ');
            p2 += ` Em ${formatDate(o.data)}${quem ? ' (' + quem + ')' : ''}: "${curto(o.relato, 180).replace(/[.!?;,]+$/, '')}".`;
            if (o.devolutiva) p2 += ` Devolutiva: ${curto(o.devolutiva, 140).replace(/[.!?;,]+$/, '')}.`;
        });
        if (ocs.length > mostrar.length) p2 += ` As outras ${ocs.length - mostrar.length} estão na lista de ocorrências abaixo.`;
    }
    paragrafos.push({ titulo: 'Comportamento', texto: p2 });

    // 3. Relatórios e acompanhamento
    const links = [];
    let p3;
    if (!relatorios.length && !encontros.length) {
        p3 = `Ainda não há relatórios nem registros de tutoria sobre ${nome} neste ano.`;
    } else {
        p3 = '';
        if (relatorios.length) {
            const descr = recentes(relatorios).map(h => `${TIPOS_REL[h.tipo].replace(/^\S+\s/, '')}${h.professor ? ' de ' + h.professor : ''} (${formatDate(h.criadoEm)})`);
            p3 += `${relatorios.length === 1 ? 'Foi produzido 1 relatório' : 'Foram produzidos ' + relatorios.length + ' relatórios'}: ${listaE(descr)}.`;
            const comTexto = recentes(relatorios).find(h => h.tipo === 'relatorio_comportamental' && h.payload && h.payload.texto);
            if (comTexto) {
                // Pula as linhas de cabeçalho ("Relatório pedagógico..." e "Turma: ...") e pega o 1º parágrafo.
                const linhas = String(comTexto.payload.texto).split('\n').map(l => l.trim()).filter(Boolean)
                    .filter(l => !/^relat[óo]rio pedag[óo]gico/i.test(l) && !/^turma:/i.test(l));
                if (linhas[0]) p3 += ` No relatório comportamental mais recente consta: "${curto(linhas[0], 320)}"`;
            }
            recentes(relatorios).filter(h => h.tipo === 'relatorio_comportamental' && h.payload).forEach(h => links.push(h));
        }
        if (encontros.length) {
            const temas = recentes(encontros).slice(0, 3).map(e => `${formatDate(e.data)}${e.tema ? ', ' + curto(e.tema, 60) : ''}`);
            p3 += `${p3 ? ' ' : ''}Na tutoria, houve ${plural(encontros.length, 'encontro registrado', 'encontros registrados')} (${listaE(temas)}${encontros.length > 3 ? ' e outros' : ''}).`;
        }
    }
    paragrafos.push({ titulo: 'Relatórios e acompanhamento', texto: p3 });

    const podeAbrir = typeof abrirDocBrancoHistorico === 'function';
    const htmlLinks = podeAbrir && links.length
        ? `<p style="margin:6px 0 0; font-size:13px;">${links.map(h => `<a href="#" onclick="abrirDocBrancoHistorico('${esc(String(h.id)).replace(/'/g, '')}'); return false;">✏️ Abrir relatório de ${formatDate(h.criadoEm)}</a>`).join(' · ')}</p>`
        : '';

    // Guarda o que a IA vai usar para traçar o perfil (ia_estagiario.js: gerarPerfilEstudanteFicha).
    window.__ctxPerfilEstudante = { nome, ano, todosIds: ids, ocorrencias: ocs, faltas: faltas.length, atrasos: atrasos.length,
        atestados, relatorios, encontros, porBim };

    const perfilHtml = (typeof htmlPerfilEstudanteFicha === 'function') ? htmlPerfilEstudanteFicha(window.__ctxPerfilEstudante) : '';

    return `
        <div class="card" id="resumoEstudanteCard" style="margin:10px 0 20px; border-left:4px solid #2563c9; background:#f6f8fb;">
            <h3 style="margin:0;">📋 Perfil do estudante (${ano})</h3>
            <div id="perfilEstudanteIA" style="margin-top:10px;">${perfilHtml}</div>
            <details style="margin-top:10px;">
                <summary style="cursor:pointer; font-size:13px; color:#2563c9;">Ver os registros usados</summary>
                <div style="margin-top:8px; font-size:13px; line-height:1.5; color:#1c2536;">
                    ${paragrafos.map(p => `<p style="margin:0 0 8px;"><strong>${esc(p.titulo)}.</strong> ${esc(p.texto)}</p>`).join('')}
                </div>
                ${htmlLinks}
            </details>
            <p style="margin:8px 0 0; font-size:11px; color:#8a94a6;">Usa os registros de ${ano}. Ocorrências seguem o que este perfil pode ver; relatórios são os seus (feitos no Estagiário).</p>
        </div>`;
}

// Busca as Notas Oficiais (Mapão/Avaliações da Gestão) entre-documentos, para quem não é gestor
// (mesmo padrão de getGradeEscola(), app.js:737-744). Roda de forma assíncrona/não-bloqueante -
// não impede o resto de renderEstudanteGeral(), só preenche a seção quando a busca terminar.
async function preencherNotasOficiaisEstudante(nomeNorm) {
    if (!currentUser || !currentUser.schoolId) return;
    // As notas são campo pessoal: chegam pela lista publicada da escola (obterDadosGestor).
    const gestorData = await obterDadosGestor();
    if (!gestorData) return;

    // Evita sobrescrever se o usuário já navegou para outro estudante enquanto a busca rodava
    if (!estudanteAtualDetalhe || estudanteAtualDetalhe.nome_completo.trim().toUpperCase() !== nomeNorm) return;

    const html = montarTabelaNotasOficiaisHtml({
        notasBimestraisOficiais: gestorData.notasBimestraisOficiais,
        avaliacoesGestor: gestorData.avaliacoesGestor,
        notasAvaliacoesGestor: gestorData.notasAvaliacoesGestor
    }, nomeNorm);

    if (!html) return;

    const divNotas = document.getElementById('estudanteGeralNotas');
    if (divNotas) divNotas.innerHTML = html;
    const elNotasTutoria = document.getElementById('notasOficiaisTutoriaCard');
    if (elNotasTutoria) elNotasTutoria.innerHTML = html;
}

async function buscarFichaTutoriaGlobal(alunoId) {
    const btn = document.querySelector('#areaBuscaTutoriaGlobal button');
    if(btn) { btn.disabled = true; btn.textContent = 'Buscando em todos os professores...'; }
    
    try {
        const usersData = await getData('system', 'users_list');
        const users = (usersData && usersData.list) ? usersData.list : [];
        
        let found = null;
        let tutorName = '';

        for (const u of users) {
            if (u.role === 'super_admin') continue;
            if (currentUser.schoolId && u.schoolId && u.schoolId !== currentUser.schoolId) continue;

            // Tenta buscar nos dados do professor
            // Nota: Assume chave padrão baseada no ID. Se usar UID, precisaria ajustar, mas ID é o fallback comum.
            const key = 'app_data_' + u.id; 
            const profData = await getData('app_data', key);
            
            if (profData && profData.tutorados) {
                const match = profData.tutorados.find(t => t.id_estudante_origem == alunoId);
                if (match) {
                    found = match;
                    tutorName = u.nome;
                    break;
                }
            }
        }

        if (found) {
            const t = found;
            const calcIdade = (dn) => {
                if(!dn) return '';
                const today = new Date();
                const bd = new Date(dn);
                let age = today.getFullYear() - bd.getFullYear();
                const m = today.getMonth() - bd.getMonth();
                if (m < 0 || (m === 0 && today.getDate() < bd.getDate())) age--;
                return age;
            };

            const html = `
                <div class="card" style="border-left:4px solid #2563c9; background:#edf3fd;">
                    <h4 style="margin-top:0; color:#1b4488;">🎓 Ficha de Tutoria (Encontrada)</h4>
                    <p style="font-size:12px; color:#5f6b7f; margin-bottom:10px;"><strong>Tutor:</strong> ${tutorName}</p>
                    <table style="width:100%; font-size:13px; margin-bottom:10px;">
                        <tr>
                            <td><strong>Data Nasc:</strong> ${formatDate(t.data_nascimento)} (${calcIdade(t.data_nascimento)} anos)</td>
                            <td><strong>Tel. Aluno:</strong> ${t.telefone_aluno || '-'}</td>
                        </tr>
                        <tr>
                            <td><strong>Responsável:</strong> ${t.nome_responsavel || '-'}</td>
                            <td><strong>Tel. Resp:</strong> ${t.telefone_responsavel || '-'}</td>
                        </tr>
                    </table>
                    <div style="font-size:13px;">
                        <p style="margin:2px 0;"><strong>Projeto de Vida:</strong> ${t.projeto_vida || '-'}</p>
                        <p style="margin:2px 0;"><strong>Clube:</strong> ${t.clube_1 || '-'} / ${t.clube_2 || '-'}</p>
                        <p style="margin:2px 0;"><strong>Eletiva:</strong> ${t.eletiva_1 || '-'} / ${t.eletiva_2 || '-'}</p>
                    </div>
                </div>
            `;
            document.getElementById('areaBuscaTutoriaGlobal').innerHTML = html;
        } else {
            if(btn) { btn.textContent = 'Nenhuma ficha encontrada com os professores.'; btn.disabled = false; }
        }
    } catch (e) {
        console.error(e);
        if(btn) { btn.textContent = 'Erro na busca.'; }
    }
}

// --- MAPEAMENTO ---
let estudanteSelecionadoMap = null; // Variável para controlar a seleção interativa

async function renderMapeamento() {
    const container = document.getElementById('tabMapeamento');
    if (!container) return;
    
    container.innerHTML = '<div style="padding:40px; text-align:center; color:#5f6b7f;">🔄 Sincronizando mapa da sala...</div>';

    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    if (!turma) return;
    
    // ID Compartilhado: Se for professor (tem masterId), usa o do gestor. Se for gestor, usa o próprio.
    const sharedTurmaId = turma.masterId || turma.id;

    let mapeamentos = [];
    if (currentUser && currentUser.schoolId) {
        const key = 'maps_school_' + currentUser.schoolId;
        const doc = await getData('app_data', key);
        mapeamentos = (doc && doc.list) ? doc.list : [];
    } else {
        mapeamentos = data.mapeamentos || [];
    }

    let mapeamento = mapeamentos.find(m => m.id_turma == sharedTurmaId);
    
    if (!mapeamento) {
        // Se não existir, cria um layout padrão 6x6 e continua
        mapeamento = { id: Date.now(), id_turma: sharedTurmaId, linhas: 6, colunas: 6, assentos: {} };
        mapeamentos.push(mapeamento);
        if (currentUser && currentUser.schoolId) { await saveData('app_data', 'maps_school_' + currentUser.schoolId, { list: mapeamentos }); } 
        else { data.mapeamentos = mapeamentos; persistirDados(); }
    }

    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e)).sort((a,b) => a.nome_completo.localeCompare(b.nome_completo));
    const todayStr = getTodayString();

    // Grid de Carteiras
    // Nota: "Fileiras" geralmente são colunas verticais na sala de aula.
    let gridHtml = `<div style="display:grid; grid-template-columns: repeat(${mapeamento.colunas}, 1fr); gap:10px; flex-grow:1;">`;
    
    for (let r = 0; r < mapeamento.linhas; r++) {
        for (let c = 0; c < mapeamento.colunas; c++) {
            const key = `${r}-${c}`;
            const estudanteId = mapeamento.assentos[key];
            const estudante = estudantes.find(e => e.id == estudanteId);
            
            // Estilo dinâmico e Atributos de Drag & Drop
            const cursorStyle = estudanteSelecionadoMap ? 'cursor: alias; border-color: #2563c9; background: #edf3fd;' : (estudanteId ? 'cursor: grab;' : '');
            const dragAttr = estudanteId ? `draggable="true" ondragstart="dragStartMap(event, 'seat', ${estudanteId}, '${key}')" ondragend="dragEndMap(event)"` : '';
            const dropAttr = `ondragover="allowDropMap(event)" ondrop="dropMap(event, '${key}')"`;
            
            // Botão para limpar carteira (já que removemos o select com opção vazio)
            const btnLimpar = estudanteId ? `<div onclick="atribuirLugarMapeamento('${key}', null); event.stopPropagation();" style="position:absolute; top:2px; right:2px; cursor:pointer; color:#e53e3e; font-weight:bold; font-size:12px; line-height:1; padding:2px; z-index:10;" title="Remover aluno">×</div>` : '';
            const faltaHtml = estudante && isEstudanteFalta(estudante.id, todayStr) ? '<span style="color:#e53e3e; font-weight:bold; margin-right:2px;" title="Faltou hoje">F</span> ' : '';
            
            gridHtml += `
                <div class="card-assento" ${dragAttr} ${dropAttr} onclick="clicarAssentoMap('${key}', event)" style="background:white; border:1px solid #cdd5e1; padding:5px; border-radius:6px; text-align:center; min-height:60px; display:flex; flex-direction:column; justify-content:center; box-shadow:0 1px 2px rgba(0,0,0,0.05); position:relative; ${cursorStyle}">
                    ${btnLimpar}
                    <div style="font-size:11px; font-weight:${estudante ? 'bold' : 'normal'}; color:${estudante ? '#1c2536' : '#7a869a'}; pointer-events:none; user-select:none; padding: 0 5px;">
                        ${estudante ? faltaHtml + estudante.nome_completo : '<span style="color:#e3e8ef;">(Vazio)</span>'}
                    </div>
                    <!-- Overlay para capturar clique quando houver seleção -->
                    ${estudanteSelecionadoMap ? `<div style="position:absolute; top:0; left:0; width:100%; height:100%; z-index:5;"></div>` : ''}
                    <div style="font-size:9px; color:#cdd5e1; margin-top:2px;">F${c+1}-C${r+1}</div>
                </div>
            `;
        }
    }
    gridHtml += '</div>';

    // Identifica estudantes não mapeados
    const assentosOcupados = Object.values(mapeamento.assentos).map(id => Number(id));
    const estudantesNaoMapeados = estudantes.filter(e => !assentosOcupados.includes(e.id));

    // --- HISTÓRICO DE ALTERAÇÕES ---
    const historico = mapeamento.historico || [];
    // Ordena do mais recente para o mais antigo para exibição
    const historicoExibicao = [...historico].sort((a, b) => b.timestamp - a.timestamp);

    const htmlHistorico = `
        <div style="margin-top: 30px; border-top: 1px solid #e3e8ef; padding-top: 20px;">
            <h4 style="color: #1c2536; margin-bottom: 10px;">🕒 Histórico de Alterações</h4>
            <div style="max-height: 150px; overflow-y: auto; background: #f6f8fb; padding: 10px; border-radius: 6px; border: 1px solid #e3e8ef;">
                ${historicoExibicao.length > 0 ? historicoExibicao.map(h => {
                    const dataHora = new Date(h.timestamp).toLocaleString('pt-BR');
                    return `<div style="font-size: 12px; color: #3d4759; margin-bottom: 5px; border-bottom: 1px solid #eef2f7; padding-bottom: 2px;">
                        <strong>${h.autor}</strong> - ${dataHora} <span style="color: #5f6b7f;">(${h.qtd} ações)</span>
                    </div>`;
                }).join('') : '<p style="font-size: 12px; color: #7a869a;">Nenhuma alteração registrada.</p>'}
            </div>
        </div>
    `;

    const html = `
        <style>@media print { .no-print { display: none !important; } }</style>
        <style>.is-dragging select { pointer-events: none !important; opacity: 0.5; } .is-dragging .card-assento { border: 2px dashed #2563c9 !important; background: #edf3fd !important; }</style>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px; flex-wrap:wrap; gap:10px;">
            <h3 style="margin:0;">🗺️ Mapeamento da Sala</h3>
            <div style="display:flex; gap:5px; flex-wrap:wrap;">
                <button class="btn btn-sm btn-secondary" onclick="ajustarMapeamento('addLinha')" title="Adicionar Linha (Fundo)">+ Linha</button>
                <button class="btn btn-sm btn-secondary" onclick="ajustarMapeamento('remLinha')" title="Remover Linha">- Linha</button>
                <button class="btn btn-sm btn-secondary" onclick="ajustarMapeamento('addCol')" title="Adicionar Fileira (Lateral)">+ Fileira</button>
                <button class="btn btn-sm btn-secondary" onclick="ajustarMapeamento('remCol')" title="Remover Fileira">- Fileira</button>
                <button class="btn btn-sm btn-danger" onclick="resetarMapeamento()" style="margin-left:10px;">🗑️ Resetar</button>
            </div>
        </div>
        
        <div class="card" style="background:#f6f8fb; overflow-x:auto; border:1px solid #e3e8ef; padding: 20px;">
            <div style="background:#1c2536; color:white; padding:5px; text-align:center; border-radius:4px; margin-bottom:15px; font-weight:bold; letter-spacing:1px;">📺 LOUSA (Frente)</div>
            ${gridHtml}
        </div>
        <div class="no-print" style="margin-top:10px; text-align:right;">
            <button class="btn btn-primary" onclick="imprimirMapeamentoSala()">🖨️ Imprimir Mapa</button>
        </div>

        <!-- Controle de Estudantes Não Mapeados -->
        <div class="no-print" style="margin-top: 20px;">
            ${estudantesNaoMapeados.length > 0 ? `
                <div style="padding: 15px; background: #fff5f5; border: 1px solid #feb2b2; border-radius: 8px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                        <h4 style="margin:0; color: #c53030;">⚠️ Estudantes sem lugar definido (${estudantesNaoMapeados.length})</h4>
                        ${estudanteSelecionadoMap ? '<span style="font-size:12px; color:#2563c9; font-weight:bold; animation: pulse 1s infinite;">👈 Clique em uma carteira acima para sentar o aluno</span>' : '<span style="font-size:11px; color:#5f6b7f;">Clique no nome para selecionar e depois clique na carteira</span>'}
                    </div>
                    <div style="display:flex; flex-wrap:wrap; gap:8px;">
                        ${estudantesNaoMapeados.map(e => {
                            const isSelected = estudanteSelecionadoMap == e.id;
                            const style = isSelected 
                                ? 'background:#2563c9; color:white; border:1px solid #1b4488; box-shadow: 0 0 5px rgba(66,153,225,0.5); transform: scale(1.05);' 
                                : 'background:white; color:#c53030; border:1px solid #fc8181; cursor:pointer;';
                            
                            return `<div draggable="true" ondragstart="dragStartMap(event, 'list', ${e.id})" ondragend="dragEndMap(event)" onclick="toggleSelecaoMap(${e.id})" style="padding:4px 12px; border-radius:15px; font-size:12px; transition:all 0.2s; display:flex; align-items:center; ${style}">
                                👤 ${e.nome_completo}
                            </div>`;
                        }).join('')}
                    </div>
                </div>
            ` : `
                <div style="padding: 15px; background: #f0fff4; border: 1px solid #9ae6b4; border-radius: 8px; text-align:center; color: #2f855a; font-weight:bold;">
                    ✅ Todos os estudantes ativos estão mapeados!
                </div>
            `}
        </div>
        ${htmlHistorico}
        <style>
            @keyframes pulse { 0% { opacity: 0.6; } 50% { opacity: 1; } 100% { opacity: 0.6; } }
        </style>
    `;
    
    container.innerHTML = html;
}

function toggleSelecaoMap(id) {
    if (estudanteSelecionadoMap == id) {
        estudanteSelecionadoMap = null; // Desmarcar
    } else {
        estudanteSelecionadoMap = id; // Marcar
    }
    renderMapeamento(); // Atualiza visualmente
}

function clicarAssentoMap(coord, event) {
    if (estudanteSelecionadoMap) {
        atribuirLugarMapeamento(coord, estudanteSelecionadoMap);
        estudanteSelecionadoMap = null; // Limpa seleção após atribuir
    }
}

// --- FUNÇÕES DE DRAG & DROP ---
function dragStartMap(ev, type, id, coord) {
    // Salva dados do arrasto: tipo (lista/assento), ID do aluno e coordenada de origem (se houver)
    ev.dataTransfer.setData("text/plain", JSON.stringify({type, id, coord}));
    ev.dataTransfer.effectAllowed = "move";
    document.body.classList.add('is-dragging');
}

function dragEndMap(ev) {
    document.body.classList.remove('is-dragging');
}

function allowDropMap(ev) {
    ev.preventDefault(); // Necessário para permitir o drop
    ev.dataTransfer.dropEffect = "move";
}

async function dropMap(ev, targetCoord) {
    ev.preventDefault();
    document.body.classList.remove('is-dragging');
    const dataStr = ev.dataTransfer.getData("text/plain");
    if (!dataStr) return;
    
    let dragData;
    try { dragData = JSON.parse(dataStr); } catch(e) { return; }

    const { type, id, coord: sourceCoord } = dragData;
    const sourceId = Number(id);
    
    // Carrega dados do mapa
    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    if (!turma) return;
    const sharedTurmaId = turma.masterId || turma.id;

    let mapeamentos = [];
    if (currentUser && currentUser.schoolId) {
        const key = 'maps_school_' + currentUser.schoolId;
        const doc = await getData('app_data', key);
        mapeamentos = (doc && doc.list) ? doc.list : [];
    } else {
        mapeamentos = data.mapeamentos || [];
    }

    const m = mapeamentos.find(x => x.id_turma == sharedTurmaId);
    if (!m) return;

    const targetId = m.assentos[targetCoord];

    // Lógica de Troca/Atribuição
    if (type === 'seat' && sourceCoord === targetCoord) return; // Soltou no mesmo lugar

    if (type === 'list') {
        // Verifica se já está sentado em outro lugar (previne duplicação)
        let oldCoord = null;
        for (const [k, v] of Object.entries(m.assentos)) {
            if (v == sourceId) { oldCoord = k; break; }
        }
        if (oldCoord) delete m.assentos[oldCoord];

        // Da Lista -> Carteira (Se ocupada, sobrescreve/troca implicitamente)
        m.assentos[targetCoord] = sourceId;
    } else if (type === 'seat') {
        // Carteira -> Carteira
        if (targetId) {
            // Troca (Swap)
            m.assentos[sourceCoord] = targetId;
            m.assentos[targetCoord] = sourceId;
        } else {
            // Move (Livre)
            delete m.assentos[sourceCoord];
            m.assentos[targetCoord] = sourceId;
        }
    }

    // Atualiza histórico
    atualizarHistoricoMapa(m);

    // Salva
    if (currentUser && currentUser.schoolId) {
        await saveData('app_data', 'maps_school_' + currentUser.schoolId, { list: mapeamentos });
    } else {
        data.mapeamentos = mapeamentos;
        persistirDados();
    }
    renderMapeamento();
}

async function imprimirMapeamentoSala() {
    // 1. Get Data
    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    if (!turma) return alert('Turma não encontrada.');

    const sharedTurmaId = turma.masterId || turma.id;

    let mapeamentos = [];
    if (currentUser && currentUser.schoolId) {
        const key = 'maps_school_' + currentUser.schoolId;
        const doc = await getData('app_data', key);
        mapeamentos = (doc && doc.list) ? doc.list : [];
    } else {
        mapeamentos = data.mapeamentos || [];
    }

    const mapeamento = mapeamentos.find(m => m.id_turma == sharedTurmaId);
    if (!mapeamento) return alert('Nenhum mapeamento encontrado para esta turma.');

    const estudantes = (data.estudantes || []).filter(e => e.id_turma == turmaAtual && estudanteAtivo(e));

    // 2. Build HTML for printing
    let gridHtml = `<div style="display:grid; grid-template-columns: repeat(${mapeamento.colunas}, 1fr); gap:10px;">`;
    for (let r = 0; r < mapeamento.linhas; r++) {
        for (let c = 0; c < mapeamento.colunas; c++) {
            const key = `${r}-${c}`;
            const estudanteId = mapeamento.assentos[key];
            const estudante = estudantes.find(e => e.id == estudanteId);
            
            gridHtml += `
                <div style="border: 1px solid #333; padding: 5px; border-radius: 4px; text-align: center; min-height: 60px; display: flex; flex-direction: column; justify-content: center; page-break-inside: avoid;">
                    <div style="font-size: 10px; font-weight: ${estudante ? 'bold' : 'normal'}; color: ${estudante ? '#000' : '#aaa'};">
                        ${estudante ? estudante.nome_completo : '(Vazio)'}
                    </div>
                </div>
            `;
        }
    }
    gridHtml += '</div>';

    const printHtml = `
        <html>
        <head>
            <title>Mapeamento - ${turma.nome}</title>
            <style>
                @page { size: A4 landscape; margin: 1cm; }
                body { font-family: Arial, sans-serif; }
                h1 { text-align: center; margin-bottom: 20px; font-size: 18px; }
                .lousa { background: #333; color: white; padding: 8px; text-align: center; border-radius: 4px; margin-bottom: 20px; font-weight: bold; letter-spacing: 1px; }
            </style>
        </head>
        <body>
            <h1>Mapeamento da Sala - ${turma.nome}</h1>
            <div class="lousa">LOUSA (Frente)</div>
            ${gridHtml}
        </body>
        </html>
    `;

    // 3. Open print window
    const janela = window.open('', '', 'width=1123,height=794');
    janela.document.write(printHtml);
    janela.document.write('<script>window.print();</script>');
    janela.document.close();
}

async function ajustarMapeamento(acao) {
    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    if (!turma) return;
    const sharedTurmaId = turma.masterId || turma.id;

    let mapeamentos = [];
    if (currentUser && currentUser.schoolId) {
        const key = 'maps_school_' + currentUser.schoolId;
        const doc = await getData('app_data', key);
        mapeamentos = (doc && doc.list) ? doc.list : [];
    } else {
        mapeamentos = data.mapeamentos || [];
    }

    const m = mapeamentos.find(x => x.id_turma == sharedTurmaId);
    if (!m) return;
    
    if (acao === 'addLinha') m.linhas++;
    if (acao === 'remLinha' && m.linhas > 1) m.linhas--;
    if (acao === 'addCol') m.colunas++;
    if (acao === 'remCol' && m.colunas > 1) m.colunas--;
    
    // Atualiza histórico
    atualizarHistoricoMapa(m);

    if (currentUser && currentUser.schoolId) {
        await saveData('app_data', 'maps_school_' + currentUser.schoolId, { list: mapeamentos });
    } else {
        data.mapeamentos = mapeamentos;
        persistirDados();
    }
    renderMapeamento();
}

async function atribuirLugarMapeamento(coord, idEstudante) {
    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    if (!turma) return;
    const sharedTurmaId = turma.masterId || turma.id;

    let mapeamentos = [];
    if (currentUser && currentUser.schoolId) {
        const key = 'maps_school_' + currentUser.schoolId;
        const doc = await getData('app_data', key);
        mapeamentos = (doc && doc.list) ? doc.list : [];
    } else {
        mapeamentos = data.mapeamentos || [];
    }

    const m = mapeamentos.find(x => x.id_turma == sharedTurmaId);
    if (!m) return;
    
    const novoId = idEstudante ? Number(idEstudante) : null;
    
    // Verifica se o estudante já está em outro lugar
    let coordAntiga = null;
    if (novoId) {
        for (const [key, val] of Object.entries(m.assentos)) {
            if (val == novoId && key !== coord) {
                coordAntiga = key;
                break;
            }
        }
    }
    
    const ocupanteAtual = m.assentos[coord];
    
    if (coordAntiga) {
        // Estudante já sentado em outro lugar
        if (ocupanteAtual) {
            // Troca (Swap)
            if (confirm('Este estudante já está sentado em outro lugar. Deseja trocar os dois de lugar?')) {
                m.assentos[coordAntiga] = ocupanteAtual;
                m.assentos[coord] = novoId;
            } else {
                renderMapeamento(); // Reverte visualmente
                return;
            }
        } else {
            // Move
            if (confirm('Mover estudante para este novo lugar?')) {
                delete m.assentos[coordAntiga];
                m.assentos[coord] = novoId;
            } else {
                renderMapeamento(); // Reverte
                return;
            }
        }
    } else {
        // Apenas atribui (sobrescreve se tiver alguém)
        if (novoId) {
            m.assentos[coord] = novoId;
        } else {
            delete m.assentos[coord];
        }
    }
    
    // Atualiza histórico
    atualizarHistoricoMapa(m);

    if (currentUser && currentUser.schoolId) {
        await saveData('app_data', 'maps_school_' + currentUser.schoolId, { list: mapeamentos });
    } else {
        data.mapeamentos = mapeamentos;
        persistirDados();
    }
    renderMapeamento();
}

async function resetarMapeamento() {
    if (!confirm('Isso apagará todo o layout e as posições. Continuar?')) return;

    const turma = (data.turmas || []).find(t => t.id == turmaAtual);
    if (!turma) return;
    const sharedTurmaId = turma.masterId || turma.id;

    let mapeamentos = [];
    if (currentUser && currentUser.schoolId) {
        const key = 'maps_school_' + currentUser.schoolId;
        const doc = await getData('app_data', key);
        mapeamentos = (doc && doc.list) ? doc.list : [];
    } else {
        mapeamentos = data.mapeamentos || [];
    }

    mapeamentos = mapeamentos.filter(m => m.id_turma != sharedTurmaId);
    // Nota: Ao resetar (excluir), o histórico também é perdido pois faz parte do objeto do mapa.
    // Se quiser manter o histórico mesmo resetando o layout, precisaria salvar o histórico separado ou recriar o objeto mapa vazio mantendo o histórico.
    // Neste caso, o reset apaga tudo conforme o alerta.
    
    if (currentUser && currentUser.schoolId) {
        await saveData('app_data', 'maps_school_' + currentUser.schoolId, { list: mapeamentos });
    } else {
        data.mapeamentos = mapeamentos;
        persistirDados();
    }
    renderMapeamento();
}

// Função auxiliar para agrupar histórico de alterações no mapa
function atualizarHistoricoMapa(m) {
    if (!m.historico) m.historico = [];
    
    const now = Date.now();
    const TEMPO_AULA_MS = 50 * 60 * 1000; // 50 minutos
    const autor = currentUser.nome;
    
    // Pega o último registro (assumindo ordem cronológica de inserção)
    const last = m.historico.length > 0 ? m.historico[m.historico.length - 1] : null;

    // Verifica se é o mesmo autor e se está dentro do intervalo de tempo
    if (last && last.autor === autor && (now - last.timestamp) < TEMPO_AULA_MS) {
        // Agrupa: atualiza o timestamp para o momento atual e incrementa contador
        last.timestamp = now;
        last.qtd = (last.qtd || 1) + 1;
    } else {
        // Novo registro
        m.historico.push({
            autor: autor,
            timestamp: now,
            qtd: 1
        });
    }
}

// --- GRADE HORÁRIA (PROFESSOR) ---
async function renderGradeHorariaProfessor() {
    const container = document.getElementById('containerGradeHoraria');
    container.innerHTML = '<p>Carregando grade da escola...</p>';

    // 1. Buscar a Grade configurada pelo Gestor (Dados da Escola)
    let gradeEscola = [];
    let tiposFixos = [];
    
    // Debug: Ajuda a verificar se o usuário está vinculado à escola correta
    console.log(`[Grade] Renderizando para: ${currentUser.email} | Escola ID: ${currentUser.schoolId}`);

    if (currentUser && currentUser.schoolId) {
        const key = 'app_data_school_' + currentUser.schoolId + '_gestor';
        const gestorData = await getData('app_data', key);
        
        if (gestorData && gestorData.gradeHoraria) {
            gradeEscola = gestorData.gradeHoraria;
            tiposFixos = gestorData.tiposHorarioFixo || [];
            console.log(`[Grade] Encontrados ${gradeEscola.length} blocos de horário.`);
        } else {
            console.warn(`[Grade] Nenhum dado encontrado na chave: ${key}`);
        }
    }

    if (gradeEscola.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <p>A gestão ainda não configurou a grade de horários.</p>
                <p style="font-size:12px; color:#5f6b7f;">Verifique se sua conta está vinculada à escola correta (ID: ${currentUser ? currentUser.schoolId : 'N/A'}).</p>
            </div>`;
        return;
    }

    // 2. Renderizar a Grade
    const dias = {1: 'Segunda', 2: 'Terça', 3: 'Quarta', 4: 'Quinta', 5: 'Sexta'};
    const turmas = turmasDoAnoAtivo();
    const minhasAulas = data.horariosAulas || []; // Onde salvamos as escolhas do professor
    const isAeeMode = currentViewMode === 'aee';

    let html = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
            <p style="color:#5f6b7f; font-size:14px; margin:0;">Configure sua disponibilidade semanal.</p>
        </div>
        <div class="grid" style="grid-template-columns: repeat(5, 1fr); gap: 15px; align-items: start;">
    `;

    for (let d = 1; d <= 5; d++) {
        const blocosDia = gradeEscola.filter(g => g.diaSemana == d).sort((a,b) => a.inicio.localeCompare(b.inicio));
        
        html += `<div style="background:white; border-radius:8px; box-shadow:0 1px 3px rgba(0,0,0,0.05); border:1px solid #e3e8ef; overflow:hidden;">
            <div style="background:#f6f8fb; padding:8px 0; text-align:center; font-weight:bold; color:#1c2536; font-size:14px; border-bottom:1px solid #eef2f7;">${dias[d]}</div>
            <div style="padding:10px;">
            ${blocosDia.map(bloco => {
                const aulaSalva = minhasAulas.find(a => a.id_bloco == bloco.id);
                const labelDisplay = bloco.label || '';
                
                // VERIFICAÇÃO DE BLOCO FIXO (GESTOR)
                if (bloco.tipo && bloco.tipo !== '') {
                    // Tenta achar no dinâmico, senão usa hardcoded
                    let label = bloco.tipo.toUpperCase();
                    const tipoObj = tiposFixos.find(t => t.id === bloco.tipo);
                    if (tipoObj) label = tipoObj.nome;
                    else if ({
                        'tutoria': '🎓 Tutoria', 'almoco': '🍽️ Almoço', 'cafe': '☕ Café',
                        'atpca': '📚 ATPCA', 'apcg': '📝 APCG', 'reuniao': '🤝 Reunião'
                    }[bloco.tipo]) label = { 'tutoria': '🎓 Tutoria', 'almoco': '🍽️ Almoço', 'cafe': '☕ Café', 'atpca': '📚 ATPCA', 'apcg': '📝 APCG', 'reuniao': '🤝 Reunião' }[bloco.tipo];
                    
                    return `
                        <div style="background:#eef2f7; padding:8px; margin-bottom:8px; border-radius:6px; border-left:3px solid #cdd5e1; opacity: 0.8;">
                            <div style="font-size:10px; color:#5f6b7f; margin-bottom:2px;">${bloco.inicio} - ${bloco.fim}</div>
                            <div style="font-size:12px; font-weight:bold; color:#3d4759;">🔒 ${label}</div>
                        </div>
                    `;
                }
                
                // --- LÓGICA ESPECÍFICA PARA AEE / PROJETO ---
                if (isAeeMode) {
                    const alunosIds = (aulaSalva && aulaSalva.aee_alunos) ? aulaSalva.aee_alunos : [];
                    const tipoAtual = aulaSalva ? aulaSalva.tipo : '';
                    const tutorados = data.tutorados || [];
                    const selecionados = tutorados.filter(t => alunosIds.includes(t.id.toString()) || alunosIds.includes(Number(t.id)));
                    const isSpecial = ['estudo', 'apcg', 'atpca', 'reuniao', 'almoco', 'cafe', 'ped_presenc', 'eletiva'].includes(tipoAtual);

                    let contentHtml = '';
                    
                    if (!isSpecial && selecionados.length > 0) {
                        contentHtml += `<div style="margin-bottom:5px;">`;
                        contentHtml += selecionados.map(aluno => `
                            <div style="font-size:11px; background:#e6fffa; color:#234e52; border:1px solid #b2f5ea; padding:2px 5px; border-radius:4px; margin-bottom:2px; display:flex; justify-content:space-between; align-items:center;">
                                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:85%;">${aluno.nome_estudante}</span>
                                <span style="cursor:pointer; font-weight:bold; color:#e53e3e;" onclick="removerAlunoAeeGrade('${bloco.id}', '${aluno.id}')">×</span>
                            </div>
                        `).join('');
                        contentHtml += `</div>`;
                    }

                    contentHtml += `<select style="width:100%; border:1px solid #e3e8ef; background:#fff; font-size:11px; color:#1c2536; border-radius:4px; padding:2px;" onchange="processarSelecaoAee('${bloco.id}', this.value); this.value='';">
                        <option value="">${isSpecial ? tipoAtual.toUpperCase() + ' (Alterar...)' : '+ Adicionar Estudante'}</option>
                        <optgroup label="Meus Alunos">
                            ${tutorados.map(t => `<option value="aluno_${t.id}">${t.nome_estudante}</option>`).join('')}
                        </optgroup>
                        <optgroup label="Outros">
                            <option value="almoco">Almoço</option>
                            <option value="reuniao">Reunião</option>
                            <option value="estudo">Estudo</option>
                            <option value="atpca">ATPCA</option>
                            <option value="apcg">APCG</option>
                            <option value="cafe">Café</option>
                        </optgroup>
                    </select>`;

                    if (tipoAtual === 'estudo' || tipoAtual === 'reuniao') {
                        const descricao = aulaSalva.tema || '';
                        contentHtml += `<input type="text" placeholder="Detalhes..." value="${descricao}" style="width:100%; margin-top:4px; font-size:11px; padding:2px 0; border:none; border-bottom:1px solid #e3e8ef; background:transparent; outline:none;" onblur="salvarDescricaoAula('${bloco.id}', this.value)">`;
                    }

                    return `<div style="background: #fff; padding:8px; margin-bottom:8px; border-radius:6px; border-left: 3px solid ${selecionados.length > 0 ? '#38a169' : (isSpecial ? '#3182ce' : 'transparent')}; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;"><div style="font-size:10px; color:#7a869a; font-weight:600;">${bloco.inicio} - ${bloco.fim}</div>${labelDisplay ? `<div style="font-size:10px; font-weight:bold; color:#3d4759; background:#eef2f7; padding:1px 4px; border-radius:3px;">${labelDisplay}</div>` : ''}</div>
                        ${contentHtml}
                    </div>`;
                }

                // Determina o valor selecionado (ID da turma ou tipo especial)
                let valorSelecionado = '';

                if (aulaSalva) {
                    valorSelecionado = (['tutoria', 'estudo', 'apcg', 'atpca', 'reuniao', 'almoco', 'cafe', 'ped_presenc', 'eletiva'].includes(aulaSalva.tipo)) ? aulaSalva.tipo : aulaSalva.id_turma;
                }
                const descricao = (aulaSalva && (aulaSalva.tipo === 'estudo' || aulaSalva.tipo === 'reuniao')) ? (aulaSalva.tema || '') : '';

                // Estilo dinâmico baseado na seleção
                let borderLeftColor = 'transparent';
                let bgStyle = 'background: #fff;';
                if (valorSelecionado) {
                    borderLeftColor = '#2563c9'; // Azul se tiver algo selecionado
                    bgStyle = 'background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,0.05);';
                } else {
                    bgStyle = 'background: #fff; border: 1px dashed #e3e8ef;';
                }

                return `
                    <div style="${bgStyle} padding:8px; margin-bottom:8px; border-radius:6px; border-left: 3px solid ${borderLeftColor}; transition: all 0.2s;">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
                            <div style="font-size:10px; color:#7a869a; font-weight:600;">${bloco.inicio} - ${bloco.fim}</div>
                            ${labelDisplay ? `<div style="font-size:10px; font-weight:bold; color:#3d4759; background:#eef2f7; padding:1px 4px; border-radius:3px;">${labelDisplay}</div>` : ''}
                        </div>
                        
                        <select style="width:100%; border:none; background:transparent; font-size:12px; color:#1c2536; font-weight:600; cursor:pointer; outline:none; padding:0;" onchange="salvarAulaGrade('${bloco.id}', this.value)">
                            <option value="" style="color:#7a869a;">-- Selecionar --</option>
                            <optgroup label="Turmas">
                                ${turmas.map(t => `<option value="${t.id}" ${t.id == valorSelecionado ? 'selected' : ''}>${t.nome} - ${t.disciplina || ''}</option>`).join('')}
                            </optgroup>
                            <optgroup label="Outros">
                                <option value="tutoria" ${valorSelecionado === 'tutoria' ? 'selected' : ''}>Tutoria</option>
                                <option value="estudo" ${valorSelecionado === 'estudo' ? 'selected' : ''}>Estudo</option>
                                <option value="apcg" ${valorSelecionado === 'apcg' ? 'selected' : ''}>APCG</option>
                                <option value="atpca" ${valorSelecionado === 'atpca' ? 'selected' : ''}>ATPCA</option>
                                <option value="reuniao" ${valorSelecionado === 'reuniao' ? 'selected' : ''}>Reunião</option>
                                <option value="almoco" ${valorSelecionado === 'almoco' ? 'selected' : ''}>Almoço</option>
                                <option value="cafe" ${valorSelecionado === 'cafe' ? 'selected' : ''}>Café</option>
                                <option value="ped_presenc" ${valorSelecionado === 'ped_presenc' ? 'selected' : ''}>Ped. Presenç</option>
                                <option value="eletiva" ${valorSelecionado === 'eletiva' ? 'selected' : ''}>Eletiva</option>
                            </optgroup>
                        </select>
                        ${(valorSelecionado === 'estudo' || valorSelecionado === 'reuniao') ? `
                            <input type="text" placeholder="${valorSelecionado === 'estudo' ? 'Tema do estudo...' : 'Descrição da reunião...'}" value="${descricao}" 
                                style="width:100%; margin-top:4px; font-size:11px; padding:2px 0; border:none; border-bottom:1px solid #e3e8ef; background:transparent; outline:none;"
                                onblur="salvarDescricaoAula('${bloco.id}', this.value)">
                        ` : ''}
                    </div>
                `;
            }).join('')}
            </div>
        </div>`;
    }
    html += '</div>';
    container.innerHTML = html;
}

function processarSelecaoAee(blocoId, valor) {
    if (!valor) return;
    if (valor.startsWith('aluno_')) {
        const alunoId = valor.replace('aluno_', '');
        adicionarAlunoAeeGrade(blocoId, alunoId);
    } else {
        salvarAulaGrade(blocoId, valor);
    }
}

async function adicionarAlunoAeeGrade(blocoId, alunoId) {
    if (!data.horariosAulas) data.horariosAulas = [];
    let aula = data.horariosAulas.find(a => a.id_bloco == blocoId);
    
    if (!aula) {
        aula = {
            id: novoId(),
            id_bloco: Number(blocoId),
            tipo: 'atendimento_aee',
            aee_alunos: []
        };
        data.horariosAulas.push(aula);
    } else {
        if (aula.tipo !== 'atendimento_aee') {
            aula.tipo = 'atendimento_aee';
            aula.aee_alunos = [];
            aula.id_turma = null;
            aula.tema = '';
        }
    }
    if (!aula.aee_alunos) aula.aee_alunos = [];
    if (!aula.aee_alunos.includes(alunoId)) {
        aula.aee_alunos.push(alunoId);
        persistirDados();
        renderGradeHorariaProfessor();
        
        // Atualiza mapa compartilhado da escola
        await atualizarMapaAeeCompartilhado('add', { alunoId, blocoId, profNome: currentUser.nome, profId: currentUser.id });
    }
}

async function removerAlunoAeeGrade(blocoId, alunoId) {
    const aula = data.horariosAulas.find(a => a.id_bloco == blocoId);
    if (aula && aula.aee_alunos) {
        aula.aee_alunos = aula.aee_alunos.filter(id => id != alunoId);
        persistirDados();
        renderGradeHorariaProfessor();
        
        // Remove do mapa compartilhado
        await atualizarMapaAeeCompartilhado('remove', { alunoId, blocoId, profNome: currentUser.nome, profId: currentUser.id });
    }
}

function salvarAulaGrade(blocoId, valor) {
    if (!data.horariosAulas) data.horariosAulas = [];
    
    // Remove registro anterior desse bloco (comparação solta para string/number)
    data.horariosAulas = data.horariosAulas.filter(a => a.id_bloco != blocoId);
    
    if (valor) {
        const novo = {
            id: novoId(),
            id_bloco: Number(blocoId), // Garante formato numérico
            tipo: 'aula', // default
            id_turma: null,
            tema: ''
        };

        if (['tutoria', 'estudo', 'apcg', 'atpca', 'reuniao', 'almoco', 'cafe', 'ped_presenc', 'eletiva'].includes(valor)) {
            novo.tipo = valor;
        } else {
            novo.tipo = 'aula';
            novo.id_turma = valor;
        }
        data.horariosAulas.push(novo);
    }
    persistirDados();
    renderGradeHorariaProfessor(); // Re-renderiza para mostrar/esconder o campo de tema
}

function salvarDescricaoAula(blocoId, texto) {
    // Comparação solta (==) para garantir compatibilidade string/number
    const aula = (data.horariosAulas || []).find(a => a.id_bloco == blocoId);
    if (aula && (aula.tipo === 'estudo' || aula.tipo === 'reuniao')) {
        aula.tema = texto;
        persistirDados();
    }
}

// Helper para atualizar o mapa compartilhado de AEE (Visível para todos)
async function atualizarMapaAeeCompartilhado(acao, { alunoId, blocoId, profNome, profId }) {
    if (!currentUser.schoolId) return;
    
    const keyMap = 'app_data_school_' + currentUser.schoolId + '_aee_map';
    let mapData = await getData('app_data', keyMap);
    if (!mapData) mapData = { entries: [] };
    
    // Busca detalhes do bloco (Dia/Hora)
    let grade = await getGradeEscola();
    const bloco = grade.find(b => b.id == blocoId);
    
    if (!bloco) return;
    
    if (acao === 'add') {
        // Remove duplicatas preventivamente
        mapData.entries = mapData.entries.filter(e => !(e.alunoId == alunoId && e.diaSemana == bloco.diaSemana && e.inicio == bloco.inicio && e.profId == profId));
        
        mapData.entries.push({
            alunoId: Number(alunoId),
            diaSemana: Number(bloco.diaSemana),
            inicio: bloco.inicio,
            fim: bloco.fim,
            profNome: profNome,
            profId: profId
        });
    } else if (acao === 'remove') {
        mapData.entries = mapData.entries.filter(e => !(e.alunoId == alunoId && e.diaSemana == bloco.diaSemana && e.inicio == bloco.inicio && e.profId == profId));
    }
    
    await saveData('app_data', keyMap, mapData);
}

async function renderRegistrosProfessor() {
    // Garante que o container da tela existe
    if (!document.getElementById('registrosProfessor')) {
        const div = document.createElement('div');
        div.id = 'registrosProfessor';
        div.className = 'screen';
        document.querySelector('#appContainer .container').appendChild(div);
    }

    const screen = document.getElementById('registrosProfessor');
    // A tela é criada sob demanda, então o showScreen que disparou este render pode ter rodado
    // antes dela existir (não conseguindo marcá-la como ativa). Mesmo tratamento da Biblioteca.
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    screen.classList.add('active');
    screen.innerHTML = '<div class="card"><p>Carregando registros da gestão...</p></div>';

    let registros = [];
    let estudantes = [];
    let turmas = [];

    // Busca dados da escola (Gestor). Os registros e os estudantes são campo pessoal
    // e não estão mais no documento em claro da gestão: chegam pela lista publicada
    // da escola (ver obterDadosGestor). Ler o documento direto, como antes, devolvia
    // sempre "Nenhum registro vigente" para o professor.
    let leuDaGestao = false;
    if (currentUser && currentUser.schoolId) {
        const gestorData = await obterDadosGestor({ forcar: true });
        if (gestorData) {
            turmas = gestorData.turmas || [];
            if (Array.isArray(gestorData.registrosAdministrativos) && Array.isArray(gestorData.estudantes)) {
                registros = gestorData.registrosAdministrativos;
                estudantes = gestorData.estudantes;
                leuDaGestao = true;
                // Mesma cópia que o Início e a turma fazem: é ela que as telas de chamada leem.
                const enriquecidos = enriquecerRegistrosComNome(registros, estudantes);
                if (JSON.stringify(data.registrosAdministrativos || []) !== JSON.stringify(enriquecidos)) {
                    data.registrosAdministrativos = enriquecidos;
                    persistirDados();
                }
            }
        }
    }
    // Sem rede ou sem a lista da escola: mostra a última cópia que chegou ao aparelho.
    if (!leuDaGestao) {
        registros = data.registrosAdministrativos || []; estudantes = data.estudantes || [];
        // As turmas do professor apontam para a da escola em masterId; com elas o agrupamento
        // por turma continua funcionando sem a lista da escola (antes tudo caía em "?").
        turmas = (data.turmas || []).map(t => ({ id: t.masterId != null && t.masterId !== '' ? t.masterId : t.id, nome: t.nome }));
    }

    const today = new Date();
    today.setHours(0,0,0,0);

    // Filtra e processa
    let lista = registros.map(r => {
        if (r.arquivado) return null; // Arquivados pela gestão não aparecem aqui (só no Arquivo Histórico do gestor)
        const achado = estudantes.find(e => e.id == r.estudanteId) || (data.estudantes || []).find(e => e.id == r.estudanteId);
        // Só estudante ATIVO: transferido/remanejado/abandono, ou quem nem está mais na lista,
        // some daqui (como já some na gestão). Vale para os lançados à mão pela gestão também.
        if (!achado || !statusEhAtivo(achado.status)) return null;
        const est = achado || { nome_completo: r.nomeEstudante || 'Desconhecido' };
        const turma = turmas.find(t => t.id == r.turmaId) || { nome: '?' };

        let cor = '#22c55e'; // Verde (Observação/Outros)

        if (r.tipo === 'Atestado') {
            const parts = r.data.split('-');
            const dataInicio = new Date(parts[0], parts[1]-1, parts[2]);
            const dataFim = new Date(dataInicio);
            dataFim.setDate(dataFim.getDate() + (parseInt(r.dias) || 1) - 1);
            
            if (today > dataFim) return null; // Oculta vencidos
            cor = '#2563c9'; // Azul
        } else if (r.tipo === 'Faltoso') {
            cor = '#ef4444'; // Vermelho
        }

        return { ...r, estudanteNome: est.nome_completo, turmaNome: turma.nome, cor };
    }).filter(item => item !== null);

    // Agrupa por Turma
    const grupos = {};
    lista.forEach(item => {
        if (!grupos[item.turmaNome]) grupos[item.turmaNome] = [];
        grupos[item.turmaNome].push(item);
    });
    // Dentro de cada turma, em ordem alfabética do estudante.
    Object.values(grupos).forEach(g => g.sort((a, b) => compararNomes(a.estudanteNome, b.estudanteNome)));
    const turmasOrdenadas = Object.keys(grupos).sort(compararNomes);

    const html = `
        <div class="card">
            <h2>📂 Registros da Gestão (Faltas/Atestados)</h2>
            <div style="margin-top: 20px;">
                ${lista.length > 0 ? `
                    ${turmasOrdenadas.map(turmaNome => `
                        <h3 style="margin-top: 20px; border-bottom: 2px solid #e3e8ef; padding-bottom: 5px; color: #1c2536;">${turmaNome}</h3>
                        <table>
                            <thead>
                                <tr>
                                    <th>Tipo</th>
                                    <th>Estudante</th>
                                    <th>Data/Detalhes</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${grupos[turmaNome].map(r => `
                                    <tr>
                                        <td style="color: ${r.cor}; font-weight: bold;">${rotuloTipoRegistro(r)}</td>
                                        <td>${r.estudanteNome}</td>
                                        <td>${formatDate(r.data)} ${r.tipo === 'Atestado' ? `(${r.dias} dias)` : ''} ${r.descricao ? `<br><small>${r.descricao}</small>` : ''}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    `).join('')}
                ` : '<p class="empty-state">Nenhum registro vigente encontrado.</p>'}
            </div>
        </div>
    `;
    screen.innerHTML = html;
}

// --- PAINEL AEE GERAL ---
async function renderAeeVisaoGeral() {
    // Cria a tela se ela não existir dinamicamente
    if (!document.getElementById('aeeVisaoGeral')) {
        const div = document.createElement('div');
        div.id = 'aeeVisaoGeral';
        div.className = 'screen';
        // Encontra o container principal para injetar a nova tela
        const mainContainer = document.querySelector('#appContainer .container') || document.getElementById('appContainer');
        mainContainer.appendChild(div);
    }
    const container = document.getElementById('aeeVisaoGeral');
    // A tela é criada sob demanda, então o showScreen que disparou este render pode ter rodado
    // antes dela existir (não conseguindo marcá-la como ativa). Mesmo tratamento da Biblioteca.
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    container.classList.add('active');
    container.innerHTML = '<div class="card"><p>Carregando dados do perfil AEE...</p></div>';

    if (!currentUser.schoolId) {
        container.innerHTML = '<div class="card"><p class="empty-state" style="color:red;">Erro: Usuário não vinculado a uma escola.</p></div>';
        return;
    }

    // Força uma atualização das flags globais para garantir que o marcador apareça nesta lista também
    await mergeAeeFlagsGlobais();

    try {
        // 1. Fetch AEE data
        const schoolId = currentUser.schoolId;
        const aeeKey = `app_data_school_${schoolId}_aee`;
        const aeeData = await getData('app_data', aeeKey);

        const tutorados = (aeeData && aeeData.tutorados) ? aeeData.tutorados : [];

        // Group by 'turma'
        const porTurma = {};
        tutorados.forEach(t => {
            if (!porTurma[t.turma]) porTurma[t.turma] = [];
            porTurma[t.turma].push(t);
        });
        const turmasOrdenadas = Object.keys(porTurma).sort();

        let htmlTutoradosList = '';
        if (turmasOrdenadas.length > 0) {
            turmasOrdenadas.forEach(turma => {
                porTurma[turma].sort((a, b) => a.nome_estudante.localeCompare(b.nome_estudante));
                htmlTutoradosList += `<h4 style="margin-top:15px; margin-bottom:5px; color:#1b4488; border-bottom:1px solid #e3e8ef;">${turma}</h4>`;
                htmlTutoradosList += `<table style="margin-top:0;"><tbody>`;
                htmlTutoradosList += porTurma[turma].map(t => `
                        <tr>
                            <td>${getAeePrefix(t)}<a href="#" onclick="abrirFichaAeeReadOnly(${t.id})">${t.nome_estudante}</a></td>
                        </tr>
                `).join('');
                htmlTutoradosList += `</tbody></table>`;
            });
        } else {
            htmlTutoradosList = '<p class="empty-state">Nenhum estudante no perfil AEE.</p>';
        }
        
        // Store data for the modal/details view
        container.dataset.aeeTutorados = JSON.stringify(tutorados);

        const html = `
            <div class="card">
                <h2>🌟 Painel AEE (Visualização)</h2>
                <p style="color:#5f6b7f; font-size:14px;">Visualização da lista de estudantes acompanhados pelo AEE.</p>
            </div>
            <div class="card" style="margin-top:20px;">
                ${htmlTutoradosList}
            </div>
        `;
        container.innerHTML = html;

    } catch (error) {
        console.error("Erro ao renderizar Painel AEE:", error);
        container.innerHTML = `<div class="card"><p class="empty-state" style="color:red;">Erro ao carregar dados: ${error.message}</p></div>`;
    }
}

// Monta o bloco "Anexo IV - PEI" (lista de PEIs já gerados pra esse estudante, um por Disciplina +
// Bimestre - ver ia_estagiario.js: salvarAnexoIVSchoolWide) reaproveitado tanto pela ficha só-leitura
// do Painel AEE (abrirFichaAeeReadOnly) quanto pela ficha editável (abrirFichaTutorado, Modo AEE/Projeto).
// permitirExcluir mostra o botão de excluir só na ficha editável - o Painel AEE compartilhado é
// só-leitura pra Gestor/equipe (ver abrirFichaAeeReadOnly), excluir não deve estar disponível ali.
function renderAnexosIVHtml(t, permitirExcluir) {
    const anexosIV = Array.isArray(t.anexosIV) ? t.anexosIV : [];
    if (anexosIV.length === 0) {
        return `
            <div style="margin-top:20px;">
                <label style="font-weight:bold; display:block; margin-bottom:5px; color:#1b4488;">Anexo IV - PEI</label>
                <p style="margin:0; font-size:13px; color:#5f6b7f; background:#f6f8fb; padding:15px; border-radius:6px; border:1px solid #e3e8ef;">Nenhum Anexo IV - PEI gerado ainda para este estudante. Gere pelo "✨ Estagiário" (Modo Professor ou AEE).</p>
            </div>
        `;
    }
    const itensHtml = anexosIV.map(a => `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:10px 0; border-bottom:1px dashed #cdd5e1;">
            <div>
                <strong>${a.dadosBasicos.disciplina}</strong>
                <span style="font-size:12px; color:#5f6b7f;"> — ${a.dadosBasicos.bimestre ? a.dadosBasicos.bimestre + 'º Bimestre' : 'Bimestre não informado'} — Prof. AEE: ${a.dadosBasicos.nomeProfAee || 'não informado'}</span>
            </div>
            <div style="display:flex; align-items:center; gap:10px;">
                <span style="font-size:12px; color:#5f6b7f;">Atualizado em ${formatDate(a.atualizadoEm)}</span>
                <button class="btn btn-sm btn-secondary" style="padding:2px 8px; font-size:12px;" onclick="reimprimirAnexoIVSalvo(${t.id}, ${a.id}, 'pdf')">📄 PDF</button>
                <button class="btn btn-sm btn-info" style="padding:2px 8px; font-size:12px;" onclick="reimprimirAnexoIVSalvo(${t.id}, ${a.id})">🖨️ Reimprimir</button>
                ${permitirExcluir ? `<button class="btn btn-sm btn-danger" style="padding:2px 8px; font-size:12px;" onclick="excluirAnexoIVSalvo(${t.id}, ${a.id})">🗑️ Excluir</button>` : ''}
            </div>
        </div>
    `).join('');
    return `
        <div style="margin-top:20px;">
            <label style="font-weight:bold; display:block; margin-bottom:5px; color:#1b4488;">Anexo IV - PEI</label>
            <div style="background: #f6f8fb; padding: 15px; border-radius: 6px; border: 1px solid #e3e8ef;">
                ${itensHtml}
            </div>
        </div>
    `;
}

async function abrirFichaAeeReadOnly(tutoradoId) {
    const container = document.getElementById('aeeVisaoGeral');
    const tutorados = JSON.parse(container.dataset.aeeTutorados || '[]');
    const t = tutorados.find(x => x.id == tutoradoId);

    if (!t) {
        alert('Erro: Não foi possível encontrar os dados do estudante.');
        return;
    }

    const titleEl = document.getElementById('tutoradoFichaNome');
    titleEl.textContent = t.nome_estudante;
    titleEl.dataset.aeeReadOnlyId = tutoradoId; // Usado por atualizarFichaAeeReadOnlyAposSalvar para recarregar esta ficha após salvar o Anexo III-PAEE

    let actionContainer = document.getElementById('tutoradoAcoesContainer');
    if (!actionContainer) {
        actionContainer = document.createElement('div');
        actionContainer.id = 'tutoradoAcoesContainer';
        actionContainer.style.marginTop = '10px';
        titleEl.parentNode.insertBefore(actionContainer, titleEl.nextSibling);
    }
    actionContainer.innerHTML = ''; // No actions

    let infoContainer = document.getElementById('tutoradoInfoContainer');
    if (!infoContainer) {
        infoContainer = document.createElement('div');
        infoContainer.id = 'tutoradoInfoContainer';
        actionContainer.parentNode.insertBefore(infoContainer, actionContainer.nextSibling);
    }
    infoContainer.style.display = 'none';

    const agendamentosDiv = document.getElementById('tutoradoFichaAgendamentos');
    const historicoDiv = document.getElementById('tutoradoFichaHistorico');
    
    if (agendamentosDiv) {
        agendamentosDiv.style.display = 'none';
        if (agendamentosDiv.previousElementSibling && /^H[1-6]$/.test(agendamentosDiv.previousElementSibling.tagName)) {
            agendamentosDiv.previousElementSibling.style.display = 'none';
        };
    }
    if (historicoDiv) {
        historicoDiv.style.display = 'none';
        if (historicoDiv.previousElementSibling && /^H[1-6]$/.test(historicoDiv.previousElementSibling.tagName)) {
            historicoDiv.previousElementSibling.style.display = 'none';
        }
    }

    let aeeContainer = document.getElementById('aeeEstudanteContainer');
    if (!aeeContainer) {
        aeeContainer = document.createElement('div');
        aeeContainer.id = 'aeeEstudanteContainer';
        actionContainer.parentNode.insertBefore(aeeContainer, actionContainer.nextSibling);
    }
    aeeContainer.style.display = 'block';
    
    const isDiagnostico = t.aee_categoria_diagnostico || false;
    const isProjeto = t.aee_categoria_projeto || false;

    // Mesmo conteúdo estruturado do Anexo III - PAEE exibido em "Meus Alunos" (abrirFichaTutorado),
    // mantendo só o Reimprimir (não altera dados) e removendo tudo que edita (✏️ Editar, upload/
    // substituição de Word) - este painel é só-leitura pra Gestor/equipe; editar continua só em
    // "Meus Alunos" (Modo AEE do próprio professor).
    const anexoPaee = t.anexoPaee;
    const anexoPaeeHtml = anexoPaee ? (() => {
        const db = anexoPaee.dadosBasicos || {};
        const elegibilidadeLabels = (typeof ANEXO_PAEE_ELEGIBILIDADE !== 'undefined')
            ? ANEXO_PAEE_ELEGIBILIDADE.filter(o => (db.elegibilidade || []).includes(o.token)).map(o => o.label)
            : [];
        const apoiosLabels = (typeof ANEXO_PAEE_APOIOS !== 'undefined')
            ? ANEXO_PAEE_APOIOS.filter(o => (db.apoios || []).includes(o.token)).map(o => o.label)
            : [];
        const sexoLabel = db.sexo === 'F' ? 'Feminino' : (db.sexo === 'M' ? 'Masculino' : 'Não informado');
        const camposIaHtml = (typeof ANEXO_PAEE_CAMPOS_IA !== 'undefined')
            ? ANEXO_PAEE_CAMPOS_IA.map(c => `
                <div style="margin-top:12px;">
                    <label style="font-weight:bold; display:block; margin-bottom:4px; font-size:12px; color:#1b4488;">${c.label}</label>
                    <textarea readonly rows="3" style="width:100%; border:1px solid #cdd5e1; padding:8px; border-radius:4px; font-family:inherit; font-size:12px; background-color:white;">${(anexoPaee.dados || {})[c.key] || ''}</textarea>
                </div>
            `).join('')
            : '';

        return `
            <div style="margin-top:20px;">
                <label style="font-weight:bold; display:block; margin-bottom:5px; color:#1b4488;">Anexo III - PAEE</label>
                <div style="background:#f6f8fb; padding:15px; border-radius:6px; border:1px solid #e3e8ef;">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                        <span style="display:flex; gap:6px;">
                            <button class="btn btn-sm btn-secondary" onclick="reimprimirAnexoPaeeSalvo(${t.id}, 'pdf')">📄 PDF</button>
                            <button class="btn btn-sm btn-info" onclick="reimprimirAnexoPaeeSalvo(${t.id})">🖨️ Reimprimir</button>
                        </span>
                        <span style="font-size:12px; color:#2f855a;">✅ Salvo (atualizado em ${formatDate(anexoPaee.atualizadoEm)})</span>
                    </div>
                    <div style="margin-top:12px; display:grid; grid-template-columns: 1fr 1fr; gap:8px; font-size:12px;">
                        <div><strong>Nascimento:</strong> ${db.dataNascimento || 'Não informado'}</div>
                        <div><strong>Escolaridade:</strong> ${db.escolaridade || 'Não informado'}</div>
                        <div><strong>Turno:</strong> ${db.turno || 'Não informado'}</div>
                        <div><strong>Sexo:</strong> ${sexoLabel}</div>
                        <div><strong>Nível de Apoio:</strong> ${db.nivelApoio ? 'Nível ' + db.nivelApoio : 'Não informado'}</div>
                    </div>
                    <div style="margin-top:8px; font-size:12px;">
                        <strong>Elegibilidade:</strong> ${elegibilidadeLabels.join(', ') || 'Não informado'}<br>
                        <strong>Apoios/Recursos/Serviços:</strong> ${apoiosLabels.join(', ') || 'Nenhum'}
                    </div>
                    ${camposIaHtml}
                </div>
            </div>
        `;
    })() : `
        <div style="margin-top:20px;">
            <label style="font-weight:bold; display:block; margin-bottom:5px; color:#1b4488;">Anexo III - PAEE</label>
            <p style="margin:0; font-size:13px; color:#5f6b7f; background:#f6f8fb; padding:15px; border-radius:6px; border:1px solid #e3e8ef;">Nenhum Anexo III-PAEE gerado ainda para este estudante.</p>
        </div>
    `;

    aeeContainer.innerHTML = `
        <div style="margin-top:20px; margin-bottom: 20px; background: #f0fff4; padding: 10px; border: 1px solid #c6f6d5; border-radius: 5px;">
            <label style="font-weight:bold; display:block; margin-bottom:5px; font-size:14px; color:#276749;">Categoria:</label>
            <div style="display:flex; gap:20px;">
                <label style="cursor:default; display:flex; align-items:center; gap:5px;">
                    <input type="checkbox" disabled ${isDiagnostico ? 'checked' : ''}>
                    <span>Diagnóstico</span>
                </label>
                <label style="cursor:default; display:flex; align-items:center; gap:5px;">
                    <input type="checkbox" disabled ${isProjeto ? 'checked' : ''}>
                    <span>Projeto</span>
                </label>
            </div>
        </div>
        ${anexoPaeeHtml}
        ${renderAnexosIVHtml(t)}
    `;

    showScreen('tutoradoDetalhe');
}

// Acha um tutorado pelo id em qualquer um dos dois lugares onde a ficha AEE pode estar sendo vista:
// o objeto `data` global (ficha editável, "Meus Alunos" -> abrirFichaTutorado) ou o snapshot carregado
// pelo Painel AEE (container #aeeVisaoGeral -> abrirFichaAeeReadOnly). Os dois cobrem os pontos de
// entrada do Anexo III-PAEE hoje.
function encontrarTutoradoAeeEmQualquerContexto(tutoradoId) {
    if (typeof data !== 'undefined' && data && Array.isArray(data.tutorados)) {
        const tLocal = data.tutorados.find(x => x.id == tutoradoId);
        if (tLocal) return tLocal;
    }
    // Painel AEE e aba "Anexo IV - PEI" (tela Documentos) guardam a lista da escola que carregaram -
    // é por ela que o professor comum, que não mantém `data.tutorados`, reimprime um Anexo já salvo.
    const containers = ['aeeVisaoGeral', 'tabDocAnexoIV'];
    for (const id of containers) {
        const container = document.getElementById(id);
        if (!container || !container.dataset.aeeTutorados) continue;
        try {
            const achado = JSON.parse(container.dataset.aeeTutorados).find(x => x.id == tutoradoId);
            if (achado) return achado;
        } catch (e) { console.warn('[AEE] Lista de estudantes guardada em #' + id + ' ilegível:', e); }
    }
    return null;
}

// Mesma busca, mas lendo o documento AEE da escola quando nenhuma tela o carregou ainda - é o caso
// do Histórico da tela Documentos, aberto direto sem passar pela aba Anexo IV - PEI.
async function buscarTutoradoAeeParaReimprimir(tutoradoId) {
    const achado = encontrarTutoradoAeeEmQualquerContexto(tutoradoId);
    if (achado || !currentUser || !currentUser.schoolId) return achado;
    const aeeKey = `app_data_school_${currentUser.schoolId}_aee`;
    const aeeData = (typeof lerDocUsuario === 'function') ? await lerDocUsuario(aeeKey) : await getData('app_data', aeeKey);
    return ((aeeData && aeeData.tutorados) || []).find(x => x.id == tutoradoId) || null;
}

// Reimprime um Anexo III-PAEE já salvo (sem rodar IA de novo) - delega o preenchimento do template
// pra ia_estagiario.js.
// `modo` = 'pdf' baixa o arquivo em vez de abrir a impressão.
async function reimprimirAnexoPaeeSalvo(tutoradoId, modo) {
    const t = await buscarTutoradoAeeParaReimprimir(tutoradoId);
    if (!t || !t.anexoPaee) return alert('Anexo III-PAEE não encontrado para este estudante.');

    montarEImprimirAnexoPaee(t.anexoPaee.dadosBasicos, t.anexoPaee.dados, modo).catch(e => {
        console.error(e);
        alert((modo === 'pdf' ? 'Erro ao gerar o PDF: ' : 'Erro ao reimprimir o documento: ') + e.message);
    });
}

// Reabre a tela de revisão do Anexo III-PAEE (ia_estagiario.js: abrirModalRevisaoAnexoPaee) já
// preenchida com os dados salvos, pra editar sem precisar subir o Word de novo. Salvar por ali já
// atualiza o registro (exportarAnexoPaeeFinal chama salvarAnexoPaeeSchoolWide) e reimprime.
function editarAnexoPaeeSalvo(tutoradoId) {
    const t = encontrarTutoradoAeeEmQualquerContexto(tutoradoId);
    if (!t || !t.anexoPaee) return alert('Anexo III-PAEE não encontrado para este estudante.');
    abrirModalRevisaoAnexoPaee(t.anexoPaee.dadosBasicos, t.anexoPaee.dados, tutoradoId);
}

// Chamada por ia_estagiario.js (exportarAnexoPaeeFinal) depois de salvar um Anexo III-PAEE, pra manter
// o snapshot do Painel AEE (#aeeVisaoGeral) atualizado e, se a ficha desse estudante estiver aberta na
// tela (editável ou só-leitura), recarregá-la na hora - sem precisar recarregar a página.
function atualizarFichaAeeReadOnlyAposSalvar(tutoradoId, anexoPaee) {
    const container = document.getElementById('aeeVisaoGeral');
    if (container) {
        try {
            const tutorados = JSON.parse(container.dataset.aeeTutorados || '[]');
            const t = tutorados.find(x => x.id == tutoradoId);
            if (t) t.anexoPaee = anexoPaee;
            container.dataset.aeeTutorados = JSON.stringify(tutorados);
        } catch (e) {
            console.warn('Erro ao atualizar snapshot do Painel AEE:', e);
        }
    }

    const titleEl = document.getElementById('tutoradoFichaNome');
    const telaAberta = document.getElementById('tutoradoDetalhe') && document.getElementById('tutoradoDetalhe').classList.contains('active');
    if (titleEl && telaAberta && titleEl.dataset.aeeReadOnlyId == tutoradoId) {
        abrirFichaAeeReadOnly(tutoradoId);
    } else if (titleEl && telaAberta && titleEl.dataset.tutoradoId == tutoradoId) {
        abrirFichaTutorado(tutoradoId);
    } else {
        // Chamada a partir do botão rápido "Enviar Arquivo" em "Meus Alunos" (sem abrir a ficha) -
        // atualiza a lista pra refletir o ✅ de "já enviado" sem forçar navegação.
        const telaTutoriaAberta = document.getElementById('tutoria') && document.getElementById('tutoria').classList.contains('active');
        if (telaTutoriaAberta) renderTutoria();
    }
}

// Reimprime um Anexo IV-PEI já salvo (sem rodar IA de novo) - delega o preenchimento do template pra
// ia_estagiario.js. anexoIVId identifica qual Anexo IV (o estudante pode ter vários, um por
// Disciplina+Bimestre - ver ia_estagiario.js: salvarAnexoIVSchoolWide).
// `modo` = 'pdf' baixa o arquivo em vez de abrir a impressão.
async function reimprimirAnexoIVSalvo(tutoradoId, anexoIVId, modo) {
    const t = await buscarTutoradoAeeParaReimprimir(tutoradoId);
    const anexoIV = t && Array.isArray(t.anexosIV) ? t.anexosIV.find(a => a.id == anexoIVId) : null;
    if (!anexoIV) return alert('Anexo IV - PEI não encontrado para este estudante.');

    montarEImprimirAnexoIV(anexoIV.dadosBasicos, anexoIV.dados, modo).catch(e => {
        console.error(e);
        alert((modo === 'pdf' ? 'Erro ao gerar o PDF: ' : 'Erro ao reimprimir o documento: ') + e.message);
    });
}

// Apaga um Anexo IV - PEI salvo (ex: pra gerar de novo do zero) - só disponível na ficha editável
// "Meus Alunos" (renderAnexosIVHtml chamada com permitirExcluir=true), nunca no Painel AEE
// compartilhado (só-leitura pra Gestor/equipe). Delega a remoção pra ia_estagiario.js
// (excluirAnexoIVSchoolWide), que já mantém `data.tutorados` em memória sincronizado.
async function excluirAnexoIVSalvo(tutoradoId, anexoIVId) {
    if (!confirm('Tem certeza que deseja excluir este Anexo IV - PEI? Essa ação não pode ser desfeita.')) return;
    if (!currentUser || !currentUser.schoolId) return alert('Escola não identificada.');

    try {
        await excluirAnexoIVSchoolWide(currentUser.schoolId, tutoradoId, anexoIVId);
        abrirFichaTutorado(tutoradoId);
    } catch (e) {
        console.error(e);
        alert('Erro ao excluir o Anexo IV - PEI: ' + e.message);
    }
}

// Chamada por ia_estagiario.js (exportarAnexoIVFinal) depois de salvar um Anexo IV-PEI, pra manter o
// snapshot do Painel AEE (#aeeVisaoGeral) atualizado e, se a ficha desse estudante estiver aberta na
// tela (editável ou só-leitura), recarregá-la na hora - sem precisar recarregar a página. Mesmo padrão
// de atualizarFichaAeeReadOnlyAposSalvar, mas grava na lista `anexosIV` (upsert por id) em vez de um
// campo único, já que o PEI é por Disciplina+Bimestre.
function atualizarFichaAeeReadOnlyAposSalvarAnexoIV(tutoradoId, anexoIV) {
    const container = document.getElementById('aeeVisaoGeral');
    if (container) {
        try {
            const tutorados = JSON.parse(container.dataset.aeeTutorados || '[]');
            const t = tutorados.find(x => x.id == tutoradoId);
            if (t) {
                if (!Array.isArray(t.anexosIV)) t.anexosIV = [];
                const idx = t.anexosIV.findIndex(a => a.id == anexoIV.id);
                if (idx >= 0) t.anexosIV[idx] = anexoIV; else t.anexosIV.push(anexoIV);
            }
            container.dataset.aeeTutorados = JSON.stringify(tutorados);
        } catch (e) {
            console.warn('Erro ao atualizar snapshot do Painel AEE:', e);
        }
    }

    const titleEl = document.getElementById('tutoradoFichaNome');
    const telaAberta = document.getElementById('tutoradoDetalhe') && document.getElementById('tutoradoDetalhe').classList.contains('active');
    if (!titleEl || !telaAberta) return;

    if (titleEl.dataset.aeeReadOnlyId == tutoradoId) {
        abrirFichaAeeReadOnly(tutoradoId);
    } else if (titleEl.dataset.tutoradoId == tutoradoId) {
        abrirFichaTutorado(tutoradoId);
    }
}

// --- AVISOS MURAL (GESTOR) ---
function abrirModalNovoAviso() {
    const turmas = data.turmas || [];
    const container = document.getElementById('listaTurmasAviso');
    
    container.innerHTML = `
        <label style="font-weight:bold; margin-bottom:5px; display:block;">
            <input type="checkbox" onchange="toggleTodasTurmasAviso(this)"> Selecionar Todas
        </label>
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:5px; max-height:150px; overflow-y:auto; border:1px solid #e3e8ef; padding:5px;">
            ${turmas.map(t => `
                <label style="font-size:12px;">
                    <input type="checkbox" class="chk-turma-aviso" value="${t.id}"> ${t.nome}
                </label>
            `).join('')}
        </div>
    `;
    
    document.getElementById('textoNovoAviso').value = '';
    showModal('modalNovoAviso');
}

function toggleTodasTurmasAviso(source) {
    const checkboxes = document.querySelectorAll('.chk-turma-aviso');
    checkboxes.forEach(cb => cb.checked = source.checked);
}

function salvarAviso() {
    const texto = document.getElementById('textoNovoAviso').value;
    const checkboxes = document.querySelectorAll('.chk-turma-aviso:checked');
    const todasCheckbox = document.querySelector('input[onchange="toggleTodasTurmasAviso(this)"]');
    
    if (!texto) return alert('Digite o aviso.');
    if (checkboxes.length === 0) return alert('Selecione pelo menos uma turma.');

    const turmasAlvo = todasCheckbox.checked ? ['todas'] : Array.from(checkboxes).map(cb => cb.value);

    if (!data.avisosMural) data.avisosMural = [];
    data.avisosMural.push({
        id: Date.now(),
        texto,
        data: getTodayString(),
        turmasAlvo
    });

    persistirDados();
    closeModal('modalNovoAviso');
    renderDashboard(); // Atualiza o card no dashboard
}

function excluirAviso(id) {
    if(!confirm('Excluir este aviso?')) return;
    data.avisosMural = data.avisosMural.filter(a => a.id !== id);
    persistirDados();
    renderDashboard();
}

// --- FUNÇÕES DE BACKUP E RESTAURAÇÃO ---
function baixarBackupCompleto() {
    if (!data) return alert('Sem dados para baixar.');
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(data));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute("href", dataStr);
    downloadAnchorNode.setAttribute("download", "backup_sisprof_" + new Date().toISOString().slice(0,10) + ".json");
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
}

// [APOSENTADO] Este par de funções abria um seletor filtrado em `.json` e validava
// procurando `turmas`/`estudantes` na RAIZ do arquivo. O arquivo que a transição
// obriga o professor a guardar é o `.profsis`, que embrulha tudo em
// { formato, versao, dados }. Resultado: o arquivo não aparecia sequer na janela de
// escolha e, se forçado, era recusado como "backup inválido" — a pessoa era mandada
// guardar uma cópia de segurança que não tinha volta.
//
// Quem sabe ler os dois formatos é abrirSeletorArquivoProfsis/importarArquivoProfsis,
// em migracao.js. Mantemos o nome antigo apenas como atalho, para qualquer chamada
// remanescente continuar funcionando.
function abrirModalRestaurarBackup() {
    if (typeof abrirSeletorArquivoProfsis === 'function') return abrirSeletorArquivoProfsis();
    alert('O módulo de restauração não carregou. Recarregue a página.');
}

// Idem: baixar a cópia de segurança agora produz o formato .profsis, que é o que a
// restauração espera. Um arquivo que o próprio sistema não consegue reabrir não é
// cópia de segurança nenhuma.
function baixarBackupCompleto() {
    if (typeof exportarArquivoProfsis === 'function') return exportarArquivoProfsis();
    alert('O módulo de exportação não carregou. Recarregue a página.');
}

// --- PERSISTÊNCIA AUTOMÁTICA (LOCAL + FIREBASE) ---
async function persistirDados() {
    // [SEGURANÇA] Não salva se os dados estiverem nulos, vazios ou não carregados.
    if (!data || !window.dadosCarregados) {
        if (!window.dadosCarregados) {
            console.warn('⚠️ Salvamento na nuvem bloqueado: Dados iniciais não foram carregados corretamente. Seus dados estão salvos apenas neste dispositivo.');
        }
        return;
    }
    if (!currentUser) return;

    // Atualiza a lista de baixa frequência (<50% de presença no ano, descontando atestados) antes
    // de persistir, para os relatórios refletirem sempre o estado atual.
    if (currentViewMode !== 'gestor') {
        try { recalcularBaixaFrequencia(); } catch (e) { console.warn('Erro ao recalcular baixa frequência:', e); }
    }

    // [CORREÇÃO DEFINITIVA] Usa a chave correta baseada no modo (Professor vs Gestor) para evitar sobreescrever dados.
    const key = getStorageKey(currentUser);

    // Quem a gestão alterou desde a última gravação ganha a data da alteração. É o
    // que faz a versão nova vencer a cópia velha de outro aparelho (shared.js).
    if (currentViewMode === 'gestor' && typeof carimbarEstudantesAlterados === 'function') {
        carimbarEstudantesAlterados(data);
    }
    // Qualquer outro registro pessoal editado (nota, atividade, ocorrência...) também.
    if (typeof carimbarPessoalAlterado === 'function') carimbarPessoalAlterado(data);

    // A função saveData em core.js já lida com o salvamento no Firebase (se online) ou no LocalStorage (se offline) usando a chave correta.
    if (typeof salvarDadosUsuario === 'function') {
        try {
            // Grava a camada pessoal no aparelho e, quando permitido, a camada
            // que não identifica estudante na nuvem. Ver core.js.
            window._gravandoDados = (window._gravandoDados || 0) + 1;
            try { await salvarDadosUsuario(key, data); }
            finally {
                window._gravandoDados--;
                if (!window._gravandoDados && typeof processarSnapClaroPendente === 'function') processarSnapClaroPendente();
            }

            // [NOVO] Atualização automática do link compartilhado para Gestores
            if (currentViewMode === 'gestor' && typeof atualizarLinkCompartilhamentoGestor === 'function') {
                // Faz o update de forma silenciosa e sem aguardar (para não lentificar a UI)
                atualizarLinkCompartilhamentoGestor().catch(err => console.warn('Erro ao atualizar visão compartilhada:', err));
            }

            // Publica a lista no ambiente compartilhado da escola (listaescola.js).
            //
            // Sem isto, o que o gestor faz na lista — matrícula nova, transferência,
            // exclusão — não sai do aparelho dele: desde a adequação o documento em
            // claro não leva mais `estudantes`, e a camada pessoal de cada um é
            // cifrada com a chave DELE. Debounced: persistirDados roda a cada clique.
            if (typeof agendarPublicacaoListaEscola === 'function') {
                agendarPublicacaoListaEscola(data);
            }
            // E o caminho de volta: as ocorrências e as faltas do professor chegam à
            // gestão e aos colegas da escola pelo recorte cifrado dele (listaescola.js).
            if (typeof agendarPublicacaoContribuicao === 'function') {
                agendarPublicacaoContribuicao(data);
            }

            // [NOVO] Espelha as mudanças do professor no Google Agenda (se conectado). Debounced.
            if (currentViewMode !== 'gestor' && typeof gcalOnDataChanged === 'function') {
                gcalOnDataChanged();
            }
        } catch (e) {
            console.warn(`Erro ao sincronizar dados com Firebase no modo ${currentViewMode}:`, e);
        }
    }
}

// --- FUNÇÃO DE EMERGÊNCIA PARA RECUPERAR DADOS DO LOCALSTORAGE PARA O FIREBASE ---
async function restaurarBackupLocalParaNuvem() {
    const key = getStorageKey(currentUser);
    // A cópia deste aparelho mudou de lugar: era localStorage, agora é IndexedDB
    // (ver localdb.js). Ainda olhamos o localStorage para quem não abriu o sistema
    // desde a migração do espelho.
    let localData = null;
    try { if (typeof localGet === 'function') localData = await localGet(key); } catch (e) {}
    if (!localData) {
        try {
            const bruto = localStorage.getItem(key);
            if (bruto) localData = JSON.parse(bruto);
        } catch (e) {}
    }
    if (!localData) {
        return alert('Não há dados salvos neste aparelho para recuperar.');
    }

    try {
        const countTurmas = (localData.turmas || []).length;
        const countEstudantes = (localData.estudantes || []).length;

        if (confirm(`ENCONTRADO BACKUP LOCAL:\n\nTurmas: ${countTurmas}\nEstudantes: ${countEstudantes}\n\nDeseja SOBRESCREVER os dados da nuvem (Firebase) com estes dados locais? Isso corrigirá a perda de dados se este dispositivo tiver a versão correta.`)) {
            data = localData;
            window.dadosCarregados = true; // Força a permissão de salvamento
            await persistirDados(); 
            await persistirDados(); // Salva no Firebase e LocalStorage
            alert('✅ Dados restaurados e sincronizados com sucesso! A página será recarregada.');
            location.reload();
        }
    } catch (e) {
        alert('Erro ao ler dados locais: ' + e.message);
    }
}

// --- SISTEMA DE BACKUP NA NUVEM (DIÁRIO - HISTÓRICO DE 15 DIAS) ---

// Quantidade de dias de histórico mantidos. Guardamos 1 backup por dia,
// então isto equivale a uma janela de recuperação de 20 dias corridos.
// O Super Admin também usa este valor para varrer os slots de cada usuário.
const BACKUP_MAX_DIAS = 20;

// Data local no formato AAAA-MM-DD. Usada para garantir 1 backup por dia
// (usa o fuso do professor, não UTC, para o "dia" bater com o calendário dele).
function dataLocalISO(ts) {
    const d = ts ? new Date(ts) : new Date();
    const off = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - off).toISOString().slice(0, 10);
}

async function verificarBackupAutomatico() {
    if (!currentUser) return;
    const userId = currentUser.uid || currentUser.id;
    if (!userId) return;

    // [ADEQUAÇÃO SEDUC] Este backup carrega o `data` INTEIRO — estudantes, ocorrências
    // e os Anexos III/IV. Depois do corte ele só sobe CIFRADO (ver cripto.js): o
    // Firestore guarda um bloco ilegível, que a senha do professor ou a chave de
    // suporte abrem. Sem chave disponível, não sobe nada.
    if (typeof podeEnviarDadoPessoal === 'function' && !podeEnviarDadoPessoal()) {
        const chave = (typeof obterChaveBackup === 'function') ? await obterChaveBackup() : null;
        if (!chave) {
            // Isto era só um console.warn — e foi assim que uma conta passou a
            // transição inteira sem backup nenhum: os antigos tinham sido apagados
            // (é o que a adequação manda) e os novos nunca começavam, sem nada na
            // tela dizendo isso. A sessão restaurada não traz a chave: só o login
            // com senha traz. Então aqui pedimos a senha, uma vez.
            console.warn('Backup na nuvem adiado: a chave de cifra não está neste aparelho.');
            window.backupSemChave = true;
            mostrarBannerBackupSemChave();
            return;
        }
        // Com a chave em mãos, aproveita para cifrar os backups antigos que ficaram em
        // texto claro no banco. Eles NÃO são apagados: o histórico continua lá, agora
        // ilegível. Roda uma vez por sessão e é silencioso — se falhar, tenta de novo
        // amanhã e nada se perde.
        if (!window._backupsAntigosConvertidos && typeof converterBackupsEmClaro === 'function') {
            window._backupsAntigosConvertidos = true;
            try { await converterBackupsEmClaro(userId); }
            catch (e) { console.warn('[Backups] Conversão adiada:', e); }
        }
    }
    window.backupSemChave = false;

    try {
        const indexKey = `backup_index_${userId}`;
        let indexData = await getData('app_data', indexKey);

        if (!indexData) indexData = { slots: [], nextSlot: 1 };

        const backups = indexData.slots || [];

        // Backup DIÁRIO: se já existe um backup do dia de hoje, não faz outro.
        // Assim os 15 slots guardam 15 dias distintos (e não várias cópias do mesmo dia).
        const hoje = dataLocalISO();
        const jaTemBackupHoje = backups.some(b => (b.dateStr || dataLocalISO(b.timestamp)) === hoje);

        if (!jaTemBackupHoje) {
            console.log('Criando backup diário automático de segurança...');
            await criarBackupNuvem(true);
        }
    } catch (e) {
        console.warn('Erro na verificação de backup automático:', e);
    }
}

async function criarBackupNuvem(silent = false) {
    // [PROTEÇÃO CONTRA BACKUP VAZIO] Se os dados não foram carregados da nuvem (leitura
    // negada/erro), o que está em memória pode estar vazio. Fazer backup nesse estado
    // grava um backup VAZIO e ainda consome um slot bom do histórico de 15 dias.
    if (!window.dadosCarregados) {
        console.warn('Backup cancelado: dados não carregados da nuvem (evita gravar backup vazio).');
        if (!silent) alert('Backup cancelado: seus dados não foram carregados da nuvem.\n\nRecarregue a página e tente de novo — isso protege seu histórico de backups.');
        return;
    }

    // [PROTEÇÃO CONTRA BACKUP VAZIO, PARTE 2] A verificação acima só pergunta se a
    // NUVEM respondeu. Depois da transição o que importa é a cópia do aparelho, e um
    // `data` sem nada pessoal com censo dizendo o contrário significa que a leitura
    // local falhou. Gravar isso consome um slot bom do histórico e, um dia por vez,
    // esvazia os 20 — que é como um professor chega ao suporte sem backup nenhum.
    if (typeof censoPessoal === 'function' && typeof metaGet === 'function') {
        try {
            const chave = getStorageKey(currentUser);
            const anterior = await metaGet('censoLocal_' + chave);
            const agora = censoPessoal(data);
            if (anterior && anterior.total > 0 && agora.total === 0) {
                console.error('Backup cancelado: o aparelho registrava ' + anterior.total +
                              ' item(ns) e o que está carregado não tem nenhum.');
                if (!silent) alert('Backup CANCELADO para proteger seu histórico.\n\n' +
                    'Este aparelho registrava ' + anterior.total + ' item(ns) (chamadas, notas, ocorrências) ' +
                    'e o que está carregado agora não tem nenhum.\n\nGravar este backup apagaria um backup bom. ' +
                    'Recarregue a página; se continuar vazio, use "Importar do meu arquivo".');
                return;
            }
        } catch (e) { /* sem censo não dá para comparar: segue o fluxo normal */ }
    }

    if (!silent && !confirm(`Criar um novo backup na nuvem?\n\nO sistema guarda 1 backup por dia dos últimos ${BACKUP_MAX_DIAS} dias. O backup mais antigo é substituído automaticamente.`)) return;

    try {
        const userId = currentUser.uid || currentUser.id;
        const indexKey = `backup_index_${userId}`;
        let indexData = await getData('app_data', indexKey);

        if (!indexData) indexData = { slots: [], nextSlot: 1 };
        if (!Array.isArray(indexData.slots)) indexData.slots = [];

        const hoje = dataLocalISO();

        // UM DOCUMENTO NOVO POR DIA, QUE NUNCA MAIS MUDA.
        //
        // Antes, os backups giravam em 20 slots numerados: o de hoje reescrevia o slot,
        // e ao encher, o dia mais antigo era substituído. Reescrever é perder a versão
        // que estava ali — e foi de um laço apagando slots que uma conta ficou sem
        // nenhuma cópia. Agora o nome do documento carrega a DATA, então cada dia nasce
        // no seu próprio documento e nenhum dia pisa no outro.
        //
        // `criadoEmMs` não é enfeite: é o que a Regra do Firestore lê para recusar a
        // exclusão antes de 30 dias. Backup sem essa marca não pode ser apagado nunca,
        // o que é o lado seguro de errar.
        const backupKey = `backup_${userId}_d${hoje}`;

        // Já existe o de hoje? Então está feito. As Regras recusam reescrever um backup,
        // e insistir só produziria um erro sem sentido na cara do professor.
        const jaExiste = await getData('app_data', backupKey);
        if (jaExiste) {
            if (!silent) alert('O backup de hoje já está guardado.\n\nBackups não são reescritos: ' +
                               'o de hoje continua como foi gravado, e amanhã nasce outro.');
            else console.log('Backup de hoje já existe; nada a fazer.');
            return;
        }

        const chave = (typeof obterChaveBackup === 'function') ? await obterChaveBackup() : null;
        const marca = { criadoEmMs: Date.now(), criadoEm: new Date().toISOString() };

        if (typeof podeEnviarDadoPessoal === 'function' && !podeEnviarDadoPessoal()) {
            if (!chave) throw new Error('A chave de cifra do backup não está neste aparelho. Saia e entre de novo com e-mail e senha.');
            const pacote = await cifrarPacote(data, chave);
            await saveData('app_data', backupKey, Object.assign({}, pacote.principal, marca));
            for (const cont of pacote.continuacoes) {
                await saveData('app_data', `${backupKey}_p${cont.parte}`, Object.assign({}, cont, marca));
            }
            // Não há sobra de parte para limpar: cada dia tem documento próprio, então
            // nada de ontem se mistura com o de hoje. O laço de exclusão que existia
            // aqui deixou de ter função — e era ele que apagava o que não devia.
            window._ultimasPartesBackup = pacote.principal.partes;
        } else {
            await saveData('app_data', backupKey, Object.assign({}, data, marca));
        }

        // CONFERE. Backup gravado e nunca lido é promessa, não cópia.
        const conferido = await getData('app_data', backupKey);
        if (!conferido) throw new Error('gravei o backup e ele não voltou na leitura — nada foi registrado no índice');

        indexData.slots = indexData.slots.filter(s => s.dia !== hoje);

        const label = silent ? 'Backup Diário Automático' : `Backup Manual (${data.turmas ? data.turmas.length : 0} turmas)`;
        indexData.slots.push({
            id: backupKey, dia: hoje, timestamp: Date.now(), dateStr: hoje, label: label,
            // Quantos documentos este backup ocupa. Sem isto não dá para saber quais
            // sobras apagar no backup seguinte. Não é dado pessoal.
            partes: window._ultimasPartesBackup || 1
        });
        window._ultimasPartesBackup = null;

        // Guarda quantos dias o índice já lista. `nextSlot` some: não há mais slot.

        await saveData('app_data', indexKey, indexData);

        window._ultimoBackupOk = true;
        if (!silent) {
            alert('Backup criado com sucesso!');
            listarBackupsNuvem();
        } else {
            console.log('Backup diário automático realizado.');
        }

    } catch (e) {
        if (!silent) alert('Erro ao criar backup: ' + e.message);
        else console.error('Erro no backup automático:', e);
    }
}

async function listarBackupsNuvem() {
    if (!currentUser) return;
    const userId = currentUser.uid || currentUser.id;
    
    try {
        const indexKey = `backup_index_${userId}`;
        const indexData = await getData('app_data', indexKey);
        
        if (!indexData || !indexData.slots || indexData.slots.length === 0) {
            // Tenta buscar pelo ID antigo caso o UID falhe (retrocompatibilidade)
            if (currentUser.uid && currentUser.id !== currentUser.uid) {
                 const oldIndexKey = `backup_index_${currentUser.id}`;
                 const oldIndexData = await getData('app_data', oldIndexKey);
                 if (oldIndexData && oldIndexData.slots) {
                     return exibirModalBackups(oldIndexData.slots, currentUser.id);
                 }
            }
            return alert('Nenhum backup encontrado na nuvem para esta conta.');
        }

        exibirModalBackups(indexData.slots, userId);
    } catch (e) {
        alert('Erro ao carregar lista de backups: ' + e.message);
    }
}

function exibirModalBackups(slots, userId) {
    const backups = slots.sort((a, b) => b.timestamp - a.timestamp);
        
        const html = `
            <div id="modalBackupsNuvem" class="modal active">
                <div class="modal-content">
                    <div class="modal-header">
                        <h2>📋 Histórico de Backups na Nuvem</h2>
                        <button class="close-btn" onclick="this.closest('.modal').remove()">×</button>
                    </div>
                    <p style="font-size:13px; color:#5f6b7f; margin-bottom:15px;">Estes são os backups diários da sua conta (até ${BACKUP_MAX_DIAS} dias). Escolha um para restaurar.</p>
                    <div style="display:flex; flex-direction:column; gap:10px;">
                        ${backups.map(b => `
                            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; border:1px solid #e3e8ef; border-radius:8px; background:#f6f8fb;">
                                <div>
                                    <div style="font-weight:bold; color:#1c2536;">${new Date(b.timestamp).toLocaleString('pt-BR')}</div>
                                    <div style="font-size:12px; color:#5f6b7f;">${b.label}</div>
                                </div>
                                <div style="display:flex; gap:5px;">
                                    <button class="btn btn-sm btn-info" onclick="mesclarBackupNuvem('${b.id}', '${new Date(b.timestamp).toLocaleString('pt-BR')}', '${userId}')" title="Recupera notas de domingo sem apagar as chamadas de hoje">🧩 Mesclar</button>
                                    <button class="btn btn-sm btn-warning" onclick="restaurarBackupNuvem('${b.id}', '${new Date(b.timestamp).toLocaleString('pt-BR')}', '${userId}')" title="Sobrescreve tudo com a versão de domingo">⚠️ Substituir</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                    <button class="btn btn-secondary" style="width:100%; margin-top:20px;" onclick="this.closest('.modal').remove()">Fechar</button>
                </div>
            </div>
        `;
        
        const oldModal = document.getElementById('modalBackupsNuvem');
        if (oldModal) oldModal.remove();
        document.body.insertAdjacentHTML('beforeend', html);
}

// Lê um slot de backup, decifrando e remontando as partes quando for o caso.
// Ponto único de leitura: restaurar e mesclar passam os dois por aqui.
async function lerBackupSlot(uId, slotId) {
    // Aceita os dois formatos: o id novo ja' vem completo com a data
    // (backup_<uid>_d2026-09-13) e o antigo e' so' o numero do slot.
    const backupKey = String(slotId).indexOf('backup_') === 0
        ? String(slotId)
        : `backup_${uId}_slot_${slotId}`;
    const doc = await getData('app_data', backupKey);
    if (!doc) return null;

    if (!doc.cifrado) return doc;   // backup antigo, anterior à adequação

    const chave = (typeof obterChaveBackup === 'function') ? await obterChaveBackup() : null;
    if (!chave) {
        throw new Error('Este backup está cifrado e a chave não está neste aparelho.\n\n' +
            'Saia e entre de novo com e-mail e senha para liberá-la.');
    }
    return decifrarPacote(doc, chave, (n) => getData('app_data', `${backupKey}_p${n}`));
}

async function restaurarBackupNuvem(slotId, dataBackup, userId) {
    const uId = userId || currentUser.uid || currentUser.id;
    if (!confirm(`ATENÇÃO: Isso substituirá TODOS os dados atuais pelos dados do backup de ${dataBackup}.\n\nDeseja continuar?`)) return;

    try {
        const backupData = await lerBackupSlot(uId, slotId);

        if (backupData) {
            data = backupData;
            await persistirDados(); // Salva como dados atuais
            alert('Dados restaurados com sucesso! A página será recarregada.');
            location.reload();
        } else {
            alert('Erro: Arquivo de backup não encontrado ou vazio.');
        }
    } catch (e) {
        alert('Erro ao restaurar: ' + e.message);
    }
}

async function mesclarBackupNuvem(slotId, dataLabel, userId) {
    const uId = userId || currentUser.uid || currentUser.id;
    if (!confirm(`MODO DE RECUPERAÇÃO INTELIGENTE:\n\nO sistema buscará as notas de ${dataLabel} e as adicionará ao trabalho de hoje.\n\nAs chamadas e ações que o professor lançou hoje SERÃO MANTIDAS.\n\nDeseja continuar?`)) return;

    try {
        const backupData = await lerBackupSlot(uId, slotId);

        if (!backupData) return alert('Erro: Backup não encontrado.');

        // 1. Recuperar Trabalhos (Atividades) que não existem hoje
        if (backupData.trabalhos) {
            if (!data.trabalhos) data.trabalhos = [];
            // mesmoRegistro() e nao "mesmo id": ids antigos colidem (ver novoId em
            // shared.js), e comparar so' o id descartava o registro certo por causa de
            // outro que por azar nasceu no mesmo milissegundo.
            backupData.trabalhos.forEach(tOld => {
                if (!data.trabalhos.some(tNew => mesmoRegistro(tNew, tOld))) {
                    data.trabalhos.push(tOld);
                }
            });
        }

        // 2. Recuperar Notas (o ponto principal)
        if (backupData.notas) {
            if (!data.notas) data.notas = [];
            let notasRecuperadas = 0;
            backupData.notas.forEach(nOld => {
                // Só adiciona se o estudante não tiver nota para aquele trabalho hoje
                const existe = data.notas.find(nNew => nNew.id_trabalho == nOld.id_trabalho && nNew.id_estudante == nOld.id_estudante);
                if (!existe) {
                    data.notas.push(nOld);
                    notasRecuperadas++;
                }
            });
            console.log(`Mesclagem: ${notasRecuperadas} notas recuperadas.`);
        }

        // 3. Recuperar Estudantes/Turmas (caso algum tenha sido deletado por erro)
        ['estudantes', 'turmas', 'tutorados'].forEach(key => {
            if (backupData[key]) {
                if (!data[key]) data[key] = [];
                backupData[key].forEach(itemOld => {
                    if (!data[key].some(itemNew => mesmoRegistro(itemNew, itemOld))) {
                        data[key].push(itemOld);
                    }
                });
            }
        });
        
        // 4. Recuperar Ocorrências de domingo que não estão aqui
        if (backupData.ocorrencias) {
            if (!data.ocorrencias) data.ocorrencias = [];
            backupData.ocorrencias.forEach(oOld => {
                if (!data.ocorrencias.some(oNew => mesmoRegistro(oNew, oOld))) {
                    data.ocorrencias.push(oOld);
                }
            });
        }

        // Salva o estado mesclado
        await persistirDados();
        
        alert('✅ Recuperação concluída!\n\nAs notas de domingo foram mescladas com os lançamentos de hoje.\nA página será atualizada.');
        location.reload();

    } catch (e) {
        console.error(e);
        alert('Erro ao mesclar dados: ' + e.message);
    }
}

async function restaurarUltimoBackup() {
    if (!currentUser) return;
    const userId = currentUser.uid || currentUser.id;
    
    try {
        const indexKey = `backup_index_${userId}`;
        const indexData = await getData('app_data', indexKey);
        
        if (!indexData || !indexData.slots || indexData.slots.length === 0) {
            return alert('Nenhum backup encontrado na nuvem.');
        }
        
        const backups = indexData.slots.sort((a, b) => b.timestamp - a.timestamp);
        const latest = backups[0];
        const dataStr = new Date(latest.timestamp).toLocaleString('pt-BR');
        
        restaurarBackupNuvem(latest.id, dataStr);
    } catch (e) {
        alert('Erro ao buscar último backup: ' + e.message);
    }
}

// Função para obter a data do último backup realizado pelo usuário
async function getUltimoBackupInfo() {
    if (!currentUser) return null;
    const userId = currentUser.uid || currentUser.id;
    try {
        const indexData = await getData('app_data', `backup_index_${userId}`);
        if (indexData && indexData.slots && indexData.slots.length > 0) {
            const latest = indexData.slots.sort((a, b) => b.timestamp - a.timestamp)[0];
            return new Date(latest.timestamp).toLocaleString('pt-BR');
        }
    } catch (e) {}
    return null;
}
