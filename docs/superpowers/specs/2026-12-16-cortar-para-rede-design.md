# Cortar para a Rede Minas no meio da grade — desenho

Aprovado pelo usuário em 2026-12-16 ("ok").

## Por quê

Hoje a grade do dia é uma faixa só: a Rede Minas fica no ar antes do primeiro item e depois do último (R6), e todo buraco
antes de um item FIXO vira contingência (R3). A programação de alguns dias é fragmentada. O exemplo do usuário é um
sábado com:

- um programa às 8h;
- a volta para a Rede Minas às 9h;
- o resto da programação só às 14h.

Montado hoje, o buraco das 9h às 14h vira **cinco horas de contingência** no ar, e não a Rede Minas.

O pedido do usuário (2026-12-16): "preciso ter uma função na parte de montagem de grade para 'cortar para rede' aonde eu
coloco esse período que vai estar em rede".

## Objetivo

Um terceiro tipo de item na grade, **Rede Minas**, ao lado de Gravado e Ao vivo. Ele põe a Rede Minas no ar no início
dele e a deixa no ar até o horário do próximo item FIXO.

A grade do exemplo:

| Início | Item |
| --- | --- |
| 08h00 fixo | Programa |
| 09h00 fixo | Rede Minas |
| 14h00 fixo | Programa |
| ... | ... |

## Regras

- **Início.** O item Rede Minas tem início **fixo** ou **em seguida**, como os outros itens.
  - Se é fixo e o programa anterior acabou antes (às 8h52, por exemplo), a sobra até as 9h00 é contingência, como hoje
    (R3).
  - Se é em seguida, a Rede Minas entra quando o item anterior acaba (às 8h52).
- **Fim.** A Rede Minas fica no ar até o horário do **próximo item FIXO**. Por isso o item seguinte ao Rede Minas
  **precisa ser FIXO**; a validação recusa um item EM SEGUIDA depois dele com um problema novo.
- **Rede Minas como último item** (decisão minha): a grade acaba no início dele, e a Rede Minas fica no ar como depois
  de qualquer último item (R6). Serve para "volta para a rede às 9h" no fim do dia (a sobra antes das 9h é
  contingência, R3) e para o operador apagar o resto do dia com a Rede Minas já no ar: a edição apaga os itens
  seguintes, e a grade acaba ali.
- **Entrada.** No meio da grade, a Rede Minas entra com a transição do item (corte, fade ou stinger), como os outros
  itens. Como último item, ele não tem trecho próprio, e a Rede Minas que fecha a grade entra sempre com corte.
- **Corte por FIXO.** Se o item anterior passa da hora, o item Rede Minas FIXO o corta na hora, como qualquer FIXO (R1,
  R4).
- **Contingência antes dele.** Com a contingência no ar antes de um item Rede Minas EM SEGUIDA (por exemplo, depois de
  uma live que caiu), vale a regra da branch `feat/contingencia-fim-do-video`: a contingência sai no fim do vídeo da
  vez. Antes de um item Rede Minas FIXO, o FIXO corta na hora.
- **Pulado.** Um item Rede Minas que não cabe antes do próximo FIXO (início ≥ próximo FIXO) é `pulado`, como os outros
  itens.
- **Sem arquivo, GC nem gravação.** O item Rede Minas não tem arquivo, GCs nem `gravar`. As gravações soltas seguem
  valendo na hora que estiverem marcadas.
- **O playout segue ligado durante a rede.** A grade continua `noAr`:
  - o vigia segue vigiando o vMix;
  - o próximo item é pré-carregado 2 min antes, como hoje;
  - o resumo de "fim da grade" só vai no fim do dia.
- **Falha.** Se o vMix não põe a Rede Minas no ar, o executor tenta a tela de segurança, como hoje (`fonteFixaFalhou`,
  aviso `Rede Minas falhou → tela de segurança no ar`).

## O que o operador vê

- **Grade modelo e grade da data.** No diálogo do item, uma terceira opção de tipo, "Rede Minas". Ela mostra só o nome,
  o início e a transição. Some o resto: arquivo/pasta, cortes, input, limite, reserva, GCs e gravar. O nome vem
  preenchido com "Rede Minas" e pode mudar.
- **Lista de itens.** O item aparece como os outros, com o tipo "Rede Minas" no lugar de "Gravado"/"Ao vivo".
- **No ar e avisos.** O texto do que está no ar, durante o item Rede Minas: `Rede Minas no ar até 14h00 (Programa)`, no
  mesmo formato da contingência (`contingência no ar até HHhMM (próximo)`). A Rede Minas do fim do dia segue
  `Rede Minas no ar`.
- **Registro.** O item Rede Minas tem a linha dele, com previsto × real (início e fim), como os outros itens.
- **Conferência.** Não há o que conferir no item Rede Minas (não tem arquivo nem input próprio).

## Abordagens

- **A. Um item "Rede Minas" que vai até o próximo FIXO (escolhida).** Cabe no modelo da grade como ela é: o motor já
  tem a fonte `redeMinas` e já sabe cortar para ela; o fim vem do próximo FIXO, que já existe na grade.
- **B. Um período com hora de início e de fim.** A hora de fim repetiria o horário do próximo programa e poderia
  contradizê-lo (fim às 14h00, programa às 13h55).
- **C. Encerrar a grade às 9h e abrir outra às 14h.** O resumo de "fim da grade" iria às 9h, o vigia pararia por cinco
  horas e o operador armaria duas vezes no dia.

## Fora do escopo (decisões minhas, para revisar)

- GCs por cima da Rede Minas.
- Detecção de sinal na entrada da Rede Minas (hoje não existe, nem no fim do dia).
- Um item Rede Minas em seguida de outro item Rede Minas. É permitido (o segundo precisa ser FIXO, pela regra do fim),
  mas não ganha tratamento especial.

## Anti-objetivos

- O trecho em rede **nunca** vira contingência.
- A grade **nunca** dá "fim da grade" (fase `encerrada`, resumo no Telegram) num item Rede Minas que tem outro item
  depois dele.

## Restrições

- `api/src/motor` é puro: sem E/S, sem relógio do sistema.
- Textos para o operador em português; horas com `hora()` do motor ("14h00").
- A grade já salva no banco (modelos e grades das datas) segue lendo igual: o tipo novo só acrescenta.
- A branch sai de `feat/contingencia-fim-do-video` (as duas mexem na linha do tempo) e entra no `main` depois dela.

## Onde mexe

- **Motor** (`api/src/motor`): o tipo do item (`tipos.ts`), a validação (`validar-grade.ts`), a linha do tempo
  (`linha-do-tempo.ts`), o estado desejado, o executor (onde ele trata o tipo do item), os avisos (`avisador.ts`), os
  conflitos e o registro.
- **Serviço** (`api/src/grades`, `api/src/conferencia`, `api/src/runtime`): o tipo do item do modelo e da grade, a
  leitura do banco, a validação, o armar (o que se congela do item), a ida para o motor (`para-o-motor.ts`), o plano, os
  textos dos problemas, a conferência e a grade do ensaio (`grade-json.ts`, `ensaio.ts`).
- **Telas** (`web/src`): os tipos da API, o diálogo e o formulário do item, a validação da tela, a lista de itens, os
  selos, a tela No ar, a semana e o continuar.
- **Documentos:** o desenho principal (R6, §6.3), `api/ENSAIO.md` (um passo com um item Rede Minas no meio) e o vault
  (`Motor da grade`, `Visão geral`, `Telas`, `Decisões`), fora do git.

## O que fica para quem constrói

- Os nomes do tipo e do problema de validação novos.
- O que o armar congela do item Rede Minas.
- Como a tela esconde os campos que não valem para a Rede Minas.
