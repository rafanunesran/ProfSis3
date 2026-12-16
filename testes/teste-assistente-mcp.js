// ASSISTENTES AUTORIZADOS (assinatura/assistente.mjs), SEM REDE.
//
// Firestore, Google e o login do Firebase são de mentira (fetch trocado). Cobrimos:
//   1. sem token, /mcp responde 401 com o endereço dos metadados (é o que faz o Claude e o
//      ChatGPT abrirem a tela de login);
//   2. o caminho do conector: registrar → autorizar (vai para o EdiProf) → aprovar com o
//      login → token com PKCE → tools/list e status_robo;
//   3. PKCE errado, código usado duas vezes, chave revogada: tudo recusado;
//   4. chave do Perfil: criar, usar no /robo/status, listar, revogar;
//   5. o status junta agenda, feitos e FALHA do log, por aula.
const crypto = require('crypto');

const falhas = [];
const ok = (nome, cond) => {
  console.log((cond ? '  ok   ' : '  FALHA') + ' - ' + nome);
  if (!cond) falhas.push(nome);
};

const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

(async () => {
  // ---- chaves de mentira ----
  const conta = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const contaServico = { client_email: 'x@y.iam.gserviceaccount.com', private_key: conta.privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' };
  const login = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = login.publicKey.export({ format: 'jwk' });
  const cracha = (uid) => {
    const agora = Math.floor(Date.now() / 1000);
    const cab = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
    const corpo = b64u(JSON.stringify({ aud: 'profsis3', iss: 'https://securetoken.google.com/profsis3', sub: uid, iat: agora, exp: agora + 3600 }));
    const ass = crypto.sign('RSA-SHA256', Buffer.from(cab + '.' + corpo), login.privateKey);
    return cab + '.' + corpo + '.' + b64u(ass);
  };

  // ---- Firestore em memória ----
  const banco = {};
  const paraFs = v => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(paraFs) } };
    if (typeof v === 'object') { const f = {}; Object.keys(v).forEach(k => { f[k] = paraFs(v[k]); }); return { mapValue: { fields: f } }; }
    return { stringValue: String(v) };
  };
  const guardar = (caminho, obj) => { const f = {}; Object.keys(obj).forEach(k => { f[k] = paraFs(obj[k]); }); banco[caminho] = f; };
  const PREFIXO = 'https://firestore.googleapis.com/v1/projects/profsis3/databases/(default)/documents';
  const resp = (corpo, status) => new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status: status || 200, headers: { 'content-type': 'application/json' } });
  global.fetch = async (url, op) => {
    url = String(url); op = op || {};
    if (url.startsWith('https://oauth2.googleapis.com/token')) return resp({ access_token: 'g', expires_in: 3600 });
    if (url.includes('securetoken@system.gserviceaccount.com')) return resp({ keys: [Object.assign({ kid: 'k1', alg: 'RS256' }, jwk)] });
    if (url === PREFIXO + ':runQuery') {
      const q = JSON.parse(op.body).structuredQuery;
      const col = q.from[0].collectionId, campo = q.where.fieldFilter.field.fieldPath, val = q.where.fieldFilter.value.stringValue;
      const linhas = Object.keys(banco).filter(k => k.startsWith(col + '/') && banco[k][campo] && banco[k][campo].stringValue === val)
        .map(k => ({ document: { name: PREFIXO + '/' + k, fields: banco[k] } }));
      return resp(linhas.length ? linhas : [{ readTime: 'x' }]);
    }
    if (url.startsWith(PREFIXO + '/')) {
      const [caminho, qs] = url.slice(PREFIXO.length + 1).split('?');
      const metodo = op.method || 'GET';
      if (metodo === 'GET') return banco[caminho] ? resp({ name: caminho, fields: banco[caminho] }) : resp({ error: {} }, 404);
      if (metodo === 'DELETE') { delete banco[caminho]; return resp({}); }
      if (metodo === 'PATCH') {
        const campos = JSON.parse(op.body).fields;
        const mascara = new URLSearchParams(qs).getAll('updateMask.fieldPaths');
        banco[caminho] = banco[caminho] || {};
        mascara.forEach(k => {
          if (k.indexOf('`') === -1) { if (k in campos) banco[caminho][k] = campos[k]; else delete banco[caminho][k]; return; }
          const partes = k.match(/`[^`]*`/g).map(x => x.slice(1, -1));
          let src = { mapValue: { fields: campos } }, dst = { mapValue: { fields: banco[caminho] } };
          partes.forEach((pt, i) => {
            src = src.mapValue.fields[pt];
            if (i === partes.length - 1) { dst.mapValue.fields[pt] = src; return; }
            dst.mapValue.fields[pt] = dst.mapValue.fields[pt] || { mapValue: { fields: {} } };
            dst = dst.mapValue.fields[pt];
          });
        });
        return resp({});
      }
    }
    throw new Error('fetch inesperado: ' + url);
  };

  const A = await import('../assinatura/assistente.mjs');
  const amb = { FIREBASE_PROJECT_ID: 'profsis3', FIREBASE_SERVICE_ACCOUNT: JSON.stringify(contaServico), SITE_EDIPROF: 'https://ediprof.vercel.app' };
  const S = 'https://profsis.vercel.app';
  const chamar = (rota, caminho, op) => A.tratarAssistente(new Request(S + caminho + (caminho.includes('?') ? '&' : '?') + 'rota=' + rota, op), amb);

  // ---- dados do robô ----
  const uid = 'uidRafael';
  const hojeSP = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const ms = (hhmm) => Date.parse(hojeSP + 'T' + hhmm + ':00-03:00');
  guardar('system/robo_sync_' + uid, {
    aparelhos: { cel1: { nome: 'Xiaomi', versao: '1.0', visto: Date.now(), situacao: '🟢 Ativo', rodando: false, erro: '' },
                 tab: { nome: 'Samsung', versao: '0.9', visto: Date.now() - 3 * 86400000, situacao: '🔄 Lançando', rodando: true, erro: '' } },
    feitos: { [hojeSP + '_b1_t7']: { chamada: { v: true, em: ms('07:04'), por: 'Xiaomi' }, registro: { v: true, em: ms('07:05'), por: 'Xiaomi' } },
              [hojeSP + '_b2_t9']: { registro: { v: true, em: ms('15:20'), por: 'Xiaomi' } } },
    agenda: { [hojeSP]: { em: Date.now(), aulas: [
      { id: hojeSP + '_b1_t7', turma: '7A', inicio: '07:00', fim: '07:50' },
      { id: hojeSP + '_b2_t9', turma: '9A', inicio: '15:10', fim: '16:00' },
      { id: hojeSP + '_b3_t8', turma: '8C', inicio: '16:00', fim: '16:50' }] } }
  });
  guardar('system/robo_log_' + uid + '_cel1', { itens: JSON.stringify([
    { em: ms('07:02'), t: 'Início: chamada 7A ' + hojeSP + ' 07:00' },
    { em: ms('15:15'), t: 'FALHA chamada ' + hojeSP + '_b2_t9: O calendário não carregou' },
    { em: ms('15:16'), t: '❌ chamada 9A 15:10: O calendário não carregou' }]) });

  // 1. sem token
  let r = await chamar('mcp', '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
  ok('sem token: 401', r.status === 401);
  ok('401 aponta os metadados', /resource_metadata="https:\/\/profsis\.vercel\.app\/\.well-known\/oauth-protected-resource"/.test(r.headers.get('www-authenticate') || ''));
  r = await chamar('meta-auth', '/.well-known/oauth-authorization-server', {});
  const meta = await r.json();
  ok('metadados com registro, PKCE e token', meta.registration_endpoint === S + '/oauth/registrar' && meta.code_challenge_methods_supported[0] === 'S256' && meta.token_endpoint === S + '/oauth/token');

  // 2. conector
  r = await chamar('registrar', '/oauth/registrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }) });
  const cli = await r.json();
  ok('registro dinâmico devolve client_id', r.status === 201 && /^cli_/.test(cli.client_id));
  r = await chamar('registrar', '/oauth/registrar', { method: 'POST', body: JSON.stringify({ redirect_uris: ['http://malvado.com/cb'] }) });
  ok('redirect http de fora é recusado', r.status === 400);

  const verificador = b64u(crypto.randomBytes(32));
  const desafio = b64u(crypto.createHash('sha256').update(verificador).digest());
  const qs = new URLSearchParams({ response_type: 'code', client_id: cli.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: desafio, code_challenge_method: 'S256', state: 'st1' });
  r = await chamar('autorizar', '/oauth/autorizar?' + qs, { redirect: 'manual' });
  const ida = r.headers.get('location') || '';
  ok('autorizar leva ao EdiProf', r.status === 302 && ida.startsWith('https://ediprof.vercel.app/?autorizarAssistente=ped_'));
  const pedido = new URL(ida).searchParams.get('autorizarAssistente');
  r = await chamar('autorizar', '/oauth/autorizar?' + new URLSearchParams(Object.assign(Object.fromEntries(qs), { redirect_uri: 'https://outro.com/cb' })), {});
  ok('redirect não cadastrado não passa', r.status === 400);

  r = await chamar('aprovar', '/oauth/aprovar?pedido=' + pedido, { headers: { origin: 'https://ediprof.vercel.app' } });
  const info = await r.json();
  ok('EdiProf vê o nome do assistente', info.nome === 'Claude' && info.destino === 'claude.ai' && r.headers.get('access-control-allow-origin') === 'https://ediprof.vercel.app');
  r = await chamar('aprovar', '/oauth/aprovar', { method: 'POST', body: JSON.stringify({ pedido, decisao: 'autorizar' }) });
  ok('aprovar sem login: 401', r.status === 401);
  r = await chamar('aprovar', '/oauth/aprovar', { method: 'POST', headers: { authorization: 'Bearer ' + cracha(uid) }, body: JSON.stringify({ pedido, decisao: 'autorizar' }) });
  const volta = new URL((await r.json()).redirect);
  ok('aprovar devolve code e state', volta.searchParams.get('state') === 'st1' && /^edic_/.test(volta.searchParams.get('code') || ''));
  const codigo = volta.searchParams.get('code');

  const tok = (corpo) => chamar('token', '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(corpo).toString() });
  r = await tok({ grant_type: 'authorization_code', code: codigo, code_verifier: 'errado', client_id: cli.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback' });
  ok('PKCE errado é recusado', r.status === 400);
  r = await tok({ grant_type: 'authorization_code', code: codigo, code_verifier: verificador, client_id: cli.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback' });
  ok('código vale uma vez só (queimado pela tentativa errada)', r.status === 400);

  // de novo, certo
  r = await chamar('autorizar', '/oauth/autorizar?' + qs, {});
  const pedido2 = new URL(r.headers.get('location')).searchParams.get('autorizarAssistente');
  r = await chamar('aprovar', '/oauth/aprovar', { method: 'POST', headers: { authorization: 'Bearer ' + cracha(uid) }, body: JSON.stringify({ pedido: pedido2, decisao: 'autorizar' }) });
  const codigo2 = new URL((await r.json()).redirect).searchParams.get('code');
  r = await tok({ grant_type: 'authorization_code', code: codigo2, code_verifier: verificador, client_id: cli.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback' });
  const tk = await r.json();
  ok('token emitido', r.status === 200 && /^edi_/.test(tk.access_token) && /^edir_/.test(tk.refresh_token));

  const mcp = (token, corpo) => chamar('mcp', '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  r = await mcp(tk.access_token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  const ini = await r.json();
  ok('initialize', ini.result && ini.result.protocolVersion === '2025-06-18' && ini.result.capabilities.tools);
  r = await mcp(tk.access_token, { jsonrpc: '2.0', method: 'notifications/initialized' });
  ok('notificação: 202', r.status === 202);
  r = await mcp(tk.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const nomes = (await r.json()).result.tools.map(t => t.name);
  ok('ferramentas: leitura e escrita', ['status_robo','acoes_robo','aulas_do_dia','ler_edi','salvar_registro_aula','alterar_edi','desfazer_edi','robo_refazer'].every(n => nomes.includes(n)));
  r = await mcp(tk.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'status_robo', arguments: {} } });
  const st = (await r.json()).result;
  const aulas = st.structuredContent.aulas;
  ok('7A: chamada e registro feitos', aulas[0].turma === '7A' && aulas[0].chamada.estado === 'feito' && aulas[0].registro.estado === 'feito');
  ok('9A: chamada falhou com motivo', aulas[1].chamada.estado === 'falhou' && aulas[1].chamada.motivo === 'O calendário não carregou' && aulas[1].registro.estado === 'feito');
  ok('8C: pendente', aulas[2].chamada.estado === 'pendente');
  ok('tablet travado aparece sem sinal', st.structuredContent.aparelhos.find(a => a.nome === 'Samsung').semSinal === true);
  ok('texto legível', /7A 07:00: ✅ chamada 07:04/.test(st.content[0].text) && /❌ chamada/.test(st.content[0].text));
  r = await mcp(tk.access_token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'acoes_robo', arguments: { filtro: '9a' } } });
  ok('acoes_robo filtra', /9A 15:10/.test((await r.json()).result.content[0].text));

  // refresh
  r = await tok({ grant_type: 'refresh_token', refresh_token: tk.refresh_token });
  const tk2 = await r.json();
  ok('refresh dá token novo', r.status === 200 && tk2.access_token !== tk.access_token);
  r = await mcp(tk.access_token, { jsonrpc: '2.0', id: 5, method: 'ping' });
  ok('token antigo deixa de valer após refresh', r.status === 401);
  r = await tok({ grant_type: 'refresh_token', refresh_token: tk.refresh_token });
  ok('refresh antigo não vale de novo', r.status === 400);

  // 4. chave do Perfil
  const ger = (metodo, corpo, q) => chamar('gerenciar', '/assistentes' + (q || ''), { method: metodo, headers: { authorization: 'Bearer ' + cracha(uid), origin: 'https://ediprof.vercel.app' }, body: corpo ? JSON.stringify(corpo) : undefined });
  r = await ger('POST', { nome: 'ChatGPT' });
  const ch = await r.json();
  ok('chave criada', /^edi_/.test(ch.chave) && ch.mcp === S + '/mcp');
  r = await chamar('status', '/robo/status?formato=texto', { headers: { authorization: 'Bearer ' + ch.chave } });
  ok('chave lê /robo/status', r.status === 200 && /7A 07:00/.test(await r.text()));
  r = await ger('GET');
  const lista = (await r.json()).autorizacoes;
  ok('lista tem o conector e a chave', lista.length === 2 && lista.some(a => a.tipo === 'chave') && lista.some(a => a.tipo === 'conector' && a.nome === 'Claude'));
  r = await A.tratarAssistente(new Request(S + '/assistentes?rota=gerenciar&id=' + ch.id, { method: 'DELETE', headers: { authorization: 'Bearer ' + cracha('outroProfessor') } }), amb);
  ok('outro professor não revoga', r.status === 404);
  r = await ger('DELETE', null, '?id=' + ch.id);
  ok('revogar', r.status === 200);
  r = await chamar('status', '/robo/status', { headers: { authorization: 'Bearer ' + ch.chave } });
  ok('chave revogada não lê mais', r.status === 401);
  ok('tokens da chave apagados', !Object.keys(banco).some(k => k.startsWith('assistentes_tokens/') && banco[k].aut.stringValue === ch.id));

  // outro professor com chave própria não vê o robô do Rafael
  r = await A.tratarAssistente(new Request(S + '/assistentes?rota=gerenciar', { method: 'POST', headers: { authorization: 'Bearer ' + cracha('outroProfessor') }, body: '{}' }), amb);
  const ch2 = await r.json();
  r = await chamar('status', '/robo/status', { headers: { authorization: 'Bearer ' + ch2.chave } });
  ok('chave de outro professor só vê o robô dele', (await r.json()).aparelhos.length === 0);

  // 6. dados do EdiProf (camada em claro) com o token do conector (tk2)
  const shared = require('fs').readFileSync(require('path').join(__dirname, '..', 'shared.js'), 'utf8');
  const listaShared = eval(shared.match(/const CAMPOS_NUVEM = (\[[\s\S]*?\]);/)[1]);
  const E = await import('../assinatura/edi-dados.mjs');
  ok('CAMPOS_NUVEM igual ao shared.js', JSON.stringify(listaShared) === JSON.stringify(E.CAMPOS_NUVEM));
  const dowHoje = new Date(hojeSP + 'T12:00:00Z').getUTCDay();
  guardar('app_data/app_data_' + uid, {
    turmas: [{ id: 't7', nome: '7A', disciplina: 'Arte' }, { id: 't9', nome: '9A', disciplina: 'Arte' }],
    schoolGrade: [{ id: 'b1', diaSemana: dowHoje, inicio: '07:00', fim: '07:50' }, { id: 'b2', diaSemana: dowHoje, inicio: '15:10', fim: '16:00' }],
    horariosAulas: [{ id_bloco: 'b1', id_turma: 't7', tipo: 'aula' }, { id_bloco: 'b2', id_turma: 't9', tipo: 'aula' }],
    registrosAula: [{ id: 1, id_turma: 't7', data: hojeSP, conteudo: 'Cores primárias' }],
    eventos: [], estudantes: [{ id: 'e1', nome: 'Fulano de Tal' }], notas: [{ x: 1 }],
    googleCalendar: { token: 'segredo' }
  });
  const chamarFerr = async (nome, args, token) => {
    const r = await mcp(token || tk2.access_token, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: nome, arguments: args || {} } });
    return (await r.json()).result;
  };
  let res = await chamarFerr('ler_edi', { campos: ['turmas', 'estudantes', 'notas', 'googleCalendar', 'registrosAula'] });
  const txt = JSON.stringify(res.structuredContent);
  ok('ler_edi não entrega estudante, nota nem token do Google', !/Fulano|segredo/.test(txt) && !('estudantes' in res.structuredContent) && /pessoais/.test(res.structuredContent._fora));
  ok('ler_edi entrega turmas e registros', res.structuredContent.turmas.length === 2 && res.structuredContent.registrosAula.length === 1);
  res = await chamarFerr('ler_edi', {});
  ok('ler_edi sem campos: resumo sem campo pessoal', res.structuredContent.turmas.length === 2 && !res.structuredContent.campos.some(c => c.campo === 'estudantes'));
  res = await chamarFerr('aulas_do_dia', {});
  ok('aulas_do_dia com registro e id do robô', res.structuredContent.aulas.length === 2 && res.structuredContent.aulas[0].registro === 'Cores primárias' && res.structuredContent.aulas[1].idAulaRobo === hojeSP + '_b2_t9');
  res = await chamarFerr('salvar_registro_aula', { turma: '9º ano A', dia: hojeSP, conteudo: 'Leitura de imagem' });
  ok('salvar_registro_aula cria, achando "9º ano A" = 9A', res.structuredContent.ok && res.structuredContent.acao === 'criado' && res.structuredContent.turma === '9A');
  res = await chamarFerr('salvar_registro_aula', { turma: 'A', dia: hojeSP, conteudo: 'x' });
  ok('turma ambígua pede o id', res.structuredContent.ok === false && res.structuredContent.turmas.length === 2);
  res = await chamarFerr('salvar_registro_aula', { turma: '7A', dia: hojeSP, conteudo: 'Mistura de cores', modo: 'acrescentar' });
  const regs = () => { const v = banco['app_data/app_data_' + uid].registrosAula.arrayValue.values; return v.map(x => ({ t: x.mapValue.fields.id_turma.stringValue, c: x.mapValue.fields.conteudo.stringValue })); };
  ok('acrescentar junta ao texto', regs().find(r => r.t === 't7').c === 'Cores primárias\nMistura de cores');
  ok('campos pessoais continuam intactos no documento', banco['app_data/app_data_' + uid].estudantes && banco['app_data/app_data_' + uid].notas);
  res = await chamarFerr('desfazer_edi', {});
  ok('desfazer volta o acrescentar', res.structuredContent.ok && regs().find(r => r.t === 't7').c === 'Cores primárias' && regs().length === 2);
  res = await chamarFerr('alterar_edi', { campo: 'estudantes', valor: [] });
  ok('alterar campo pessoal é recusado', res.isError === true && banco['app_data/app_data_' + uid].estudantes);
  res = await chamarFerr('alterar_edi', { campo: 'eventos', valor: [{ id: 'ev1', titulo: 'Conselho', data: hojeSP }], motivo: 'conselho' });
  ok('alterar eventos', res.structuredContent.ok && banco['app_data/app_data_' + uid].eventos.arrayValue.values.length === 1);
  res = await chamarFerr('desfazer_edi', {});
  ok('desfazer eventos', res.structuredContent.ok && (banco['app_data/app_data_' + uid].eventos.arrayValue.values || []).length === 0);
  res = await chamarFerr('robo_refazer', { aula: hojeSP + '_b1_t7', parte: 'chamada' });
  const marca = banco['system/robo_sync_' + uid].feitos.mapValue.fields[hojeSP + '_b1_t7'].mapValue.fields;
  ok('robo_refazer marca v:false mais nova, sem apagar o registro', marca.chamada.mapValue.fields.v.booleanValue === false && marca.registro.mapValue.fields.v.booleanValue === true && Number(marca.chamada.mapValue.fields.em.integerValue) > ms('07:04'));
  ok('aparelhos e agenda do robô intactos', banco['system/robo_sync_' + uid].aparelhos && banco['system/robo_sync_' + uid].agenda);
  // permissão só leitura
  const autId = Object.keys(banco).find(k => k.startsWith('assistentes_autorizacoes/') && banco[k].tipo.stringValue === 'conector').split('/')[1];
  r = await ger('PATCH', { id: autId, podeAlterar: false });
  ok('Perfil desliga alterações', r.status === 200);
  res = await chamarFerr('salvar_registro_aula', { turma: '7A', dia: hojeSP, conteudo: 'x' });
  ok('sem permissão: escrita recusada', res.isError === true);
  res = await chamarFerr('aulas_do_dia', {});
  ok('sem permissão: leitura continua', res.structuredContent.aulas.length === 2);

  console.log(falhas.length ? '\n' + falhas.length + ' falha(s)' : '\nTudo certo.');
  process.exit(falhas.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
