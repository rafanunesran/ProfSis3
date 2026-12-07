#!/usr/bin/env python3
"""Robô do EdiProf para a Sala do Futuro / SED — estrutura e salvaguardas.

Esta versão NÃO entra na Sala do Futuro: nenhuma rotina que acesse a SED está ligada
(ver ROTINAS abaixo). O que já funciona:

- fila de lançamentos com PRÉVIA e CONFIRMAÇÃO expressa do professor (nada sem confirmar,
  e o conteúdo não pode mudar depois de confirmado);
- sessão única (trava de arquivo), no mínimo 3 s entre ações, só na janela de horário;
- botão de desligar (arquivo DESLIGADO), conferido antes e durante cada execução;
- log de auditoria em JSON Lines por mês, guardado por 12 meses;
- senha lida só da credencial cifrada do systemd (nunca do disco em texto puro);
- lembretes de prazo no celular (ntfy), que não tocam a SEDUC.

Uso (na máquina, pelo atalho `robo`):
  robo status | fila | previa ID | confirmar ID | recusar ID
  robo enfileirar arquivo.json | desligar | ligar | lembretes | executar
"""
import datetime as dt
import fcntl
import hashlib
import json
import os
import sys
import time
import urllib.request
import uuid
from pathlib import Path

PASTA = Path(os.environ.get("ROBO_PASTA", "/opt/ediprof-robo"))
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


def senha_sed():
    """Usuário e senha da SED: só pela credencial cifrada que o systemd entrega ao serviço."""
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


def enfileirar(arquivo):
    pedido = json.loads(Path(arquivo).read_text(encoding="utf-8"))
    if pedido.get("rotina") not in ROTINAS:
        sys.exit(f"Rotina desconhecida: {pedido.get('rotina')}. Conhecidas: {', '.join(ROTINAS)}")
    if not isinstance(pedido.get("itens"), list) or not pedido["itens"]:
        sys.exit("O pedido precisa de uma lista 'itens' não vazia.")
    id_ = agora().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4]
    pedido.update(id=id_, criado=agora().isoformat(timespec="seconds"))
    (FILA / "pendentes" / f"{id_}.json").write_text(json.dumps(pedido, ensure_ascii=False, indent=1), encoding="utf-8")
    log("enfileirado", id=id_, rotina=pedido["rotina"], turma=pedido.get("turma"), qtd=len(pedido["itens"]))
    print(f"Na fila: {id_}. Veja com 'robo previa {id_}' e confirme com 'robo confirmar {id_}'.")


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

def rotina_teste(item, ritmo, credencial):
    """Ensaio: percorre os itens no ritmo certo sem acessar nenhum site."""
    for x in item["itens"]:
        ritmo.passo(f"ensaio: {x}")


ROTINAS = {
    "teste": rotina_teste,
    # As rotinas que acessam a SED / Sala do Futuro (frequencia, registro_aulas, notas,
    # correcao, tutoria, pendencias, lista_estudantes, conferencia, relatorios) entram
    # aqui SOMENTE depois de confirmada a autorização oficial (documento do SEI com
    # assinatura e código verificador). Até lá, não existem neste código.
}


def executar():
    c = config()
    if desligado():
        log("execucao_bloqueada", motivo="desligado")
        print("Robô desligado. Use 'robo ligar'.")
        return
    if not na_janela(c):
        log("execucao_bloqueada", motivo="fora da janela", janela=c["janela"])
        print(f"Fora da janela de horário ({c['janela']}).")
        return
    trava = open(PASTA / ".trava", "w")
    try:
        fcntl.flock(trava, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("Já há uma execução em andamento (sessão única).")
        return
    if execucoes_hoje() >= c["max_execucoes_por_dia"]:
        log("execucao_bloqueada", motivo="limite diário")
        return
    pedidos = sorted((FILA / "confirmados").glob("*.json"))
    if not pedidos:
        return
    log("execucao_inicio", pedidos=len(pedidos))
    ritmo = Ritmo(c["intervalo_segundos"])
    credencial = senha_sed()
    for p in pedidos:
        item = json.loads(p.read_text(encoding="utf-8"))
        if item.get("hash_confirmado") != hash_itens(item):
            log("falha", id=item["id"], erro="conteúdo mudou depois da confirmação")
            p.rename(FILA / "falhas" / p.name)
            continue
        try:
            ROTINAS[item["rotina"]](item, ritmo, credencial)
        except Desligado:
            log("interrompido", id=item["id"], motivo="botão de desligar")
            print("Interrompido pelo botão de desligar.")
            return
        except Exception as e:  # registra e segue para não travar a fila
            log("falha", id=item["id"], erro=f"{type(e).__name__}: {e}")
            p.rename(FILA / "falhas" / p.name)
            continue
        log("feito", id=item["id"])
        p.rename(FILA / "feitos" / p.name)
    log("execucao_fim")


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
    print("Credencial da SED cadastrada:", Path("/etc/ediprof-robo/sed-login.cred").exists())
    print("Rotinas disponíveis:", ", ".join(ROTINAS))
    for e in ESTADOS:
        print(f"  {e}: {len(list((FILA / e).glob('*.json')))}")


def main(args):
    preparar_pastas()
    limpar_logs_antigos()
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
    elif cmd == "desligar":
        DESLIGADO.write_text(agora().isoformat())
        log("desligado")
        print("Robô desligado. Nada roda até 'robo ligar'.")
    elif cmd == "ligar":
        DESLIGADO.unlink(missing_ok=True)
        log("ligado")
        print("Robô ligado.")
    elif cmd == "executar":
        executar()
    elif cmd == "lembretes":
        lembretes()
    else:
        print(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
