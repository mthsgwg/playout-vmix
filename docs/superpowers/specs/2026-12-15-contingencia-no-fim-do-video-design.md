# A contingência sai no fim do vídeo — desenho

Aprovado pelo usuário em 2026-12-15 ("sim").

## Por quê

A contingência da máquina do ar é uma **lista do vMix** (`CONTINGENCIA`) com vídeos de durações variadas. Hoje o playout
tira a contingência do ar no segundo exato que a regra manda, sem olhar o vídeo: o vídeo da vez é cortado no meio. No
domingo 13/12, por exemplo, a Missa acabou 10:54:19 e o item seguinte entrou 10:55:19, os 60 s da regra da queda.

O pedido do usuário (2026-12-14): "deve se esperar pelo menos 1 minuto, se o video tiver 30s deve esperar rodar outro na
sequencia [...] não podemos cortar o video no meio".

## O que o usuário decidiu

- **2026-12-14:** as regras da queda ficam: 15 s de imagem parada, depois contingência, e a live encerrada 60 s depois
  da queda (§6.5 do desenho principal). O "pelo menos 1 minuto" é esse.
- **2026-12-15:** a live que **chega** ou **volta** com a contingência no ar também espera o fim do vídeo, mesmo
  atrasando o começo (ou a volta) da live.
- **2026-12-15:** a abordagem A (abaixo).
- Já decidido antes (§6.4): no horário de um item FIXO, corte seco, mesmo no meio de uma peça.

## Objetivo

Uma regra só: **a contingência no ar sai no fim do vídeo da vez da lista. Só um horário FIXO corta na hora.** Os itens
seguintes andam junto, e a tela, os avisos e o registro mostram os horários já com a espera.

| Saída da contingência | Hoje | Com este desenho |
| --- | --- | --- |
| A live chega (contingência no ar esperando por ela) | entra na hora | entra no fim do vídeo |
| A live volta depois de uma queda (até 60 s) | volta na hora | volta no fim do vídeo |
| A live chega de novo depois de um pisco | entra na hora | entra no fim do vídeo |
| A reserva, no fim da paciência (5 min) | entra na hora | entra no fim do vídeo |
| Live encerrada (60 s depois da queda) → próximo EM SEGUIDA | entra aos 60 s | entra no fim do vídeo que roda aos 60 s |
| Limite da live com a contingência no ar → próximo EM SEGUIDA | entra no limite | entra no fim do vídeo |
| Último item acabou com a contingência no ar → Rede Minas | entra na hora | entra no fim do vídeo |
| Horário de um item FIXO (inclui a sobra antes dele, R3) | corta na hora | corta na hora (igual) |

## Fora do escopo (decisões minhas, para revisar)

- **A contingência que o executor põe por conta própria** como camada de segurança (vMix sem resposta, arquivo que não
  entra, a regra "quase no fim" ao retomar um gravado com menos de 30 s): segue como hoje. A linha do tempo não a
  conhece, e é caminho de falha, raro.
- **A entrada da contingência** segue como hoje: ela entra onde a lista está (o adaptador dá `Play` e nunca `Pause`, então
  a lista segue rodando fora do ar). Fazer a contingência entrar no começo de um vídeo é outro pedido.
- **Sem teto para a espera de um vídeo de verdade:** um vídeo longo na lista atrasa a grade o mesmo tanto. O conteúdo da
  lista é do operador. Só uma leitura suspeita é descartada (§2, a guarda).
- **O fim do vídeo é cortado, não o começo do seguinte:** a saída é marcada um pouco antes do fim previsto (§2), e perde-se
  no máximo esse tanto do fim do vídeo, em geral o fade ou o quadro final. Marcar no fim exato poria no ar até ~½ s do
  vídeo seguinte: o ciclo do executor é de 250 ms, o corte faz duas chamadas ao vMix e a conta do fim sai um pouco
  atrasada.

## Anti-objetivos

- Um corte que já foi ao ar **nunca** é desfeito por uma leitura da lista que chega depois (seria voltar à contingência
  no meio do programa seguinte).
- A contingência **nunca** fica presa no ar: sem leitura da lista, ou com uma leitura suspeita, ela sai na hora de hoje;
  e, com qualquer leitura, nunca mais que 10 min + 2 s depois dela (o limite absoluto, §2).

## Restrições

- `api/src/motor` é puro: a hora em que o vídeo acaba chega ao motor como fato, igual ao sinal das lives.
- **Não verificado no vMix 29 do ar:** que o `<input>` da lista traz `state="Running"` e `position`/`duration` (ms) do
  **vídeo da vez**, com a `position` voltando a zero a cada vídeo (fórum do vMix). Pedida ao usuário a linha `<input`
  da lista no XML da máquina do ar. Também não se sabe se o input está configurado no vMix para pausar ou recomeçar
  quando sai do ar.
- O runtime lê o vMix a cada 250 ms, mas a leitura (`lerSinais`) espera o detector de sinal, que tira snapshots enquanto
  o áudio de uma live está zerado: justamente quando a contingência está no ar por uma queda. Aí a leitura sai mais ou
  menos a cada 1 s, e pode demorar até ~5,5 s.
- A lista roda o dia inteiro fora do ar: anotar cada vídeo fora do ar daria milhares de fatos por dia.

## Abordagens

- **A. A grade sabe quando o vídeo acaba (escolhida pelo usuário).** O runtime lê a posição e a duração do vídeo da vez
  e anota um fato com a hora em que ele acaba; o motor empurra a saída da contingência para essa hora, e os itens
  seguintes andam junto. A tela mostra a hora certa do próximo item; o corte é marcado antes, para o fim do vídeo.
  Depende de o vMix dar posição e duração da lista.
- **B. O corte espera o vídeo trocar.** A grade manda sair na hora de hoje; o executor segura o corte até o título da
  lista mudar e anota quando saiu. Não precisa da duração, mas a tela só sabe a hora do próximo item depois que ele
  entra, e a troca só é vista depois de acontecer (até ¼ s do vídeo seguinte vai ao ar).
- Descartada: deixar o vMix decidir o corte (gatilhos do input). O playout perderia a hora e não daria para testar.

## Desenho

### 1. O que o runtime observa

- A cada leitura do estado do vMix em `lerSinais`, logo depois do `estado()` e antes do detector: se o input da
  contingência (achado como hoje, `acharInput` com a referência da configuração) está **no programa**
  (`estado.ativo === input.number`), com `state` `Running` e `duracaoMs > 0`, o vídeo da vez é
  `inicio = lido − posicaoMs` e `fim = inicio + duracaoMs`, com `lido` = o meio entre a partida do pedido e a chegada da
  resposta (o vMix mediu a posição em algum ponto dessa janela).
- **Leitura lenta:** uma leitura de mais de **400 ms** (da partida à chegada) não conta: nenhum fato, nada no log. O
  `lido` erra até metade do tempo da leitura; com até 200 ms, o fim do mesmo vídeo não muda mais que os 500 ms abaixo, e
  um fato novo dele seria, para a conferência (§2), um salto.
- **Posição parada:** com `state` `Running` e a `position` parada (disco ou decoder travado), o fim anda com o relógio e
  cada leitura daria um fato novo. A cada 4 s ou mais de leituras, a posição que andou menos que metade do tempo está
  parada, e a leitura conta como sem leitura (motivo `posição parada`) até ela andar de novo. A conta recomeça com outro
  vídeo (a duração muda ou a posição volta), com a lista fora do programa ou sem leitura, e a cada grade. Com um vídeo
  parado, a contingência fica no máximo até o fim que as últimas leituras boas deram: o resto daquele vídeo (≤ 10 min),
  mais os 4 s a 8 s até a posição ser vista parada; e nunca depois do limite absoluto (§2).
- O motor anota um fato novo `{ tipo: 'videoDaContingencia', inicio, fim, em }` só quando `fim` difere do último
  anotado em mais de **500 ms**: vídeo novo, o mesmo vídeo de novo (lista de um arquivo só), pausa e volta, ou um salto
  feito pelo operador. O `em` é a chegada da resposta, quando o fato passa a ser sabido (não o `lido`): um fato anotado
  com um instante do passado poderia mudar uma saída que já foi ao ar. Fora do programa, nada é anotado.
- O fato é guardado como os outros (tabela `fatos`, JSON): vale para o motor que nasce depois de um reinício e para o
  registro.

### 2. A regra da saída (motor)

Uma função pura: dado `t`, o instante em que a regra de hoje tira a contingência do ar, devolve quando ela sai de fato.
Em cada instante `x` ela só usa os fatos de vídeo com `em ≤ x`, **o que se sabia em `x`**. É isso que garante o
anti-objetivo: um fato que chega depois nunca muda uma saída que já passou.

**A primeira conta, no instante `t`,** com o último vídeo sabido em `t` (o fato de maior `em` com `em ≤ t`):

1. **Vídeo no meio:** ele ainda roda em `t` (`inicio < t < fim`): a saída é marcada para o fim dele (com a antecipação,
   abaixo) e conferida ali (a conferência, abaixo).
2. **O vídeo seguinte ainda não foi lido:** ele acabou menos de **2 s** antes de `t` (o seguinte já começou, mas a
   leitura ainda não o viu; durante a queda de uma live as leituras saem a cada 1 s ou mais). A primeira conta é refeita
   em `fim + 2 s`, com o que se sabia então: lido o vídeo seguinte, ele está no meio (regra 1); sem leitura, sai ali.
3. **Nada sabido:** nenhum vídeo lido, ou o último acabou há mais tempo. Sai em `t`, como hoje.

**A conferência, no fim marcado,** com os fatos de `em` até ele. Aqui só vale isto, **nunca a regra 2**: no fim de um
vídeo o seguinte acabou de começar, e esperar a leitura dele faria toda saída esperar mais um vídeo inteiro.
- Nenhum fato mais novo que o do vídeo: sai no fim marcado.
- Um fato mais novo cujo vídeo começou (o `inicio` calculado, não o `em` da leitura) **até 1 s antes** do fim previsto,
  ou depois: é o vídeo seguinte, a lista trocou na hora prevista (a conta do fim carrega o erro da leitura). Sai no fim
  marcado.
- Um fato mais novo cujo vídeo começou mais de 1 s antes do fim previsto: o vídeo não rodou como previsto (pausa e
  volta, salto do operador, lista que trocou bem antes). Vale a regra 1 com esse vídeo: se ele está no meio, a saída vai
  para o fim dele e é conferida de novo; se já acabou, vale a primeira conta (regras 2 e 3) a partir dali.

**A antecipação:** o fim marcado é o fim previsto do vídeo menos **300 ms** (o ciclo de 250 ms mais o tempo do corte); se
a transição da saída é um fade, menos também a duração dele, para o fade acabar com o vídeo. Nunca antes de `t`:
`max(t, fim − antecipação)`. Num stinger, só os 300 ms (o vMix não diz quando o stinger corta).

**A guarda:** um vídeo lido com mais de **10 min** não é levado em conta (vale a regra 3, e sai uma linha no log). Protege
de uma leitura errada (por exemplo, a duração da lista inteira no lugar da do vídeo da vez) que prenderia a contingência
no ar.

Sempre: nunca depois do próximo horário FIXO (`min(saída, próximo fixo)`), e nunca depois de **`t` + 10 min + 2 s** (o
vídeo mais longo que a guarda aceita, mais a leitura do seguinte), o limite absoluto. Uma saída normal acaba antes dele
(a regra 1 no fim de um vídeo que já rodava em `t`; a regra 2 no fim do seguinte, lido até 2 s depois); ele vale quando
os fatos não param de empurrar a saída, como uma posição parada que o runtime ainda não viu (§1).

Para o futuro, a função vale como está: o motor só sabe o vídeo que roda agora, então projeta a saída no fim dele, se
ele passa de `t`, e em `t` se não passa. A cada vídeo novo a projeção se acerta (como já acontece com o sinal: o futuro
assume que o último observado persiste).

### 3. Onde a regra entra na linha do tempo

Na janela da live (`trechoLive` e `planoDeEspera`, `api/src/motor/linha-do-tempo.ts`):

- **ESPERANDO, chega o sinal com a contingência no ar:** uma espera como a de CONFIRMANDO. O plano de espera segue, e a
  live entra em `saída(chegada do sinal)`. Um `ausente` antes disso volta a ESPERANDO sem mudar nada no ar. A live conta
  como começada (R2) como hoje, `liveEstavelMs` depois da chegada do sinal. Se a reserva também tiver chegado a hora
  nesse mesmo fim de vídeo, a live ganha.
- **CAÍDA, o sinal volta:** a mesma espera. Um `ausente` antes do fim do vídeo volta a CAÍDA (a mesma queda e o mesmo
  prazo de encerramento). Se o sinal voltou antes dos 60 s e o vídeo acaba depois deles, a live volta no fim do vídeo:
  ela voltou dentro do prazo. (Decisão minha.)
- **CAÍDA sem volta:** encerrada em `queda + 60 s` como hoje, mas a janela acaba em `saída(queda + 60 s)` e a contingência
  cobre até lá. O sinal que volta depois dos 60 s, durante a espera do vídeo, não traz a live de volta (encerrada, como
  hoje).
- **Pisco, de volta a ESPERANDO:** como o primeiro caso.
- **Plano de espera:** a reserva entra em `saída(fim da paciência)`, não mais no fim da paciência. A emissão da espera e
  a conta de "a reserva está no ar?" (R1) usam a mesma conta, como hoje.
- **Fim da janela com a contingência no ar:** se é o próximo FIXO, corta nele. Se é o limite da live, a janela acaba em
  `saída(limite)`: ela passa do limite pelo tempo da espera, e o próximo EM SEGUIDA começa ali. (Decisão minha.)

Fora da live nada muda: a sobra antes de um FIXO (R3) corta no FIXO; o gravado não tem contingência na linha; a Rede
Minas depois do último item começa no fim da última janela, que já traz a espera.

### 4. O que muda em volta

- **Avisos:** "contingência no ar até HH (próximo)" já usa o fim do segmento e passa a mostrar a hora com a espera; os de
  "chegou" e "voltou" contam da entrada da live, que já vem depois da espera. Só testes.
- **Tela "No ar", plano e registro:** vêm da linha do tempo. O registro de um dia passado sai igual a cada vez, porque a
  regra só usa o que se sabia em cada instante.
- **Edição da grade em andamento** e **fim da grade** (`encerrado`) usam a linha com os fatos: nada a fazer.
- **Desenho principal:** §6.4 e §6.5 ganham uma nota apontando para este (por exemplo "com a contingência no ar, a live
  entra na hora" passa a "no fim do vídeo da vez").
- **Ensaio de bancada** (`api/ENSAIO.md`, numa máquina fora do ar): uma lista de contingência com um vídeo de 30 s e um
  de 10 s; derrubar a live e ver o próximo item entrar no fim de um vídeo depois do minuto; devolver o sinal no meio de
  um vídeo e ver a live entrar no fim dele; um FIXO no meio de um vídeo corta na hora.

### 5. Antes de ir ao ar

- Conferir com a linha `<input` da lista no XML da máquina do ar: `type="VideoList"`, `state`, e `position`/`duration`
  do vídeo da vez, em ms. Se o vMix não der a duração do vídeo da vez, a regra cai sempre no caso 3 (a saída de hoje): o
  desenho volta para cá antes de construir o resto.
- Uma linha no log quando a contingência está no programa e não dá para ler o vídeo da vez (sem duração ou parada), uma
  vez por sequência, para o problema não passar calado.

## Testes

- **Motor, a regra da saída:** cada caso (vídeo no meio, vídeo seguinte não lido, nada sabido, a conferência com o
  seguinte lido antes do fim marcado e com uma troca mais de 1 s antes, antecipação com corte e com fade, a guarda dos
  10 min, teto do FIXO) e o "sabido em `x`": um fato anotado depois de uma saída não a muda. Uma saída em cadeia
  (conferências seguidas) sempre termina.
- **Motor, linha do tempo:** uma linha por caso da tabela do objetivo, mais o `ausente` durante a espera, o sinal que
  volta antes dos 60 s com o vídeo acabando depois, e a janela que passa do limite.
- **Simulação** (`simulacao.spec.ts`): um domingo com a lista de vídeos de 30 s e 45 s, uma queda de live e uma volta no
  meio de um vídeo.
- **Runtime:** com o vMix falso trazendo uma lista com posição e duração que andam, os fatos saem só com a contingência no
  programa e só quando o fim muda mais de 500 ms.

## Fica para quem constrói

- Os nomes internos, onde mora a função da saída, e se a espera do sinal reaproveita a fase CONFIRMANDO ou ganha uma fase
  própria.
- Se os tempos (500 ms, 1 s, 2 s, 300 ms e 10 min) entram em `Tempos` (configuráveis, como os outros) ou ficam
  constantes.
- A ordem do plano: a regra da saída e a linha do tempo não dependem do XML e podem vir primeiro; a leitura no runtime
  espera a linha `<input` da lista da máquina do ar (§5).
- Como o runtime toma o instante `lido`.
- Os valores finais, depois do ensaio de bancada.
