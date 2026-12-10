// Preload das janelas da Sala do Futuro: só expõe window.RoboApp quando o app registrou uma
// ponte para esta janela (robô em segundo plano ou modo "digitar notas"). A janela comum de
// login não ganha nada.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const cfg = ipcRenderer.sendSync('roboapp-tem');
if (cfg && Array.isArray(cfg.metodos)) {
  const ponte = {};
  cfg.metodos.forEach(nome => { ponte[nome] = (...args) => ipcRenderer.sendSync('roboapp', nome, args); });
  contextBridge.exposeInMainWorld('RoboApp', ponte);
}

if (cfg && cfg.silencioso) {
  contextBridge.executeInMainWorld({ func: () => {
    window.alert = function () { };
    window.confirm = function () { return false; };
    window.prompt = function () { return null; };
  } });
}
