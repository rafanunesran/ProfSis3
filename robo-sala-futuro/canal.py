"""Canal cifrado entre o EdiProf (site/app) e o robô, passando pelo ntfy.

- Tópicos: "<topico>"     -> celular do professor (link do login e avisos; sem dados de estudante)
           "<topico>-in"  -> EdiProf manda pedidos para o robô (cifrados)
           "<topico>-app" -> robô manda prévias/resultados para o EdiProf (cifrados)
- Cifra: AES-256-GCM com chave = SHA-256(chave do canal). A chave do canal é gerada na
  instalação e digitada uma vez no Perfil do EdiProf. O ntfy só vê texto cifrado: nomes de
  estudantes nunca passam abertos por ele. O GCM também autentica: quem não tem a chave não
  consegue mandar pedido nem confirmação.
- Mensagens velhas (mais de 15 min) ou repetidas são recusadas.
"""
import base64
import hashlib
import json
import os
import time
import urllib.request

PREFIXO = "EDIPROF1:"
VALIDADE = 15 * 60


def _chave(segredo):
    return hashlib.sha256(segredo.encode()).digest()


def cifrar(segredo, dados):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    iv = os.urandom(12)
    corpo = json.dumps(dados, ensure_ascii=False).encode()
    return PREFIXO + base64.b64encode(iv + AESGCM(_chave(segredo)).encrypt(iv, corpo, None)).decode()


def decifrar(segredo, texto):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if not texto.startswith(PREFIXO):
        raise ValueError("não é mensagem do EdiProf")
    bruto = base64.b64decode(texto[len(PREFIXO):])
    dados = json.loads(AESGCM(_chave(segredo)).decrypt(bruto[:12], bruto[12:], None))
    if abs(time.time() - float(dados.get("ts", 0)) / 1000) > VALIDADE:
        raise ValueError("mensagem velha")
    return dados


def publicar(cfg, sufixo, texto, titulo=None):
    url = f"{cfg['ntfy_servidor'].rstrip('/')}/{cfg['ntfy_topico']}{sufixo}"
    req = urllib.request.Request(url, data=texto.encode(), headers={"Title": titulo} if titulo else {})
    urllib.request.urlopen(req, timeout=20).read()


def escutar(cfg, desde):
    """Gera (id, texto) das mensagens novas do tópico de entrada. Conexão longa do ntfy."""
    url = f"{cfg['ntfy_servidor'].rstrip('/')}/{cfg['ntfy_topico']}-in/json?since={desde}"
    with urllib.request.urlopen(url, timeout=90) as r:
        for linha in r:
            try:
                m = json.loads(linha)
            except ValueError:
                continue
            if m.get("event") != "message":
                yield None, None  # keepalive: dá a vez de conferir se o código mudou
                continue
            texto = m.get("message", "")
            anexo = (m.get("attachment") or {}).get("url")
            if anexo:  # mensagem grande: o ntfy guarda o corpo como anexo
                texto = urllib.request.urlopen(anexo, timeout=30).read().decode()
            yield m["id"], texto
