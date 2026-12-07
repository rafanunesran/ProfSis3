// --- LÓGICA DO SUPER ADMIN ---
let escolaAtualAdmin = null;

function iniciarAdmin() {
    document.getElementById('authContainer').style.display = 'none';
    document.getElementById('appContainer').style.display = 'none';
    document.getElementById('adminContainer').style.display = 'block';
    // O painel abre a partir do localStorage, sem exigir sessão no Auth — e sem
    // sessão TODA gravação é recusada pelas Regras. Avisar na abertura evita que
    // isso só apareça como "sem permissão" no meio de uma operação.
    if (typeof precisaAvisarSemSessao === 'function' && precisaAvisarSemSessao()) {
        mostrarBannerSemSessao();
    }
    renderAdminEscolas();
    renderBackupOptions(); // Nova função
    renderChavesIANav();
    if (typeof renderFinanceiroNav === 'function') renderFinanceiroNav();
}

async function fetchEscolas() {
    const data = await getData('system', 'schools_list');
    return (data && data.list && Array.isArray(data.list)) ? data.list : [];
}

async function saveEscolasData(escolas) {
    await saveData('system', 'schools_list', { list: escolas });
}

// [FASE 3] Dá a cada escola da lista antiga um espaço com código de convite.
//
// Nada de dado se move: o espaço nasce guardando `legacySchoolId` igual ao id atual,
// e todas as chaves de documento (app_data_school_<id>_gestor, maps_school_<id>...)
// continuam nascendo desse mesmo id. É idempotente — escola que já tem espaço é
// pulada — e termina baixando a lista escola → código, porque o código NÃO fica
// guardado no servidor e esta é a única chance de anotá-lo.
async function migrarEscolasParaEspacos() {
    const escolas = await fetchEscolas();
    if (!escolas.length) return alert('Não há escolas cadastradas para migrar.');

    // Conferir ANTES de tentar. Sem isto, uma recusa do banco virava "Espaços criados: N"
    // com nada gravado - foi o que aconteceu na primeira tentativa.
    const diag = await diagnosticarEspacos();
    if (!diag.ok) {
        alert('Não dá para criar os espaços agora.\n\n' + diag.mensagem +
              '\n\nNada foi gravado e nenhum código foi gerado.');
        return;
    }

    // Uma escola marcada com espacoId cujo documento NÃO existe ficou assim por uma
    // tentativa que falhou em silêncio. Ela volta a contar como pendente - é o que
    // destrava quem já clicou no botão e levou erro de permissão.
    const pendentes = [];
    let recuperadas = 0;
    for (const escola of escolas) {
        if (!escola.espacoId) { pendentes.push(escola); continue; }
        const existe = await getData('espacos', escola.espacoId);
        if (!existe) { pendentes.push(escola); recuperadas++; }
    }

    if (!pendentes.length) return alert('Todas as escolas já têm espaço. Nada a fazer.');

    if (!confirm('Criar espaço e código de convite para ' + pendentes.length + ' escola(s)?' +
                 (recuperadas ? '\n\n(' + recuperadas + ' delas ficaram marcadas por uma tentativa ' +
                                'anterior que não chegou a gravar, e serão refeitas.)' : '') +
                 '\n\nNenhum dado sai do lugar. Ao final, um arquivo com os códigos será baixado — ' +
                 'os códigos não ficam guardados no servidor, então guarde esse arquivo.')) return;

    const linhas = [];
    let criados = 0, falhas = 0, ultimoErro = '';

    for (const escola of pendentes) {
        try {
            const criado = await criarEspaco(Object.assign({}, escola, { legacySchoolId: escola.id }),
                                             currentUser && currentUser.uid);
            // Só marca depois de criarEspaco() ter conferido os dois documentos no banco.
            escola.espacoId = criado.espacoId;
            linhas.push(escola.nome + '\t' + formatarCodigo(criado.codigo) + '\t' + criado.espacoId);
            criados++;
        } catch (e) {
            console.error('[Espaços] Falhou em ' + escola.nome + ':', e);
            ultimoErro = (e && e.message) || String(e);
            falhas++;
        }
    }

    if (!criados) {
        alert('Nenhum espaço foi criado.\n\n' + ultimoErro +
              '\n\nA lista de escolas não foi alterada.');
        return;
    }

    await saveEscolasData(escolas);
    await _vincularUsuariosAosEspacos(escolas);

    const texto = 'Escola\tCódigo de convite\tId do espaço\n' + linhas.join('\n') + '\n';
    const blob = new Blob([texto], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'codigos-dos-espacos-' + new Date().toISOString().slice(0, 10) + '.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);

    alert('Espaços criados: ' + criados +
          (recuperadas ? ' (' + recuperadas + ' refeitos de tentativa anterior)' : '') +
          (falhas ? '\nFalhas: ' + falhas + ' — ' + ultimoErro : '') +
          '\n\nO arquivo com os códigos foi baixado. Guarde-o: o servidor não tem cópia.');
    renderAdminEscolas();
}

// Liga os usuários que já existem ao espaço da escola deles, para que entrem sem
// passar pela fila. Perfis PENDENTES hoje (approved === false) são deixados como
// estão de propósito: quem a gestão ainda não liberou continua esperando.
async function _vincularUsuariosAosEspacos(escolas) {
    const usersData = await getData('system', 'users_list');
    const users = (usersData && usersData.list && Array.isArray(usersData.list)) ? usersData.list : [];
    const porEscola = {};
    escolas.forEach(e => { if (e.espacoId) porEscola[String(e.id)] = e.espacoId; });

    let mexidos = 0;
    for (const u of users) {
        if (u.espacoId || u.approved === false) continue;
        const espacoId = porEscola[String(u.schoolId)];
        if (!espacoId) continue;
        u.espacoId = espacoId;
        u.legacySchoolId = u.schoolId;
        mexidos++;
        if (u.uid && typeof gravarAcessoUsuario === 'function') {
            await gravarAcessoUsuario(u.uid, { espacoId: espacoId, legacySchoolId: u.schoolId });
        }
    }
    if (mexidos) await saveData('system', 'users_list', { list: users });
    console.log('[Espaços] Usuários vinculados ao espaço da escola: ' + mexidos);
}

async function renderAdminEscolas() {
    const escolas = await fetchEscolas();
    document.getElementById('adminEscolasScreen').style.display = 'block';
    document.getElementById('adminEscolaDetalheScreen').style.display = 'none';
    document.getElementById('adminBackupScreen').style.display = 'none';
    if (document.getElementById('adminChavesIAScreen')) document.getElementById('adminChavesIAScreen').style.display = 'none';
    if (document.getElementById('adminFinanceiroScreen')) document.getElementById('adminFinanceiroScreen').style.display = 'none';

    let html = `
        <div style="display:flex; justify-content:flex-end; gap:10px; margin-bottom: 15px;">
            <button class="btn btn-secondary" onclick="migrarEscolasParaEspacos()" title="Cria um espaço com código de convite para cada escola desta lista, sem mover nenhum dado">🔑 Gerar espaços e códigos</button>
            <button class="btn btn-info" onclick="abrirModalConfigGerais()">⚙️ Config. Globais (Estado/Região)</button>
            <button class="btn btn-success" onclick="abrirModalAssinaturasAdmin()" title="Links de cobrança dos planos e endereço do webhook">💳 Assinaturas</button>
            <button class="btn btn-info" onclick="abrirModalDownloadVideoAdmin()" title="Servidor usado por Ferramentas → Vídeo → Baixar vídeo por link">🎬 Download de vídeo</button>
        </div>
    `;

    html += escolas.length > 0 ? `
        <table>
            <thead>
                <tr>
                    <th>Nome</th>
                    <th>Endereço</th>
                    <th>Ações</th>
                </tr>
            </thead>
            <tbody>
                ${escolas.map(e => `
                    <tr>
                        <td><strong>${e.nome}</strong></td>
                        <td>${e.endereco || '-'}</td>
                        <td>
                            <button class="btn btn-info btn-sm" onclick="verUsuariosEscola('${e.id}')">👥 Usuários</button>
                            <button class="btn btn-secondary btn-sm" onclick="editarEscola('${e.id}')">✏️</button>
                            <button class="btn btn-danger btn-sm" onclick="excluirEscola('${e.id}')">🗑️</button>
                        </td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    ` : '<p class="empty-state">Nenhuma escola cadastrada.</p>';

    document.getElementById('listaEscolasAdmin').innerHTML = html;
}

function garantirCamposEscola() {
    const form = document.querySelector('#modalAdminEscola form');
    if (form && !document.getElementById('adminEscolaNomeCompleto')) {
        const btnSubmit = form.querySelector('button[type="submit"]');
        if (btnSubmit) {
            const extras = document.createElement('div');
            extras.innerHTML = `
                <label>Nome Completo da Escola (Para Documentos):
                    <input type="text" id="adminEscolaNomeCompleto" style="width:100%; padding:8px; margin-bottom:10px;" placeholder="Ex: E.E. PEI PROFESSORA FRANCISCA LISBOA PERALTA">
                </label>
                <label>Logo da Escola (Cabeçalho e Docs):
                    <input type="file" accept="image/*" style="width:100%; margin-bottom:10px;" onchange="converterImagemBase64(this, 'adminEscolaLogoBase64', 'previewLogoEscola')">
                    <input type="hidden" id="adminEscolaLogoBase64">
                    <div style="margin-bottom:10px;">
                        <img id="previewLogoEscola" style="max-height:80px; display:none; border-radius: 4px;">
                    </div>
                </label>
            `;
            form.insertBefore(extras, btnSubmit);
        }
    }
}

function converterImagemBase64(input, hiddenId, previewId) {
    if (input.files && input.files[0]) {
        if (input.files[0].size > 2 * 1024 * 1024) {
            alert('A imagem é muito grande. Escolha uma imagem de até 2MB.');
            input.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = function(e) {
            const hiddenField = document.getElementById(hiddenId);
            if(hiddenField) hiddenField.value = e.target.result;
            const preview = document.getElementById(previewId);
            if (preview) {
                preview.src = e.target.result;
                preview.style.display = 'block';
            }
        };
        reader.readAsDataURL(input.files[0]);
    }
}

async function abrirModalConfigGerais() {
    const configData = await getData('system', 'config_sistema') || {};
    
    if (!document.getElementById('modalConfigGerais')) {
        const div = document.createElement('div');
        div.id = 'modalConfigGerais';
        div.className = 'modal';
        document.body.appendChild(div);
    }
    
    document.getElementById('modalConfigGerais').innerHTML = `
        <div class="modal-content" style="max-width: 500px;">
            <h3>⚙️ Configurações Globais (Estado/Região)</h3>
            <p style="font-size:12px; color:#5f6b7f;">Estas configurações aparecem no cabeçalho dos documentos gerados (ex: Planos de Aula).</p>
            <form onsubmit="salvarConfigGerais(event)">
                <label>Região (Ex: REGIÃO OSASCO):
                    <input type="text" id="configRegiao" value="${configData.regiao || ''}" style="width:100%; padding:8px; margin-bottom:10px;">
                </label>
                <label>Logo do Estado/Governo:
                    <input type="file" accept="image/*" style="width:100%; margin-bottom:10px;" onchange="converterImagemBase64(this, 'configLogoEstadoBase64', 'previewLogoEstado')">
                    <input type="hidden" id="configLogoEstadoBase64" value="${configData.logoEstado || ''}">
                    <div style="margin-bottom:10px;">
                        <img id="previewLogoEstado" src="${configData.logoEstado || ''}" style="max-height:80px; ${configData.logoEstado ? 'display:block;' : 'display:none;'} border-radius: 4px;">
                    </div>
                </label>
                <div style="display:flex; justify-content:flex-end; gap:10px;">
                    <button type="button" class="btn btn-secondary" onclick="closeModal('modalConfigGerais')">Cancelar</button>
                    <button type="submit" class="btn btn-primary">Salvar</button>
                </div>
            </form>
        </div>
    `;
    showModal('modalConfigGerais');
}

async function salvarConfigGerais(e) {
    e.preventDefault();
    const configData = await getData('system', 'config_sistema') || {};
    configData.regiao = document.getElementById('configRegiao').value;
    configData.logoEstado = document.getElementById('configLogoEstadoBase64').value;
    
    await saveData('system', 'config_sistema', configData);
    alert('Configurações globais salvas com sucesso!');
    closeModal('modalConfigGerais');
}

function abrirModalEscola() {
    garantirCamposEscola();
    document.getElementById('adminEscolaId').value = '';
    document.getElementById('adminEscolaNome').value = '';
    document.getElementById('adminEscolaEndereco').value = '';
    document.getElementById('adminEscolaNomeCompleto').value = '';
    document.getElementById('adminEscolaLogoBase64').value = '';
    const preview = document.getElementById('previewLogoEscola');
    if (preview) preview.style.display = 'none';
    document.getElementById('tituloModalEscola').textContent = 'Nova Escola';
    showModal('modalAdminEscola');
}

async function editarEscola(id) {
    garantirCamposEscola();
    const escolas = await fetchEscolas();
    const escola = escolas.find(e => e.id == id);
    if (escola) {
        document.getElementById('adminEscolaId').value = escola.id;
        document.getElementById('adminEscolaNome').value = escola.nome;
        document.getElementById('adminEscolaEndereco').value = escola.endereco || '';
        document.getElementById('adminEscolaNomeCompleto').value = escola.nomeCompleto || '';
        document.getElementById('adminEscolaLogoBase64').value = escola.logoEscola || '';
        const preview = document.getElementById('previewLogoEscola');
        if (preview) {
            if (escola.logoEscola) {
                preview.src = escola.logoEscola;
                preview.style.display = 'block';
            } else {
                preview.style.display = 'none';
            }
        }
        document.getElementById('tituloModalEscola').textContent = 'Editar Escola';
        showModal('modalAdminEscola');
    }
}

async function salvarEscola(e) {
    e.preventDefault();
    const id = document.getElementById('adminEscolaId').value;
    const nome = document.getElementById('adminEscolaNome').value;
    const endereco = document.getElementById('adminEscolaEndereco').value;
    const nomeCompleto = document.getElementById('adminEscolaNomeCompleto').value;
    const logoEscola = document.getElementById('adminEscolaLogoBase64').value;
    let escolas = await fetchEscolas();

    if (id) {
        const escola = escolas.find(e => e.id == id);
        if (escola) {
            escola.nome = nome;
            escola.endereco = endereco;
            escola.nomeCompleto = nomeCompleto;
            escola.logoEscola = logoEscola;
        }
    } else {
        escolas.push({ id: Date.now(), nome, endereco, nomeCompleto, logoEscola });
    }
    await saveEscolasData(escolas);
    closeModal('modalAdminEscola');
    renderAdminEscolas();
}

async function excluirEscola(id) {
    if (confirm('Tem certeza? Isso não excluirá os usuários, mas eles ficarão sem escola.')) {
        let escolas = await fetchEscolas();
        escolas = escolas.filter(e => e.id != id);
        await saveEscolasData(escolas);
        renderAdminEscolas();
    }
}

async function verUsuariosEscola(escolaId) {
    escolaAtualAdmin = escolaId;
    const escolas = await fetchEscolas();
    const escola = escolas.find(e => e.id == escolaId);
    
    document.getElementById('adminEscolasScreen').style.display = 'none';
    document.getElementById('adminEscolaDetalheScreen').style.display = 'block';
    document.getElementById('adminBackupScreen').style.display = 'none';
    if (document.getElementById('adminChavesIAScreen')) document.getElementById('adminChavesIAScreen').style.display = 'none';
    if (document.getElementById('adminFinanceiroScreen')) document.getElementById('adminFinanceiroScreen').style.display = 'none';

    const container = document.getElementById('adminEscolaDetalheScreen');
    container.innerHTML = `
        <div class="card">
            <button class="btn btn-secondary" onclick="renderAdminEscolas()">← Voltar para Escolas</button>
            <h2 style="margin-top: 15px;">Escola: ${escola ? escola.nome : 'Desconhecida'}</h2>
            
            <div style="display: flex; justify-content: space-between; align-items: center; margin: 20px 0;">
                <h3>👥 Usuários Cadastrados</h3>
                <button class="btn btn-primary" onclick="abrirModalUsuarioAdmin()">+ Novo Usuário</button>
            </div>
            <div id="listaUsuariosEscolaAdmin"></div>
        </div>
    `;
    
    renderListaUsuariosAdmin();
}

// Lê, para os usuários listados, quem está marcado para seguir 100% online. A marca
// mora em access/{uid} porque é lá que as Regras do Firestore conseguem consultá-la
// na hora de decidir se aceitam campo pessoal em app_data.
async function _lerIsencoesOnline(usuarios) {
    const mapa = {};
    window._limitesTerminais = {};
    if (typeof db === 'undefined' || !db) return mapa;
    for (const u of usuarios) {
        if (!u.uid) continue;
        try {
            const doc = await db.collection('access').doc(String(u.uid)).get();
            const d = doc.exists ? doc.data() : {};
            mapa[u.uid] = d.modoOnlineCompleto === true;
            // Ausente = 1 tela. Zero = ilimitado. Mesma leitura, nenhum custo a mais.
            window._limitesTerminais[u.uid] = (typeof d.limiteTerminais === 'number') ? d.limiteTerminais : 1;
        } catch (e) { /* sem permissão ou sem rede: fica como não isento */ }
    }
    return mapa;
}

// [EXCLUSIVO DO SUPER ADMIN] Quantas telas esta conta pode ter abertas ao mesmo tempo.
// Mora em access/{uid} pelo mesmo motivo do modoOnlineCompleto: é lá que as Regras
// protegem o campo de quem ele limita.
async function definirLimiteTerminais(uid, nome) {
    if (!uid) return alert('Este usuário ainda não tem UID do Firebase Auth.\n\nRode "Sincronizar UIDs" antes.');
    if (typeof db === 'undefined' || !db) return alert('Sem conexão com o banco.');

    const atual = (window._limitesTerminais || {})[uid];
    const resposta = prompt('Quantas telas ' + nome + ' pode usar ao mesmo tempo?\n\n' +
                            '1 = só um terminal por vez (padrão)\n' +
                            '0 = ilimitado\n\n' +
                            'Hoje: ' + (atual === 0 ? 'ilimitado' : (atual || 1)),
                            String(atual === undefined ? 1 : atual));
    if (resposta === null) return;

    const n = parseInt(resposta, 10);
    if (isNaN(n) || n < 0) return alert('Informe um número inteiro: 0 para ilimitado, ou quantas telas pode abrir.');

    try {
        await db.collection('access').doc(String(uid)).set({
            limiteTerminais: n,
            limiteTerminaisEm: new Date().toISOString(),
            limiteTerminaisPor: (currentUser && currentUser.email) || 'super_admin'
        }, { merge: true });
        alert(nome + ': ' + (n === 0 ? 'acesso ilimitado' : n + ' tela(s) ao mesmo tempo') +
              '.\n\nVale a partir da próxima abertura de cada terminal.');
        renderListaUsuariosAdmin();
    } catch (e) {
        alert('Não consegui gravar: ' + e.message);
    }
}

// Computador perdido ou formatado deixa a vaga presa. Isto devolve a vaga ao bolo
// sem precisar esperar os 30 dias de ociosidade.
async function verTerminaisUsuario(uid, nome) {
    if (!uid) return alert('Este usuário ainda não tem UID do Firebase Auth.');
    const doc = await getData('terminais', uid);
    const lista = (doc && doc.lista) || [];
    if (!lista.length) return alert(nome + ' não tem nenhum terminal ocupando vaga.');

    const linhas = lista.map((t, i) => {
        const dias = Math.round((Date.now() - (t.visto || 0)) / 86400000);
        return (i + 1) + ') ' + (t.apelido || 'Terminal') + ' — visto há ' + dias + ' dia(s)';
    }).join('\n');

    const escolha = prompt('Terminais de ' + nome + ':\n\n' + linhas +
                           '\n\nDigite o número de um deles para liberar a vaga, ou cancele.');
    if (!escolha) return;
    const idx = parseInt(escolha, 10) - 1;
    if (isNaN(idx) || !lista[idx]) return;

    try {
        const restantes = await liberarVagaTerminal(uid, lista[idx].id);
        alert('Vaga liberada. Terminais restantes: ' + restantes + '.');
    } catch (e) { alert('Não consegui liberar: ' + e.message); }
}

// [EXCLUSIVO DO SUPER ADMIN] Liga/desliga o modo 100% online de uma conta. Com ele
// ligado, a conta continua guardando dado pessoal no Firestore como antes da
// adequação: a guarda do saveData e a Regra do Firestore passam a isentá-la.
// Serve para manter contas de teste/suporte funcionando durante a transição.
async function alternarModoOnlineCompleto(uid, nome) {
    if (!uid) return alert('Este usuário ainda não tem UID do Firebase Auth.\n\nRode "Sincronizar UIDs" antes de marcar a isenção.');
    if (typeof db === 'undefined' || !db) return alert('Sem conexão com o banco.');

    let atual = false;
    try {
        const doc = await db.collection('access').doc(String(uid)).get();
        atual = !!(doc.exists && doc.data().modoOnlineCompleto === true);
    } catch (e) { return alert('Não consegui ler o acesso deste usuário: ' + e.message); }

    const novo = !atual;
    const aviso = novo
        ? 'ATENÇÃO: ' + nome + ' voltará a guardar NOME DE ESTUDANTE, ocorrências, frequência e ' +
          'tutoria no Firestore, como antes da adequação.\n\nUse isto só para contas de teste ou ' +
          'suporte, e por tempo limitado.\n\nConfirmar?'
        : 'Remover a isenção de ' + nome + '?\n\nA partir da próxima abertura, os dados pessoais ' +
          'dessa conta passam a ficar somente no aparelho dela.';
    if (!confirm(aviso)) return;

    try {
        await db.collection('access').doc(String(uid)).set({
            modoOnlineCompleto: novo,
            modoOnlineCompletoEm: new Date().toISOString(),
            modoOnlineCompletoPor: (currentUser && currentUser.email) || 'super_admin'
        }, { merge: true });
        alert('Pronto. ' + nome + (novo ? ' está isento do corte.' : ' voltou ao modo local.'));
        renderListaUsuariosAdmin();
    } catch (e) {
        alert('Não consegui gravar: ' + e.message + '\n\nConfira se as Regras do Firestore permitem ao super admin escrever em access/{uid}.');
    }
}

async function renderListaUsuariosAdmin() {
    const data = await getData('system', 'users_list');
    const users = (data && data.list && Array.isArray(data.list)) ? data.list : [];
    const usersEscola = users.filter(u => u.schoolId == escolaAtualAdmin);
    const isencoes = await _lerIsencoesOnline(usersEscola);
    
    const html = usersEscola.length > 0 ? `
        <table>
            <thead>
                <tr>
                    <th>Nome</th>
                    <th>Email</th>
                    <th>Perfil</th>
                    <th>Ações</th>
                </tr>
            </thead>
            <tbody>
                ${usersEscola.map(u => {
                    const roleMap = {
                        'gestor': { label: 'Gestor', class: 'badge-warning' },
                        'aee': { label: 'AEE', class: 'badge-success' },
                        'projeto': { label: 'Projeto', class: 'badge-info' },
                        'professor': { label: 'Professor', class: 'badge-info' }
                    };
                    const roleInfo = roleMap[u.role] || roleMap['professor'];
                    const ehContribuinte = u.contribuidor === true;
                    const isento = !!isencoes[u.uid];
                    const limite = (window._limitesTerminais || {})[u.uid];
                    return `
                    <tr>
                        <td>${ehContribuinte ? '💛 ' : ''}${u.nome}</td>
                        <td>${u.email}</td>
                        <td><span class="badge ${roleInfo.class}">${roleInfo.label}</span></td>
                        <td>
                            <button class="btn btn-warning btn-sm" onclick="resetarSenhaAuth('${u.email}')" title="Enviar email de redefinição">📧 Senha</button>
                            <button class="btn btn-success btn-sm" onclick="abrirBackupsUsuarioAdmin('${u.id}')" title="Ver e restaurar backups deste usuário">🛟 Backups</button>
                            <button class="btn btn-secondary btn-sm" onclick="editarUsuarioAdmin('${u.id}')" title="Alterar Perfil/Nome">✏️ Perfil</button>
                            <button class="btn ${ehContribuinte ? 'btn-success' : 'btn-secondary'} btn-sm" onclick="alternarContribuinteAdmin('${u.id}')" title="${ehContribuinte ? 'Remover marca de contribuinte' : 'Marcar como contribuinte'}">${ehContribuinte ? '💛 Contribuinte' : '💛 Marcar'}</button>
                            <button class="btn ${u.roboSalaFuturo === true ? 'btn-warning' : 'btn-secondary'} btn-sm" onclick="alternarRoboSalaFuturoAdmin('${u.id}')" title="${u.roboSalaFuturo === true ? 'Robô da Sala do Futuro ligado nesta conta' : 'Ligar o robô da Sala do Futuro nesta conta'}">${u.roboSalaFuturo === true ? '🤖 Robô ligado' : '🤖 Robô'}</button>
                            <button class="btn btn-secondary btn-sm" onclick="definirPlanoUsuarioAdmin('${u.uid || ''}', '${(u.nome || '').replace(/'/g, "\\'")}')" title="Conceder plano de cortesia (o pagamento pelo cartão é reconhecido sozinho)">💳 Plano</button>
                            <button class="btn ${isento ? 'btn-warning' : 'btn-secondary'} btn-sm" onclick="alternarModoOnlineCompleto('${u.uid || ''}', '${(u.nome || '').replace(/'/g, "\\'")}')" title="${isento ? 'Esta conta está isenta do corte: ainda guarda dados de estudante online' : 'Isentar do corte (mantém tudo online)'}">${isento ? '🌐 Online total' : '🌐 Isentar'}</button>
                            <button class="btn btn-secondary btn-sm" onclick="definirLimiteTerminais('${u.uid || ''}', '${(u.nome || '').replace(/'/g, "\\'")}')" title="Quantas telas esta conta pode abrir ao mesmo tempo">🖥️ ${limite === 0 ? 'Ilimitado' : limite + ' tela(s)'}</button>
                            <button class="btn btn-secondary btn-sm" onclick="verTerminaisUsuario('${u.uid || ''}', '${(u.nome || '').replace(/'/g, "\\'")}')" title="Ver e liberar vagas ocupadas">📋 Vagas</button>
                            <button class="btn btn-danger btn-sm" onclick="excluirUsuarioAdmin(${u.id})">🗑️</button>
                        </td>
                    </tr>
                `}).join('')}
            </tbody>
        </table>
    ` : '<p class="empty-state">Nenhum usuário vinculado a esta escola.</p>';

    document.getElementById('listaUsuariosEscolaAdmin').innerHTML = html;
}

// Marca/desmarca um usuário como contribuinte (apoio financeiro). Usado para exibir o agradecimento
// no popup de apoio, esconder a tarja e trocar o botão para "TMJ" para quem já contribui.
async function alternarContribuinteAdmin(id) {
    const data = await getData('system', 'users_list');
    const users = (data && data.list && Array.isArray(data.list)) ? data.list : [];
    const u = users.find(x => String(x.id) === String(id));
    if (!u) return;
    u.contribuidor = !(u.contribuidor === true);
    await saveData('system', 'users_list', { list: users });
    renderListaUsuariosAdmin();
}

// Liga/desliga o robô da Sala do Futuro numa conta (pasta robo-sala-futuro/). Serve para
// marcar quais contas são do próprio dono do robô (ele usa outras para teste). O parecer
// SEI 015.00482917/2026-41-C01 só autoriza o uso pessoal: a máquina do robô ainda confere
// o uid numa lista própria (config.json -> uids_permitidos) e recusa qualquer outro.
async function alternarRoboSalaFuturoAdmin(id) {
    const data = await getData('system', 'users_list');
    const users = (data && data.list && Array.isArray(data.list)) ? data.list : [];
    const u = users.find(x => String(x.id) === String(id));
    if (!u) return;
    const ligar = !(u.roboSalaFuturo === true);
    if (ligar && !confirm('Ligar o robô da Sala do Futuro para ' + (u.nome || u.email) + '?\n\n' +
        'Use só nas SUAS contas: a autorização da SEDUC é para uso pessoal, com as suas credenciais e as suas turmas.\n' +
        'O uid desta conta também precisa estar em uids_permitidos no config.json da máquina do robô:\n\n' + (u.uid || '(conta sem uid)'))) return;
    u.roboSalaFuturo = ligar;
    await saveData('system', 'users_list', { list: users });
    renderListaUsuariosAdmin();
}

// ---------------------------------------------------------------------------
// ASSINATURA: os links de cobranca e a cortesia manual
// ---------------------------------------------------------------------------
// A partir da cobranca automatica, marcar contribuinte na mao virou EXCECAO: quem
// paga pelo cartao e' reconhecido pelo webhook (pasta assinatura/), que escreve
// `assinaturas/<uid>` com credencial de conta de servico. O que sobra para o painel
// e' (a) guardar os links de checkout e (b) conceder plano de cortesia.

const PLANOS_ADMIN = {
    free: { nome: 'Gratuito', valor: 0 },
    apoiase: { nome: 'Apoia-se', valor: 10 },
    professor: { nome: 'Professor', valor: 20 }
};

async function abrirModalAssinaturasAdmin() {
    let div = document.getElementById('modalAssinaturasAdmin');
    if (!div) {
        div = document.createElement('div');
        div.id = 'modalAssinaturasAdmin';
        div.className = 'modal';
        document.body.appendChild(div);
    }

    let cfg = null;
    try { cfg = await getData('assinaturas_config', 'publico'); } catch (e) {}
    const links = cfg || {};

    div.innerHTML = `
        <div class="modal-content" style="max-width:640px;">
            <div class="modal-header">
                <h2>💳 Assinaturas</h2>
                <button class="close-btn" onclick="closeModal('modalAssinaturasAdmin')">×</button>
            </div>
            <div style="padding:20px 25px;">
                <p style="font-size:13px; color:#3d4759; line-height:1.5;">
                    Cole aqui o link de checkout de cada plano criado no Mercado Pago
                    (Seu negócio &gt; Assinaturas &gt; criar plano). O app gruda no link o
                    <code>external_reference</code> com o uid de quem clicou — é assim que o
                    webhook sabe de quem é o pagamento.
                </p>
                <label style="display:block; margin-top:12px; font-size:13px;">💛 Apoia-se — R$ 10,00/mês
                    <input type="text" id="linkPlanoApoiase" style="width:100%; padding:8px;"
                           placeholder="https://www.mercadopago.com.br/subscriptions/checkout?preapproval_plan_id=..."
                           value="${(links.apoiase || '').replace(/"/g, '&quot;')}">
                </label>
                <label style="display:block; margin-top:10px; font-size:13px;">🎓 Professor — R$ 20,00/mês
                    <input type="text" id="linkPlanoProfessor" style="width:100%; padding:8px;"
                           placeholder="https://www.mercadopago.com.br/subscriptions/checkout?preapproval_plan_id=..."
                           value="${(links.professor || '').replace(/"/g, '&quot;')}">
                </label>
                <label style="display:block; margin-top:10px; font-size:13px;">⚙️ Endereço do serviço (webhook e cancelamento)
                    <input type="text" id="linkServicoAssinatura" style="width:100%; padding:8px;"
                           placeholder="https://seu-projeto.vercel.app/api"
                           value="${(links.servico || '').replace(/"/g, '&quot;')}">
                </label>
                <p style="font-size:11px; color:#5f6b7f; margin:4px 0 0 0;">
                    Sem isto, o botão "Cancelar assinatura" manda o professor cancelar na mão,
                    no painel do Mercado Pago, e o Pix volta a depender de link. Com isto, o
                    cancelamento e o QR Code do Pix acontecem dentro do sistema.
                    <br>
                    Pode ser <code>https://projeto.vercel.app</code> ou
                    <code>https://projeto.vercel.app/api</code> — os dois funcionam.
                </p>
                <div style="margin-top:16px; border-top:1px dashed #e3e8ef; padding-top:14px;">
                    <label style="display:block; font-size:13px;">⏰ Dias de carência após o vencimento
                        <input type="number" id="diasToleranciaAssinatura" min="0" max="60" step="1"
                               style="width:90px; padding:8px;" value="${Number(links.diasTolerancia) >= 0 ? Number(links.diasTolerancia) : 5}">
                    </label>
                    <p style="font-size:11px; color:#5f6b7f; margin:4px 0 0 0;">
                        Passado o vencimento + esta carência, o acesso premium e o selo de apoiador
                        <strong>caem automaticamente</strong> — sem depender de o Mercado Pago avisar.
                        A carência existe porque a cobrança recorrente não cai no minuto exato: o Mercado
                        Pago tenta de novo por alguns dias. Padrão: 5 dias.
                    </p>
                </div>

                <div style="margin-top:16px; border-top:1px dashed #e3e8ef; padding-top:14px;">
                    <div style="font-size:13px; font-weight:bold;">📱 Pacotes de apoio no Pix</div>
                    <p style="font-size:11px; color:#5f6b7f; margin:4px 0 8px 0;">
                        O Mercado Pago <strong>não faz cobrança recorrente no Pix</strong> — recorrência
                        automática lá é cartão. Então o Pix entra como pacote: o professor paga uma vez,
                        o apoio vale pelos meses escolhidos e vence sozinho. Um por linha, no formato
                        <code>plano;meses;valor</code> — por exemplo:<br>
                        <code>professor;3;60</code> &nbsp;(3 meses de Professor por R$ 60,00 no total)
                        <br><br>
                        <strong>Não precisa de link.</strong> Com o endereço do serviço preenchido acima,
                        o <strong>QR Code é gerado na hora</strong>, dentro do próprio sistema, com o valor
                        exato e já identificando quem está pagando. O dinheiro cai na conta do Mercado Pago
                        do projeto — a chave Pix é a que está cadastrada lá, e nenhuma chave passa por
                        este sistema.
                        <br><br>
                        Se quiser usar um link pronto em vez do QR, acrescente um quarto campo
                        (<code>professor;3;60;https://mpago.la/xxxx</code>) — mas ele precisa ser um
                        <strong>Link de pagamento</strong>, nunca o link do plano (aquele com
                        <code>preapproval_plan_id</code>, que só aceita cartão).
                    </p>
                    <textarea id="pacotesPixAssinatura" rows="4" style="width:100%; padding:8px; font-family:monospace; font-size:12px;"
                              placeholder="apoiase;3;30&#10;professor;3;60&#10;professor;12;240">${(Array.isArray(links.pacotesPix) ? links.pacotesPix : []).map(p => [p.plano, p.meses, p.valor].concat(p.link ? [p.link] : []).join(';')).join('\n')}</textarea>
                    <p style="font-size:11px; color:#5f6b7f; margin-top:6px;">
                        O que estiver aqui é o que o QR Code vai cobrar — o serviço lê estes pacotes
                        direto do banco. O valor nunca vem do navegador (senão daria para comprar
                        12 meses por um centavo), e só o super admin escreve nesta configuração.
                        <br>
                        <em>Não é preciso cadastrar nada na Vercel.</em> A variável
                        <code>MP_PACOTES_PIX</code> continua existindo como reserva, para o caso de
                        o banco não responder.
                    </p>
                </div>

                <button class="btn btn-primary" style="margin-top:14px;" onclick="salvarLinksAssinatura()">Salvar</button>

                <div style="margin-top:18px; border-top:1px dashed #e3e8ef; padding-top:14px; font-size:12px; color:#3d4759;">
                    <strong>Webhook</strong> (Mercado Pago &gt; Suas integrações &gt; Notificações):
                    aponte para o endereço publicado a partir da pasta <code>assinatura/</code>
                    (na Vercel, <code>https://&lt;projeto&gt;.vercel.app/api/webhook</code>) e marque os
                    eventos <em>Assinaturas</em>, <em>Pagamentos recorrentes</em> e <em>Pagamentos</em>.
                    O passo a passo está em <code>assinatura/LEIAME.md</code>.
                    <br>Se um aviso se perder, o plano sai do mesmo jeito: a varredura diária e o botão
                    "Já paguei" do professor perguntam direto ao Mercado Pago.
                </div>

                <div style="margin-top:14px; border-top:1px dashed #e3e8ef; padding-top:14px;">
                    <strong style="font-size:13px;">Pagamentos sem dono</strong>
                    <p style="font-size:11px; color:#5f6b7f; margin:4px 0 8px 0;">
                        Dinheiro que entrou sem dar para saber de quem é — quase sempre porque a pessoa pagou
                        com um e-mail do Mercado Pago diferente do que usa no EdiProf. Vincule à conta certa e o
                        plano sai na hora; as próximas cobranças da mesma assinatura já vão direto para ela.
                    </p>
                    <div id="listaSemDonoAdmin" style="font-size:12px; color:#5f6b7f;">Carregando...</div>
                </div>
                <div style="margin-top:12px; font-size:12px; color:#975a16; background:#fffaf0; border:1px solid #fbd38d; border-radius:6px; padding:10px;">
                    <strong>Plano antigo de R$ 7,00:</strong> cancele as assinaturas no painel do Mercado Pago.
                    Quem pagava vê, ao entrar, o aviso com as três saídas (continuar no gratuito,
                    Apoia-se ou Professor) — ninguém fica sem resposta.
                </div>

                <div style="margin-top:14px; border-top:1px dashed #e3e8ef; padding-top:14px;">
                    <button class="btn btn-secondary" onclick="migrarApoiadoresAntigos()">
                        💛 Migrar apoiadores marcados à mão
                    </button>
                    <p style="font-size:11px; color:#5f6b7f; margin:6px 0 0 0;">
                        O selo de apoiador agora vem <strong>só do pagamento confirmado</strong>. Quem foi marcado
                        à mão (campo antigo <code>contribuidor</code>) perde o selo até isto rodar: cada um vira
                        uma <strong>cortesia registrada</strong>, que a primeira cobrança de verdade substitui sozinha.
                        Rodar duas vezes não duplica nada.
                    </p>
                </div>
            </div>
        </div>`;
    showModal('modalAssinaturasAdmin');
    carregarPagamentosSemDonoAdmin();
}

// ----------------------------------------------------------------------------
// Pagamentos sem dono
// ----------------------------------------------------------------------------
// O webhook guarda em `assinaturas_sem_dono/` o pagamento que ele nao consegue ligar
// a ninguem. Antes isso ficava so' no banco, sem tela nenhuma: o dinheiro entrava, o
// plano nao saia, e nao havia por onde descobrir. Aqui o super admin ve e resolve.
async function carregarPagamentosSemDonoAdmin() {
    const alvo = document.getElementById('listaSemDonoAdmin');
    if (!alvo) return;
    if (typeof db === 'undefined' || !db) { alvo.textContent = 'Banco não conectado.'; return; }
    try {
        const snap = await db.collection('assinaturas_sem_dono').get();
        const itens = [];
        snap.forEach(d => itens.push(Object.assign({ _id: d.id }, d.data())));
        const abertos = itens.filter(i => !i.uidAtribuido);
        if (!abertos.length) {
            alvo.innerHTML = '✅ Nenhum pagamento esperando dono.' +
                (itens.length ? ' <span style="color:#a0aec0;">(' + itens.length + ' já vinculado(s))</span>' : '');
            return;
        }
        alvo.innerHTML = abertos.map(i => {
            const plano = (PLANOS_ADMIN[i.planoContratado || i.plano] || {}).nome || (i.planoContratado || i.plano || '?');
            const tipo = i.origem === 'pix'
                ? 'Pix, ' + (i.meses || '?') + ' mes(es)'
                : 'Cartão, ' + (i.status || '?');
            const quando = String(i.atualizadoEm || '').slice(0, 10).split('-').reverse().join('/');
            return `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px;
                                border:1px solid #e3e8ef; border-radius:6px; padding:8px; margin-bottom:6px;">
                        <div style="text-align:left;">
                            <strong>${escaparAdminTexto(plano)}</strong> — R$ ${Number(i.valor || 0).toFixed(2).replace('.', ',')}
                            (${escaparAdminTexto(tipo)})<br>
                            <span style="color:#5f6b7f;">pagador: ${escaparAdminTexto(i.email || '(sem e-mail)')} · ${quando}</span>
                        </div>
                        <div style="display:flex; gap:6px; flex-shrink:0;">
                            <button class="btn btn-sm btn-primary" onclick="vincularPagamentoSemDonoAdmin('${String(i._id).replace(/[^A-Za-z0-9_-]/g, '')}')">
                                Vincular a uma conta
                            </button>
                            <button class="btn btn-sm btn-secondary" title="Não é do EdiProf (outra automação da mesma conta do Mercado Pago)"
                                    onclick="descartarPagamentoSemDonoAdmin('${String(i._id).replace(/[^A-Za-z0-9_-]/g, '')}')">
                                Não é do EdiProf
                            </button>
                        </div>
                    </div>`;
        }).join('');
    } catch (e) {
        alvo.textContent = 'Não consegui ler: ' + (e && e.message ? e.message : e);
    }
}

function escaparAdminTexto(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Pagamento de OUTRA automacao da mesma conta do Mercado Pago, que a versao antiga do
// servico guardou aqui por engano. Hoje o servico ja' nem olha para eles; isto so'
// limpa o que ficou.
async function descartarPagamentoSemDonoAdmin(docId) {
    if (!confirm('Descartar este registro?\n\nUse quando o pagamento não é do EdiProf ' +
                 '(veio de outra automação da mesma conta do Mercado Pago). Nada é cobrado nem estornado.')) return;
    try {
        await db.collection('assinaturas_sem_dono').doc(String(docId)).delete();
        carregarPagamentosSemDonoAdmin();
    } catch (e) {
        alert('Não consegui descartar: ' + (e && e.message ? e.message : e));
    }
}

async function vincularPagamentoSemDonoAdmin(docId) {
    const refParado = db.collection('assinaturas_sem_dono').doc(String(docId));
    const parado = (await refParado.get()).data();
    if (!parado) { alert('Este registro não existe mais.'); return; }

    const email = (prompt('E-mail da conta no EdiProf que fez este pagamento' +
        (parado.email ? ' (o pagador usou ' + parado.email + ')' : '') + ':') || '').trim().toLowerCase();
    if (!email) return;

    const lista = await getData('system', 'users_list');
    const pessoa = ((lista && lista.list) || []).find(u => String(u.email || '').trim().toLowerCase() === email);
    const uid = pessoa && String(pessoa.uid || pessoa.id || '');
    if (!uid) {
        alert('Não achei conta com o e-mail ' + email + ' (ou ela ainda não tem uid — rode "Sincronizar UIDs").');
        return;
    }
    if (!confirm('Vincular este pagamento a ' + (pessoa.nome || email) + '?')) return;

    try {
        const refAssinatura = db.collection('assinaturas').doc(uid);
        const atual = (await refAssinatura.get()).data() || null;
        const agora = Date.now();
        let novo;

        if (parado.origem === 'pix') {
            // Mesma conta do servidor (regras.mjs: montarApoioPix): os meses somam a
            // partir do que a pessoa ja' tinha, e o mesmo Pix nao credita duas vezes.
            const creditados = (atual && Array.isArray(atual.pagamentosCreditados)) ? atual.pagamentosCreditados.map(String) : [];
            if (parado.ultimoPagamentoId && creditados.indexOf(String(parado.ultimoPagamentoId)) !== -1) {
                alert('Este Pix já foi creditado nesta conta.');
            } else {
                const jaTinha = Date.parse((atual && atual.validoAte) || '');
                const fim = new Date(isFinite(jaTinha) && jaTinha > agora ? jaTinha : agora);
                fim.setMonth(fim.getMonth() + (Math.round(Number(parado.meses)) || 0));
                const ordem = { free: 0, apoiase: 1, professor: 2 };
                const planoAtual = (atual && atual.status === 'ativa') ? (atual.plano || 'free') : 'free';
                const plano = (ordem[planoAtual] || 0) > (ordem[parado.plano] || 0) ? planoAtual : parado.plano;
                novo = {
                    uid: uid, plano: plano, planoContratado: plano, status: 'ativa',
                    valor: Number(parado.valor) || 0, meses: Number(parado.meses) || 0,
                    validoAte: fim.toISOString(), legado: false, email: parado.email || '',
                    ultimoPagamento: new Date(agora).toISOString(),
                    ultimoPagamentoId: String(parado.ultimoPagamentoId || ''),
                    pagamentosCreditados: creditados.concat([String(parado.ultimoPagamentoId || '')]).filter(Boolean).slice(-50),
                    origem: 'pix', versaoMs: agora, atualizadoEm: new Date(agora).toISOString(),
                    vinculadoPor: (currentUser && currentUser.email) || 'super_admin'
                };
            }
        } else {
            // Cartao: o registro ja' e' o retrato da assinatura que o servidor montou.
            novo = Object.assign({}, parado, {
                uid: uid,
                vinculadoPor: (currentUser && currentUser.email) || 'super_admin'
            });
            delete novo._id;
            delete novo.uidAtribuido;
        }

        if (novo) {
            await refAssinatura.set(novo, { merge: true });
            if (novo.status === 'ativa' && novo.plano !== 'free') {
                await db.collection('contribuintes').doc(uid).set({
                    uid: uid,
                    nome: abreviarNomeApoiador(pessoa.nome || ''),
                    schoolId: String(pessoa.schoolId || ''),
                    desde: new Date(agora).toISOString()
                });
            }
        }
        // O vinculo FICA guardado: e' por ele que a proxima cobranca desta assinatura
        // (que vai chegar tao sem referencia quanto esta) acha o dono sozinha.
        await refParado.set({
            uidAtribuido: uid,
            vinculadoEm: new Date(agora).toISOString(),
            vinculadoPor: (currentUser && currentUser.email) || 'super_admin'
        }, { merge: true });

        if (novo) alert('Pronto: pagamento vinculado a ' + (pessoa.nome || email) + '. O plano já vale.');
        carregarPagamentosSemDonoAdmin();
    } catch (e) {
        alert('Não consegui vincular: ' + (e && e.message ? e.message : e));
    }
}

async function salvarLinksAssinatura() {
    const apoiase = (document.getElementById('linkPlanoApoiase').value || '').trim();
    const professor = (document.getElementById('linkPlanoProfessor').value || '').trim();
    const servico = (document.getElementById('linkServicoAssinatura').value || '').trim().replace(/\/$/, '');

    // Link de cobranca e' dinheiro dos professores: recusamos qualquer coisa que nao
    // seja um endereco https do proprio Mercado Pago.
    // Link de cobranca e' dinheiro dos professores: recusamos o que nao for endereco
    // https do Mercado Pago. `mpago.la` entra na lista porque e' o encurtador OFICIAL
    // deles — e' o formato em que sai todo link de pagamento, entao exigir
    // "mercadopago.com" rejeitava justamente o link certo.
    const valido = (u) => !u || /^https:\/\/([a-z0-9.-]*mercadopago\.com(\.br)?|mpago\.la)\//i.test(u);
    if (!valido(apoiase) || !valido(professor)) {
        alert('O link precisa começar com https:// e apontar para o Mercado Pago ' +
              '(mercadopago.com.br ou mpago.la).');
        return;
    }

    // Um link de ASSINATURA leva ao checkout recorrente, que so' aceita cartao.
    const ehAssinatura = (u) => /preapproval_plan_id=|\/subscriptions\/checkout/i.test(String(u || ''));

    // No campo do cartao esperamos justamente um link de assinatura. Aqui só avisamos,
    // sem travar: o Mercado Pago tambem encurta link de plano, e um `mpago.la` de
    // assinatura e' indistinguivel de um de pagamento avulso pela URL.
    for (const [nome, link] of [['Apoia-se', apoiase], ['Professor', professor]]) {
        if (link && !ehAssinatura(link) && link.indexOf('mpago.la') === -1) {
            if (!confirm('O link do plano ' + nome + ' não parece ser de assinatura ' +
                         '(o normal contém "preapproval_plan_id").\n\n' +
                         'Se for um link de pagamento avulso, a cobrança NÃO vai se repetir todo mês ' +
                         'e o professor vai perder o acesso no vencimento.\n\nSalvar assim mesmo?')) {
                return;
            }
        }
    }
    // O endereco do servico recebe o cracha da sessao do professor: se apontar para
    // um lugar errado, esse cracha vai parar na mao de outra pessoa. Exigimos https.
    if (servico && !/^https:\/\/[a-z0-9.-]+\//i.test(servico + '/')) {
        alert('O endereço do serviço precisa começar com https://');
        return;
    }
    const dias = Number(document.getElementById('diasToleranciaAssinatura').value);
    if (!isFinite(dias) || dias < 0 || dias > 60) {
        alert('A carência precisa ser um número de 0 a 60 dias.');
        return;
    }

    // Os pacotes de Pix, um por linha: plano;meses;valor;link
    const pacotesPix = [];
    const linhas = (document.getElementById('pacotesPixAssinatura').value || '')
        .split('\n').map(l => l.trim()).filter(Boolean);
    for (const linha of linhas) {
        const [plano, meses, valor, link] = linha.split(';').map(x => (x || '').trim());
        if (!PLANOS_ADMIN[plano] || plano === 'free') {
            alert('Linha do Pix com plano inválido (use apoiase ou professor):\n\n' + linha);
            return;
        }
        if (!(Number(meses) >= 1) || !(Number(valor) > 0)) {
            alert('Linha do Pix com meses ou valor inválido:\n\n' + linha);
            return;
        }
        // O link e' OPCIONAL: com o serviço configurado, o QR Code nasce nele.
        if (link && !valido(link)) {
            alert('O link do Pix precisa ser um endereço https do Mercado Pago ' +
                  '(mercadopago.com.br ou mpago.la):\n\n' + linha);
            return;
        }
        // O ERRO QUE ESTE BLOQUEIO EVITA: colar aqui o link do PLANO (cartão).
        // Assinatura recorrente no Mercado Pago só aceita cartão — Pix não existe
        // nesse fluxo. Pior que não funcionar: o professor que clicasse em
        // "3 meses / R$ 60" cairia num checkout de R$ 10 por mês, no cartão,
        // recorrente. Valor errado e cobrança automática que ele não pediu.
        if (link && ehAssinatura(link)) {
            alert('Este link é de ASSINATURA no cartão, não serve como pacote de Pix:\n\n' + linha +
                  '\n\nAssinatura recorrente do Mercado Pago só aceita cartão. Para o Pix, crie um ' +
                  '"Link de pagamento" (Seu negócio → Link de pagamento), com o valor total do pacote. ' +
                  'Ele sai no formato https://mpago.la/... e aceita Pix.');
            return;
        }
        const pacote = { plano: plano, meses: Number(meses), valor: Number(valor) };
        if (link) pacote.link = link;
        pacotesPix.push(pacote);
    }

    // Pacote sem link e sem serviço nao tem como virar pagamento nenhum.
    const semCaminho = pacotesPix.filter(p => !p.link).length > 0 && !servico;
    if (semCaminho) {
        alert('Há pacotes de Pix sem link, e o endereço do serviço está vazio.\n\n' +
              'Sem um dos dois não há como gerar o pagamento. Preencha o endereço do serviço ' +
              '(recomendado — o QR Code nasce nele) ou acrescente o link de pagamento em cada linha.');
        return;
    }

    try {
        await saveData('assinaturas_config', 'publico', {
            apoiase: apoiase, professor: professor, servico: servico,
            diasTolerancia: dias, pacotesPix: pacotesPix,
            atualizadoEm: new Date().toISOString()
        });
        alert('Configuração salva. Os professores já veem os planos, o Pix e a carência nova ' +
              'ao abrir o pop-up de apoio.');
        closeModal('modalAssinaturasAdmin');
    } catch (e) {
        alert('Não consegui salvar: ' + (e && e.message ? e.message : e));
    }
}

// SERVIDOR DO "BAIXAR VIDEO POR LINK" (Ferramentas -> Video).
//
// O navegador sozinho nao consegue tirar o arquivo de uma pagina de video: quem faz
// isso e' um servidor cobalt (ver servidor-video/LEIAME.md). O endereco mora em
// assinaturas_config/video — mesma colecao dos links de cobranca, que so' o super
// admin escreve. A chave, se houver, fica legivel para quem abre o site (ela vai no
// pedido do navegador de qualquer jeito); o que protege o servidor e' o CORS dele.
async function abrirModalDownloadVideoAdmin() {
    let div = document.getElementById('modalDownloadVideoAdmin');
    if (!div) {
        div = document.createElement('div');
        div.id = 'modalDownloadVideoAdmin';
        div.className = 'modal';
        document.body.appendChild(div);
    }
    let cfg = null;
    try { cfg = await getData('assinaturas_config', 'video'); } catch (e) {}
    const servidores = (cfg && Array.isArray(cfg.servidores)) ? cfg.servidores : [];
    const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const linha = (i) => `
        <div style="display:grid; grid-template-columns:1fr 160px; gap:8px; margin-top:8px;">
            <input type="text" id="videoServidorUrl${i}" placeholder="https://seu-servidor.onrender.com" style="padding:8px;"
                   value="${esc(servidores[i] && servidores[i].url)}">
            <input type="text" id="videoServidorChave${i}" placeholder="chave (opcional)" style="padding:8px;"
                   value="${esc(servidores[i] && servidores[i].chave)}">
        </div>`;
    div.innerHTML = `
        <div class="modal-content" style="max-width:640px;">
            <div class="modal-header">
                <h2>🎬 Download de vídeo</h2>
                <button class="close-btn" onclick="closeModal('modalDownloadVideoAdmin')">×</button>
            </div>
            <div style="padding:20px 25px;">
                <p style="font-size:13px; color:#3d4759; line-height:1.5;">
                    Endereço do servidor que resolve os links em <strong>Ferramentas → Vídeo → Baixar vídeo por link</strong>.
                    Sem ele, só funcionam links diretos para o arquivo (.mp4, .webm). Como publicar o servidor:
                    <code>servidor-video/LEIAME.md</code> no repositório.
                </p>
                <label style="display:block; margin-top:12px; font-size:13px;">Servidores (o primeiro que responder é usado; o segundo é reserva)</label>
                ${linha(0)}${linha(1)}
                <div id="videoServidorTeste" style="font-size:12px; margin-top:10px; line-height:1.5;"></div>
                <div style="display:flex; gap:10px; justify-content:flex-end; margin-top:16px;">
                    <button class="btn btn-secondary" onclick="testarServidoresVideoAdmin()">Testar</button>
                    <button class="btn btn-primary" onclick="salvarServidoresVideoAdmin()">Salvar</button>
                </div>
            </div>
        </div>`;
    showModal('modalDownloadVideoAdmin');
}

function _servidoresVideoDoFormulario() {
    const lista = [];
    for (let i = 0; i < 2; i++) {
        const url = (document.getElementById('videoServidorUrl' + i).value || '').trim().replace(/\/+$/, '');
        const chave = (document.getElementById('videoServidorChave' + i).value || '').trim();
        if (url) lista.push({ url: url, chave: chave });
    }
    return lista;
}

async function testarServidoresVideoAdmin() {
    const caixa = document.getElementById('videoServidorTeste');
    const lista = _servidoresVideoDoFormulario();
    if (!lista.length) { caixa.textContent = 'Preencha pelo menos um endereço.'; return; }
    if (!window.VIDEOOPS) { caixa.textContent = 'O motor de vídeo não carregou; recarregue a página.'; return; }
    caixa.textContent = 'Testando...';
    const linhas = [];
    for (const s of lista) {
        const r = await VIDEOOPS.testarServidor(s);
        linhas.push((r.ok ? '✅ ' : '❌ ') + s.url + ' — ' + r.motivo);
    }
    caixa.innerHTML = linhas.map(l => '<div>' + l.replace(/</g, '&lt;') + '</div>').join('');
}

async function salvarServidoresVideoAdmin() {
    const lista = _servidoresVideoDoFormulario();
    if (lista.some(s => !/^https:\/\/[a-z0-9.-]+(:\d+)?(\/|$)/i.test(s.url))) {
        alert('O endereço precisa começar com https:// (o site é https e o navegador recusa servidor http).');
        return;
    }
    try {
        await saveData('assinaturas_config', 'video', { servidores: lista, atualizadoEm: new Date().toISOString() });
        if (window.VIDEOOPS && VIDEOOPS.esquecerServidores) VIDEOOPS.esquecerServidores();
        alert(lista.length ? 'Salvo. O "Baixar vídeo por link" já usa este servidor.' : 'Salvo sem servidor: só links diretos funcionam.');
        closeModal('modalDownloadVideoAdmin');
    } catch (e) {
        alert('Não consegui salvar: ' + (e && e.message ? e.message : e));
    }
}

// MIGRACAO DOS APOIADORES MARCADOS A MAO.
//
// O selo de apoiador passou a sair SO' de `assinaturas/<uid>` — documento que
// nenhuma conta comum escreve. O campo antigo (`contribuidor`, em system/users_list)
// deixou de conceder qualquer coisa, porque aquele documento aceita escrita de
// qualquer conta logada: dava para pendurar o selo no proprio nome pelo console.
//
// Consequencia justa, mas indesejada: quem foi marcado a mao perde o selo no
// instante em que a versao nova entra no ar. Esta funcao transforma cada marca
// antiga numa CORTESIA REGISTRADA, com `versaoMs: 0` — assim a primeira notificacao
// de pagamento de verdade passa por cima dela sem briga.
async function migrarApoiadoresAntigos() {
    const dados = await getData('system', 'users_list');
    const lista = (dados && Array.isArray(dados.list)) ? dados.list : [];
    const antigos = lista.filter(u => u && u.contribuidor === true && (u.uid || u.id));

    if (antigos.length === 0) {
        alert('Nenhum apoiador marcado à mão encontrado. Nada a migrar.');
        return;
    }
    const semUid = antigos.filter(u => !u.uid).length;
    const aviso = 'Encontrei ' + antigos.length + ' apoiador(es) marcado(s) à mão.\n\n' +
        'Cada um vai receber uma cortesia registrada no plano Apoia-se, para não perder o selo ' +
        'enquanto decide se migra para um plano novo.' +
        (semUid ? '\n\nAtenção: ' + semUid + ' conta(s) sem uid do Firebase serão puladas ' +
                  '(rode "Sincronizar UIDs" antes para incluí-las).' : '') +
        '\n\nPosso seguir?';
    if (!confirm(aviso)) return;

    let feitos = 0, pulados = 0, falhas = 0;
    for (const u of antigos) {
        const uid = String(u.uid || '');
        if (!uid) { pulados++; continue; }
        try {
            // Nao mexe em quem ja' tem assinatura (paga ou cortesia): o registro
            // existente vale mais que a marca antiga.
            const jaTem = await getData('assinaturas', uid);
            if (jaTem && jaTem.status) { pulados++; continue; }

            await saveData('assinaturas', uid, {
                uid: uid,
                plano: 'apoiase',
                planoContratado: 'apoiase',
                status: 'ativa',
                valor: 0,
                legado: true,           // faz o aviso de encerramento aparecer para ele
                origem: 'cortesia',
                versaoMs: 0,            // a cobranca de verdade substitui sem briga
                concedidoPor: (currentUser && currentUser.email) || 'super_admin',
                motivo: 'apoiador do plano antigo de R$ 7,00, marcado a mao',
                atualizadoEm: new Date().toISOString()
            });
            await saveData('contribuintes', uid, {
                uid: uid,
                nome: abreviarNomeApoiador(u.nome),
                schoolId: String(u.schoolId || ''),
                desde: new Date().toISOString()
            });
            feitos++;
        } catch (e) {
            console.warn('[Assinaturas] Falha ao migrar', uid, e);
            falhas++;
        }
    }
    alert('Migração concluída.\n\n' + feitos + ' apoiador(es) com cortesia registrada.\n' +
          pulados + ' pulado(s) (sem uid ou já com assinatura).\n' +
          (falhas ? falhas + ' falha(s) — veja o console.' : 'Nenhuma falha.'));
}

// Mesmo formato que o webhook usa ao montar a vitrine: "Ana Carolina Souza" -> "Ana S."
function abreviarNomeApoiador(nome) {
    const partes = String(nome || '').trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return 'Professor(a)';
    if (partes.length === 1) return partes[0];
    return partes[0] + ' ' + partes[partes.length - 1].charAt(0).toUpperCase() + '.';
}

// Concede (ou tira) um plano na mao. Usado para cortesia, parceria e teste.
// O documento fica com `versaoMs: 0`, entao a primeira notificacao real do Mercado
// Pago passa por cima dele sem briga.
async function definirPlanoUsuarioAdmin(uid, nome) {
    if (!uid) {
        alert('Esta conta ainda não tem uid do Firebase Auth. Rode "Sincronizar UIDs" antes.');
        return;
    }
    const escolha = prompt('Plano de cortesia para ' + nome + ':\n\n' +
        '1 - Gratuito (remove a cortesia)\n' +
        '2 - Apoia-se (R$ 10,00)\n' +
        '3 - Professor (R$ 20,00, com premium)\n\n' +
        'Digite 1, 2 ou 3:');
    if (!escolha) return;

    const plano = ({ '1': 'free', '2': 'apoiase', '3': 'professor' })[String(escolha).trim()];
    if (!plano) { alert('Opção inválida.'); return; }

    try {
        await saveData('assinaturas', String(uid), {
            uid: String(uid),
            plano: plano,
            planoContratado: plano,
            status: plano === 'free' ? 'cancelada' : 'ativa',
            valor: PLANOS_ADMIN[plano].valor,
            legado: false,
            origem: 'cortesia',
            versaoMs: 0,
            concedidoPor: (currentUser && currentUser.email) || 'super_admin',
            atualizadoEm: new Date().toISOString()
        });
        // A vitrine de contribuintes acompanha: cortesia concedida aparece na lista,
        // cortesia retirada sai dela.
        if (plano === 'free') {
            try { await db.collection('contribuintes').doc(String(uid)).delete(); } catch (e) {}
        } else {
            const dados = await getData('system', 'users_list');
            const pessoa = ((dados && dados.list) || []).find(u => String(u.uid || '') === String(uid));
            await saveData('contribuintes', String(uid), {
                uid: String(uid),
                nome: abreviarNomeApoiador((pessoa && pessoa.nome) || nome),
                schoolId: String((pessoa && pessoa.schoolId) || ''),
                desde: new Date().toISOString()
            });
        }
        alert('Pronto: ' + nome + ' está no plano ' + PLANOS_ADMIN[plano].nome + '.');
        renderListaUsuariosAdmin();
    } catch (e) {
        alert('Não consegui gravar a assinatura: ' + (e && e.message ? e.message : e));
    }
}

function abrirModalUsuarioAdmin() {
    document.getElementById('adminUsuarioId').value = '';
    document.getElementById('adminUsuarioNome').value = '';
    document.getElementById('adminUsuarioEmail').value = '';
    document.getElementById('adminUsuarioSenha').value = '';
    
    const selectRole = document.getElementById('adminUsuarioRole');
    selectRole.innerHTML = `
        <option value="professor">Professor</option>
        <option value="gestor">Gestor</option>
        <option value="aee">AEE</option>
        <option value="projeto">Projeto</option>
    `;
    document.getElementById('adminUsuarioRole').value = 'professor';
    document.getElementById('tituloModalUsuarioAdmin').textContent = 'Novo Usuário';
    alert('A criação de novos usuários deve ser feita pela tela pública de "Cadastro" para garantir a segurança da senha.');
    // A criação direta pelo admin não é segura no lado do cliente.
    showModal('modalAdminUsuario');
}

// [NOVO] Função para abrir modal de edição
async function editarUsuarioAdmin(id) {
    const data = await getData('system', 'users_list');
    const users = (data && data.list) ? data.list : [];
    const user = users.find(u => u.id == id);

    if (user) {
        const selectRole = document.getElementById('adminUsuarioRole');
        selectRole.innerHTML = `
            <option value="professor">Professor</option>
            <option value="gestor">Gestor</option>
            <option value="aee">AEE</option>
            <option value="projeto">Projeto</option>
        `;

        document.getElementById('adminUsuarioId').value = user.id;
        document.getElementById('adminUsuarioNome').value = user.nome;
        document.getElementById('adminUsuarioEmail').value = user.email;
        document.getElementById('adminUsuarioRole').value = user.role || 'professor';
        
        // Senha não é editável por aqui no modo Firebase
        const senhaInput = document.getElementById('adminUsuarioSenha');
        senhaInput.value = '';
        senhaInput.placeholder = 'Gerenciado pelo Auth (Inalterável aqui)';
        senhaInput.disabled = true;

        document.getElementById('tituloModalUsuarioAdmin').textContent = 'Editar Usuário';
        showModal('modalAdminUsuario');
    }
}

async function salvarUsuarioAdmin(e) {
    e.preventDefault();
    const id = document.getElementById('adminUsuarioId').value;
    const nome = document.getElementById('adminUsuarioNome').value;
    const email = document.getElementById('adminUsuarioEmail').value.trim().toLowerCase();
    const senha = document.getElementById('adminUsuarioSenha').value;
    const role = document.getElementById('adminUsuarioRole').value;

    const data = await getData('system', 'users_list');
    const users = (data && data.list && Array.isArray(data.list)) ? data.list : [];

    if (id) {
        const u = users.find(x => x.id == id);
        if (u) {
            u.nome = nome;
            u.email = email;
            // Se estiver editando, não mexe na senha (segurança do Auth)
            if (senha && !USE_FIREBASE) u.senha = senha;
            u.role = role;
            if (!u.schoolId && escolaAtualAdmin) u.schoolId = escolaAtualAdmin;
            // [SEGURANÇA] O admin é a autoridade máxima: ao editar/estabelecer um usuário,
            // considera-se o acesso liberado (evita travar gestores no gate de aprovação).
            u.approved = true;
            u.rejected = false;
        }
    } else {
        if (users.find(u => u.email === email)) {
            alert('Email já cadastrado!');
            return;
        }
        // [SEGURANÇA] Nunca gravar senha em texto claro aqui - ver comentário em core.js fazerCadastro.
        // A criação de novos usuários deve ser feita pela tela de cadastro pública
        // para que o Firebase Auth possa lidar com a senha de forma segura.
        alert('Função desativada. Use a tela de "Cadastro" pública para criar novos usuários.');
        closeModal('modalAdminUsuario');
        return;
    }

    await saveData('system', 'users_list', { list: users });
    // [SEGURANÇA] O admin é autoridade máxima: reflete a liberação no documento de acesso
    // (access/{uid}) usado pelas Regras do Firestore. Vale para usuários criados após a
    // adoção do Firebase Auth, cujo id coincide com o uid.
    if (id) {
        const u = users.find(x => x.id == id);
        if (u) {
            await gravarAcessoUsuario(u.uid || u.id, {
                approved: true,
                role: u.role || 'professor',
                schoolId: u.schoolId,
                email: u.email || ''
            });
        }
    }
    closeModal('modalAdminUsuario');
    renderListaUsuariosAdmin();
}

async function excluirUsuarioAdmin(id) {
    if (confirm('Tem certeza que deseja excluir este usuário?')) {
        const data = await getData('system', 'users_list');
        let users = (data && data.list && Array.isArray(data.list)) ? data.list : [];
        users = users.filter(u => u.id != id);
        await saveData('system', 'users_list', { list: users });
        renderListaUsuariosAdmin();
    }
}

// [NOVO] Função para resetar senha via Firebase Auth
async function resetarSenhaAuth(email) {
    // Verifica se está usando Firebase
    if (typeof firebase === 'undefined' || (typeof USE_FIREBASE !== 'undefined' && !USE_FIREBASE)) {
        alert('No modo Local (Offline), você pode alterar a senha clicando no botão de Editar (lápis) e mudando o texto manualmente.');
        return;
    }

    if (!confirm(`Deseja enviar um e-mail de redefinição de senha para:\n${email}?`)) return;

    try {
        await firebase.auth().sendPasswordResetEmail(email);
        alert(`✅ Sucesso!\n\nUm e-mail foi enviado para ${email} com um link para ele criar uma nova senha.`);
    } catch (error) {
        console.error("Erro reset senha:", error);
        if (error.code === 'auth/user-not-found') {
            alert('Erro: Este usuário existe na sua lista, mas não foi encontrado no Firebase Auth.\n\nUse o botão "Migrar Usuários" na aba de Backup.');
        } else {
            alert('Erro ao enviar e-mail: ' + error.message);
        }
    }
}

async function sincronizarUIDsERemoverSenhas() {
    if (!USE_FIREBASE || typeof firebase === 'undefined') return alert('Firebase não está ativo.');
    if (!confirm('ATENÇÃO: Este processo irá logar em cada conta para obter o ID de segurança (UID) e REMOVER a senha do banco de dados. É um passo CRUCIAL para a segurança.\n\nO processo pode demorar. Abra o console (F12) para ver o progresso.\n\nContinuar?')) return;

    const usersData = await getData('system', 'users_list');
    if (!usersData || !usersData.list) return alert('Lista de usuários não encontrada.');
    const users = usersData.list;

    console.log(`🚀 Iniciando sincronização de ${users.length} usuários...`);
    let sucessos = 0;
    let erros = 0;
    let jaSincronizados = 0;
    let alterado = false;

    // Precisamos da senha do admin para re-logar no final do processo
    const adminEmail = currentUser.email;
    const adminPass = prompt(`Para re-autenticar no final, por favor, insira a senha do Super Admin (${adminEmail}):`);
    if (!adminPass) return alert('Senha do admin necessária para continuar.');

    for (const u of users) {
        // Pula o super admin hardcoded e usuários já limpos
        if (u.id === 'admin' || (u.uid && !u.hasOwnProperty('senha'))) {
            console.log(`ℹ️ Já limpo/ignorado: ${u.email}`);
            jaSincronizados++;
            continue;
        }

        if (!u.email || !u.senha) {
            console.warn(`⚠️ Pulado (sem email/senha): ${u.nome}`);
            if (u.senha) delete u.senha; // Limpa mesmo se não tiver email
            continue;
        }

        try {
            const userCredential = await firebase.auth().signInWithEmailAndPassword(u.email, u.senha);
            const userAuth = userCredential.user;

            console.log(`✅ Logado como ${u.email}, UID: ${userAuth.uid}`);
            u.uid = userAuth.uid; // Adiciona o UID
            delete u.senha;       // REMOVE A SENHA
            alterado = true;
            sucessos++;

            await firebase.auth().signOut(); // Desloga para o próximo

        } catch (e) {
            console.error(`❌ Erro ao logar em ${u.email}:`, e.message);
            erros++;
            if (firebase.auth().currentUser) await firebase.auth().signOut();
        }
    }

    if (alterado) {
        console.log(`💾 Salvando lista de usuários atualizada no banco de dados...`);
        await saveData('system', 'users_list', { list: users });
    }

    alert(`Sincronização Finalizada!\n\n✅ Sincronizados e Limpos: ${sucessos}\nℹ️ Já estavam OK: ${jaSincronizados}\n❌ Erros: ${erros}\n\nO sistema será recarregado.`);
    location.reload();
}

// --- BACKUP E MIGRAÇÃO ---
function renderBackupOptions() {
    // Cria a tela de backup se não existir
    if (!document.getElementById('adminBackupScreen')) {
        const div = document.createElement('div');
        div.id = 'adminBackupScreen';
        div.style.display = 'none';
        div.innerHTML = `
            <div class="card" style="margin-top: 20px; border-left: 5px solid #805ad5;">
                <h2>💾 Backup e Migração de Dados</h2>
                <p>Use esta ferramenta para transferir dados do seu computador (Local) para a internet (Firebase) ou para fazer cópias de segurança.</p>
                
                <div style="display: flex; gap: 20px; margin-top: 20px; flex-wrap: wrap;">
                    <div style="flex: 1; background: #f6f8fb; padding: 15px; border-radius: 8px; border: 1px solid #e3e8ef;">
                        <h3>1. Exportar (Baixar)</h3>
                        <p style="font-size: 13px; color: #5f6b7f;">Gera um arquivo com todos os dados atuais deste navegador.</p>
                        <button class="btn btn-primary" onclick="exportarDadosSistema()">⬇️ Baixar Arquivo de Dados</button>
                    </div>

                    <div style="flex: 1; background: #f6f8fb; padding: 15px; border-radius: 8px; border: 1px solid #e3e8ef;">
                        <h3>2. Importar (Subir)</h3>
                        <p style="font-size: 13px; color: #5f6b7f;">Envia os dados de um arquivo para o sistema atual (Local ou Firebase).</p>
                        <input type="file" id="fileBackupImport" accept=".json" style="margin-bottom: 10px;">
                        <button class="btn btn-success" onclick="importarDadosSistema()">⬆️ Importar e Salvar</button>
                    </div>

                    <div style="flex: 1; background: #fffaf0; padding: 15px; border-radius: 8px; border: 1px solid #fbd38d;">
                        <h3>3. Migração Auth</h3>
                        <p style="font-size: 13px; color: #5f6b7f;">Cria usuários no Firebase Auth baseados na lista atual.</p>
                        <button class="btn btn-warning" onclick="migrarUsuariosParaFirebase()">🚀 Migrar Usuários para Auth</button>
                    </div>

                    <div style="flex: 1; background: #edf3fd; padding: 15px; border-radius: 8px; border: 1px solid #d3e2fa;">
                        <h3>4. Migração de Dados (Perfis)</h3>
                        <p style="font-size: 13px; color: #5f6b7f;">Recupera listas de alunos de perfis AEE/Projeto que foram salvas individualmente antes da mudança para o modo compartilhado.</p>
                        <button class="btn btn-info" onclick="migrarDadosAEECompartilhado()">🚀 Migrar Dados AEE/Projeto</button>
                    </div>

                    <div style="flex: 1; background: #fff5f5; padding: 15px; border-radius: 8px; border: 1px solid #feb2b2;">
                        <h3>🔐 Chave de Suporte</h3>
                        <p style="font-size: 13px; color: #5f6b7f;">Permite recuperar o backup de um professor que perdeu o acesso. Gere o par uma vez e <strong>guarde o arquivo .pem</strong>: ele não pode ser gerado de novo.</p>
                        <div id="statusChaveSuporte" style="font-size:12px; color:#5f6b7f; margin-bottom:8px;"></div>
                        <button class="btn btn-danger" onclick="gerarChaveSuporteAdmin()">🔐 Gerar par de chaves</button>
                    </div>

                    <div style="flex: 1; background: #faf5ff; padding: 15px; border-radius: 8px; border: 1px solid #d6bcfa;">
                        <h3>🔑 Chaves de IA</h3>
                        <p style="font-size: 13px; color: #5f6b7f;">Gerencie as chaves de API (Gemini/OpenAI/Groq/Nvidia) usadas pelo Estagiário IA e pela extração de notas.</p>
                        <button class="btn btn-primary" onclick="renderChavesIAScreen()">🔑 Gerenciar Chaves</button>
                    </div>

                    <div style="flex: 1; background: #f0fff4; padding: 15px; border-radius: 8px; border: 1px solid #9ae6b4;">
                        <h3>📚 Base Curricular Oficial</h3>
                        <p style="font-size: 13px; color: #5f6b7f;">Envie a planilha de escopo-sequência e os PDFs oficiais (Cadernos, Material Digital, Guia Priorizado) que o Estagiário IA usa como fonte de verdade.</p>
                        <button class="btn btn-success" onclick="abrirModalBaseCurricular()">📚 Gerenciar Base Curricular</button>
                    </div>
                </div>
            </div>
        `;
        document.querySelector('#adminContainer .container').appendChild(div);
    }

    // Diz se a chave de suporte já está instalada — sem ela os backups sobem sem
    // rede de socorro, e isso precisa ficar visível, não escondido.
    if (typeof mostrarStatusChaveSuporte === 'function') mostrarStatusChaveSuporte();

    // Adiciona botão no header se não existir
    const header = document.querySelector('#adminContainer header div');
    if (!document.getElementById('btnNavBackup')) {
        const btn = document.createElement('button');
        btn.id = 'btnNavBackup';
        btn.className = 'btn btn-secondary';
        btn.style.marginRight = '10px';
        btn.textContent = '💾 Migração';
        btn.onclick = () => {
            document.getElementById('adminEscolasScreen').style.display = 'none';
            document.getElementById('adminEscolaDetalheScreen').style.display = 'none';
            document.getElementById('adminBackupScreen').style.display = 'block';
            if (document.getElementById('adminChavesIAScreen')) document.getElementById('adminChavesIAScreen').style.display = 'none';
            if (document.getElementById('adminFinanceiroScreen')) document.getElementById('adminFinanceiroScreen').style.display = 'none';
        };
        header.insertBefore(btn, header.lastElementChild); // Antes do Sair
    }
}

function exportarDadosSistema() {
    const backup = {};
    // Coleta tudo do LocalStorage que pertence ao app
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith('app_') || key === 'users_list' || key === 'schools_list') {
            backup[key] = JSON.parse(localStorage.getItem(key));
        }
    }
    
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backup));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute("href", dataStr);
    downloadAnchorNode.setAttribute("download", "profsis_backup_" + new Date().toISOString().slice(0,10) + ".json");
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
}

async function importarDadosSistema() {
    const fileInput = document.getElementById('fileBackupImport');
    const file = fileInput.files[0];
    if (!file) return alert('Selecione um arquivo .json');

    if (!confirm('ATENÇÃO: Isso substituirá os dados atuais pelos do arquivo. Se estiver online, salvará no Firebase. Continuar?')) return;

    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const backup = JSON.parse(e.target.result);
            
            // Processa cada chave
            for (const [key, value] of Object.entries(backup)) {
                if (key === 'app_users') await saveData('system', 'users_list', { list: value });
                else if (key === 'app_schools') await saveData('system', 'schools_list', { list: value });
                else if (key.startsWith('app_data_')) await saveData('app_data', key, value);
                else localStorage.setItem(key, JSON.stringify(value)); // Outros locais
            }
            alert('Importação concluída com sucesso! Recarregue a página.');
            location.reload();
        } catch (err) {
            alert('Erro ao importar: ' + err.message);
        }
    };
    reader.readAsText(file);
}

async function migrarDadosAEECompartilhado() {
    if (!confirm('Isso irá buscar as listas de "Meus Alunos" antigas de cada usuário AEE/Projeto e adicioná-las à nova lista compartilhada da escola. Deseja continuar?')) return;

    console.log('Iniciando migração de dados AEE/Projeto...');
    let totalMigrados = 0;
    let perfisProcessados = 0;

    try {
        const usersData = await getData('system', 'users_list');
        const users = (usersData && usersData.list) ? usersData.list : [];

        const aeeUsers = users.filter(u => u.role === 'aee' || u.role === 'projeto');

        for (const user of aeeUsers) {
            if (!user.uid || !user.schoolId) {
                console.warn(`Pulando ${user.nome} (sem UID ou ID da escola).`);
                continue;
            }

            const oldKey = `app_data_${user.uid}`;
            const newKey = `app_data_school_${user.schoolId}_${user.role}`;

            const oldData = await getData('app_data', oldKey);

            if (oldData && oldData.tutorados && oldData.tutorados.length > 0) {
                console.log(`Encontrados ${oldData.tutorados.length} alunos para ${user.nome} no perfil ${user.role}.`);
                perfisProcessados++;

                let sharedData = await getData('app_data', newKey);
                if (!sharedData) sharedData = { tutorados: [] };
                if (!sharedData.tutorados) sharedData.tutorados = [];

                let migradosNestePerfil = 0;
                oldData.tutorados.forEach(alunoAntigo => {
                    const jaExiste = sharedData.tutorados.some(a => a.id_estudante_origem == alunoAntigo.id_estudante_origem);
                    if (!jaExiste) {
                        sharedData.tutorados.push(alunoAntigo);
                        migradosNestePerfil++;
                    }
                });

                if (migradosNestePerfil > 0) {
                    console.log(`Migrando ${migradosNestePerfil} novos alunos para o repositório compartilhado '${user.role}' da escola ${user.schoolId}.`);
                    await saveData('app_data', newKey, sharedData);
                    totalMigrados += migradosNestePerfil;
                }
            }
        }
        alert(`Migração concluída!\n\nPerfis com dados encontrados: ${perfisProcessados}\nTotal de alunos novos migrados: ${totalMigrados}`);
    } catch (e) {
        console.error("Erro durante a migração AEE/Projeto:", e);
        alert('Ocorreu um erro durante a migração. Verifique o console (F12).');
    }
}

// --- CHAVES DE IA ---
// Substitui o antigo configurarChaveIA() (um prompt() só com string separada por vírgula, sem nomes)
// por uma tela de gerenciamento: nomeia, mascara e permite excluir/adicionar chaves isoladamente.
// Guarda em system/config_ia.chaves (array de {id, nome, chave}) - e mantém config_ia.apiKey (a
// mesma lista, achatada em string separada por vírgula) sempre sincronizado, porque gestor.js
// e a extensão do Chrome ainda leem só esse campo legado.

function rotularProvedorChave(chave) {
    if (chave.startsWith('sk-or-')) return 'OpenRouter';
    if (chave.startsWith('sk-') && !chave.startsWith('sk-ant-')) return 'OpenAI';
    if (chave.startsWith('gsk_')) return 'Groq';
    if (chave.startsWith('nvapi-')) return 'Nvidia';
    return 'Gemini';
}

function mascararChaveIA(chave) {
    if (!chave || chave.length <= 8) return '••••••••';
    return chave.slice(0, 4) + '••••••••' + chave.slice(-4);
}

async function fetchChavesIA() {
    const configData = await getData('system', 'config_ia') || {};
    if (Array.isArray(configData.chaves)) return configData.chaves;

    // Migra do formato antigo (string única separada por vírgula) e já persiste - se recalculasse os
    // ids a cada chamada (em vez de salvar aqui), excluirChaveIA/renomearChaveIA pegariam ids
    // diferentes dos que a tela acabou de mostrar, e a ação não encontraria a chave certa.
    const legado = (configData.apiKey || '').split(',').map(k => k.trim()).filter(k => k);
    const chaves = legado.map((chave, i) => ({ id: Date.now() + i, nome: `${rotularProvedorChave(chave)} ${i + 1}`, chave }));
    if (chaves.length > 0) {
        configData.chaves = chaves;
        await saveData('system', 'config_ia', configData);
    }
    return chaves;
}

async function salvarChavesIA(chaves) {
    const configData = await getData('system', 'config_ia') || {};
    configData.chaves = chaves;
    // O campo legado apiKey (lido pelo Estagiário/Gestor/extensão) leva só as chaves ATIVAS, na ordem
    // de prioridade definida aqui (de cima para baixo). Inativas ficam guardadas em .chaves, sem uso.
    configData.apiKey = chaves.filter(c => c.ativa !== false).map(c => c.chave).join(',');
    await saveData('system', 'config_ia', configData);
}

async function adicionarChaveIA() {
    const nomeInput = document.getElementById('novaChaveIANome');
    const chaveInput = document.getElementById('novaChaveIAValor');
    const nome = nomeInput.value.trim();
    const chave = chaveInput.value.trim();
    if (!chave) return alert('Cole a chave antes de adicionar.');

    const chaves = await fetchChavesIA();
    chaves.push({ id: Date.now(), nome: nome || rotularProvedorChave(chave), chave, ativa: true });
    await salvarChavesIA(chaves);
    renderChavesIAScreen();
}

async function excluirChaveIA(id) {
    if (!confirm('Tem certeza que deseja excluir esta chave?')) return;
    const chaves = await fetchChavesIA();
    await salvarChavesIA(chaves.filter(c => c.id != id));
    renderChavesIAScreen();
}

async function renomearChaveIA(id, novoNome) {
    const chaves = await fetchChavesIA();
    const c = chaves.find(x => x.id == id);
    if (c) c.nome = novoNome.trim();
    await salvarChavesIA(chaves);
}

// Prioridade: reordena a chave para cima (dir=-1) ou para baixo (dir=1). A ordem da lista é a ordem
// de tentativa da IA.
async function moverChaveIA(id, dir) {
    const chaves = await fetchChavesIA();
    const i = chaves.findIndex(c => c.id == id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= chaves.length) return;
    [chaves[i], chaves[j]] = [chaves[j], chaves[i]];
    await salvarChavesIA(chaves);
    renderChavesIAScreen();
}

// Ativa/inativa uma chave sem excluí-la (útil para chaves que não dá pra gerar de novo). Chave inativa
// é preservada, mas fica de fora do uso pela IA.
async function alternarAtivaChaveIA(id) {
    const chaves = await fetchChavesIA();
    const c = chaves.find(x => x.id == id);
    if (c) c.ativa = (c.ativa === false); // inativa -> ativa; ativa/indefinida -> inativa
    await salvarChavesIA(chaves);
    renderChavesIAScreen();
}

// Cria o container da tela (vazio, oculto) e injeta o botão de navegação "🔑 Chaves de IA" no
// cabeçalho (mesmo padrão de renderBackupOptions / btnNavBackup) - chamada uma vez na inicialização
// do Super Admin, pra que outras telas já encontrem #adminChavesIAScreen ao ocultá-la.
function renderChavesIANav() {
    if (!document.getElementById('adminChavesIAScreen')) {
        const div = document.createElement('div');
        div.id = 'adminChavesIAScreen';
        div.style.display = 'none';
        document.querySelector('#adminContainer .container').appendChild(div);
    }

    const header = document.querySelector('#adminContainer header div');
    if (!header || document.getElementById('btnNavChavesIA')) return;

    const btn = document.createElement('button');
    btn.id = 'btnNavChavesIA';
    btn.className = 'btn btn-secondary';
    btn.style.marginRight = '10px';
    btn.textContent = '🔑 Chaves de IA';
    btn.onclick = () => renderChavesIAScreen();
    header.insertBefore(btn, header.lastElementChild); // Antes do Sair
}

async function renderChavesIAScreen() {
    document.getElementById('adminEscolasScreen').style.display = 'none';
    document.getElementById('adminEscolaDetalheScreen').style.display = 'none';
    document.getElementById('adminBackupScreen').style.display = 'none';
    if (document.getElementById('adminFinanceiroScreen')) document.getElementById('adminFinanceiroScreen').style.display = 'none';

    if (!document.getElementById('adminChavesIAScreen')) {
        const div = document.createElement('div');
        div.id = 'adminChavesIAScreen';
        document.querySelector('#adminContainer .container').appendChild(div);
    }
    document.getElementById('adminChavesIAScreen').style.display = 'block';

    const chaves = await fetchChavesIA();
    const configIA = await getData('system', 'config_ia') || {};
    const linhasHtml = chaves.length > 0 ? chaves.map((c, idx) => {
        const ativa = c.ativa !== false;
        return `
        <tr style="${ativa ? '' : 'opacity:0.5;'}">
            <td style="white-space:nowrap;">
                <button class="btn btn-sm btn-secondary" title="Subir prioridade" onclick="moverChaveIA(${c.id}, -1)" ${idx === 0 ? 'disabled' : ''}>↑</button>
                <button class="btn btn-sm btn-secondary" title="Descer prioridade" onclick="moverChaveIA(${c.id}, 1)" ${idx === chaves.length - 1 ? 'disabled' : ''}>↓</button>
            </td>
            <td><input type="text" value="${(c.nome || '').replace(/"/g, '&quot;')}" style="width:100%; padding:6px; border:1px solid #cdd5e1; border-radius:4px;" onchange="renomearChaveIA(${c.id}, this.value)"></td>
            <td><code>${mascararChaveIA(c.chave)}</code></td>
            <td><span class="badge">${rotularProvedorChave(c.chave)}</span></td>
            <td>${ativa ? '<span class="badge badge-success">Ativa</span>' : '<span class="badge badge-danger">Inativa</span>'}</td>
            <td style="white-space:nowrap;">
                <button class="btn btn-sm ${ativa ? 'btn-secondary' : 'btn-success'}" onclick="alternarAtivaChaveIA(${c.id})">${ativa ? '⏸️ Inativar' : '▶️ Ativar'}</button>
                <button class="btn btn-sm btn-danger" onclick="excluirChaveIA(${c.id})" title="Excluir">🗑️</button>
            </td>
        </tr>`;
    }).join('') : `<tr><td colspan="6" style="text-align:center; color:#5f6b7f;">Nenhuma chave cadastrada.</td></tr>`;

    document.getElementById('adminChavesIAScreen').innerHTML = `
        <div class="card" style="margin-top: 20px; border-left: 5px solid #d6bcfa;">
            <h2>🔑 Chaves de IA</h2>
            <p style="font-size: 13px; color: #5f6b7f;">Usadas pelo Estagiário IA (Plano de Aula, Anexo III, Anexo IV) e pela extração de notas do Gestor. O provedor é detectado automaticamente pelo formato da chave (Gemini, OpenAI <code>sk-</code>, Groq <code>gsk_</code>, Nvidia NIM <code>nvapi-</code>, OpenRouter <code>sk-or-</code>). A <strong>ordem</strong> (de cima para baixo) define a <strong>prioridade</strong> de tentativa — use as setas ↑/↓. Chaves <strong>inativas</strong> ficam guardadas, mas não são usadas (útil para chaves que você não consegue gerar de novo). Obs: quando há uma chave do Gemini <em>ativa</em>, ela é tentada antes das demais.</p>
            <table style="margin-top:15px;">
                <thead><tr><th>Ordem</th><th>Nome</th><th>Chave</th><th>Provedor</th><th>Status</th><th>Ações</th></tr></thead>
                <tbody>${linhasHtml}</tbody>
            </table>
            <div style="margin-top:20px; padding-top:15px; border-top:1px solid #e3e8ef; display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end;">
                <div>
                    <label style="display:block; font-size:12px; font-weight:bold; margin-bottom:4px;">Nome</label>
                    <input type="text" id="novaChaveIANome" placeholder="Ex: Gemini principal" style="padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                </div>
                <div style="flex:1; min-width:250px;">
                    <label style="display:block; font-size:12px; font-weight:bold; margin-bottom:4px;">Chave</label>
                    <input type="password" id="novaChaveIAValor" placeholder="Cole a chave aqui" style="width:100%; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                </div>
                <button class="btn btn-primary" onclick="adicionarChaveIA()">+ Adicionar Chave</button>
            </div>

            <div style="margin-top:20px; padding-top:15px; border-top:1px solid #e3e8ef;">
                <h3 style="margin:0 0 6px; font-size:15px;">✨ Modelo do Gemini (opcional)</h3>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:8px;">O Google aposenta modelos de tempos em tempos — quando isso acontece, o professor vê "A Inteligência Artificial falhou ou rejeitou o pedido" com a mensagem <em>"is no longer available"</em>. Basta colar aqui o modelo indicado na mensagem. Deixe em branco para usar o padrão do sistema (<code>${MODELOS_GEMINI_PADRAO.join(', ')}</code>). Pode informar mais de um separado por vírgula, em ordem de preferência.</p>
                <div style="display:flex; gap:10px; align-items:flex-end;">
                    <input type="text" id="geminiModelInput" value="${(configIA.geminiModel || '').replace(/"/g, '&quot;')}" placeholder="ex: gemini-3.6-flash, gemini-2.5-flash" style="flex:1; min-width:220px; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    <button class="btn btn-primary" onclick="salvarModeloGemini()">💾 Salvar modelo</button>
                </div>
            </div>

            <div style="margin-top:20px; padding-top:15px; border-top:1px solid #e3e8ef;">
                <h3 style="margin:0 0 6px; font-size:15px;">🛰️ Servidor de IA próprio (opcional, grátis)</h3>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:8px;">Um Worker grátis da Cloudflare (ou uma máquina sua) que recebe os pedidos de texto do Estagiário, Biblioteca, Na Mosca! e Ateliê, chama o Gemini com as chaves guardadas <strong>só nela</strong> e devolve a resposta. Útil quando a rede da escola bloqueia a IA. Receita: pasta <code>servidor-ia/LEIAME.md</code> do repositório. Com ele configurado, ele é tentado primeiro; as chaves da tabela acima só são usadas se ele falhar (pode deixar a tabela vazia, assim nenhuma chave do Gemini vai para o navegador). A chave abaixo é só do servidor, não é a do Gemini. No Worker da Cloudflare com a <em>Workers AI</em> ligada, ele também faz os desenhos do Ateliê (modelo Flux).</p>
                <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end;">
                    <input type="text" id="servidorIaUrlInput" value="${(configIA.servidorIaUrl || '').replace(/"/g, '&quot;')}" placeholder="https://ediprof-ia.SEU-NOME.workers.dev" style="flex:2; min-width:220px; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    <input type="text" id="servidorIaChaveInput" value="${(configIA.servidorIaChave || '').replace(/"/g, '&quot;')}" placeholder="chave mostrada no fim da instalação" style="flex:2; min-width:200px; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    <button class="btn btn-secondary" onclick="testarServidorIA()">🧪 Testar</button>
                    <button class="btn btn-primary" onclick="salvarServidorIA()">💾 Salvar</button>
                </div>
                <div id="servidorIaTeste" style="margin-top:8px; font-size:13px;"></div>
            </div>

            <div style="margin-top:20px; padding-top:15px; border-top:1px solid #e3e8ef;">
                <h3 style="margin:0 0 6px; font-size:15px;">🖥️ Servidor de imagem próprio (opcional, grátis)</h3>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:8px;">Uma máquina sua (ex.: Oracle Cloud grátis) rodando a IA de desenho do Ateliê. Receita: pasta <code>servidor-imagem/LEIAME.md</code> do repositório. O Ateliê tenta este servidor primeiro, depois o Gemini/OpenAI e, por fim, o desenho em linhas. A chave fica visível para quem usa o site (vai no pedido do navegador).</p>
                <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end;">
                    <input type="text" id="servidorImagemUrlInput" value="${(configIA.servidorImagemUrl || '').replace(/"/g, '&quot;')}" placeholder="https://sisprof-img.duckdns.org" style="flex:2; min-width:220px; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    <input type="text" id="servidorImagemChaveInput" value="${(configIA.servidorImagemChave || '').replace(/"/g, '&quot;')}" placeholder="chave mostrada no fim da instalação" style="flex:2; min-width:200px; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    <select id="servidorImagemPassosInput" title="Mais passos = desenho melhor, porém mais lento" style="padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                        ${[1, 2, 3, 4].map(n => `<option value="${n}" ${Number(configIA.servidorImagemPassos || 4) === n ? 'selected' : ''}>${n} passo${n > 1 ? 's' : ''}${n === 1 ? ' (mais rápido)' : n === 4 ? ' (melhor)' : ''}</option>`).join('')}
                    </select>
                    <button class="btn btn-secondary" onclick="testarServidorImagem()">🧪 Testar</button>
                    <button class="btn btn-primary" onclick="salvarServidorImagem()">💾 Salvar</button>
                </div>
                <div id="servidorImagemTeste" style="margin-top:8px; font-size:13px;"></div>
            </div>

            <div style="margin-top:20px; padding-top:15px; border-top:1px solid #e3e8ef;">
                <h3 style="margin:0 0 6px; font-size:15px;">🖍️ Modelo de imagem do Gemini (opcional)</h3>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:8px;">Usado pelo Ateliê para desenhar (desenhos para colorir e figuras das atividades). Precisa de uma chave do Gemini com acesso a geração de imagem (no plano gratuito do Google normalmente não tem — aí o Ateliê desenha em linhas/vetor com a IA de texto). Uma chave da OpenAI (<code>sk-…</code>) também serve (gpt-image-1). Deixe em branco para o padrão (<code>${typeof MODELOS_IMAGEM_GEMINI_PADRAO !== 'undefined' ? MODELOS_IMAGEM_GEMINI_PADRAO.join(', ') : 'gemini-2.5-flash-image'}</code>).</p>
                <div style="display:flex; gap:10px; align-items:flex-end;">
                    <input type="text" id="geminiImageModelInput" value="${(configIA.geminiImageModel || '').replace(/"/g, '&quot;')}" placeholder="ex: gemini-2.5-flash-image" style="flex:1; min-width:220px; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    <button class="btn btn-primary" onclick="salvarModeloImagemGemini()">💾 Salvar modelo</button>
                </div>
            </div>

            <div style="margin-top:20px; padding-top:15px; border-top:1px solid #e3e8ef;">
                <h3 style="margin:0 0 6px; font-size:15px;">🔀 Modelo do OpenRouter (opcional)</h3>
                <p style="font-size:12px; color:#5f6b7f; margin-bottom:8px;">Só se você usa uma chave OpenRouter (<code>sk-or-…</code>). Deixe em branco para o modelo grátis padrão. Ex.: <code>meta-llama/llama-3.3-70b-instruct:free</code> ou <code>deepseek/deepseek-chat-v3-0324:free</code>.</p>
                <div style="display:flex; gap:10px; align-items:flex-end;">
                    <input type="text" id="openrouterModelInput" value="${(configIA.openrouterModel || '').replace(/"/g, '&quot;')}" placeholder="modelo :free (opcional)" style="flex:1; min-width:220px; padding:8px; border:1px solid #cdd5e1; border-radius:4px;">
                    <button class="btn btn-primary" onclick="salvarModeloOpenRouter()">💾 Salvar modelo</button>
                </div>
            </div>
        </div>
    `;
}

// Modelo do Gemini usado pelo Estagiário IA e pela extração de notas. Vazio = padrão do sistema
// (core.js: MODELOS_GEMINI_PADRAO / listarModelosGemini).
async function salvarModeloGemini() {
    const configData = await getData('system', 'config_ia') || {};
    configData.geminiModel = document.getElementById('geminiModelInput').value.trim();
    await saveData('system', 'config_ia', configData);
    alert(configData.geminiModel ? 'Modelo do Gemini salvo!' : `Modelo do Gemini limpo — usando o padrão (${MODELOS_GEMINI_PADRAO.join(', ')}).`);
}

async function salvarServidorIA() {
    const configData = await getData('system', 'config_ia') || {};
    const url = document.getElementById('servidorIaUrlInput').value.trim().replace(/\/+$/, '');
    if (url && !/^https:\/\//i.test(url)) { alert('O endereço precisa começar com https:// (o navegador não deixa o site chamar http).'); return; }
    configData.servidorIaUrl = url;
    configData.servidorIaChave = url ? document.getElementById('servidorIaChaveInput').value.trim() : '';
    if (url && !configData.servidorIaChave) { alert('Preencha também a chave mostrada no fim da instalação.'); return; }
    await saveData('system', 'config_ia', configData);
    alert(url ? 'Servidor de IA salvo! A IA de texto vai passar por ele.' : 'Servidor de IA removido. A IA volta a usar as chaves da tabela.');
}

// Testa em 2 passos: (1) alcance - /saude, sem chave: mostra se ESTA rede chega no servidor;
// (2) um pedido de verdade, pequeno, com a chave.
async function testarServidorIA() {
    const url = document.getElementById('servidorIaUrlInput').value.trim().replace(/\/+$/, '');
    const chave = document.getElementById('servidorIaChaveInput').value.trim();
    const caixa = document.getElementById('servidorIaTeste');
    const esc = (t) => String(t).replace(/</g, '&lt;');
    if (!url) { caixa.innerHTML = '<span style="color:#b91c1c;">Preencha o endereço.</span>'; return; }
    if (!/^https:\/\//i.test(url)) { caixa.innerHTML = '<span style="color:#b91c1c;">O endereço precisa começar com https://</span>'; return; }
    caixa.textContent = '1/2 Testando se esta rede chega no servidor... ⏳';
    let saude;
    try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 15000);
        const r = await fetch(url + '/saude', { signal: ctl.signal, cache: 'no-store' });
        clearTimeout(t);
        saude = await r.json();
    } catch (e) {
        caixa.innerHTML = '<span style="color:#b91c1c;">❌ Esta rede não chegou no servidor (' + esc(e.name === 'AbortError' ? 'sem resposta em 15 s' : e.message) + '). Se em casa funciona e na escola não, a escola está bloqueando o endereço.</span>';
        return;
    }
    if (!saude || !saude.ok) { caixa.innerHTML = '<span style="color:#b91c1c;">❌ O endereço respondeu, mas não é o servidor de IA do EdiProf.</span>'; return; }
    if (!saude.chaves) { caixa.innerHTML = '<span style="color:#b45309;">⚠️ A rede chega no servidor, mas ele não tem nenhuma chave do Gemini. Na Cloudflare: Settings → Variables and Secrets → <code>GEMINI_KEYS</code> (numa máquina: <code>/opt/sisprof-ia/chaves-gemini.txt</code>).</span>'; return; }
    if (!chave) { caixa.innerHTML = '<span style="color:#166534;">✅ Esta rede chega no servidor (' + saude.chaves + ' chave(s) do Gemini lá).</span> Preencha a chave para testar um pedido.'; return; }
    if (typeof chamarServidorIA !== 'function') { caixa.textContent = 'O módulo de IA não carregou. Recarregue a página.'; return; }
    caixa.textContent = '2/2 Alcance ok. Pedindo uma resposta de teste à IA... ⏳';
    const inicio = Date.now();
    try {
        const r = await chamarServidorIA(url, chave, 'Responda apenas com o JSON {"ok": true, "frase": "<uma frase curta de boas-vindas a professores>"}', typeof listarModelosGemini === 'function' ? listarModelosGemini(await getData('system', 'config_ia') || {}) : []);
        const s = ((Date.now() - inicio) / 1000).toFixed(1);
        let frase = r.texto;
        try { frase = JSON.parse(r.texto).frase || r.texto; } catch (_) {}
        caixa.innerHTML = '<span style="color:#166534;">✅ Funcionou em ' + s + ' s (modelo ' + esc(r.modelo || '?') + '):</span> <em>' + esc(String(frase).slice(0, 200)) + '</em>';
    } catch (e) {
        caixa.innerHTML = '<span style="color:#b91c1c;">❌ A rede chega no servidor, mas o pedido falhou: ' + esc(e.message || e) + '</span>';
    }
}

async function salvarServidorImagem() {
    const configData = await getData('system', 'config_ia') || {};
    const url = document.getElementById('servidorImagemUrlInput').value.trim().replace(/\/+$/, '');
    if (url && !/^https:\/\//i.test(url)) { alert('O endereço precisa começar com https:// (o navegador não deixa o site chamar http).'); return; }
    configData.servidorImagemUrl = url;
    configData.servidorImagemChave = document.getElementById('servidorImagemChaveInput').value.trim();
    configData.servidorImagemPassos = Number(document.getElementById('servidorImagemPassosInput').value) || 4;
    await saveData('system', 'config_ia', configData);
    alert(url ? 'Servidor de imagem salvo!' : 'Servidor de imagem removido.');
}

async function testarServidorImagem() {
    const url = document.getElementById('servidorImagemUrlInput').value.trim();
    const chave = document.getElementById('servidorImagemChaveInput').value.trim();
    const passos = Number(document.getElementById('servidorImagemPassosInput').value) || 4;
    const caixa = document.getElementById('servidorImagemTeste');
    if (!url || !chave) { caixa.innerHTML = '<span style="color:#b91c1c;">Preencha o endereço e a chave.</span>'; return; }
    if (typeof chamarServidorImagem !== 'function') { caixa.textContent = 'O módulo de IA não carregou. Recarregue a página.'; return; }
    caixa.textContent = 'Gerando uma imagem de teste... ⏳ (a primeira pode demorar mais)';
    const inicio = Date.now();
    try {
        const src = await chamarServidorImagem(url, chave, 'a red apple, simple flat icon, white background, centered', passos);
        const s = ((Date.now() - inicio) / 1000).toFixed(1);
        caixa.innerHTML = `<span style="color:#166534;">✅ Funcionou em ${s} s.</span><br><img src="${src}" alt="teste" style="width:128px; height:128px; margin-top:6px; border:1px solid #e3e8ef; border-radius:6px;">`;
    } catch (e) {
        caixa.innerHTML = '<span style="color:#b91c1c;">❌ ' + String(e.message || e).replace(/</g, '&lt;') + '</span>';
    }
}

async function salvarModeloImagemGemini() {
    const configData = await getData('system', 'config_ia') || {};
    configData.geminiImageModel = document.getElementById('geminiImageModelInput').value.trim();
    await saveData('system', 'config_ia', configData);
    alert(configData.geminiImageModel ? 'Modelo de imagem salvo!' : 'Modelo de imagem limpo — usando o padrão.');
}

async function salvarModeloOpenRouter() {
    const configData = await getData('system', 'config_ia') || {};
    configData.openrouterModel = document.getElementById('openrouterModelInput').value.trim();
    await saveData('system', 'config_ia', configData);
    alert(configData.openrouterModel ? 'Modelo do OpenRouter salvo!' : 'Modelo do OpenRouter limpo — usando o padrão grátis.');
}

// --- BASE CURRICULAR OFICIAL (fundamentação do Estagiário IA) ---
// Coleções compartilhadas entre TODAS as escolas (Currículo Paulista é o mesmo pra rede toda, ao
// contrário do catálogo de Material Digital que é por escola): curriculo_escopo_sequencia (linhas da
// planilha oficial), curriculo_chunks_embeddings (trechos de PDF com embedding pra busca semântica) e
// curriculo_ingest_manifest (um doc por arquivo já enviado, pra saber o que já foi processado).

// Estado "armado" dos botões de reenvio (planilha/PDF já enviados antes com o mesmo conteúdo) e da
// remoção por linha - tudo via UI inline no próprio modal, sem depender de confirm()/alert() nativos
// do navegador (que o Chrome pode passar a suprimir silenciosamente numa aba depois que o usuário marca
// "impedir que esta página crie caixas de diálogo adicionais" num popup anterior).
let uploadXlsxArmadoBaseCurricular = false;
let uploadPdfArmadoBaseCurricular = false;
const docsArmadosParaRemocaoBaseCurricular = new Map(); // manifestDocId -> timeoutId

function mostrarMensagemBaseCurricular(texto, tipo) {
    const el = document.getElementById('baseCurricularMensagem');
    if (!el) return;
    const estilos = {
        sucesso: { bg: '#f0fff4', border: '#9ae6b4', cor: '#276749' },
        erro: { bg: '#fff5f5', border: '#feb2b2', cor: '#c53030' },
        aviso: { bg: '#fffaf0', border: '#fbd38d', cor: '#975a16' },
        info: { bg: '#edf3fd', border: '#d3e2fa', cor: '#1f55ad' }
    };
    const estilo = estilos[tipo] || estilos.info;
    el.style.display = 'block';
    el.style.background = estilo.bg;
    el.style.border = `1px solid ${estilo.border}`;
    el.style.color = estilo.cor;
    el.textContent = texto;
}

function esconderMensagemBaseCurricular() {
    const el = document.getElementById('baseCurricularMensagem');
    if (el) el.style.display = 'none';
}

function resetUploadArmadoBaseCurricular(tipo) {
    if (tipo === 'xlsx') {
        uploadXlsxArmadoBaseCurricular = false;
        const btn = document.getElementById('btnProcessarXlsxBaseCurricular');
        if (btn) btn.textContent = 'Processar e Enviar';
    }
    if (tipo === 'pdf') {
        uploadPdfArmadoBaseCurricular = false;
        const btn = document.getElementById('btnProcessarPdfBaseCurricular');
        if (btn) btn.textContent = 'Processar e Enviar';
    }
    esconderMensagemBaseCurricular();
}

function abrirModalBaseCurricular() {
    if (!document.getElementById('modalBaseCurricular')) {
        const div = document.createElement('div');
        div.id = 'modalBaseCurricular';
        div.className = 'modal';
        document.body.appendChild(div);
    }

    // Reseta qualquer estado "armado" de uma sessão anterior do modal.
    uploadXlsxArmadoBaseCurricular = false;
    uploadPdfArmadoBaseCurricular = false;
    docsArmadosParaRemocaoBaseCurricular.forEach(timeoutId => clearTimeout(timeoutId));
    docsArmadosParaRemocaoBaseCurricular.clear();

    const seriesCheckboxesFundamental = ['1', '2', '3', '4', '5', '6', '7', '8', '9']
        .map(s => `<label style="font-size:12px; display:inline-flex; align-items:center; gap:3px; margin-right:8px;"><input type="checkbox" class="chk-serie-base-curricular" value="${s}">${s}º</label>`)
        .join('');
    // Ensino Médio usa "EM1/EM2/EM3" (não "1/2/3") porque turmas de EM aqui também são nomeadas com
    // "Ano" (ex: "1º Ano EM") - reaproveitar os mesmos valores 1/2/3 do Fundamental colidiria com o
    // 1º/2º/3º Ano do Fundamental na hora de buscar. Ver resolverSerieChaveCurriculoOficial (mesmo
    // critério aplicado do lado da busca, em ia_estagiario.js).
    const seriesCheckboxesMedio = ['1', '2', '3']
        .map(s => `<label style="font-size:12px; display:inline-flex; align-items:center; gap:3px; margin-right:8px;"><input type="checkbox" class="chk-serie-base-curricular" value="EM${s}">${s}ª EM</label>`)
        .join('');

    document.getElementById('modalBaseCurricular').innerHTML = `
        <div class="modal-content" style="max-width: 750px;">
            <div class="modal-header" style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #e3e8ef; padding-bottom:10px; margin-bottom:15px;">
                <h2 style="margin:0;">📚 Base Curricular Oficial</h2>
                <button class="btn btn-sm btn-danger" style="padding:2px 8px;" onclick="closeModal('modalBaseCurricular')">×</button>
            </div>
            <p style="font-size:13px; color:#5f6b7f; margin-bottom:15px;">Os documentos enviados aqui ficam disponíveis pra todas as escolas da rede usarem como fonte de verdade no Estagiário IA (não precisa reenviar por escola).</p>

            <div id="baseCurricularMensagem" style="display:none; margin-bottom:15px; padding:10px 12px; border-radius:6px; font-size:13px;"></div>

            <div style="display:flex; gap:15px; margin-bottom:15px; flex-wrap:wrap;">
                <div style="flex:1; min-width:260px; background:#f6f8fb; padding:15px; border-radius:8px; border:1px solid #e3e8ef;">
                    <h3 style="margin-top:0; font-size:15px;">📊 Planilha de Escopo-Sequência (.xlsx)</h3>
                    <p style="font-size:12px; color:#5f6b7f;">Cada aba = uma disciplina. As colunas de Bimestre/Aula/Habilidade/Conteúdo são lidas automaticamente.</p>
                    <input type="file" id="baseCurricularArquivoXlsx" accept=".xlsx" style="width:100%; margin-bottom:10px; font-size:12px;" onchange="resetUploadArmadoBaseCurricular('xlsx')">
                    <button class="btn btn-primary btn-sm" id="btnProcessarXlsxBaseCurricular" onclick="processarPlanilhaCurriculo()">Processar e Enviar</button>
                </div>
                <div style="flex:1; min-width:260px; background:#fffaf0; padding:15px; border-radius:8px; border:1px solid #fbd38d;">
                    <h3 style="margin-top:0; font-size:15px;">📄 Documento em PDF</h3>
                    <select id="baseCurricularTipoPdf" style="width:100%; padding:6px; margin-bottom:8px; font-size:12px;">
                        <option value="caderno_aluno">Caderno do Aluno</option>
                        <option value="caderno_professor">Caderno do Professor</option>
                        <option value="material_digital_pdf">Material Digital</option>
                        <option value="guia_priorizado">Guia Priorizado</option>
                        <option value="outros">Outros (documento esporádico)</option>
                    </select>
                    <input type="text" id="baseCurricularDisciplinaPdf" placeholder="Disciplina (deixe em branco se cobrir várias)" style="width:100%; padding:6px; margin-bottom:8px; font-size:12px; box-sizing:border-box;">
                    <div style="margin-bottom:8px;">
                        <label style="font-size:11px; font-weight:bold; display:block; margin-bottom:3px;">Série(s) - Ensino Fundamental:</label>
                        ${seriesCheckboxesFundamental}
                    </div>
                    <div style="margin-bottom:8px;">
                        <label style="font-size:11px; font-weight:bold; display:block; margin-bottom:3px;">Série(s) - Ensino Médio:</label>
                        ${seriesCheckboxesMedio}
                        <label style="font-size:12px; display:inline-flex; align-items:center; gap:3px; font-weight:bold; margin-left:10px;"><input type="checkbox" id="chkSerieTodasBaseCurricular">Todas (Fund. + Médio)</label>
                    </div>
                    <input type="file" id="baseCurricularArquivoPdf" accept=".pdf" style="width:100%; margin-bottom:8px; font-size:12px;" onchange="resetUploadArmadoBaseCurricular('pdf')">
                    <p style="font-size:11px; color:#5f6b7f; margin-bottom:10px;">O texto é extraído automaticamente do PDF (sem IA) e buscado depois por palavra-chave no Estagiário.</p>
                    <button class="btn btn-primary btn-sm" id="btnProcessarPdfBaseCurricular" onclick="processarPdfCurriculo()">Processar e Enviar</button>
                </div>
            </div>

            <div id="baseCurricularProgresso" style="display:none; margin-bottom:15px;">
                <div style="background:#e3e8ef; border-radius:6px; overflow:hidden; height:18px;">
                    <div id="baseCurricularBarraProgresso" style="background:#4299e1; height:100%; width:0%; transition:width .2s;"></div>
                </div>
                <p id="baseCurricularProgressoTexto" style="font-size:12px; color:#5f6b7f; margin-top:4px;"></p>
            </div>

            <h3 style="font-size:15px; border-top:1px solid #e3e8ef; padding-top:15px;">Documentos já enviados</h3>
            <div id="listaBaseCurricular" style="max-height:220px; overflow-y:auto;">Carregando...</div>
        </div>
    `;
    showModal('modalBaseCurricular');
    listarDocumentosBaseCurricular();
}

function carregarScriptBaseCurricular(src) {
    return new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) return resolve();
        const script = document.createElement('script');
        script.src = src;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Falha ao carregar biblioteca: ' + src));
        document.head.appendChild(script);
    });
}

async function carregarBibliotecaBaseCurricular(tipo) {
    if (tipo === 'xlsx' && typeof XLSX === 'undefined') {
        await carregarScriptBaseCurricular('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
    }
    if (tipo === 'pdf' && typeof pdfjsLib === 'undefined') {
        await carregarScriptBaseCurricular('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
}

async function calcularHashArquivoBaseCurricular(arrayBuffer) {
    const buffer = await crypto.subtle.digest('SHA-1', arrayBuffer);
    return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function sanitizarIdManifestoBaseCurricular(nomeArquivo) {
    return nomeArquivo.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').slice(0, 120);
}

function definirProgressoBaseCurricular(texto, percentual) {
    const container = document.getElementById('baseCurricularProgresso');
    const barra = document.getElementById('baseCurricularBarraProgresso');
    const label = document.getElementById('baseCurricularProgressoTexto');
    if (!container) return;
    container.style.display = 'block';
    if (barra && typeof percentual === 'number') barra.style.width = Math.round(percentual) + '%';
    if (label) label.textContent = texto || '';
}

function esconderProgressoBaseCurricular() {
    const container = document.getElementById('baseCurricularProgresso');
    if (container) container.style.display = 'none';
}

async function apagarDocsEmLotesBaseCurricular(snap) {
    if (snap.empty) return;
    const lotes = [];
    let loteAtual = db.batch();
    let contador = 0;
    snap.forEach(doc => {
        loteAtual.delete(doc.ref);
        contador++;
        if (contador === 450) { lotes.push(loteAtual); loteAtual = db.batch(); contador = 0; }
    });
    if (contador > 0) lotes.push(loteAtual);
    for (const lote of lotes) await lote.commit();
}

// --- Planilha de Escopo-Sequência ---

// Formatos de coluna conhecidos das planilhas oficiais. A planilha "Anos Iniciais" traz código+texto
// da habilidade juntos numa célula (HABILIDADES); a planilha "Anos Finais" (eletivas complementares)
// traz em colunas separadas (HABILIDADE - CÓDIGO / HABILIDADE - TEXTO). Uma aba com cabeçalhos que não
// batem com nenhum formato conhecido é ignorada (com aviso) em vez de gravar dado errado.
const FORMATOS_PLANILHA_CURRICULO = [
    {
        chave: 'AI_PADRAO',
        detectar: headers => headers.includes('HABILIDADES') && !headers.includes('HABILIDADE - CÓDIGO'),
        campos: { ciclo: 'CICLO', ano: 'ANO', bimestre: 'BIMESTRE', aula: 'AULA', unidadeTematica: 'UNIDADE TEMÁTICA', objetoConhecimento: 'OBJETO DE CONHECIMENTO', titulo: 'TÍTULO', conteudo: 'CONTEÚDO', objetivos: 'OBJETIVOS' },
        habilidadesTipo: 'combinada', colunaHabilidade: 'HABILIDADES'
    },
    {
        chave: 'AF_COMPLEMENTAR',
        detectar: headers => headers.includes('HABILIDADE - CÓDIGO') && headers.includes('HABILIDADE - TEXTO'),
        campos: { ciclo: 'CICLO', ano: 'ANO', bimestre: 'BIMESTRE', aula: 'AULA', unidadeTematica: 'UNIDADE TEMÁTICA', objetoConhecimento: 'OBJETO DE CONHECIMENTO', titulo: 'TÍTULO DA AULA', conteudo: 'CONTEÚDO', objetivos: 'OBJETIVOS' },
        habilidadesTipo: 'separada', colunaCodigo: 'HABILIDADE - CÓDIGO', colunaTexto: 'HABILIDADE - TEXTO'
    }
];

function detectarFormatoPlanilhaCurriculo(headers) {
    return FORMATOS_PLANILHA_CURRICULO.find(f => f.detectar(headers)) || null;
}

function extrairHabilidadesCombinadasCurriculo(celula) {
    if (!celula) return [];
    const linhas = String(celula).split(/\n+/).map(l => l.trim()).filter(Boolean);
    const resultado = [];
    linhas.forEach(linha => {
        const m = linha.match(/EF\d{2}[A-Z]{2,4}\d{2,3}[A-Z]?/);
        if (m) {
            const texto = linha.replace(m[0], '').replace(/^[\s()\-–:]+/, '').replace(/[)\s]+$/, '').trim();
            resultado.push({ codigo: m[0], texto: texto || linha });
        } else if (resultado.length > 0) {
            resultado[resultado.length - 1].texto += ' ' + linha;
        } else {
            resultado.push({ codigo: '', texto: linha });
        }
    });
    return resultado;
}

function extrairHabilidadesSeparadasCurriculo(celulaCodigo, celulaTexto) {
    if (!celulaCodigo && !celulaTexto) return [];
    const limpa = s => String(s || '').replace(/^[\s\-–]+/, '').trim();
    const codigos = String(celulaCodigo || '').split(/\n+/).map(limpa).filter(Boolean);
    const textos = String(celulaTexto || '').split(/\n+/).map(limpa).filter(Boolean);
    const tamanho = Math.max(codigos.length, textos.length);
    const resultado = [];
    for (let i = 0; i < tamanho; i++) resultado.push({ codigo: codigos[i] || '', texto: textos[i] || '' });
    return resultado;
}

// Diferencia Ensino Médio de Ensino Fundamental quando os dois usam "Ano" pro mesmo número (ex: "1º
// Ano" do Fundamental vs "1º Ano EM"/"1º Ano do Ensino Médio") - sem isso, extrairSerieChaveMaterialDigital
// sozinha devolveria "1" pros dois, misturando os documentos dos dois segmentos na busca do Estagiário.
// Prefixa com "EM" só quando o texto original menciona "EM" ou "Médio". Duplicada em ia_estagiario.js
// (mesma convenção já usada no projeto pra funções pequenas usadas em contextos/arquivos diferentes).
function resolverSerieChaveCurriculoOficial(serieOriginal) {
    const digito = extrairSerieChaveMaterialDigital(serieOriginal);
    if (!digito) return '';
    const original = String(serieOriginal || '');
    // Sigla "EM" só em maiúsculas (ex: "1º Ano EM") - em minúsculas "em" é só a preposição comum do
    // português (ex: "6º Ano em Período Integral"), que não deve disparar a detecção.
    const temSiglaEM = /\bEM\b/.test(original);
    const semAcento = original.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const temPalavraMedio = /medio/.test(semAcento);
    return (temSiglaEM || temPalavraMedio) ? ('EM' + digito) : digito;
}

// Normaliza uma linha bruta da planilha (já lida pelo SheetJS como objeto {coluna: valor}) pro schema
// comum de curriculo_escopo_sequencia. Retorna null pra linhas "ruído" (ex: linhas espaçadoras de
// vendor tipo "MATIFIC", que não têm título nem conteúdo preenchidos).
function normalizarLinhaPlanilhaCurriculo(linhaBruta, formato, nomeAba, numeroLinha) {
    const val = campo => (linhaBruta[campo] !== undefined && linhaBruta[campo] !== null) ? String(linhaBruta[campo]).trim() : '';
    const c = formato.campos;
    const titulo = val(c.titulo);
    const conteudo = val(c.conteudo);
    if (!titulo && !conteudo) return null;

    const habilidades = formato.habilidadesTipo === 'combinada'
        ? extrairHabilidadesCombinadasCurriculo(val(formato.colunaHabilidade))
        : extrairHabilidadesSeparadasCurriculo(val(formato.colunaCodigo), val(formato.colunaTexto));

    const serieOriginal = val(c.ano);
    const unidadeTematica = val(c.unidadeTematica);
    const objetoConhecimento = val(c.objetoConhecimento);
    const objetivos = val(c.objetivos);
    const textoBuscavel = normalizarTextoComparacaoMaterialDigital(
        [titulo, unidadeTematica, objetoConhecimento, conteudo, objetivos].filter(Boolean).join(' ')
    );

    return {
        serieChave: resolverSerieChaveCurriculoOficial(serieOriginal),
        serieOriginal,
        ciclo: val(c.ciclo),
        bimestre: val(c.bimestre).replace(/\D/g, ''),
        aula: val(c.aula),
        unidadeTematica,
        objetoConhecimento,
        titulo,
        conteudo,
        objetivos,
        habilidades,
        textoBuscavel,
        fonteAba: nomeAba,
        fonteLinha: numeroLinha,
        atualizadoEm: Date.now()
    };
}

async function gravarLinhasCurriculoEmLotes(linhas, fonteArquivo, fonteAba) {
    const TAMANHO_LOTE = 450;
    for (let i = 0; i < linhas.length; i += TAMANHO_LOTE) {
        const fatia = linhas.slice(i, i + TAMANHO_LOTE);
        const lote = db.batch();
        fatia.forEach(linha => {
            const ref = db.collection('curriculo_escopo_sequencia').doc();
            lote.set(ref, Object.assign({}, linha, { fonteArquivo, fonteAba }));
        });
        await lote.commit();
    }
}

async function apagarLinhasAbaCurriculo(fonteArquivo, fonteAba) {
    const snap = await db.collection('curriculo_escopo_sequencia')
        .where('fonteArquivo', '==', fonteArquivo)
        .where('fonteAba', '==', fonteAba)
        .get();
    await apagarDocsEmLotesBaseCurricular(snap);
}

async function processarPlanilhaCurriculo() {
    if (typeof db === 'undefined' || !db) return mostrarMensagemBaseCurricular('Sem conexão com o banco de dados.', 'erro');
    const input = document.getElementById('baseCurricularArquivoXlsx');
    if (!input.files || !input.files[0]) return mostrarMensagemBaseCurricular('Selecione um arquivo .xlsx primeiro.', 'aviso');
    const arquivo = input.files[0];
    const btn = document.getElementById('btnProcessarXlsxBaseCurricular');

    try {
        esconderMensagemBaseCurricular();
        definirProgressoBaseCurricular('Verificando arquivo...', 0);
        const bytes = await arquivo.arrayBuffer();
        const hash = await calcularHashArquivoBaseCurricular(bytes.slice(0));
        const manifestId = 'xlsx_' + sanitizarIdManifestoBaseCurricular(arquivo.name);
        const manifestExistente = await getData('curriculo_ingest_manifest', manifestId);

        // Em vez de um confirm() nativo (que o navegador pode passar a suprimir silenciosamente),
        // o próprio botão "armar" - primeiro clique avisa e troca o texto do botão; o clique
        // seguinte no botão já armado é que efetivamente reprocessa.
        if (manifestExistente && manifestExistente.hashConteudo === hash && !uploadXlsxArmadoBaseCurricular) {
            esconderProgressoBaseCurricular();
            uploadXlsxArmadoBaseCurricular = true;
            if (btn) btn.textContent = '⚠️ Já enviado — Confirmar Substituição';
            mostrarMensagemBaseCurricular(`O arquivo "${arquivo.name}" já foi enviado antes com o mesmo conteúdo (${manifestExistente.totalUnidades} linhas). Clique em "Confirmar Substituição" pra reprocessar mesmo assim.`, 'aviso');
            return;
        }
        uploadXlsxArmadoBaseCurricular = false;
        if (btn) btn.textContent = 'Processar e Enviar';

        definirProgressoBaseCurricular('Carregando biblioteca de leitura de planilhas...', 2);
        await carregarBibliotecaBaseCurricular('xlsx');

        definirProgressoBaseCurricular('Lendo planilha...', 5);
        const workbook = XLSX.read(bytes, { type: 'array' });
        let totalLinhas = 0;
        const abasIgnoradas = [];
        const nomesAbas = workbook.SheetNames;

        for (let i = 0; i < nomesAbas.length; i++) {
            const nomeAba = nomesAbas[i];
            definirProgressoBaseCurricular(`Processando aba "${nomeAba}" (${i + 1}/${nomesAbas.length})...`, ((i + 1) / nomesAbas.length) * 90);

            const planilha = workbook.Sheets[nomeAba];
            const linhasBrutas = XLSX.utils.sheet_to_json(planilha, { defval: '' });
            if (linhasBrutas.length === 0) continue;

            const formato = detectarFormatoPlanilhaCurriculo(Object.keys(linhasBrutas[0]));
            if (!formato) { abasIgnoradas.push(nomeAba); continue; }

            const linhasNormalizadas = linhasBrutas
                .map((linha, idx) => normalizarLinhaPlanilhaCurriculo(linha, formato, nomeAba, idx + 2))
                .filter(Boolean);

            await apagarLinhasAbaCurriculo(arquivo.name, nomeAba);
            await gravarLinhasCurriculoEmLotes(linhasNormalizadas, arquivo.name, nomeAba);
            totalLinhas += linhasNormalizadas.length;
        }

        await saveData('curriculo_ingest_manifest', manifestId, {
            chaveArquivo: arquivo.name,
            tipoDocumento: 'escopo_sequencia_xlsx',
            hashConteudo: hash,
            totalUnidades: totalLinhas,
            ingeridoEm: Date.now()
        });

        esconderProgressoBaseCurricular();
        uploadXlsxArmadoBaseCurricular = false;
        if (btn) btn.textContent = 'Processar e Enviar';
        let msg = `Planilha processada! ${totalLinhas} linhas gravadas.`;
        if (abasIgnoradas.length) msg += ` Abas não reconhecidas (ignoradas): ${abasIgnoradas.join(', ')}.`;
        mostrarMensagemBaseCurricular(msg, abasIgnoradas.length ? 'aviso' : 'sucesso');
        input.value = '';
        listarDocumentosBaseCurricular();
    } catch (e) {
        console.error(e);
        esconderProgressoBaseCurricular();
        uploadXlsxArmadoBaseCurricular = false;
        if (btn) btn.textContent = 'Processar e Enviar';
        mostrarMensagemBaseCurricular('Erro ao processar planilha: ' + e.message, 'erro');
    }
}

// --- Documentos em PDF (Cadernos, Material Digital, Guia Priorizado) ---

// Divisor de texto em chunks (~1000-1200 caracteres, sobreposição de ~150-200) sem depender de
// biblioteca externa: quebra por parágrafo (ou por frase, se o parágrafo sozinho já for grande demais)
// e carrega uma "cauda" do chunk anterior pro próximo, pra não perder contexto na fronteira.
function dividirEmChunksCurriculo(paginas, tamanhoAlvo = 1100, sobreposicao = 180) {
    const chunks = [];
    let atual = '';
    let paginaInicioAtual = 1;

    const empurrarChunk = (paginaFim) => {
        const texto = atual.trim();
        if (texto) chunks.push({ texto, paginaInicio: paginaInicioAtual, paginaFim });
    };

    paginas.forEach((textoPagina, idx) => {
        const numeroPagina = idx + 1;
        const trechos = textoPagina.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9])/).filter(Boolean);
        trechos.forEach(trecho => {
            if (atual.length > 0 && (atual.length + trecho.length + 1) > tamanhoAlvo) {
                empurrarChunk(numeroPagina);
                atual = atual.slice(-sobreposicao) + ' ' + trecho;
                paginaInicioAtual = numeroPagina;
            } else {
                atual = (atual + ' ' + trecho).trim();
            }
        });
    });
    empurrarChunk(paginas.length || paginaInicioAtual);
    return chunks;
}

async function apagarChunksArquivoCurriculo(fonteArquivo) {
    const snap = await db.collection('curriculo_chunks_embeddings').where('fonteArquivo', '==', fonteArquivo).get();
    await apagarDocsEmLotesBaseCurricular(snap);
}

// Extração de texto do PDF só com PDF.js - sem nenhuma chamada de IA. Testamos extrair via Claude e
// depois via Gemini (documento multimodal) pra lidar melhor com colunas/tabelas, mas a chave de IA
// configurada não tem cota gratuita pra chamadas de IA da Google (erro real: "quota exceeded...
// limit: 0"), então a busca na Tier 2 virou por palavra-chave (ver ia_estagiario.js) e a extração
// não depende mais de IA nenhuma.
async function extrairTextoPdfPorPagina(arrayBuffer) {
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const paginas = [];
    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const conteudo = await page.getTextContent();
        paginas.push(conteudo.items.map(item => item.str).join(' '));
    }
    return paginas;
}

async function processarPdfCurriculo() {
    if (typeof db === 'undefined' || !db) return mostrarMensagemBaseCurricular('Sem conexão com o banco de dados.', 'erro');
    const inputArquivo = document.getElementById('baseCurricularArquivoPdf');
    if (!inputArquivo.files || !inputArquivo.files[0]) return mostrarMensagemBaseCurricular('Selecione um arquivo PDF primeiro.', 'aviso');
    const arquivo = inputArquivo.files[0];
    const btn = document.getElementById('btnProcessarPdfBaseCurricular');

    const tipoDocumento = document.getElementById('baseCurricularTipoPdf').value;
    const disciplina = document.getElementById('baseCurricularDisciplinaPdf').value.trim();
    const todasSeries = document.getElementById('chkSerieTodasBaseCurricular').checked;
    const serieChaves = todasSeries
        ? ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'EM1', 'EM2', 'EM3']
        : Array.from(document.querySelectorAll('.chk-serie-base-curricular:checked')).map(chk => chk.value);
    if (serieChaves.length === 0) return mostrarMensagemBaseCurricular('Selecione ao menos uma série (ou marque "Todas").', 'aviso');

    try {
        esconderMensagemBaseCurricular();
        definirProgressoBaseCurricular('Verificando arquivo...', 0);
        const bytes = await arquivo.arrayBuffer();
        const hash = await calcularHashArquivoBaseCurricular(bytes.slice(0));
        const manifestId = 'pdf_' + sanitizarIdManifestoBaseCurricular(arquivo.name);
        const manifestExistente = await getData('curriculo_ingest_manifest', manifestId);

        // Mesmo padrão de botão "armado" usado na planilha - ver processarPlanilhaCurriculo.
        if (manifestExistente && manifestExistente.hashConteudo === hash && !uploadPdfArmadoBaseCurricular) {
            esconderProgressoBaseCurricular();
            uploadPdfArmadoBaseCurricular = true;
            if (btn) btn.textContent = '⚠️ Já enviado — Confirmar Substituição';
            mostrarMensagemBaseCurricular(`O arquivo "${arquivo.name}" já foi enviado antes com o mesmo conteúdo (${manifestExistente.totalUnidades} trechos). Clique em "Confirmar Substituição" pra reprocessar mesmo assim.`, 'aviso');
            return;
        }
        uploadPdfArmadoBaseCurricular = false;
        if (btn) btn.textContent = 'Processar e Enviar';

        definirProgressoBaseCurricular('Carregando biblioteca de leitura de PDF...', 2);
        await carregarBibliotecaBaseCurricular('pdf');

        definirProgressoBaseCurricular('Extraindo texto do PDF...', 5);
        const paginas = await extrairTextoPdfPorPagina(bytes);

        const textoTotal = paginas.join(' ').trim();
        if (textoTotal.length < 200) {
            esconderProgressoBaseCurricular();
            mostrarMensagemBaseCurricular('Não foi possível extrair texto suficiente deste PDF (pode ser um PDF escaneado sem OCR, que este processo não suporta ainda).', 'erro');
            return;
        }

        const chunks = dividirEmChunksCurriculo(paginas);
        await apagarChunksArquivoCurriculo(arquivo.name);

        // Sem IA nenhuma nessa etapa - grava o texto de cada chunk direto no Firestore, com uma
        // versão normalizada (sem acento/minúscula) pra busca por palavra-chave no Estagiário (ver
        // selecionarMelhoresTrechosCurriculo em ia_estagiario.js).
        await gravarChunksCurriculoEmLotes(chunks, {
            serieChaves,
            disciplinaOriginal: disciplina || null,
            tipoDocumento,
            fonteArquivo: arquivo.name
        });

        await saveData('curriculo_ingest_manifest', manifestId, {
            chaveArquivo: arquivo.name,
            tipoDocumento: 'pdf_chunk',
            hashConteudo: hash,
            totalUnidades: chunks.length,
            ingeridoEm: Date.now()
        });

        esconderProgressoBaseCurricular();
        uploadPdfArmadoBaseCurricular = false;
        if (btn) btn.textContent = 'Processar e Enviar';
        mostrarMensagemBaseCurricular(`PDF processado! ${chunks.length} trecho(s) gravados.`, 'sucesso');
        inputArquivo.value = '';
        listarDocumentosBaseCurricular();
    } catch (e) {
        console.error(e);
        esconderProgressoBaseCurricular();
        uploadPdfArmadoBaseCurricular = false;
        if (btn) btn.textContent = 'Processar e Enviar';
        mostrarMensagemBaseCurricular('Erro ao processar PDF: ' + e.message, 'erro');
    }
}

async function gravarChunksCurriculoEmLotes(chunks, metadados) {
    const TAMANHO_LOTE = 450;
    for (let i = 0; i < chunks.length; i += TAMANHO_LOTE) {
        const fatia = chunks.slice(i, i + TAMANHO_LOTE);
        const lote = db.batch();
        fatia.forEach((chunk, idx) => {
            const ref = db.collection('curriculo_chunks_embeddings').doc();
            lote.set(ref, {
                serieChaves: metadados.serieChaves,
                disciplinaOriginal: metadados.disciplinaOriginal,
                tipoDocumento: metadados.tipoDocumento,
                fonteArquivo: metadados.fonteArquivo,
                chunkIndex: i + idx,
                paginaInicio: chunk.paginaInicio,
                paginaFim: chunk.paginaFim,
                texto: chunk.texto,
                textoBuscavel: normalizarTextoComparacaoMaterialDigital(chunk.texto),
                atualizadoEm: Date.now()
            });
        });
        await lote.commit();
    }
}

// --- Lista e remoção de documentos já enviados ---

async function listarDocumentosBaseCurricular() {
    const container = document.getElementById('listaBaseCurricular');
    if (!container) return;
    if (typeof db === 'undefined' || !db) { container.innerHTML = '<p>Sem conexão com o banco.</p>'; return; }

    try {
        const snap = await db.collection('curriculo_ingest_manifest').orderBy('ingeridoEm', 'desc').get();
        if (snap.empty) { container.innerHTML = '<p class="empty-state">Nenhum documento enviado ainda.</p>'; return; }

        let html = '<table style="font-size:12px;"><thead><tr><th>Arquivo</th><th>Tipo</th><th>Unidades</th><th>Enviado em</th><th>Ações</th></tr></thead><tbody>';
        snap.forEach(doc => {
            const d = doc.data();
            const dataFormatada = d.ingeridoEm ? new Date(d.ingeridoEm).toLocaleString('pt-BR') : '-';
            // Padrão de dois cliques em vez de confirm() nativo - ver onCliqueRemoverBaseCurricular.
            const acaoHtml = docsArmadosParaRemocaoBaseCurricular.has(doc.id)
                ? `<button class="btn btn-danger btn-sm" onclick="onCliqueRemoverBaseCurricular('${doc.id}')">⚠️ Confirmar</button> <button class="btn btn-secondary btn-sm" onclick="cancelarRemocaoBaseCurricular('${doc.id}')">Cancelar</button>`
                : `<button class="btn btn-danger btn-sm" onclick="onCliqueRemoverBaseCurricular('${doc.id}')">🗑️ Remover</button>`;
            html += `<tr>
                <td>${d.chaveArquivo || '-'}</td>
                <td>${d.tipoDocumento || '-'}</td>
                <td>${d.totalUnidades ?? '-'}</td>
                <td>${dataFormatada}</td>
                <td>${acaoHtml}</td>
            </tr>`;
        });
        html += '</tbody></table>';
        container.innerHTML = html;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<p>Erro ao carregar lista de documentos.</p>';
    }
}

// Primeiro clique "arma" a remoção (troca o botão pra um estado de confirmação, com timeout que
// reverte sozinho); clicar de novo enquanto armado é que efetivamente remove. Substitui o confirm()
// nativo, que pode ser suprimido silenciosamente pelo navegador depois de várias caixas de diálogo
// nessa mesma aba.
function onCliqueRemoverBaseCurricular(manifestDocId) {
    if (docsArmadosParaRemocaoBaseCurricular.has(manifestDocId)) {
        clearTimeout(docsArmadosParaRemocaoBaseCurricular.get(manifestDocId));
        docsArmadosParaRemocaoBaseCurricular.delete(manifestDocId);
        removerDocumentoBaseCurricular(manifestDocId);
        return;
    }
    const timeoutId = setTimeout(() => {
        docsArmadosParaRemocaoBaseCurricular.delete(manifestDocId);
        listarDocumentosBaseCurricular();
    }, 5000);
    docsArmadosParaRemocaoBaseCurricular.set(manifestDocId, timeoutId);
    listarDocumentosBaseCurricular();
}

function cancelarRemocaoBaseCurricular(manifestDocId) {
    if (docsArmadosParaRemocaoBaseCurricular.has(manifestDocId)) {
        clearTimeout(docsArmadosParaRemocaoBaseCurricular.get(manifestDocId));
        docsArmadosParaRemocaoBaseCurricular.delete(manifestDocId);
    }
    listarDocumentosBaseCurricular();
}

async function removerDocumentoBaseCurricular(manifestDocId) {
    try {
        const doc = await db.collection('curriculo_ingest_manifest').doc(manifestDocId).get();
        if (!doc.exists) return;
        const d = doc.data();

        const snap = d.tipoDocumento === 'escopo_sequencia_xlsx'
            ? await db.collection('curriculo_escopo_sequencia').where('fonteArquivo', '==', d.chaveArquivo).get()
            : await db.collection('curriculo_chunks_embeddings').where('fonteArquivo', '==', d.chaveArquivo).get();

        await apagarDocsEmLotesBaseCurricular(snap);
        await db.collection('curriculo_ingest_manifest').doc(manifestDocId).delete();

        mostrarMensagemBaseCurricular(`Documento "${d.chaveArquivo || ''}" removido.`, 'sucesso');
        listarDocumentosBaseCurricular();
    } catch (e) {
        console.error(e);
        mostrarMensagemBaseCurricular('Erro ao remover: ' + e.message, 'erro');
    }
}

// --- RECUPERAÇÃO DE BACKUPS DE USUÁRIOS (SUPER ADMIN) ---
// Permite ao Super Admin ver e restaurar os backups diários de qualquer usuário
// (até 20 dias de histórico). Útil quando um professor perde os dados e não consegue
// recuperar sozinho pelo painel dele.

// Quantos slots varrer por usuário (backup diário -> ~20 dias). Definido localmente
// para o admin não depender de app.js ter carregado (BACKUP_MAX_DIAS).
const BACKUP_SLOTS_ADMIN = 20;

// Reproduz a lógica de getStorageKey (shared.js) para um usuário-alvo, sem depender
// da variável global currentViewMode (que no painel admin não reflete o perfil do
// usuário que estamos recuperando).
function chaveDadosUsuarioAlvo(user) {
    if (!user) return null;
    const role = user.role;
    if (role === 'gestor') return 'app_data_school_' + (user.schoolId || 'default') + '_gestor';
    if (role === 'aee' || role === 'projeto') return `app_data_school_${user.schoolId || 'default'}_${role}`;
    if (user.uid) return 'app_data_' + user.uid;
    return 'app_data_' + user.id;
}

// IDs onde os backups do usuário podem ter sido indexados (uid atual e id numérico antigo).
function idsBackupUsuario(user) {
    const ids = [];
    if (user.uid) ids.push(user.uid);
    if (user.id && user.id !== user.uid) ids.push(user.id);
    return ids;
}

// Varre índice + força-bruta nos slots de cada ID candidato e devolve a lista de backups
// encontrados (com contagens e os dados completos), ordenada do mais recente para o mais antigo.
async function coletarBackupsUsuario(user) {
    const encontrados = [];
    const vistos = new Set();

    for (const id of idsBackupUsuario(user)) {
        let indexSlots = [];
        try {
            const index = await getData('app_data', `backup_index_${id}`);
            if (index && Array.isArray(index.slots)) indexSlots = index.slots;
        } catch (e) {}

        for (let i = 1; i <= BACKUP_SLOTS_ADMIN; i++) {
            const chaveUnica = `${id}_${i}`;
            if (vistos.has(chaveUnica)) continue;
            try {
                const bData = await getData('app_data', `backup_${id}_slot_${i}`);
                if (!bData) continue;
                const meta = indexSlots.find(s => s.id === i) || {};
                const ts = meta.timestamp || null;
                // Backup cifrado não tem contagem para mostrar: o conteúdo é um bloco
                // opaco até alguém abri-lo com a senha do professor ou a chave de
                // suporte. A data e o rótulo vêm do índice, que segue em texto claro.
                const cifrado = bData.cifrado === true;
                encontrados.push({
                    id: i,
                    ownerId: id,
                    timestamp: ts,
                    dataLabel: ts ? new Date(ts).toLocaleString('pt-BR') : (meta.dateStr || 'Data desconhecida'),
                    label: meta.label || 'Backup',
                    cifrado: cifrado,
                    countTurmas: cifrado ? null : (bData.turmas || []).length,
                    countEstudantes: cifrado ? null : (bData.estudantes || []).length,
                    countNotas: cifrado ? null : (bData.notas || []).length,
                    data: cifrado ? null : bData,
                    dataCifrada: cifrado ? bData : null
                });
                vistos.add(chaveUnica);
            } catch (e) {}
        }
    }

    encontrados.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    return encontrados;
}

async function abrirBackupsUsuarioAdmin(userId) {
    const dataUsers = await getData('system', 'users_list');
    const users = (dataUsers && dataUsers.list) ? dataUsers.list : [];
    const user = users.find(u => String(u.id) === String(userId));
    if (!user) return alert('Usuário não encontrado.');

    let modal = document.getElementById('modalBackupsUsuarioAdmin');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modalBackupsUsuarioAdmin';
        modal.className = 'modal';
        document.body.appendChild(modal);
    }
    modal.innerHTML = `
        <div class="modal-content" style="max-width:720px;">
            <div class="modal-header" style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #e3e8ef; padding-bottom:10px; margin-bottom:12px;">
                <h2 style="margin:0;">🛟 Backups de ${user.nome || user.email}</h2>
                <button class="btn btn-sm btn-danger" style="padding:2px 8px;" onclick="closeModal('modalBackupsUsuarioAdmin')">×</button>
            </div>
            <p style="font-size:13px; color:#5f6b7f; margin-bottom:12px;">Histórico diário (até ${BACKUP_SLOTS_ADMIN} dias). <strong>Baixe</strong> o arquivo para guardar/enviar ao professor, ou <strong>restaure</strong> direto na conta dele.</p>
            <div id="statusBackupsUsuarioAdmin" style="padding:12px; text-align:center; background:#f6f8fb; border-radius:8px; margin-bottom:12px;">🔎 Procurando backups...</div>
            <div id="listaBackupsUsuarioAdmin" style="display:flex; flex-direction:column; gap:10px; max-height:340px; overflow-y:auto;"></div>
        </div>
    `;
    showModal('modalBackupsUsuarioAdmin');

    window._backupUsuarioAlvo = user;

    const encontrados = await coletarBackupsUsuario(user);
    window._backupsUsuarioEncontrados = encontrados;

    const statusEl = document.getElementById('statusBackupsUsuarioAdmin');
    const listaEl = document.getElementById('listaBackupsUsuarioAdmin');
    if (!statusEl || !listaEl) return; // modal fechado durante a busca

    // "Nenhum backup encontrado" nunca pode ser a resposta final: quem chega aqui
    // chegou porque um professor perdeu dados. A varredura forçada olha em todos os
    // IDs, nos documentos vivos e nas sobras, e diz para onde mandar o professor
    // quando a nuvem realmente não tem mais nada.
    const botaoVarredura = '<div style="margin-top:10px;">' +
        '<button class="btn btn-sm btn-danger" onclick="abrirVarreduraForcada()" ' +
        'title="Procura em todos os IDs, nos documentos vivos e nas sobras, e diz o que ainda dá para recuperar">' +
        '🔦 Varredura forçada</button></div>';

    if (encontrados.length === 0) {
        statusEl.innerHTML = '<span style="color:#e53e3e; font-weight:bold;">❌ Nenhum backup no histórico desta conta.</span>' +
            '<div style="font-size:12px; color:#5f6b7f; margin-top:6px;">Se este professor passou pela transição, ' +
            'é o esperado: o histórico em texto claro é apagado ali. Faça a varredura forçada para ver o que sobrou.</div>' +
            botaoVarredura;
        return;
    }

    statusEl.innerHTML = `<span style="color:#276749; font-weight:bold;">✅ ${encontrados.length} backup(s) encontrado(s).</span>` + botaoVarredura;
    listaEl.innerHTML = encontrados.map((b, i) => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; border:1px solid #e3e8ef; border-radius:8px; background:#f6f8fb;">
            <div>
                <div style="font-weight:bold; color:#1c2536;">${b.dataLabel}</div>
                <div style="font-size:12px; color:#5f6b7f;">${b.label}${b.cifrado
                    ? ' — <span style="color:#1f55ad;">cifrado</span>'
                    : ` — ${b.countTurmas} turmas, ${b.countEstudantes} alunos, ${b.countNotas} notas`}</div>
                <div style="font-size:10px; color:#7a869a;">Slot ${b.id} · ID ${b.ownerId}</div>
            </div>
            <div style="display:flex; gap:5px; flex-shrink:0;">
                ${b.cifrado
                    ? `<button class="btn btn-sm btn-danger" onclick="restaurarComChaveSuporte(${i})" title="Decifra aqui no seu navegador com o .pem e baixa o arquivo para entregar ao professor">🔐 Recuperar com a chave</button>`
                    : `<button class="btn btn-sm btn-info" onclick="baixarBackupUsuarioAdmin(${i})">⬇️ Baixar</button>
                       <button class="btn btn-sm btn-warning" onclick="restaurarBackupUsuarioAdmin(${i})">♻️ Restaurar</button>`}
            </div>
        </div>
    `).join('');
}

function baixarBackupUsuarioAdmin(idx) {
    const b = (window._backupsUsuarioEncontrados || [])[idx];
    const user = window._backupUsuarioAlvo;
    if (!b || !user) return;
    const base = (user.nome || user.email || 'usuario').replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const sufixo = b.timestamp ? new Date(b.timestamp).toISOString().slice(0, 10) : ('slot' + b.id);
    const nomeArq = `backup_${base}_${sufixo}.json`;
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(b.data));
    const a = document.createElement('a');
    a.setAttribute('href', dataStr);
    a.setAttribute('download', nomeArq);
    document.body.appendChild(a);
    a.click();
    a.remove();
}

// ============================================================================
//  CHAVE DE SUPORTE — a segunda cópia da chave de backup dos professores
// ----------------------------------------------------------------------------
//  O backup de cada professor é cifrado com uma chave que só ele abre (pela senha
//  da conta). Para o responsável conseguir socorrer quem perdeu o acesso, a mesma
//  chave é guardada embrulhada numa SEGUNDA cópia, que só esta chave privada abre.
//
//  A privada é gerada NO NAVEGADOR do responsável e baixada uma única vez. Ela
//  nunca entra no repositório, nunca entra no Firestore, e não há como reemiti-la:
//  perdida a privada, os backups já feitos só voltam pela senha do próprio
//  professor. Só a PÚBLICA vai para system/config_sistema.
// ============================================================================

async function mostrarStatusChaveSuporte() {
    const div = document.getElementById('statusChaveSuporte');
    if (!div || typeof db === 'undefined' || !db) return;
    try {
        const doc = await db.collection('system').doc('config_sistema').get();
        const cfg = doc.exists ? doc.data() : {};
        if (cfg.chavePublicaSuporte) {
            const quando = cfg.chavePublicaSuporteEm ? new Date(cfg.chavePublicaSuporteEm).toLocaleDateString('pt-BR') : '';
            div.innerHTML = '<span style="color:#276749;">Instalada' + (quando ? ' em ' + quando : '') + '.</span>';
        } else {
            div.innerHTML = '<span style="color:#c53030;">Nenhuma chave instalada — os backups estão sendo feitos sem rede de socorro.</span>';
        }
    } catch (e) { div.textContent = ''; }
}

async function gerarChaveSuporteAdmin() {
    if (typeof gerarParDeChavesSuporte !== 'function') return alert('O módulo de criptografia não carregou.');
    if (typeof db === 'undefined' || !db) return alert('Sem conexão com o banco.');

    try {
        const doc = await db.collection('system').doc('config_sistema').get();
        if (doc.exists && doc.data().chavePublicaSuporte) {
            if (!confirm('JÁ EXISTE uma chave de suporte instalada.\n\n' +
                'Gerar outra NÃO apaga os backups, mas os que já foram feitos ficarão ' +
                'recuperáveis apenas pela chave privada ANTIGA — guarde as duas.\n\nContinuar?')) return;
        }
    } catch (e) {}

    if (!confirm('O arquivo .pem com a chave privada será baixado AGORA e não pode ser gerado de novo.\n\n' +
        'Guarde-o fora deste computador (pen drive, cofre de senhas).\n\nPronto para baixar?')) return;

    try {
        const par = await gerarParDeChavesSuporte();
        const blob = new Blob([par.pemPrivada], { type: 'application/x-pem-file' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'profsis-chave-suporte-' + new Date().toISOString().slice(0, 10) + '.pem';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);

        alert('Par gerado.\n\nA chave pública já está no sistema e passa a proteger os próximos ' +
              'backups.\n\nGUARDE o arquivo .pem que acabou de baixar: sem ele, você não consegue ' +
              'socorrer um professor que perdeu a senha.');
        mostrarStatusChaveSuporte();
    } catch (e) {
        alert('Não consegui gerar o par: ' + e.message);
    }
}

// Restauração forçada: você importa o .pem, o SEU navegador decifra o backup do
// professor e baixa um arquivo. O conteúdo em claro nunca volta ao Firestore — é o
// professor quem o importa no aparelho dele, pela tela de restauração.
async function restaurarComChaveSuporte(idx) {
    const b = (window._backupsUsuarioEncontrados || [])[idx];
    const user = window._backupUsuarioAlvo;
    if (!b || !user) return;
    if (!user.uid) return alert('Este usuário não tem UID do Firebase Auth, então não tem chave de backup.');

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pem,.key,.txt';
    input.onchange = async () => {
        const arquivo = input.files && input.files[0];
        if (!arquivo) return;
        try {
            const privada = await importarChavePrivadaSuporte(await arquivo.text());
            const dek = await abrirChaveComSuporte(user.uid, privada);

            const chaveBase = 'backup_' + b.ownerId + '_slot_' + b.id;
            const doc = b.dataCifrada || await getData('app_data', chaveBase);
            const claro = doc && doc.cifrado
                ? await decifrarPacote(doc, dek, (n) => getData('app_data', chaveBase + '_p' + n))
                : (b.data || doc);

            if (!claro) return alert('Não encontrei o conteúdo deste backup.');

            // Entrega no mesmo formato que o professor importa no aparelho dele.
            const pacote = {
                formato: 'profsis', versao: 1, geradoEm: new Date().toISOString(),
                usuario: { nome: user.nome, email: user.email }, dados: claro
            };
            const nome = (user.nome || user.email || 'professor').replace(/[^a-z0-9]/gi, '-').toLowerCase();
            const blob = new Blob([JSON.stringify(pacote)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'recuperado-' + nome + '-' + (b.timestamp ? new Date(b.timestamp).toISOString().slice(0,10) : 'slot' + b.id) + '.profsis';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);

            alert('Backup recuperado e baixado.\n\nEnvie o arquivo ao professor e peça para ele usar ' +
                  '"Restaurar arquivo" no aparelho dele.\n\n' +
                  (claro.estudantes ? claro.estudantes.length + ' estudante(s) no arquivo.' : ''));
        } catch (e) {
            alert('Não consegui recuperar: ' + e.message);
        }
    };
    input.click();
}

async function restaurarBackupUsuarioAdmin(idx) {
    const b = (window._backupsUsuarioEncontrados || [])[idx];
    const user = window._backupUsuarioAlvo;
    if (!b || !user) return;

    const destino = chaveDadosUsuarioAlvo(user);
    if (!destino) return alert('Não foi possível determinar a conta de destino deste usuário.');

    if (!confirm(`ATENÇÃO: isso vai SUBSTITUIR os dados atuais de ${user.nome || user.email} pelos dados do backup de ${b.dataLabel}.\n\nConteúdo do backup: ${b.countTurmas} turmas, ${b.countEstudantes} alunos, ${b.countNotas} notas.\n\nDica: baixe antes um backup do estado atual, por segurança.\n\nDeseja continuar?`)) return;

    try {
        // [ADEQUAÇÃO SEDUC] Restaurar um backup significa reenviar dado pessoal para a
        // nuvem. Depois do corte isso não é mais possível: a restauração passa a
        // entregar um arquivo ao professor, que o importa no aparelho dele (Fase 2).
        if (typeof podeEnviarDadoPessoal === 'function' && !podeEnviarDadoPessoal()) {
            return alert('A restauração direta na nuvem não está mais disponível.\n\n' +
                'Baixe o backup e peça ao professor para importá-lo pelo aparelho dele.');
        }
        await saveData('app_data', destino, b.data);
        alert(`✅ Backup de ${b.dataLabel} restaurado na conta de ${user.nome || user.email}.\n\nPeça para o(a) professor(a) recarregar o sistema (ou sair e entrar novamente) para ver os dados restaurados.`);
    } catch (e) {
        alert('Erro ao restaurar: ' + e.message);
    }
}
// ============================================================================
//  VARREDURA FORÇADA — quando "não há backups" não pode ser a resposta final
// ----------------------------------------------------------------------------
//  A transição apaga, de propósito, TODO o histórico de backups em texto claro
//  (migracao.js, passo 7): eram documentos com nome de estudante dentro, e é isso
//  que a determinação da Secretaria manda tirar da nuvem. O Firestore não tem
//  lixeira — apagado ali é apagado de verdade.
//
//  O resultado é que o painel de backups responde "nenhum backup encontrado" e
//  para por aí, como se o trabalho do professor tivesse sumido. Não tinha: o que
//  a transição faz ANTES de apagar qualquer coisa é gravar tudo no aparelho dele
//  e exigir o download do arquivo .profsis. A varredura abaixo procura o que
//  sobrou em TODO lugar da nuvem, e — mais importante — diz em que estado a conta
//  está, para o responsável saber para onde mandar o professor.
// ============================================================================

// ----------------------------------------------------------------------------
//  ENUMERAR, EM VEZ DE ADIVINHAR
// ----------------------------------------------------------------------------
//  Tanto o painel de backups quanto a primeira versão desta varredura procuravam
//  nos IDs que a gente CONHECE: o uid do Firebase Auth e o id numérico antigo do
//  cadastro. Se o histórico do professor foi gravado sob um terceiro ID — conta
//  recriada no Auth, uid trocado depois de um login legado, cadastro refeito — ele
//  está no banco e ninguém o encontra, porque ninguém sabe o que procurar.
//
//  As Regras dão `read` em app_data para quem está autenticado, e em Firestore
//  `read` cobre `list`. Então dá para PERGUNTAR ao banco quais históricos existem,
//  em vez de tentar acertar o nome. Lemos só os documentos `backup_index_*`, que
//  são a lista de datas de cada histórico — pequenos, e sem dado de estudante
//  dentro. Os slots (que são grandes) só depois, e só do ID escolhido.
// ----------------------------------------------------------------------------

async function _enumerarIndicesDeBackup() {
    if (typeof db === 'undefined' || !db) return { ok: false, motivo: 'sem conexão', indices: [] };
    try {
        const campoId = firebase.firestore.FieldPath.documentId();
        const snap = await db.collection('app_data')
            .orderBy(campoId)
            .startAt('backup_index_')
            .endAt('backup_index_\uf8ff')
            .get();

        const indices = [];
        snap.forEach(doc => {
            const dono = doc.id.slice('backup_index_'.length);
            const dados = doc.data() || {};
            const slots = Array.isArray(dados.slots) ? dados.slots : [];
            const recente = slots.reduce((m, sl) => Math.max(m, sl.timestamp || 0), 0);
            indices.push({ dono: dono, slots: slots.length, maisRecente: recente || null });
        });
        return { ok: true, motivo: '', indices: indices };
    } catch (e) {
        // Regra publicada sem `list`, ou sem sessão: a varredura continua pelos IDs
        // conhecidos, e o painel diz que a enumeração não foi possível em vez de
        // fingir que o banco não tem nada.
        return { ok: false, motivo: (e && e.code) || e.message || 'desconhecido', indices: [] };
    }
}

// Quem são os donos que o cadastro conhece. O que sobra são históricos órfãos — e é
// exatamente neles que mora o backup que "não existe".
function _donosConhecidos(users) {
    const mapa = {};
    (users || []).forEach(u => {
        if (u.uid) mapa[String(u.uid)] = u;
        if (u.id) mapa[String(u.id)] = u;
    });
    return mapa;
}

// Varre os slots de um dono específico — usado quando o responsável manda inspecionar
// um histórico órfão que a enumeração revelou.
async function inspecionarDonoBackup(dono) {
    const user = window._backupUsuarioAlvo;
    const listaEl = document.getElementById('listaBackupsUsuarioAdmin');
    if (!listaEl) return;

    listaEl.insertAdjacentHTML('afterbegin',
        '<div id="inspecionandoDono" style="padding:10px; text-align:center; color:#3d4759; font-size:13px;">' +
        '🔎 Abrindo os slots de <strong>' + dono + '</strong>...</div>');

    const achados = window._achadosVarredura || [];
    let novos = 0;
    for (let i = 1; i <= BACKUP_SLOTS_ADMIN; i++) {
        const chave = 'backup_' + dono + '_slot_' + i;
        if (achados.some(a => a.chave === chave)) continue;
        let doc = null;
        try { doc = await getData('app_data', chave); } catch (e) { continue; }
        if (!doc) continue;
        achados.push({ tipo: 'slot', chave: chave, ownerId: dono, slot: i,
                       doc: doc, resumo: _resumoConteudo(doc) });
        novos++;
    }
    window._achadosVarredura = achados;

    const aviso = document.getElementById('inspecionandoDono');
    if (aviso) aviso.remove();
    if (!novos) {
        listaEl.insertAdjacentHTML('afterbegin',
            '<div style="padding:10px 12px; border-radius:8px; background:#fffaf0; border:1px solid #fbd38d; ' +
            'font-size:13px; color:#744210;">O índice de <strong>' + dono + '</strong> existe, mas os slots dele ' +
            'não estão mais no banco: foi um histórico apagado, e sobrou só a lista de datas.</div>');
        return;
    }
    listaEl.innerHTML = achados.map((a, i) => _linhaAchado(a, i)).join('');
    if (user) console.log('[Varredura] ' + novos + ' slot(s) abertos do dono ' + dono);
}

// Todo lugar da nuvem onde pode ter sobrado dado desta conta.
function _alvosVarredura(user) {
    const alvos = [];
    const escola = user.schoolId || 'default';

    for (const id of idsBackupUsuario(user)) {
        alvos.push({ tipo: 'indice', chave: 'backup_index_' + id, ownerId: id });
        for (let i = 1; i <= BACKUP_SLOTS_ADMIN; i++) {
            alvos.push({ tipo: 'slot', chave: 'backup_' + id + '_slot_' + i, ownerId: id, slot: i });
            // Sobras de backup cifrado: a transição apaga o documento principal e
            // NÃO apaga as continuações. Sozinhas elas não abrem (o iv e o primeiro
            // pedaço estavam no principal), mas denunciam que houve backup ali.
            alvos.push({ tipo: 'sobra', chave: 'backup_' + id + '_slot_' + i + '_p2', ownerId: id, slot: i });
        }
    }

    // Os documentos VIVOS. O painel de backups nunca olhou para cá, e é justamente
    // aqui que sobrevive o que a transição não apaga: turmas, agenda, planos de aula.
    if (user.uid) alvos.push({ tipo: 'vivo', chave: 'app_data_' + user.uid, ownerId: user.uid });
    if (user.id && user.id !== user.uid) alvos.push({ tipo: 'vivo', chave: 'app_data_' + user.id, ownerId: user.id });
    ['gestor', 'aee', 'projeto'].forEach(papel => {
        alvos.push({ tipo: 'vivo', chave: 'app_data_school_' + escola + '_' + papel, ownerId: escola });
    });

    return alvos;
}

function _resumoConteudo(doc) {
    if (!doc) return null;
    if (doc.cifrado === true) return { cifrado: true };
    const n = k => (doc[k] || []).length;
    return {
        cifrado: false,
        estudantes: n('estudantes'), turmas: n('turmas'), notas: n('notas'),
        ocorrencias: n('ocorrencias'), tutorados: n('tutorados'), presencas: n('presencas'),
        // "Tem alguma coisa que valha a pena" — um documento só com turmas ainda
        // serve, mas é o que a transição deixa para trás de propósito.
        temPessoal: n('estudantes') + n('tutorados') + n('ocorrencias') > 0
    };
}

// Varre tudo e devolve um relatório honesto: o que existe, o que está vazio e o
// que não existe mais. Não esconde o resultado ruim — é o resultado ruim que diz
// ao responsável que a recuperação tem de vir do aparelho do professor.
async function varreduraForcadaBackups(user) {
    const achados = [];
    const alvos = _alvosVarredura(user);
    let lidos = 0;

    // Pergunta ao banco quais históricos existem, em vez de adivinhar o nome deles.
    const enumeracao = await _enumerarIndicesDeBackup();
    let dataUsers = null;
    try { dataUsers = await getData('system', 'users_list'); } catch (e) {}
    const conhecidos = _donosConhecidos((dataUsers && dataUsers.list) || []);
    const meus = idsBackupUsuario(user).map(String);

    const historicos = enumeracao.indices.map(ix => {
        const dono = conhecidos[String(ix.dono)];
        return Object.assign({}, ix, {
            meu: meus.indexOf(String(ix.dono)) !== -1,
            deOutro: !!dono && meus.indexOf(String(ix.dono)) === -1,
            nomeDono: dono ? (dono.nome || dono.email) : null,
            orfao: !dono
        });
    });

    // Um histórico órfão pode ser o deste professor sob um ID que ninguém lembra.
    // Varremos os slots dele junto, para o responsável não precisar de um segundo passo.
    historicos.filter(h => h.orfao).forEach(h => {
        alvos.push({ tipo: 'indice', chave: 'backup_index_' + h.dono, ownerId: h.dono, orfao: true });
        for (let i = 1; i <= BACKUP_SLOTS_ADMIN; i++) {
            alvos.push({ tipo: 'slot', chave: 'backup_' + h.dono + '_slot_' + i, ownerId: h.dono, slot: i, orfao: true });
        }
    });

    for (const alvo of alvos) {
        lidos++;
        let doc = null;
        try { doc = await getData('app_data', alvo.chave); } catch (e) { continue; }
        if (!doc) continue;
        achados.push(Object.assign({}, alvo, { doc: doc, resumo: _resumoConteudo(doc) }));
    }

    // A chave de cifra existe? Sem ela nem a chave de suporte abre backup cifrado,
    // e é o que explica uma conta que parou de gerar backup depois da transição.
    let chaves = null;
    if (user.uid) {
        try {
            const d = await db.collection('chaves_backup').doc(String(user.uid)).get();
            if (d.exists) {
                const c = d.data();
                chaves = { existe: true, temSuporte: !!c.wrapSuporte, atualizadoEm: c.atualizadoEm || null };
            } else {
                chaves = { existe: false, temSuporte: false, atualizadoEm: null };
            }
        } catch (e) { chaves = null; }
    }

    return { achados: achados, documentosLidos: lidos, chaves: chaves,
             enumeracao: enumeracao, historicos: historicos };
}

function _linhaAchado(a, i) {
    const r = a.resumo || {};
    let detalhe;
    if (a.tipo === 'indice') {
        const slots = (a.doc.slots || []).length;
        detalhe = 'Índice de backups — ' + slots + ' entrada(s) registrada(s)' +
                  (slots ? '. Se os slots não aparecem abaixo, eles foram apagados e só o índice sobrou.' : '.');
    } else if (a.tipo === 'sobra') {
        detalhe = 'Continuação de um backup cifrado cujo documento principal não existe mais. ' +
                  'Sozinha ela não abre — serve como prova de que houve backup, e precisa ser apagada.';
    } else if (r.cifrado) {
        detalhe = 'Backup cifrado — abre com a chave de suporte.';
    } else {
        detalhe = r.estudantes + ' estudante(s), ' + r.turmas + ' turma(s), ' + r.notas + ' nota(s), ' +
                  r.ocorrencias + ' ocorrência(s)' + (r.temPessoal ? '' : ' — sem dado pessoal (é o que a transição deixa)');
    }
    const recuperavel = a.tipo !== 'sobra' && (r.temPessoal || r.cifrado);
    const cor = a.tipo === 'sobra' ? '#c05621' : (recuperavel ? '#276749' : '#4a5568');
    return '<div style="padding:10px 12px; border:1px solid #e3e8ef; border-radius:8px; background:#f6f8fb;">' +
        '<div style="display:flex; justify-content:space-between; gap:10px; align-items:center;">' +
            '<div><div style="font-weight:bold; color:' + cor + '; font-size:13px;">' + a.chave + '</div>' +
            '<div style="font-size:12px; color:#5f6b7f;">' + detalhe + '</div></div>' +
            (recuperavel
                ? '<button class="btn btn-sm btn-info" style="flex-shrink:0;" onclick="baixarAchadoVarredura(' + i + ')">⬇️ Baixar</button>'
                : '') +
        '</div></div>';
}

// Entrega o que a varredura achou no MESMO formato que o professor importa no
// aparelho dele. Não reenviamos nada para a nuvem: depois do corte, dado pessoal
// volta pelo aparelho, não pelo Firestore.
function baixarAchadoVarredura(idx) {
    const a = (window._achadosVarredura || [])[idx];
    const user = window._backupUsuarioAlvo;
    if (!a || !user) return;
    if (a.doc && a.doc.cifrado === true) {
        return alert('Este achado está cifrado.\n\nUse "🔐 Recuperar com a chave" na lista de backups, ' +
                     'que decifra aqui no seu navegador com o arquivo .pem.');
    }
    const pacote = {
        formato: 'profsis', versao: 1, geradoEm: new Date().toISOString(),
        origem: 'varredura-forcada:' + a.chave,
        usuario: { nome: user.nome, email: user.email }, dados: a.doc
    };
    const nome = (user.nome || user.email || 'professor').replace(/[^a-z0-9]/gi, '-').toLowerCase();
    const blob = new Blob([JSON.stringify(pacote)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = url;
    el.download = 'varredura-' + nome + '-' + a.chave + '.profsis';
    document.body.appendChild(el); el.click(); el.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// O veredito. É a parte que faltava: dizer ao responsável o que fazer quando a
// nuvem realmente não tem mais nada.
function _vereditoVarredura(rel) {
    // A `sobra` fica de fora de propósito: uma continuação sem o documento principal
    // não abre (o iv e o primeiro pedaço estavam lá). Contá-la como recuperável faria
    // o painel dizer "há o que recuperar" para quem não tem nada — que é a mentira
    // mais cara que este painel poderia contar.
    const comPessoal = rel.achados.filter(a => a.tipo !== 'sobra' && a.resumo && (a.resumo.temPessoal || a.resumo.cifrado));
    const sobras = rel.achados.filter(a => a.tipo === 'sobra');
    const indices = rel.achados.filter(a => a.tipo === 'indice');

    if (comPessoal.length) {
        return { cor: '#276749', fundo: '#f0fff4', titulo: '✅ Há o que recuperar na nuvem',
            texto: comPessoal.length + ' documento(s) ainda trazem dado do professor. Baixe o que ' +
                   'interessa e envie a ele: no aparelho dele, <strong>Dados &gt; Restaurar do meu arquivo</strong>.' };
    }

    // Chegar aqui com histórico órfão significa que a enumeração achou o índice, a
    // varredura abriu os slots dele — e não veio nada. O índice sobreviveu, os backups
    // não. Prometer "clique em Abrir para ver o conteúdo" aqui seria mandar o
    // responsável atrás de um documento que já foi lido e está vazio.
    const orfaos = (rel.historicos || []).filter(h => h.orfao);
    if (orfaos.length) {
        return { cor: '#975a16', fundo: '#fffaf0', titulo: '🔎 Só sobrou a lista de datas',
            texto: orfaos.length + ' histórico(s) de backup no banco não pertencem a nenhum cadastro atual — ' +
                   'podem ser desta pessoa, sob um ID antigo (conta recriada no Auth, uid trocado depois de um ' +
                   'login legado). Mas os <strong>slots deles já foram varridos e estão vazios</strong>: ficou o ' +
                   'índice com as datas, e os backups em si foram apagados.' +
                   '<br><br>As datas abaixo ainda servem: mostram até quando esta conta teve backup, ' +
                   'e é por elas que se escolhe o dia a recuperar pelo Point-in-Time Recovery do Firestore ' +
                   '(janela de 7 dias, no console do Google Cloud).' };
    }

    const passouPelaTransicao = indices.length > 0 || sobras.length > 0;
    return { cor: '#9b2c2c', fundo: '#fff5f5',
        titulo: passouPelaTransicao ? '⚠️ O histórico desta conta foi apagado' : '⚠️ A nuvem não tem backup desta conta',
        texto:
            (passouPelaTransicao
                ? 'Encontrei o rastro do histórico (' + (indices.length ? 'o índice' : 'sobras de backup cifrado') +
                  ') mas não os backups em si. Contas que passaram pela transição para o modo local, quando ela ' +
                  'existia, tiveram o histórico em texto claro APAGADO ali — e o Firestore não tem lixeira. ' +
                  '(Hoje esses backups são convertidos para cifrado, não apagados.)'
                : 'Não há índice nem slot desta conta em nenhum dos IDs conhecidos.') +
            '<br><br><strong>Isso não quer dizer que o professor perdeu o trabalho.</strong> Peça, nesta ordem:' +
            '<br>1. O arquivo <strong>.profsis</strong> que ele tenha baixado — e ' +
            '<strong>Dados &gt; Restaurar do meu arquivo</strong>.' +
            '<br>2. O <strong>navegador e aparelho de sempre</strong>: a cópia do aparelho é independente do ' +
            'histórico de backup, e costuma estar intacta.' +
            '<br>3. A camada pessoal cifrada na nuvem (<code>pessoal_*</code>), que volta em qualquer terminal ' +
            'com a senha dele.' +
            '<br>4. Se nada disso deu, resta a recuperação do próprio Firestore (Point-in-Time Recovery, ' +
            'janela de 7 dias, ou o export agendado) — no console do Google Cloud, fora deste sistema.' };
}

// O que o banco respondeu quando perguntamos QUAIS históricos existem. É a parte
// que responde "meus backups não aparecem": se o histórico está sob um ID que
// ninguém conhece, ele aparece aqui como órfão, com a data do backup mais recente —
// e a data é o que o professor reconhece.
function _painelHistoricos(rel) {
    if (!rel.enumeracao.ok) {
        return '<div style="margin-top:10px; padding:10px 12px; background:#fffaf0; border:1px solid #fbd38d; ' +
            'border-radius:8px; font-size:13px; color:#744210;"><strong>Não consegui listar os históricos do banco</strong> ' +
            '(' + rel.enumeracao.motivo + '). A varredura acima usou só os IDs conhecidos desta conta. ' +
            'Se as Regras publicadas não permitem <code>list</code> em <code>app_data</code>, esta parte fica cega.</div>';
    }
    if (!rel.historicos.length) {
        return '<div style="margin-top:10px; padding:10px 12px; background:#f6f8fb; border:1px solid #e3e8ef; ' +
            'border-radius:8px; font-size:13px; color:#3d4759;">O banco não tem <strong>nenhum</strong> índice de ' +
            'backup — de ninguém. Todos os históricos da escola foram apagados ou nunca existiram.</div>';
    }

    const linha = h => {
        const quando = h.maisRecente ? new Date(h.maisRecente).toLocaleString('pt-BR') : 'sem data no índice';
        let quem, cor;
        if (h.meu) { quem = 'desta conta'; cor = '#276749'; }
        else if (h.deOutro) { quem = 'de ' + h.nomeDono; cor = '#a0aec0'; }
        else { quem = 'ÓRFÃO — não pertence a nenhum cadastro'; cor = '#c05621'; }
        return '<div style="display:flex; justify-content:space-between; gap:10px; align-items:center; ' +
            'padding:8px 10px; border-bottom:1px solid #eef2f7;">' +
            '<div><div style="font-size:12px; font-weight:bold; color:' + cor + ';">' + h.dono + ' — ' + quem + '</div>' +
            '<div style="font-size:11px; color:#5f6b7f;">' + h.slots + ' backup(s) no índice · mais recente: ' + quando + '</div></div>' +
            (h.meu ? '' : '<button class="btn btn-sm btn-secondary" style="flex-shrink:0;" ' +
                'onclick="inspecionarDonoBackup(\'' + h.dono + '\')">🔎 Abrir</button>') +
            '</div>';
    };

    // Órfãos primeiro: é o que interessa a quem está procurando um backup sumido.
    const ordem = rel.historicos.slice().sort((a, b) =>
        (a.orfao ? 0 : a.meu ? 1 : 2) - (b.orfao ? 0 : b.meu ? 1 : 2));

    return '<div style="margin-top:10px; padding:10px 12px; background:#fff; border:1px solid #e3e8ef; ' +
        'border-radius:8px; text-align:left;">' +
        '<div style="font-size:13px; font-weight:bold; color:#1c2536; margin-bottom:6px;">' +
        'Históricos de backup que existem no banco (' + rel.historicos.length + ')</div>' +
        '<div style="font-size:12px; color:#5f6b7f; margin-bottom:8px;">Perguntei ao banco em vez de adivinhar o ID. ' +
        'Um histórico <strong>órfão</strong> pode ser o desta pessoa sob um ID antigo — confira pela data.</div>' +
        ordem.map(linha).join('') + '</div>';
}

async function abrirVarreduraForcada() {
    const user = window._backupUsuarioAlvo;
    if (!user) return alert('Abra a varredura pela lista de backups do usuário.');

    const statusEl = document.getElementById('statusBackupsUsuarioAdmin');
    const listaEl = document.getElementById('listaBackupsUsuarioAdmin');
    if (statusEl) statusEl.innerHTML = '🔦 Varredura forçada em andamento — procurando em todos os IDs e documentos...';
    if (listaEl) listaEl.innerHTML = '';

    const rel = await varreduraForcadaBackups(user);
    window._achadosVarredura = rel.achados;

    if (!document.getElementById('statusBackupsUsuarioAdmin')) return;  // modal fechado

    const v = _vereditoVarredura(rel);
    let chaveTxt = '';
    if (rel.chaves && !rel.chaves.existe) {
        chaveTxt = '<div style="margin-top:10px; padding:10px 12px; background:#fffaf0; border:1px solid #fbd38d; ' +
            'border-radius:8px; font-size:13px; color:#744210;"><strong>Esta conta não tem chave de backup.</strong> ' +
            'Sem ela o backup diário cifrado não é criado — a conta fica sem histórico novo depois da transição. ' +
            'Peça ao professor para <strong>sair e entrar de novo com e-mail e senha</strong> (é o login que cria a chave).</div>';
    } else if (rel.chaves && rel.chaves.existe && !rel.chaves.temSuporte) {
        chaveTxt = '<div style="margin-top:10px; padding:10px 12px; background:#fffaf0; border:1px solid #fbd38d; ' +
            'border-radius:8px; font-size:13px; color:#744210;">A chave desta conta foi criada <strong>sem cópia de ' +
            'suporte</strong>: os backups cifrados dela só abrem com a senha do próprio professor.</div>';
    }

    document.getElementById('statusBackupsUsuarioAdmin').innerHTML =
        '<div style="text-align:left; padding:12px 14px; background:' + v.fundo + '; border:1px solid ' + v.cor +
        '33; border-radius:8px;">' +
            '<div style="font-weight:bold; color:' + v.cor + '; margin-bottom:6px;">' + v.titulo + '</div>' +
            '<div style="font-size:13px; color:#1c2536; line-height:1.6;">' + v.texto + '</div>' +
        '</div>' + chaveTxt + _painelHistoricos(rel) +
        '<div style="font-size:11px; color:#7a869a; margin-top:8px; text-align:left;">' +
            rel.documentosLidos + ' documentos consultados · ' + rel.achados.length + ' com conteúdo</div>';

    document.getElementById('listaBackupsUsuarioAdmin').innerHTML =
        rel.achados.length
            ? rel.achados.map((a, i) => _linhaAchado(a, i)).join('')
            : '<div style="padding:14px; text-align:center; color:#5f6b7f; font-size:13px;">' +
              'Nenhum documento desta conta respondeu. Nem os vivos — confira se o usuário tem UID ' +
              'do Firebase Auth e se a escola dele está correta no cadastro.</div>';
}
