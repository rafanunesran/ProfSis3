# Robô da Sala do Futuro: versão na VM (retirada)

A versão do robô que rodava na VM da Oracle foi retirada em 08/12/2026: o gov.br recusa o
login vindo de lá ("Captcha inválido"), porque limita acesso robotizado vindo de datacenter.
O código antigo continua no histórico do git (último commit com ele: o anterior a este).

O caminho agora é o **app Android** (Meu Perfil › Robô › 📱 Testar login no app), com o login
feito pelo professor numa tela comum do app. Ver o plano "Robô da Sala do Futuro no app".

Para limpar a VM, no Cloud Shell da Oracle:

    curl -fsSL https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/desinstalar-pelo-cloudshell.sh | IP=168.138.140.190 bash
