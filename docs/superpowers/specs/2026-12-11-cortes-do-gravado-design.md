# Cortes do item gravado (mark in / mark out) — desenho curto

Aprovado pelo usuário em 2026-12-11 ("funcionalidade expressa").

## Por quê

O operador precisa tirar o começo e/ou o fim de um vídeo gravado (claquete, barras, preto) sem editar o arquivo: o vídeo
começa X depois do início do arquivo e/ou termina Y antes do fim.

## Objetivo

Um item gravado pode ter dois cortes: **pular no começo** e **cortar no fim**. O vídeo entra no ar já no ponto do
começo, o item dura `duração do arquivo − começo − fim`, e tudo o que depende da duração (horários do plano, "em
seguida", GCs pelo fim, fim da grade) usa a duração cortada.

## Fora do escopo

- Cortes na reserva das lives.
- Precisão menor que um segundo na tela (a API aceita ms inteiros).
- Usar as marcações MarkIn/MarkOut do próprio vMix.

## Abordagens

1. **O motor usa a duração cortada e põe o vídeo no ar na posição do começo (escolhida).** O motor já põe um vídeo no
   ar no meio (a retomada, com `SetPosition` antes do corte, confirmado no spike S2: entra no ponto pedido, +34 a
   +75 ms) e já decide o fim do item pelo relógio. O corte do fim é só uma duração menor.
2. **MarkIn/MarkOut do vMix no input.** Precisaria posicionar, marcar e conferir no vMix a cada carga, e o motor ainda
   precisaria da duração cortada para os horários. Mais chamadas ao vMix e mais estado para nada.

## Desenho

- **O corte é do item, não do arquivo.** Num item de pasta (o episódio mais recente), vale para o episódio da semana,
  qualquer que seja. Para uma data só, edita-se o item na grade da data.
- **API:** o item gravado ganha `cortes: { inicioMs, fimMs }`, inteiros ≥ 0; sem cortes (os dois 0), o campo não
  existe (nem no que se grava, nem no que se lê).
- **Motor:** o `Arquivo` ganha `inicioMs` (só quando > 0); `duracaoMs` passa a ser a duração **no ar** (já cortada).
  Ao pôr o arquivo no ar, a posição é `inicioMs` + o tempo desde o começo do segmento (0 na entrada natural). A
  reserva das lives nunca tem `inicioMs`.
- **Cortes maiores ou iguais ao vídeo:** o plano mostra o problema no item (e o item não ocupa tempo no plano), e a
  grade não arma (400 com o mesmo texto), como um arquivo que falta.
- **Editar o corte do item que já começou** é recusado como qualquer mudança no que já começou (a regra de edição já
  compara o item inteiro do motor).
- **Tela:** na janela do item gravado, os campos **Pular no começo** e **Cortar no fim** (`mm:ss` ou `hh:mm:ss`,
  vazio = sem corte) e, com a duração do arquivo conhecida, `No ar: 28:30 (arquivo: 30:00)`. Na lista de itens, a
  duração mostrada é a cortada, com a do arquivo ao lado.

## Fica para quem constrói

- Os nomes internos e o texto exato dos problemas (em português, com a duração no formato da tela).
- Onde o executor encontra o `inicioMs` (no segmento ou no item).
