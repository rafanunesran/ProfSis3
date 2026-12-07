#!/usr/bin/env bash
# Instala o robô do EdiProf na máquina da Oracle (Ubuntu 24.04). Ver LEIAME.md.
#
#   sudo bash instalar.sh
#
# O que faz (5 a 10 minutos, por causa do Chromium):
#   1. atualizações automáticas de segurança e fuso de São Paulo;
#   2. SSH só por chave (sem senha, sem root) e firewall: entra só o SSH;
#   3. usuário próprio "robo", Python com Playwright + Chromium (modo headless);
#   4. robô em /opt/ediprof-robo, atalho "robo", execução e lembretes agendados (systemd);
#   5. lugar da senha da SED, cifrada pelo systemd e legível só pelo serviço do robô.
# Rodar de novo é seguro: fila, logs, configuração e credencial são mantidos.
set -euo pipefail
[ "$(id -u)" = "0" ] || { echo "Rode com sudo."; exit 1; }
AQUI="$(cd "$(dirname "$0")" && pwd)"
PASTA=/opt/ediprof-robo
CRED=/etc/ediprof-robo

echo "== 1/5 Atualizações automáticas e fuso"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y unattended-upgrades python3-venv python3-pip ca-certificates curl git openssl \
    xvfb x11vnc novnc websockify
# cloudflared: link temporário de saída para a tela de login (nenhuma porta é aberta na VM).
if ! command -v cloudflared >/dev/null; then
    ARQ=$(dpkg --print-architecture)
    curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARQ.deb"
    dpkg -i /tmp/cloudflared.deb && rm -f /tmp/cloudflared.deb
fi
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'X'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
X
timedatectl set-timezone America/Sao_Paulo || true
# Máquina pequena (E2.1.Micro, 1 GB): swap para o Chromium não morrer.
if [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -lt 2000000 ] && ! swapon --show | grep -q .; then
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== 2/5 SSH só por chave e firewall"
cat > /etc/ssh/sshd_config.d/99-ediprof-robo.conf <<'X'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
X
systemctl reload ssh || systemctl reload sshd || true
# A imagem Ubuntu da Oracle já vem com iptables liberando só o SSH (porta 22).
# Conferimos em vez de trocar por outro firewall (o ufw briga com as regras da Oracle).
if [ -f /etc/iptables/rules.v4 ]; then
    ABERTAS=$(grep -oE -- '--dport [0-9]+' /etc/iptables/rules.v4 | awk '{print $2}' | sort -u | tr '\n' ' ')
    echo "   portas de entrada liberadas: ${ABERTAS:-nenhuma}"
    [ "$(echo $ABERTAS)" = "22" ] || echo "   ⚠️ há outras portas abertas além da 22: confira /etc/iptables/rules.v4"
else
    apt-get install -y ufw
    ufw default deny incoming; ufw default allow outgoing; ufw allow OpenSSH; ufw --force enable
fi

echo "== 3/5 Usuário robo, Python e Chromium"
id robo >/dev/null 2>&1 || useradd --system --home "$PASTA" --shell /usr/sbin/nologin robo
mkdir -p "$PASTA" "$CRED"
[ -d "$PASTA/venv" ] || python3 -m venv "$PASTA/venv"
"$PASTA/venv/bin/pip" install -q --upgrade pip playwright cryptography
PLAYWRIGHT_BROWSERS_PATH="$PASTA/navegadores" "$PASTA/venv/bin/playwright" install --with-deps chromium

echo "== 4/5 Robô, atalho e agendamentos"
for f in robo.py sed.py tela.py canal.py; do install -m 755 "$AQUI/$f" "$PASTA/$f"; done
if [ ! -f "$PASTA/config.json" ]; then
    # Login manual pela tela remota (sem senha guardada) e tópico do ntfy próprio, difícil de adivinhar.
    python3 - "$AQUI/config.exemplo.json" "$PASTA/config.json" "${UIDS:-}" <<'PYC'
import json, secrets, sys
c = json.load(open(sys.argv[1]))
c["login_manual"] = True
c["ntfy_topico"] = "ediprof-robo-" + secrets.token_hex(6)
c["uids_permitidos"] = [u.strip() for u in sys.argv[3].split(",") if u.strip()]
c["chave_canal"] = secrets.token_urlsafe(18)
json.dump(c, open(sys.argv[2], "w"), indent=1, ensure_ascii=False)
PYC
fi
python3 - "$PASTA/config.json" <<'PYC'
import json, secrets, sys
c = json.load(open(sys.argv[1]))
if not c.get("chave_canal"):
    c["chave_canal"] = secrets.token_urlsafe(18)
    json.dump(c, open(sys.argv[1], "w"), indent=1, ensure_ascii=False)
PYC
[ -f "$PASTA/prazos.txt" ] || install -m 644 "$AQUI/prazos.exemplo.txt" "$PASTA/prazos.txt"
chown -R robo:robo "$PASTA"; chmod 750 "$PASTA"; chmod 600 "$PASTA/config.json"  # tem a chave do canal
# Senha da SED cifrada em repouso. Ubuntu 24.04: systemd-creds (só o serviço recebe).
# Ubuntu 22.04 (systemd antigo, sem systemd-creds): AES-256 com chave da máquina legível só
# pelo root e pelo usuário robo.
if command -v systemd-creds >/dev/null 2>&1; then
    MODO=systemd
    chmod 700 "$CRED"
    [ -f "$CRED/sed-login.cred" ] || printf '' | systemd-creds encrypt --name=sed-login - "$CRED/sed-login.cred"
    CIFRAR="systemd-creds encrypt --name=sed-login - $CRED/sed-login.cred"
    LINHA_CRED="LoadCredentialEncrypted=sed-login:$CRED/sed-login.cred"
else
    MODO=openssl
    chown root:robo "$CRED"; chmod 750 "$CRED"
    [ -s "$CRED/chave" ] || (umask 077; openssl rand -hex 32 > "$CRED/chave")
    chown root:robo "$CRED/chave"; chmod 640 "$CRED/chave"
    CIFRAR="openssl enc -aes-256-cbc -pbkdf2 -salt -pass file:$CRED/chave -out $CRED/sed-login.enc && chown root:robo $CRED/sed-login.enc && chmod 640 $CRED/sed-login.enc"
    LINHA_CRED="Environment=ROBO_CRED_OPENSSL=$CRED"
fi
echo "   senha da SED: modo $MODO"

cat > /usr/local/bin/robo <<X
#!/usr/bin/env bash
# Atalho do robô. "sudo robo senha" cadastra a senha da SED (cifrada).
set -e
case "\${1:-status}" in
  senha)
    [ "\$(id -u)" = 0 ] || { echo "Use: sudo robo senha"; exit 1; }
    read -r -p "Usuário da SED: " U
    read -r -s -p "Senha da SED (não aparece): " S; echo
    printf '%s\n%s' "\$U" "\$S" | $CIFRAR
    unset S; echo "Guardada cifrada em $CRED (modo $MODO)." ;;
  executar)
    sudo systemctl start ediprof-robo-executar.service
    sudo journalctl -u ediprof-robo-executar.service -n 20 --no-pager ;;
  enfileirar)
    # O usuário robo não lê a pasta do ubuntu: o arquivo vai pela entrada padrão.
    [ -f "\${2:-}" ] || { echo "Uso: robo enfileirar arquivo.json"; exit 1; }
    sudo -u robo ROBO_PASTA=$PASTA $PASTA/venv/bin/python $PASTA/robo.py enfileirar /dev/stdin < "\$2" ;;
  *)
    sudo -u robo ROBO_PASTA=$PASTA ROBO_CRED_OPENSSL=$( [ "$MODO" = openssl ] && echo $CRED ) $PASTA/venv/bin/python $PASTA/robo.py "\$@" ;;
esac
X
chmod 755 /usr/local/bin/robo

cat > /etc/systemd/system/ediprof-robo-executar.service <<X
[Unit]
Description=EdiProf - robô: executa os pedidos confirmados (janela, ritmo e desligar no robo.py)
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
User=robo
Environment=ROBO_PASTA=$PASTA
Environment=PLAYWRIGHT_BROWSERS_PATH=$PASTA/navegadores
$LINHA_CRED
ExecStart=$PASTA/venv/bin/python $PASTA/robo.py executar
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$PASTA
PrivateTmp=true
X
# Serviço que ouve os pedidos cifrados do EdiProf (Sincronizar e Confirmar). Conexão de saída.
cat > /etc/systemd/system/ediprof-robo-escutar.service <<X
[Unit]
Description=EdiProf - robô: ouve os pedidos do EdiProf (canal cifrado pelo ntfy)
After=network-online.target
Wants=network-online.target
[Service]
User=robo
Environment=ROBO_PASTA=$PASTA
Environment=PLAYWRIGHT_BROWSERS_PATH=$PASTA/navegadores
$LINHA_CRED
ExecStart=$PASTA/venv/bin/python $PASTA/robo.py escutar
Restart=always
RestartSec=10
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$PASTA
PrivateTmp=true
[Install]
WantedBy=multi-user.target
X
cat > /etc/systemd/system/ediprof-robo-executar.timer <<'X'
[Unit]
Description=EdiProf - robô: tenta executar a cada 30 min (só age dentro da janela)
[Timer]
OnCalendar=*:00,30
Persistent=false
[Install]
WantedBy=timers.target
X
cat > /etc/systemd/system/ediprof-robo-lembretes.service <<X
[Unit]
Description=EdiProf - lembretes de prazo (não acessa a SEDUC)
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
User=robo
Environment=ROBO_PASTA=$PASTA
ExecStart=$PASTA/venv/bin/python $PASTA/robo.py lembretes
X
cat > /etc/systemd/system/ediprof-robo-lembretes.timer <<'X'
[Unit]
Description=EdiProf - lembretes de prazo, todo dia às 7h
[Timer]
OnCalendar=*-*-* 07:00:00
Persistent=true
[Install]
WantedBy=timers.target
X
# Atualização automática do código do robô (robo.py e sed.py), puxada do GitHub a cada hora.
# Só o código do robô muda sozinho; senha, config, fila e logs ficam como estão. Nada entra
# na máquina: ela é que busca (nenhuma porta aberta).
[ -d "$PASTA/codigo/.git" ] || sudo -u robo git clone -q --depth 1 https://github.com/rafanunesran/ProfSis3.git "$PASTA/codigo"
cat > /usr/local/bin/robo-atualizar <<X
#!/usr/bin/env bash
set -euo pipefail
mkdir -p $PASTA/logs; cd $PASTA/codigo
git fetch -q --depth 1 origin main && git reset -q --hard origin/main
for f in robo.py sed.py tela.py canal.py; do
    if ! cmp -s robo-sala-futuro/\$f $PASTA/\$f; then
        install -m 755 robo-sala-futuro/\$f $PASTA/\$f
        echo "{\"quando\": \"\$(date -Iseconds)\", \"evento\": \"codigo_atualizado\", \"arquivo\": \"\$f\", \"commit\": \"\$(git rev-parse --short HEAD)\"}" >> $PASTA/logs/\$(date +%Y-%m).jsonl
    fi
done
X
chmod 755 /usr/local/bin/robo-atualizar
cat > /etc/systemd/system/ediprof-robo-atualizar.service <<X
[Unit]
Description=EdiProf - robô: puxa a versão nova do código no GitHub
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
User=robo
ExecStart=/usr/local/bin/robo-atualizar
X
cat > /etc/systemd/system/ediprof-robo-atualizar.timer <<'X'
[Unit]
Description=EdiProf - robô: atualização do código a cada hora
[Timer]
OnCalendar=hourly
RandomizedDelaySec=300
Persistent=true
[Install]
WantedBy=timers.target
X

systemctl daemon-reload
systemctl enable --now ediprof-robo-executar.timer ediprof-robo-lembretes.timer ediprof-robo-atualizar.timer >/dev/null
systemctl enable ediprof-robo-escutar.service >/dev/null; systemctl restart ediprof-robo-escutar.service

echo "== 5/5 Pronto"
robo status
echo
TOPICO=$(python3 -c "import json;print(json.load(open('$PASTA/config.json')).get('ntfy_topico',''))")
echo "================================================================"
echo " Robô instalado. Login: pela tela remota (você entra no gov.br)."
echo " No celular, instale o app ntfy e assine o tópico:"
echo
echo "     $TOPICO"
echo
echo " É por ali que chega o link da tela de login e os avisos."
echo
CHAVE_CANAL="$(python3 -c "import json;print(json.load(open('$PASTA/config.json')).get('chave_canal',''))")"
echo " Para ligar o EdiProf a este robô, abra UMA VEZ este link com o EdiProf já logado"
echo " (fica salvo na sua conta e vale para o site e o app):"
echo
echo "     https://ediprof.vercel.app/#robo=$TOPICO.$CHAVE_CANAL"
echo
echo " (ou cole o código $TOPICO.$CHAVE_CANAL em Meu Perfil -> Robô -> Configurar)"
echo "================================================================"
echo "Próximos passos (LEIAME.md):"
echo "  sudo nano $PASTA/prazos.txt     # seus prazos, um por linha: AAAA-MM-DD | texto"
echo "  sudo nano $PASTA/config.json    # tópico do ntfy para receber os lembretes no celular"
echo "  robo lembretes                  # testa os lembretes"
echo "  robo desligar / robo ligar      # botão de desligar"
