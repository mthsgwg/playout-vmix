# Serviço do playout

O serviço guarda no banco (SQLite) os modelos de grade de cada dia da semana e as grades das datas, leva a grade
armada ao ar pelo vMix, registra o que aconteceu e confere tudo antes do fim de semana. Ele roda como um programa só,
numa janela de comando, e fala com o resto por uma API HTTP em JSON.

Rode-o na **máquina do vMix**: os arquivos de vídeo e as pastas de gravação são lidos do disco da máquina em que o
serviço roda.

## Como rodar

Na pasta `api`:

```
npm run build
npm run servico -- --config playout.config.json
```

- Sem `--config`, ele lê `playout.config.json` da pasta de onde roda. O arquivo de exemplo, sem segredos, é
  `exemplos/playout.config.json`; sobre o token do Telegram e o endereço do monitor, veja
  [Segredos](ENSAIO.md#segredos-token-do-telegram-e-url-do-sinal-de-vida) no guia do ensaio.
- Ele ouve na porta de `servico.porta` (todas as interfaces) e cria a pasta do banco se ela não existir. Se o banco
  não abre ou a configuração tem um campo errado, escreve `Erro: ...` e termina sem ter feito nada.
- **Não rode o ensaio (`npm run ensaio`) junto**: os dois mandam no mesmo vMix.
- Para parar, aperte **Ctrl+C**. O que já está no vMix fica como está. Os avisos que ainda esperavam na fila do
  Telegram (o Telegram fora do ar, por exemplo) se perdem: a fila fica só na memória, e depois de reiniciar o serviço
  não os manda de novo.

## Configuração

Os campos de `vmix`, `ntvGc`, `telegram`, `sinalDeVida` e `tempos` são os do [ensaio](ENSAIO.md#3-escrever-a-configuração).
O serviço acrescenta estes (todos opcionais):

| Campo | Padrão | O que é |
| --- | --- | --- |
| `servico.porta` | `3200` | Porta em que o serviço ouve. |
| `servico.banco` | `dados/playout.sqlite` | O arquivo do banco, relativo à pasta de onde o serviço roda. |
| `midia.ffprobe` | `ffprobe` | O programa que lê a duração dos vídeos: o nome (se está no caminho do sistema) ou o caminho inteiro. |
| `midia.ffmpeg` | `ffmpeg` | O programa que compara os snapshots das lives (imagem congelada na origem): o nome ou o caminho inteiro. |
| `midia.pastas` | lista vazia | As pastas que as telas podem navegar para escolher vídeos, como `["D:\\Programas"]`; vazio: só digitando o caminho. |
| `conferencia.semanal.diaSemana` | `5` | O dia da conferência semanal: 0 (domingo) a 6 (sábado). |
| `conferencia.semanal.horario` | `18:00` | A hora dela, `HH:MM`, de Brasília. |
| `conferencia.espacoMinimoGb` | `50` | Abaixo disso de espaço livre na pasta de gravações, a conferência avisa. |
| `vmix.pastaGravacoes` | sem pasta | Onde o vMix grava. Sem ela, a conferência não olha o espaço em disco. |

## ffprobe e ffmpeg

O `ffprobe` e o `ffmpeg` (os dois vêm no FFmpeg) **precisam estar instalados** na máquina, e o serviço precisa achá-los:
ou eles estão no caminho do sistema (`ffprobe -version` e `ffmpeg -version` funcionam numa janela de comando nova), ou o
caminho inteiro de cada executável vai em `midia.ffprobe` e `midia.ffmpeg`, por exemplo
`"C:\\ffmpeg\\bin\\ffprobe.exe"`.

- Sem o `ffprobe` não há como saber a duração dos vídeos: armar uma grade e conferir os arquivos falham, com a mensagem
  `ffprobe não encontrado`.
- Sem o `ffmpeg`, o detector de sinal só reconhece a imagem parada quando o SRT cai (o vMix repete o mesmo quadro). Uma
  imagem **congelada na origem**, sem som, passaria por live normal e iria ao ar. O log diz isso uma vez por input:
  `Imagem em cinza do snapshot do input ... falhou: ffmpeg não encontrado`.
- Se o `ffmpeg` funcionou e depois falha (travou, demorou mais de 2 s), o detector não decide pelos snapshots sem a
  imagem em cinza; com o áudio zerado por 10 s sem imagem que dê para comparar, a live é tratada como sem sinal.

## A agenda

O serviço confere sozinho, olhando o relógio a cada 30 s. Cada tarefa vale por 10 min depois da hora e, feita, não se
repete (nem depois de um reinício). O resumo de cada conferência vai para o Telegram (ou só para o log, sem Telegram)
e fica no registro da data.

- **Semanal**: no dia e na hora de `conferencia.semanal`, confere cada data dos próximos 7 dias que tem grade ou modelo.
- **1 h antes**: confere uma grade **armada** 1 h antes do primeiro item.
- **Grade não armada**: 1 h antes do primeiro item de uma grade que não está armada (ou que ainda é só o modelo), avisa
  que a Rede Minas segue no ar.

A conferência de uma data **sem grade armada** não falha: com a grade ainda rascunho, ela aponta "a grade não está
armada" e confere o resto do mesmo jeito (os arquivos que a prévia escolheria, os conflitos, o vMix, o NTV-GC, o disco e
o Telegram); sem grade nenhuma (só o modelo), aponta só "não há grade de ...". Já o registro (`GET /api/registro/:data`)
só existe para a grade armada: de outra data, 404.

O que a agenda **não** faz, sem avisar:

- **Serviço parado a janela inteira**: a tarefa cuja janela de 10 min passou com o serviço desligado não acontece
  depois.
- **Grade armada em cima da hora**: armada depois da janela de 1 h antes (a menos de 50 min do primeiro item), a grade
  fica sem essa conferência; o aviso de grade não armada, se saiu, já saiu. Confira-a pela tela.
- **Conferência semanal demorada**: as tarefas rodam uma depois da outra, e a semanal confere as datas uma a uma (com o
  ffprobe de cada arquivo). Se ela passar de 10 min, a tarefa de 1 h antes que vencer nesse meio-tempo pode perder a
  janela.

## Rotas da API

Todas começam por `/api`, falam JSON e, no erro, respondem `{ "statusCode": 409, "message": ["texto em português"] }`.
`:data` é `AAAA-MM-DD`; `:dia` é o dia da semana, de 0 (domingo) a 6 (sábado).

Os pedidos que mudam alguma coisa (`POST`, `PUT`, `DELETE`) precisam do cabeçalho `Content-Type: application/json`,
mesmo os que não levam corpo (mande `{}`); sem ele, a resposta é 415 (`tipo de conteúdo não aceito: envie
application/json`). Assim uma página qualquer aberta num navegador da rede interna não consegue mandar o serviço armar,
desarmar ou assumir o manual.

| Método e rota | O que faz |
| --- | --- |
| `GET /api/saude` | O serviço está de pé, e a versão. |
| `GET /api/configuracao` | A configuração, sem o token, o chat e o endereço do monitor (só diz se estão configurados). |
| `GET /api/modelos` | Os 7 modelos de dia da semana. |
| `GET /api/modelos/:dia` | O modelo de um dia da semana. |
| `PUT /api/modelos/:dia` | Troca o modelo do dia (`itens` e `gravacoes`); sem itens, o dia fica sem modelo. |
| `GET /api/grades?de=&ate=` | As grades de `de` a `ate`, as duas inclusive, com `ate` até 31 dias depois de `de` (até 32 datas): data, se está armada, quantos itens, o primeiro horário. |
| `GET /api/grades/:data` | A grade da data e a prévia do arquivo de cada item. |
| `POST /api/grades/:data/gerar` | Copia o modelo do dia da semana para a data; com grade já gravada, só com `{ "substituir": true }`. |
| `PUT /api/grades/:data` | Troca os itens: o rascunho inteiro, ou, na grade armada, só o que ainda não começou. A grade armada que já terminou não se edita mais (409). |
| `POST /api/grades/:data/armar` | Escolhe os arquivos, congela a grade e a arma; devolve também os conflitos do plano. |
| `POST /api/grades/:data/desarmar` | Volta a grade a rascunho. A grade no ar (lá o caminho é "Assumir manual") ou que já começou não se desarma (409): o registro dela vem do que foi armado. |
| `POST /api/grades/:data/itens/:id/reescolher` | Escolhe de novo o episódio das pastas de um item da grade armada (a que já terminou, não: 409). |
| `DELETE /api/grades/:data` | Apaga a grade (não armada). |
| `GET /api/no-ar` | O que está no ar agora: a data da grade, o trecho atual, o próximo item, o manual e o sinal das lives. |
| `POST /api/no-ar/assumir-manual` | O motor para de comandar o ar. |
| `POST /api/no-ar/retomar` | Volta ao automático, refazendo o ar pelo relógio. |
| `GET /api/vmix/inputs` | Os inputs do vMix (sem os `PO·`), para escolher o de uma live. |
| `GET /api/registro/:data` | O registro do que foi ao ar na data, por item e GC, e os eventos; só da grade armada (senão, 404). |
| `GET /api/registro/:data/csv` | O mesmo registro, para baixar em CSV. |
| `POST /api/conferencia` | Confere a grade de uma data (`{ "data": "2026-12-12" }`), armada ou não, e mostra o resultado, sem mandar aviso. |
| `GET /api/servicos` | O vMix, o NTV-GC e o Telegram respondem? |
| `GET /api/gcs` | Os GCs padrão do NTV-GC, para escolher o de um item. |
