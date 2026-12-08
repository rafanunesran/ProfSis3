#!/usr/bin/env bash
# Remove o robô da Sala do Futuro da VM da Oracle (a versão na VM foi abandonada: o gov.br
# recusa o login vindo de lá). Apaga serviços, atalhos, fila, logs, chaves e o usuário "robo".
# Não mexe no resto da máquina (antigravity, pacotes do sistema, SSH).
#
#   sudo bash desinstalar.sh
set -uo pipefail
[ "$(id -u)" = "0" ] || { echo "Rode com sudo."; exit 1; }
for u in ediprof-robo-escutar.service ediprof-robo-executar.timer ediprof-robo-executar.service \
         ediprof-robo-lembretes.timer ediprof-robo-lembretes.service \
         ediprof-robo-atualizar.timer ediprof-robo-atualizar.service; do
    systemctl disable --now "$u" >/dev/null 2>&1 || true
    rm -f "/etc/systemd/system/$u"
done
systemctl daemon-reload
pkill -u robo >/dev/null 2>&1 || true
rm -f /usr/local/bin/robo /usr/local/bin/robo-atualizar
rm -rf /opt/ediprof-robo /etc/ediprof-robo
id robo >/dev/null 2>&1 && userdel robo
echo "Robô removido da VM."
