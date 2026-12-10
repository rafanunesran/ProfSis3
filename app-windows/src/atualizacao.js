// Atualização automática do app Windows. O instalador novo é publicado junto com o site
// (ediprof.vercel.app/app-windows/dist/, mesmo lugar do APK), então cada envio ao main que muda
// o app chega sozinho: o app confere ao abrir e a cada 3 h, baixa em segundo plano e instala
// quando ninguém está usando (janela escondida e robô parado), reabrindo sozinho em seguida.
// Mudança só do site (telas, robô) não precisa disso: o app carrega o site ao vivo.
'use strict';
const fs = require('fs');
const path = require('path');
const { app, dialog, BrowserWindow } = require('electron');
const { autoUpdater } = require('electron-updater');

const ENDERECOS = [
  'https://ediprof.vercel.app/app-windows/dist/',
  'https://rafanunesran.github.io/ProfSis3/app-windows/dist/',
];
let pronta = null; // versão baixada esperando instalar
let manual = false;
let ocupado = () => false;
let janelaVisivel = () => true;

function marcaOculto() { return path.join(app.getPath('userData'), 'reabrir-oculto'); }

/** Depois de instalar sozinho, o app reabre escondido se estava escondido. */
function abrirOcultoDepoisDeAtualizar() {
  try { if (fs.existsSync(marcaOculto())) { fs.unlinkSync(marcaOculto()); return true; } } catch (e) { }
  return false;
}

async function conferir() {
  for (const url of ENDERECOS) {
    try {
      autoUpdater.setFeedURL({ provider: 'generic', url });
      const r = await autoUpdater.checkForUpdates();
      return r;
    } catch (e) { /* tenta o próximo endereço (o github.io é bloqueado em muitas escolas) */ }
  }
  if (manual) { manual = false; dialog.showMessageBox({ type: 'warning', title: 'EdiProf', message: 'Não deu para verificar a atualização agora.', detail: 'Confira a internet e tente de novo.' }); }
  return null;
}

function instalarAgora(oculto) {
  try { if (oculto) fs.writeFileSync(marcaOculto(), '1'); } catch (e) { }
  app.isQuitting = true;
  // isSilent=true (sem telas do instalador), isForceRunAfter=true (reabre sozinho).
  autoUpdater.quitAndInstall(true, true);
}

function talvezInstalar() {
  if (!pronta || ocupado()) return;
  if (!janelaVisivel()) instalarAgora(true);
}

function iniciar(opcoes) {
  ocupado = opcoes.ocupado; janelaVisivel = opcoes.janelaVisivel;
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (i) => { if (manual) { const w = BrowserWindow.getFocusedWindow(); dialog.showMessageBox(w, { title: 'EdiProf', message: 'Nova versão ' + i.version + ' encontrada.', detail: 'Baixando em segundo plano; aviso quando estiver pronta.' }); } });
  autoUpdater.on('update-not-available', () => {
    if (!manual) return;
    manual = false;
    dialog.showMessageBox({ title: 'EdiProf', message: 'O app está atualizado.', detail: 'Você já tem a versão mais nova (' + app.getVersion() + ').' });
  });
  autoUpdater.on('update-downloaded', async (i) => {
    pronta = i.version;
    if (manual && !ocupado()) {
      manual = false;
      const r = await dialog.showMessageBox({ title: 'EdiProf', message: 'Versão ' + i.version + ' pronta.', detail: 'Reiniciar o app agora para instalar? (leva uns segundos)', buttons: ['Reiniciar agora', 'Depois'], defaultId: 0 });
      if (r.response === 0) instalarAgora(false);
      return;
    }
    talvezInstalar();
  });
  autoUpdater.on('error', () => { });
  setTimeout(() => conferir(), 15000);
  setInterval(() => conferir(), 3 * 3600 * 1000);
  setInterval(talvezInstalar, 5 * 60 * 1000);
}

/** Botão "Verificar atualização" do site e da bandeja. */
function verificarManual() {
  if (!app.isPackaged) { dialog.showMessageBox({ title: 'EdiProf', message: 'Versão de desenvolvimento: sem atualização automática.' }); return; }
  if (pronta) { instalarAgora(false); return; }
  manual = true;
  conferir();
}

module.exports = { iniciar, verificarManual, talvezInstalar, abrirOcultoDepoisDeAtualizar, pronta: () => pronta };
