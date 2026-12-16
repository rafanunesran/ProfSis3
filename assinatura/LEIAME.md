# Assinatura automática — Mercado Pago

Esta pasta é **código de servidor**. Ela não vai para o site: o passo "Montar _site"
do `.github/workflows/deploy.yml` copia uma lista explícita de arquivos, e a pasta
`assinatura/` não está nela — só o `assinatura.js` da raiz, que é o front.

## O problema que isto resolve

O SisProf é um site estático (GitHub Pages) com Firestore. Não existe servidor para
o Mercado Pago avisar quando a mensalidade entra, falha ou é cancelada — por isso,
até aqui, contribuinte era **marcado na mão** no painel do Super Admin.

O webhook é o pedacinho de servidor que fecha esse ciclo:

```
professor clica "Assinar"  →  checkout do Mercado Pago (ele digita o cartão)
                                        ↓
                        cobrança mensal automática, todo mês
                                        ↓
   Mercado Pago  →  POST neste webhook  →  grava assinaturas/<uid> no Firestore
                                        ↓
                       o app lê o documento e libera o plano
```

O número do cartão **nunca** passa pelo SisProf nem pelo Firestore. Quem guarda o
cartão e faz a cobrança recorrente é o Mercado Pago.

## Os planos

| Plano | Valor | O que dá |
|---|---|---|
| Gratuito | R$ 0 | Tudo que o sistema sempre teve |
| Apoia-se | R$ 10,00/mês | Mesmas funções gratuitas + selo 💛 (apoio ao projeto) |
| Professor | R$ 20,00/mês | Tudo do Apoia-se + as funções premium |

Os valores moram em `regras.mjs` (servidor) e em `assinatura.js` (navegador).
`testes/teste-webhook-mp.js` compara os dois arquivos e falha se desencontrarem.

## Passo 1 — criar os planos no Mercado Pago

1. Mercado Pago → **Seu negócio → Assinaturas → Criar plano de assinatura**.
2. Crie dois planos, ambos com frequência **mensal**:
   - `SisProf — Apoia-se`, R$ 10,00
   - `SisProf — Professor`, R$ 20,00
3. Copie o **link de pagamento** de cada um (algo como
   `https://www.mercadopago.com.br/subscriptions/checkout?preapproval_plan_id=...`).
4. No SisProf: **Painel Super Admin → 💳 Assinaturas** → cole os dois links → Salvar.
   O app gruda o `external_reference` (o uid de quem clicou) no link, e é assim que o
   webhook sabe de quem é o pagamento. Quando o Mercado Pago não devolve essa
   referência, o webhook procura o e-mail do pagador na lista de usuários.

## Passo 2 — publicar o webhook na Vercel

O plano gratuito da Vercel dá conta com folga: este webhook é chamado algumas vezes
por assinatura, por mês.

1. [vercel.com](https://vercel.com) → **Add New… → Project** → importe o repositório
   `rafanunesran/ProfSis3`.
2. **Root Directory: `assinatura`** (clique em *Edit*, ao lado do campo, e escolha a
   pasta). Isso é o que importa mais nesta tela: com a raiz apontando para cá, a
   Vercel enxerga só esta pasta e **não publica uma segunda cópia do site** — o
   SisProf continua morando no GitHub Pages.
3. Framework Preset: **Other**. Não há build command nem output directory.
4. Antes de clicar em Deploy, abra **Environment Variables** e cadastre:

   | Nome | Valor |
   |---|---|
   | `MP_ACCESS_TOKEN` | token de **produção** do Mercado Pago (começa com `APP_USR-`) |
   | `MP_WEBHOOK_SECRET` | a chave secreta do webhook (vem no passo 3) |
   | `FIREBASE_PROJECT_ID` | `profsis3` |
   | `FIREBASE_SERVICE_ACCOUNT` | o JSON inteiro da conta de serviço |
   | `MP_PLANO_APOIASE_ID` | opcional: id do plano de R$ 10 |
   | `MP_PLANO_PROFESSOR_ID` | opcional: id do plano de R$ 20 |
   | `ORIGENS_PERMITIDAS` | opcional: origens que podem chamar o cancelamento, separadas por vírgula (o padrão já inclui `https://rafanunesran.github.io`) |
   | `MP_PACOTES_PIX` | pacotes de apoio no Pix: `apoiase:3:30,professor:3:60,professor:12:240` (plano:meses:valor) |
   | `CRON_SECRET` | segredo da varredura diária. **O nome importa**: só com ele exatamente assim a Vercel manda o cabeçalho de autorização no cron |
   | `DIAS_TOLERANCIA` | opcional: carência usada pela varredura (o painel guarda a que a tela usa) |

   Marque os três ambientes (Production, Preview, Development).
5. **Deploy**. Três endereços nascem daqui (o `vercel.json` traz *rewrites* para que
   cada um responda **com e sem** o prefixo `/api` — assim tanto faz cadastrar o
   endereço do serviço como `https://projeto.vercel.app` ou
   `https://projeto.vercel.app/api`):
   - `https://<seu-projeto>.vercel.app/api/webhook` — o webhook do Mercado Pago
   - `https://<seu-projeto>.vercel.app/api/cancelar` — o cancelamento pedido pelo professor
   - `https://<seu-projeto>.vercel.app/api/pix` — gera o QR Code do Pix
   - `https://<seu-projeto>.vercel.app/api/sincronizar` — o "Já paguei" do professor
   - `https://<seu-projeto>.vercel.app/api/financeiro` — o livro-caixa (só super admin)
   - `https://<seu-projeto>.vercel.app/api/reconciliar` — a varredura diária (roda pelo
     Cron configurado no `vercel.json`, todo dia às 9h UTC; não fica aberta na internet)
6. Abra esse endereço no navegador. Ele responde
   *"SisProf - webhook de assinatura no ar."* — se responder 404, a Root Directory
   não ficou em `assinatura`.

A conta de serviço sai do Console do Firebase → **Configurações do projeto → Contas
de serviço → Gerar nova chave privada**. Cole o JSON inteiro no campo (ou o mesmo
JSON em base64, se o painel estragar as quebras de linha). Essa chave dá acesso
total ao banco: ela vive só nas variáveis da Vercel, nunca no repositório.

O `MP_WEBHOOK_SECRET` você só terá no passo 3 — cadastre um valor qualquer agora e
volte para corrigi-lo depois (Settings → Environment Variables → Edit → **Redeploy**,
porque variável nova só vale no deploy seguinte). Enquanto ele estiver errado, o
webhook recusa tudo com 401, de propósito: um webhook aberto deixaria qualquer
pessoa na internet se declarar assinante do plano Professor.

### Alternativa: Cloudflare Workers

O mesmo código roda como Worker, sem mudar nada:

```bash
npm install -g wrangler
cd assinatura
wrangler login
wrangler deploy                              # usa o wrangler.toml desta pasta
wrangler secret put MP_ACCESS_TOKEN          # e os demais segredos da tabela acima
```

## Passo 3 — apontar o Mercado Pago para o webhook

Mercado Pago → **Suas integrações → sua aplicação → Webhooks/Notificações**:

- URL: o endereço publicado no passo 2 (ex.: `https://sisprof.vercel.app/api/webhook`)
- Eventos: **Assinaturas** (`subscription_preapproval`), **Pagamentos recorrentes**
  (`subscription_authorized_payment`) e **Pagamentos** (`payment`, o Pix)

> Versões anteriores deste passo pediam só os dois primeiros eventos. Sem
> **Pagamentos**, o aviso do Pix nunca era enviado: o dinheiro caía e o plano não
> saía. Hoje o Pix criado pelo `/pix` já pede o aviso direto no webhook
> (`notification_url`), mas marque o evento mesmo assim.
- Copie a **chave secreta** que a tela mostra, guarde como `MP_WEBHOOK_SECRET` e **refaça o
  deploy** (variável de ambiente nova só entra em vigor no deploy seguinte)

O painel do Mercado Pago tem um botão **Simular notificação**: use-o depois de salvar.
Uma simulação bem-sucedida responde 200; 401 quer dizer que o segredo não confere.

## Passo 4 — publicar as Regras do Firestore

O arquivo `firestore.rules` da raiz ganhou três blocos novos. Console do Firebase →
Firestore → Regras → cole o arquivo inteiro → Publicar.

O ponto importante: **ninguém escreve em `assinaturas/<uid>`** — nem o dono da conta.
Só o webhook (que usa conta de serviço e passa por cima das Regras) e o super admin.
Se o professor pudesse escrever o próprio documento, uma linha no console do
navegador bastaria para ele se declarar assinante do plano Professor.

## Passo 5 — cadastrar o endereço do serviço no painel

**Painel Super Admin → 💳 Assinaturas → Endereço do serviço**: cole
`https://<seu-projeto>.vercel.app/api` (sem `/webhook` e sem `/cancelar` — o sistema
completa o caminho).

É isso que faz o botão **Cancelar assinatura** cancelar de dentro do SisProf. Sem
esse endereço o botão continua aparecendo, mas manda o professor cancelar à mão no
painel do Mercado Pago — e nunca diz que cancelou sem ter cancelado.

## Passo 6 — migrar quem foi marcado à mão

O selo de apoiador agora sai **só do pagamento confirmado**. Quem estava marcado à
mão (o campo antigo `contribuidor`) perde o selo no instante em que esta versão entra
no ar, porque aquele campo deixou de conceder qualquer coisa — e deixou por um motivo
concreto: as Regras liberam escrita em `system/*` para qualquer conta logada, então
bastava uma linha no console do navegador para pendurar o selo no próprio nome sem
pagar nada.

**Painel Super Admin → 💳 Assinaturas → 💛 Migrar apoiadores marcados à mão.** Cada
marca antiga vira uma *cortesia registrada* em `assinaturas/<uid>`, com `versaoMs: 0`
— assim a primeira cobrança de verdade substitui a cortesia sozinha. Rodar duas vezes
não duplica nada, e contas sem uid do Firebase são puladas (rode "Sincronizar UIDs"
antes para incluí-las).

## Passo 7 — encerrar o plano antigo de R$ 7,00

No painel do Mercado Pago, cancele as assinaturas do valor antigo. Não é preciso
avisar ninguém à mão: quem pagava vê, ao entrar no sistema, um aviso explicando que a
cobrança foi encerrada e escolhendo entre **continuar no gratuito**, **Apoia-se
(R$ 10)** ou **Professor (R$ 20)**. A escolha fica registrada e o aviso não volta.

## O que concede o apoio (e o que não concede)

| Situação | Selo 💛 | Premium |
|---|---|---|
| Clicou em "Assinar" e o cartão ainda não passou (`pendente`) | não | não |
| Pagamento confirmado pelo Mercado Pago (`ativa`) | sim | só no plano Professor |
| Cobrança do mês falhou (`pausada`) | não | não |
| Cancelou, por conta própria ou pelo Mercado Pago (`cancelada`) | não | não |
| Cortesia concedida pelo super admin | sim | conforme o plano concedido |
| Campo `contribuidor` no perfil, sem pagamento | **não** | **não** |
| Pix aprovado, dentro da validade | sim | conforme o pacote |
| Pix ou cartão vencido além da carência | **não** | **não** |
| Vencido, mas ainda dentro da carência | sim (com aviso na tela) | sim (com aviso) |

A última linha é a que mudou. Existe uma única fonte: `assinaturas/<uid>`, escrito só
pelo webhook (conta de serviço) e pelo super admin. A vitrine "Obrigado a quem é
parça" veio junto: agora mora em `contribuintes/<uid>`, mesma proteção, guardando só
nome abreviado e escola — nem plano, nem valor, nem e-mail.

## O corte por atraso (a parte que não depende de aviso)

O corte por cartão recusado já vinha do webhook. Mas ele depende de o Mercado Pago
**avisar** — e existe um caso que aviso nenhum cobre: a notificação que se perde.
Webhook fora do ar por umas horas, deploy no meio do caminho, evento não reenviado, e
o documento fica `ativa` para sempre. A pessoa segue com premium e selo sem pagar, e
ninguém descobre, porque não existe evento para descobrir.

Por isso o acesso tem **prazo**, e o prazo é conferido em três lugares independentes:

1. **Na tela**, a cada abertura: compara `proximaCobranca` (cartão) ou `validoAte`
   (Pix) com hoje. Vencido além da carência → plano gratuito na hora, premium
   bloqueado, selo removido, tarja de apoio de volta. Não depende de banco nem de
   webhook.
2. **No webhook**, quando o Mercado Pago avisa (cartão recusado, cancelamento).
3. **Na varredura diária** (`/api/reconciliar`), que conserta o banco: derruba quem
   venceu e — importante — **devolve o acesso de quem pagou e cujo aviso se perdeu**,
   perguntando ao Mercado Pago como a assinatura está de verdade.

A **carência** fica em Painel Super Admin → 💳 Assinaturas → *Dias de carência*
(padrão 5). Ela existe porque a cobrança recorrente não cai no minuto exato: o Mercado
Pago tenta de novo por alguns dias, e cortar no primeiro segundo de atraso seria
cortar por causa da fila do banco, não por falta de pagamento. Dentro da carência a
tela **avisa** ("seu acesso continua por 3 dia(s)") em vez de cortar — quem esqueceu
merece o aviso, não a surpresa.

## Pix: apoio sem cartão

O Mercado Pago **não faz cobrança recorrente no Pix** — recorrência automática lá é
cartão, e não há como mudar isso do nosso lado. Então o Pix entra por outro caminho:
**pacote de meses**. O professor paga uma vez, o apoio vale pelo período e vence
sozinho. Nada fica sendo cobrado sem autorização, e não há o que cancelar.

### Onde fica a chave Pix

**Não fica aqui.** Quem recebe é a conta do Mercado Pago do projeto, com a chave Pix
que está cadastrada *lá dentro* (Mercado Pago → Seu perfil → Pix → Minhas chaves).
Nenhuma chave Pix passa por este código nem pelo Firestore: é um dado a menos para
guardar e um a menos para vazar. O que o SisProf faz é pedir ao Mercado Pago "crie um
Pix de R$ 60 para este professor" e mostrar o QR Code que ele devolve.

### Como configurar

1. **Painel Super Admin → 💳 Assinaturas → Pacotes de apoio no Pix**, um por linha,
   sem link nenhum:
   ```
   apoiase;3;30
   professor;3;60
   professor;12;240
   ```
   (plano;meses;**valor total** — R$ 60,00 para 3 meses, não R$ 20,00)
2. Pronto. Não há link de pagamento para criar no Mercado Pago, e **não é preciso
   cadastrar nada na Vercel**: o serviço lê estes pacotes direto do banco.

O valor nunca vem do navegador — se viesse, daria para comprar 12 meses por um
centavo. Ele sai sempre do servidor, e só o super admin consegue alterá-lo: as Regras
do Firestore dão escrita em `assinaturas_config` apenas a ele.

> A variável `MP_PACOTES_PIX` (formato `plano:meses:valor`, separado por vírgula)
> continua existindo como **reserva**, usada só quando o painel não tem pacote
> cadastrado ou o banco não responde. Uma versão anterior a exigia, com a
> justificativa de que "valor que vira acesso não pode morar em documento público" —
> justificativa errada: aquele documento é público para *leitura*. A exigência só
> criava configuração em dois lugares, que discorda em silêncio e faz o professor
> pagar sem receber o crédito.

### Conferir o que o serviço está lendo

```
GET https://<seu-projeto>.vercel.app/api/pix
```

Responde com:

```json
{ "ok": true, "credencial": "ok", "projeto": "profsis3",
  "fonte": "painel", "pacotes": [ { "plano": "professor", "meses": 3, "valor": 60 } ] }
```

- **`credencial`** — se a conta de serviço do Firebase está legível. Quando não está,
  a resposta vem com **503** e o motivo. Isso importa muito: uma credencial torta não
  aparece em lugar nenhum até alguém pagar, porque o webhook só a usa na hora de
  **gravar** o crédito. Foi assim que a de produção passou despercebida.
- **`fonte`** — `painel`, `ambiente` ou `nenhuma`.
- **`pacotes`** — o que o servidor vai cobrar.

Não cobra nada e não expõe nada: plano, meses e valor já aparecem na tela de quem vai
pagar, e a mensagem de erro da credencial nunca carrega o conteúdo dela.

> Uma versão anterior deixava o erro do `JSON.parse` sair na resposta — e a mensagem
> dele inclui um trecho do conteúdo, ou seja, pedaços da chave privada do projeto iam
> para a internet dentro do erro. Hoje o texto é fixo e diz o que fazer.

### Se a credencial estiver torta

Com `credencial` diferente de `ok`, **nada** funciona: webhook não grava, cancelamento
responde 503 e o Pix é recusado de propósito — criar a cobrança seria cobrar sem poder
creditar. Refaça a variável `FIREBASE_SERVICE_ACCOUNT` com o JSON inteiro da conta de
serviço (Console do Firebase → Configurações do projeto → Contas de serviço → Gerar
nova chave privada). O serviço aceita o JSON puro, entre aspas, ou em base64 — com ou
sem quebras de linha.

### O que acontece quando o professor escolhe um pacote

1. A tela chama `POST /api/pix` com o crachá da sessão e o pacote escolhido;
2. o serviço confere quem é, pega o **valor do pacote no servidor** e pede ao Mercado
   Pago um pagamento Pix com `external_reference = uid|plano|meses` e validade de 24h;
3. o QR Code e o "copia e cola" aparecem **dentro do próprio sistema** — sem outra aba;
4. quando o Pix cai, o Mercado Pago avisa o webhook, que credita os meses. A referência
   está garantida, porque fomos nós que criamos o pagamento.

Um `X-Idempotency-Key` acompanha cada pedido: professor clicando duas vezes, ou rede
oscilando, não gera dois Pix cobrando a mesma pessoa.

### Regras que o servidor aplica ao crédito

- só `status: approved` credita — Pix pendente não libera nada;
- pagamento fora dos pacotes cadastrados **não vira plano por acidente** (a conta pode
  receber outras coisas);
- o mesmo Pix avisado duas vezes não credita o dobro (o id do pagamento é a defesa);
- renovar **antes** de vencer soma a partir da data que a pessoa já tinha — ninguém
  perde os dias que faltavam por pagar adiantado.

### Caminho antigo (link de pagamento)

Se o endereço do serviço não estiver configurado, os pacotes ainda funcionam com um
**Link de pagamento** criado à mão no Mercado Pago, como quarto campo da linha
(`professor;3;60;https://mpago.la/xxxx`). Nesse caso o crédito depende de identificar
o pagamento pelo valor e pelo e-mail do pagador, porque o link nem sempre devolve a
referência — é justamente o trabalho que o QR gerado pelo serviço eliminou.

⚠️ Nunca use aqui o link do **plano** (aquele com `preapproval_plan_id`). Assinatura
recorrente só aceita cartão, e quem clicasse em "3 meses / R$ 60" cairia num checkout
de R$ 10 **por mês, no cartão**. O painel recusa salvar assim e a tela esconde o
pacote se a configuração errada já estiver gravada.

## Quando o aviso do Mercado Pago não chega

O plano **não depende só do aviso**. Evento não marcado no painel, segredo trocado,
serviço fora do ar na hora — qualquer tropeço fazia o dinheiro entrar sem o plano sair.
Hoje há três caminhos que perguntam direto ao Mercado Pago, todos passando pelas
mesmas funções do webhook (nada é creditado duas vezes):

1. **"Já paguei — conferir agora"**, no pop-up de apoio, e a espera automática depois
   do checkout/QR: chamam `POST /sincronizar` com o crachá do Firebase. O serviço
   procura os Pix aprovados com o uid na referência (ou pagos com o e-mail da conta) e
   as assinaturas com o uid/e-mail da conta, e credita.
2. **Varredura diária** (`/reconciliar`): antes de cortar quem venceu, passa pelos Pix
   aprovados dos últimos 35 dias e pelas assinaturas autorizadas, e credita o que faltou.
3. **Pagamentos sem dono** (Painel Super Admin → 💳 Assinaturas): o que não deu para
   ligar a ninguém — em geral, quem pagou com um e-mail do Mercado Pago diferente do
   SisProf. "Vincular a uma conta" libera o plano na hora, e o vínculo fica guardado:
   as próximas cobranças da mesma assinatura já acham o dono sozinhas.

Para conferir por que um aviso falhou, veja os logs da função na Vercel: `aviso recusado`
(segredo/assinatura), `nao identifiquei o usuario` (foi para "sem dono") ou
`pagamento fora dos pacotes`.

## Gestão financeira (Painel Super Admin → 💰 Financeiro)

- **Entradas**: cada pagamento do Mercado Pago vira um documento em
  `financeiro_entradas/<id do pagamento>` — bruto, taxa do Mercado Pago, líquido, meio
  (Pix ou cartão), plano e mês (horário de Brasília). Quem grava é só este serviço: o
  webhook quando o aviso chega, a varredura diária (últimos 35 dias) e o botão
  **"Buscar no Mercado Pago"** da tela, que chama `POST /financeiro` (só super admin)
  para o período escolhido. O id do pagamento é a chave, então buscar de novo não duplica.
- **Só o que é do SisProf**: a conta do Mercado Pago pode receber pagamentos de outras
  automações. Entra no livro (e vira plano) apenas o que tem marca do SisProf: o Pix
  gerado pelo `/pix` (referência `uid|plano|meses`), descrição com "SisProf", ou
  cobrança de assinatura de um plano do SisProf — reconhecido por `MP_PLANO_APOIASE_ID`
  / `MP_PLANO_PROFESSOR_ID`, pelo nome do plano conter "SisProf", ou por já estar no
  banco. **Cadastre os dois ids de plano na Vercel** (ou mantenha "SisProf" no nome dos
  planos). Buscar de novo um período apaga do livro o que a versão antiga pegou errado.
- **Custos**: cadastrados na tela (`financeiro_custos/`), com recorrência mensal, anual
  ou única, em real ou dólar (cotação em `financeiro_config/geral`).
- A visão é de **caixa**: custo anual pesa no mês em que é cobrado.
- As Regras deixam só o super admin ler; ninguém escreve entrada pelo navegador.
  **Publique a versão nova de `firestore.rules`** para a tela funcionar.

## Como o cancelamento funciona

O navegador não pode falar com a API do Mercado Pago: o token de produção ficaria no
código, à vista de todos. Então o botão chama `POST /api/cancelar` levando o **ID
token do Firebase Auth** da sessão, e o servidor:

1. confere o crachá contra as chaves públicas do Google (assinatura RS256, `aud`,
   `iss`, `exp` — ver `auth-firebase.mjs`). Confiar no uid que o navegador manda
   deixaria qualquer pessoa cancelar a assinatura de qualquer outra;
2. lê `assinaturas/<uid>` — só a assinatura de quem está pedindo;
3. cancela no Mercado Pago (`PUT /preapproval/<id>`);
4. derruba o plano para gratuito na hora e tira o nome da vitrine, sem esperar o
   webhook voltar. Um aviso atrasado do Mercado Pago não reativa o que a pessoa
   acabou de cancelar (o carimbo de versão cuida da ordem).

## Como ligar uma função nova no plano Professor

No começo da função, uma linha:

```js
function gerarRelatorioTurma() {
    if (!exigirPremium('Relatório automático da turma')) return;
    // ... daqui para baixo, só quem tem o plano Professor
}
```

`exigirPremium` abre o pop-up dos planos já explicando o que foi bloqueado. Para
marcar o botão no menu, use `selosPremiumHtml()`.

**Registro honesto:** esse portão é *regra de uso*, não barreira de segurança — em
aplicativo de navegador, quem entende de console contorna. O que não dá para
contornar é o documento `assinaturas/<uid>`, e é nele que a cobrança se apoia.

## Testes

```bash
node testes/teste-webhook-mp.js     # regras puras: não abre navegador nem rede
node testes/teste-assinatura.js     # a tela, num Chromium com Firebase de mentira
```

## Assistentes autorizados (status do robô para Claude, ChatGPT, Gemini…)

Desde 16/12/2026 este servidor também atende `assistente.mjs` (entrada `api/assistente.js`,
rotas no `vercel.json`). O status e o registro do robô da Sala do Futuro deixaram de ser
públicos nas Regras; um assistente só lê depois que o professor autoriza com o login do EdiProf.

- **Conector (MCP + OAuth):** `https://<servidor>/mcp`. Metadados em
  `/.well-known/oauth-protected-resource` e `/.well-known/oauth-authorization-server`;
  registro dinâmico em `/oauth/registrar`, PKCE S256. O `/oauth/autorizar` manda o professor
  para o EdiProf (`?autorizarAssistente=<pedido>`, tratado por `assistentes.js` do site), que
  pergunta "Autorizar?" e chama `/oauth/aprovar` com o login.
- **Chave:** gerada no Perfil (`/assistentes`, com o login). Vale no `/mcp` e em
  `GET /robo/status?dia=AAAA-MM-DD&formato=texto` com `Authorization: Bearer <chave>`.
- Ferramentas MCP: `status_robo` e `acoes_robo`. Só leitura.
- Coleções (só o servidor; as Regras negam tudo): `assistentes_autorizacoes`,
  `assistentes_tokens` (só o hash do token), `assistentes_clientes`, `assistentes_pedidos`,
  `assistentes_codigos`. Revogar apaga a autorização e os tokens dela.
- Variáveis opcionais: `SITE_EDIPROF` (padrão `https://ediprof.vercel.app`) e
  `ASSISTENTE_BASE` (endereço público deste servidor, se o host da requisição não servir).
- Teste: `node testes/teste-assistente-mcp.js`.

### Ferramentas de escrita (16/12/2026, noite)

O professor pediu "liberdade completa": o assistente faz a parte de IA com a assinatura dele e
grava no EdiProf. `edi-dados.mjs` dá ao conector: `aulas_do_dia`, `ler_edi`,
`salvar_registro_aula`, `alterar_edi`, `desfazer_edi` e `robo_refazer` (marca v:false/true em
robo_sync.feitos; a marca mais nova vale no aparelho). Só a camada EM CLARO
(`CAMPOS_NUVEM`, igual ao shared.js, conferido no teste). A camada pessoal (estudantes,
chamada, notas, tutoria) é cifrada no aparelho e nunca passa pelo servidor. Escrita depende
de `podeAlterar` na autorização (padrão sim; caixa "pode alterar" no Perfil). Cada gravação
guarda o valor anterior em `assistentes_historico`.
