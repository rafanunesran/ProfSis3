// Fila do robô da Sala do Futuro no computador. Cópia fiel de RoboSalaFuturo.kt (APK):
// tarefas do dia vindas do EdiProf, marcas de feito, liberação pela chamada salva, pedidos de
// notas, registro (12 meses), diagnósticos e o "alarme" 2 min depois do início de cada aula
// (campo "libera", 15/12; tarefas sem ele: 5 min antes do fim). Faltosos ou registro mudados
// no EdiProf depois do lançamento (assinChamada/assinRegistro) põem a parte de volta na fila.
'use strict';
const prefs = require('./prefs');

const p = () => prefs('robo_sala_futuro');
const ANTES_DO_FIM = 5 * 60 * 1000;
const UM_ANO = 365 * 24 * 3600 * 1000;

const sync = () => require('./roboSync');
const servico = () => require('./roboServico');
const avisos = () => require('./avisos');

function isoDia(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function hojeIso() { return isoDia(Date.now()); }

function tarefas() { return p().getJson('tarefas', []) || []; }
function feitos() { return p().getJson('feitos', {}) || {}; }
function liberadas() { return p().getJson('liberadas', {}) || {}; }

function horaEmMs(t, campo) {
  const data = String(t.data || ''), h = String(t[campo] || '');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data), n = /^(\d{1,2}):(\d{2})/.exec(h);
  if (!m || !n) return 0;
  return new Date(+m[1], +m[2] - 1, +m[3], +n[1], +n[2], 0, 0).getTime();
}
function liberaEmMs(t) {
  if (t.libera) { const l = horaEmMs(t, 'libera'); if (l) return l; }
  const f = horaEmMs(t, 'fim'); return f === 0 ? 0 : f - ANTES_DO_FIM;
}

function assinatura(t, parte) { return String((t && t[parte === 'chamada' ? 'assinChamada' : 'assinRegistro']) || ''); }

// Pedido de 15/12: faltosos ou registro mudaram no EdiProf depois de lançados → lança de novo.
function relancarMudancas(novas) {
  const f = feitos(), em = feitosEm();
  let mudou = false;
  novas.forEach(t => {
    const estado = t && f[t.id];
    if (!estado) return;
    ['chamada', 'registro'].forEach(parte => {
      if (!estado[parte]) return;
      const antes = String((em[t.id + ':' + parte] || {}).s || ''), agora = assinatura(t, parte);
      if (!antes || !agora || antes === agora) return;
      refazer(t.id, parte, 'mudou no EdiProf (' + (parte === 'chamada' ? 'faltosos' : 'texto do registro') + ')');
      mudou = true;
    });
  });
  return mudou;
}

function agendar(json) {
  let novas; try { novas = JSON.parse(json); } catch (e) { return; }
  if (!Array.isArray(novas)) return;
  p().set({ tarefas: novas });
  const mudou = relancarMudancas(novas);
  agendarProximo();
  if (mudou) setImmediate(() => disparar());
}

function liberar(data, turmaId) {
  const l = liberadas();
  l[data + '_' + turmaId] = Date.now();
  const limite = isoDia(Date.now() - 7 * 24 * 3600 * 1000);
  Object.keys(l).forEach(k => { if (k.slice(0, 10) < limite) delete l[k]; });
  p().set({ liberadas: l });
  log('Chamada salva no EdiProf (' + data + '): robô liberado para lançar já.');
}

function pendentes() {
  const f = feitos(), l = liberadas(), agora = Date.now();
  const out = [];
  tarefas().forEach(t => {
    if (!t) return;
    const libera = liberaEmMs(t);
    if (libera === 0) return;
    const liberadaPeloEdi = Object.prototype.hasOwnProperty.call(l, t.data + '_' + t.turmaId) && horaEmMs(t, 'inicio') <= agora;
    if (libera > agora && !liberadaPeloEdi) return;
    const estado = f[t.id] || {};
    if (estado.registro && estado.chamada) return;
    out.push(Object.assign({}, t, { feito: estado }));
  });
  return out;
}

function descreverAula(id) {
  const t = tarefas().find(x => x && x.id === id);
  return t ? ((t.turma || '') + ' ' + (t.inicio || '')).trim() : String(id).slice(0, 10);
}

function concluir(id, parte) {
  const f = feitos();
  f[id] = Object.assign(f[id] || {}, { [parte]: true });
  marcarParaEnviar(id, parte, true, assinatura(tarefas().find(x => x && x.id === id), parte));
  const limite = isoDia(Date.now() - 30 * 24 * 3600 * 1000);
  Object.keys(f).forEach(k => { if (k.slice(0, 10) < limite) delete f[k]; });
  p().set({ feitos: f });
}

function pausado() { return !!p().get('pausado', false); }
function parado() { return !!p().get('parado', false) || pausado() || sync().estado.perdeuTrava; }
function parar(sim) { p().set({ parado: !!sim }); }

// ---- Marcas compartilhadas entre aparelhos (RoboSync).
function feitosEm() { return p().getJson('feitos_em', {}) || {}; }

function marcarParaEnviar(id, parte, v, s) {
  const agora = Date.now(), por = sync().nome();
  const em = feitosEm();
  em[id + ':' + parte] = Object.assign({ v, em: agora, por }, s ? { s } : {});
  const limite = isoDia(agora - 30 * 24 * 3600 * 1000);
  Object.keys(em).forEach(k => { if (k.slice(0, 10) < limite) delete em[k]; });
  const fila = feitosParaEnviar();
  fila.push(Object.assign({ id, parte, v, em: agora, por }, s ? { s } : {}));
  while (fila.length > 300) fila.shift();
  p().set({ feitos_em: em, feitos_fila: fila });
}

function subirFeitosAntigos() {
  if (p().get('feitos_antigos_subidos', false)) return;
  const f = feitos(), em = feitosEm(), fila = feitosParaEnviar(), por = sync().nome();
  Object.keys(f).forEach(id => {
    const aula = f[id] || {};
    Object.keys(aula).forEach(parte => {
      if (aula[parte] && !em[id + ':' + parte]) {
        em[id + ':' + parte] = { v: true, em: 2, por };
        fila.push({ id, parte, v: true, em: 2, por });
      }
    });
  });
  p().set({ feitos_em: em, feitos_fila: fila, feitos_antigos_subidos: true });
}

function feitosParaEnviar() { return p().getJson('feitos_fila', []) || []; }
function feitosEnviados(n) { const fila = feitosParaEnviar(); fila.splice(0, Math.min(n, fila.length)); p().set({ feitos_fila: fila }); }

function mesclarFeitos(remotos) {
  const f = feitos(), em = feitosEm();
  let mudou = false;
  Object.keys(remotos || {}).forEach(id => {
    const aula = remotos[id];
    if (!aula || typeof aula !== 'object') return;
    Object.keys(aula).forEach(parte => {
      const m = aula[parte];
      if (!m || typeof m !== 'object') return;
      const chave = id + ':' + parte;
      const local = em[chave];
      const localEm = local ? Number(local.em) || 0 : ((f[id] || {})[parte] ? 1 : 0);
      if ((Number(m.em) || 0) <= localEm) return;
      const v = !!m.v;
      const e = f[id] || {};
      if (v) e[parte] = true; else delete e[parte];
      if (Object.keys(e).length) f[id] = e; else delete f[id];
      em[chave] = Object.assign({ v, em: Number(m.em) || 0, por: m.por || '' }, m.s ? { s: String(m.s) } : {});
      if (v && !(local && local.v)) log('✅ ' + parte + ' da aula ' + id + ' já lançada pelo aparelho ' + (m.por || '') + '.');
      mudou = true;
    });
  });
  if (mudou) { p().set({ feitos: f, feitos_em: em }); agendarProximo(); }
}

function feitosPor() {
  const em = feitosEm(), out = {};
  Object.keys(em).forEach(k => {
    const m = em[k]; if (!m || !m.v) return;
    const i = k.lastIndexOf(':'); if (i < 0) return;
    const id = k.slice(0, i);
    (out[id] = out[id] || {})[k.slice(i + 1)] = m.por || '';
  });
  return out;
}

// ---- Notas (Avaliação)
function pedidosNotas() { return p().getJson('notas_pedidos', []) || []; }
function resultadosNotasObj() { return p().getJson('notas_resultados', {}) || {}; }

function pedirNotas(json) {
  let novo; try { novo = JSON.parse(json); } catch (e) { return; }
  if (!novo || typeof novo !== 'object') return;
  const out = pedidosNotas().filter(o => !(o && String(o.tipo) === String(novo.tipo) && String(o.turmaId) === String(novo.turmaId) && String(o.bimestre) === String(novo.bimestre)));
  out.push(novo);
  p().set({ notas_pedidos: out });
  log('Pedido de notas (' + (novo.tipo || '') + ') ' + (novo.turma || '') + ' ' + (novo.disciplina || '') + ', ' + (novo.bimestre || '') + 'º bim.');
}
function notasPendentes() { return pedidosNotas(); }

function marcarNotas(id, indice, campo) {
  const lista = pedidosNotas();
  lista.forEach(o => { if (o && o.id === id && Array.isArray(o.atividades) && o.atividades[indice]) o.atividades[indice][campo] = true; });
  p().set({ notas_pedidos: lista });
}

function concluirNotas(id, resultado) {
  let pedido = null;
  const out = [];
  pedidosNotas().forEach(o => { if (o && o.id === id) pedido = o; else if (o) out.push(o); });
  const r = resultadosNotasObj();
  let res; try { res = JSON.parse(resultado); if (!res || typeof res !== 'object') throw 0; } catch (e) { res = { erro: resultado }; }
  if (pedido) res.pedido = pedido;
  res.em = Date.now();
  r[id] = res;
  p().set({ notas_pedidos: out, notas_resultados: r });
}

function resultadosNotas() {
  const r = resultadosNotasObj();
  return JSON.stringify({ resultados: Object.keys(r).map(k => Object.assign(r[k], { id: k })), pendentes: pedidosNotas() });
}
function apagarResultadoNotas(id) { const r = resultadosNotasObj(); delete r[id]; p().set({ notas_resultados: r }); }
function cancelarNotas() { p().set({ notas_pedidos: [] }); log('Pedidos de notas cancelados pelo professor.'); }

function temTrabalho() { return pendentes().length > 0 || pedidosNotas().length > 0; }

function pausar(sim) {
  const c = { pausado: !!sim };
  if (!sim) c.parado = false;
  p().set(c);
  log(sim ? '⏸ Robô pausado pelo professor.' : '▶️ Robô retomado pelo professor.');
  if (sim) servico().parar(); else disparar();
}

function recomecarHoje() {
  const f = feitos(), hoje = hojeIso();
  Object.keys(f).forEach(id => {
    if (id.startsWith(hoje)) { Object.keys(f[id] || {}).forEach(parte => marcarParaEnviar(id, parte, false)); delete f[id]; }
  });
  p().set({ feitos: f });
  log('↺ Professor recomeçou as aulas de hoje.');
}

function refazer(id, parte, motivo) {
  const f = feitos();
  if (f[id]) delete f[id][parte];
  p().set({ feitos: f });
  marcarParaEnviar(id, parte, false);
  log(motivo ? '↺ Lançar de novo ' + parte + ' de ' + descreverAula(id) + ': ' + motivo + '.' : '↺ Refazer ' + parte + ' da aula ' + id + '.');
}

function limparVisao() { p().set({ log_visto_desde: Date.now() }); }

function logLista() { return p().getJson('log', []) || []; }

function logPainel(todas) {
  const desde = todas ? 0 : (p().get('log_visto_desde', 0) || 0);
  const out = logLista().filter(o => o && o.em >= desde);
  return JSON.stringify(out.slice(-500));
}

function log(texto) {
  const corte = Date.now() - UM_ANO;
  const lista = logLista().filter(o => o && o.em >= corte);
  lista.push({ em: Date.now(), t: String(texto).slice(0, 300) });
  while (lista.length > 5000) lista.shift();
  p().set({ log: lista });
}

function diagnostico(texto) {
  const lista = p().getJson('diags', []) || [];
  lista.push({ em: Date.now(), t: String(texto).slice(0, 8000) });
  while (lista.length > 15) lista.shift();
  p().set({ diags: lista });
  log('🔎 diagnóstico: ' + (String(texto).split('\n')[1] || '').slice(0, 200));
}
function diagnosticos() { return JSON.stringify(p().getJson('diags', []) || []); }

function estado() {
  const lista = logLista();
  const desde = p().get('log_visto_desde', 0) || 0;
  const ultimas = lista.slice(-30).filter(o => o && o.em >= desde);
  const s = sync();
  return JSON.stringify({
    parado: !!p().get('parado', false),
    pausado: pausado(),
    rodando: servico().estado.rodando,
    totalLog: lista.length,
    pendentes: pendentes().length,
    notasPendentes: pedidosNotas().length,
    feitos: feitos(),
    feitosPor: feitosPor(),
    aparelho: s.aparelho(),
    aparelhoNome: s.nome(),
    sincronizado: s.configurado(),
    esperando: p().get('esperando', ''),
    log: ultimas,
  });
}

// ---- "Alarmes". No Windows não há AlarmManager: o app guarda a hora do próximo disparo e um
// relógio confere a cada 20 s. Assim, se o computador dormiu na hora, dispara ao acordar.
let alarmeAula = 0;
let alarmeEspera = 0;

function agendarProximo() {
  const f = feitos(), agora = Date.now();
  let proximo = Infinity;
  tarefas().forEach(t => {
    if (!t) return;
    const e = f[t.id] || {};
    if (e.registro && e.chamada) return;
    const libera = liberaEmMs(t);
    if (libera > agora && libera < proximo) proximo = libera;
  });
  alarmeAula = proximo === Infinity ? 0 : proximo + 5000;
}

function esperarOutro(nome, quando) {
  p().set({ esperando: nome + '|' + quando });
  alarmeEspera = quando;
}
function limparEspera() { p().remove('esperando'); }

// Onde o script parou, fora da janela (cópia de RoboSalaFuturo.kt): janela recriada ou rodada de
// retomada continuam dali. Vale 2 h.
function guardarEstadoScript(json) { p().set({ estado_script: json || '', estado_script_em: Date.now() }); }
function lerEstadoScript() { return Date.now() - (p().get('estado_script_em', 0) || 0) > 2 * 3600000 ? '' : (p().get('estado_script', '') || ''); }
let alarmeRetomada = 0;
// Rodada travada que não voltou nem recarregando: outra rodada sozinha em N min, até 3 vezes em 2 h.
function agendarRetomada(minutos) {
  const agora = Date.now();
  const antes = String(p().get('retomadas', '') || '').split(',').map(Number).filter(x => x && agora - x < 2 * 3600000);
  if (antes.length >= 3) return 0;
  const quando = agora + minutos * 60000;
  p().set({ retomadas: antes.concat([agora]).join(','), retomar_ate: quando + 15 * 60000 });
  alarmeRetomada = quando;
  return quando;
}
function ehRetomada() { const ate = p().get('retomar_ate', 0) || 0; p().remove('retomar_ate'); return Date.now() < ate; }

function conferirAlarmes() {
  const agora = Date.now();
  let tocar = false;
  if (alarmeAula && agora >= alarmeAula) { alarmeAula = 0; tocar = true; }
  if (alarmeEspera && agora >= alarmeEspera) { alarmeEspera = 0; tocar = true; }
  if (alarmeRetomada && agora >= alarmeRetomada) { alarmeRetomada = 0; tocar = true; }
  if (tocar) disparar();
}

function disparar() {
  if (pausado() || !temTrabalho() || (sync().outroLanca() != null && pedidosNotas().length === 0)) { agendarProximo(); return; }
  try { servico().iniciar(); } catch (e) {
    log('Não deu para começar o robô: ' + e.message);
    avisos().avisar('Robô da Sala do Futuro', pendentes().length + ' aula(s) para lançar. Clique para abrir.', () => require('./salaFuturo').abrir({}));
  }
  agendarProximo();
}

module.exports = {
  hojeIso, agendar, liberar, pendentes, descreverAula, concluir, parado, parar, pausado, pausar,
  subirFeitosAntigos, feitosParaEnviar, feitosEnviados, mesclarFeitos,
  pedirNotas, notasPendentes, marcarNotas, concluirNotas, resultadosNotas, apagarResultadoNotas, cancelarNotas,
  temTrabalho, recomecarHoje, refazer, limparVisao, logPainel, log, diagnostico, diagnosticos, estado,
  agendarProximo, esperarOutro, limparEspera, conferirAlarmes, disparar,
  guardarEstadoScript, lerEstadoScript, agendarRetomada, ehRetomada,
};
