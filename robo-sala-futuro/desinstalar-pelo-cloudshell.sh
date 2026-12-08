#!/usr/bin/env bash
# Remove o robô da VM a partir do Cloud Shell da Oracle:
#
#   curl -fsSL https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/desinstalar-pelo-cloudshell.sh | IP=168.138.140.190 bash
set -euo pipefail
IP="${IP:?Informe o IP: ... | IP=1.2.3.4 bash}"
CHAVE="${CHAVE:-$HOME/.ssh/id_rsa}"
ssh -i "$CHAVE" -o StrictHostKeyChecking=accept-new "ubuntu@$IP" \
    "curl -fsSL https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/desinstalar.sh | sudo bash; rm -rf ~/ProfSis3" < /dev/null
