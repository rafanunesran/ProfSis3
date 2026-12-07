#!/usr/bin/env bash
# Instala (ou atualiza) o robô na máquina da Oracle, tudo a partir do Cloud Shell:
#
#   curl -fsSL https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/instalar-pelo-cloudshell.sh | IP=168.138.140.190 bash
#
# Variáveis: IP (obrigatório), CHAVE (padrão ~/.ssh/id_rsa), UIDS (uids do EdiProf separados por vírgula).
set -euo pipefail
IP="${IP:?Informe o IP: ... | IP=1.2.3.4 bash}"
CHAVE="${CHAVE:-$HOME/.ssh/id_rsa}"
[ -f "$CHAVE" ] || { echo "Não achei a chave $CHAVE"; exit 1; }
echo "== Entrando em $IP e instalando (5 a 10 minutos)..."
ssh -i "$CHAVE" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 "ubuntu@$IP" \
    "rm -rf ProfSis3 && git clone -q --depth 1 https://github.com/rafanunesran/ProfSis3.git && sudo UIDS='${UIDS:-}' bash ProfSis3/robo-sala-futuro/instalar.sh" < /dev/null
