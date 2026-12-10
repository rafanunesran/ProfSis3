// Ponte entre o site e o app, como o AppBridge.kt do APK: window.EdiProfApp com os mesmos
// nomes de função, chamadas síncronas (o site usa o retorno na hora).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const METODOS = ipcRenderer.sendSync('edi-metodos') || [];
const ponte = {};
METODOS.forEach(nome => { ponte[nome] = (...args) => ipcRenderer.sendSync('edi', nome, args); });
contextBridge.exposeInMainWorld('EdiProfApp', ponte);
