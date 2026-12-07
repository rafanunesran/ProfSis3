"""Tela remota para o login manual na VM (estilo TeamViewer, só durante o login).

Quando o robô precisa de login e roda numa máquina sem tela:
1. abre uma tela virtual (Xvfb) onde o Chromium aparece;
2. liga um visualizador web (x11vnc + noVNC) só em 127.0.0.1, com senha de uso único;
3. abre um túnel temporário de saída (cloudflared, sem abrir porta na VM) com endereço
   aleatório https://....trycloudflare.com;
4. manda o link e a senha para o celular do professor (ntfy);
5. assim que o login termina, desliga visualizador e túnel. A tela virtual fica só para o
   navegador do robô e some no fim da execução.

Nada disso guarda senha da SED: quem digita o login e resolve o "não sou robô" é o professor.
"""
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

PORTA_VNC = 5999
PORTA_WEB = 6080
NOVNC = "/usr/share/novnc"


class ErroTela(Exception):
    pass


class TelaVirtual:
    """Xvfb para o navegador visível (headed) numa máquina sem monitor."""

    def __init__(self, largura=1280, altura=860):
        self.tamanho = f"{largura}x{altura}x24"
        self.proc = None

    def __enter__(self):
        if os.environ.get("DISPLAY"):
            return self  # já há tela (Windows/desktop ou teste com xvfb-run)
        if not shutil.which("Xvfb"):
            raise ErroTela("Xvfb não instalado (rode o instalar.sh de novo).")
        # -displayfd: o próprio Xvfb escolhe um número de tela livre e avisa qual é.
        r, w = os.pipe()
        self.proc = subprocess.Popen(["Xvfb", "-displayfd", str(w), "-screen", "0", self.tamanho, "-nolisten", "tcp"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, pass_fds=(w,))
        os.close(w)
        with os.fdopen(r) as f:
            numero = f.readline().strip()
        if not numero:
            self.proc.kill()
            raise ErroTela("Xvfb não abriu a tela virtual.")
        os.environ["DISPLAY"] = f":{numero}"
        return self

    def __exit__(self, *exc):
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except Exception:
                self.proc.kill()
            os.environ.pop("DISPLAY", None)


class Visualizador:
    """x11vnc + noVNC + túnel cloudflared, ligados só enquanto o professor faz o login."""

    def __init__(self, pasta, notificar, log, tunel=True):
        self.pasta, self.notificar, self.log, self.tunel = Path(pasta), notificar, log, tunel
        self.procs = []
        self.url = None
        self.senha = None

    def __enter__(self):
        for prog in ("x11vnc", "websockify"):
            if not shutil.which(prog):
                raise ErroTela(f"{prog} não instalado (rode o instalar.sh de novo).")
        self.senha = f"{secrets.randbelow(10**8):08d}"  # VNC usa até 8 caracteres
        arq = tempfile.NamedTemporaryFile("w", delete=False, prefix="vnc-", dir=self.pasta)
        arq.write(self.senha + "\n")
        arq.close()
        os.chmod(arq.name, 0o600)
        self._arq_senha = arq.name
        self.procs.append(subprocess.Popen(
            ["x11vnc", "-display", os.environ["DISPLAY"], "-localhost", "-rfbport", str(PORTA_VNC),
             "-passwdfile", arq.name, "-forever", "-shared", "-quiet", "-noxdamage"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        self.procs.append(subprocess.Popen(
            ["websockify", "--web", NOVNC, f"127.0.0.1:{PORTA_WEB}", f"127.0.0.1:{PORTA_VNC}"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        time.sleep(1.5)
        base = f"http://127.0.0.1:{PORTA_WEB}"
        if self.tunel:
            base = self._abrir_tunel()
        self.url = f"{base}/vnc.html?autoconnect=1&resize=scale&show_dot=1"
        self.log("tela_remota_aberta", url_publica=base.startswith("https://"))  # sem a senha
        self.notificar(f"Robô precisa do seu login na Sala do Futuro.\nAbra: {self.url}\nSenha da tela: {self.senha}\n"
                       "Faça o login do gov.br e o 'não sou robô'; o robô segue sozinho. Vale por 10 minutos.")
        print(f"Tela remota: {self.url}  (senha {self.senha})", flush=True)
        return self

    def _abrir_tunel(self):
        cf = shutil.which("cloudflared")
        if not cf:
            raise ErroTela("cloudflared não instalado (rode o instalar.sh de novo).")
        p = subprocess.Popen([cf, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{PORTA_WEB}"],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.procs.append(p)
        fim = time.time() + 45
        while time.time() < fim:
            linha = p.stdout.readline()
            m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", linha or "")
            if m:
                time.sleep(3)  # o endereço leva uns segundos para responder
                return m.group(0)
            if p.poll() is not None:
                break
        raise ErroTela("Não consegui abrir o link temporário (cloudflared).")

    def fechar(self, entrou=None):
        if entrou is not None:
            # O EdiProf (site e app) usa esta mensagem para fechar a tela de login.
            self.notificar("EdiProf: login concluído. O robô seguiu sozinho." if entrou
                           else "EdiProf: login não concluído. O pedido ficou em falhas.")
        for p in reversed(self.procs):
            try:
                p.terminate()
                p.wait(timeout=5)
            except Exception:
                p.kill()
        self.procs = []
        try:
            os.unlink(self._arq_senha)
        except Exception:
            pass
        self.log("tela_remota_fechada")

    def __exit__(self, *exc):
        self.fechar()
