# Robô do EdiProf para a Sala do Futuro (máquina na Oracle)

Esta pasta **não vai para o site**. É a receita da máquina que vai rodar as rotinas de
lançamento e consulta na SED / Sala do Futuro, dentro das condições do parecer complementar
SEI 015.00482917/2026-41-C01.

> **Base da ativação:** parecer complementar SEI 015.00482917/2026-41-C01 (COEGD/SEDUC,
> 06/12/2026), apresentado pelo professor **em versão impressa**, sem a página de assinatura
> eletrônica do SEI. Ao receber o documento assinado, guarde o número/código verificador aqui.

## Rotinas (`sed.py`)

| Rotina | Tipo | O que faz |
|---|---|---|
| `frequencia` | escrita (pede confirmação) | escolhe turma, dia e aulas, marca as faltas, preenche o conteúdo e clica em Salvar |
| `notas` | escrita (pede confirmação) | tela de fechamento: nota, faltas, compensadas e justificativa, depois Gravar/Salvar |
| `lista_estudantes` | leitura | guarda só os nomes por turma em `saidas/` |
| `conferencia` | leitura | compara a chamada da SED com a sua e lista as diferenças |
| `mapear` | leitura | `robo mapear URL`: print + lista de campos/botões da tela, para calibrar |

Os seletores das telas de chamada e fechamento vêm da extensão antiga do ProfSis. Se algum
estudante do pedido não estiver na tela, nada é salvo. O robô **nunca** clica em "Finalizar".
Segundo fator ou captcha: o robô para e avisa no celular.

**Primeira vez (calibrar):** cadastre a senha (`sudo robo senha`), rode `robo mapear` e
`robo executar` dentro da janela de horário, e veja o print em `/opt/ediprof-robo/capturas/`.
Se o login ou os endereços das telas forem diferentes, ponha os endereços certos em
`config.json` → `urls.chamada` e `urls.fechamento`.

Exemplo de pedido de frequência (`robo enfileirar freq.json`, depois `robo confirmar ID`):

```json
{"rotina": "frequencia", "turma": "1ª série A", "descricao": "chamada de terça",
 "itens": [{"data": "2026-12-08", "aulas": ["1ª aula"], "faltas": ["Bruno Silva"],
            "conteudo": "Funções do 1º grau"}]}
```

## Como as condições do parecer viram código

| Condição do parecer | Onde está |
|---|---|
| VM dedicada na região São Paulo (sa-saopaulo-1) | `criar-maquina-oracle.sh` recusa rodar em outra região |
| Só chave SSH, firewall restritivo | `instalar.sh`: senha e root desligados no SSH; só a porta 22 entra (nenhuma porta nova aberta) |
| Atualizações automáticas de segurança | `instalar.sh`: `unattended-upgrades` |
| Credencial cifrada só na VM, fora do banco do ProfSis3 | `sudo robo senha` → `systemd-creds` cifra; só o serviço do robô recebe a senha, e ela nunca vai para o log |
| Duplo fator, quando exigido | as rotinas devem parar e avisar, nunca contornar |
| Prévia e confirmação expressa antes de cada escrita | `robo previa ID` e `robo confirmar ID` (é preciso digitar o código do pedido); se o conteúdo mudar depois de confirmado, o pedido vai para `falhas` |
| Sessão única, no mínimo 3 s entre ações | trava de arquivo; `Ritmo` não aceita menos de 3 s, mesmo que a config peça |
| Horários de menor demanda | `config.json` → `janela` (padrão 19h às 23h); fora dela nada roda |
| Logs de auditoria por 12 meses | `/opt/ediprof-robo/logs/AAAA-MM.jsonl`; os mais velhos que 12 meses são apagados |
| Interrupção imediata (kill switch) | `robo desligar`: bloqueia novas execuções e para a atual no próximo passo |
| Só as turmas do professor; sem RA, dígito, nascimento e e-mails | só as turmas que aparecem na conta dele; da tela só se guarda o nome |
| Rotinas novas | comunicar a COEGD com descrição e frequência; ativar só sem oposição em 5 dias úteis |

## Na VM, com login pela tela remota (sem senha guardada)

Instalação, tudo pelo Cloud Shell da Oracle (troque o IP se for outra máquina):

```bash
curl -fsSL https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/instalar-pelo-cloudshell.sh | IP=168.138.140.190 bash
```

No fim aparece um **tópico do ntfy**: instale o app **ntfy** no celular e assine esse tópico.

Como funciona o login: quando há pedido confirmado e está na janela de horário, o robô abre a
Sala do Futuro numa tela virtual da VM e manda para o celular um **link temporário**
(`https://....trycloudflare.com`) e uma **senha de 8 dígitos** que valem só para esse login.
Você abre o link, digita a senha, faz o login do gov.br e o "não sou robô". O robô detecta que
você entrou, **desliga o link** e segue sozinho. Nenhuma senha da SED fica guardada e nenhuma
porta é aberta na VM (o túnel é de saída). Se ninguém fizer o login em 10 minutos, o pedido
volta para `falhas` e você é avisado.

## Jeito mais simples: no seu Windows, em segundo plano

Sem Oracle: o robô roda no seu computador, escondido, pelo Agendador de Tarefas. O computador
precisa estar ligado (e com você logado no Windows) dentro da janela de horário.

1. Abra o **PowerShell** (menu Iniciar → digite PowerShell → Enter; não precisa ser administrador) e cole:

   ```powershell
   irm https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/instalar-windows.ps1 | iex
   ```

   Se o Windows reclamar de "execução de scripts", rode antes:
   `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` e confirme com S.
2. Feche e abra um PowerShell **novo** e rode `robo senha` (usuário e senha da SED, cifrados
   pela DPAPI do Windows: só o seu usuário do Windows consegue abrir).
3. `notepad $env:LOCALAPPDATA\EdiProfRobo\config.json` e ponha os seus uids em `uids_permitidos`.
4. Entre 19h e 23h: `robo mapear` e depois `robo executar` para conferir o login. O print fica
   em `%LOCALAPPDATA%\EdiProfRobo\capturas`.
5. Pedido do EdiProf: o botão **🤖 Pedido para o robô** baixa o arquivo em Downloads; rode
   `robo enfileirar $HOME\Downloads\robo-frequencia-....json` e `robo confirmar ID`.

Para tirar: Agendador de Tarefas → apague "EdiProf Robo - executar" e "EdiProf Robo - lembretes",
e apague a pasta `%LOCALAPPDATA%\EdiProfRobo`.

## Máquina grátis na Azure (12 meses), região Brazil South

1. Crie a conta grátis em <https://azure.microsoft.com/pt-br/free/> (pede cartão para verificação,
   não cobra enquanto ficar no gratuito).
2. No portal (<https://portal.azure.com>): **Máquinas virtuais → Criar → Máquina virtual do Azure**.
   - Grupo de recursos: novo, `ediprof-robo`. Nome da máquina: `ediprof-robo`.
   - Região: **(South America) Brazil South**.
   - Imagem: **Ubuntu Server 24.04 LTS - x64 Gen2**.
   - Tamanho: **Standard_B1s** (ou B2ats_v2), os que aparecem com a etiqueta *qualificado para os serviços gratuitos*.
   - Autenticação: **Chave pública SSH**, usuário `ubuntu`, gerar novo par de chaves `ediprof-robo`.
   - Portas de entrada públicas: **Permitir as portas selecionadas → só SSH (22)**.
   - Aba **Discos**: tipo **SSD Premium** (o gratuito cobre até 2 discos de 64 GB).
   - **Revisar + criar → Criar → Baixar a chave privada** (guarde o `.pem`, não dá para baixar de novo).
3. Quando terminar, abra a máquina e copie o **Endereço IP público**.
4. Fechar o SSH para o mundo (recomendado): máquina → **Rede → regra da porta 22** → Origem:
   **Meu endereço IP**. (Se o IP da sua internet mudar, volte aqui e atualize.)
5. No seu Windows, PowerShell, na pasta onde está o `.pem` (normalmente Downloads):

   ```powershell
   ssh -i $HOME\Downloads\ediprof-robo.pem ubuntu@IP-DA-MAQUINA
   ```

   (Se reclamar de permissão da chave: `icacls $HOME\Downloads\ediprof-robo.pem /inheritance:r /grant:r "$($env:USERNAME):R"`.)
6. Já dentro da máquina:

   ```bash
   git clone --depth 1 https://github.com/rafanunesran/ProfSis3.git && sudo bash ProfSis3/robo-sala-futuro/instalar.sh
   sudo robo senha
   sudo nano /opt/ediprof-robo/config.json   # seus uids em uids_permitidos
   ```

7. Entre 19h e 23h: `robo mapear` e `robo executar` para conferir o login.

Para não pagar nada: deixe só essa máquina e o disco dela. Em **Gerenciamento de Custos →
Orçamentos**, crie um orçamento de R$ 1 com alerta por e-mail.

## Passo a passo (máquina na Oracle)

### 1. Criar a máquina (no site da Oracle)

1. Entre em <https://cloud.oracle.com>.
2. No topo, troque a região para **Brazil East (Sao Paulo)**. Se ela não aparecer na lista, a
   sua conta grátis é de outra região. Pare aqui e me avise, porque a máquina grátis só pode
   ficar na região da conta.
3. Abra o **Cloud Shell** (ícone `>_` no topo) e cole:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/criar-maquina-oracle.sh | bash
   ```

   O script cria a chave SSH, cria a máquina `ediprof-robo` (Ampere A1, 1 OCPU e 6 GB, grátis)
   e mostra o comando para entrar. Se aparecer "Out of capacity", falta vaga grátis em São
   Paulo naquele momento: tente de novo mais tarde.

### 2. Instalar (dentro da máquina)

Ainda no Cloud Shell, entre na máquina com o comando que o script mostrou (`ssh -i ...`) e rode:

```bash
git clone --depth 1 https://github.com/rafanunesran/ProfSis3.git && sudo bash ProfSis3/robo-sala-futuro/instalar.sh
```

### 3. Lembretes no celular

1. Instale o app **ntfy** (Android ou iPhone) e assine um tópico com um nome difícil de
   adivinhar, por exemplo `ediprof-rafa-8f3k2x`. Qualquer pessoa que souber o nome lê os
   avisos, então não coloque nome de estudante nos prazos.
2. Na máquina: `sudo nano /opt/ediprof-robo/config.json` e ponha esse nome em `ntfy_topico`.
3. `sudo nano /opt/ediprof-robo/prazos.txt`, com um prazo por linha: `2026-12-18 | Fechamento das notas`.
4. Teste com `robo lembretes`. Depois disso, ele avisa sozinho todo dia às 7h (7 dias antes,
   2 dias antes e no dia).

### 4. Comandos do dia a dia

```
robo status              # ligado?, janela, fila
robo fila                # pedidos esperando confirmação ou execução
robo previa ID           # o que vai ser lançado
robo confirmar ID        # confirma (pede para digitar o código)
robo recusar ID
robo desligar            # botão de desligar
robo ligar
sudo robo senha          # cadastra/troca usuário e senha da SED (cifrados)
```

Para testar a fila sem acessar nada, use a rotina `teste`:

```bash
echo '{"rotina":"teste","turma":"1A","descricao":"ensaio","itens":[{"estudante":"Ana","nota":8}]}' > /tmp/p.json
robo enfileirar /tmp/p.json
```

## Pedidos vindos do EdiProf

1. **Super Admin → Usuários → 🤖 Robô**: liga o robô nas contas que são suas (as de teste
   ficam desligadas). Quem tem o robô ligado vê, na **Chamada**, o botão
   **🤖 Pedido para o robô (Sala do Futuro)**: ele baixa um `.json` com a chamada **já salva** do
   dia (faltas e conteúdo da aula).
2. Na máquina, ponha o uid de cada conta sua em `config.json` → `uids_permitidos`
   (o Super Admin mostra o uid ao ligar). Pedido de outra conta é recusado, mesmo que o robô
   tenha sido ligado nela por engano.
3. Mande o arquivo para a máquina e enfileire. Pelo Cloud Shell: botão **⚙ → Upload** e depois
   `scp -i ~/.ssh/ediprof-robo robo-frequencia-*.json ubuntu@IP:` e, na máquina,
   `robo enfileirar ~/robo-frequencia-....json` e `robo confirmar ID`.

Se o nome da turma no EdiProf for diferente do nome na SED, o pedido usa `turma.nomeSED` se
existir; senão, o robô procura o nome do EdiProf dentro do nome da SED (ex.: "1ª série A").

## Conectar, Sincronizar e listas pelo EdiProf (Meu Perfil)

**Ligar uma vez:** a instalação mostra um link `https://ediprof.vercel.app/#robo=TÓPICO.CHAVE`
(ou rode `robo chave`). Abra com o EdiProf logado: fica salvo na sua conta e vale no site e no
app. A chave cifra as mensagens (AES-256-GCM); o ntfy só vê texto embaralhado.

- **🔌 Conectar Sala do Futuro**: a VM abre a Sala do Futuro no navegador dela e o EdiProf mostra
  a tela (como um TeamViewer). Você faz o gov.br e usa normalmente; o robô não clica nem digita.
  **Fechar tela** só esconde a tela: o navegador da VM **continua logado** (navegador de
  plantão do serviço `escutar`), e os lançamentos usam essa mesma sessão. Ele fecha sozinho
  depois de **48 h sem uso** (`desligar_apos_horas`), quando a Sala do Futuro pede login de novo
  (conferido com uma abertura da página inicial a cada 20 min, `conferir_minutos`), no
  "Desconectar agora" do Perfil ou com `robo desligar`. O status aparece embaixo do botão.
- **🔄 Sincronizar robô**: o robô só **lê** a SED e responde com a prévia. Nada é gravado até
  **✅ Confirmar lançamento e finalizar**; a confirmação vale só para aquela prévia (hash).
  Ao lançar, o robô salva e **finaliza** cada chamada/registro de aula (pedido do professor).
  Dia em que um aluno com falta no EdiProf não aparece na SED não é salvo (vai em "pulados").
- **Listas**: toda vez que o robô abre a chamada de uma turma, manda ao EdiProf nome e situação
  de cada estudante (sem RA, nascimento ou e-mail). O EdiProf cria quem falta, atualiza a
  situação e marca quem saiu; quem sai de uma turma e está ativo em outra sua vira
  **Remanejado** (eletivas e a mesma turma em outras disciplinas não contam).
