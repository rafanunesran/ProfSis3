'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('barra', {
  acao: (a) => ipcRenderer.send('barra', a),
  aoStatus: (fn) => ipcRenderer.on('status', (e, t) => fn(t)),
});
