# Minuta — Comunicação prévia de alteração de hospedagem (robô da Sala do Futuro)

> Enviar nos autos do Processo SEI 015.00482917/2026-41, em referência ao parecer
> complementar -C01. Preencha os campos entre colchetes.

**Assunto:** Comunicação prévia de alteração da infraestrutura de execução das rotinas de
automação autorizadas no parecer complementar SEI 015.00482917/2026-41-C01

**À** Coordenadoria Geral de Estratégia e Governança Digital — COEGD/SEDUC
**Equipe de Segurança da Informação — COEGD/FDE**

Em atenção ao condicionante "Responsabilidade pelo Tratamento", comunico que as rotinas de
automação autorizadas no parecer complementar de 06/12/2026 deixarão de ser executadas na
máquina virtual da Oracle Cloud (região São Paulo) e passarão a ser executadas **no
computador pessoal do próprio servidor**, em território nacional, nas seguintes condições:

| Item | Descrição |
|---|---|
| Equipamento | Computador pessoal do servidor, sistema Windows, de uso individual |
| Execução | Tarefa agendada do Windows, sob o usuário do próprio servidor, somente com a sessão dele aberta |
| Credenciais | Cifradas pela proteção de dados do Windows (DPAPI), legíveis apenas pelo usuário do servidor; não armazenadas no banco de dados do ProfSis3 |
| Rede | Nenhuma porta de entrada aberta; o equipamento apenas acessa a interface web oficial, como o servidor faria manualmente |
| Salvaguardas | Mantidas integralmente: prévia e confirmação expressa antes de cada escrita, sessão única, intervalo mínimo de 3 segundos, horários de menor demanda ([19h às 23h]), logs de auditoria por 12 meses, interrupção imediata (kill switch) e restrição às turmas do servidor |
| Dados | Mantido o descarte de RA, dígito, data de nascimento e e-mails dos estudantes |

A máquina virtual da Oracle Cloud registrada no parecer [não chegou a ser criada / será
desativada em dd/mm/aaaa].

Respeitosamente,

**Rafael N Figueiredo**
Professor — E.E. PEI Professora Francisca Lisboa Peralta
[e-mail institucional] — [telefone]
