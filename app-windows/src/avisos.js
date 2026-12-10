// Notificações do Windows (equivalentes às do APK). Clicar pode abrir uma tela.
'use strict';
const { Notification } = require('electron');

const vivas = new Set(); // segura a referência até a notificação sumir (senão o clique se perde)

function avisar(titulo, texto, aoClicar) {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: String(titulo).slice(0, 120), body: String(texto || '').slice(0, 400) });
    vivas.add(n);
    const soltar = () => vivas.delete(n);
    n.on('click', () => { soltar(); if (aoClicar) try { aoClicar(); } catch (e) { } });
    n.on('close', soltar);
    n.show();
    setTimeout(soltar, 10 * 60 * 1000);
  } catch (e) { }
}

module.exports = { avisar };
