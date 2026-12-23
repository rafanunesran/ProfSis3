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
 *    chamada já lançada naquela aula: se as marcas já batem com os faltosos, o robô não mexe;
 *    se não batem (o professor mudou os faltosos no Edi e a aula voltou para a fila), ajusta as
 *    caixas e salva de novo (pedido de 15/12).
 *  - Horário: o robô deixa marcado SÓ o horário da aula (t.inicio). Em dobradinha a Sala do
 *    Futuro pode trazer os dois horários marcados; antes a 2ª aula via o "Excluir" da 1ª e era
 *    dada como feita sem chamada própria (pedido de 15/12: chamada nas duas aulas).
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
    var SESSAO_RUIM = 'A Sala do Futuro abriu, mas não mandou a lista de turmas neste aparelho, nem depois de voltar à home 3 vezes (a turma existe). Provável: você entrou no gov.br em outro aparelho depois deste, e a Sala do Futuro só mantém uma sessão por vez. Entre de novo na Sala do Futuro por este aparelho, ou deixe o outro lançar.';
    function sessaoRuim(erro) { return String(erro).indexOf(SESSAO_RUIM) === 0; }
    function encerrarPorSessao(erro) {
        log('⛔ Rodada parada: ' + SESSAO_RUIM);
        clearInterval(timer); limparEstado();
        app('terminou', '⚠️ ' + SESSAO_RUIM);
    }
    function esperar(motivo) {
        esperas++;
        if (esperas > 10) {
            // "Turma não encontrada" com a lista vazia quase sempre é a página que não carregou
            // (conexão ou sessão), não a turma. Diz isso, para não parecer que a turma não existe.
            var corpo = norm(document.body ? document.body.innerText : '');
            // Lista vazia: a página abriu, mas a Sala do Futuro não mandou as turmas. Visto em
            // 09/12: acontece no aparelho que NÃO foi o último a entrar no gov.br (a Sala do
            // Futuro parece manter uma sessão por vez). Para a rodada, para o outro aparelho
            // (ou um novo login aqui) resolver, em vez de errar turma por turma.
            // Pedido do professor (09/12): lista vazia às vezes é só falha de carregamento; volta
            // para a home e tenta de novo, até 3 vezes, antes de desistir.
            var vazia = corpo.indexOf('CONEXAO FALHOU') >= 0 || (/não encontrada/.test(motivo) && /(linhas: \)|itens na página: 0)/.test(motivo));
            if (vazia) {
                var n = parseInt(sessionStorage.getItem('roboSF_vazia') || '0', 10);
                if (n < 3) {
                    sessionStorage.setItem('roboSF_vazia', String(n + 1));
                    log('Lista de turmas veio vazia; voltando para a home e tentando de novo (' + (n + 1) + '/3).');
                    esperas = 0;
                    irParaHome();
                    return 'andando';
                }
                sessionStorage.removeItem('roboSF_vazia');
            }
            if (corpo.indexOf('CONEXAO FALHOU') >= 0) throw SESSAO_RUIM + ' A Sala do Futuro mostrou "Sua conexão falhou". ' + motivo;
            if (/não encontrada/.test(motivo) && /(linhas: \)|itens na página: 0)/.test(motivo)) throw SESSAO_RUIM + ' ' + motivo;
            throw motivo;
        }
        return 'andando';
    }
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

    // O estado (em que aula/turma/semana o robô está) fica na página e também no app (RoboApp
    // guardarEstado/lerEstado, APK de 20/12). Se o app recriar a WebView travada, ou começar uma
    // rodada de retomada, o robô continua de onde parou em vez de recomeçar (pente fino: turma 5
    // continua na 5). App antigo sem essas funções: só a página, como antes.
    function estado() {
        var t = sessionStorage.getItem(CHAVE);
        if (!t) { t = app('lerEstado'); if (t) { sessionStorage.setItem(CHAVE, t); log('Continuando de onde o robô parou.'); } }
        try { return JSON.parse(t) || {}; } catch (e) { return {}; }
    }
    function salvarEstado(s) { var t = JSON.stringify(s); sessionStorage.setItem(CHAVE, t); app('guardarEstado', t); }
    // Estado novo para o próximo trabalho, levando o que é da rodada inteira: falhas, pedidos em
    // pausa (pente fino) e o tipo do último trabalho (para revezar).
    function novoEstado(s, mais) { return Object.assign({ falhas: s.falhas || {}, pausados: s.pausados || {}, ultimo: s.ultimo }, mais || {}); }
    function limparEstado() { sessionStorage.removeItem(CHAVE); app('guardarEstado', ''); }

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
    // lista: [{ el, txt }] (padrão: os a.item das listas de frequência e registro)
    function acharTurma(tarefa, lista) {
        var r = acharTurma0(tarefa, lista);
        if (r.el) sessionStorage.removeItem('roboSF_vazia');
        return r;
    }
    function acharTurma0(tarefa, lista) {
        var alvo = serieLetra(tarefa.turma);
        if (!lista) {
            // No tablet a lista às vezes vem com tamanho zero na WebView de segundo plano: sem
            // nenhum item "visível", usa todos os a.item da página.
            var els = todos('a.item');
            if (!els.length) els = Array.prototype.slice.call(document.querySelectorAll('a.item'));
            lista = els.map(function (a) { return { el: a, txt: a.innerText || a.textContent }; });
        }
        var itens = lista.filter(function (i) { return serieLetra(i.txt) === alvo; });
        if (itens.length === 0) return { el: null, n: 0 };
        var pont = itens.map(function (i) { return { a: i.el, p: pontuar(tarefa.disciplina, i.txt) }; })
            .sort(function (x, y) { return y.p - x.p; });
        if (itens.length === 1 && (pont[0].p > 0 || !palavrasDisc(tarefa.disciplina).length)) return { el: itens[0].el, n: 1 };
        if (pont[0].p === 0 || (pont[1] && pont[1].p === pont[0].p)) {
            return { el: null, n: itens.length, ambiguo: true, opcoes: itens.map(function (i) { return discDaSed(i.txt).slice(0, 40); }) };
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
        var trocar = function (c, valor) {
            clicar(c);
            if (c.checked !== valor) { c.checked = valor; c.dispatchEvent(new Event('change', { bubbles: true })); if (window.jQuery) window.jQuery(c).trigger('change'); }
        };
        if (!alvo.checked) {
            trocar(alvo, true);
            log(rotulo + ': horário ' + t.inicio);
            pausa = 2; // espera a lista de alunos / os cartões carregarem
            return false;
        }
        // Dobradinha: só o horário desta aula fica marcado (cada aula tem a sua chamada/registro).
        var outra = caixas.filter(function (c) { return c !== alvo && c.checked; })[0];
        if (outra) {
            if ((s.desmarcou || 0) >= 6) { esperar('Não consegui deixar marcado só o horário ' + t.inicio); return false; }
            s.desmarcou = (s.desmarcou || 0) + 1;
            trocar(outra, false);
            log(rotulo + ': desmarcou o outro horário (' + rotuloDe(outra).slice(0, 40) + ')');
            pausa = 2;
            return false;
        }
        return true;
    }

    // Quantas caixas da chamada na tela não batem com os faltosos (caixa marcada = presente).
    function diferencasChamada(cards, faltosos) {
        var n = 0;
        cards.forEach(function (c) {
            var caixa = c.querySelector('.card_aluno__falta input[type=checkbox]') || c.querySelector('input[type=checkbox]');
            if (caixa && caixa.checked !== (faltosos.indexOf(nomeCartao(c)) < 0)) n++;
        });
        return n;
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
                // Correção de chamada que já existia: o Excluir já estava lá, então só vale com as
                // caixas na tela batendo com os faltosos (ou mensagem de sucesso).
                if (gravou && s.editando && !/COM SUCESSO|SALVA COM|REGISTRADA|GRAVADA/.test(corpoF)) {
                    var cs = todos('.card_aluno1, .card_aluno');
                    gravou = cs.length > 0 && diferencasChamada(cs, (t.faltosos || []).map(norm)) === 0;
                }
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
            var faltosos = (t.faltosos || []).map(norm);
            if (!s.editando && todos('button').some(function (b) { return texto(b) === 'EXCLUIR'; })) {
                var dif = diferencasChamada(cards, faltosos);
                if (!dif) {
                    log(rot + ': a Sala do Futuro já tem esta chamada gravada, igual aos faltosos do Edi; não mexi.');
                    return 'feito';
                }
                if (!s.editando) { s.editando = true; log(rot + ': chamada já gravada com ' + dif + ' marcação(ões) diferente(s) dos faltosos do Edi; corrigindo.'); }
            }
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
            return esperar('Turma ' + t.turma + ' ' + t.disciplina + ' não encontrada na lista da Sala do Futuro (itens na página: ' + document.querySelectorAll('a.item').length + ', tela ' + window.innerWidth + 'x' + window.innerHeight + ')');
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
                if (area.value.trim() && !s.trocouTexto) { s.trocouTexto = true; log('Registro ' + t.turma + ': a Sala do Futuro já tinha texto nesta aula; troquei pelo do Edi.'); }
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
            return esperar('Turma ' + t.turma + ' ' + t.disciplina + ' não encontrada na lista da Sala do Futuro (itens na página: ' + document.querySelectorAll('a.item').length + ', tela ' + window.innerWidth + 'x' + window.innerHeight + ')');
        }
        if (url.indexOf('diario-classe__home') >= 0) {
            if (!abrirCard('Registro de Aulas', 'Lançamento')) return esperar('Card Registro de Aulas › Lançamento não encontrado');
            return 'andando';
        }
        irParaHome();
        return 'andando';
    }


    // =====================================================================================
    // NOTAS (card Avaliação). Telas calibradas pelos mapas de 08/12/2026:
    //  - avalicao___lancamento: uma linha por turma com os botões "Cadastrar" e "Notas e Edição"
    //    (button.btn-opcoes). "Cadastrar" abre a janela com select[name="avaliacao.Bimestre"],
    //    input[name="avaliacao.DescricaoAtividade"], datepicker, select[name="avaliacao.TipoAtividadeId"]
    //    (Avaliação/Atividade/Trabalho/Outros), input[name="avaliacao.Peso"] e "Salvar"; depois de
    //    salvar aparece h4.text-success.
    //  - avalicao___consulta-detalhes ("Notas e Edição"): select do Bimestre, tabela
    //    #tableDiarioClasse (N°, Situação, Nome e uma coluna por atividade: "nome 08/12/2026 Peso: 10%",
    //    link a.table-link-avaliacao). O link abre a janela da atividade com #btn_lancar_notas.
    //  - avalicao___lancamentoDetalhes: cartões .card_aluno_avaliacao com p.nome_aluno e
    //    input.nota[name="n.NotaAtribuida"]; botão "Salvar Notas".
    // Pedido "ler": lê a tabela da consulta e devolve as notas ao EdiProf (não escreve nada).
    // Pedido "lancar": para cada atividade da sugestão, cadastra se ainda não existir (confere
    // na tabela antes, para não duplicar) e lança as notas por nome do estudante.
    // =====================================================================================
    // Retrato da tela para achar erros: campos visíveis (nome/tipo/valor), botões, mensagens e
    // títulos. Não copia nomes de estudantes (cartões de aluno e tabela ficam de fora).
    function diagnostico(motivo) {
        try {
            var partes = ['URL ' + location.pathname + location.search, 'MOTIVO ' + motivo];
            todos('input, select, textarea').forEach(function (el) {
                if (el.closest('.card_aluno_avaliacao, .card_aluno1, .card_aluno, table#tableDiarioClasse, .ui-datepicker-calendar')) return;
                if (el.type === 'hidden' || el.type === 'password') return;
                var v = el.tagName === 'SELECT' ? ((el.options[el.selectedIndex] || {}).text || '') + ' [' + Array.prototype.map.call(el.options, function (o) { return o.text; }).join('|').slice(0, 120) + ']'
                    : (el.type === 'checkbox' || el.type === 'radio') ? (el.checked ? 'marcado' : 'desmarcado') : el.value;
                partes.push(el.tagName.toLowerCase() + (el.type ? ':' + el.type : '') + ' name=' + (el.name || '') + ' id=' + (el.id || '') + ' class=' + (el.className || '').slice(0, 60)
                    + (el.maxLength > 0 ? ' max=' + el.maxLength : '') + (el.required ? ' obrig' : '') + ' = "' + String(v).slice(0, 160) + '"');
            });
            var cal = todos('.ui-datepicker-calendar')[0];
            if (cal) partes.push('calendário: ' + ((todos('select.ui-datepicker-month')[0] || {}).value || '') + ' ativo=' + texto(todos('.ui-datepicker-calendar a.ui-state-active')[0]) + ' dias=' + todos('.ui-datepicker-calendar a.ui-state-default').map(texto).join(','));
            todos('button, input[type=submit], a.btn').forEach(function (b) {
                if (b.closest('.card_aluno_avaliacao, .govsp-kebab, nav, header, footer')) return;
                var t = (b.innerText || b.value || '').replace(/\s+/g, ' ').trim();
                if (t) partes.push('botão "' + t.slice(0, 50) + '" id=' + (b.id || '') + ' class=' + (b.className || '').slice(0, 60) + (b.disabled ? ' DESABILITADO' : ''));
            });
            todos('h1, h3, h4, h5, .modal-title, .alert, .text-danger, .text-success, .field-validation-error, .invalid-feedback, .swal2-title, .swal2-html-container, .toast-body, [role=alert], label').forEach(function (e) {
                if (e.closest('.card_aluno_avaliacao, .card_aluno1, .card_aluno, table#tableDiarioClasse')) return;
                var t = (e.innerText || '').replace(/\s+/g, ' ').trim();
                if (t) partes.push(e.tagName.toLowerCase() + '.' + (e.className || '').split(' ')[0] + ': ' + t.slice(0, 160));
            });
            var txt = partes.join('\n').slice(0, 8000);
            if (window.RoboApp && typeof window.RoboApp.diagnostico === 'function') window.RoboApp.diagnostico(txt);
            else log('DIAG ' + txt.slice(0, 280));
        } catch (e) { log('diagnóstico falhou: ' + e); }
    }

    function irParaAvaliacao() {
        var url = location.pathname.toLowerCase();
        if (url.indexOf('diario-classe__home') >= 0) {
            if (!abrirCard('Avaliação', 'Lançamento')) return esperar('Card Avaliação › Lançamento não encontrado');
            return 'andando';
        }
        irParaHome();
        return 'andando';
    }

    // Linhas da lista de turmas da Avaliação: o menor bloco que tem o par Cadastrar / Notas e Edição.
    function turmasAvaliacao() {
        return todos('button.btn-opcoes, button').filter(function (b) { return texto(b) === 'CADASTRAR'; }).map(function (b) {
            var el = b;
            while (el.parentElement && el.parentElement !== document.body
                && el.parentElement.querySelectorAll('button.btn-opcoes').length <= 2) el = el.parentElement;
            var txt = (el.innerText || el.textContent || '').replace(/Cadastrar|Notas e Edi[çc][ãa]o/gi, ' ');
            var notas = Array.prototype.slice.call(el.querySelectorAll('button')).filter(function (x) { return /^NOTAS E EDICAO/.test(texto(x)); })[0];
            return { el: el, txt: txt, cadastrar: b, notas: notas };
        });
    }
    function linhaTurmaAvaliacao(j) {
        var lista = turmasAvaliacao();
        var achou = acharTurma(j, lista.map(function (l) { return { el: l, txt: l.txt }; }));
        if (achou.el) return achou.el;
        if (achou.ambiguo) throw 'Não sei qual turma da Sala do Futuro é ' + j.turma + ' ' + j.disciplina + ' (opções: ' + achou.opcoes.join('; ') + '). Ajuste o nome da disciplina no EdiProf.';
        esperar('Turma ' + j.turma + ' ' + j.disciplina + ' não encontrada na Avaliação (linhas: ' + lista.map(function (l) { return norm(l.txt).slice(0, 40); }).join('; ').slice(0, 200) + ')');
        return null;
    }

    // "aluno presente 08/12/2026 Peso: 10%" → { nome, data, peso }
    function lerCabecalho(t) {
        var limpo = (t || '').replace(/\s+/g, ' ').trim();
        var m = limpo.match(/^(.*?)\s*(\d{1,2}\/\d{1,2}\/\d{4})?\s*Peso:?\s*([\d.,]+)\s*%?\s*$/i);
        if (!m) return { nome: limpo, data: '', peso: null };
        return { nome: m[1].trim(), data: m[2] || '', peso: parseFloat(m[3].replace(',', '.')) };
    }
    function mesmoNome(a, b) { return norm(a) === norm(b); }

    // Pedido "renomear" (página Controle do EdiProf): corrige o NOME de atividades que o
    // próprio EdiProf cadastrou antes (ex.: "Atividade 2" → "P.D", quando o robô rodou antes
    // de o professor criar as atividades). Em Notas e Edição: clica no nome da atividade
    // (a.table-link-avaliacao abre a janela de edição com input#InputNome), troca só o nome e
    // clica "Salvar" da janela. Peso, data e notas ficam como estão. Depois volta à tabela e
    // confere. j.renomear = [{ de, para }].
    function nomeParecido(a, b) {
        var x = norm(String(a || '').replace(/…$/, '')), y = norm(String(b || '').replace(/…$/, ''));
        return x === y || (Math.min(x.length, y.length) >= 10 && (x.indexOf(y) === 0 || y.indexOf(x) === 0));
    }
    function passoRenomear(j, s, tab, rot) {
        var tem = function (n) { return tab.colunas.some(function (c) { return nomeParecido(c.nome, n); }); };
        var pares = j.renomear || [];
        if (!s.ren) s.ren = { feitas: [], naoAchadas: [], jaCertas: [], tent: {} };
        var pend = null;
        pares.forEach(function (p, i) {
            if (pend) return;
            var marcado = s.ren.feitas.concat(s.ren.naoAchadas, s.ren.jaCertas).some(function (x) { return x.i === i; });
            if (marcado) return;
            var temDe = tem(p.de), temPara = tem(p.para);
            if (temPara && !temDe) { (s.ren.tent[i] ? s.ren.feitas : s.ren.jaCertas).push({ i: i, de: p.de, para: p.para }); if (s.ren.tent[i]) log(rot + ': nome corrigido: "' + p.de + '" → "' + p.para + '"'); return; }
            if (!temDe) { s.ren.naoAchadas.push({ i: i, de: p.de, para: p.para }); log(rot + ': "' + p.de + '" não está na Sala do Futuro; nada a renomear'); return; }
            if (temPara) { s.ren.jaCertas.push({ i: i, de: p.de, para: p.para, duplicada: true }); log(rot + ': "' + p.de + '" e "' + p.para + '" já existem as duas; não renomeio'); return; }
            pend = { i: i, de: p.de, para: p.para };
        });
        if (!pend) { s.resultado = tab; return 'feito'; }
        var rr = rot + ' "' + pend.de + '" → "' + pend.para + '"';
        if (s.salvouRen) {
            var erros = todos('.field-validation-error, .text-danger, .invalid-feedback, .alert-danger').filter(visivel)
                .map(function (e) { return (e.innerText || '').trim(); }).filter(function (x) { return x && !/sucesso/i.test(x); });
            if (erros.length) { diagnostico(rr + ': erro ao salvar o nome'); throw 'A Sala do Futuro não aceitou o nome novo "' + pend.para + '": ' + erros.join(' | ').slice(0, 200); }
            s.posRen = (s.posRen || 0) + 1;
            if (s.posRen < 3) return 'andando';
            // Volta à tabela (recarrega) para conferir o nome novo.
            s.salvouRen = false; s.posRen = 0;
            irParaHome();
            return 'andando';
        }
        if ((s.ren.tent[pend.i] || 0) >= 2) throw 'Tentei 2 vezes e "' + pend.de + '" continua com o nome antigo na Sala do Futuro.';
        var campo = todos('input#InputNome, input[name="avaliacao.DescricaoAtividade"]').filter(visivel)[0];
        if (campo && nomeParecido(campo.value, pend.de)) {
            var caixa = campo.closest('form, .modal, [role=dialog]') || document;
            var salvar = Array.prototype.slice.call(caixa.querySelectorAll('button, input[type=submit]')).filter(visivel).filter(function (b) {
                return texto(b) === 'SALVAR' || (b.type === 'submit' && norm(b.value) === 'SALVAR');
            })[0];
            if (!salvar) return esperar('Botão Salvar da janela da atividade não encontrado');
            preencher(campo, pend.para);
            if (window.jQuery) try { window.jQuery(campo).trigger('keyup').trigger('change').trigger('blur'); } catch (e) { }
            log(rr + ': nome = "' + campo.value + '"');
            diagnostico(rr + ': janela da atividade antes de Salvar');
            clicar(salvar);
            s.ren.tent[pend.i] = (s.ren.tent[pend.i] || 0) + 1;
            s.salvouRen = true; s.posRen = 0; s.abriuLink = null;
            log(rr + ': Salvar');
            return 'andando';
        }
        // A janela pode levar um instante para trazer o nome da atividade clicada.
        if (s.abriuLink === pend.i && (s.espLink || 0) < 3) { s.espLink = (s.espLink || 0) + 1; return 'andando'; }
        var link = todos('a.table-link-avaliacao').filter(function (l) { return nomeParecido(lerCabecalho(l.innerText || l.textContent).nome, pend.de); })[0];
        if (!link) return esperar('Link da atividade "' + pend.de + '" não encontrado');
        s.abriuLink = pend.i; s.espLink = 0;
        clicar(link);
        log(rr + ': abriu a atividade');
        return 'andando';
    }

    // Bimestre num select qualquer ("3º Bimestre"). Devolve true quando já está certo.
    function garantirBimestre(sel, bim, rot) {
        if (!sel || !bim) return true;
        var atual = norm(sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '');
        if (atual.indexOf(String(bim)) === 0) return true;
        if (!escolherOpcao(sel, function (x) { return x.indexOf(String(bim)) === 0; })) throw 'O ' + bim + 'º bimestre não aparece na Sala do Futuro.';
        esperas = 0; pausa = 1;
        log(rot + ': bimestre ' + bim);
        return false;
    }

    function tabelaConsulta() { return document.querySelector('#tableDiarioClasse') || todos('table.table-diariodeclasse-avaliacao')[0]; }

    // Lê a tabela da consulta inteira (mesmo com paginação do DataTables).
    function lerTabelaConsulta() {
        var tab = tabelaConsulta();
        if (!tab) return null;
        var ths = Array.prototype.slice.call(tab.querySelectorAll('thead th'));
        if (!ths.length) return null;
        var cab = ths.map(function (th) { return (th.innerText || th.textContent || '').replace(/\s+/g, ' ').trim(); });
        var iNome = cab.map(norm).indexOf('NOME');
        var iSit = cab.map(norm).indexOf('SITUACAO');
        if (iNome < 0) iNome = 2;
        var linhas = null;
        try { if (window.jQuery && window.jQuery.fn.dataTable && window.jQuery.fn.dataTable.isDataTable(tab)) linhas = window.jQuery(tab).DataTable().rows().nodes().toArray(); } catch (e) { }
        if (!linhas) linhas = Array.prototype.slice.call(tab.querySelectorAll('tbody tr'));
        // Fechamento (mapas de 10/12/2026): "Calcular Média" (#btnGerarMedia) põe uma coluna com
        // input[name="med.Nota"] em cada aluno e o botão "Salvar Média". Depois de salvo, a coluna
        // já vem na tabela ao abrir a página. Essa coluna NÃO é atividade.
        var iMed = -1;
        linhas.some(function (tr) {
            var tds = tr.querySelectorAll('td');
            for (var q = 0; q < tds.length; q++) if (tds[q].querySelector('input[name="med.Nota"]')) { iMed = q; return true; }
            return false;
        });
        if (iMed < 0) cab.forEach(function (c, i) { if (iMed < 0 && i > iNome && /^MEDIA\b/.test(norm(c)) && !/PESO/.test(norm(c))) iMed = i; });
        var colunas = [];
        cab.forEach(function (c, i) { if (i > iNome && c && i !== iMed) { var h = lerCabecalho(c); h.indice = i; colunas.push(h); } });
        var alunos = [];
        linhas.forEach(function (tr) {
            var tds = tr.querySelectorAll('td');
            if (tds.length <= iNome) return;
            var nome = (tds[iNome].innerText || tds[iNome].textContent || '').replace(/^\s*\d+\s*-\s*/, '').replace(/\s+/g, ' ').trim();
            if (!nome) return;
            var notas = colunas.map(function (c) {
                var td = tds[c.indice];
                if (!td) return null;
                var inp = td.querySelector('input[type=number], input[type=text]');
                var bruto = ((inp && inp.value) || td.innerText || td.textContent || '').replace(/\s+/g, ' ').trim();
                var m = bruto.match(/-?\d+(?:[.,]\d+)?/);
                return m ? parseFloat(m[0].replace(',', '.')) : null;
            });
            var num = parseInt((tds[0].innerText || tds[0].textContent || '').replace(/\D+/g, ''), 10);
            var media = null;
            if (iMed >= 0 && tds[iMed]) {
                var im = tds[iMed].querySelector('input');
                var bm = ((im && im.value) || tds[iMed].innerText || '').replace(/\s+/g, ' ').trim().match(/-?\d+(?:[.,]\d+)?/);
                media = bm ? parseFloat(bm[0].replace(',', '.')) : null;
            }
            alunos.push({ nome: nome, numero: isNaN(num) ? null : num, situacao: iSit >= 0 && tds[iSit] ? (tds[iSit].innerText || '').trim() : '', notas: notas, media: media });
        });
        return { colunas: colunas.map(function (c) { return { nome: c.nome, data: c.data, peso: c.peso }; }), alunos: alunos,
            fechamento: { coluna: iMed >= 0, comMedia: alunos.filter(function (a) { return a.media !== null; }).length, total: alunos.length } };
    }

    // Pedido "lancar", em duas etapas (a Sala do Futuro pede assim):
    //  1) cadastrar: confere na tabela quais atividades já existem e cadastra TODAS as que faltam
    //     numa janela só — preenche uma, clica "Próxima", preenche a seguinte… e "Salvar" na última;
    //  2) notas: abre cada atividade (Notas e Edição › atividade › Lançar Nota) e lança as notas.
    // s.fase: 'conferir' (ler a tabela) → 'cadastrar' → 'conferir' de novo → 'notas'.
    var NOTAS_PELO_ROBO = false;
    function passoNotas(j, s) {
        var url = location.pathname.toLowerCase();
        var rot = (j.tipo === 'ler' ? 'Notas (ler) ' : j.tipo === 'renomear' ? 'Nomes ' : 'Notas ') + j.turma;
        var ativs = j.atividades || [];
        var k = -1, a = null;
        // Pedido "abrir" (painel ✍️ do app, com o professor olhando): só NAVEGA até a tela
        // "Lançar Nota" da atividade e para ali. Quem digita as notas é o professor.
        if (j.tipo === 'abrir') { s.fase = 'notas'; k = 0; a = ativs[0] || {}; rot += ' "' + a.nome + '"'; }
        if (j.tipo === 'lancar') {
            if (!s.fase) s.fase = ativs.every(function (x) { return x.cadastrada; }) ? 'notas' : 'conferir';
            // A Sala do Futuro RECUSA notas preenchidas por automação ("foram identificadas
            // interações automatizadas no preenchimento... realize o preenchimento manualmente",
            // 08/12/2026). O robô respeita: só cadastra as atividades; as notas o professor digita.
            if (s.fase === 'notas' && !NOTAS_PELO_ROBO) return 'feito';
            if (s.fase === 'notas') {
                ativs.some(function (x, i) { if (!x.lancada) { k = i; a = x; return true; } return false; });
                if (!a) return 'feito';
                rot += ' "' + a.nome + '"';
                if (s.k !== k) { s.k = k; s.salvouNotas = false; s.preencheu = false; s.posSalvar = 0; s.confirmou = 0; s.conferir = false; s.refez = false; s.ultimaJanela = ''; }
            }
        }

        // ---- Tela de lançar as notas da atividade
        if (url.indexOf('avalicao___lancamentodetalhes') >= 0) {
            if (j.tipo === 'abrir') return todos('.card_aluno_avaliacao').length ? 'feito' : esperar('A tela de notas não carregou');
            if (j.tipo !== 'lancar' || s.fase !== 'notas' || s.conferir) { irParaHome(); return 'andando'; }
            if (s.salvouNotas) {
                // Depois de "Salvar Notas": registra o texto de cada janela que aparecer, confirma
                // perguntas (Sim/Confirmar/OK) e, quando a tela sossega, CONFERE na tabela de
                // Notas e Edição se as notas ficaram gravadas (antes o robô via a palavra "Salvar"
                // do próprio botão e dava como lançado sem conferir).
                var janela = todos('.modal.show, .modal.in, .swal2-popup, [role=dialog]').filter(function (m) { return (m.innerText || '').trim(); })[0];
                if (janela) {
                    var txtJ = (janela.innerText || '').replace(/\s+/g, ' ').trim();
                    if (s.ultimaJanela !== txtJ) { s.ultimaJanela = txtJ; log(rot + ': a Sala do Futuro mostrou: "' + txtJ.slice(0, 220) + '"'); diagnostico(rot + ': janela depois de Salvar Notas'); }
                    var confirma = Array.prototype.slice.call(janela.querySelectorAll('button, a.btn')).filter(visivel).filter(function (b) {
                        var x = texto(b); return /\b(SIM|CONFIRMAR|OK|CONTINUAR|SALVAR|FINALIZAR|LANCAR)\b/.test(x) && !/CANCELAR|FECHAR|VOLTAR|NAO\b|HOME/.test(x);
                    })[0];
                    if (confirma && (s.confirmou || 0) < 4) { s.confirmou = (s.confirmou || 0) + 1; s.posSalvar = 0; clicar(confirma); log(rot + ': clicou "' + (confirma.innerText || '').trim() + '"'); return 'andando'; }
                }
                var erro = todos('.alert-danger, .text-danger, .field-validation-error, .invalid-feedback, .toast-body')
                    .map(function (e) { return (e.innerText || '').trim(); }).filter(function (x) { return x && !/sucesso/i.test(x); });
                if (erro.length) { diagnostico(rot + ': erro depois de Salvar Notas'); throw 'A Sala do Futuro não aceitou as notas: ' + erro.join(' | ').slice(0, 200); }
                s.posSalvar = (s.posSalvar || 0) + 1;
                if (s.posSalvar < 3) return 'andando';
                s.conferir = true;
                log(rot + ': vou conferir na tabela se as notas ficaram gravadas');
                irParaHome();
                return 'andando';
            }
            var selDet = todos('select.form-select').filter(function (x) { return /BIMESTRE/.test(norm(x.innerText || x.textContent)); })[0];
            if (selDet && selDet.selectedIndex > 0 && !garantirBimestre(selDet, j.bimestre, rot)) return 'andando';
            var cards = todos('.card_aluno_avaliacao');
            var campos = cards.map(function (c) { return { nome: nomeCartao(c), input: c.querySelector('input.nota, input[name="n.NotaAtribuida"], input[type=number]') }; })
                .filter(function (c) { return c.input; });
            if (!campos.length) {
                if (cards.length && cards[0].querySelector('input[type=checkbox]')) throw 'Esta atividade na Sala do Futuro é de engajamento (caixas), não de nota. Escolha outro nome para a atividade.';
                return esperar('Os campos de nota não apareceram');
            }
            if (!s.preencheu) {
                var mapa = {};
                (a.notas || []).forEach(function (n) { mapa[norm(n.nome)] = n.nota; });
                var postas = 0, fora = 0;
                campos.forEach(function (c) {
                    if (!(c.nome in mapa)) { fora++; return; }
                    var v = String(mapa[c.nome]);
                    if (c.input.value !== v) {
                        try { c.input.focus(); } catch (e) { }
                        preencher(c.input, v);
                        ['keydown', 'keypress', 'keyup'].forEach(function (ev) { c.input.dispatchEvent(new KeyboardEvent(ev, { bubbles: true, key: v.slice(-1) })); });
                        c.input.dispatchEvent(new Event('blur', { bubbles: true }));
                        if (window.jQuery) try { window.jQuery(c.input).trigger('input').trigger('change').trigger('keyup').trigger('blur'); } catch (e) { }
                    }
                    postas++;
                });
                s.preencheu = true;
                log(rot + ': ' + postas + ' nota(s) preenchida(s)' + (fora ? ', ' + fora + ' estudante(s) da Sala do Futuro sem nota no EdiProf (em branco)' : ''));
                if (!postas) throw 'Nenhum nome da Sala do Futuro bateu com o EdiProf nesta turma.';
                return 'andando';
            }
            var salvar = todos('button, input[type=submit]').filter(function (b) { return /^SALVAR( NOTAS)?$/.test(texto(b) || norm(b.value)); })[0];
            if (!salvar) return esperar('Botão "Salvar Notas" não encontrado');
            clicar(salvar);
            s.salvouNotas = true; s.posSalvar = 0;
            log(rot + ': Salvar Notas');
            return 'andando';
        }

        // ---- Notas e Edição (tabela)
        if (url.indexOf('avalicao___consulta-detalhes') >= 0) {
            var selBim = todos('select.form-select.form-control')[0] || todos('select').filter(function (x) { return !x.name && /BIMESTRE/.test(norm(x.innerText)) && x.id !== 'ddlTipoRelatorio'; })[0];
            if (selBim && !garantirBimestre(selBim, j.bimestre, rot)) return 'andando';
            var tab = lerTabelaConsulta();
            if (!tab) return esperar('A tabela de notas não apareceu');
            if (!tab.alunos.length) return esperar('A tabela de notas está vazia');
            // Painel do Controle "Fechamento calculado": só abre Notas e Edição da turma (onde
            // ficam "Calcular Média" e "Salvar Média") e para. Quem calcula e arredonda é o professor.
            if (j.tipo === 'abrir' && a && a.nome === '__fechamento__') return 'feito';
            if (j.tipo === 'ler') {
                if (tab.fechamento.coluna) log(rot + ': fechamento: média em ' + tab.fechamento.comMedia + ' de ' + tab.fechamento.total + ' aluno(s)');
                log(rot + ': ' + tab.colunas.length + ' atividade(s) na Sala do Futuro: ' + tab.colunas.map(function (c) { return c.nome + ' (' + c.peso + '%)'; }).join('; ').slice(0, 200));
                s.resultado = tab;
                return 'feito';
            }
            if (j.tipo === 'renomear') return passoRenomear(j, s, tab, rot);
            var existe = function (x) { return tab.colunas.some(function (c) { return mesmoNome(c.nome, x.nome); }); };
            if (s.fase === 'conferir' || s.fase === 'cadastrar') {
                var faltam = [];
                ativs.forEach(function (x, i) {
                    if (existe(x)) { if (!x.cadastrada) { app('marcarNotas', j.id, i, 'cadastrada'); x.cadastrada = true; } }
                    else faltam.push(i);
                });
                if (!faltam.length) { s.fase = 'notas'; log(rot + ': todas as atividades estão cadastradas; agora as notas.'); s.k = -1; irParaHome(); return 'andando'; }
                if (s.cadastrou) {
                    if ((s.esperouTabela || 0) < 2) { s.esperouTabela = (s.esperouTabela || 0) + 1; return 'andando'; }
                    throw 'Cadastrei, mas não aparecem na tabela da Sala do Futuro: ' + faltam.map(function (i) { return ativs[i].nome; }).join(', ') + '.';
                }
                // Pesos: a Sala do Futuro não deixa passar de 100%. As atividades novas dividem o
                // que SOBRA depois das que já estão lá (Tarefa SP, as que o professor criou...).
                var ocupado = tab.colunas.reduce(function (acc, c) { return acc + (c.peso > 0 ? c.peso : 0); }, 0);
                var sobra = Math.round((100 - ocupado) * 100) / 100;
                if (sobra < faltam.length) throw 'As atividades que já estão na Sala do Futuro somam ' + ocupado + '% de peso (' + tab.colunas.map(function (c) { return c.nome + ' ' + c.peso + '%'; }).join(', ') + '). Não sobra peso para cadastrar ' + faltam.length + ' atividade(s). Diminua algum peso lá ou apague uma atividade.';
                var base = Math.floor(sobra / faltam.length), resto = Math.round(sobra - base * faltam.length);
                s.pesos = {};
                faltam.forEach(function (i, n) { s.pesos[i] = base + (n < resto ? 1 : 0); });
                // Modo "como estão" (atividades do EdiProf, sem sugestão): o que sobra vai na
                // proporção dos pesos pedidos, não em partes iguais.
                var pedidos = faltam.map(function (i) { return parseFloat(ativs[i].peso) || 0; });
                var somaPed = pedidos.reduce(function (a, x) { return a + x; }, 0);
                if (j.pesoProporcional && somaPed > 0) {
                    var brutos = pedidos.map(function (x) { return x * Math.floor(sobra) / somaPed; });
                    var inteiros = brutos.map(Math.floor);
                    var falta = Math.floor(sobra) - inteiros.reduce(function (a, x) { return a + x; }, 0);
                    brutos.map(function (x, n) { return { n: n, f: x - Math.floor(x) }; }).sort(function (a, b) { return b.f - a.f; })
                        .forEach(function (o) { if (falta > 0) { inteiros[o.n]++; falta--; } });
                    faltam.forEach(function (i, n) { s.pesos[i] = Math.max(1, inteiros[n]); });
                }
                s.fase = 'cadastrar'; s.fila = faltam; s.pos = 0; s.abriuCad = false;
                log(rot + ': já há ' + ocupado + '% de peso na Sala do Futuro; vou cadastrar ' + faltam.length + ' atividade(s) dividindo ' + sobra + '%' + (j.pesoProporcional ? ' na proporção dos pesos do EdiProf' : '') + ': ' + faltam.map(function (i) { return ativs[i].nome + ' (' + s.pesos[i] + '%)'; }).join(', '));
                irParaHome();
                return 'andando';
            }
            // fase notas
            if (!existe(a)) throw 'A atividade "' + a.nome + '" não aparece na tabela da Sala do Futuro.';
            if (s.conferir) {
                var ic = -1;
                tab.colunas.forEach(function (c, i) { if (ic < 0 && mesmoNome(c.nome, a.nome)) ic = i; });
                var esperado = {}, total = 0, certas = 0, vistas = [];
                (a.notas || []).forEach(function (n) { esperado[norm(n.nome)] = parseFloat(String(n.nota).replace(',', '.')); });
                tab.alunos.forEach(function (al) {
                    var e = esperado[norm(al.nome)];
                    if (e === undefined || isNaN(e)) return;
                    total++;
                    if (al.notas[ic] !== null && Math.abs(al.notas[ic] - e) < 0.01) certas++;
                    if (vistas.length < 5) vistas.push(al.notas[ic]);
                });
                s.conferir = false;
                if (total && certas >= total * 0.9) { log(rot + ': conferido na tabela: ' + certas + ' de ' + total + ' nota(s) gravada(s)'); return 'atividadeFeita'; }
                diagnostico(rot + ': conferência falhou (' + certas + ' de ' + total + '; primeiras na tabela: ' + vistas.join(', ') + ')');
                if (!s.refez) {
                    s.refez = true; s.salvouNotas = false; s.preencheu = false; s.confirmou = 0; s.posSalvar = 0; s.ultimaJanela = '';
                    log(rot + ': só ' + certas + ' de ' + total + ' nota(s) aparecem na tabela; vou lançar de novo.');
                } else throw 'Lancei duas vezes e só ' + certas + ' de ' + total + ' nota(s) de "' + a.nome + '" aparecem na tabela da Sala do Futuro.';
            }
            var lancar = todos('#btn_lancar_notas, button').filter(function (b) { return b.id === 'btn_lancar_notas' || /^LANCAR NOTA/.test(texto(b)); })[0];
            if (lancar) {
                if (/ENGAJAMENTO/.test(texto(lancar))) throw 'Esta atividade na Sala do Futuro é de engajamento, não de nota.';
                var nomeJanela = (todos('input[name="avaliacao.DescricaoAtividade"]')[0] || {}).value;
                if (!nomeJanela || mesmoNome(nomeJanela, a.nome)) { clicar(lancar); log(rot + ': Lançar Nota'); return 'andando'; }
            }
            var link = todos('a.table-link-avaliacao').filter(function (l) { return mesmoNome(lerCabecalho(l.innerText || l.textContent).nome, a.nome); })[0];
            if (!link) return esperar('Link da atividade "' + a.nome + '" não encontrado');
            clicar(link);
            log(rot + ': abriu a atividade');
            return 'andando';
        }

        // ---- Lista de turmas (e janela de cadastro)
        if (url.indexOf('avalicao___lancamento') >= 0) {
            var nomeCad = todos('input[name="avaliacao.DescricaoAtividade"]')[0];
            if (j.tipo === 'lancar' && s.fase === 'cadastrar' && (nomeCad || s.salvouCad)) {
                if (s.salvouCad) {
                    // Só conta como salvo com mensagem de sucesso escrita. Antes, uma janela de AVISO
                    // (com o botão OK e o título vazio) foi tomada por sucesso.
                    var janelaCad = todos('.modal.show, .modal.in, .swal2-popup, [role=dialog]').filter(function (m) { return !m.querySelector('input[name="avaliacao.DescricaoAtividade"]') || !visivel(m.querySelector('input[name="avaliacao.DescricaoAtividade"]')); })[0];
                    var textoJanela = ((janelaCad && janelaCad.innerText) || todos('h4.text-success').map(function (h) { return h.innerText; }).join(' ') || '').replace(/\s+/g, ' ').trim();
                    var okSucesso = /SUCESSO|CADASTRAD|SALV[AO]/.test(norm(textoJanela)) || /COM SUCESSO/.test(norm(document.body.innerText));
                    if (textoJanela && !okSucesso && !s.logouAviso) {
                        s.logouAviso = true;
                        diagnostico(rot + ': janela depois de Salvar o cadastro');
                        throw 'A Sala do Futuro respondeu ao cadastro: "' + textoJanela.slice(0, 200) + '"';
                    }
                    if (okSucesso) {
                        var botoesOk = todos('button.btn-icon').map(function (b) { return (b.innerText || '').trim(); }).filter(function (x) { return x; });
                        log(rot + ': cadastro salvo ("' + textoJanela.slice(0, 120) + '"' + (botoesOk.length ? '; botões: ' + botoesOk.join(' / ') : '') + ')');
                        s.cadastrou = true; s.salvouCad = false; s.fase = 'conferir';
                        irParaHome();
                        return 'andando';
                    }
                    var errosCad = todos('.field-validation-error, .text-danger, .invalid-feedback, .alert-danger, .swal2-html-container, [role=alert]')
                        .map(function (e) { return (e.innerText || '').trim(); }).filter(function (x) { return x; });
                    if (errosCad.length) throw 'A Sala do Futuro não aceitou o cadastro: ' + errosCad.join(' | ').slice(0, 200);
                    s.posCad = (s.posCad || 0) + 1;
                    if (s.posCad > 6) throw 'Cliquei em Salvar no cadastro e a Sala do Futuro não confirmou. Confira se as atividades entraram.';
                    return 'andando';
                }
                var idx = s.fila[s.pos], at = Object.assign({}, ativs[idx]);
                if (s.pesos && s.pesos[idx] != null) at.peso = s.pesos[idx];
                var rc = rot + ' "' + at.nome + '" (' + (s.pos + 1) + '/' + s.fila.length + ')';
                // Cada campo é preenchido UMA vez por atividade (antes o robô comparava o valor e,
                // se a Sala do Futuro mudasse o texto — maiúsculas, limite de letras —, preenchia
                // de novo para sempre). Depois de preencher, registra o que ficou no campo.
                if (s.cfPos !== s.pos) { s.cfPos = s.pos; s.cf = {}; }
                var cf = s.cf;
                var bimCad = todos('select[name="avaliacao.Bimestre"]')[0];
                if (bimCad && !cf.bim) {
                    if (!garantirBimestre(bimCad, j.bimestre, rc)) { cf.bimTent = (cf.bimTent || 0) + 1; if (cf.bimTent > 3) throw 'O bimestre não ficou escolhido no cadastro.'; return 'andando'; }
                    cf.bim = true;
                }
                if (!cf.nome) {
                    if (nomeCad.value !== at.nome) { preencher(nomeCad, at.nome); if (window.jQuery) try { window.jQuery(nomeCad).trigger('keyup').trigger('blur'); } catch (e) { } }
                    cf.nome = true; esperas = 0;
                    log(rc + ': nome = "' + nomeCad.value + '"');
                    return 'andando';
                }
                if (!todos('.ui-datepicker-calendar').length) {
                    var campoData = todos('input.hasDatepicker, input[name*="Data"]')[0];
                    if (campoData && !s.abriuData) { s.abriuData = true; clicar(campoData); if (window.jQuery) try { window.jQuery(campoData).datepicker('show'); } catch (e) { } return 'andando'; }
                }
                if (!cf.data) {
                    var dia = escolherDia(j.data);
                    if (dia !== 'ok') return tratarDia(dia, rc);
                    cf.data = true;
                    var campoD = todos('input.hasDatepicker, input[name*="Data"]')[0];
                    log(rc + ': data ok' + (campoD ? ' (campo: "' + campoD.value + '")' : ''));
                }
                var tipo = todos('select[name="avaliacao.TipoAtividadeId"]')[0];
                var tipoAlvo = norm(at.tipo || 'Atividade');
                if (tipo && !cf.tipo) {
                    if (norm(tipo.options[tipo.selectedIndex] ? tipo.options[tipo.selectedIndex].text : '') !== tipoAlvo
                        && !escolherOpcao(tipo, function (x) { return x === tipoAlvo; })) throw 'Tipo "' + at.tipo + '" não existe na Sala do Futuro.';
                    cf.tipo = true; esperas = 0;
                    log(rc + ': tipo = "' + (tipo.options[tipo.selectedIndex] || {}).text + '"');
                    return 'andando';
                }
                var peso = todos('input[name="avaliacao.Peso"]')[0];
                if (peso && !cf.peso) {
                    if (String(parseFloat(peso.value)) !== String(at.peso)) { preencher(peso, String(at.peso)); if (window.jQuery) try { window.jQuery(peso).trigger('keyup').trigger('blur'); } catch (e) { } }
                    cf.peso = true; esperas = 0;
                    log(rc + ': peso = "' + peso.value + '"');
                    return 'andando';
                }
                if (!cf.diag) { cf.diag = true; diagnostico(rc + ': formulário antes de ' + (s.pos < s.fila.length - 1 ? 'Próxima' : 'Salvar')); }
                if (s.pos < s.fila.length - 1) {
                    // Há mais para cadastrar: "Próxima" guarda esta e abre a seguinte na mesma janela.
                    var proxima = document.getElementById('btn_proximo') || todos('button').filter(function (b) { return /^PROXIMA/.test(texto(b)); })[0];
                    if (!proxima) return esperar('Botão "Próxima" do cadastro não encontrado');
                    clicar(proxima);
                    s.pos++; s.abriuData = false; pausa = 1;
                    sessionStorage.removeItem('roboSF_dia'); // a data da próxima também precisa de clique
                    log(rc + ': Próxima');
                    return 'andando';
                }
                var salvarCad = todos('button').filter(function (b) { return texto(b) === 'SALVAR'; })[0];
                if (!salvarCad) return esperar('Botão Salvar do cadastro não encontrado');
                clicar(salvarCad);
                s.salvouCad = true; s.posCad = 0;
                log(rc + ': Salvar (cadastro de ' + s.fila.length + ' atividade(s))');
                return 'andando';
            }
            var linha = linhaTurmaAvaliacao(j);
            if (!linha) return 'andando';
            if (j.tipo === 'lancar' && s.fase === 'cadastrar') {
                if (s.abriuCad) return esperar('A janela de cadastro não abriu');
                s.abriuCad = true;
                sessionStorage.removeItem('roboSF_dia');
                clicar(linha.cadastrar); log(rot + ': Cadastrar'); return 'andando';
            }
            if (!linha.notas) return esperar('Botão "Notas e Edição" não encontrado');
            clicar(linha.notas); log(rot + ': Notas e Edição');
            return 'andando';
        }
        return irParaAvaliacao();
    }

    // =====================================================================================
    // PENTE FINO (página Controle do EdiProf): lê o relatório "Frequência e Registro de Aulas"
    // (Diário de Classe › Relatórios) de cada turma da lista, semana a semana, e devolve ao
    // EdiProf o que está lançado e o que falta. Só LÊ: não escreve nada na Sala do Futuro.
    // Telas (mapas de 09/12/2026): /DiarioClasse/Relatorio/Frequencia-RegistroAula com a.item
    // de cada turma; Detalhes com input[type=date] "Data Base", botão "Gerar Relatório", uma
    // tabela-resumo (Disciplina | Aulas na Semana | Frequências Lançadas | Registros Lançados) e
    // a grade table.table-diariodeclasse (Horários x "SEG - 07/12/2026"...). Em cada célula,
    // o marcador da chamada vem primeiro e o do registro à direita.
    var URL_RELATORIO = '/DiarioClasse/Relatorio/Frequencia-RegistroAula';
    function numero(t) { var m = String(t || '').match(/\d+/); return m ? parseInt(m[0], 10) : null; }
    function corDe(c) { var m = String(c || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/); return m && (m[4] === undefined || parseFloat(m[4]) > 0.1) ? [+m[1], +m[2], +m[3]] : null; }
    function tomDe(rgb) {
        if (!rgb) return null;
        var r = rgb[0], g = rgb[1], b = rgb[2];
        if (g > r + 40 && g > b + 10) return true;   // verde
        if (r > g + 60 && r > b + 40) return false;  // vermelho
        if (r > 200 && g > 120 && b < 90) return false; // laranja/amarelo = pendente
        return null;
    }
    // Um marcador: true = lançado, false = falta, null = não sei.
    function lerMarcador(el) {
        var sig = norm([el.getAttribute('class'), el.getAttribute('title'), el.getAttribute('aria-label'), el.getAttribute('alt'),
            el.getAttribute('src'), el.getAttribute('data-icon'), el.getAttribute('data-bs-original-title'), el.children.length ? '' : el.textContent].join(' '));
        if (/NAO LANCAD|PENDENTE|FALTA|DANGER|TIMES|XMARK|CLOSE|VERMELH|\bRED\b|ERRO|WARNING|CANCEL|(^|[\s-])X(-|\s|$)|✗|✘|×|❌/.test(sig)) return false;
        if (/SUCCESS|CHECK|VERDE|GREEN|LANCAD|REALIZAD|CONCLUID|\bOK\b|✓|✔|✅/.test(sig)) return true;
        try {
            var cs = getComputedStyle(el);
            var t = tomDe(corDe(cs.backgroundColor));
            if (t === null) t = tomDe(corDe(cs.color));
            if (t === null) t = tomDe(corDe(cs.fill));
            if (t === null) t = tomDe(corDe(cs.borderColor));
            return t;
        } catch (e) { return null; }
    }
    function lerCelula(td) {
        // Marcadores: elementos "folha" (sem filhos) ou ícones (i, svg, img), na ordem da tela.
        var cands = Array.prototype.slice.call(td.querySelectorAll('i, svg, img, span, div, b, small, button, a')).filter(function (el) {
            if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') return false;
            var tag = el.tagName.toLowerCase();
            if (tag === 'i' || tag === 'svg' || tag === 'img') return true;
            return !el.children.length && (el.textContent || '').trim().length <= 3;
        });
        var marcadores = cands.map(function (el) { return { ok: lerMarcador(el), tag: el.tagName.toLowerCase(), cls: String(el.getAttribute('class') || '').slice(0, 60), titulo: (el.getAttribute('title') || '').slice(0, 60) }; });
        var conhecidos = marcadores.filter(function (m) { return m.ok !== null; });
        var txt = (td.innerText || td.textContent || '').replace(/\s+/g, ' ').trim();
        return { texto: txt.slice(0, 120), chamada: conhecidos[0] ? conhecidos[0].ok : null, registro: conhecidos[1] ? conhecidos[1].ok : null, n: marcadores.length };
    }
    function lerRelatorioPente() {
        var tabs = Array.prototype.slice.call(document.querySelectorAll('table'));
        var resumoTab = tabs.filter(function (t) { return /DISCIPLINA/.test(norm((t.querySelector('thead') || t).innerText).slice(0, 200)) && /REGISTROS LANCADOS/.test(norm(t.innerText)); })[0];
        var grade = document.querySelector('table.table-diariodeclasse') || tabs.filter(function (t) { return /HORARIOS/.test(norm((t.querySelector('thead') || t).innerText).slice(0, 80)); })[0];
        if (!grade) return null;
        var resumo = [];
        if (resumoTab) {
            var cab = Array.prototype.map.call(resumoTab.querySelectorAll('thead th'), function (th) { return norm(th.innerText); });
            var iD = Math.max(0, cab.indexOf('DISCIPLINA')), iA = cab.indexOf('AULAS NA SEMANA'), iF = cab.indexOf('FREQUENCIAS LANCADAS'), iR = cab.indexOf('REGISTROS LANCADOS');
            Array.prototype.forEach.call(resumoTab.querySelectorAll('tbody tr'), function (tr) {
                var tds = tr.querySelectorAll('td');
                if (tds.length < 2) return;
                resumo.push({ disciplina: (tds[iD].innerText || '').replace(/\s+/g, ' ').trim(), aulas: numero(tds[iA >= 0 ? iA : 1] && tds[iA >= 0 ? iA : 1].innerText),
                    frequencias: numero(tds[iF >= 0 ? iF : 2] && tds[iF >= 0 ? iF : 2].innerText), registros: numero(tds[iR >= 0 ? iR : 3] && tds[iR >= 0 ? iR : 3].innerText) });
            });
        }
        var dias = Array.prototype.map.call(grade.querySelectorAll('thead th'), function (th) {
            var m = (th.innerText || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
            return m ? m[3] + '-' + m[2] + '-' + m[1] : null;
        });
        var linhas = [], amostras = [];
        Array.prototype.forEach.call(grade.querySelectorAll('tbody tr'), function (tr) {
            var tds = Array.prototype.slice.call(tr.querySelectorAll('td, th'));
            if (!tds.length) return;
            var horario = (tds[0].innerText || '').replace(/\s+/g, ' ').trim();
            var celulas = [];
            tds.slice(1).forEach(function (td, k) {
                var dia = dias[k + 1];
                var txt = (td.innerText || '').trim();
                if (!dia || (!txt && !td.querySelector('i, svg, img, span'))) return;
                var c = lerCelula(td);
                if (!c.texto && !c.n) return;
                c.data = dia;
                celulas.push(c);
                if (amostras.length < 4) amostras.push(td.innerHTML.replace(/\s+/g, ' ').slice(0, 500));
            });
            linhas.push({ horario: horario.slice(0, 40), celulas: celulas });
        });
        return { resumo: resumo, dias: dias.filter(Boolean), linhas: linhas, amostras: amostras };
    }
    function brData(iso) { var p = iso.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
    function passoPente(j, s) {
        var url = location.pathname.toLowerCase();
        var bases = j.datas || [];
        if (!s.res) { s.res = { turmas: [] }; s.i = 0; s.w = 0; }
        var noRelatorio = url.indexOf('/diarioclasse/relatorio/frequencia-registroaula') >= 0;
        var noDetalhe = url.indexOf('frequencia-registroaula-detalhes') >= 0;
        if (noDetalhe) {
            var t = s.res.turmas[s.i];
            if (!t) { location.href = location.origin + URL_RELATORIO; return 'andando'; }
            var base = bases[s.w];
            var campo = todos('input[type=date]')[0];
            if (!campo) return esperar('O campo "Data Base" do relatório não apareceu');
            var gerar = todos('button').filter(function (b) { return /^GERAR RELATORIO/.test(texto(b)); })[0];
            if (!gerar) return esperar('Botão "Gerar Relatório" não encontrado');
            if (s.pedido !== s.i + ':' + s.w) {
                if (campo.value !== base) { preencher(campo, base); if (window.jQuery) try { window.jQuery(campo).trigger('change'); } catch (e) { } }
                clicar(gerar);
                s.pedido = s.i + ':' + s.w; s.esperaRel = 0; pausa = 1;
                log('Pente fino: ' + t.nome.slice(0, 30) + ', semana de ' + brData(base));
                return 'andando';
            }
            var rel = lerRelatorioPente();
            var cabOk = rel && (rel.dias.indexOf(base) >= 0 || norm(document.body.innerText).indexOf(brData(base)) >= 0);
            if (!rel || !cabOk) {
                s.esperaRel = (s.esperaRel || 0) + 1;
                if (s.esperaRel > 8) { t.semanas.push({ base: base, erro: 'O relatório não carregou' }); s.pedido = null; s.w++; }
                else return 'andando';
            } else {
                rel.base = base;
                if (!s.res.amostras && rel.amostras.length) { s.res.amostras = rel.amostras; diagnostico('Pente fino, amostra das células: ' + rel.amostras.join(' || ').slice(0, 1500)); }
                delete rel.amostras;
                t.semanas.push(rel);
                s.w++; s.pedido = null; s.tentativas = 0; esperas = 0;
            }
            if (s.w < bases.length) return 'andando';
            s.w = 0; s.i++;
            location.href = location.origin + URL_RELATORIO;
            return 'andando';
        }
        if (noRelatorio) {
            var itens = todos('a.item');
            if (!itens.length) itens = Array.prototype.slice.call(document.querySelectorAll('a.item'));
            if (!itens.length) return esperar('A lista de turmas do relatório não apareceu (itens na página: 0)');
            if (!s.listou) {
                s.listou = true;
                s.res.turmas = itens.map(function (a) { return { nome: (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim(), semanas: [] }; });
                log('Pente fino: ' + s.res.turmas.length + ' turma(s) no relatório: ' + s.res.turmas.map(function (x) { return x.nome.slice(0, 18); }).join('; '));
            }
            if (s.i >= s.res.turmas.length) return 'feito';
            var alvo = itens.filter(function (a) { return (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim() === s.res.turmas[s.i].nome; })[0];
            if (!alvo) { s.res.turmas[s.i].erro = 'Turma sumiu da lista'; s.i++; return 'andando'; }
            clicar(alvo);
            s.pedido = null;
            return 'andando';
        }
        location.href = location.origin + URL_RELATORIO;
        return 'andando';
    }

    // =====================================================================================
    // MÉDIA LANÇADA (página Controle do EdiProf): Diário de Classe › Fechamento › Lançamento.
    // Mapas de 10/12/2026: /diario-classe__fechamento___lancamento com a.item de cada turma;
    // Detalhes com select "Tipo:" (Conselho Primeiro/Segundo/... Bimestre), um .card_aluno por
    // estudante (.nome_aluno, inputs de número, textarea) e #btnSalvar. Pedido "media" só LÊ;
    // "abrir" com a atividade "__media__" (⧉ do Controle) só navega até lá e para. O robô
    // nunca preenche nem salva nada nesta tela.
    var URL_FECHAMENTO = '/diario-classe__fechamento___lancamento';
    var ORDINAIS_BIM = ['', 'PRIMEIRO', 'SEGUNDO', 'TERCEIRO', 'QUARTO'];
    function rotuloCampo(inp) {
        var l = inp.id ? document.querySelector('label[for="' + inp.id + '"]') : null;
        if (!l) l = rotuloAcima(inp);
        if (!l) { var p = inp.previousElementSibling; while (p && p.tagName !== 'LABEL') p = p.previousElementSibling; l = p; }
        if (!l && inp.parentElement) l = inp.parentElement.querySelector('label');
        return norm(l ? l.textContent : (inp.getAttribute('placeholder') || inp.name || ''));
    }
    // Sem rótulo ligado ao campo (rótulos numa linha e campos na outra): o rótulo logo acima.
    function rotuloAcima(x) {
      var card = x.closest('.card_aluno') || document, ri = x.getBoundingClientRect(), melhor = null, dist = 1e9;
      Array.prototype.forEach.call(card.querySelectorAll('label'), function (l) {
        var rl = l.getBoundingClientRect();
        if (!rl.width || rl.bottom > ri.top + 4 || rl.right < ri.left || rl.left > ri.right) return;
        var d = ri.top - rl.bottom;
        if (d < dist) { dist = d; melhor = l; }
      });
      return melhor;
    }
    // Campo da média no cartão: o rotulado Nota/Média/Conceito; sem rótulo assim, o 1º número.
    // Campos lado a lado (foto de 10/12): "Nota Recuperação" (S/N, desabilitado), "Nota",
    // "Faltas", "Ausências Compensadas"... A média é a "Nota".
    function campoMediaCartao(card) {
        var nums = Array.prototype.slice.call(card.querySelectorAll('input[type=number], input.nota')).filter(function (i) { return !i.disabled && !i.readOnly; });
        if (!nums.length) return null;
        return nums.filter(function (i) { return rotuloCampo(i) === 'NOTA'; })[0]
            || nums.filter(function (i) { var r = rotuloCampo(i); return /NOTA|MEDIA|CONCEITO/.test(r) && !/RECUPERA|FALTA|COMPENS|AULA|AUSENC/.test(r); })[0]
            || nums.filter(function (i) { return !/RECUPERA|FALTA|COMPENS|AULA|AUSENC/.test(rotuloCampo(i)); })[0] || null;
    }
    function passoMedia(j, s) {
        var url = location.pathname.toLowerCase();
        var rot = 'Média ' + j.turma;
        var abrir = j.tipo === 'abrir';
        if (url.indexOf('fechamento___lancamentodetalhes') >= 0) {
            var alerta = todos('.modal.show, .modal.in, .swal2-popup, [role=dialog]').filter(function (m) { return /ALERTA|ATENCAO|AVISO/.test(texto(m)); })[0];
            if (alerta) {
                var okA = Array.prototype.slice.call(alerta.querySelectorAll('button')).filter(visivel).filter(function (b) { return /^(OK|FECHAR|ENTENDI)$/.test(texto(b)); })[0];
                if (!s.logAlerta) { s.logAlerta = true; log(rot + ': a Sala do Futuro mostrou: "' + (alerta.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200) + '"'); }
                if (okA) { clicar(okA); return 'andando'; }
            }
            var sel = todos('select.form-select').filter(function (x) { return /CONSELHO|BIMESTRE/.test(norm(x.innerText || x.textContent)); })[0];
            if (!sel) return esperar('O campo "Tipo" (Conselho do bimestre) não apareceu');
            // Bimestre 5 = 5º conceito: "Conselho Final".
            var final = parseInt(j.bimestre, 10) === 5;
            var ord = ORDINAIS_BIM[parseInt(j.bimestre, 10)] || '';
            var ehOpcao = function (x) { return final ? x.indexOf('FINAL') >= 0 : x.indexOf(ord) >= 0 && x.indexOf('BIMESTRE') >= 0; };
            var opAtual = norm((sel.options[sel.selectedIndex] || {}).text || '');
            if (!ehOpcao(opAtual)) {
                if ((s.trocouTipo || 0) > 3) throw 'Não consegui escolher "' + (final ? 'Conselho Final' : 'Conselho ' + ord.toLowerCase() + ' bimestre') + '" no Fechamento.';
                if (!escolherOpcao(sel, ehOpcao)) throw 'O Fechamento não tem a opção ' + (final ? 'Conselho Final' : 'do ' + j.bimestre + 'º bimestre') + ' (opções: ' + Array.prototype.map.call(sel.options, function (o) { return o.text; }).join('; ').slice(0, 150) + ').';
                s.trocouTipo = (s.trocouTipo || 0) + 1; pausa = 1;
                log(rot + ': tipo = "' + (sel.options[sel.selectedIndex] || {}).text + '"');
                return 'andando';
            }
            var cards = todos('.card_aluno');
            if (!cards.length) cards = Array.prototype.slice.call(document.querySelectorAll('.card_aluno'));
            if (!cards.length) return esperar('Os alunos do Fechamento não apareceram');
            if (abrir) return 'feito';
            var alunos = cards.map(function (c) {
                var inp = campoMediaCartao(c);
                var v = inp ? String(inp.value || '').trim() : '';
                var n = v === '' ? null : parseFloat(v.replace(',', '.'));
                var ativo = !c.querySelector('.tag_aluno') || /ATIVO/.test(texto(c.querySelector('.tag_aluno'))) && !/INATIVO/.test(texto(c.querySelector('.tag_aluno')));
                return { nome: nomeCartao(c), media: isNaN(n) ? null : n, ativo: ativo };
            });
            // Amostra (sem nomes) para calibrar qual campo é a média.
            var c0 = cards[0];
            var amostra = Array.prototype.map.call(c0.querySelectorAll('input, textarea'), function (i) { return (i.tagName === 'TEXTAREA' ? 'texto' : i.type) + '[' + rotuloCampo(i).slice(0, 30) + ']=' + (i.tagName === 'TEXTAREA' ? (i.value ? '…' : '') : i.value); }).join(' | ');
            log(rot + ': ' + alunos.filter(function (a) { return a.media !== null; }).length + ' de ' + alunos.length + ' aluno(s) com média no Fechamento (campos do 1º cartão: ' + amostra.slice(0, 200) + ')');
            if (!s.diagMedia) { s.diagMedia = true; diagnostico(rot + ': Fechamento, campos do 1º cartão: ' + amostra); }
            s.resultado = { alunos: alunos, tipo: (sel.options[sel.selectedIndex] || {}).text || '' };
            return 'feito';
        }
        if (url.indexOf('fechamento___lancamento') >= 0) {
            var achou = acharTurma(j);
            if (achou.ambiguo) throw 'Não sei qual turma do Fechamento é ' + j.turma + ' ' + j.disciplina + ' (opções: ' + achou.opcoes.join('; ') + '). Ajuste o nome da disciplina no EdiProf.';
            if (!achou.el) return esperar('Turma ' + j.turma + ' ' + j.disciplina + ' não encontrada no Fechamento');
            if (s.clicouTurma && (s.esperaTurma || 0) < 4) { s.esperaTurma = (s.esperaTurma || 0) + 1; return 'andando'; }
            s.clicouTurma = true; s.esperaTurma = 0; s.trocouTipo = 0;
            clicar(achou.el); log(rot + ': abriu a turma no Fechamento');
            return 'andando';
        }
        location.href = location.origin + URL_FECHAMENTO;
        return 'andando';
    }

    // Roda um passo do pedido de notas e cuida do fim (concluir) e das falhas.
    function passoPedidoNotas(j, s) {
        var emPausa = (s.pausados || {})[j.id];
        if (s.atual !== 'notas:' + j.id && emPausa) {
            esperas = 0;
            delete s.pausados[j.id];
            s = novoEstado(s, Object.assign({}, emPausa, { atual: 'notas:' + j.id, tentativas: 0, ultimo: 'notas' }));
            log('▶ Continuando o pente fino de onde parou.');
        }
        if (s.atual !== 'notas:' + j.id) { esperas = 0; s = novoEstado(s, { atual: 'notas:' + j.id, tentativas: 0, ultimo: 'notas' }); log(j.tipo === 'pente' ? 'Início: pente fino (' + (j.datas || []).length + ' semana(s))' : 'Início: notas (' + j.tipo + ') ' + j.turma + ' ' + j.disciplina + ' ' + j.bimestre + 'º bim.'); }
        s.tentativas++;
        try {
            if (s.tentativas % 20 === 0) diagnostico('notas: ' + s.tentativas + ' passos sem concluir (fase ' + s.fase + ')');
            if (s.tentativas > LIMITE_TENTATIVAS * 3) throw 'Muitas tentativas sem concluir';
            var ehMedia = j.tipo === 'media' || (j.tipo === 'abrir' && ((j.atividades || [])[0] || {}).nome === '__media__');
            var r = j.tipo === 'pente' ? passoPente(j, s) : ehMedia ? passoMedia(j, s) : passoNotas(j, s);
            if (r === 'atividadeFeita') {
                app('marcarNotas', j.id, s.k, 'lancada');
                log('✅ Notas lançadas: ' + j.turma + ' "' + j.atividades[s.k].nome + '"');
                s = novoEstado(s, { atual: s.atual, tentativas: 0, fase: 'notas' });
                irParaHome();
            } else if (r === 'feito') {
                var res = j.tipo === 'pente' ? { ok: true, pente: s.res } : j.tipo === 'ler' ? { ok: true, tabela: s.resultado } : j.tipo === 'media' ? { ok: true, media: s.resultado }
                    : j.tipo === 'renomear' ? { ok: true, tabela: s.resultado, renomeadas: s.ren.feitas, naoAchadas: s.ren.naoAchadas, jaCertas: s.ren.jaCertas } : { ok: true, soCadastro: !NOTAS_PELO_ROBO };
                app('concluirNotas', j.id, JSON.stringify(res));
                if (j.tipo === 'abrir') { log((j.atividades[0] || {}).nome === '__media__' ? '✅ Fechamento aberto: ' + j.turma + '. Lançar a média é com o professor.' : (j.atividades[0] || {}).nome === '__fechamento__' ? '✅ Notas e Edição aberta para o fechamento: ' + j.turma + '. Calcular Média, arredondar e Salvar Média é com o professor.' : '✅ Tela de notas aberta: ' + j.turma + ' "' + (j.atividades[0] || {}).nome + '". Agora é com o professor.'); clearInterval(timer); limparEstado(); return; }
                log('✅ ' + (j.tipo === 'pente' ? 'Pente fino lido (' + ((s.res || {}).turmas || []).length + ' turma(s))' : j.tipo === 'ler' ? 'Notas lidas' : j.tipo === 'media' ? 'Média do Fechamento lida' : j.tipo === 'renomear' ? 'Nomes conferidos (' + s.ren.feitas.length + ' corrigido(s))' : NOTAS_PELO_ROBO ? 'Notas lançadas' : 'Atividades cadastradas (as notas são digitadas pelo professor)') + ': ' + j.turma + ' ' + j.disciplina);
                s = novoEstado(s);
                irParaHome();
            }
        } catch (erro) {
            diagnostico('erro: ' + erro);
            var jaSalvou = s.salvouCad || s.salvouNotas;
            if (!s.repetiu && !jaSalvou && !sessaoRuim(erro) && String(erro).indexOf('Não sei qual turma') < 0 && String(erro).indexOf('engajamento') < 0) {
                log('↻ notas ' + j.turma + ': ' + erro + ' Recarregando para tentar de novo.');
                s = novoEstado(s, { atual: s.atual, tentativas: 0, repetiu: true });
                salvarEstado(s); esperas = 0; irParaHome();
                return;
            }
            if (sessaoRuim(erro)) { log('❌ notas ' + j.turma + ': ' + erro); encerrarPorSessao(erro); return; }
            app('concluirNotas', j.id, JSON.stringify({ ok: false, erro: String(erro) }));
            log('❌ notas ' + j.turma + ': ' + erro);
            s = novoEstado(s);
        }
        salvarEstado(s);
    }

    function passo() {
        if (pausa > 0) { pausa--; return; }
        if (app('parado')) { log('Parado pela chave de parada.'); clearInterval(timer); return; }
        var tarefas = [];
        try { tarefas = JSON.parse(app('tarefas') || '[]'); } catch (e) { }
        var s = estado();
        // VÁRIOS COMANDOS, UMA SESSÃO SÓ (23/12): o professor pode mandar vários comandos juntos e o
        // robô reveza entre eles. Um trabalho começado vai até o fim (nunca larga um formulário no
        // meio), menos o pente fino, que dá passagem entre uma semana e outra e depois continua
        // de onde parou. Quem vai primeiro:
        //  1) chamada; 2) registro e pedidos de notas (cadastrar, ler...), um de cada vez, na ordem
        //  em que foram pedidos; 3) pente fino.
        var pedidos = [], falhas = s.falhas || {}, atual = String(s.atual || '');
        try { pedidos = JSON.parse(app('notas') || '[]'); } catch (e) { }
        Object.keys(s.pausados || {}).forEach(function (id) { if (!pedidos.some(function (p) { return p.id === id; })) delete s.pausados[id]; });
        var partes = [];
        ['chamada', 'registro'].forEach(function (pp) {
            tarefas.forEach(function (x) { if (!(x.feito || {})[pp] && !falhas[x.id + ':' + pp]) partes.push({ t: x, parte: pp }); });
        });
        var pedidoAtual = pedidos.filter(function (p) { return atual === 'notas:' + p.id; })[0];
        var parteAtual = partes.filter(function (x) { return atual === x.t.id + ':' + x.parte; })[0];
        var curto = pedidos.filter(function (p) { return p.tipo !== 'pente'; })[0];
        var pente = pedidos.filter(function (p) { return p.tipo === 'pente'; })[0];
        if (pedidoAtual && pedidoAtual.tipo === 'pente' && s.listou && !s.pedido && (partes.length || curto)) {
            log('⏸ Pente fino em pausa para atender outro comando; depois continua de onde parou.');
            var guardado = Object.assign({}, s);
            ['falhas', 'pausados', 'ultimo', 'atual'].forEach(function (k) { delete guardado[k]; });
            s = novoEstado(s);
            s.pausados[pedidoAtual.id] = guardado;
            salvarEstado(s); esperas = 0;
            irParaHome();
            return;
        }
        var pedido = null, escolhida = null;
        if (pedidoAtual) pedido = pedidoAtual;
        else if (parteAtual) escolhida = parteAtual;
        else if (partes.length && (partes[0].parte === 'chamada' || !curto || s.ultimo === 'notas')) escolhida = partes[0];
        else pedido = curto || pente;
        if (pedido) { passoPedidoNotas(pedido, s); return; }
        var t = escolhida && escolhida.t, parte = escolhida && escolhida.parte;
        if (!t) {
            var nFalhas = Object.keys(falhas).length;
            app('terminou', nFalhas ? '⚠️ Rodada terminou com ' + nFalhas + ' falha(s). Veja as últimas ações no Perfil do EdiProf.' : '✅ Lançamentos concluídos.');
            clearInterval(timer); limparEstado(); return;
        }
        if (s.atual !== t.id + ':' + parte) { esperas = 0; s = novoEstado(s, { atual: t.id + ':' + parte, tentativas: 0, ultimo: 'aula' }); log('Início: ' + parte + ' ' + t.turma + ' ' + t.data + ' ' + t.inicio); }
        s.tentativas++;
        try {
            if (s.tentativas > LIMITE_TENTATIVAS) throw 'Muitas tentativas sem concluir';
            var r = parte === 'chamada' ? passoChamada(t, s) : passoRegistro(t, s);
            if (r === 'feito') {
                app('concluir', t.id, parte);
                log('✅ ' + (parte === 'chamada' ? 'Chamada lançada' : 'Registro de aula lançado') + ': ' + t.turma + ' ' + t.data + ' ' + t.inicio);
                s = novoEstado(s);
                irParaHome();
            }
        } catch (erro) {
            diagnostico(parte + ' ' + t.turma + ': ' + erro);
            // 1º erro: recarrega (volta ao início do Diário) e refaz a parte do zero. Não refaz
            // o registro depois de já ter clicado em Salvar (poderia duplicar), nem quando a
            // turma é ambígua (recarregar não resolve).
            var podeRepetir = !s.repetiu && !sessaoRuim(erro) && !(parte === 'registro' && s.salvou) && String(erro).indexOf('Não sei qual turma') < 0;
            if (podeRepetir) {
                log('↻ ' + parte + ' ' + t.turma + ' ' + t.inicio + ': ' + erro + ' Recarregando para tentar de novo.');
                s = novoEstado(s, { atual: s.atual, tentativas: 0, repetiu: true });
                salvarEstado(s);
                esperas = 0;
                irParaHome();
                return;
            }
            s.falhas[t.id + ':' + parte] = String(erro);
            app('falhou', t.id, parte, String(erro));
            log('❌ ' + parte + ' ' + t.turma + ' ' + t.inicio + ': ' + erro);
            if (sessaoRuim(erro)) { encerrarPorSessao(erro); return; }
            s = novoEstado(s);
        }
        salvarEstado(s);
    }

    var timer = setInterval(passo, PASSO_MS);
    log('Robô ativo nesta página: ' + location.pathname);
})();
