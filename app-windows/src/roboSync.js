// Robô em mais de um aparelho: cópia de RoboSync.kt. Os mesmos documentos do Firestore
// (system/robo_trava_<uid>, system/robo_sync_<uid>, system/robo_log_<uid>_<aparelho>), então o
// computador entra na sincronização como mais um aparelho, ao lado dos celulares.
'use strict';
const os = require('os');
const crypto = require('crypto');
const { app } = require('electron');
const prefs = require('./prefs');

const p = () => prefs('robo_sync');
const robo = () => require('./robo');
const servico = () => require('./roboServico');

const TRAVA_MS = 3 * 60 * 1000;
const RENOVA_MS = 60 * 1000;
const TIMEOUT = 12000;
const estado = { perdeuTrava: false };

// ------------------------------------------------------------------ identidade
function aparelho() {
  let id = p().get('aparelho', null);
  if (id) return id;
  id = 'a' + crypto.randomBytes(8).toString('hex');
  p().set({ aparelho: id });
  return id;
}

function nome() {
  const n = p().get('nome', '');
  if (n && String(n).trim()) return n;
  return ('Computador ' + (os.hostname() || '')).trim();
}

function configurado() { return !!p().get('uid', null) && !!p().get('refresh', null); }

function configurar(json) {
  let o; try { o = JSON.parse(json); } catch (e) { return; }
  if (!o || typeof o !== 'object') return;
  const uid = String(o.uid || '');
  if (!uid.trim()) { p().remove('uid', 'refresh', 'idToken'); return; }
  const c = { uid };
  if (uid !== p().get('uid', null)) c.idToken = undefined;
  if (o.refreshToken) c.refresh = String(o.refreshToken);
  if (o.apiKey) c.apiKey = String(o.apiKey);
  if (o.projectId) c.projeto = String(o.projectId);
  if (o.nome && String(o.nome).trim()) c.nome = String(o.nome).slice(0, 40);
  p().set(c);
}

function info() { return JSON.stringify({ aparelho: aparelho(), nome: nome(), configurado: configurado(), uid: p().get('uid', '') }); }

// ------------------------------------------------------------------ rede
async function http(metodo, url, corpo, token, tipo = 'application/json') {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (corpo != null) headers['Content-Type'] = tipo;
    const r = await fetch(url, { method: metodo, headers, body: corpo != null ? corpo : undefined, signal: ctrl.signal });
    return [r.status, await r.text()];
  } catch (e) { return [-1, (e && e.name) + ': ' + (e && e.message)]; } finally { clearTimeout(t); }
}

async function token() {
  const atual = p().get('idToken', null);
  if (atual && (p().get('idTokenAte', 0) || 0) > Date.now() + 120000) return atual;
  const refresh = p().get('refresh', null), key = p().get('apiKey', null);
  if (!refresh || !key) return null;
  const [cod, txt] = await http('POST', 'https://securetoken.googleapis.com/v1/token?key=' + key,
    'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refresh), null, 'application/x-www-form-urlencoded');
  if (cod !== 200) return null;
  let r; try { r = JSON.parse(txt); } catch (e) { return null; }
  if (!r.id_token) return null;
  p().set({ idToken: r.id_token, idTokenAte: Date.now() + (parseInt(r.expires_in || '3600', 10) * 1000), refresh: r.refresh_token || refresh });
  return r.id_token;
}

function base() { return 'https://firestore.googleapis.com/v1/projects/' + (p().get('projeto', null) || 'profsis3') + '/databases/(default)/documents/system/'; }
function uid() { return p().get('uid', '') || ''; }

async function ler(nomeDoc) {
  const tk = await token(); if (!tk) return null;
  const [cod, txt] = await http('GET', base() + nomeDoc, null, tk);
  if (cod === 404) return { campos: {}, atualizado: null };
  if (cod !== 200) return null;
  let o; try { o = JSON.parse(txt); } catch (e) { return null; }
  return { campos: o.fields || {}, atualizado: o.updateTime || null };
}

async function gravar(nomeDoc, campos, caminhos, condicao) {
  const tk = await token(); if (!tk) return -1;
  const q = [];
  caminhos.forEach(c => q.push('updateMask.fieldPaths=' + encodeURIComponent(c)));
  if (condicao) { const i = condicao.indexOf('='); q.push('currentDocument.' + condicao.slice(0, i) + '=' + encodeURIComponent(condicao.slice(i + 1))); }
  return (await http('PATCH', base() + nomeDoc + (q.length ? '?' + q.join('&') : ''), JSON.stringify({ fields: campos }), tk))[0];
}

function fv(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'object') { const f = {}; Object.keys(v).forEach(k => { f[k] = fv(v[k]); }); return { mapValue: { fields: f } }; }
  return { stringValue: String(v) };
}

function jv(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('integerValue' in v) return parseInt(v.integerValue, 10) || 0;
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('mapValue' in v) { const o = {}; const f = (v.mapValue && v.mapValue.fields) || {}; Object.keys(f).forEach(k => { o[k] = jv(f[k]); }); return o; }
  return null;
}
function campo(d, n) { return jv(d.campos[n]); }
function cam(...partes) { return partes.map(x => /^[A-Za-z_][A-Za-z_0-9]*$/.test(x) ? x : '`' + String(x).replace(/`/g, '\\`') + '`').join('.'); }

// ------------------------------------------------------------------ trava
// Devolve {tipo:'minha', assumiuDe} | {tipo:'ocupada', nome, ate} | {tipo:'semSync', motivo}
async function pegarTrava() {
  estado.perdeuTrava = false;
  if (!configurado()) return { tipo: 'semSync', motivo: 'EdiProf ainda não conectado neste aparelho' };
  const eu = aparelho(), doc = 'robo_trava_' + uid();
  for (let i = 0; i < 3; i++) {
    const d = await ler(doc);
    if (!d) return { tipo: 'semSync', motivo: 'sem conexão com o EdiProf' };
    const dono = campo(d, 'aparelho'), ate = campo(d, 'ate') || 0, agora = Date.now();
    if (dono && dono !== eu && ate > agora) return { tipo: 'ocupada', nome: campo(d, 'nome') || 'outro aparelho', ate };
    const sumiu = (dono && dono !== eu && ate > 0) ? (campo(d, 'nome') || 'outro aparelho') : null;
    const novo = { aparelho: fv(eu), nome: fv(nome()), ate: fv(agora + TRAVA_MS), desde: fv(agora) };
    const cond = d.atualizado == null ? 'exists=false' : 'updateTime=' + d.atualizado;
    const cod = await gravar(doc, novo, ['aparelho', 'nome', 'ate', 'desde'], cond);
    if (cod === 200) return { tipo: 'minha', assumiuDe: sumiu };
    if (cod !== 400 && cod !== 409 && cod !== 412) return { tipo: 'semSync', motivo: 'trava não gravada (' + cod + ')' };
  }
  return { tipo: 'semSync', motivo: 'trava recusada 3 vezes' };
}

async function renovarTrava() {
  if (!configurado()) return true;
  const doc = 'robo_trava_' + uid();
  const d = await ler(doc);
  if (!d) return true;
  const dono = campo(d, 'aparelho');
  if (dono && dono !== aparelho() && (campo(d, 'ate') || 0) > Date.now()) { estado.perdeuTrava = true; return false; }
  await gravar(doc, { aparelho: fv(aparelho()), nome: fv(nome()), ate: fv(Date.now() + TRAVA_MS) }, ['aparelho', 'nome', 'ate']);
  return true;
}

async function soltarTrava() {
  if (!configurado()) return;
  const doc = 'robo_trava_' + uid();
  const d = await ler(doc);
  if (!d || campo(d, 'aparelho') !== aparelho()) return;
  await gravar(doc, { ate: fv(0) }, ['ate']);
}

// ------------------------------------------------------------------ marcas
async function sincronizarFeitos() {
  if (!configurado()) return false;
  robo().subirFeitosAntigos();
  const d = await ler('robo_sync_' + uid());
  if (!d) return false;
  const remotos = campo(d, 'feitos') || {};
  const principal = campo(d, 'principal') || '';
  const nomes = campo(d, 'aparelhos') || {};
  p().set({ principal, principal_nome: (nomes[principal] && nomes[principal].nome) || '' });
  robo().mesclarFeitos(remotos);
  const limite = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const lim = limite.getFullYear() + '-' + String(limite.getMonth() + 1).padStart(2, '0') + '-' + String(limite.getDate()).padStart(2, '0');
  const velhos = Object.keys(remotos).filter(k => k.slice(0, 10) < lim);
  return enviarFeitos(velhos);
}

async function enviarFeitos(apagar = []) {
  if (!configurado()) return false;
  const fila = robo().feitosParaEnviar();
  if (!fila.length && !apagar.length) return true;
  const porAula = {}, caminhos = [];
  fila.forEach(m => {
    if (!m) return;
    (porAula[m.id] = porAula[m.id] || {})[m.parte] = Object.assign({ v: !!m.v, em: Number(m.em) || 0, por: m.por || '' }, m.s ? { s: String(m.s) } : {});
    caminhos.push(cam('feitos', m.id, m.parte));
  });
  apagar.forEach(k => caminhos.push(cam('feitos', k)));
  const cod = await gravar('robo_sync_' + uid(), { feitos: fv(porAula) }, caminhos);
  if (cod === 200) robo().feitosEnviados(fila.length);
  return cod === 200;
}

// ------------------------------------------------------------------ situação e registro
async function situacao(texto, rodando, erro) {
  if (!configurado()) return;
  const eu = aparelho();
  const v = { nome: nome(), visto: Date.now(), situacao: String(texto).slice(0, 200), rodando: !!rodando, erro: String(erro || '').slice(0, 300), versao: app.getVersion() + ' (Windows)' };
  await gravar('robo_sync_' + uid(), { aparelhos: fv({ [eu]: v }) }, [cam('aparelhos', eu)]);
}

function fmt(ms) {
  return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).replace(',', '');
}

async function enviarLog() {
  if (!configurado()) return;
  let lista; try { lista = JSON.parse(robo().logPainel(true)); } catch (e) { lista = []; }
  const ult = lista.slice(-400);
  const marca = ult.length + ':' + ((ult[ult.length - 1] || {}).em || 0);
  if (marca === p().get('log_enviado', '')) return;
  const linhas = ult.map(o => fmt(o.em) + '  ' + o.t + '\n').join('');
  let diags; try { diags = JSON.parse(robo().diagnosticos()); } catch (e) { diags = []; }
  const dtxt = diags.map(o => '=== ' + fmt(o.em) + '\n' + o.t + '\n\n').join('');
  const campos = { em: fv(Date.now()), nome: fv(nome()), aparelho: fv(aparelho()), itens: fv(JSON.stringify(ult)), linhas: fv(linhas), diagnosticos: fv(dtxt.slice(-200000)) };
  const cod = await gravar('robo_log_' + uid() + '_' + aparelho(), campos, ['em', 'nome', 'aparelho', 'itens', 'linhas', 'diagnosticos']);
  if (cod === 200) p().set({ log_enviado: marca });
}

function sincronizarTudo() {
  (async () => {
    try {
      await sincronizarFeitos();
      if (!servico().estado.rodando) await situacao(robo().pausado() ? '⏸ Pausado' : '🟢 Ativo', false, ultimoErro());
      await enviarLog();
    } catch (e) { }
  })();
}

function outroLanca() {
  const pr = p().get('principal', '') || '';
  if (!pr || pr === aparelho()) return null;
  return p().get('principal_nome', '') || 'outro aparelho';
}

function ultimoErro() { const e = p().get('ultimo_erro', ''); return e ? e : null; }
function guardarErro(erro) { p().set({ ultimo_erro: erro || '' }); }

module.exports = {
  TRAVA_MS, RENOVA_MS, estado, aparelho, nome, configurado, configurar, info,
  pegarTrava, renovarTrava, soltarTrava, sincronizarFeitos, enviarFeitos, situacao, enviarLog,
  sincronizarTudo, outroLanca, ultimoErro, guardarErro,
};
