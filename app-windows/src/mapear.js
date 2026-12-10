// Modo mapear (só leitura): mesmo script do APK (SalaFuturoActivity.JS_MAPEAR).
module.exports = String.raw`
(function(){
  function limpa(t){ return (t||'').replace(/\s+/g,' ').trim().replace(/\d{6,}/g,'#').slice(0,50); }
  function nome(t, e){
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g,'(e-mail)');
    var p = t.split(' ');
    if (p.length >= 2 && (p.length >= 3 || e.closest('table,li,ul,ol')) && /^[A-ZÀ-Ú' ]+$/.test(t) && t.length > 8) return '(nome)';
    if (p.length >= 3 && e.closest('table,li,ul,ol') && p.every(function(w){ return /^([A-ZÀ-Ú][a-zà-ú']+|d[aeo]s?|e)$/.test(w); })) return '(nome)';
    return t;
  }
  var sel = 'a,button,input,select,textarea,label,[role=button],[role=tab],[role=menuitem],[onclick],h1,h2,h3,h4,table,th,li,.card,[class*=card],[class*=aluno],[class*=estudante]';
  var vistos = {}, out = [];
  document.querySelectorAll(sel).forEach(function(e){
    if (out.length >= 700) return;
    var r = e.getBoundingClientRect(); if (!r.width || !r.height) return;
    var cls = (typeof e.className === 'string' ? e.className : '').trim().slice(0,80);
    var chave = e.tagName + '|' + cls + '|' + (e.getAttribute('name')||'');
    vistos[chave] = (vistos[chave]||0) + 1; if (vistos[chave] > 4) return;
    var pessoa = /aluno|estudante|student/i.test(cls) || !!e.closest('[class*=aluno],[class*=estudante]');
    out.push({tag:e.tagName.toLowerCase(), id:e.id||'', name:e.getAttribute('name')||'', type:e.getAttribute('type')||'',
      classe:cls, texto: pessoa ? '(estudante)' : /^(TABLE|UL|OL)$/.test(e.tagName) ? '(itens: ' + e.querySelectorAll('tr,li').length + ')' : nome(limpa(e.innerText||e.value||e.getAttribute('aria-label')||e.getAttribute('placeholder')), e),
      href:(e.getAttribute('href')||'').slice(0,120), checked: e.type==='checkbox' ? e.checked : undefined,
      repete: undefined});
  });
  var frames = Array.prototype.map.call(document.querySelectorAll('iframe'), function(f){ return (f.src||'').slice(0,150); });
  return JSON.stringify({url: location.href.replace(/\d{6,}/g,'#'), titulo: document.title, quadros: frames, contagem: vistos, elementos: out});
})()
`;
