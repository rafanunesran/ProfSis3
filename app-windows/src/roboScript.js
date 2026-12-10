// Scripts do robô atualizados pelo SITE (como RoboScript.kt): a cada rodada o app baixa
// https://ediprof.vercel.app/robo/<nome> e guarda na pasta de dados. Reserva: a cópia que veio
// dentro do instalador (pasta robo/, copiada do APK na hora de montar).
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const BASE = 'https://ediprof.vercel.app/robo/';
const NOMES = ['sala-futuro-acoes.js', 'etiquetas-notas.js'];

function pasta() { const d = path.join(app.getPath('userData'), 'robo'); fs.mkdirSync(d, { recursive: true }); return d; }
function embutido(nome) { return path.join(__dirname, '..', 'robo', nome); }
function valido(nome, txt) { return txt.length > 500 && txt.trimStart().startsWith('/*') && (nome !== 'sala-futuro-acoes.js' || txt.includes('RoboApp')); }

async function atualizar() {
  await Promise.all(NOMES.map(async nome => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetch(BASE + nome + '?t=' + Date.now(), { headers: { 'Cache-Control': 'no-cache' }, signal: ctrl.signal });
      if (r.status === 200) {
        const txt = await r.text();
        if (valido(nome, txt)) {
          fs.writeFileSync(path.join(pasta(), nome), txt);
          fs.writeFileSync(path.join(pasta(), nome + '.versao'), app.getVersion());
        }
      }
    } catch (e) { } finally { clearTimeout(t); }
  }));
}

function ler(nome) {
  try {
    const f = path.join(pasta(), nome);
    const v = fs.readFileSync(f + '.versao', 'utf8').trim();
    // Só usa o baixado se veio desta versão do app (ou de depois): igual ao APK.
    if (v === app.getVersion()) { const txt = fs.readFileSync(f, 'utf8'); if (valido(nome, txt)) return txt; }
  } catch (e) { }
  try { return fs.readFileSync(embutido(nome), 'utf8'); } catch (e) { return null; }
}

module.exports = { atualizar, ler };
