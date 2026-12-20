// window.RoboApp das janelas da Sala do Futuro. No Android é addJavascriptInterface (chamada
// síncrona com resposta); aqui o preload chama ipcRenderer.sendSync e o processo principal
// responde com a ponte registrada para aquela janela (robô em segundo plano ou "digitar notas").
'use strict';
const { ipcMain } = require('electron');

const porJanela = new Map();
const METODOS = ['tarefas', 'parado', 'log', 'concluir', 'falhou', 'diagnostico', 'notas', 'marcarNotas', 'concluirNotas', 'terminou', 'itensCola', 'guardarEstado', 'lerEstado'];

// silencioso: janela invisível do robô. alert/confirm/prompt não podem abrir janela (travariam a
// página sem ninguém para clicar); ficam mudos, como na WebView do APK sem WebChromeClient.
const silenciosas = new Set();
function registrar(wc, ponte, opcoes = {}) { porJanela.set(wc.id, ponte); if (opcoes.silencioso) silenciosas.add(wc.id); const id = wc.id; wc.once('destroyed', () => { porJanela.delete(id); silenciosas.delete(id); }); }
function remover(wc) { porJanela.delete(wc.id); }

ipcMain.on('roboapp-tem', (e) => { e.returnValue = porJanela.has(e.sender.id) ? { metodos: METODOS, silencioso: silenciosas.has(e.sender.id) } : null; });
ipcMain.on('roboapp', (e, nome, args) => {
  const ponte = porJanela.get(e.sender.id);
  let r = null;
  try { if (ponte && typeof ponte[nome] === 'function') r = ponte[nome](...(Array.isArray(args) ? args : [])); } catch (err) { console.error('RoboApp.' + nome, err); }
  e.returnValue = r === undefined ? null : r;
});

module.exports = { registrar, remover };
