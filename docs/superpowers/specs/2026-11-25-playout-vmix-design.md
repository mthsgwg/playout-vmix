# Design: NTV Playout — grade automática no vMix

- **Data:** 2026-11-25
- **Projeto:** `playout-vmix` (novo, repositório próprio em `dev/ntv/playout-vmix`)
- **Integra com:** vMix (API HTTP) e NTV-GC (`ntv-gc-api`), ambos na mesma máquina Windows
- **Abordagem escolhida:** A — serviço próprio na máquina do vMix

## 1. Intenção e porquê

A NTV tem programação de fim de semana sem ninguém para operar:

- **Sábado:** programação toda gravada, sem pessoal na emissora.
- **Domingo:** programação mista — programas gravados e programas ao vivo que chegam de fora
  para serem reproduzidos ao vivo — também sem ninguém acompanhando.

O vMix sozinho não resolve: a base de conhecimento do próprio vMix diz que ele não tem
agendamento por horário (a Playlist dele só toca em sequência/loop). O objetivo é transformar
o vMix num **playout**: o operador monta antes uma grade com vídeos, lives e ações (cortes,
GCs, gravações) e tudo acontece sozinho nos horários, com contingência quando algo foge do
previsto e aviso no celular quando algo dá errado.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- Grade **em sequência com horários fixos** onde importa, executada sozinha no vMix.
- **Contingência automática** quando sobra tempo antes de um horário fixo (inclusive entre
  duas lives seguidas, quando a primeira acaba antes).
- Lives por **SRT**, com detecção automática de queda/fim.
- Ações programadas: **transição (corte/fade/vinheta)**, **GCs**, **iniciar/parar gravação**.
- **Grade modelo** semanal (a grade é praticamente igual toda semana); o operador só troca os
  episódios.
- **Conferência antes do fim de semana** com resumo no celular.
- **Avisos que só informam** (Telegram), sem controle remoto pelo celular.
- Sobreviver sozinho a falhas comuns: vMix travado, arquivo faltando, live que não chega,
  NTV-GC fora, queda de energia.

**Não-objetivos (v1)**
- Lives por link do YouTube. Será tratado em solução separada se a troca para SRT não for
  possível. O desenho deve permitir acrescentar outro tipo de fonte depois.
- Controle pelo celular / acesso pela internet (a pessoa avisada resolve por acesso remoto).
- Cortar trechos de vídeo (ponto de entrada/saída). Não foi pedido; fácil de acrescentar.
- Texto de GC diferente por episódio (v1 usa os GCs padrão já cadastrados no NTV-GC).
- Intervalo comercial / inserção de publicidade, EPG, mais de um canal.

**Anti-objetivos (seria fracasso mesmo "funcionando")**
- **Tela preta ou silêncio no ar.** Sempre existe uma camada de segurança.
- Sistema que **para e espera alguém** quando algo dá errado num fim de semana vazio.
- Grade que **escorrega** ao longo do dia (horários fixos que deixam de ser respeitados).
- Mexer no vMix durante a semana, quando há operador — fora da grade armada o sistema não toca
  em nada.
- Avisos demais (spam) a ponto de ninguém mais ler.

## 3. Restrições e contexto

- **Máquina:** o PC Windows que roda o vMix. É a mesma máquina onde roda o NTV-GC
  (ver `ntv-gc/docs/superpowers/specs/2026-06-16-deploy-local-vmix-design.md`).
- **vMix:** controlado pela API HTTP (Web Controller) em `127.0.0.1:8088`, como o NTV-GC já faz
  (`ntv-gc-api/src/vmix/vmix.service.ts`: `GET /api?Function=...`, estado em XML por polling).
- **NTV-GC:** API em `http://localhost:3100/api`. Já expõe:
  - `GET /api/gcs-padrao` — lista de GCs padrão (`id`, `nome`, `template`, `valores`, `ativo`);
  - `POST /api/operador/gcs-padrao/:id/on-air` e `.../off-air` — preenche o título no vMix,
    coloca/tira do overlay do template e registra no `air-log` do NTV-GC.
- **Lives:** chegam por SRT. A configuração SRT (listener/caller, porta, latência) fica no
  próprio vMix, num input fixo do preset. Se a emissora for o lado "listener", é preciso liberar
  porta no roteador — verificar com a rede.
- **Ninguém na emissora** sábado e domingo. Avisos só informam; a pessoa avisada resolve por
  acesso remoto (AnyDesk ou equivalente) se precisar.
- **vMix é um programa com janela:** precisa de uma sessão de usuário Windows logada. Um
  serviço Windows (sessão 0) não consegue abrir o vMix na área de trabalho. Isso afeta a
  recuperação do vMix e o religamento após queda de energia (ver §7.3 e §9).
- **Internet:** necessária para SRT e para os avisos. Gravados tocam sem internet.
- **Saída para o ar:** **SDI**, pela saída externa do vMix (placa de captura/saída).
- **Fora da grade, a emissora está em cadeia com a Rede Minas:** o sinal chega num **input SDI
  do vMix** e vai ao ar passando pelo vMix. Ou seja, o vMix está no ar o tempo todo.
- **Arquivos:** vídeos dos programas e da contingência ficam **no disco local** da máquina do
  vMix.
- **Existe uma máquina de teste** com vMix, usada para os spikes e para o ensaio.
- **Fuso:** horário local da máquina, `America/Sao_Paulo`.

## 4. Abordagens consideradas

| | Abordagem | Prós | Contras | Decisão |
|---|---|---|---|---|
| **A** | Serviço próprio "NTV Playout" na máquina do vMix (NestJS + SQLite, serviço Windows, tela web na rede interna), comandando o vMix pela API e pedindo GCs ao NTV-GC | Cobre tudo: horários fixos, contingência, SRT, avisos, grade modelo, conferência, recuperação. Mesmo padrão e stack do NTV-GC | Mais trabalho; vai rodar sozinho no ar, exige testes simulando fins de semana inteiros | **Escolhida pelo usuário** |
| B | Mesma coisa como módulo dentro do NTV-GC | Uma instalação, um cadastro de GC | NTV-GC é usado e atualizado durante a semana; uma atualização ou travamento na tela de GC derrubaria a grade do fim de semana | Descartada |
| C | Ferramenta pronta (vScheduler 24x7, ou Bitfocus Companion + Agendador de Tarefas) | Rápido para um sábado simples | Não há indício de suporte a: fim de live → contingência até o próximo fixo, avisos, GC do NTV-GC. Material antigo; relato de problema no gatilho por horário do Companion | Descartada (no máximo ponte temporária) |
| — | Tudo dentro do vMix (scripts + triggers) | Sem serviço externo | Exige edições mais caras, lógica escondida no preset, operador não edita a grade | Descartada |

## 5. O que o usuário decidiu

1. **Sequência com horários fixos:** itens rodam um atrás do outro; alguns têm hora fixa.
2. **Duas lives em sequência:** se a primeira acabar antes, roda contingência até a segunda.
3. **Sábado e domingo rodam sozinhos**, sem ninguém acompanhando.
4. **Lives por SRT.** YouTube fica para uma solução separada, se necessário.
5. **Avisos só informam.**
6. **Ações que hoje o operador faz à mão e a grade fará:** cortes (troca de fonte), GCs,
   iniciar e parar gravação.
7. **Grade praticamente igual toda semana** → grade modelo.
8. **Abordagem A.**
9. **Fora da grade vai ao ar a Rede Minas** (input SDI), inclusive entre o fim de sábado e o
   começo de domingo e de domingo à noite até segunda.
10. **Toda live tem limite de tempo:** passou do horário limite, sai do ar.
11. **Live que não chega → programa reserva.**
12. Saída para o ar por SDI; arquivos no disco local; testes na máquina de teste.

## 6. Funcionamento no ar

### 6.1 Grade modelo e grade do dia

- **Grade modelo:** uma lista de itens por dia da semana (hoje sábado e domingo; o modelo
  aceita qualquer dia).
- **Grade do dia:** gerada a partir da grade modelo para uma data específica. É nela que os
  episódios da semana são resolvidos e onde se fazem **exceções só daquela data** (trocar
  arquivo, tirar um item, incluir uma live extra) sem alterar o modelo.
- **Fonte de um gravado** (no modelo):
  - **arquivo fixo** (ex.: um institucional que nunca muda), ou
  - **pasta do programa**: o sistema escolhe o **arquivo mais recente** da pasta. A tela e a
    conferência mostram qual arquivo foi escolhido e a data dele; se o mais recente tiver mais
    de 7 dias, avisa "episódio pode ser repetido". O operador pode trocar manualmente.
  - O episódio é resolvido e **congelado ao armar** (pela data de modificação do arquivo). Se
    um episódio chegar depois, o operador troca na grade armada (edição de item futuro); a
    conferência de 1 h antes refaz a checagem. Nada é escolhido "na hora do ar".
  - Reprisar no mesmo fim de semana algo gravado pelo próprio playout: fora da v1.
- **Armar:** a grade do dia só é executada se estiver **armada**. O operador arma depois da
  conferência. Se faltar 1 h para o primeiro item de um dia e a grade não estiver armada, sai um
  aviso. Fora de uma grade armada, o sistema **não toca no vMix**.
- Edições numa grade armada são permitidas para itens que ainda não foram ao ar; o motor
  recalcula o plano.

Exemplo:

```
SÁBADO (modelo)
06:00 [FIXO]        Gravado  pasta "Programa A"   transição: corte    ● gravar: não
      [EM SEGUIDA]  Gravado  pasta "Programa B"   transição: fade 1s
08:00 [FIXO]        Gravado  arquivo "institucional.mp4"
...
DOMINGO (modelo)
                    (antes do primeiro item: Rede Minas no ar)
10:00 [FIXO]        Live SRT  input "SRT-1"  limite 11:00   reserva: pasta "Reprise A"   ● gravar
11:00 [FIXO]        Live SRT  input "SRT-2"  limite 12:00   reserva: pasta "Reprise B"
12:00 [FIXO]        Gravado  pasta "Programa C"   transição: corte
       +00:00:05  GC "Programa C"            por 8 s
       +00:05:30  GC "Apresentador"          por 10 s
       −00:02:00  GC "A seguir: Programa D"  por 10 s
      [EM SEGUIDA]  Gravado  pasta "Programa D"   transição: fade 1s
13:30 [FIXO]        ...
                    (depois do último item: Rede Minas no ar)
```

### 6.2 Tipos de item

- **Gravado:** um arquivo de vídeo. Termina quando o arquivo acaba.
- **Live SRT:** um input SRT já configurado no preset do vMix (referenciado pelo nome/chave do
  input). Tem **horário limite obrigatório** (usado também para planejar e nos avisos de
  conflito) e um **programa reserva opcional** (gravado: arquivo fixo ou pasta). Termina no que
  vier primeiro: o sinal cai de vez (§6.5), chega o horário limite, ou um item fixo corta.
- **Rede Minas:** a Rede Minas no ar do início do item até o próximo item FIXO (R6, §6.3). Não
  tem arquivo, GC nem gravação.
- **Ação solta com horário fixo:** iniciar gravação / parar gravação num horário, fora de um
  item.

O tipo de fonte deve ser extensível (no futuro: link do YouTube, outros protocolos).

### 6.3 Regras de horário

- **R1 — Fixo manda.** Um item fixo entra no horário marcado (meta: até 1 s de atraso),
  cortando o que estiver no ar: gravado, live ou contingência.
- **R2 — Em seguida.** Um item "em seguida" entra quando o anterior termina.
- **R3 — Sobra tempo antes de um fixo** → contingência até o fixo.
- **R4 — Um "em seguida" que não cabe** antes do próximo fixo entra assim mesmo e é cortado
  pelo fixo; fica no registro e sai aviso. Na montagem e na conferência, a tela avisa antes
  ("Programa D passa das 13h30 em 6 min").
- **R5 — Live tem limite de tempo:** sai do ar no horário limite, mesmo com sinal (protege
  contra quem continua mandando tela parada ou barras depois do programa). Se o limite for
  depois do próximo fixo, o fixo corta antes (R1) e a montagem avisa o conflito.
- **R6 — Rede Minas, fora da grade e no meio dela:** antes do primeiro item do dia o que está no
  ar é a Rede Minas; o primeiro item entra cortando dela. Ao fim do último item, o playout corta
  para o input da Rede Minas e para de agir.
  - **No meio da grade**, o item **Rede Minas** (o terceiro tipo de item, §6.2) põe a Rede Minas
    no ar no início dele e a deixa até o horário do **próximo item FIXO**. Por isso o item
    seguinte precisa ser FIXO: a validação recusa um EM SEGUIDA depois dele.
  - **Como último item**, a grade acaba no início dele, e a Rede Minas segue como depois de
    qualquer último item.
  - O item não tem arquivo, GC nem gravação (as gravações soltas valem). O playout segue ligado
    durante o trecho em rede: o "fim da grade" só vem com o último item, e o trecho nunca
    vira contingência. A sobra antes de um item Rede Minas FIXO segue a R3 (contingência até
    ele).
  - Desenho: `2026-12-16-cortar-para-rede-design.md`.

### 6.4 Contingência

- Uma **lista global de peças curtas** (vinhetas, chamadas, institucionais) tocando em loop.
- Na hora do fixo, corte seco, mesmo no meio de uma peça.
- Fora do horário de um fixo, a contingência só sai no fim do vídeo da vez (decisão do usuário, 2026-12-15; ver
  `2026-12-15-contingencia-no-fim-do-video-design.md`).
- **Camadas para nunca ficar preto:** item da grade → contingência → **tela de segurança**
  (input fixo do preset: imagem com logo, com ou sem áudio). Se a contingência falhar, vai para
  a tela de segurança e avisa.

### 6.5 Lives SRT

- **Começo:** no horário (fixo) ou quando o anterior termina (em seguida). Se houver sinal,
  corta para a live.
- **O que é sinal:** a live tem sinal quando há **imagem em movimento ou som**. Tela congelada
  sem som é **sem sinal**: no vMix, um SRT que cai segura o último quadro e zera o áudio (spike
  S1), então uma tela parada pode ser o "aguarde" de quem transmite ou um quadro velho de horas
  antes. Tela congelada com som é live normal. **Uma tela congelada nunca vai ao ar.** Imagem parada =
  snapshots seguidos idênticos (o SRT que cai) ou com PSNR ≥ 45 dB entre eles (a imagem congelada na origem chega
  recomprimida e cada snapshot sai um pouco diferente; spike S1, 2026-12-09).
- **Paciência do início:** do começo da live até **5 min** depois (configurável), a contingência
  fica no ar enquanto não houver sinal; quando o sinal chegar, corta para a live. Se a live
  congelar dentro da paciência, volta para a contingência depois de **15 s** e continua
  esperando: não conta como queda e não encerra a live (um "pisco" de sinal antes da live real
  não consome a live). Depois da paciência, com a contingência no ar, a live entra no fim do vídeo da vez
  (decisão do usuário, 2026-12-15; ver `2026-12-15-contingencia-no-fim-do-video-design.md`), mas
  só conta como **começada** com **10 s** de sinal contínuo (configurável), contados desde a
  chegada do sinal (uma volta dentro dos 15 s de imagem parada recomeça a contagem). Se cair
  antes disso, é pisco: 15 s de imagem parada, contingência, e continua esperando (não consome
  a live; a reserva ainda vale se não começou), para que a live de verdade que chega depois
  ainda entre (decisão do usuário, 2026-12-08). Aviso após **2 min** sem sinal (configurável).
- **Live que não chega → programa reserva:** se no fim da paciência a live não estiver no ar e
  tiver reserva, entra o programa reserva. Se o sinal da live chegar durante a reserva, corta
  para a live (a live tem prioridade) depois de **10 s** de sinal contínuo, ou no fim da
  reserva, se ela acabar ou falhar antes: um pisco não tira a reserva do ar, que segue de onde
  está, sem novo corte (decisão do usuário, 2026-12-08). A queda do sinal só é percebida depois
  de acontecer (o detector a data de quando o áudio zerou): em geral 1 a 2 s, e até 10 s
  (`semImagemAusenteAposMs`) quando o detector não consegue snapshots utilizáveis. Um pisco que
  acaba antes dos 10 s, dentro desse tempo de detecção, ainda pode chegar ao ar. A imagem parada
  fica no ar pelo tempo da detecção mais o da recarga da reserva, e então a reserva volta na
  posição do relógio (o ponto em que estaria sem o pisco). A live que entra assim conta os 10 s desde a chegada do sinal. A
  reserva sai no que vier primeiro: fim do arquivo, horário limite da live, ou próximo fixo; se
  sobrar tempo, contingência. Sem reserva cadastrada, segue em contingência até o próximo fixo.
- A reserva vale só para a live que **não começou**. Live que começou e caiu de vez segue a
  decisão do usuário: contingência até o próximo fixo (ou o próximo "em seguida").
- **Queda durante a live** (live **começada**, depois da paciência): após **15 s** sem sinal →
  contingência. Nesses 15 s o ar fica com a imagem parada e sem som, o preço de não tirar a live
  do ar numa oscilação rápida do link (decisão do usuário, 2026-12-07). Se o sinal voltar em até
  **60 s**, volta para a live, no fim do vídeo da contingência da vez (se a volta é antes dos 60 s e o vídeo acaba
  depois deles, ela volta mesmo assim: voltou dentro do prazo). Se não voltar, a live é considerada **encerrada** e a
  grade segue (próximo "em seguida", ou contingência até o próximo fixo), com o próximo item entrando no fim do vídeo
  que roda aos 60 s. O fim normal de uma live (quem
  transmite encerra) segue o mesmo caminho. Todos os tempos são configuráveis.
- **Com a contingência no ar, tudo sai no fim do vídeo da vez** (2026-12-15): a live que chega ou volta, a reserva no
  fim da paciência, o próximo "em seguida" depois do limite da live e a Rede Minas depois do último item. Só um
  horário fixo corta na hora. Os horários que a tela, os avisos e o registro mostram já trazem essa espera.
- **Como detectar "sem sinal"** (spike S1, `docs/superpowers/reports/2026-12-07-spikes-vmix.md`):
  o vMix não expõe a conexão SRT no XML. Sem sinal = medidores de áudio do input em **zero
  exato** e **dois snapshots seguidos iguais**. Com sinal, o medidor nunca chega a zero exato
  (fica no ruído de fundo), mas pode zerar por instantes; por isso o áudio é o gatilho e a
  imagem confirma. Os snapshots só são tirados enquanto o áudio estiver zerado. O input é
  identificado pela key, não pelo título.

### 6.6 Ações

- **Transição de entrada** por item: corte seco (padrão), fade com duração, ou vinheta
  (stinger configurado no vMix).
- **GC:** referencia um **GC padrão do NTV-GC** (`id`). Disparo por deslocamento a partir do
  **início (+)** ou do **fim (−)** do item, com **duração**. Em gravados é exato; em lives conta
  a partir da entrada real no ar e o "−" conta a partir do horário limite (aproximado: se a
  live acabar antes, o GC não sai). Ao fim da duração,
  o playout chama `off-air`. **Quando o item sai do ar, todo GC dele é retirado** (nunca deixar
  GC pendurado no programa seguinte). Se o NTV-GC não responder, o GC é pulado, registrado, e
  sai um aviso.
- **Gravação:** marcação "gravar" no item → inicia a gravação do vMix quando o item entra e
  para quando sai. É a gravação da **saída do programa** (como foi ao ar, com GCs), com o formato
  e a pasta configurados no próprio vMix. Mais as ações soltas de iniciar/parar com horário.

### 6.7 Começo e fim da automação, convivência com operação manual

- A automação age de quando a grade do dia armada começa até o fim do último item (R6: antes e
  depois, Rede Minas no ar).
- **Um preset só, nunca recarregado no ar:** como o vMix está no ar o tempo todo (Rede Minas),
  abrir um preset no começo do dia derrubaria o sinal. Por isso o **preset de sempre** do vMix
  passa a conter também os inputs fixos do playout (SRT, contingência, tela de segurança,
  stingers, Rede Minas). O playout só reabre o preset na recuperação, quando o vMix já caiu
  (§7.3). O caminho do arquivo do preset fica nas configurações.
- **Começo do dia:** alguns minutos antes do primeiro item, o playout confere pela API se os
  inputs fixos existem e se a saída externa (SDI) está ligada, e carrega o primeiro gravado.
  Não remove nada que o operador deixou (regra: não mexe em inputs que não criou).
- **Assumir manual** (botão na tela): para a automação na hora e deixa o vMix como está.
- **Retomar:** volta a seguir o relógio. Vai para o que o plano diz que deveria estar no ar
  agora; um gravado retoma na posição correspondente ao relógio; se esse item estiver quase no
  fim, contingência até o próximo.
- O playout **não detecta** intervenção manual no vMix na v1: quem intervier (por acesso remoto)
  usa "Assumir manual".

## 7. Operação sem ninguém

### 7.1 Conferência

Roda sozinha na **sexta às 18h** (configurável), sob demanda pela tela, e de novo **1 h antes do
primeiro item** de cada dia armado. Confere:

- cada arquivo existe, abre e tem duração legível; episódio escolhido em cada pasta e sua data;
- sequências que invadem um fixo (R4) e lives cujo horário limite passa do próximo fixo;
- inputs fixos existem no vMix (SRT, contingência, tela de segurança, stingers, Rede Minas) e
  o **preset salvo em disco** também os contém (é ele que a recuperação reabre);
- saída externa (SDI) ligada;
- cada live tem horário limite; programas reserva existem e abrem;
- GCs referenciados existem e estão ativos no NTV-GC;
- espaço em disco para as gravações marcadas;
- vMix, NTV-GC e Telegram respondendo.

Manda um resumo: "Grade de sábado OK" ou "Grade de sábado: 2 problemas" com a lista.

### 7.2 Avisos

- **Telegram**, por um bot, para um **grupo** (mais gente pode entrar sem mudar o sistema).
- Cada mensagem diz: hora, o que aconteceu, o que o sistema fez, o que está no ar agora.
  Ex.: "10h48 — live SRT-1 caiu e não voltou → contingência no ar até 11h00 (SRT-2)."
- Eventos: live sem sinal / caiu / voltou / encerrada; arquivo falhou → item pulado; item
  cortado por fixo; vMix sem resposta / reaberto / não reabriu; NTV-GC fora; contingência
  falhou → tela de segurança; grade não armada; resultado da conferência; resumo do fim do dia.
- Sem repetição: o mesmo problema não gera aviso de novo enquanto não mudar de estado.
- Sem internet, os avisos ficam na fila e saem quando ela voltar.
- **Sinal de vida externo:** o serviço avisa um monitor externo gratuito (tipo Healthchecks.io)
  a cada minuto. Se parar (máquina desligada, serviço morto, internet caída), o monitor avisa o
  mesmo grupo do Telegram. Nenhum dado além do sinal de vida sai da máquina.

### 7.3 Recuperação de falhas

- **Arquivo falha ao abrir/tocar:** pula para o próximo item (ou contingência até o fixo) e
  avisa.
- **vMix para de responder** (N falhas seguidas no polling): o sistema encerra e reabre o vMix
  com o **preset salvo**, espera a API responder, **religa a saída externa (SDI)** e confere que
  ela está ativa, e **retoma pelo relógio** (como em "Retomar"); fora da grade, volta para a
  Rede Minas. Se não conseguir em 2 tentativas, avisa e continua tentando.
- **Recomendação fora do software:** se a máquina inteira morrer (fonte, travamento do Windows),
  nenhum software salva o ar. Um comutador SDI com detecção de preto, que passa direto para o
  sinal da Rede Minas quando a saída do vMix some, fecha esse buraco.
- **Queda de energia / reinício:** BIOS liga sozinho ao voltar a energia; Windows faz login
  automático no usuário do vMix; vMix abre com o preset; o serviço sobe e retoma pelo relógio.
- **Windows Update:** bloqueado no fim de semana (horário ativo/pausa de atualizações), sem
  reinício automático. Energia: sem suspensão, sem desligar vídeo.
- **NTV-GC fora:** GCs pulados com aviso; a grade segue.

### 7.4 Registro do que foi ao ar

Para cada item e ação: horário previsto, horário real, resultado (ok, cortado, pulado, falhou,
contingência). Visível na tela e exportável em CSV.

## 8. Telas (web, rede interna)

1. **No ar:** relógio, item atual com tempo restante, próximo item, sinal de cada SRT, estado
   de vMix / NTV-GC / Telegram, botões **Assumir manual** e **Retomar**.
2. **Grade modelo:** itens por dia da semana (como o exemplo da §6.1); escolher pasta/arquivo,
   input SRT, transição, GCs (lista vinda do NTV-GC), gravar.
3. **Fim de semana:** grades do dia geradas do modelo, com episódios resolvidos, exceções,
   conflitos destacados, botões **Conferir** e **Armar**.
4. **Contingência:** lista de peças.
5. **Registro.**
6. **Configurações:** vMix (host, porta, caminho do preset), NTV-GC (URL), Telegram (token,
   grupo), monitor externo, tempos (espera de sinal etc.), horário da conferência.

Sem login, só na rede interna, como o NTV-GC.

## 9. Arquitetura técnica

- **Stack (mesma do NTV-GC):** NestJS + TypeORM + SQLite (`better-sqlite3`); web React + Vite
  servida pela própria API (processo único, prefixo `/api`); porta **3200**; scripts de
  instalação no Windows (`setup.ps1`, NSSM) no padrão de `ntv-gc-api/deploy/`.
- **Motor da grade** (núcleo, sem dependência de infraestrutura): recebe a grade do dia, o
  relógio e eventos (fim de arquivo, sinal SRT, falhas) e decide comandos. **Relógio injetado**
  e **vMix atrás de uma porta (interface)**, para rodar um fim de semana inteiro em tempo
  acelerado com um vMix falso nos testes.
- **Adaptador vMix:** comandos pela API HTTP e leitura do estado XML (polling ~250–500 ms, como
  o NTV-GC). Gravados entram como inputs criados pelo playout (`AddInput`), **carregados com
  antecedência** e removidos depois de usados, com prefixo de nome próprio (ex.: `PO·`). O
  playout **não mexe em inputs que não criou**, exceto os fixos configurados (SRT, contingência,
  tela de segurança, stingers, Rede Minas, programas reserva carregados por ele).
- **Adaptador NTV-GC:** `GET /api/gcs-padrao` para a lista; `POST /api/operador/gcs-padrao/:id/
  on-air|off-air` para disparar.
- **Adaptador Telegram** e **sinal de vida externo.**
- **Vigia do vMix na sessão do usuário:** como o serviço Windows roda fora da área de trabalho,
  reabrir o vMix precisa acontecer na sessão logada (ex.: um pequeno processo iniciado no logon,
  ou tarefa agendada interativa). A forma exata fica para o construtor, validada no spike S3.

## 10. Riscos para validar primeiro (spikes)

Todos na **máquina de teste**.

- **S1 — Sinal do SRT:** como o vMix expõe pela API a queda/ausência de sinal de um input SRT
  (estado no XML? medidores de áudio? snapshot?). Define a detecção da §6.5.
- **S2 — Precisão do corte:** latência de `AddInput` e dos comandos de transição; se o corte do
  fixo fica dentro de 1 s; quanto antes carregar o próximo gravado.
- **S3 — Reabrir o vMix** com preset a partir do serviço, com login automático.
- **S4 — Edição do vMix instalada:** suporta inputs SRT e o número de inputs necessário.
- **S5 — Gravação em itens seguidos:** parar e iniciar entre dois itens gera dois arquivos sem
  perder trecho relevante?
- **S6 — Saída SDI depois de reabrir:** ao reabrir o vMix com o preset, a saída externa volta
  sozinha ou precisa ser religada pela API? Quanto tempo o ar fica sem sinal?

## 11. Critérios de sucesso

1. Um **fim de semana simulado** (sábado gravado; domingo misto com duas lives seguidas, queda
   de live, live que não chega, arquivo faltando, vMix travando) roda em tempo acelerado com
   vMix falso e produz o registro esperado.
2. **Ensaio real na máquina de teste:** um fim de semana inteiro (com SRT de verdade e um sinal
   no lugar da Rede Minas) antes de ir ao ar.
3. Fixos entram em até 1 s do horário.
4. Nenhum momento de tela preta/silêncio no ensaio.
5. Avisos chegam em até 1 min; o monitor externo avisa se a máquina for desligada.
6. Durante a semana, sem grade armada, o playout não envia nenhum comando ao vMix.

## 12. Decisões minhas (para o usuário revisar)

- Horário fixo sempre corta o que estiver no ar (R1, R4); live também sai no horário limite (R5).
- Programa reserva só para live que não começou; entra no fim da paciência de 5 min se a live
  não estiver no ar (inclusive uma que piscou e congelou dentro da paciência); live que chega
  durante a reserva tem prioridade (com 10 s de sinal contínuo: um pisco não tira a reserva do
  ar; decisão do usuário, 2026-12-08, §6.5).
- Um preset só (o de sempre, com os inputs do playout), reaberto apenas na recuperação; a
  recuperação religa a saída SDI.
- Sugestão de comutador SDI com detecção de preto para a Rede Minas (hardware, fora do software).
- Contingência = lista global de peças curtas em loop, corte seco no fixo; tela de segurança
  como última camada.
- Tempos da live: aviso após 2 min sem sinal; espera de 60 s pela volta antes de considerar
  encerrada. (Paciência do início de 5 min e queda em 15 s foram decisões do usuário em
  2026-12-07; os 10 s de sinal contínuo para a live contar como começada, em 2026-12-08; §6.5.)
- Episódio = arquivo mais recente da pasta do programa (data de modificação), com aviso se
  tiver mais de 7 dias, **congelado ao armar**.
- Grade precisa ser **armada** para rodar; aviso 1 h antes se não estiver.
- GCs vêm dos **GCs padrão** do NTV-GC; GC do item é retirado quando o item sai.
- Gravação = saída do programa, configurada no vMix.
- Avisos por Telegram para um grupo; sinal de vida em monitor externo gratuito.
- Conferência na sexta às 18h e 1 h antes de cada dia.
- Botões Assumir manual / Retomar; sem detecção de intervenção manual na v1.
- Sem corte de trecho de vídeo e sem texto de GC por episódio na v1.
- Stack e padrão de instalação iguais ao NTV-GC; porta 3200; sem login, só rede interna.

## 13. Resolvido depois da revisão

- Fora da grade → Rede Minas (R6). Live → horário limite (R5). Live que não chega → programa
  reserva (§6.5). Saída SDI; arquivos locais; máquina de teste para spikes e ensaio.
- Não foram citados overlays que precisem ficar sempre no ar (logo, relógio, classificação).
  Se existirem, entram como inputs fixos do preset e a recuperação os reaplica.

## 14. Deixado ao construtor

Modelo de dados exato, protocolo interno do motor, intervalos de polling, nomes de inputs, forma
de carregar a contingência no vMix (lista nativa do vMix ou inputs individuais), layout das telas
seguindo o padrão do NTV-GC, estrutura de testes.
