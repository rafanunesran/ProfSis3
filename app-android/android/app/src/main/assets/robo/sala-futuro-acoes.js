/*
 * Robô da Sala do Futuro — ações na página (injetado pela SalaFuturoActivity em modo executar).
 *
 * Uma ação a cada 3,5 s (condicionante: ≥ 3 s entre ações). A cada passo o robô olha a página
 * atual e faz UMA coisa: navegar, escolher a turma, preencher um campo ou salvar. O estado
 * fica no sessionStorage, então sobrevive a recarregar a página.
 *
 * As tarefas vêm do app (RoboApp.tarefas()), montadas pelo EdiProf (app.js,
 * tarefasRoboSalaFuturo). Ponte: RoboApp.log(texto), RoboApp.concluir(id, parte),
 * RoboApp.falhou(id, parte, motivo), RoboApp.terminou(), RoboApp.parado().
 *
 * Telas calibradas pelos mapas de 08/12/2026:
 *  - diario-classe__home: cards .card-diario-home (título .card-diario-titulo) com links.
 *  - lista de turmas (frequência/registro): a.item com "8° Ano C Integral 9H Anual 8466 - Disciplina".
 *  - registrodeaulas___Detalhes: datepicker jQuery UI, select[name="Model.NumeroBimestre"],
 *    .multi-select-button (horário), textarea[name="o.Descricao"], botão submit "Salvar";
 *    depois de salvar aparece h4 "Registro salvo". Cartões de conteúdo: label "Aula N - ...".
 *  - frequencia___lancamentoDetalhes: mesmo datepicker e horário (label.multi-select-menuitem
 *    com input#inputAula_N); cartões .card_aluno1 com p.nome_aluno ("NN - NOME") e a caixa
 *    em .card_aluno__falta (marcada = PRESENTE, como na extensão antiga). "Excluir" visível =
 *    chamada já lançada naquela aula: o robô não mexe.
 * Chamada: só os faltosos (lista vinda do EdiProf) ficam com falta; o resto, presente.
 */
(function () {
    if (window.__roboSF) return;
    window.__roboSF = true;

    var PASSO_MS = 3500;
    var LIMITE_TENTATIVAS = 60;
    // A Sala do Futuro às vezes demora para montar a página: quando falta um elemento, o robô
    // espera (até ~35 s na mesma página) antes de dar falha. Qualquer clique zera a espera.
    var esperas = 0;
    var pausa = 0; // passos de espera depois de escolher data ou horário
    var abriuHorarios = false;
    function esperar(motivo) { esperas++; if (esperas > 10) throw motivo; return 'andando'; }
    var CHAVE = 'roboSF_estado';

    function app(nome) { try { return window.RoboApp[nome].apply(window.RoboApp, [].slice.call(arguments, 1)); } catch (e) { return null; } }
    function log(t) { app('log', t); }
    function norm(s) { return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase(); }
    // Em segundo plano a WebView não tem janela; se a página não tiver tamanho, considera tudo visível.
    function visivel(el) { if (!el) return false; if (!window.innerWidth) return true; var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
    function todos(sel, raiz) { return Array.prototype.slice.call((raiz || document).querySelectorAll(sel)).filter(visivel); }
    function texto(el) { return norm(el && (el.innerText || el.textContent)); }
    function porTexto(sel, t, raiz) { t = norm(t); return todos(sel, raiz).filter(function (e) { return texto(e) === t; })[0]; }
    function clicar(el) { esperas = 0; el.scrollIntoView({ block: 'center' }); el.click(); }
    function preencher(el, valor) {
        var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, valor);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    function escolherOpcao(select, condicao) {
        var op = Array.prototype.slice.call(select.options).filter(function (o) { return condicao(norm(o.text)); })[0];
        if (!op) return false;
        if (select.value !== op.value) {
            select.value = op.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            if (window.jQuery) window.jQuery(select).trigger('change');
        }
        return true;
    }

    function estado() { try { return JSON.parse(sessionStorage.getItem(CHAVE)) || {}; } catch (e) { return {}; } }
    function salvarEstado(s) { sessionStorage.setItem(CHAVE, JSON.stringify(s)); }

    // ---- Turma: "9º A" + "Arte" do EdiProf  x  "9° Ano A Integral 9H Anual 1813 - Arte ..." da SED
    function serieLetra(t) {
        var m = norm(t).match(/(\d)\s*[°ºª.]?\s*(?:ANO|SERIE|S|EM)?\s*([A-Z])\b/);
        return m ? m[1] + m[2] : '';
    }
    // Disciplina: o EdiProf pode ter "EMA" ou "Tec" (sigla/abreviação) e a Sala do Futuro
    // "52003 - Esporte-Musica-Arte Ensino Fundamental". Pontua por prefixo de palavra e por sigla.
    // Antes, palavras com menos de 4 letras eram ignoradas e o robô pegava a PRIMEIRA turma com
    // a mesma série/letra (errou a 8A EMA).
    var VAZIAS = ['E', 'DE', 'DA', 'DO', 'DAS', 'DOS', 'EM', 'ENSINO', 'FUNDAMENTAL', 'MEDIO', 'ANOS', 'FINAIS', 'INICIAIS'];
    function palavrasDisc(t) { return norm(t).split(/[^A-Z0-9]+/).filter(function (w) { return w && VAZIAS.indexOf(w) < 0 && !/^\d+$/.test(w); }); }
    function discDaSed(textoItem) {
        var partes = norm(textoItem).split(' - ');
        return partes.length > 1 ? partes.slice(1).join(' ') : norm(textoItem);
    }
    function pontuar(discEdi, textoItem) {
        var sed = palavrasDisc(discDaSed(textoItem));
        var edi = palavrasDisc(discEdi);
        if (!edi.length || !sed.length) return 0;
        var p = 0;
        edi.forEach(function (w) {
            if (sed.indexOf(w) >= 0) p += 3;
            else if (w.length >= 3 && sed.some(function (x) { return x.indexOf(w) === 0; })) p += 2;
        });
        var sigla = sed.map(function (x) { return x[0]; }).join('');
        var siglaEdi = edi.join('');
        if (edi.length === 1 && siglaEdi.length >= 2 && siglaEdi.length <= 6 && sigla.indexOf(siglaEdi) === 0) p += 4;
        if (sed.join(' ') === edi.join(' ')) p += 10; // nome igual ("Arte" = "Arte")
        else if (p > 0) p -= 0.5 * sed.filter(function (x) { return !edi.some(function (w) { return x.indexOf(w) === 0; }); }).length;
        return Math.max(p, 0);
    }
    function acharTurma(tarefa) {
        var alvo = serieLetra(tarefa.turma);
        var itens = todos('a.item').filter(function (a) { return serieLetra(a.innerText) === alvo; });
        if (itens.length === 0) return { el: null, n: 0 };
        var pont = itens.map(function (a) { return { a: a, p: pontuar(tarefa.disciplina, a.innerText) }; })
            .sort(function (x, y) { return y.p - x.p; });
        if (itens.length === 1 && (pont[0].p > 0 || !palavrasDisc(tarefa.disciplina).length)) return { el: itens[0], n: 1 };
        if (pont[0].p === 0 || (pont[1] && pont[1].p === pont[0].p)) {
            return { el: null, n: itens.length, ambiguo: true, opcoes: itens.map(function (a) { return discDaSed(a.innerText).slice(0, 40); }) };
        }
        return { el: pont[0].a, n: itens.length };
    }

    // ---- Datepicker jQuery UI: escolhe o dia da tarefa (só no mês exibido)
    var MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
    function escolherDia(dataIso) {
        var p = dataIso.split('-'), ano = p[0], mes = parseInt(p[1], 10) - 1, dia = String(parseInt(p[2], 10));
        if (!todos('.ui-datepicker-calendar').length) return 'esperando calendário';
        var selMes = todos('select.ui-datepicker-month')[0], selAno = todos('select.ui-datepicker-year')[0];
        if (selMes && selAno) {
            var mesAtual = norm(selMes.options[selMes.selectedIndex].text).slice(0, 3);
            if (mesAtual !== MESES[mes] || selAno.value !== ano) {
                if (!escolherOpcao(selAno, function (t) { return t === ano; })) return 'esperar:ano ' + ano + ' não disponível no calendário';
                if (!escolherOpcao(selMes, function (t) { return t.slice(0, 3) === MESES[mes]; })) return 'esperar:mês não disponível no calendário';
                esperas = 0;
                return 'trocou mês';
            }
        }
        // Só conta como escolhido depois de o robô CLICAR no dia nesta página: hoje já vem
        // destacado no calendário, mas a Sala do Futuro só carrega os horários com o clique.
        var ativo = todos('.ui-datepicker-calendar a.ui-state-active')[0];
        if (sessionStorage.getItem('roboSF_dia') === location.pathname + dataIso && ativo && texto(ativo) === dia) return 'ok';
        var alvo = todos('.ui-datepicker-calendar a.ui-state-default').filter(function (a) {
            return texto(a) === dia && !a.classList.contains('ui-priority-secondary');
        })[0];
        if (!alvo) {
            if (esperas < 3) return 'esperar:calendário carregando';
            var livres = todos('.ui-datepicker-calendar a.ui-state-default').filter(function (a) { return !a.classList.contains('ui-priority-secondary'); }).map(texto);
            return 'esperar:a Sala do Futuro não tem aula desta turma no dia ' + dia + ' (dias liberados no calendário: ' + (livres.join(', ') || 'nenhum') + '). Confira se a grade do EdiProf bate com a da Sala do Futuro.';
        }
        clicar(alvo);
        sessionStorage.setItem('roboSF_dia', location.pathname + dataIso); // sobrevive se o clique recarregar a página
        pausa = 2; // a Sala do Futuro recarrega horários e alunos depois da data: espera ~7 s
        return 'clicou';
    }

    // Marca no multi-select o horário que começa em t.inicio. Devolve true quando está marcado.
    // Olha a CAIXA de cada horário (input#inputAula_N dentro de label.multi-select-menuitem), não
    // o texto do botão, e não depende da lista estar aberta: antes o robô abria e fechava a
    // lista a cada passo sem nunca marcar.
    function escolherHorario(t, rotulo, s) {
        var caixas = Array.prototype.slice.call(document.querySelectorAll('.multi-select-menuitem input[type=checkbox], input[id^=inputAula]'));
        if (!caixas.length) {
            var botaoHora = todos('.multi-select-button')[0];
            if (botaoHora && !abriuHorarios) { abriuHorarios = true; clicar(botaoHora); log(rotulo + ': abriu horários'); return false; }
            esperar('Lista de horários não apareceu');
            return false;
        }
        var rotuloDe = function (c) { var l = c.closest('label') || c.parentElement; return norm(l ? l.textContent : ''); };
        var alvo = caixas.filter(function (c) { return rotuloDe(c).indexOf(t.inicio) >= 0; })[0];
        if (!alvo) {
            esperar('Horário ' + t.inicio + ' não aparece na Sala do Futuro (horários: ' + caixas.map(rotuloDe).join('; ').slice(0, 150) + ')');
            return false;
        }
        if (!alvo.checked) {
            clicar(alvo);
            if (!alvo.checked) { alvo.checked = true; alvo.dispatchEvent(new Event('change', { bubbles: true })); if (window.jQuery) window.jQuery(alvo).trigger('change'); }
            log(rotulo + ': horário ' + t.inicio);
            pausa = 2; // espera a lista de alunos / os cartões carregarem
            return false;
        }
        return true;
    }

    function nomeCartao(card) {
        return norm((card.querySelector('.nome_aluno') || {}).textContent).replace(/^\d+\s*-\s*/, '');
    }

    // Chamada: devolve 'feito', 'andando' ou lança erro (string).
    function passoChamada(t, s) {
        var url = location.pathname.toLowerCase();
        var rot = 'Chamada ' + t.turma + ' ' + t.inicio;
        if (url.indexOf('frequencia___lancamentodetalhes') >= 0) {
            if (s.salvou) {
                // Depois do Salvar: confirma janelas ("Sim", "Confirmar", "OK"), clica em
                // Finalizar quando aparecer e só dá como feito com prova (mensagem de sucesso ou
                // o botão Excluir, que só existe com a chamada gravada). Antes, depois de 2 passos
                // sem nada, o robô dava como feita uma chamada que não tinha sido gravada.
                var janela = todos('.modal.show, .modal.in, .swal2-popup, [role=dialog]')[0];
                if (janela && !s.logouJanela) { s.logouJanela = true; log(rot + ': a Sala do Futuro mostrou: ' + (janela.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160)); }
                var corpoF = norm(document.body.innerText);
                var erro = todos('h4, .alert-danger, .swal2-title, .swal2-html-container, .text-danger, .field-validation-error').filter(function (h) { var x = texto(h); return x && /ERRO|FALHA|NAO FOI|OBRIGATORI|SELECIONE/.test(x) && !/SUCESSO/.test(x); })[0];
                if (erro) throw 'A Sala do Futuro não aceitou a chamada: ' + (erro.innerText || '').slice(0, 160);
                // Botões da janela trazem o nome do ícone junto ("save Salvar", "check Confirmar").
                var confirma = todos('.modal.show button, .modal.in button, .swal2-popup button, [role=dialog] button, .modal button').filter(function (b) {
                    var x = texto(b);
                    return /\b(SIM|CONFIRMAR|OK|CONTINUAR|SALVAR)$/.test(x) && !/CANCELAR|FECHAR|VOLTAR|NAO\b/.test(x);
                })[0];
                if (confirma && (s.confirmou || 0) < 3) { s.confirmou = (s.confirmou || 0) + 1; clicar(confirma); log(rot + ': confirmou "' + (confirma.innerText || '').trim() + '"'); return 'andando'; }
                var fin = todos('button, a, input[type=button]').filter(function (b) { return /^FINALIZAR/.test(texto(b) || norm(b.value)); })[0];
                if (fin && !s.finalizou) { clicar(fin); s.finalizou = true; log(rot + ': Finalizar'); return 'andando'; }
                var gravou = /COM SUCESSO|SALVA COM|REGISTRADA|GRAVADA/.test(corpoF) || todos('button').some(function (b) { return texto(b) === 'EXCLUIR'; });
                s.posSalvar = (s.posSalvar || 0) + 1;
                if (gravou && s.posSalvar >= 2) return 'feito';
                if (s.posSalvar > 8) throw 'Cliquei em Salvar e a Sala do Futuro não confirmou a chamada. Confira se ela entrou.';
                return 'andando';
            }
            var dia = escolherDia(t.data);
            if (dia !== 'ok') return tratarDia(dia, rot);
            if (!escolherHorario(t, rot, s)) return 'andando';
            var cards = todos('.card_aluno1, .card_aluno');
            if (!cards.length) return esperar('A lista de alunos não apareceu');
            if (todos('button').some(function (b) { return texto(b) === 'EXCLUIR'; })) {
                log(rot + ': a Sala do Futuro já tem chamada gravada nesta aula (botão Excluir); não mexi.');
                return 'feito';
            }
            var faltosos = (t.faltosos || []).map(norm);
            if (!s.conferiu) {
                var nomes = cards.map(nomeCartao);
                var fora = faltosos.filter(function (f) { return nomes.indexOf(f) < 0; });
                if (fora.length) log(rot + ': ' + fora.length + ' faltoso(s) do Edi não estão na lista da Sala do Futuro');
                s.conferiu = true;
            }
            for (var i = 0; i < cards.length; i++) {
                var caixa = cards[i].querySelector('.card_aluno__falta input[type=checkbox]') || cards[i].querySelector('input[type=checkbox]');
                if (!caixa) continue;
                var presente = faltosos.indexOf(nomeCartao(cards[i])) < 0;
                if (caixa.checked !== presente) {
                    clicar(caixa);
                    log(rot + ': ' + (presente ? 'presença' : 'falta') + ' nº ' + (i + 1));
                    return 'andando';
                }
            }
            var lista = todos('.listagem-alunos')[0] || document;
            var salvar = todos('button, input[type=submit]').filter(function (b) { return /^SALVAR/.test(texto(b) || norm(b.value)); })[0]
                || todos('button.btn-primary', lista).filter(function (b) { return !b.classList.contains('btn_falta_presenca'); }).pop();
            if (!salvar) return esperar('Botão Salvar da frequência não encontrado');
            clicar(salvar);
            s.salvou = true;
            log(rot + ': Salvar (' + faltosos.length + ' falta(s))');
            return 'andando';
        }
        if (url.indexOf('frequencia___lancamento') >= 0) {
            var achou = acharTurma(t);
            if (achou.el) { sessionStorage.removeItem('roboSF_dia'); clicar(achou.el); log('Chamada: turma ' + t.turma + ' ' + t.disciplina + ' → ' + discDaSed(achou.el.innerText).slice(0, 40)); return 'andando'; }
            if (achou.ambiguo) throw 'Não sei qual turma da Sala do Futuro é ' + t.turma + ' ' + t.disciplina + ' (opções: ' + achou.opcoes.join('; ') + '). Ajuste o nome da disciplina no EdiProf.';
            return esperar('Turma ' + t.turma + ' ' + t.disciplina + ' não encontrada na lista da Sala do Futuro');
        }
        if (url.indexOf('diario-classe__home') >= 0) {
            if (!abrirCard('Frequência', 'Lançamento')) return esperar('Card Frequência › Lançamento não encontrado');
            return 'andando';
        }
        irParaHome();
        return 'andando';
    }

    function tratarDia(dia, rotulo) {
        if (dia === 'esperando calendário') return esperar('O calendário não carregou');
        if (dia.indexOf('esperar:') === 0) return esperar('Data: ' + dia.slice(8));
        log(rotulo + ': data (' + dia + ')');
        return 'andando';
    }

    // ---- Telas
    function irParaHome() {
        sessionStorage.removeItem('roboSF_dia');
        if (location.pathname.toLowerCase().indexOf('diario-classe__home') >= 0) { location.reload(); return; }
        location.href = location.origin + '/diario-classe__home';
    }
    function abrirCard(titulo, link) {
        var card = todos('.card-diario-home').filter(function (c) {
            return texto(c.querySelector('.card-diario-titulo')) === norm(titulo);
        })[0];
        if (!card) return false;
        var a = porTexto('a', link, card);
        if (!a) return false;
        clicar(a);
        return true;
    }

    // Registro de aula: devolve 'feito', 'andando' ou lança erro (string).
    function passoRegistro(t, s) {
        var url = location.pathname.toLowerCase();
        if (url.indexOf('registrodeaulas___detalhes') >= 0) {
            if (s.salvou) {
                // Depois do Salvar NUNCA clica de novo (evita registro duplicado): espera a
                // confirmação ou uma mensagem de erro da Sala do Futuro.
                var corpo = norm(document.body.innerText);
                if (corpo.indexOf('REGISTRO SALVO') >= 0 || /COM SUCESSO/.test(corpo)
                    || todos('button').some(function (b) { return texto(b) === 'NOVO LANCAMENTO'; })) return 'feito';
                var msgs = todos('.field-validation-error, .text-danger, .invalid-feedback, .alert-danger, .alert-warning, .swal2-html-container, .swal2-title, .toast-body, .modal.show .modal-body, [role=alert]')
                    .map(function (e) { return (e.innerText || '').trim(); }).filter(function (x) { return x; });
                if (msgs.length) throw 'A Sala do Futuro não aceitou o registro: ' + msgs.join(' | ').slice(0, 200);
                s.posSalvar = (s.posSalvar || 0) + 1;
                if (s.posSalvar > 6) throw 'Cliquei em Salvar e a Sala do Futuro não confirmou (sem mensagem de erro visível). Confira se o registro entrou.';
                return 'andando';
            }
            var dia = escolherDia(t.data);
            if (dia !== 'ok') return tratarDia(dia, 'Registro ' + t.turma);
            var bim = todos('select[name="Model.NumeroBimestre"]')[0];
            if (bim && t.bimestre && !norm(bim.options[bim.selectedIndex].text).startsWith(String(t.bimestre))) {
                if (!escolherOpcao(bim, function (x) { return x.indexOf(String(t.bimestre)) === 0; })) return esperar('Bimestre ' + t.bimestre + ' não aparece na Sala do Futuro');
                esperas = 0;
                log('Registro ' + t.turma + ': bimestre ' + t.bimestre);
                return 'andando';
            }
            if (!escolherHorario(t, 'Registro ' + t.turma, s)) return 'andando';
            // "Sempre seleciona um card": depois do horário aparecem os cartões do conteúdo
            // (rótulos "Aula 1 - Fundamentos do teatro de animação", mapa de 08/12). Se nenhum
            // estiver marcado, marca o primeiro.
            var cartoes = todos('label').filter(function (l) { return /^AULA \d+/.test(texto(l)); });
            var caixaDo = function (l) { return (l.htmlFor && document.getElementById(l.htmlFor)) || l.querySelector('input'); };
            var marcado = cartoes.some(function (l) { var c = caixaDo(l); return c ? c.checked : /active|selected|checked/.test(l.className); });
            if (cartoes.length && !marcado && !s.marcouCard) {
                clicar(cartoes[0]);
                var cx = caixaDo(cartoes[0]);
                if (cx && !cx.checked) clicar(cx);
                s.marcouCard = true;
                log('Registro ' + t.turma + ': card "' + (cartoes[0].innerText || '').trim().slice(0, 60) + '"');
                return 'andando';
            }
            if (!cartoes.length && !s.esperouCard) { s.esperouCard = true; return 'andando'; } // dá tempo de os cartões aparecerem
            var area = todos('textarea[name="o.Descricao"]')[0];
            if (!area) return esperar('Campo do registro não encontrado');
            if (area.value.trim() !== t.registro.trim()) {
                preencher(area, t.registro); esperas = 0;
                log('Registro ' + t.turma + ': texto (' + t.origemRegistro + ')');
                return 'andando';
            }
            var salvar = todos('button[type=submit]').filter(function (b) { return texto(b) === 'SALVAR'; })[0];
            if (!salvar) return esperar('Botão Salvar não encontrado');
            clicar(salvar);
            s.salvou = true;
            log('Registro ' + t.turma + ' ' + t.inicio + ': Salvar');
            return 'andando';
        }
        if (url.indexOf('registrodeaulas') >= 0) {
            var achou = acharTurma(t);
            if (achou.el) { sessionStorage.removeItem('roboSF_dia'); clicar(achou.el); log('Registro: turma ' + t.turma + ' ' + t.disciplina + ' → ' + discDaSed(achou.el.innerText).slice(0, 40)); return 'andando'; }
            if (achou.ambiguo) throw 'Não sei qual turma da Sala do Futuro é ' + t.turma + ' ' + t.disciplina + ' (opções: ' + achou.opcoes.join('; ') + '). Ajuste o nome da disciplina no EdiProf.';
            return esperar('Turma ' + t.turma + ' ' + t.disciplina + ' não encontrada na lista da Sala do Futuro');
        }
        if (url.indexOf('diario-classe__home') >= 0) {
            if (!abrirCard('Registro de Aulas', 'Lançamento')) return esperar('Card Registro de Aulas › Lançamento não encontrado');
            return 'andando';
        }
        irParaHome();
        return 'andando';
    }

    function passo() {
        if (pausa > 0) { pausa--; return; }
        if (app('parado')) { log('Parado pela chave de parada.'); clearInterval(timer); return; }
        var tarefas = [];
        try { tarefas = JSON.parse(app('tarefas') || '[]'); } catch (e) { }
        var s = estado();
        // Próxima parte pendente: primeiro a chamada, depois o registro de cada aula.
        var t = null, parte = null, falhas = s.falhas || {};
        for (var i = 0; i < tarefas.length && !t; i++) {
            var feito = tarefas[i].feito || {};
            ['chamada', 'registro'].forEach(function (pp) {
                if (!t && !feito[pp] && !falhas[tarefas[i].id + ':' + pp]) { t = tarefas[i]; parte = pp; }
            });
        }
        if (!t) {
            var nFalhas = Object.keys(falhas).length;
            app('terminou', nFalhas ? '⚠️ Rodada terminou com ' + nFalhas + ' falha(s). Veja as últimas ações no Perfil do EdiProf.' : '✅ Lançamentos concluídos.');
            clearInterval(timer); sessionStorage.removeItem(CHAVE); return;
        }
        if (s.atual !== t.id + ':' + parte) { esperas = 0; s = { atual: t.id + ':' + parte, tentativas: 0, falhas: s.falhas || {} }; log('Início: ' + parte + ' ' + t.turma + ' ' + t.data + ' ' + t.inicio); }
        s.tentativas++;
        try {
            if (s.tentativas > LIMITE_TENTATIVAS) throw 'Muitas tentativas sem concluir';
            var r = parte === 'chamada' ? passoChamada(t, s) : passoRegistro(t, s);
            if (r === 'feito') {
                app('concluir', t.id, parte);
                log('✅ ' + (parte === 'chamada' ? 'Chamada lançada' : 'Registro de aula lançado') + ': ' + t.turma + ' ' + t.data + ' ' + t.inicio);
                s = { falhas: s.falhas };
                irParaHome();
            }
        } catch (erro) {
            // 1º erro: recarrega (volta ao início do Diário) e refaz a parte do zero. Não refaz
            // o registro depois de já ter clicado em Salvar (poderia duplicar), nem quando a
            // turma é ambígua (recarregar não resolve).
            var podeRepetir = !s.repetiu && !(parte === 'registro' && s.salvou) && String(erro).indexOf('Não sei qual turma') < 0;
            if (podeRepetir) {
                log('↻ ' + parte + ' ' + t.turma + ' ' + t.inicio + ': ' + erro + ' Recarregando para tentar de novo.');
                s = { atual: s.atual, tentativas: 0, falhas: s.falhas, repetiu: true };
                salvarEstado(s);
                esperas = 0;
                irParaHome();
                return;
            }
            s.falhas[t.id + ':' + parte] = String(erro);
            app('falhou', t.id, parte, String(erro));
            log('❌ ' + parte + ' ' + t.turma + ' ' + t.inicio + ': ' + erro);
            s = { falhas: s.falhas };
        }
        salvarEstado(s);
    }

    var timer = setInterval(passo, PASSO_MS);
    log('Robô ativo nesta página: ' + location.pathname);
})();
