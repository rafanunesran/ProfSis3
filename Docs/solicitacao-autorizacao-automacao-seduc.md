# Minuta — Nova submissão: autorização de automações junto à SED / Sala do Futuro (COEGD/SEDUC)

> **Como usar:** preencha os campos entre colchetes, revise e envie pelo mesmo canal do
> processo SEI 015.00482917/2026-41 (de preferência como documento juntado a esse processo,
> para a Coordenadoria ver o histórico). **Nada deve ser ligado na Sala do Futuro até chegar
> a resposta.** Guarde o novo número/protocolo junto com o parecer de 04/12/2026.

---

**Assunto:** Nova submissão, nos termos do condicionante "Proibição de Integração Futura"
do Parecer Técnico e Despacho Autorizativo do Processo SEI 015.00482917/2026-41 —
autorização de rotinas de automação junto à Secretaria Escolar Digital e à Sala do Futuro,
e comunicação prévia de nova hospedagem

**À** Coordenadoria Geral de Estratégia e Governança Digital — COEGD/SEDUC
**Equipe de Segurança da Informação — COEGD/FDE**

**De:** Rafael N Figueiredo, Professor, RG [nº]
**Unidade:** E.E. PEI Professora Francisca Lisboa Peralta — [código CIE], Diretoria de Ensino — Região de Osasco
**Contato:** [e-mail institucional] — [telefone]
**Data:** [dd/mm/aaaa]

---

## 1. Referência

Por meio do Parecer Técnico e Despacho Autorizativo de 04/12/2026 (Processo SEI
015.00482917/2026-41), essa Coordenadoria autorizou o uso do sistema de apoio pedagógico
**ProfSis3 (EdiProf)** como ambiente isolado, condicionando a reintrodução de extensões de
navegador, robôs, scripts de automação ou qualquer interface de consulta/extração automática
junto aos sistemas da SEDUC ou da FDE a **nova submissão e autorização prévia**.

Em cumprimento a esse condicionante, submeto a presente solicitação **antes** de
desenvolver ou ativar qualquer rotina dessa natureza. Até a manifestação desta
Coordenadoria, o ProfSis3 permanece exatamente como autorizado: sem nenhuma integração.

Aproveito para comunicar previamente, conforme o condicionante "Responsabilidade pelo
Tratamento", a alteração de hospedagem descrita no item 4.

## 2. Objeto do pedido

Solicito autorização para que o ProfSis3 execute **rotinas de automação, operadas
exclusivamente pelo próprio servidor solicitante, com suas credenciais pessoais, sobre os
seus próprios registros e turmas** na Secretaria Escolar Digital (SED) e na Sala do Futuro.

A autorização é pedida de forma ampla, abrangendo **toda e qualquer automação futura**
dentro das finalidades e salvaguardas descritas neste documento. Para facilitar a análise,
as rotinas previstas estão listadas a seguir, agrupadas por categoria.

### 2.1 Lançamentos (escrita)

| Rotina | O que faz | Frequência estimada |
|---|---|---|
| Frequência | Transfere para a SED/Sala do Futuro a frequência já registrada pelo professor no ProfSis3 | Diária, após as aulas |
| Registro de aulas | Lança o conteúdo/habilidade da aula a partir do plano de aula do professor | Diária ou semanal |
| Notas e avaliações | Lança as notas bimestrais e de atividades já calculadas e conferidas pelo professor | Por bimestre / por atividade |
| Correção de atividades | Lança a nota/devolutiva de atividades da Sala do Futuro já corrigidas pelo professor | Conforme demanda |
| Tutoria e projetos | Registra atendimentos de tutoria e demais registros pedagógicos do professor | Semanal |

### 2.2 Consultas (leitura, restritas às turmas do solicitante)

| Rotina | O que faz | Frequência estimada |
|---|---|---|
| Pendências e prazos | Verifica lançamentos pendentes, prazos de fechamento e atividades a corrigir, e avisa o professor | Até 2 vezes ao dia |
| Lista de estudantes | Atualiza nome e situação de matrícula (ativo, transferido, remanejado), substituindo a importação manual de arquivo já autorizada | Semanal |
| Conferência | Compara o que foi lançado na SED com o registro do professor e aponta divergências | Após cada lançamento |
| Relatórios | Baixa relatórios e comprovantes do próprio professor (frequência, notas, diário) para arquivo pessoal | Por bimestre |

### 2.3 Automações futuras

Rotinas novas, não listadas acima, que se enquadrem nas mesmas finalidades (registros
pedagógicos do próprio professor, sobre suas próprias turmas) e respeitem **todas** as
salvaguardas do item 3. Para cada rotina nova, comprometo-me a **comunicar previamente** a
esta Coordenadoria a sua descrição e a frequência de execução, e a não ativá-la se houver
manifestação contrária no prazo que esta Coordenadoria indicar.

## 3. Salvaguardas técnicas e de segurança

1. **Uso exclusivamente pessoal.** As rotinas atuam somente com a conta do próprio
   solicitante e somente sobre suas turmas. Não haverá oferta do recurso a outros
   professores sem nova submissão.
2. **Interface oficial, como usuário comum.** As rotinas utilizam a mesma interface web que
   o professor usa (navegador automatizado), sem engenharia reversa de APIs, sem contornar
   autenticação, captcha ou controles de acesso, e sem acesso a dados de outras turmas ou
   unidades.
3. **Credenciais.** A senha não é armazenada no ProfSis3 nem no banco de dados do sistema.
   Fica apenas na máquina de automação (item 4), cifrada em repouso, legível só pelo
   processo de automação. Se a SED exigir segundo fator ou confirmação, a rotina para e
   aguarda o professor. Não há captura de credenciais de terceiros.
4. **Confirmação humana nos lançamentos.** Toda rotina de escrita (item 2.1) gera antes uma
   prévia do que será lançado; o lançamento só ocorre após o professor conferir e confirmar.
   O professor continua sendo o responsável pelo conteúdo lançado.
5. **Baixo volume e sem sobrecarga.** Execução sequencial (uma sessão por vez), intervalo
   mínimo de [3] segundos entre ações, horários fora de pico ([ex.: 19h às 23h]) e limite
   diário de execuções. Nada de consultas em massa ou paralelas.
6. **Identificação e auditoria.** Registro (log) de cada execução — data, hora, rotina,
   resultado — guardado por [12 meses] e disponível a esta Coordenadoria mediante pedido.
7. **Interrupção imediata.** Botão de desligamento geral das automações. As rotinas serão
   suspensas imediatamente a pedido da SEDUC/FDE, em caso de mudança na plataforma, ou
   diante de qualquer erro.
8. **Mesmos dados já autorizados.** Continuam **não** armazenados RA, dígito, data de
   nascimento e e-mails institucionais dos estudantes. A automação apenas transporta, entre
   o professor e a SED, informações que o próprio professor produz ou já lança manualmente.
9. **Demais condicionantes do parecer de 04/12/2026** permanecem integralmente observados
   (caráter auxiliar, controle de acesso, HTTPS e criptografia em repouso, descarte ao fim
   do ano letivo).

## 4. Comunicação prévia de nova hospedagem

Para executar as rotinas, será utilizada uma máquina virtual em nuvem, **dedicada e de uso
exclusivo do solicitante**:

| Item | Descrição |
|---|---|
| Provedor | Oracle Cloud Infrastructure (camada gratuita "Always Free") |
| Região | [São Paulo (sa-saopaulo-1) — dados mantidos no Brasil] |
| Máquina | VM Ampere A1 (ARM), Ubuntu 24.04 LTS |
| Acesso | Somente por chave SSH do solicitante; sem senha; firewall fechado a acessos externos, exceto o estritamente necessário |
| Software | Navegador automatizado (Playwright/Chromium em modo headless) e agendador do sistema |
| Dados na máquina | Credencial cifrada do próprio professor, fila de lançamentos aguardando confirmação e logs; sem cópia do banco de dados do ProfSis3 |
| Atualizações | Atualizações automáticas de segurança do sistema operacional |

As demais partes do ProfSis3 seguem na hospedagem já informada no processo original.

## 5. Pedido

Ante o exposto, solicito:

1. a **análise técnica** das rotinas e salvaguardas descritas;
2. a **autorização** para a execução das rotinas dos itens 2.1 e 2.2 e, nas condições do
   item 2.3, de automações futuras de mesma finalidade, mediante comunicação prévia;
3. caso não seja possível autorizar todas, a **autorização parcial** das que forem
   consideradas adequadas, com as condições que esta Coordenadoria definir (ex.: somente
   consultas, somente determinados horários, limites de volume);
4. o **registro da comunicação** da nova hospedagem (item 4);
5. se houver, a indicação de **canal ou interface oficial** (API, exportação, integração
   homologada) que a SEDUC prefira que seja utilizada no lugar da automação pela interface web.

Coloco-me à disposição para demonstrar as rotinas em ambiente de teste, fornecer o código e
a documentação técnica e implementar os ajustes que forem determinados.

Respeitosamente,

**Rafael N Figueiredo**
Professor — E.E. PEI Professora Francisca Lisboa Peralta
[e-mail institucional] — [telefone]
