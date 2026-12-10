/*
 * Modo "digitar notas" do app: mostra, AO LADO de cada campo Nota da tela "Lançar Nota" da
 * Sala do Futuro, a nota do EdiProf daquele estudante (achada pelo nome; se não achar, pelo nº).
 * Só mostra: as etiquetas ficam numa camada por cima da página, sem toque (pointer-events:none),
 * e o script NUNCA preenche campos nem dispara eventos. Quem digita é o professor.
 */
(function () {
  if (window.__ediprofEtiquetas) return;
  window.__ediprofEtiquetas = true;
  var itens = [];
  try { itens = JSON.parse(RoboApp.itensCola() || '[]'); } catch (e) { itens = []; }
  if (!itens.length) return;

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  var porNome = {}, porNumero = {};
  itens.forEach(function (it) {
    porNome[norm(it.nome)] = it;
    if (it.numero != null && it.numero !== '') porNumero[String(parseInt(it.numero, 10))] = it;
  });
  function achar(texto) {
    var m = String(texto || '').match(/^\s*(\d+)\s*-\s*(.*)$/);
    var numero = m ? String(parseInt(m[1], 10)) : null;
    var nome = norm(m ? m[2] : texto);
    if (porNome[nome]) return porNome[nome];
    // Nome parecido (ex.: abreviado num dos lados): mesmo 1º e último nome.
    var p = nome.split(' ');
    for (var k in porNome) {
      var q = k.split(' ');
      if (q[0] === p[0] && q[q.length - 1] === p[p.length - 1]) return porNome[k];
    }
    return numero && porNumero[numero] ? porNumero[numero] : null;
  }

  var camada = document.createElement('div');
  camada.id = 'ediprof-etiquetas';
  camada.setAttribute('aria-hidden', 'true');
  camada.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000;pointer-events:none';
  (document.body || document.documentElement).appendChild(camada);

  function num(v) { var n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; }

  // Fechamento (Notas e Edição): depois de "Calcular Média", cada linha da tabela ganha um
  // input[name="med.Nota"]; o nome do aluno está na coluna "Nome" da mesma linha.
  function camposFechamento() {
    var out = [];
    var inputs = document.querySelectorAll('input[name="med.Nota"]');
    if (!inputs.length) return out;
    var tab = inputs[0].closest('table');
    var ths = tab ? tab.querySelectorAll('thead th') : [];
    var iNome = 2;
    for (var k = 0; k < ths.length; k++) if (norm(ths[k].textContent) === 'NOME') iNome = k;
    for (var i = 0; i < inputs.length; i++) {
      var tr = inputs[i].closest('tr');
      var td = tr && tr.querySelectorAll('td')[iNome];
      if (td) out.push({ inp: inputs[i], nomeEl: td });
    }
    return out;
  }

  function desenhar() {
    var cards = document.querySelectorAll('.card_aluno_avaliacao');
    var campos = [];
    for (var c = 0; c < cards.length; c++) campos.push({ inp: cards[c].querySelector('input.nota, input[name="n.NotaAtribuida"]'), nomeEl: cards[c].querySelector('.nome_aluno') });
    campos = campos.concat(camposFechamento());
    var usadas = 0;
    for (var i = 0; i < campos.length; i++) {
      var inp = campos[i].inp;
      var nomeEl = campos[i].nomeEl;
      if (!inp || !nomeEl) continue;
      var r = inp.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      var it = achar(nomeEl.textContent);
      var et = camada.children[usadas] || camada.appendChild(document.createElement('div'));
      usadas++;
      var nota = it ? String(it.nota == null ? '' : it.nota) : '';
      var digitada = it && nota !== '' && num(inp.value) !== null && num(inp.value) === num(nota);
      et.textContent = !it ? '?' : (nota === '' ? '—' : (digitada ? '✓ ' + nota : nota));
      var cor = !it || nota === '' ? '#A0AEC0' : (digitada ? '#2F855A' : '#2B6CB0');
      var larg = 64, alt = Math.max(30, Math.min(r.height, 44));
      // Ao lado do campo: à direita se couber; senão à esquerda.
      var x = r.right + 6 + larg <= innerWidth ? r.right + 6 : Math.max(0, r.left - larg - 6);
      et.style.cssText = 'position:fixed;left:' + x + 'px;top:' + (r.top + (r.height - alt) / 2) + 'px;width:' + larg + 'px;height:' + alt + 'px;' +
        'display:flex;align-items:center;justify-content:center;border-radius:8px;font:bold 20px sans-serif;' +
        'color:#fff;background:' + cor + ';box-shadow:0 1px 4px rgba(0,0,0,.3);opacity:.92;pointer-events:none';
    }
    while (camada.children.length > usadas) camada.removeChild(camada.lastChild);
  }
  var pendente = false;
  function agendar() { if (!pendente) { pendente = true; requestAnimationFrame(function () { pendente = false; desenhar(); }); } }
  addEventListener('scroll', agendar, true);
  addEventListener('resize', agendar);
  document.addEventListener('input', agendar, true);
  setInterval(desenhar, 500);
  desenhar();
})();
