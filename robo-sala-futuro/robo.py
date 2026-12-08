#!/usr/bin/env python3
"""Robô do EdiProf para a Sala do Futuro / SED — estrutura e salvaguardas.

Ativado com base no parecer complementar SEI 015.00482917/2026-41-C01 (COEGD/SEDUC,
06/12/2026), apresentado pelo professor em versão impressa. Rotinas na SED: sed.py.
Salvaguardas:

- fila de lançamentos com PRÉVIA e CONFIRMAÇÃO expressa do professor (nada sem confirmar,
  e o conteúdo não pode mudar depois de confirmado);
- sessão única (trava de arquivo), no mínimo 3 s entre ações, só na janela de horário;
- botão de desligar (arquivo DESLIGADO), conferido antes e durante cada execução;
- log de auditoria em JSON Lines por mês, guardado por 12 meses;
- senha lida só da credencial cifrada do systemd (nunca do disco em texto puro);
- lembretes de prazo no celular (ntfy), que não tocam a SEDUC.

Uso (na máquina, pelo atalho `robo`):
  robo status | fila | previa ID | confirmar ID | recusar ID
  robo enfileirar arquivo.json | mapear [URL] | desligar | ligar | lembretes | executar
"""
import datetime as dt
import hashlib
import json
import os
import sys
import time
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sed  # noqa: E402  (só carrega o Playwright quando abre a sessão)

WINDOWS = os.name == "nt"
PASTA = Path(os.environ.get("ROBO_PASTA") or (
    Path(os.environ.get("LOCALAPPDATA", "~")).expanduser() / "EdiProfRobo" if WINDOWS else "/opt/ediprof-robo"))
SENHA_WINDOWS = PASTA / "sed-login.dpapi"  # cifrada pelo Windows (DPAPI), só o seu usuário abre
FILA = PASTA / "fila"
ESTADOS = ("pendentes", "confirmados", "feitos", "falhas", "recusados")
LOGS = PASTA / "logs"
DESLIGADO = PASTA / "DESLIGADO"
CONFIG = PASTA / "config.json"
PRAZOS = PASTA / "prazos.txt"
INTERVALO_MINIMO = 3.0  # segundos entre ações: piso do parecer, a config não desce disso
RETENCAO_MESES = 12
FUSO = dt.timezone(dt.timedelta(hours=-3))  # São Paulo (sem horário de verão)

PADRAO = {
    "janela": "19:00-23:00",       # horários de menor demanda
    "intervalo_segundos": 3,
    "max_execucoes_por_dia": 4,
    "ntfy_topico": "",              # ex.: ediprof-rafa-8f3k2 (inventado, difícil de adivinhar)
    "ntfy_servidor": "https://ntfy.sh",
    "avisar_dias_antes": [7, 2, 0],
    "urls": {"inicio": sed.BASE_PADRAO, "chamada": "", "fechamento": ""},
    # Contas do EdiProf do próprio professor. Pedido com outro uid é recusado (uso pessoal).
    "uids_permitidos": [],
    # true: o robô abre a tela de login numa janela e você entra (gov.br + "não sou robô");
    # nenhuma senha fica guardada. Só funciona com você na frente do computador.
    "login_manual": False,
}


# ---------- básicos ----------

def agora():
    return dt.datetime.now(FUSO)


def config():
    c = dict(PADRAO)
    if CONFIG.exists():
        c.update(json.loads(CONFIG.read_text(encoding="utf-8")))
    c["intervalo_segundos"] = max(float(c["intervalo_segundos"]), INTERVALO_MINIMO)
    return c


def preparar_pastas():
    for e in ESTADOS:
        (FILA / e).mkdir(parents=True, exist_ok=True)
    LOGS.mkdir(parents=True, exist_ok=True)


def log(evento, **dados):
    """Auditoria: uma linha JSON por evento, um arquivo por mês. Nunca grava senha."""
    dados.pop("senha", None)
    linha = {"quando": agora().isoformat(timespec="seconds"), "evento": evento, **dados}
    with open(LOGS / f"{agora():%Y-%m}.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(linha, ensure_ascii=False) + "\n")


def limpar_logs_antigos():
    hoje = agora()
    limite = hoje.year * 12 + hoje.month - 1 - RETENCAO_MESES
    for arq in LOGS.glob("*.jsonl"):
        try:
            a, m = map(int, arq.stem.split("-"))
        except ValueError:
            continue
        if a * 12 + m - 1 < limite:
            arq.unlink()
            log("log_apagado", arquivo=arq.name, motivo="passou de 12 meses")


def limpar_capturas(dias=7):
    pasta = PASTA / "capturas"
    if pasta.exists():
        for arq in pasta.glob("*.png"):
            if time.time() - arq.stat().st_mtime > dias * 86400:
                arq.unlink()


def notificar(msg):
    c = config()
    if not c["ntfy_topico"]:
        return
    try:
        req = urllib.request.Request(f"{c['ntfy_servidor'].rstrip('/')}/{c['ntfy_topico']}",
                                     data=msg.encode(), headers={"Title": "EdiProf - robô"})
        urllib.request.urlopen(req, timeout=20).read()
    except Exception:
        pass


def desligado():
    return DESLIGADO.exists()


def na_janela(c, quando=None):
    quando = quando or agora()
    ini, fim = c["janela"].split("-")
    h = quando.strftime("%H:%M")
    return ini <= h < fim if ini <= fim else (h >= ini or h < fim)


def execucoes_hoje():
    arq = LOGS / f"{agora():%Y-%m}.jsonl"
    if not arq.exists():
        return 0
    hoje = agora().date().isoformat()
    n = 0
    for linha in arq.read_text(encoding="utf-8").splitlines():
        try:
            e = json.loads(linha)
        except ValueError:
            continue
        if e.get("evento") == "execucao_inicio" and e["quando"].startswith(hoje):
            n += 1
    return n


class Ritmo:
    """Garante o intervalo mínimo entre ações e confere o botão de desligar a cada passo."""

    def __init__(self, segundos):
        self.segundos = max(segundos, INTERVALO_MINIMO)
        self.ultima = 0.0

    def passo(self, descricao):
        if desligado():
            raise Desligado()
        espera = self.ultima + self.segundos - time.monotonic()
        if espera > 0:
            time.sleep(espera)
        self.ultima = time.monotonic()
        log("acao", descricao=descricao)


class Desligado(Exception):
    pass


def _dpapi(dados, cifrar):
    """Cifra/decifra com a DPAPI do Windows, presa ao usuário do Windows."""
    import ctypes
    from ctypes import wintypes

    class BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]
    buf = ctypes.create_string_buffer(dados, len(dados))
    entrada, saida = BLOB(len(dados), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), BLOB()
    crypt32 = ctypes.windll.crypt32
    f = crypt32.CryptProtectData if cifrar else crypt32.CryptUnprotectData
    if not f(ctypes.byref(entrada), None, None, None, None, 0x1, ctypes.byref(saida)):
        raise OSError("DPAPI falhou")
    try:
        return ctypes.string_at(saida.pbData, saida.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(saida.pbData)


def cadastrar_senha_windows():
    import getpass
    usuario = input("Usuário da SED: ").strip()
    senha = getpass.getpass("Senha da SED (não aparece): ")
    SENHA_WINDOWS.write_bytes(_dpapi(f"{usuario}\n{senha}".encode(), True))
    log("senha_cadastrada")
    print(f"Guardada cifrada pelo Windows em {SENHA_WINDOWS} (só o seu usuário do Windows abre).")


def credencial_cadastrada():
    if WINDOWS:
        return SENHA_WINDOWS.exists()
    return Path("/etc/ediprof-robo/sed-login.enc").exists() or Path("/etc/ediprof-robo/sed-login.cred").exists()


def senha_sed():
    """Usuário e senha da SED. Linux: credencial cifrada que o systemd entrega ao serviço.
    Windows: arquivo cifrado pela DPAPI do usuário. Nunca em texto puro no disco."""
    if WINDOWS:
        if not SENHA_WINDOWS.exists():
            return None
        texto = _dpapi(SENHA_WINDOWS.read_bytes(), False).decode()
        usuario, _, senha = texto.partition("\n")
        return (usuario.strip(), senha.strip()) if senha else None
    cred_openssl = os.environ.get("ROBO_CRED_OPENSSL")
    if cred_openssl:  # Ubuntu 22.04: AES-256 com a chave da máquina
        import subprocess
        enc = Path(cred_openssl) / "sed-login.enc"
        if not enc.exists():
            return None
        texto = subprocess.run(["openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-in", str(enc),
                                "-pass", f"file:{Path(cred_openssl) / 'chave'}"],
                               check=True, capture_output=True).stdout.decode()
        usuario, _, senha = texto.partition("\n")
        return (usuario.strip(), senha.strip()) if senha else None
    pasta = os.environ.get("CREDENTIALS_DIRECTORY")
    if not pasta or not (Path(pasta) / "sed-login").exists():
        return None
    texto = (Path(pasta) / "sed-login").read_text(encoding="utf-8").strip()
    if "\n" not in texto:
        return None
    usuario, senha = texto.split("\n", 1)
    return usuario.strip(), senha.strip()


# ---------- fila ----------

def hash_itens(item):
    return hashlib.sha256(json.dumps(item["itens"], sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def achar(id_):
    for e in ESTADOS:
        p = FILA / e / f"{id_}.json"
        if p.exists():
            return e, p
    return None, None


class PedidoRecusado(Exception):
    pass


def enfileirar(arquivo):
    try:
        return enfileirar_dados(json.loads(Path(arquivo).read_text(encoding="utf-8")))
    except PedidoRecusado as e:
        sys.exit(str(e))


def enfileirar_dados(pedido):
    if pedido.get("rotina") not in ROTINAS:
        raise PedidoRecusado(f"Rotina desconhecida: {pedido.get('rotina')}. Conhecidas: {', '.join(ROTINAS)}")
    if pedido.get("uid") and str(pedido["uid"]) not in [str(x) for x in config()["uids_permitidos"]]:
        log("recusado_uid", uid=str(pedido["uid"]))
        raise PedidoRecusado(f"Pedido da conta {pedido['uid']} recusado: ela não está em uids_permitidos (config.json).")
    if not isinstance(pedido.get("itens"), list) or not pedido["itens"]:
        raise PedidoRecusado("O pedido precisa de uma lista 'itens' não vazia.")
    id_ = agora().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4]
    pedido.update(id=id_, criado=agora().isoformat(timespec="seconds"))
    if pedido["rotina"] not in ESCRITA:
        # Consulta (leitura): o parecer exige confirmação só para escrita.
        pedido.update(confirmado="leitura", hash_confirmado=hash_itens(pedido))
        (FILA / "confirmados" / f"{id_}.json").write_text(json.dumps(pedido, ensure_ascii=False, indent=1), encoding="utf-8")
        log("enfileirado", id=id_, rotina=pedido["rotina"], turma=pedido.get("turma"), qtd=len(pedido["itens"]), leitura=True)
        print(f"Consulta na fila: {id_}. Roda na próxima execução (janela {config()['janela']}).")
        return id_
    (FILA / "pendentes" / f"{id_}.json").write_text(json.dumps(pedido, ensure_ascii=False, indent=1), encoding="utf-8")
    log("enfileirado", id=id_, rotina=pedido["rotina"], turma=pedido.get("turma"), qtd=len(pedido["itens"]))
    print(f"Na fila: {id_}. Veja com 'robo previa {id_}' e confirme com 'robo confirmar {id_}'.")
    return id_


def previa_texto(p):
    item = json.loads(p.read_text(encoding="utf-8"))
    linhas = [f"Pedido {item['id']} — rotina: {item['rotina']} — turma: {item.get('turma', '?')}",
              f"Descrição: {item.get('descricao', '')}", ""]
    for i, x in enumerate(item["itens"], 1):
        linhas.append(f"{i:3}. " + "  ".join(f"{k}: {v}" for k, v in x.items()))
    return item, "\n".join(linhas)


def confirmar(id_):
    estado, p = achar(id_)
    if estado != "pendentes":
        sys.exit(f"{id_} não está pendente (está em: {estado}).")
    item, texto = previa_texto(p)
    print(texto)
    print("\nConfira tudo acima. Para lançar exatamente isto, digite o código do pedido:")
    if input("> ").strip() != id_:
        sys.exit("Não confirmado.")
    item.update(confirmado=agora().isoformat(timespec="seconds"), hash_confirmado=hash_itens(item))
    (FILA / "confirmados" / p.name).write_text(json.dumps(item, ensure_ascii=False, indent=1), encoding="utf-8")
    p.unlink()
    log("confirmado", id=id_, hash=item["hash_confirmado"])
    print("Confirmado. Será lançado na próxima execução dentro da janela de horário.")


def recusar(id_):
    estado, p = achar(id_)
    if estado not in ("pendentes", "confirmados"):
        sys.exit(f"{id_} não pode ser recusado (está em: {estado}).")
    p.rename(FILA / "recusados" / p.name)
    log("recusado", id=id_)
    print("Recusado.")


# ---------- rotinas ----------

class _SemSessao:
    def __init__(self, ritmo):
        self.ritmo = ritmo


def rotina_teste(s, pedido):
    """Ensaio: percorre os itens no ritmo certo sem acessar nenhum site."""
    for x in pedido["itens"]:
        s.ritmo.passo(f"ensaio: {x}")
    return {"itens": len(pedido["itens"])}


ROTINAS = {"teste": rotina_teste, **sed.ROTINAS}
sed.desligado_cb = lambda: desligado()
ESCRITA = set(sed.ESCRITA)


def executar(sessao_externa=None):
    """Roda os pedidos confirmados. A trava é solta no fim, mesmo no serviço que não sai.
    Com sessao_externa (o navegador de plantão do serviço), usa ela e não a fecha."""
    travas = []
    try:
        return _executar(travas, sessao_externa)
    finally:
        for t in travas:
            t.close()


def _executar(travas, sessao_externa=None):
    c = config()
    if desligado():
        log("execucao_bloqueada", motivo="desligado")
        print("Robô desligado. Use 'robo ligar'.")
        return "o robô está desligado (kill switch)"
    if not na_janela(c):
        log("execucao_bloqueada", motivo="fora da janela", janela=c["janela"])
        print(f"Fora da janela de horário ({c['janela']}).")
        return f"fora da janela {c['janela']}"
    if sessao_externa is None:  # o plantão já segura a trava
        trava = open(PASTA / ".trava", "w")
        travas.append(trava)
        if not travar(trava):
            print("Já há uma execução em andamento (sessão única).")
            return "já há uma execução em andamento; o pedido roda em seguida"
    if execucoes_hoje() >= c["max_execucoes_por_dia"]:
        log("execucao_bloqueada", motivo="limite diário")
        return f"limite de {c['max_execucoes_por_dia']} execuções por dia atingido"
    pedidos = sorted((FILA / "confirmados").glob("*.json"))
    if not pedidos:
        return
    log("execucao_inicio", pedidos=len(pedidos))
    ritmo = sessao_externa.ritmo if sessao_externa is not None else Ritmo(c["intervalo_segundos"])
    sessao = sessao_externa
    try:
        for p in pedidos:
            item = json.loads(p.read_text(encoding="utf-8"))
            if item.get("hash_confirmado") != hash_itens(item):
                log("falha", id=item["id"], erro="conteúdo mudou depois da confirmação")
                p.rename(FILA / "falhas" / p.name)
                continue
            try:
                if item["rotina"] == "teste":
                    alvo = _SemSessao(ritmo)
                else:
                    if sessao is None:  # uma única sessão de navegador para a execução toda
                        sessao = sed.Sessao(c, ritmo, None if c.get("login_manual") else senha_sed(),
                                               PASTA, log, notificar).__enter__()
                    alvo = sessao
                log("rotina_inicio", id=item["id"], rotina=item["rotina"], turma=item.get("turma"))
                resultado = ROTINAS[item["rotina"]](alvo, item)
            except Desligado:
                log("interrompido", id=item["id"], motivo="botão de desligar")
                print("Interrompido pelo botão de desligar.")
                return
            except sed.PrecisaProfessor as e:
                log("parado", id=item["id"], motivo=str(e))
                notificar(f"Robô parado: {e}")
                notificar_app({"tipo": "resultado", "texto": f"Robô parado: {e}",
                               **({"estado": "nao_conectado"} if item["rotina"] == "conectar" else {})})
                p.rename(FILA / "falhas" / p.name)
                print(f"Parado: {e}")
                return
            except Exception as e:  # registra e segue para não travar a fila
                log("falha", id=item["id"], erro=f"{type(e).__name__}: {e}")
                notificar(f"Pedido {item['id']} ({item['rotina']}) falhou: {e}")
                notificar_app({"tipo": "resultado", "texto": f"{item['rotina']} falhou: {str(e)[:200]}",
                               **({"estado": "nao_conectado"} if item["rotina"] == "conectar" else {})})
                item["erro"] = f"{type(e).__name__}: {e}"
                p.write_text(json.dumps(item, ensure_ascii=False, indent=1), encoding="utf-8")
                p.rename(FILA / "falhas" / p.name)
                continue
            if item["rotina"] == "sincronizar":
                resultado = pos_sincronizar(item, resultado)
            elif item["rotina"] == "frequencia":
                txt = f"Lançado na SED: {len(resultado['dias'])} aula(s)."
                if resultado.get("pulados"):
                    txt += " Não lançado: " + "; ".join(resultado["pulados"])[:300]
                notificar_app({"tipo": "resultado", "texto": txt})
            elif item["rotina"] == "conectar":
                notificar_app({"tipo": "resultado", "estado": "conectado", "texto": "✅ Conectado à Sala do Futuro pela VM"
                               + (f" ({resultado['titulo']})" if resultado.get("titulo") else "")
                               + ". Nada foi lançado; o navegador do robô foi fechado."})
            item["resultado"] = resultado
            item["feito"] = agora().isoformat(timespec="seconds")
            p.write_text(json.dumps(item, ensure_ascii=False, indent=1), encoding="utf-8")
            log("feito", id=item["id"], resultado=resultado)
            p.rename(FILA / "feitos" / p.name)
            print(f"Feito: {item['id']} {item['rotina']} -> {json.dumps(resultado, ensure_ascii=False)[:300]}")
    finally:
        if sessao is not None:
            try:
                enviar_listas(sessao)
            finally:
                if sessao_externa is None:
                    sessao.__exit__(None, None, None)
    log("execucao_fim")


def pos_sincronizar(item, resultado):
    """O que faltar na SED vira um pedido de frequência PENDENTE (só sai com confirmação),
    e a prévia vai, cifrada, para o EdiProf mostrar com o botão Confirmar."""
    novo = None
    if resultado["faltam"]:
        novo = enfileirar_dados({"rotina": "frequencia", "uid": item.get("uid"), "turma": "",
                                 "descricao": "Aulas que faltam na SED (sincronizar)",
                                 "origem": item["id"], "itens": resultado["faltam"]})
        _, p = achar(novo)
        pend = json.loads(p.read_text(encoding="utf-8"))
        notificar_app({"tipo": "previa", "id": novo, "hash": hash_itens(pend), "itens": resultado["faltam"],
                       "sem_aula": resultado["sem_aula"], "ja_lancadas": resultado["ja_lancadas"]})
        notificar(f"Sincronizar: {len(resultado['faltam'])} aula(s) faltando na SED. Abra o EdiProf para conferir e confirmar.")
    else:
        notificar_app({"tipo": "resultado", "texto": f"Sincronizar: tudo em dia na SED ({resultado['ja_lancadas']} aula(s) conferidas)."})
        notificar(f"Sincronizar: tudo em dia na SED ({resultado['ja_lancadas']} aula(s) conferidas).")
    return {"pedido_frequencia": novo, "faltam": len(resultado["faltam"]),
            "sem_aula": len(resultado["sem_aula"]), "ja_lancadas": resultado["ja_lancadas"]}


# ---------- canal com o EdiProf (cifrado) ----------

def notificar_app(dados):
    c = config()
    if not (c["ntfy_topico"] and c.get("chave_canal")):
        return
    import canal
    try:
        dados = dict(dados, ts=int(time.time() * 1000))
        canal.publicar(c, "-app", canal.cifrar(c["chave_canal"], dados))
    except Exception as e:
        log("canal_falhou", erro=str(e))


def travar(arquivo):
    try:
        if WINDOWS:
            import msvcrt
            msvcrt.locking(arquivo.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(arquivo, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


class Plantao:
    """Navegador de plantão do serviço: fica aberto e logado na Sala do Futuro para o professor
    não precisar entrar toda hora. Uma única sessão (segura a trava enquanto existe).
    Fecha sozinho depois de 48 h sem uso, quando a Sala do Futuro pede login de novo, ou com
    o botão de desligar. Tudo que mexe no navegador roda nesta thread (o Playwright exige)."""

    def __init__(self):
        import queue
        import threading
        self.fila = queue.Queue()
        self.parar_tela = threading.Event()
        self.sessao = None
        self.trava = None
        self.ultimo_uso = 0.0
        self.tela_aberta = False
        threading.Thread(target=self._rodar, daemon=True).start()

    def pedir(self, tarefa):
        if tarefa == "fechar_tela":
            self.parar_tela.set()
        elif tarefa == "conectar" and self.tela_aberta:
            notificar_app({"tipo": "resultado", "texto": "A tela da Sala do Futuro já está aberta."})
        else:
            self.fila.put(tarefa)

    def ocupado(self):
        return self.tela_aberta or not self.fila.empty()

    # ----- dentro da thread -----
    def _abrir(self):
        if self.sessao is not None:
            return True
        self.trava = open(PASTA / ".trava", "w")
        if not travar(self.trava):
            self.trava.close()
            self.trava = None
            notificar_app({"tipo": "resultado", "estado": "nao_conectado",
                           "texto": "O robô está lançando agora. Tente em alguns minutos."})
            return False
        c = config()
        self.sessao = sed.Sessao(dict(c, login_manual=True), Ritmo(c["intervalo_segundos"]), None,
                                 PASTA, log, notificar).__enter__()
        log("plantao_aberto")
        return True

    def _fechar(self, estado, texto):
        if self.sessao is not None:
            try:
                self.sessao.__exit__(None, None, None)
            except Exception:
                pass
            self.sessao = None
            log("plantao_fechado", motivo=texto)
            notificar_app({"tipo": "resultado", "estado": estado, "texto": texto})
        if self.trava:
            self.trava.close()
            self.trava = None

    def _conectar(self):
        if not self._abrir():
            return
        self.ultimo_uso = time.time()
        self.parar_tela.clear()
        self.tela_aberta = True
        if not self.sessao.logado:
            notificar_app({"tipo": "resultado", "estado": "conectando",
                           "texto": "Abrindo a Sala do Futuro na VM... a tela aparece aqui em alguns segundos."})
        try:
            self.sessao.tela_manual(self.parar_tela, minutos=int(config().get("tela_minutos", 120)),
                                    ao_entrar=lambda: notificar_app({"tipo": "resultado", "estado": "conectado",
                                                                     "texto": "✅ Conectado à Sala do Futuro."}))
        finally:
            self.tela_aberta = False
            self.ultimo_uso = time.time()
        if not self.sessao.logado:
            self._fechar("nao_conectado", "Login não concluído. Toque em Conectar para tentar de novo.")
        else:
            notificar_app({"tipo": "resultado", "estado": "conectado",
                           "texto": "Tela fechada. O robô continua conectado (fecha sozinho após 48 h sem uso)."})

    def _executar(self):
        if not (FILA / "confirmados").exists() or not any((FILA / "confirmados").glob("*.json")):
            return
        if self.sessao is None or not self.sessao.logado:
            if self.sessao is None and not self._abrir():
                return
            # sem login: o próprio robô abre a tela e espera o professor (entrar_manual)
        elif not self.sessao.ainda_logado():
            notificar_app({"tipo": "resultado", "estado": "nao_conectado",
                           "texto": "A Sala do Futuro pediu login de novo. Toque em Conectar quando quiser."})
        self.ultimo_uso = time.time()
        motivo = executar(self.sessao)
        if motivo:
            notificar_app({"tipo": "resultado", "texto": f"O robô não rodou agora: {motivo}."})
        self.ultimo_uso = time.time()
        if self.sessao is not None and self.sessao.logado:
            notificar_app({"tipo": "resultado", "estado": "conectado", "texto": "Robô terminou; continua conectado."})

    def _rodar(self):
        import queue
        conferir = float(config().get("conferir_minutos", 20)) * 60
        proxima_conferencia = time.time() + conferir
        proxima_execucao = time.time() + 30 * 60
        while True:
            try:
                tarefa = self.fila.get(timeout=min(30, conferir / 2))
            except queue.Empty:
                tarefa = None
            try:
                (PASTA / ".plantao-vivo").write_text(str(int(time.time())))
            except Exception:
                pass
            try:
                if desligado():
                    self._fechar("desconectado", "Robô desligado (kill switch).")
                    continue
                if tarefa == "conectar":
                    self._conectar()
                elif tarefa == "executar":
                    self._executar()
                elif tarefa == "desconectar":
                    self._fechar("desconectado", "Desconectado da Sala do Futuro.")
                if self.sessao is None:
                    continue
                horas = float(config().get("desligar_apos_horas", 48))
                if time.time() - self.ultimo_uso > horas * 3600:
                    self._fechar("desconectado", f"Desconectado: {horas:g} h sem uso.")
                    continue
                if time.time() >= proxima_execucao:
                    proxima_execucao = time.time() + 30 * 60
                    if na_janela(config()):
                        self._executar()
                if self.sessao is not None and time.time() >= proxima_conferencia:
                    # Mantém a sessão viva e percebe quando a Sala do Futuro derruba o login:
                    # uma abertura da página inicial a cada 20 min, sem clicar em nada.
                    proxima_conferencia = time.time() + conferir
                    if self.sessao.logado and not self.sessao.ainda_logado():
                        self._fechar("nao_conectado", "A Sala do Futuro pediu login de novo. Toque em Conectar.")
            except Exception as e:
                log("plantao_erro", erro=f"{type(e).__name__}: {e}"[:300])
                self._fechar("nao_conectado", f"O navegador do robô parou: {str(e)[:150]}")


_plantao = None


def plantao():
    global _plantao
    if _plantao is None:
        _plantao = Plantao()
    return _plantao


def enviar_listas(sessao):
    """Manda ao EdiProf a lista de cada turma como a SED mostrou (nome e situação)."""
    for turma, alunos in (getattr(sessao, "listas", None) or {}).items():
        if alunos:
            notificar_app({"tipo": "lista", "turma": turma, "alunos": alunos})
            log("lista_enviada", turma=turma, estudantes=len(alunos))


def tratar_mensagem_app(dados):
    """Pedidos vindos do EdiProf. Só chegam aqui se decifraram com a chave do canal."""
    c = config()
    uids = [str(x) for x in c["uids_permitidos"]]
    if uids and str(dados.get("uid")) not in uids:
        log("recusado_uid", uid=str(dados.get("uid")), via="ediprof")
        return
    tipo = dados.get("tipo")
    if tipo == "conectar":
        plantao().pedir("conectar")
        log("pedido_ediprof", tipo=tipo)
        return
    elif tipo == "fechar_tela":
        plantao().pedir("fechar_tela")
        return
    elif tipo == "desconectar":
        plantao().pedir("fechar_tela")
        plantao().pedir("desconectar")
        return
    elif tipo == "sincronizar":
        itens = [x for x in dados.get("itens", []) if x.get("turma") and x.get("data")]
        if not itens:
            notificar_app({"tipo": "resultado", "texto": "Sincronizar: nenhuma aula registrada no período."})
            return
        id_ = enfileirar_dados({"rotina": "sincronizar", "uid": dados.get("uid"), "itens": itens,
                                "descricao": f"Sincronizar {dados.get('periodo', '')}"})
        notificar_app({"tipo": "resultado", "texto": f"Sincronizar recebido ({len(itens)} aula(s)). "
                       f"O robô confere na janela {c['janela']} e pede seu login."})
        log("pedido_ediprof", tipo=tipo, id=id_)
    elif tipo == "confirmar":
        estado, p = achar(str(dados.get("id", "")))
        if estado != "pendentes":
            notificar_app({"tipo": "resultado", "texto": "Esse pedido não está mais esperando confirmação."})
            return
        item = json.loads(p.read_text(encoding="utf-8"))
        if hash_itens(item) != dados.get("hash"):
            log("confirmacao_recusada", id=item["id"], motivo="prévia diferente da mostrada")
            notificar_app({"tipo": "resultado", "texto": "Confirmação recusada: a prévia mudou. Sincronize de novo."})
            return
        item.update(confirmado=agora().isoformat(timespec="seconds"), hash_confirmado=hash_itens(item),
                    confirmado_via="ediprof")
        (FILA / "confirmados" / p.name).write_text(json.dumps(item, ensure_ascii=False, indent=1), encoding="utf-8")
        p.unlink()
        log("confirmado", id=item["id"], hash=item["hash_confirmado"], via="ediprof")
        notificar_app({"tipo": "resultado", "texto": f"Confirmado. O robô lança na janela {c['janela']} (se não estiver conectado, pede seu login)."})
    else:
        return
    plantao().pedir("executar")


def _assinatura_codigo():
    aqui = Path(__file__).resolve().parent
    return tuple((f, (aqui / f).stat().st_mtime) for f in ("robo.py", "sed.py", "tela.py", "canal.py")
                 if (aqui / f).exists())


def escutar():
    """Serviço: fica ouvindo o tópico de entrada e atende os pedidos do EdiProf. Sai sozinho
    quando o código é atualizado (o systemd reinicia já com a versão nova)."""
    import canal
    estado = PASTA / ".canal-ultimo"
    vistos = set()
    codigo = _assinatura_codigo()
    plantao()  # liga o navegador de plantão (só abre o Chromium quando for usado)

    def deve_reiniciar():
        # Não reinicia com o navegador logado: espera ele fechar (uso ou 48 h sem uso).
        return _assinatura_codigo() != codigo and not (_plantao and (_plantao.ocupado() or _plantao.sessao))
    while True:
        if deve_reiniciar():
            log("escutar_reinicia", motivo="código atualizado")
            sys.exit(0)
        c = config()
        if not (c["ntfy_topico"] and c.get("chave_canal")):
            time.sleep(60)
            continue
        desde = estado.read_text().strip() if estado.exists() else "1m"
        try:
            for id_msg, texto in canal.escutar(c, desde):
                if id_msg is None:
                    if deve_reiniciar():
                        break
                    continue
                estado.write_text(id_msg)
                if id_msg in vistos:
                    continue
                vistos.add(id_msg)
                try:
                    dados = canal.decifrar(c["chave_canal"], texto)
                except Exception:
                    log("canal_ignorado", motivo="não decifrou ou velha")
                    continue
                try:
                    tratar_mensagem_app(dados)
                except Exception as e:
                    log("canal_erro", erro=f"{type(e).__name__}: {e}")
        except Exception:
            time.sleep(15)


# ---------- lembretes (não tocam a SEDUC) ----------

def lembretes(enviar=True):
    c = config()
    if not PRAZOS.exists():
        return []
    hoje = agora().date()
    enviados_arq = PASTA / ".lembretes-enviados.json"
    enviados = set(json.loads(enviados_arq.read_text())) if enviados_arq.exists() else set()
    avisos = []
    for linha in PRAZOS.read_text(encoding="utf-8").splitlines():
        if "|" not in linha or linha.strip().startswith("#"):
            continue
        data_txt, texto = (s.strip() for s in linha.split("|", 1))
        try:
            data = dt.date.fromisoformat(data_txt)
        except ValueError:
            continue
        faltam = (data - hoje).days
        chave = f"{data_txt}|{texto}|{faltam}"
        if faltam in c["avisar_dias_antes"] and chave not in enviados:
            quando = "HOJE" if faltam == 0 else f"em {faltam} dia(s), {data:%d/%m}"
            avisos.append((chave, f"Prazo {quando}: {texto}"))
    for chave, msg in avisos:
        if enviar and c["ntfy_topico"]:
            req = urllib.request.Request(f"{c['ntfy_servidor'].rstrip('/')}/{c['ntfy_topico']}",
                                         data=msg.encode(), headers={"Title": "EdiProf - prazo"})
            urllib.request.urlopen(req, timeout=20).read()
        enviados.add(chave)
        log("lembrete", mensagem=msg, enviado=bool(enviar and c["ntfy_topico"]))
        print(msg)
    enviados_arq.write_text(json.dumps(sorted(enviados)))
    return [m for _, m in avisos]


# ---------- status ----------

def status():
    c = config()
    print("Robô:", "DESLIGADO" if desligado() else "ligado")
    print("Janela:", c["janela"], "| agora:", agora().strftime("%H:%M"), "| dentro:", na_janela(c))
    print("Intervalo entre ações:", c["intervalo_segundos"], "s")
    print("Credencial da SED cadastrada:", credencial_cadastrada())
    print("Rotinas disponíveis:", ", ".join(ROTINAS))
    for e in ESTADOS:
        print(f"  {e}: {len(list((FILA / e).glob('*.json')))}")


def main(args):
    preparar_pastas()
    limpar_logs_antigos()
    limpar_capturas()
    cmd = args[0] if args else "status"
    if cmd == "status":
        status()
    elif cmd == "fila":
        for e in ("pendentes", "confirmados"):
            for p in sorted((FILA / e).glob("*.json")):
                print(e, p.stem)
    elif cmd == "previa" and len(args) > 1:
        _, p = achar(args[1])
        print(previa_texto(p)[1] if p else "Não achei esse pedido.")
    elif cmd == "confirmar" and len(args) > 1:
        confirmar(args[1])
    elif cmd == "recusar" and len(args) > 1:
        recusar(args[1])
    elif cmd == "enfileirar" and len(args) > 1:
        enfileirar(args[1])
    elif cmd == "mapear":
        tmp = PASTA / ".pedido-mapear.json"
        tmp.write_text(json.dumps({"rotina": "mapear", "descricao": "calibragem",
                                   "itens": [{"url": args[1] if len(args) > 1 else ""}]}))
        enfileirar(tmp)
        tmp.unlink()
    elif cmd == "resultado" and len(args) > 1:
        _, p = achar(args[1])
        print(p.read_text(encoding="utf-8") if p else "Não achei esse pedido.")
    elif cmd == "desligar":
        DESLIGADO.write_text(agora().isoformat())
        log("desligado")
        print("Robô desligado. Nada roda até 'robo ligar'.")
    elif cmd == "ligar":
        DESLIGADO.unlink(missing_ok=True)
        log("ligado")
        print("Robô ligado.")
    elif cmd == "senha" and WINDOWS:
        cadastrar_senha_windows()
    elif cmd == "executar":
        vivo = PASTA / ".plantao-vivo"
        if vivo.exists() and time.time() - vivo.stat().st_mtime < 120:
            print("O serviço (escutar) está no ar e cuida da fila com o navegador de plantão.")
        else:
            executar()
    elif cmd == "escutar":
        escutar()
    elif cmd == "chave":
        c = config()
        print("Abra uma vez com o EdiProf logado:\n"
              f"https://ediprof.vercel.app/#robo={c['ntfy_topico']}.{c.get('chave_canal', '')}")
    elif cmd == "lembretes":
        lembretes()
    else:
        print(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
