"""Rotinas do robô na Sala do Futuro (área do professor), via Playwright.

Base: parecer complementar SEI 015.00482917/2026-41-C01 (impresso, 06/12/2026), itens 2.1 e 2.2.
Os seletores das telas de chamada e de fechamento vêm da extensão antiga do ProfSis
(histórico do repositório, jun/2026). Login e endereços das telas ficam no config.json e
podem ser calibrados com a rotina "mapear".

Regras que valem para todas as rotinas:
- toda ação passa por ritmo.passo() (mínimo 3 s, confere o botão de desligar);
- nada é salvo se algum estudante do pedido não for achado na tela (aborta sem salvar);
- o robô só clica em "Salvar"/"Gravar", nunca em "Finalizar" (pode fechar o bimestre);
- da tela só se guarda o NOME do estudante (o número antes do nome é descartado);
- segundo fator ou captcha: para e avisa, nunca tenta contornar.
"""
import json
import os
import re
import time
import unicodedata
from pathlib import Path

BASE_PADRAO = "https://saladofuturoprofessor.educacao.sp.gov.br/"
CARDS = '.grid-listagem > div[class*="card_aluno"], .card_aluno1, .card_aluno'
TEMPO = 30000  # ms para esperar cada tela


def desligado_cb():
    return False  # o robo.py troca por quem confere o botão de desligar


class ErroRotina(Exception):
    pass


class PrecisaProfessor(ErroRotina):
    """Segundo fator, captcha ou algo que só o professor pode resolver."""


def normalizar(s):
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", s).strip().upper()


def nome_do_card(texto):
    # "12 - FULANO DE TAL" -> "FULANO DE TAL" (o número é descartado)
    return re.sub(r"^\d+\s*-\s*", "", normalizar(texto))


class Sessao:
    """Uma única sessão de navegador por execução (sessão única do parecer)."""

    def __init__(self, cfg, ritmo, credencial, pasta, log, notificar=None):
        self.cfg, self.ritmo, self.credencial, self.pasta, self.log = cfg, ritmo, credencial, Path(pasta), log
        self.notificar = notificar or (lambda msg: None)
        self.tela = None
        self.urls = {"inicio": BASE_PADRAO, "chamada": "", "fechamento": ""}
        self.urls.update(cfg.get("urls") or {})
        self.menus = {"chamada": ["Frequência", "Diário de Classe", "Chamada"], "fechamento": ["Fechamento"]}
        self.menus.update(cfg.get("menus") or {})
        self.logado = False
        self.listas = {}  # turma -> [{nome, situacao}] lida na tela da chamada (vai para o EdiProf)

    def __enter__(self):
        from playwright.sync_api import sync_playwright
        self._pw = sync_playwright().start()
        caminho = os.environ.get("ROBO_CHROMIUM")  # só para testes fora da VM
        # login_manual: janela visível, o professor entra (gov.br + "não sou robô") e o robô segue.
        self.manual = bool(self.cfg.get("login_manual"))
        # Máquina sem monitor (VM): tela virtual para o navegador e, no login, a tela remota.
        self.remota = self.manual and os.name != "nt" and not os.environ.get("DISPLAY")
        if self.remota:
            import tela
            self.tela = tela.TelaVirtual().__enter__()
        try:
            self.nav = self._pw.chromium.launch(headless=not self.manual, env=dict(os.environ),  # leva o DISPLAY
                                                **({"executable_path": caminho} if caminho else {}))
        except Exception:
            self._pw.stop()
            if self.tela:
                self.tela.__exit__()
            raise
        # Sem guardar cookies em disco: login a cada execução.
        self.ctx = self.nav.new_context(locale="pt-BR", timezone_id="America/Sao_Paulo",
                                        viewport={"width": 1366, "height": 900})
        self.ctx.set_default_timeout(TEMPO)
        self.p = self.ctx.new_page()
        return self

    def __exit__(self, *exc):
        try:
            self.ctx.close()
            self.nav.close()
        finally:
            self._pw.stop()
            if self.tela:
                self.tela.__exit__()

    # ---------- utilidades ----------

    def captura(self, nome):
        """Print da tela para diagnóstico. Tem nomes de estudantes: apagado em 7 dias."""
        d = self.pasta / "capturas"
        d.mkdir(exist_ok=True)
        arq = d / f"{time.strftime('%Y%m%d-%H%M%S')}-{nome}.png"
        try:
            self.p.screenshot(path=str(arq), full_page=True)
            arq.chmod(0o600)
        except Exception:
            return None
        return arq.name

    def clicar_por_texto(self, textos, seletor="button, input[type=button], input[type=submit], a", obrigatorio=True):
        for el in self.p.locator(seletor).all():
            try:
                if not el.is_visible():
                    continue
                t = normalizar(el.inner_text() or el.get_attribute("value") or "")
            except Exception:
                continue
            if any(normalizar(x) in t for x in textos):
                self.ritmo.passo(f"clicar '{t[:40]}'")
                el.click()
                return True
        if obrigatorio:
            raise ErroRotina(f"Não achei botão/link com: {', '.join(textos)}")
        return False

    def esperar(self):
        try:
            self.p.wait_for_load_state("networkidle", timeout=TEMPO)
        except Exception:
            pass

    # ---------- login ----------

    def entrar_manual(self, minutos=10):
        """Abre a tela de login numa janela e espera o professor entrar. Nada é digitado
        pelo robô e nenhuma senha é guardada; o "não sou robô" é resolvido por ele."""
        self.ritmo.passo("abrir Sala do Futuro para o login do professor")
        self.p.goto(self.urls["inicio"])
        self.p.bring_to_front()
        try:
            self.p.evaluate("""() => { const d = document.createElement('div');
                d.textContent = 'EdiProf: faça o login. O robô continua sozinho depois que você entrar.';
                d.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#2f855a;color:#fff;font:bold 15px sans-serif;padding:8px;text-align:center';
                document.body.appendChild(d); }""")
        except Exception:
            pass
        dominio = re.sub(r"^https?://([^/]+).*", r"\1", self.urls["inicio"])
        visor = None
        if self.remota:
            import tela
            visor = tela.Visualizador(self.pasta, self.notificar, self.log,
                                      tunel=self.cfg.get("tunel", True)).__enter__()
        try:
            self._esperar_login(dominio, minutos)
        finally:
            if visor:
                visor.fechar(entrou=self.logado)

    def pede_login(self):
        """True se a Sala do Futuro está pedindo login (sessão caiu ou nunca entrou)."""
        try:
            url = self.p.url or ""
            senha = self.p.locator("input[type=password]").first.is_visible()
        except Exception:
            return True
        dominio = re.sub(r"^https?://([^/]+).*", r"\1", self.urls["inicio"])
        return senha or "gov.br" in url or "login" in url.lower() or dominio not in url

    def ainda_logado(self):
        """Confere, com uma única abertura da página inicial, se a sessão continua valendo."""
        if not self.logado:
            return False
        self.ritmo.passo("conferir se a sessão continua aberta")
        try:
            self.p.goto(self.urls["inicio"])
            self.esperar()
        except Exception:
            pass
        if self.pede_login():
            self.logado = False
            self.log("sessao_caiu")
        return self.logado

    def tela_manual(self, parar, minutos=60, ao_entrar=None):
        """Conectar: mostra ao professor a tela do navegador da VM (como um TeamViewer). Se
        ainda não entrou, abre a Sala do Futuro para o login. O robô não clica nem digita; só
        espera ele fechar a tela. O navegador continua aberto (e logado) depois."""
        import tela
        if not self.logado:
            self.p.goto(self.urls["inicio"])
        dominio = re.sub(r"^https?://([^/]+).*", r"\1", self.urls["inicio"])
        visor = tela.Visualizador(self.pasta, self.notificar, self.log,
                                  tunel=self.cfg.get("tunel", True)).__enter__()
        self.log("tela_aberta", logado=self.logado)
        if self.logado and ao_entrar:
            ao_entrar()
        fim = time.time() + minutos * 60
        viu_login = False
        try:
            while time.time() < fim and not parar.is_set() and not desligado_cb():
                if not self.logado:
                    try:
                        senha_visivel = self.p.locator("input[type=password]").first.is_visible()
                        url = self.p.url
                    except Exception:
                        senha_visivel, url = True, ""
                    viu_login = viu_login or senha_visivel or "gov.br" in url
                    if viu_login and not senha_visivel and dominio in url and "login" not in url.lower():
                        self.logado = True
                        self.log("login_ok", modo="tela")
                        if ao_entrar:
                            ao_entrar()
                parar.wait(2)
        finally:
            self.log("tela_fechada", motivo="fechada" if parar.is_set() else "tempo", logado=self.logado)
            # O EdiProf (site e app) fecha a tela quando vê esta mensagem.
            self.notificar("EdiProf: sessão encerrada.")
            visor.fechar()
        return self.logado

    def finalizar(self):
        """Finaliza a chamada/registro da aula depois de salvar (pedido do professor).
        Aceita a caixa de confirmação do navegador e o "Sim/Confirmar" de janelas da página."""
        self.p.once("dialog", lambda d: d.accept())
        if not self.clicar_por_texto(["Finalizar"], obrigatorio=False):
            self.log("finalizar_sem_botao", print=self.captura("sem-finalizar"))
            return False
        self.esperar()
        self.clicar_por_texto(["Sim", "Confirmar", "OK"], seletor=".modal button, .swal2-confirm, [role=dialog] button",
                              obrigatorio=False)
        self.esperar()
        return True

    def anotar_lista(self, turma, cards):
        """Guarda nome e situação de cada estudante da turma, como a SED mostra (sem RA,
        nascimento ou e-mail: só o que o EdiProf precisa para manter a lista em dia)."""
        alunos = []
        for nome, card in cards.items():
            try:
                bruto = normalizar(card.inner_text())
            except Exception:
                bruto = ""
            situacao = bruto.replace(nome, " ")
            situacao = re.sub(r"\b\d+\b|[-–:|]", " ", situacao)
            try:  # nome como a SED escreve (com acento), sem o número da chamada
                exibido = re.sub(r"^\d+\s*-\s*", "", " ".join(card.locator(".nome_aluno").first.inner_text().split()))
            except Exception:
                exibido = ""
            alunos.append({"nome": exibido or nome, "situacao": re.sub(r"\s+", " ", situacao).strip()[:40]})
        self.listas[turma] = alunos

    def _esperar_login(self, dominio, minutos):
        fim = time.time() + minutos * 60
        viu_login = False
        while time.time() < fim:
            if desligado_cb():
                raise ErroRotina("Desligado durante o login.")
            try:
                senha_visivel = self.p.locator("input[type=password]").first.is_visible()
                url = self.p.url
            except Exception:
                senha_visivel, url = True, ""
            viu_login = viu_login or senha_visivel or "gov.br" in url
            if viu_login and not senha_visivel and dominio in url and "login" not in url.lower():
                self.logado = True
                self.log("login_ok", modo="manual")
                return
            time.sleep(2)
        raise PrecisaProfessor(f"Login não concluído em {minutos} minutos.")

    def entrar(self):
        if self.logado:
            return
        if self.manual:
            return self.entrar_manual()
        if not self.credencial:
            raise PrecisaProfessor("Usuário e senha da SED não cadastrados (sudo robo senha).")
        usuario, senha = self.credencial
        self.ritmo.passo("abrir Sala do Futuro")
        self.p.goto(self.urls["inicio"])
        self.esperar()
        campo_senha = self.p.locator("input[type=password]").first
        if not campo_senha.is_visible():
            # Página inicial com botão de acesso antes do formulário.
            self.clicar_por_texto(["Entrar", "Acessar", "Login"], obrigatorio=False)
            self.esperar()
            campo_senha = self.p.locator("input[type=password]").first
        if not campo_senha.is_visible():
            raise ErroRotina(f"Não achei o formulário de login (print: {self.captura('login')}). Use 'robo mapear'.")
        campo_usuario = self.p.locator(
            "input:visible:not([type=password]):not([type=hidden]):not([type=checkbox]):not([type=radio])").first
        self.ritmo.passo("preencher usuário")
        campo_usuario.fill(usuario)
        self.ritmo.passo("preencher senha")
        campo_senha.fill(senha)
        self.ritmo.passo("enviar login")
        campo_senha.press("Enter")
        self.esperar()
        html = normalizar(self.p.content()[:200000])
        if self.p.locator("iframe[src*=recaptcha], iframe[src*=hcaptcha], .g-recaptcha").count():
            raise PrecisaProfessor(f"A SED pediu captcha. O robô não contorna (print: {self.captura('captcha')}).")
        if any(x in html for x in ("CODIGO DE VERIFICACAO", "AUTENTICACAO EM DOIS", "SEGUNDO FATOR", "TOKEN DE ACESSO")):
            raise PrecisaProfessor(f"A SED pediu segundo fator. O robô para aqui (print: {self.captura('2fa')}).")
        if self.p.locator("input[type=password]").first.is_visible():
            raise ErroRotina(f"Login não passou: usuário/senha ou tela diferente (print: {self.captura('login-falhou')}).")
        self.logado = True
        self.log("login_ok")

    # ---------- navegação ----------

    def ir(self, tela):
        self.entrar()
        url = self.urls.get(tela)
        if url:
            self.ritmo.passo(f"abrir tela {tela}")
            self.p.goto(url)
        else:
            self.clicar_por_texto(self.menus[tela], seletor="a, button, [role=menuitem], li")
        self.esperar()

    def escolher_turma(self, turma):
        alvo = normalizar(turma)
        sel = self.p.locator("select#filtroTurma, select[name*=turma], select[name*=Turma]").first
        if sel.count() and sel.is_visible():
            opcoes = sel.locator("option").all()
            for op in opcoes:
                if alvo in normalizar(op.text_content()):
                    self.ritmo.passo(f"escolher turma {turma}")
                    sel.select_option(value=op.get_attribute("value"))
                    break
            else:
                raise ErroRotina(f"Turma '{turma}' não está na lista da SED.")
        else:
            rotulo = self.p.locator(".form-label-dropdown", has_text="Turma").first
            if not rotulo.count():
                raise ErroRotina(f"Não achei o filtro de turma (print: {self.captura('turma')}).")
            entrada = rotulo.locator("xpath=..").locator("input").first
            self.ritmo.passo("abrir lista de turmas")
            entrada.click()
            itens = [li for li in self.p.locator(".custom-dropdown li").all() if alvo in normalizar(li.inner_text())]
            if not itens:
                raise ErroRotina(f"Turma '{turma}' não está na lista da SED.")
            self.ritmo.passo(f"escolher turma {turma}")
            itens[0].click()
        self.clicar_por_texto(["Buscar", "Pesquisar"])
        self.esperar()

    def escolher_data(self, data_iso):
        ano, mes, dia = (int(x) for x in data_iso.split("-"))
        mes0 = mes - 1
        for seletor, valor in ((".ui-datepicker-month", mes0), (".ui-datepicker-year", ano)):
            s = self.p.locator(seletor).first
            if s.count() and s.input_value() != str(valor):
                self.ritmo.passo(f"calendário {seletor} = {valor}")
                s.select_option(value=str(valor))
        cel = self.p.locator(f'td[data-handler="selectDay"][data-month="{mes0}"][data-year="{ano}"] a.ui-state-default',
                             has_text=re.compile(rf"^\s*{dia}\s*$")).first
        if not cel.count():
            raise ErroRotina(f"Dia {data_iso} não aparece no calendário (sem aula nesse dia?).")
        self.ritmo.passo(f"escolher dia {data_iso}")
        cel.click()
        self.esperar()

    def escolher_aulas(self, aulas):
        """aulas: textos das aulas (ex.: '1ª aula'). Vazio = deixa o que a SED já marcou."""
        if not aulas:
            return
        botao = self.p.locator(".multi-select-button").first
        if not botao.count():
            raise ErroRotina("Não achei o seletor de aulas.")
        self.ritmo.passo("abrir lista de aulas")
        botao.click()
        alvos = [normalizar(a) for a in aulas]
        achadas = 0
        for item in self.p.locator(".multi-select-menuitem").all():
            chk = item.locator("input[type=checkbox]").first
            quer = any(a in normalizar(item.inner_text()) for a in alvos)
            achadas += quer
            if chk.is_checked() != quer:
                self.ritmo.passo(f"aula {normalizar(item.inner_text())[:30]} = {quer}")
                chk.click()
        self.ritmo.passo("fechar lista de aulas")
        botao.click()
        if achadas < len(alvos):
            raise ErroRotina(f"Só achei {achadas} de {len(alvos)} aulas pedidas.")

    def cards(self, espera=TEMPO):
        self.p.locator(CARDS).first.wait_for(state="visible", timeout=espera)
        out = {}
        for c in self.p.locator(CARDS).all():
            n = c.locator(".nome_aluno").first
            if n.count():
                out[nome_do_card(n.inner_text())] = c
        return out

    def salvar(self):
        # Só Salvar/Gravar. Finalizar é separado (finalizar()) e só a chamada usa.
        self.clicar_por_texto(["Salvar", "Gravar"])
        self.esperar()


# ---------- rotinas ----------

def frequencia(s, pedido):
    """Escrita. pedido: turma; itens: [{data, turma?, aulas?, faltas: [nomes], conteudo?}]
    (a turma do item, quando existe, vale no lugar da do pedido: é o que vem do sincronizar)."""
    feitos, pulados = [], []
    for item in pedido["itens"]:
        turma = item.get("turma") or pedido["turma"]
        s.ir("chamada")
        s.escolher_turma(turma)
        s.escolher_data(item["data"])
        s.escolher_aulas(item.get("aulas"))
        cards = s.cards()
        s.anotar_lista(turma, cards)
        faltas = {normalizar(n) for n in item.get("faltas", [])}
        sumidos = sorted(faltas - set(cards))
        if sumidos:  # aluno com falta no EdiProf que a SED não mostra: não salva este dia
            s.log("frequencia_pulada", turma=turma, data=item["data"], motivo="estudante não está na SED")
            pulados.append(f"{turma} {item['data']}: não achei na SED {', '.join(sumidos)}")
            continue
        for nome, card in cards.items():
            chk = card.locator('.falta_presenca_container input[type="checkbox"], input[type="checkbox"]').first
            presente = nome not in faltas
            if chk.is_checked() != presente:
                s.ritmo.passo(f"{'presença' if presente else 'falta'}: {nome}")
                chk.click()
        if item.get("conteudo"):
            txt = s.p.locator('textarea[name="o.Descricao"], textarea#conteudoAula, textarea.form-control, textarea').first
            s.ritmo.passo("preencher conteúdo da aula")
            txt.fill(item["conteudo"])
        s.salvar()
        finalizou = s.finalizar()
        s.log("frequencia_salva", turma=turma, data=item["data"], faltas=len(faltas), estudantes=len(cards),
              finalizada=finalizou)
        feitos.append(f"{turma} {item['data']}" + ("" if finalizou else " (salva, sem botão Finalizar)"))
    return {"dias": feitos, "pulados": pulados}


def notas(s, pedido):
    """Escrita (tela de fechamento). itens: [{nome, nota, faltas, compensadas, justificativa?}]"""
    s.ir("fechamento")
    s.escolher_turma(pedido["turma"])
    if not s.p.locator(".boxAulasPlanejadasRealizadas").count():
        raise ErroRotina(f"Não estou na tela de fechamento (print: {s.captura('fechamento')}).")
    cards = s.cards()
    sumidos = sorted({normalizar(x["nome"]) for x in pedido["itens"]} - set(cards))
    if sumidos:
        raise ErroRotina(f"Não achei na SED: {', '.join(sumidos)}. Nada foi salvo.")
    for x in pedido["itens"]:
        card = cards[normalizar(x["nome"])]
        campos = card.locator('input[type="number"]').all()
        if len(campos) < 4:
            raise ErroRotina(f"Campos de nota/faltas não encontrados para {x['nome']}. Nada foi salvo.")
        for i, chave in ((1, "nota"), (2, "faltas"), (3, "compensadas")):
            if x.get(chave, "") != "":
                s.ritmo.passo(f"{chave} de {normalizar(x['nome'])}")
                campos[i].fill(str(x[chave]))
        if x.get("justificativa"):
            s.ritmo.passo(f"justificativa de {normalizar(x['nome'])}")
            card.locator("textarea.form-control").first.fill(x["justificativa"])
    s.salvar()
    s.log("notas_salvas", turma=pedido["turma"], estudantes=len(pedido["itens"]))
    return {"estudantes": len(pedido["itens"])}


def lista_estudantes(s, pedido):
    """Leitura. itens: [{turma}]. Guarda só nomes (sem RA/número, nascimento, e-mail)."""
    saida = {}
    for item in pedido["itens"]:
        s.ir("chamada")
        s.escolher_turma(item["turma"])
        try:
            nomes = s.cards(espera=8000)
        except Exception:
            # Em algumas telas a lista só aparece depois de escolher um dia: usa o primeiro.
            dia = s.p.locator('td[data-handler="selectDay"] a.ui-state-default').first
            if not dia.count():
                raise ErroRotina(f"Lista de estudantes não apareceu (print: {s.captura('lista')}).")
            s.ritmo.passo("escolher primeiro dia do calendário")
            dia.click()
            s.esperar()
            nomes = s.cards()
        saida[item["turma"]] = sorted(nomes)
    arq = s.pasta / "saidas" / f"estudantes-{time.strftime('%Y%m%d-%H%M%S')}.json"
    arq.parent.mkdir(exist_ok=True)
    arq.write_text(json.dumps(saida, ensure_ascii=False, indent=1), encoding="utf-8")
    arq.chmod(0o600)
    return {"arquivo": arq.name, "turmas": {k: len(v) for k, v in saida.items()}}


def conferencia(s, pedido):
    """Leitura. Mesmo formato da frequência: compara o que está na SED com o esperado."""
    divergencias = []
    for item in pedido["itens"]:
        s.ir("chamada")
        s.escolher_turma(pedido["turma"])
        s.escolher_data(item["data"])
        try:
            cards = s.cards()
        except Exception as e:  # lista não carregou: não arrisca dizer que já está lançada
            s.log("sincronizar_lista_nao_carregou", turma=item["turma"], data=item["data"], erro=str(e)[:200])
            faltam.append(item)
            continue
        faltas = {normalizar(n) for n in item.get("faltas", [])}
        for nome, card in cards.items():
            presente = card.locator('input[type="checkbox"]').first.is_checked()
            if presente == (nome in faltas):
                divergencias.append({"data": item["data"], "estudante": nome,
                                     "sed": "presente" if presente else "falta",
                                     "esperado": "falta" if nome in faltas else "presente"})
        for nome in faltas - set(cards):
            divergencias.append({"data": item["data"], "estudante": nome, "sed": "não está na lista"})
    s.log("conferencia", turma=pedido["turma"], divergencias=len(divergencias))
    return {"divergencias": divergencias}


def conectar(s, pedido):
    """Leitura. Só testa a conexão: abre a Sala do Futuro, espera o login do professor
    e guarda um mapa da página inicial (sem nomes de estudantes) para calibrar as rotinas."""
    s.entrar()
    s.esperar()
    titulo = (s.p.title() or "").strip()[:80]
    try:
        mapa = mapear(s, {"itens": [{}]})["mapas"][0]["mapa"]
    except Exception as e:
        s.log("conectar_mapa_falhou", erro=str(e)[:200])
        mapa = None
    s.log("conectar", titulo=titulo, mapa=mapa)
    return {"conectado": True, "titulo": titulo, "mapa": mapa}


def mapear(s, pedido):
    """Leitura, para calibrar: entra, abre a tela e lista campos, botões e links visíveis."""
    resultado = []
    for item in pedido["itens"]:
        s.entrar()
        if item.get("url"):
            s.ritmo.passo(f"abrir {item['url']}")
            s.p.goto(item["url"])
            s.esperar()
        elementos = s.p.evaluate("""() => Array.from(document.querySelectorAll(
              'a, button, input, select, textarea, [role=menuitem], .multi-select-button, .card_aluno, .card_aluno1'))
            .filter(e => e.offsetParent !== null).slice(0, 400).map(e => ({
              tag: e.tagName.toLowerCase(), id: e.id || '', name: e.getAttribute('name') || '',
              type: e.getAttribute('type') || '', classe: (e.className || '').toString().slice(0, 80),
              texto: (e.innerText || e.value || '').trim().slice(0, 60), href: e.getAttribute('href') || ''}))""")
        # Não guarda nomes de estudantes: tira o texto dos cards.
        for e in elementos:
            if "card_aluno" in e["classe"]:
                e["texto"] = "(estudante)"
        nome = f"mapa-{time.strftime('%Y%m%d-%H%M%S')}"
        d = s.pasta / "mapas"
        d.mkdir(exist_ok=True)
        (d / f"{nome}.json").write_text(json.dumps({"url": s.p.url, "elementos": elementos}, ensure_ascii=False, indent=1), encoding="utf-8")
        resultado.append({"url": s.p.url, "mapa": f"{nome}.json", "print": s.captura(nome)})
    return {"mapas": resultado}


def sincronizar(s, pedido):
    """Leitura. Confere, aula a aula, se a chamada e o conteúdo do EdiProf já estão na SED.
    itens: [{turma, data, faltas, conteudo}]. Não lança nada: devolve o que falta, e o robo.py
    transforma isso num pedido de frequência que só sai depois da confirmação do professor."""
    faltam, sem_aula, ok = [], [], 0
    for item in pedido["itens"]:
        s.ir("chamada")
        s.escolher_turma(item["turma"])
        try:
            s.escolher_data(item["data"])
        except ErroRotina:
            sem_aula.append({"turma": item["turma"], "data": item["data"]})
            continue
        try:
            cards = s.cards()
        except Exception as e:  # lista não carregou: não arrisca dizer que já está lançada
            s.log("sincronizar_lista_nao_carregou", turma=item["turma"], data=item["data"], erro=str(e)[:200])
            faltam.append(item)
            continue
        s.anotar_lista(item["turma"], cards)
        faltas = {normalizar(n) for n in item.get("faltas", [])}
        diferente = bool(faltas - set(cards))
        for nome, card in cards.items():
            presente = card.locator('.falta_presenca_container input[type="checkbox"], input[type="checkbox"]').first.is_checked()
            if presente == (nome in faltas):
                diferente = True
                break
        if item.get("conteudo"):
            txt = s.p.locator('textarea[name="o.Descricao"], textarea#conteudoAula, textarea.form-control, textarea').first
            if txt.count() and not txt.input_value().strip():
                diferente = True
        if diferente:
            faltam.append(item)
        else:
            ok += 1
    s.log("sincronizar", conferidas=len(pedido["itens"]), faltam=len(faltam), sem_aula=len(sem_aula))
    return {"faltam": faltam, "sem_aula": sem_aula, "ja_lancadas": ok}


ROTINAS = {
    "conectar": conectar,
    "sincronizar": sincronizar,
    "frequencia": frequencia,          # inclui o registro do conteúdo da aula
    "notas": notas,                    # fechamento do bimestre (nota, faltas, compensadas)
    "lista_estudantes": lista_estudantes,
    "conferencia": conferencia,
    "mapear": mapear,
}
ESCRITA = {"frequencia", "notas"}
