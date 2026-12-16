# Ensaio de bancada

Este guia é para quem opera a **máquina de teste**. Com ele você roda o playout contra um vMix de verdade, com uma
grade escrita à mão, e confere se tudo acontece nos horários certos. No fim, você anota o que viu (seção
[O que conferir e anotar](#o-que-conferir-e-anotar)) e manda de volta.

> **Atenção: rode só numa máquina que NÃO está no ar.**
> O ensaio **corta** o programa do vMix, **grava**, **dá Play** e **adiciona e remove inputs** cujo título começa
> com `PO·`. Se a máquina estiver transmitindo, o público vai ver tudo isso.

Este guia tem duas partes: o **ensaio** em si (`npm run ensaio`, uma grade escrita à mão contra o vMix, nas seções de 1 a
5 e em [O que conferir e anotar](#o-que-conferir-e-anotar)) e, no fim, o [Roteiro das telas](#roteiro-das-telas), para
conferir as telas do serviço (`npm run servico`) no navegador. As duas partes não rodam ao mesmo tempo: mandam no mesmo
vMix.

## O que o ensaio faz

- Lê a **grade** (um arquivo `grade.json` com os programas do dia) e a **configuração** (`playout.config.json`, com os
  endereços e os inputs fixos do vMix).
- **Antes** de começar, olha o vMix **uma vez** para achar os inputs que você citou (Rede Minas, contingência, tela de
  segurança e os inputs das lives, SRT ou SDI). Se algum não existir, ele para e lista todos os inputs do vMix.
- A partir de **10 minutos antes do primeiro item** da grade, ele trabalha: carrega os arquivos, corta nos horários,
  liga os GCs, grava e vigia o sinal das lives. Antes disso ele fica quieto (não chama o vMix nem o NTV-GC).
- Quando a grade acaba, ele fecha a grade: Rede Minas no ar, GCs fora do ar e gravação parada. Com os três feitos, ele
  volta a ficar quieto. Se algum não der certo (o NTV-GC não tira o GC, o vMix não para a gravação), ele tenta de novo
  por até **30 min depois do fim** e só então desiste. Você pode deixá-lo ligado ou parar.
- Os **avisos** (por exemplo "14h20 — live Live sem sinal há 2 min → contingência no ar") aparecem no log da janela
  com o começo `Aviso:` e, se o Telegram estiver configurado, vão também para o Telegram.

O ensaio **só mexe em inputs com título `PO·...`**, que ele mesmo cria. Nos seus inputs (Rede Minas, contingência,
tela de segurança, inputs das lives) ele só dá Play, corte e tira fotos (snapshots). Nunca apaga nem renomeia nada seu.

## 1. Instalar

É preciso ter o Node.js (versão 20 ou mais nova) instalado. Numa janela de comando, dentro da pasta `api`:

```
cd C:\playout\api
npm ci
npm run build
```

Repita o `npm run build` toda vez que receber uma versão nova do código.

## 2. Preparar o vMix

1. **API web ligada.** No vMix: Settings > Web Controller > marque "Enable Web Controller". Teste: abra
   `http://127.0.0.1:8088/api` no navegador da própria máquina; deve aparecer um texto longo (XML).
2. Crie estes inputs no preset (os títulos são com você, mas anote os números):
   - **Rede Minas**: o input que fica no ar quando não há programa na grade.
   - **Contingência**: um vídeo **em loop** (marque "Loop" no input), para nunca acabar, ou uma **lista** (List) de
     vídeos, também em loop. Numa lista o vMix junta o arquivo da vez ao título (`CONTINGENCIA - Vinheta 1.mp4`): na
     configuração escreva só o nome da lista (`CONTINGENCIA`), sem o arquivo.
   - **Tela de segurança**: uma imagem ou vídeo que entra se a Rede Minas ou a contingência falharem.
   - **A entrada** de cada live que você vai testar (um input SRT por emissor, ou a entrada da placa SDI). **Confira o
     áudio da entrada:** ele precisa estar **ligado e indo para o master** (no teste S1 o do SRT estava mutado). Com o
     áudio mutado ou fora do master, a live vai ao ar **sem som**.
3. **Não dê a nenhum input título começando com `PO·`.** Esse prefixo é só dos inputs que o playout cria e apaga. O
   ensaio recusa partir se um input fixo tiver esse prefixo.
4. **Pasta dos snapshots.** O detector de sinal tira fotos dos inputs das lives para saber se a imagem está parada. Escolha
   uma pasta:
   - **no disco da própria máquina do vMix** (não use pasta de rede nem de outra máquina);
   - **só do playout**: não guarde mais nada nela. O playout **apaga** os arquivos `<chave>-<número>.jpg` que
     encontrar ali (as fotos velhas), para a pasta não crescer.
5. Se o NTV-GC for usado no teste (a grade tem GCs), ele precisa estar rodando na máquina, no endereço que está na
   configuração (padrão `http://localhost:3100/api`).
6. O **relógio da máquina precisa estar certo** (sincronizado). O fuso do Windows pode ser qualquer um: os horários da
   grade são sempre de Brasília.

## 3. Escrever a configuração

Copie `exemplos/playout.config.json` para uma pasta **fora do repositório** (por exemplo `C:\ensaio\`) e edite a cópia:

```json
{
  "vmix": {
    "url": "http://127.0.0.1:8088",
    "inputs": { "redeMinas": "2", "contingencia": "CONTINGENCIA", "telaSeguranca": "TELA" },
    "pastaSnapshots": "C:\\playout\\snapshots"
  },
  "ntvGc": { "url": "http://localhost:3100/api" },
  "telegram": null,
  "sinalDeVida": null,
  "tempos": {}
}
```

| Campo | O que é |
| --- | --- |
| `vmix.url` | Endereço do vMix. Padrão `http://127.0.0.1:8088`. |
| `vmix.inputs.redeMinas` / `contingencia` / `telaSeguranca` | Os três inputs fixos. Escreva o **número** do input (o que aparece no vMix), o **título** ou a **key**. Numa lista, o título é o nome dela, sem o arquivo da vez. Os três são obrigatórios e precisam ser inputs diferentes. |
| `vmix.pastaSnapshots` | A pasta dos snapshots (item 4 acima). Sem ela, usa a pasta `snapshots` ao lado de onde o ensaio roda. |
| `midia.ffmpeg` | O `ffmpeg`, que compara os snapshots para ver a imagem congelada na origem. Padrão `ffmpeg` (no caminho do sistema); senão, o caminho inteiro, como `"C:\\ffmpeg\\bin\\ffmpeg.exe"`. |
| `midia.pastas` | As pastas que o **Escolher…** das telas pode navegar para escolher vídeos, como `["D:\\Programas"]` (o `npm run ensaio` não usa). Padrão: lista vazia (o caminho só se digita). |
| `ntvGc.url` | Endereço do NTV-GC. Padrão `http://localhost:3100/api`. |
| `telegram` | `null` (avisos só no log) ou `{ "token": "...", "chatId": "..." }`. |
| `sinalDeVida` | `null` ou `{ "url": "..." }` (veja abaixo). |
| `tempos` | Opcional. Troca tempos do motor, em milissegundos. Veja abaixo. |

**Em JSON, a barra invertida do Windows se escreve duas vezes:** `"C:\\videos\\a.mp4"`. Também vale a barra normal:
`"C:/videos/a.mp4"`. Cada vírgula e aspa importa; se errar, o ensaio diz onde: a linha e a coluna ou, dependendo da
versão do Node, a posição no arquivo (o número de caracteres desde o começo).

### Segredos: token do Telegram e URL do sinal de vida

O arquivo de configuração **de verdade**, com o token do Telegram e o endereço do monitor, é **segredo**:

- **não coloque no git** nem copie para dentro do repositório (os arquivos de `exemplos/` não têm segredo, e é
  assim que devem ficar);
- **não mande** por e-mail, WhatsApp ou chat, nem tire print dele aberto;
- o ensaio **nunca escreve o token** nem o endereço do monitor no log. Se um dia o token vazar, gere outro com o
  BotFather do Telegram.

### Sinal de vida (monitor externo)

Com `sinalDeVida` configurado, o ensaio faz um pedido à URL **uma vez por minuto**, enquanto o relógio dele está
rodando bem. Durante a grade, isso quer dizer que o motor está conseguindo trabalhar: se cada passo do relógio só dá
erro, os pulsos param (o log diz "Sinal de vida suspenso"). Um monitor externo (do tipo healthchecks) avisa quando os
pulsos param.

- Configure o monitor com **tolerância (grace period) de pelo menos 2 minutos**. Um pulso de 60 s pode ser pulado
  quando um ciclo demora; com tolerância menor o monitor dá alarme falso.
- Ao **parar o ensaio** (Ctrl+C) os pulsos param, e o monitor vai avisar depois da tolerância. Avise quem recebe o
  alerta, ou pause o monitor antes.

### Tempos (opcional)

O padrão é o do projeto, e o **ensaio final deve usar o padrão** (`"tempos": {}`). Para testes curtos você pode
encurtar alguns, em milissegundos:

| Campo | Padrão | O que é |
| --- | --- | --- |
| `quedaParaContingenciaMs` | `15000` | Sem sinal por esse tempo: a contingência entra. |
| `reservaAposMs` | `300000` | Paciência do início da live (5 min); depois dela, entra a reserva (no fim do vídeo da contingência que estiver rodando). |
| `liveEstavelMs` | `10000` | Sinal contínuo para a live contar como começada (10 s). Com a reserva no ar, a live só entra depois disso, ou antes, se a reserva acabar ou falhar; com a contingência no ar, entra no fim do vídeo da contingência, mas uma queda antes disso é pisco (volta a esperar). |
| `avisoSemSinalMs` | `120000` | Sem sinal por esse tempo: aviso "sem sinal há 2 min". |
| `esperaVoltaMs` | `60000` | Depois da queda, até quando a volta do sinal ainda recoloca a live. |

Há outros tempos além destes; os nomes estão em `TEMPOS_PADRAO`, no arquivo `src/motor/tipos.ts`. Um nome que não
existe é erro.

## 4. Escrever a grade

Copie `exemplos/grade.json` para a mesma pasta e edite. **A `data` precisa ser a de hoje** e os horários são de
Brasília (`HH:MM` ou `HH:MM:SS`). Uma grade de uma data que já passou não faz nada (o ensaio avisa). Uma grade que
terminou há **menos de 30 min** ainda mexe no vMix: o ensaio só fecha a grade (Rede Minas no ar, gravação parada, GCs
fora do ar). Uma grade de ensaio que cobre as conferências abaixo (a do item 11, a Rede Minas no meio, usa uma grade
curta, que está nele):

```json
{
  "data": "2026-12-12",
  "itens": [
    {
      "id": "a",
      "nome": "Programa A",
      "inicio": "14:00",
      "tipo": "gravado",
      "arquivo": "C:\\videos\\a.mp4",
      "duracao": "00:10:00",
      "transicao": "corte",
      "gravar": true,
      "gcs": [{ "gc": "COLE-AQUI-O-ID-DO-GC", "de": "inicio", "deslocamento": "00:00:05", "duracao": "00:00:08" }]
    },
    {
      "id": "b",
      "nome": "Programa B",
      "inicio": "emSeguida",
      "tipo": "gravado",
      "arquivo": "C:\\videos\\b.mp4",
      "duracao": "00:05:00",
      "transicao": "fade:3000"
    },
    {
      "id": "c",
      "nome": "Live",
      "inicio": "emSeguida",
      "tipo": "live",
      "input": "SRT 5000",
      "limite": "14:30",
      "reserva": { "arquivo": "C:\\videos\\r.mp4", "duracao": "00:05:00" }
    }
  ]
}
```

Os campos:

| Campo | Vale para | O que é |
| --- | --- | --- |
| `data` | grade | `AAAA-MM-DD`, o dia de hoje. |
| `id` | item | Nome curto e **único** de cada item. |
| `nome` | item | Como o item aparece nos avisos. Se faltar, usa o `id`. |
| `inicio` | item | `"14:00"` (horário fixo) ou `"emSeguida"` (logo depois do item anterior). **O primeiro item precisa ter horário fixo.** |
| `tipo` | item | `"gravado"` (um arquivo), `"live"` (um input do vMix, SRT ou SDI) ou `"rede"` (a Rede Minas no ar do início do item até o próximo item de horário fixo; veja abaixo). |
| `arquivo`, `duracao` | gravado | O caminho do arquivo **na máquina do vMix** e a duração dele, `HH:MM:SS`. Use a duração **real** do arquivo: se a `duracao` for maior, o vídeo acaba antes e o **último quadro fica parado e mudo no ar** até o próximo item. |
| `input`, `limite` | live | O input do vMix (SRT ou SDI; número, título ou key) e o horário limite da live. |
| `reserva` | live | Opcional: `{ "arquivo": "...", "duracao": "HH:MM:SS" }`, o programa que entra se a live não chegar. |
| `transicao` | item | `"corte"` (padrão), `"fade:1000"` (fade de 1000 ms) ou `"stinger:2"` (stinger de 1 a 4). |
| `gravar` | gravado, live | `true` grava o vMix enquanto o item está no ar. Padrão `false`. |
| `gcs` | gravado, live | Lista de GCs: `gc` (o id do GC padrão no NTV-GC), `de` (`"inicio"` ou `"fim"` do item), `deslocamento` e `duracao` (`HH:MM:SS`). Com `"de": "fim"`, o deslocamento conta **para trás**, a partir do fim. |
| `gravacoes` | grade | Opcional. Gravação por horário: `[{ "horario": "14:00", "comando": "iniciar" }, { "horario": "14:15", "comando": "parar" }]`. **Todo `iniciar` precisa de um `parar` depois:** sem ele, a gravação segue **até alguém parar à mão** no vMix, mesmo depois do fim da grade (e o ensaio fica ativo por mais 30 min, tentando fechar a grade). |

Limites do formato:

- A **Rede Minas** (`"tipo": "rede"`) só leva `id`, `nome`, `tipo`, `inicio` e `transicao`: não tem arquivo, input,
  `gravar` nem `gcs`, e um desses campos é erro. Ela fica no ar até o horário do **próximo item**, que **precisa ter
  horário fixo**: com `"emSeguida"` depois dela, o ensaio não começa e diz `A grade tem 1 problema` com a linha
  `item "r": o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)` (o `r` é o
  `id` da Rede Minas). No **último** item, a grade acaba nele. Veja o item 11 de
  [O que conferir e anotar](#o-que-conferir-e-anotar).
- O `limite` de uma live precisa ser **depois** do início dela, no mesmo dia: uma live que passa da meia-noite não é
  aceita neste formato. Para testar perto da meia-noite, escolha outro horário.
- Um campo escrito errado (por exemplo `"transicoes"`) é **erro**, não é ignorado. O ensaio diz o caminho do campo,
  como `itens[1].limite`.
- Para o `input` de uma live, o ensaio confere se o input existe no vMix. Os ids de GC ele não confere: um id errado
  só aparece como aviso "GC não entrou" na hora.

## 5. Rodar

Na pasta `api`:

```
npm run ensaio -- --grade C:\ensaio\grade.json --config C:\ensaio\playout.config.json
```

(Também vale `node dist/runtime/ensaio.js --grade ... --config ...`.)

Começo do log, quando está tudo certo:

```
[2026-12-12 13:50:00.112] vMix em http://127.0.0.1:8088: versão 29.0.0.49, 12 inputs
[2026-12-12 13:50:00.113] Inputs fixos: Rede Minas = 2 "Rede Minas"; contingência = 3 "CONTINGENCIA"; tela de segurança = 4 "TELA"
[2026-12-12 13:50:00.113] Avisos: só no log (sem Telegram na configuração)
[2026-12-12 13:50:00.114] Grade de 12/12: 3 itens, primeiro às 14h00, fim previsto às 14h30
[2026-12-12 13:50:00.120] Ensaio rodando. Para parar, aperte Ctrl+C.
```

A hora de cada linha tem milissegundos (`13:50:00.112`): é com ela que você mede o atraso de um corte (veja o item 2 de
[O que conferir e anotar](#o-que-conferir-e-anotar)).

Confira essas linhas: se o número e o título do input de cada papel estão certos, e se a grade é do dia e do horário
que você quer. Se aparecer `Erro: ...`, o ensaio **não** começou; veja [Se der erro na partida](#se-der-erro-na-partida).
Se aparecer `A grade de DD/MM já terminou ... Confira a data da grade`, a grade já acabou (ou a `data` do arquivo não
é a de hoje): aperte Ctrl+C, corrija e rode de novo. Se a mensagem diz que **não vai fazer nada**, o ensaio não mexe
no vMix. Se diz que **só fecha a grade** (a grade terminou há menos de 30 min), ele põe a Rede Minas no ar, para a
gravação e tira os GCs, e depois fica quieto.

Dicas:

- Na janela do Windows, se o `·` aparecer torto, rode `chcp 65001` antes. Isso muda só a janela, não o vMix.
- Para guardar o log, **copie o texto da janela** no fim (ou durante o teste) e cole num arquivo.
- **Não rode duas cópias** do ensaio contra o mesmo vMix.
- **Se o vMix for fechado e aberto de novo no meio do ensaio** (travou, você reiniciou a máquina do vMix), aperte
  **Ctrl+C** no ensaio e rode de novo: ele relê o vMix na partida e refaz o ar pelo relógio. Não deixe o ensaio
  antigo rodando contra o vMix reaberto.

### Como parar

Aperte **Ctrl+C** na janela. O ensaio desliga os laços e a fila do Telegram e termina sozinho. O que já está no vMix
fica como está (o vMix não é desligado, e os inputs `PO·` que ficarem pelo caminho você apaga à mão). Avisos que
ainda estavam na fila do Telegram, sem ter sido enviados, **se perdem**.

### Parar e rodar de novo no meio da grade

Ao rodar o ensaio no meio de um programa, ele refaz o ar pelo relógio. O que acontece depende do que já está no vMix:

- **O arquivo do programa (`PO·...`) já está no ar** (você apertou Ctrl+C e rodou de novo, sem mexer em nada): o ensaio
  aproveita o input que já existe, sem criar outro, **não corta de novo e não muda o ponto do vídeo**; só manda `Play`
  de novo, para o vídeo não ficar parado. No log aparecem "serviço iniciado no meio da grade" e "adotei o input". É o
  teste do **item 4** abaixo.
- **O arquivo existe no vMix mas não está no ar**, ou **ainda não foi carregado**: o ensaio carrega o que faltar,
  **põe o arquivo no ponto que o relógio manda** (`SetPosition`), dá `Play` e corta para ele. É o teste do **item 3**
  abaixo, que tem duas formas.

## O que observar

Com a grade de exemplo acima, a partir das 13h50:

- **Cortes nos horários.** Às 14:00 o programa A entra; às 14:10, o B (com fade de 3 s); às 14:15, a live (ou a
  contingência, se não houver sinal). No fim, a Rede Minas.
- **GC.** Aos 5 s do programa A o GC entra, por 8 s.
- **Gravação.** O vMix começa a gravar às 14:00 (por causa do `gravar` do A) e para quando o A termina.
- **Inputs `PO·`.** Os arquivos entram no vMix um pouco **antes** da hora (a pré-carga é de 2 min) e saem depois de
  usados.
- **Sinal da live.** A live começa às 14:15 e tem **paciência de 5 min** (até 14:20). Sem sinal, a contingência fica
  no ar até 14:20 e então, no fim do vídeo que estiver rodando, entra a reserva (se houver); o sinal chegando, a live
  entra: com a contingência no ar, no fim do vídeo da vez (o vídeo não é cortado no meio; veja o item 10 de [O que
  conferir e anotar](#o-que-conferir-e-anotar)); com a reserva no ar, só depois de **10 s** de sinal contínuo (um sinal
  mais curto não tira a reserva do ar). Se o envio parar com a live no ar, a imagem fica parada e muda por **15 s** e
  então a contingência entra. O que vem depois depende de quando o sinal caiu:
  - **antes das 14:20** (dentro da paciência) ou **antes de 10 s de sinal contínuo** (um pisco, mesmo depois das
    14:20): a live **volta a esperar**, como se não tivesse começado. O sinal voltando, ela entra de novo; se a
    reserva ainda não entrou, ela entra no fim do vídeo da contingência que roda às 14:20 (ou no fim dos 15 s, se já
    passou das 14:20);
  - **a partir das 14:20, com a live já com 10 s de sinal**: se o sinal voltar em menos de **60 s** desde a queda, a
    live volta ao ar (com corte); senão, a live é dada como **encerrada** e entra o que vem depois (aqui, o fim da
    grade: a Rede Minas). Nos dois casos, com a contingência no ar, a entrada espera o **fim do vídeo da vez**.

**Um envio SRT que manda só uma imagem parada e sem som** (barras, uma tela "aguarde") **conta como "sem sinal"**: o
playout só considera que há sinal quando a imagem se mexe ou há áudio. Para testar a live, use um envio com
movimento ou som (por exemplo, um relógio na tela e um tom de áudio). Na entrada SDI vale o mesmo: o sinal do ar
**preto e mudo por uns 15 s** conta como queda, e entra a contingência.

## Se der erro na partida

O ensaio escreve `Erro: ...` e termina **sem ter mexido no vMix**.

| Mensagem | O que fazer |
| --- | --- |
| `falta a opção --grade` / `--config` | A linha de comando está incompleta. |
| `Não consegui ler o arquivo ...` | O caminho do arquivo está errado. |
| `... não é um JSON válido (linha X, coluna Y)` ou `(posição N)` | Confira vírgulas, aspas e chaves perto desse ponto (a posição conta os caracteres desde o começo do arquivo; algumas versões do Node não dizem nem isso). No Windows, as barras invertidas se escrevem duas vezes. |
| `itens[1].limite: ...` (um caminho no começo) | O campo desse caminho está errado; a mensagem diz o que se espera. |
| `campo desconhecido` | Um campo foi escrito errado; a mensagem lista os que valem. |
| `Não consegui ler o estado do vMix em ...` | O vMix não está aberto, a API web está desligada, ou o endereço está errado. |
| `Input fixo da configuração com problema` ou `não achei o input "..."` | Veja a lista de `número "título"` que o ensaio mostra e corrija o nome ou o número no arquivo. |
| `A grade tem N problemas` | A lista diz o que está errado (por exemplo, dois itens com o mesmo `id`, horários fixos fora de ordem, ou um item `emSeguida` depois da Rede Minas). |

## O que conferir e anotar

O ensaio existe para confirmar o que só um vMix de verdade mostra. Para cada item, anote **o que viu**, com horário e,
se puder, um print ou uma foto da tela. Se algo não acontecer como descrito, **anote mesmo assim**: é isso que
interessa. Mande as anotações junto com o texto do log.

1. **O arquivo entra com o nome certo.** Quando o ensaio carrega um arquivo, ele aparece no vMix com o título que o
   próprio vMix dá (em geral o nome do arquivo) e logo depois é renomeado para `PO·<id>:item·<8 letras e números>`,
   onde `<id>` é o `id` do item na grade (por exemplo `PO·a:item·5e61969b` para o item `a`; a reserva de uma live
   aparece como `PO·<id>:reserva·...`). Anote:
   - o **título que o vMix deu antes de renomear** (ele aparece por um instante; se não der para ver, anote isso);
   - o título exato depois de renomear, e se o **`·` aparece certo** (e não `Â·`, `?` ou um quadrado).
2. **O corte cai no horário, com atraso de até cerca de 1 s.** Para cada corte o log escreve uma linha logo depois de
   o vMix aceitar o comando, por exemplo:

   ```
   [2026-12-12 14:10:00.084] vMix: no ar 7 "PO·b:item·3f0a9c21" (fade de 3000 ms, posição 0:00:00.000)
   ```

   O **atraso do comando** é a hora dessa linha menos o horário da grade (aqui, 14:10:00.000 → 84 ms). Anote esse
   atraso para cada corte. Ele mede quando o vMix **aceitou** o corte; a imagem pode mudar um pouco depois. Para ver
   o atraso **na imagem**, use arquivos com um contador de tempo, ou deixe um relógio ao lado do vMix, e anote também
   o horário em que a imagem do programa mudou. (Se o input já estava no programa, a linha diz "já estava no programa
   (sem nova transição)".)
3. **Entrar no meio do programa: o arquivo pula para o ponto do relógio (`SetPosition`).** Este teste precisa que o
   ensaio mande o vMix **mudar o ponto do vídeo**, e isso só acontece quando o arquivo **não** está no ar na hora da
   partida. Use um arquivo com contador de tempo na imagem e um programa de pelo menos 10 minutos (nos últimos 30
   segundos de um programa o ensaio não retoma o arquivo: deixa a contingência até o próximo item). Há duas formas;
   faça **uma** (as duas, se der tempo):
   - **Forma A: o arquivo já está no vMix, mas fora do ar.**
     1. Com o programa A no ar (por exemplo às 14:04, quatro minutos depois do início), aperte **Ctrl+C**.
     2. No vMix, **corte à mão para a Rede Minas**. Deixe o input `PO·...` do programa A na lista (não apague).
     3. Ainda no vMix, **volte o arquivo `PO·...` para o começo e deixe-o parado** (botão de reiniciar do input, e
        pause). Assim o salto fica fácil de ver.
     4. Rode o ensaio de novo.
   - **Forma B: o arquivo ainda não foi carregado.**
     1. Apague do vMix qualquer input `PO·...` que tenha sobrado de testes anteriores.
     2. Escreva a grade de modo que o programa A tenha começado **cerca de 4 minutos antes** da hora em que você vai
        rodar (se vai rodar às 14:04, escreva `"inicio": "14:00"`), com `duracao` de pelo menos 10 minutos.
     3. Rode o ensaio **pela primeira vez** nesse horário.

   **O que você deve ver:** o ensaio carrega o que faltar, o arquivo **pula para mais ou menos o minuto que o relógio
   manda** (no exemplo, perto de 4 minutos de programa) e então é cortado para o ar e segue tocando dali. **Anote** o
   ponto em que o vídeo **entrou no ar** (o que o contador da imagem mostrou) e o ponto **esperado** (o horário em que
   o corte aconteceu menos o horário de início do programa). Uma diferença de poucos segundos é normal (o arquivo
   leva um tempo para abrir). Anote também se ele **entrou no ar a partir do começo (0:00)**, ou de um ponto
   claramente errado: nesse caso o vMix não aceitou o `SetPosition`. E anote se ficou um **segundo input `PO·`
   repetido** na lista.
4. **Reiniciar com o arquivo no ar: o ensaio aproveita o input e o `Play` não pausa o vídeo.** Com o programa A no ar
   (por exemplo às 14:04), aperte Ctrl+C e rode de novo, **sem mexer em nada no vMix**. Aqui o ensaio **não** muda o
   ponto do vídeo nem corta de novo: só aproveita o input `PO·` que já existe (o log diz "adotei o input") e manda
   `Play` outra vez. O vídeo **deve continuar sem parar**, sem voltar ao começo, sem pulo e sem tela preta. Anote se
   o vídeo **travou, pausou ou deu um pulo** nesse instante, e se ficou um **segundo input `PO·` repetido** na lista.
5. **No fade, o arquivo que sai só some depois.** Na passagem do A para o B (fade de 3 s), o arquivo A deve continuar
   visível até o fade acabar. Anote se ele **sumiu antes**, se houve preto, piscada ou pulo.
6. **Queda do SRT** (use um envio com movimento ou som). Na grade de exemplo a live vai das 14:15 às 14:30, com
   **paciência até 14:20**. Uma queda **dentro da paciência** e uma queda **depois dela** dão resultados diferentes.
   Com uma lista na contingência, toda saída da contingência neste item (a reserva, a live que entra ou volta, a Rede
   Minas) espera o **fim do vídeo da vez**, como no item 10: os horários abaixo valem com essa espera.
   - **Queda dentro da paciência** (antes das 14:20; por exemplo às 14:16, com a live no ar): depois de cerca de
     **15 s** a contingência entra e a live **volta a esperar** o sinal, como se não tivesse começado. Ela **não** é
     dada como encerrada: o sinal voltando, a live entra de novo (no fim do vídeo da vez); senão, a reserva entra no fim
     do vídeo da contingência que roda às 14:20.
   - **Queda depois da paciência** (a partir das 14:20, com a live já com **10 s** de sinal contínuo): depois de
     cerca de **15 s** a contingência entra. Se o envio voltar em menos de **60 s** desde a queda, a live volta ao ar
     (com corte); senão, a live é dada como **encerrada** e entra o que vem depois dela (no exemplo, o fim da grade: a
     Rede Minas). Uma queda **antes** dos 10 s de sinal é um pisco e segue a regra da queda dentro da paciência.

   Para testar tudo numa live só, siga esta ordem e anote o horário de cada passo:
   1. **Sem sinal no início:** não ligue o envio às 14:15. A contingência fica no ar.
   2. **Reserva:** depois das 14:20 (fim da paciência) entra a reserva, no **fim do vídeo da contingência que roda às
      14:20**. Anote o horário em que ela entrou e qual vídeo rodava.
   3. **Sinal:** ligue o envio durante a reserva. Deve cortar para a live cerca de **10 s** depois (anote quanto
      levou). Antes, para conferir o pisco, ligue o envio por 2 ou 3 s e desligue: a reserva deve seguir no ar, sem
      corte e sem voltar ao começo. Um envio desligado **perto dos 10 s** (dentro do tempo que o playout leva para
      perceber a queda: em geral 1 ou 2 s, e até cerca de 10 s quando ele não consegue imagens da live) ainda pode
      cortar para a live: a imagem parada fica no ar por esse tempo mais o de recarregar a reserva, e a reserva
      volta, no ponto em que estaria. É o esperado; anote se aconteceu e quanto tempo a imagem parada ficou. Num pisco
      cujo sinal volta logo, a contingência pode ficar no ar até **10 s** antes de a live (ou a reserva) voltar: isso
      também é esperado. Com um vídeo da lista no ar, a live só volta no **fim do vídeo da vez**, e a espera pode passar
      de 10 s (veja o item 10).
   4. **Queda depois das 14:20:** pare o envio. A imagem fica parada e sem som por cerca de 15 s (é o combinado) e
      então entra a contingência. Anote quanto tempo levou.
   5. **Volta ou fim:** ligue o envio de novo **antes de 60 s** desde a queda: a live deve voltar ao ar. Ou deixe
      desligado: passados os 60 s, a live é dada como "encerrada" e entra a Rede Minas. Com a contingência no ar, a
      volta da live e a Rede Minas só entram no **fim do vídeo da vez**, não na hora (confira no item 10).

   6. **Imagem congelada na origem:** com a live no ar, congele a imagem **no envio** (uma imagem fixa no OBS, por
      exemplo) **e tire o som**. É diferente de parar o envio: o vMix continua recebendo, mas a imagem não muda. Em
      cerca de 15 s deve entrar a contingência, como numa queda. Volte a imagem e o som: a live volta. Repita com a
      imagem congelada **com som**: a live deve continuar no ar (tela parada com som é live normal).

   Em todos os casos, depois da contingência a **imagem congelada nunca pode voltar ao ar**: anote se voltou. Anote
   também se a live foi ao ar **com som** (veja o áudio do input SRT em [Preparar o vMix](#2-preparar-o-vmix)) e se
   chegou o aviso "sem sinal há 2 min" (no log ou no Telegram).
7. **Os snapshots.** Enquanto o envio está parado, abra a pasta dos snapshots: devem aparecer arquivos
   `<chave>-<número>.jpg` (cerca de um por segundo) e **ser apagados logo depois**. Anote se apareceram, se foram
   apagados e se a pasta ficou limpa quando o sinal voltou. Se a pasta não receber nenhum arquivo, anote (o log
   também registra isso).
8. **A gravação** começa e para nos horários da grade. Anote os horários reais de início e de fim e o nome do
   arquivo gravado. (Uma gravação por horário, em `gravacoes`, só para no `parar`; se a grade não tiver o `parar`,
   pare à mão no vMix.)
9. **Os GCs** entram e saem. Anote os horários em que o GC apareceu e sumiu e se bateram com a grade. Se um GC não
   entrar, copie a linha do aviso ("GC ... não entrou").
10. **A contingência sai no fim do vídeo.** Este teste precisa de uma **lista** (List) `CONTINGENCIA` no vMix, em
    loop, com **um vídeo de 30 s e outro de 10 s** (com contador de tempo na imagem, para ver o ponto em que cada um
    foi cortado), e do nome dela na configuração, como em [Preparar o vMix](#2-preparar-o-vmix). Use a grade de
    exemplo e anote o horário de cada passo, com o vídeo que estava rodando:
    1. **A live cai e não volta.** Com a live no ar depois das 14:20 (e com 10 s de sinal contínuo), pare o envio e
       não volte. Depois de cerca de 15 s a contingência entra. Aos **60 s** da queda a live é dada como encerrada e
       entra o que vem depois (no exemplo, a Rede Minas): isso deve acontecer no **fim do vídeo que está rodando
       depois do minuto**, não no segundo 60. Anote o horário da queda, o da entrada da contingência, o da Rede Minas,
       qual vídeo rodava e se ele foi cortado no meio.
    2. **O sinal volta no meio de um vídeo.** Numa outra rodada, derrube a live depois das 14:20, espere a
       contingência entrar e **devolva o sinal antes dos 60 s, no meio de um vídeo**. A live deve entrar no **fim desse
       vídeo**, não na hora. Se o vídeo acaba depois dos 60 s, ela ainda volta (o sinal voltou dentro do prazo). Anote
       o horário da volta do sinal, o ponto do vídeo e o horário em que a live entrou.
    3. **Um FIXO no meio de um vídeo corta na hora.** Numa outra rodada, acrescente à grade um item gravado com
       horário **fixo** depois da live (por exemplo, `"inicio": "14:40"`), com a contingência no ar na hora dele (a
       live que cai e é encerrada, ou que não chega). O corte deve ser no horário, com o atraso de sempre (como no
       item 2), mesmo cortando o vídeo da vez no meio. Anote o ponto em que o vídeo foi cortado.
    4. **O vMix dá a posição do vídeo da vez?** Com a lista no ar, abra `http://127.0.0.1:8088/api` no navegador,
       procure a linha `<input` da lista (`type="VideoList"`) e **copie-a inteira, com a lista no ar e com ela fora
       do ar**: ela vai para o vault (`vMix/Estado XML.md`), junto com as suas anotações. Anote o `state`, a
       `position` e a `duration` de cada uma: o
       desenho conta com `state="Running"` e com `position` e `duration` do **vídeo da vez**, em ms, a `position`
       voltando a zero a cada vídeo. Anote também se a lista **continua rodando fora do ar** ou pausa. Se o vMix não
       der a duração do vídeo da vez, a contingência sai na hora de sempre: anote isso.
11. **A Rede Minas no meio da grade.** O item `"tipo": "rede"` põe a Rede Minas no ar no início dele e a deixa até o
    horário do próximo item de horário fixo (veja [Escrever a grade](#4-escrever-a-grade)). Use esta grade curta: o
    programa A de 2 min, a Rede Minas 3 min depois do início do A e o programa B 10 min depois do início do A (para
    rodar às 14:00, deixe as horas como estão; senão, mude as três, mantendo as distâncias). Use a duração **real** de
    cada arquivo (2 min):

    ```json
    {
      "data": "2026-12-12",
      "itens": [
        { "id": "a", "nome": "Programa A", "inicio": "14:00", "tipo": "gravado", "arquivo": "C:\\videos\\a.mp4", "duracao": "00:02:00" },
        { "id": "r", "nome": "Rede Minas", "inicio": "14:03", "tipo": "rede" },
        { "id": "b", "nome": "Programa B", "inicio": "14:10", "tipo": "gravado", "arquivo": "C:\\videos\\b.mp4", "duracao": "00:02:00" }
      ]
    }
    ```

    O log da partida deve dizer `3 itens, primeiro às 14h00, fim previsto às 14h12`. Anote o horário de cada passo:
    1. **A contingência na sobra.** O A acaba às 14:02, e a sobra até as 14:03 é contingência (R3): ela entra às 14:02 e
       fica no ar até as 14:03 (o texto do ar, nos avisos, é `contingência no ar até 14h03 (Rede Minas)`). Com a lista
       `CONTINGENCIA` (item 10), o corte para a Rede Minas às 14:03 é **na hora**, mesmo no meio de um vídeo: o item
       Rede Minas de horário fixo corta como qualquer fixo.
    2. **A Rede Minas no horário.** Às 14:03 o log escreve `vMix: no ar <número> "<título do input da Rede Minas>"
       (corte)`; o atraso é o do item 2. Ela fica no ar até as 14:10, **sem contingência no meio** e **sem** o aviso de
       fim da grade: o ensaio segue ligado, e o B é pré-carregado às 14:08, com a Rede Minas no ar.
    3. **O programa no horário dele.** Às 14:10 o B entra, com o atraso de sempre, e a Rede Minas sai.
    4. **O fim da grade só depois do B.** O aviso `14h12 — fim da grade de 12/12: 3 itens, 3 ok, 0 com ocorrência` sai
       às 14:12, e não às 14:03 nem às 14:10; depois dele, a Rede Minas do fim do dia.
    5. **A tela No ar** (só no serviço: o ensaio não tem tela, e os dois não rodam juntos). Monte esta grade como modelo
       de um dia e arme a data, como nos passos de 2 a 7 do [Roteiro das telas](#roteiro-das-telas), com o tipo **Rede
       Minas** no diálogo do item (ele mostra só o nome, o início e a transição, e a ajuda `A Rede Minas fica no ar até
       o próximo item com horário fixo. Se for o último item, a grade acaba nele.`; na lista, o item diz `Rede Minas até
       o próximo horário fixo`). Das 14:03 às 14:10, a aba **No ar** mostra o cartão com o título `Rede Minas`, o texto
       `Rede Minas no ar até 14h10 (Programa B)` (a hora do fim do item e o nome do item seguinte) e `14:03 → 14:10`.
       Este é o mesmo texto que fecha os avisos enquanto o item está no ar. Anote o que a tela mostrou.

    Numa segunda rodada, apague o B: com a Rede Minas como **último** item, a grade acaba nela. O log da partida diz
    `2 itens, primeiro às 14h00, fim previsto às 14h03`, e o aviso `14h03 — fim da grade de 12/12: 2 itens, 2 ok, 0 com
    ocorrência` sai às 14:03, com a Rede Minas no ar dali em diante.

Anote também **qualquer outra coisa estranha**: um input que sumiu ou foi renomeado sem você pedir, uma tela preta,
um erro no log, um atraso grande.

## Roteiro das telas

Este roteiro confere as telas do serviço (a web de [SERVICO.md](SERVICO.md#as-telas)) numa **máquina de teste** com o vMix
de verdade. Em cada passo, o que **fazer** e o que **deve aparecer**; anote, como no resto do guia, o que viu e o que
não aconteceu como descrito. O aviso do começo vale aqui também: a partir de 10 minutos antes do primeiro item de uma
grade armada, o serviço **corta, grava, dá Play e mexe nos inputs `PO·`** do vMix.

**Antes de começar**

- O serviço instalado e rodando (`npm run servico -- --config ...`, veja [SERVICO.md](SERVICO.md#como-rodar), ou o
  serviço do Windows, pelo [instalador](../deploy/README.md)), com as telas geradas e no lugar
  ([As telas](SERVICO.md#as-telas)). **Não rode `npm run ensaio` junto.**
- Na configuração do serviço: `midia.pastas` com a pasta de vídeos do ensaio (por exemplo `["D:\\Programas"]`),
  `vmix.pastaGravacoes` e um `servico.banco` **só do ensaio**. O `ffprobe` e o `ffmpeg` precisam estar instalados.
- Uma pasta de programa com **dois vídeos** (por exemplo `ep1.mp4`, o mais velho, e `ep2.mp4`, o mais novo, com
  contador de tempo na imagem), um arquivo fixo (`b.mp4`), um vídeo de reserva (`r.mp4`) e um envio SRT para a live,
  como na [grade do ensaio](#4-escrever-a-grade).
- Dois navegadores (por exemplo o Chrome e uma janela anônima, ou o Edge), de preferência **noutra máquina da rede**,
  em `http://<máquina>:3200`.
- Os passos de 1 a 9 usam o **sábado**; os de 10 a 15 usam a grade de **hoje** (se o ensaio é num sábado, é a mesma
  grade, com o primeiro item daqui a uns 15 minutos; senão, monte também o modelo do dia de hoje, igual ao do sábado,
  com o primeiro item daqui a uns 15 minutos, e gere e arme a data de hoje).

**Roteiro**

1. **Abrir.** Abra `http://<máquina>:3200`. *Deve aparecer:* o cabeçalho azul "NTV Playout" com as seis abas (No ar,
   Grade modelo, Fim de semana, Registro, Contingência, Configurações), a aba **No ar** aberta, o relógio e a data do
   serviço e, à direita, `vMix ok` e `NTV-GC ok` (e `Telegram ok`, se configurado) com bolinha verde. Sem grade em
   andamento, as próximas datas com modelo ou grade, cada uma com o selo "não gerada", "gerada, não armada" ou
   "armada" e o link **Abrir**.
2. **Montar o modelo de sábado: o gravado de pasta.** Aba **Grade modelo**, botão do sábado, **+ Item**: nome
   "Programa A", tipo **Vídeo gravado**, início **Horário fixo** (o do exemplo, 14:00), **Pasta do programa (o mais
   recente)** e **Escolher…**. *Deve aparecer:* o diálogo "Escolher a pasta do programa" com as pastas liberadas
   (`midia.pastas`). Entre pela pasta do programa: aparecem as subpastas e os vídeos, o mais novo primeiro, com o selo
   "o playout escolhe este", a data, o tamanho e a duração (que aparece como "…" e vai sendo preenchida, um vídeo de
   cada vez, por exemplo "10 min"). Entrar numa subpasta e voltar por "↑ .." funciona; uma pasta fora da lista não
   abre. **Usar esta pasta**. Marque **Gravar este item** e inclua um GC (**+ GC**) aos 5 s, por 8 s. *Deve aparecer:*
   embaixo do campo, "Hoje entraria: ep2.mp4 · duração · data"; ao **Salvar**, o aviso "Modelo de sábado salvo" e o
   item na lista, com `● gravar`, o GC e "hoje seria ep2.mp4".
3. **Um em seguida e uma live.** **+ Item**: "Programa B", vídeo gravado, início **Em seguida**, **Arquivo fixo** com
   **Escolher…** (aqui o clique no vídeo escolhe) e transição fade de 3 s. **+ Item**: "Live", tipo Ao vivo, a entrada
   do vMix (o input SRT do preset), início fixo uns 5 minutos depois do fim previsto do B, horário limite 30 minutos
   depois, e um programa reserva (um arquivo). *Deve aparecer:* o B com "EM SEGUIDA" e `≈ HH:MM` (o horário que o plano
   prevê), com a duração real do vídeo; entre o B e a live, uma linha cinza "contingência · 5 min" (a duração da folga);
   a live com "Input ... · limite ..." e "Reserva: arquivo r.mp4". Os botões ↑ e ↓ trocam a ordem, e os horários "em
   seguida" se recalculam. (Opcional: aponte um item gravado para uma pasta vazia ou um arquivo que não existe; ele
   ganha o selo vermelho "✕ ...: será pulado". Conserte antes de seguir.)
4. **Gerar o sábado.** Aba **Fim de semana**, a data do próximo sábado na lista "Próximas datas" (com o selo "não
   gerada"). *Deve aparecer:* "Esta data ainda não tem grade" e **Gerar do modelo de sábado**. Ao gerar: o aviso
   "Grade de 12/12 gerada do modelo" (a data é a escolhida), o selo âmbar "não armada: o playout não vai agir neste
   dia" e os mesmos itens, agora com o horário inteiro de cada um (`14:00–14:10`).
5. **Mudar um item só nesta data.** **Editar** no Programa B e mude o nome (ou a transição); **Salvar**. *Deve
   aparecer:* "Grade salva" e, no B, o selo laranja **alterado só nesta data**; **+ Incluir item nesta data** dá o
   selo "incluído só nesta data", e **✕** num item do modelo, a linha "Tirados só nesta data: ...". Volte à aba
   **Grade modelo**: o modelo do sábado continua como estava.
6. **Conferir.** **Conferir**. *Deve aparecer:* o cartão "Conferência: OK" (ou "N problema(s)" com cada um em vermelho
   e as observações em âmbar), com a hora em que rodou. (Numa grade que ainda não está armada, a conferência aponta
   que ela não está armada e confere o resto do mesmo jeito.)
7. **Armar.** **Armar**. *Deve aparecer:* o aviso "Grade armada: os vídeos foram fixados" (ou, com conflitos, a caixa
   âmbar "Grade armada, com avisos" e a lista), o selo verde "armada em ...", e nos gravados o selo azul **congelado**
   junto do arquivo escolhido. No lugar de **Armar**, aparece **Desarmar**.
8. **Dois navegadores, o mesmo sábado.** Abra a aba **Fim de semana** nos dois, na mesma data. **No primeiro**, edite
   um item (por exemplo o nome da live) e salve. **No segundo, sem recarregar nem trocar de data**, edite **outro**
   item e salve. *Deve aparecer:* no primeiro, "Grade armada alterada: o plano foi recalculado"; no segundo, um aviso
   vermelho (dentro do diálogo, se a mudança foi feita por ele) com **"outra pessoa mudou a grade de sábado 12/12;
   recarregue a tela e refaça a mudança"**; a tela relê a grade e passa a mostrar a do primeiro, e a mudança do
   segundo **não** foi gravada. Refaça-a no segundo: agora salva. Repita no **modelo** (aba Grade modelo, dois
   navegadores): o segundo recebe "outra pessoa mudou o modelo de sábado ...".
9. **Episódio mais novo.** Com o sábado armado, copie para a pasta do Programa A um vídeo **novo** (`ep3.mp4`, com a
   data de modificação de agora: um arquivo que acabou de ser gravado ou exportado; uma cópia comum pode manter a data
   antiga do original e então ele não conta como mais novo). Recarregue a página (F5) e abra a data. *Deve aparecer:*
   no Programa A, o quadro azul "Chegou episódio mais novo: ep3.mp4 (...)" com **Trocar para este**, enquanto o selo
   "congelado" continua no `ep2.mp4`. Ao clicar: o aviso "Programa A: trocado para ep3.mp4", o "congelado" passa a
   `ep3.mp4` e o quadro some. (Um item que já foi ao ar mostra "já foi ao ar" e não tem esse botão.)
10. **No ar, antes do preparo.** Com a grade de **hoje** armada e o primeiro item daqui a mais de 10 minutos, aba **No
    ar**. *Deve aparecer:* o cartão **NO AR** com "Rede Minas" e "a grade começa às HH:MM", e a "Grade de hoje" (os
    itens com o horário previsto e as linhas de contingência entre eles). Ainda não há "Assumir manual": a grade não
    está em andamento.
11. **Preparo e no ar.** Deixe o relógio andar. *Deve aparecer:* 10 minutos antes do primeiro item, o cartão diz
    "preparando: primeiro item às HH:MM" e aparecem os cartões "Próximo", "Sinais das lives" e "Operação" (com
    **Assumir manual**); os arquivos entram no vMix (`PO·...`) uns 2 minutos antes da hora. Na aba **Fim de semana**,
    o **Desarmar** da data de hoje já está desligado ("A grade já começou ou começa em menos de 10 min: use Assumir
    manual"). No horário, o cartão passa a mostrar o nome do Programa A, o texto do serviço ("Programa A no ar"),
    "restam" com o tempo que falta contando e a barra de progresso andando; o "Próximo" mostra o B com "em" e o tempo
    que falta; a linha do A na "Grade de hoje" fica em negrito com o selo "no ar", e a do que já acabou, esmaecida. Em
    **"Sinais das lives"**, o input da live aparece com "sinal desconhecido", "com sinal" ou "sem sinal".
12. **REC e GC.** *Deve aparecer:* **● REC** em vermelho no cartão enquanto o vMix grava (o A tem `gravar`; some
    quando a gravação para, até uns 15 s depois); aos 5 s do A, o selo azul **GC "nome" até HH:MM:SS**, que some
    quando o GC sai (confira no vMix e no NTV-GC, como no item 9 de [O que conferir e
    anotar](#o-que-conferir-e-anotar)). Na live sem sinal, o cartão mostra "Contingência (Live sem sinal)" e, depois
    dos 5 min, "Reserva de Live".
13. **Assumir manual e retomar.** Com o A no ar, **Assumir manual**. *Deve aparecer:* a pergunta "Assumir manual?" ("A
    automação para agora e o vMix fica exatamente como está..."); ao confirmar, o aviso "Operação manual: a automação
    parou", a faixa laranja "Automação parada — operação manual desde HH:MM:SS. O playout não mexe no vMix até você
    retomar." com **Retomar**, e o cartão **NO AR** esmaecido, com "Pelo relógio, agora seria:". Corte à mão no vMix e
    deixe passar o horário do B: **nenhum corte, GC ou gravação acontece sozinho**. Abra a tela noutro navegador: a
    faixa laranja também aparece. Depois, **Retomar** (pergunta "Retomar a automação?"): o aviso "Automação retomada",
    a faixa some e o vMix vai para o que o plano diz que deveria estar no ar agora, com o vídeo na posição do relógio
    (como no item 3 de [O que conferir e anotar](#o-que-conferir-e-anotar)).
14. **Serviço fora do ar.** Com a tela **No ar** aberta, pare o serviço (Ctrl+C na janela dele). *Deve aparecer:* em
    alguns segundos, a faixa vermelha **"O serviço do playout não responde desde HH:MM:SS (o que aparece abaixo pode
    estar velho)"**, com o resto da tela esmaecido. O que já está no vMix fica como está. Suba o serviço de novo: a
    faixa some sozinha, sem recarregar a página, e (no meio da grade) o serviço refaz o ar pelo relógio.
15. **Registro e CSV.** Depois que o A terminou (ou no dia seguinte), aba **Registro**. *Deve aparecer:* a lista de
    datas (só as de grade armada, da mais nova para a mais velha), a data de hoje escolhida, e três tabelas: "O que
    foi ao ar" (previsto, real e resultado de cada item), "GCs" (previsto, real e resultado) e "Eventos e avisos" (o
    que o serviço fez, a edição de grade, a conferência). **Baixar CSV** baixa `registro-AAAA-MM-DD.csv`; abra-o numa
    planilha: as colunas "tipo, nome, previsto início, previsto fim, real início, real fim, no ar desde, resultado",
    com uma linha por item (`item`) e uma por GC (`gc`).
16. **Contingência e Configurações.** Aba **Contingência**: o texto de como ela funciona e a tabela "Inputs fixos no
    vMix agora" com Contingência, Tela de segurança e Rede Minas, cada um com o que a configuração diz e o número e o
    título que o vMix tem ("nº 3 · CONTINGENCIA") com bolinha verde; renomeie um deles no vMix e recarregue: o
    problema aparece em vermelho no lugar. Aba **Configurações**: as seções vMix, NTV-GC, Avisos, Vídeos, Conferência,
    Tempos e Serviço, **sem o token do Telegram nem o endereço do monitor** (só "configurado" ou não). Em "Vídeos"
    está a lista `midia.pastas`.

**Reabrir o vMix**

Só na máquina instalada pelo [`deploy/README.md`](../deploy/README.md): o instalador cria a tarefa
`PlayoutReabrirVmix`, que fecha e abre o vMix, e a configuração dele já tem `vmix.reabrir`. Faça com a grade de hoje
no ar e a automação ligada (por exemplo logo depois do passo 13, com a automação retomada).

1. **Fechar o vMix à mão.** Feche o vMix (no X, ou Finalizar tarefa no Gerenciador de Tarefas). *Deve aparecer:* em
   segundos, na tela **No ar**, a faixa vermelha "Reabrindo o vMix (tentativa 1)" e, no Telegram (ou no log do
   serviço), "HHhMM — vMix fechou → reabrindo o vMix". O vMix abre de novo com o preset, a saída SDI volta, o ar é
   retomado pelo relógio (o vídeo na posição do relógio, como no item 3 de [O que conferir e
   anotar](#o-que-conferir-e-anotar)), a faixa some e chega "HHhMM — vMix reaberto em ... s, saída SDI religada → no
   ar: ...". Anote quanto tempo levou e se a saída SDI voltou sozinha. O log da tarefa,
   `C:\ProgramData\NTV-Playout\logs\tarefa\reabrir-vmix.log`, tem as linhas `[Reabrir]`, com a hora de cada passo.
2. **No manual, não reabre.** **Assumir manual** e feche o vMix. *Deve aparecer:* o vMix não volta, e chega uma vez
   "HHhMM — vMix sem resposta desde HHhMM; em manual, o playout não reabre o vMix". Abra o vMix à mão, com o preset, e
   **Retomar**.

Travar o vMix (ele aberto, mas mudo) não dá para simular à mão: esse caso fica coberto pelos testes automáticos. O
[roteiro da máquina de teste](../deploy/README.md#roteiro-da-máquina-de-teste) tem o resto (reiniciar a máquina no meio
de uma grade, atualizar, desinstalar).

Anote também qualquer texto que ficou sem sentido para quem opera, botão que não respondeu, tela que ficou travada em
"Lendo..." e erro em vermelho que não fazia sentido.
