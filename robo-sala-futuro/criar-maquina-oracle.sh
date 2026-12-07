#!/usr/bin/env bash
# Cria, pelo Cloud Shell da Oracle, a máquina do robô do EdiProf (Sala do Futuro).
# Rodar NO CLOUD SHELL (ícone >_ no topo do site da Oracle), com a região São Paulo
# selecionada no topo da página:
#
#   curl -fsSL https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/criar-maquina-oracle.sh | bash
#
# Diferente do servidor de IA, esta máquina NÃO abre porta nenhuma: só o SSH (22), que a
# Oracle já deixa aberto, e só com chave. A região tem de ser sa-saopaulo-1 (dados no Brasil).
# Sem vaga grátis ("Out of host capacity")? Repita sozinho, a cada 2 minutos:
#   curl -fsSL .../criar-maquina-oracle.sh | TENTATIVAS=150 bash
# Variáveis opcionais: TENTATIVAS (padrão 1), REDE (padrão: rede-antigravity; se não existir, usa a primeira rede
# com subnet pública), NOME (padrão ediprof-robo).
set -uo pipefail

NOME="${NOME:-ediprof-robo}"
REDE="${REDE:-rede-antigravity}"
C="${OCI_TENANCY:-}"
REGIAO="${OCI_REGION:-}"
falha() { echo; echo "❌ $*"; exit 1; }
[ -n "$C" ] || falha "Rode isto no Cloud Shell da Oracle (não achei a variável OCI_TENANCY)."
command -v oci >/dev/null || falha "Comando oci não encontrado. Rode no Cloud Shell da Oracle."
[ "$REGIAO" = "sa-saopaulo-1" ] || falha "A região do Cloud Shell é '$REGIAO'. Troque para Brazil East (Sao Paulo) no topo do site e abra o Cloud Shell de novo. Se São Paulo não aparecer, a sua conta grátis é de outra região: me avise antes de seguir."

echo "== 1/4 Chave SSH"
mkdir -p ~/.ssh && chmod 700 ~/.ssh
[ -f ~/.ssh/ediprof-robo ] && [ -f ~/.ssh/ediprof-robo.pub ] || { rm -f ~/.ssh/ediprof-robo ~/.ssh/ediprof-robo.pub; ssh-keygen -t rsa -b 4096 -N "" -q -f ~/.ssh/ediprof-robo -C ediprof-robo; }
[ -s ~/.ssh/ediprof-robo.pub ] || falha "Não consegui criar a chave SSH."
echo "   chave em ~/.ssh/ediprof-robo (fica só no seu Cloud Shell)"

echo "== 2/4 Rede"
AD=$(oci iam availability-domain list -c "$C" --query 'data[0].name' --raw-output) || falha "Não consegui listar as zonas."
VCN=$(oci network vcn list -c "$C" --display-name "$REDE" --query 'data[0].id' --raw-output 2>/dev/null)
if [ -z "$VCN" ] || [ "$VCN" = "null" ]; then
    VCN=$(oci network vcn list -c "$C" --query 'data[0].id' --raw-output 2>/dev/null)
fi
[ -n "$VCN" ] && [ "$VCN" != "null" ] || falha "Não achei nenhuma rede (VCN) em São Paulo. Crie uma pelo assistente: Networking → Virtual Cloud Networks → Start VCN Wizard → 'Create VCN with Internet Connectivity'. Depois rode de novo."
SUB=$(oci network subnet list -c "$C" --vcn-id "$VCN" --query 'data[?"prohibit-public-ip-on-vnic"==`false`] | [0].id' --raw-output)
[ -n "$SUB" ] && [ "$SUB" != "null" ] || falha "A rede não tem subnet pública."
echo "   usando a rede $(oci network vcn get --vcn-id "$VCN" --query 'data."display-name"' --raw-output). Nenhuma porta nova é aberta."

echo "== 3/4 Criando a máquina $NOME (leva 1 a 3 minutos)"
ID=$(oci compute instance list -c "$C" --display-name "$NOME" --lifecycle-state RUNNING --query 'data[0].id' --raw-output 2>/dev/null)
if [ -n "$ID" ] && [ "$ID" != "null" ]; then
    echo "   já existe uma $NOME ligada; usando ela"
else
    ID=""
    TENTATIVAS="${TENTATIVAS:-1}"
    for VEZ in $(seq 1 "$TENTATIVAS"); do
    [ "$TENTATIVAS" -gt 1 ] && echo "   tentativa $VEZ de $TENTATIVAS ($(date +%H:%M))"
    # A1 primeiro: o Chromium precisa de memória. A E2.1.Micro (1 GB) é o plano B, com swap.
    for FORMA in VM.Standard.A1.Flex VM.Standard.E2.1.Micro; do
        IMG=$(oci compute image list -c "$C" --operating-system "Canonical Ubuntu" --operating-system-version "24.04" --shape "$FORMA" \
              --sort-by TIMECREATED --sort-order DESC --query 'data[?!contains("display-name", `Minimal`)] | [0].id' --raw-output 2>/dev/null)
        [ -n "$IMG" ] && [ "$IMG" != "null" ] || { echo "   sem imagem Ubuntu 24.04 para $FORMA"; continue; }
        EXTRA=()
        [ "$FORMA" = "VM.Standard.A1.Flex" ] && EXTRA=(--shape-config '{"ocpus":1,"memoryInGBs":6}')
        echo "   tentando $FORMA..."
        if ID=$(oci compute instance launch -c "$C" --availability-domain "$AD" --shape "$FORMA" "${EXTRA[@]}" \
                --image-id "$IMG" --subnet-id "$SUB" --assign-public-ip true --display-name "$NOME" \
                --ssh-authorized-keys-file ~/.ssh/ediprof-robo.pub --wait-for-state RUNNING \
                --query 'data.id' --raw-output 2>~/erro-criar-robo.txt); then
            ID=$(echo "$ID" | grep -o 'ocid1\.instance[^" ]*' | head -1)
            [ -n "$ID" ] && break
        fi
        MSG=$(grep -o '"message": "[^"]*' ~/erro-criar-robo.txt | head -1 | cut -d'"' -f4)
        [ -n "$MSG" ] || MSG=$(grep -v '^\s*$' ~/erro-criar-robo.txt | tail -2 | tr '\n' ' ')
        echo "   não deu: $MSG"
        ID=""
    done
    [ -n "$ID" ] && break
    [ "$VEZ" -lt "$TENTATIVAS" ] && sleep 120
    done
    [ -n "$ID" ] || falha "Não consegui criar a máquina (detalhes em ~/erro-criar-robo.txt). 'Out of capacity' é falta de vaga grátis em São Paulo: tente de novo mais tarde."
fi

echo "== 4/4 IP"
IP=""
for i in $(seq 1 20); do
    IP=$(oci compute instance list-vnics --instance-id "$ID" --query 'data[0]."public-ip"' --raw-output 2>/dev/null)
    [ -n "$IP" ] && [ "$IP" != "null" ] && break
    sleep 5
done
[ -n "$IP" ] && [ "$IP" != "null" ] || falha "A máquina foi criada, mas não achei o IP público. Veja em Compute → Instances."
echo "$IP" > ~/ediprof-robo-ip.txt

echo
echo "================================================================"
echo " Máquina pronta em São Paulo. IP: $IP"
echo " Espere 1 minuto e entre com:"
echo
echo "   ssh -i ~/.ssh/ediprof-robo -o StrictHostKeyChecking=accept-new ubuntu@$IP"
echo
echo " Já dentro dela, instale com:"
echo
echo "   git clone --depth 1 https://github.com/rafanunesran/ProfSis3.git && sudo bash ProfSis3/robo-sala-futuro/instalar.sh"
echo "================================================================"
