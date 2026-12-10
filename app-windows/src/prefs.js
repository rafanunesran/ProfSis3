// Armazenamento simples no disco (equivalente ao SharedPreferences do APK): um arquivo JSON por
// grupo, na pasta de dados do app (%APPDATA%\EdiProf). Gravação atômica (arquivo .tmp + rename).
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const cache = {};

function arquivo(grupo) { return path.join(app.getPath('userData'), 'dados', grupo + '.json'); }

function carregar(grupo) {
  if (cache[grupo]) return cache[grupo];
  let d = {};
  try { d = JSON.parse(fs.readFileSync(arquivo(grupo), 'utf8')) || {}; } catch (e) { d = {}; }
  cache[grupo] = d;
  return d;
}

function salvar(grupo) {
  const f = arquivo(grupo);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + '.tmp', JSON.stringify(cache[grupo] || {}));
    fs.renameSync(f + '.tmp', f);
  } catch (e) { console.error('prefs', grupo, e); }
}

function prefs(grupo) {
  const d = carregar(grupo);
  return {
    get(k, padrao) { return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : padrao; },
    // Valores guardados como JSON (listas e objetos), como no APK.
    getJson(k, padrao) { const v = d[k]; if (v === undefined || v === null) return padrao; try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (e) { return padrao; } },
    set(campos) { Object.keys(campos).forEach(k => { if (campos[k] === undefined) delete d[k]; else d[k] = campos[k]; }); salvar(grupo); },
    remove(...ks) { ks.forEach(k => delete d[k]); salvar(grupo); },
  };
}

module.exports = prefs;
