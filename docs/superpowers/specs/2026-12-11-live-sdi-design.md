# Live por uma entrada SDI do vMix — desenho curto

Aprovado pelo usuário em 2026-12-11.

## Por quê

A NTV vai receber um sinal do ar numa entrada SDI (placa Blackmagic) do vMix e quer cortar para ela pela grade, num
horário, com as mesmas conferências de sinal das lives SRT.

## Objetivo

Um item da grade pode cortar para uma entrada SDI do vMix, com as regras da live de hoje: espera o sinal no começo
(paciência), põe a reserva se ele não vier, entra a contingência se ele cair e volta quando ele voltar, e sai no horário
limite.

## Fora do escopo

- Botão de corte manual para o SDI na tela No ar (o usuário decidiu: só item da grade).
- Mudar o detector de sinal ou o motor.
- Um tipo de item novo.

## O que já existe

- A API e o motor já aceitam qualquer input do vMix numa live (`input` é o título, a key ou o número). Nenhuma conferência
  da API olha o tipo do input.
- Só a tela limita: a janela do item lista os inputs do tipo `SRT` (`web/src/telas/itens/DialogoItem.tsx:44`).
- O detector conta a queda com imagens iguais seguidas e áudio em zero exato. A placa Blackmagic fica configurada para
  **preto** sem sinal (Blackmagic Desktop Video Setup; informado pelo usuário, não medido): preto contra preto é imagem
  igual. Se o áudio do SDI vai a zero exato com o cabo fora se confere no teste na máquina de teste.

## Abordagens

1. **Reusar o item live (escolhida).** A janela do item lista as entradas do vMix, não só as SRT. Mudança só na tela e
   nos textos; o resto já funciona.
2. **Um tipo de item "SDI".** Mais trabalho na API, no motor e nas telas, sem regra diferente que o justifique: o usuário
   pediu as mesmas conferências do SRT.

## Desenho

- **Janela do item, campo da live:** "Entrada do vMix". Lista todas as entradas do vMix (as do playout já não vêm da
  API), **menos as três fixas** (Rede Minas, contingência, tela de segurança), em ordem de número, cada uma com o tipo ao
  lado: `Sinal do ar (Capture)`. Some a nota "nenhum input SRT achado". O resto do campo fica como está (a entrada que o
  item já tem continua na lista mesmo fora do vMix).
- **Textos:** o tipo "Live SRT" passa a "Ao vivo" (na escolha do tipo, na lista de itens e no painel de continuar);
  "Escolha o input SRT." passa a "Escolha a entrada do vMix.".
- **Consequência aceita:** se o próprio sinal do ar ficar preto e mudo por uns 15 s, conta como queda e entra a
  contingência, como um envio SRT parado e mudo.
- **Documentação:** as notas do vault que dizem que a live é só SRT; os documentos do repositório que dizem isso ao
  operador.

## Fica para quem constrói

- Como casar as fixas (`/api/vmix/fixos` dá número e título de cada uma) com a lista.
- O texto da dica do campo.
