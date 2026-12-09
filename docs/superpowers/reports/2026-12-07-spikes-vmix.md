# Relatório dos spikes do vMix (Plano 0)

Máquina: vMix **29.0.0.49, edição 4K**, preset com 19 inputs. Spikes rodados pelo usuário;
resultados lidos do `s1.csv` e do que ele observou na tela.

| Spike | Situação |
|---|---|
| S1 — sinal do SRT | **feito** (2026-12-07) |
| S4 — edição do vMix | **feito** (2026-12-07) |
| S2 — precisão do corte | **feito** (2026-12-09) |
| S3/S6 — reabrir o vMix e a saída SDI | **feito** (2026-12-09) |
| S5 — gravação em sequência | **feito** (2026-12-09); confirmou um defeito no executor (gravação do segundo item seguido) |
| S1, segunda rodada (som tirado, imagem congelada, queda longa) | **feito** (2026-12-09); a imagem congelada na origem não é detectada pelo hash; limite de PSNR medido |

## S1 — sinal do SRT

**O que foi feito.** `s1-sinal-srt.mjs --input 19` no input `SRT  5000` (tipo `SRT`, porta
5000), lendo o XML a cada 250 ms das 14:38:17 às 14:40:41 (590 leituras) e
tirando um snapshot do input a cada 2 s. O envio foi parado às **14:39:14** e voltou às
**14:39:48** (34 s sem envio), horários confirmados pelo usuário. Os passos "imagem congelada"
e "áudio mudo" não foram feitos (decisão do usuário: o comportamento da queda já basta, ver
abaixo).

**O que se observou.**

- **Nenhum atributo do input muda quando o SRT cai.** `state` fica `Running`, `duration` fica
  `0`, nada aparece nem some no XML. O vMix não expõe a conexão SRT pela API.
- **Na queda, o vMix congela o último quadro** (observado na tela); o script acusou
  `IMAGEM IGUAL` nos snapshots durante a queda.
- **Na queda, os medidores de áudio vão a zero exato** (`meterF1` e `meterF2` = `0`), já na
  primeira leitura depois da parada (≤ 250 ms), e voltam a ter valor na primeira leitura depois
  da volta.
- **Com sinal, o medidor nunca chega a zero exato.** Nas pausas da fala ele fica no ruído de
  fundo: menor valor medido 0,00057; 1% das leituras abaixo de 0,00094.
- **Dois zeros curtos sem queda conhecida:** 2 s às 14:40:34 e 0,2 s às 14:40:38. Áudio zerado
  sozinho, portanto, não basta para dizer que caiu.
- O input estava **mutado** (`muted=True`) e mesmo assim os medidores mostravam o som: dá para
  vigiar o sinal de um input que não está no ar.

**Resposta à pergunta do spec.** Não há campo de "sem sinal" no XML. A queda aparece como
**áudio em zero exato + imagem congelada (snapshots iguais)**, com atraso de até 250 ms no áudio
e de um intervalo de snapshot na imagem.

**Impacto no Plano 2.** Regra de sinal da live (substitui os candidatos da §6.5 do spec):

- **sem sinal** = medidores em zero exato **e** dois snapshots seguidos iguais;
- **com sinal** = medidor acima de zero **ou** snapshot diferente do anterior.
- Os snapshots só precisam ser tirados enquanto o áudio estiver zerado (o áudio é o gatilho, a
  imagem confirma), com intervalo curto (~1 s) para caber na janela de 3 s da queda.
- O input de snapshot é a **key** do input, não o título (o título deste preset tem dois espaços:
  `SRT  5000`).
- Consequências aceitas: um envio que manda imagem parada **sem áudio** (uma tela "aguarde" muda,
  por exemplo) conta como sem sinal. Antes da live, isso é o comportamento certo: a live só
  "começa" quando há movimento ou som. Durante a live, uma pausa assim por mais de 3 s leva à
  contingência, e volta quando o envio se mexer.
- Não observado: queda longa (minutos). A volta depois de 34 s foi automática; a volta depois de
  vários minutos fica para o ensaio (Plano 5).

### Segunda rodada (2026-12-09)

Mesmo input, das 10:48:09 às 10:58:26 (2466 leituras a cada 250 ms). Horários anotados pelo usuário,
conferidos com o CSV:

| Passo (usuário) | No CSV |
|---|---|
| 10:52 parou o SRT, 10:54 voltou | medidores em zero exato de 10:52:28,9 a 10:54:17,8 (109 s) |
| 10:55 tirou o som no envio, 10:56 voltou | zero exato de 10:55:02,1 a 10:56:03,5 (61,6 s) |
| 10:57 tirou e voltou o som | zero exato de 10:57:00,4 a 10:57:02,1 (2 s) |
| 10:57 congelou a imagem, 10:58 voltou | medidores **acima de zero** o tempo todo |

- **Queda de quase 2 min:** zero exato do começo ao fim e volta sozinha quando o envio volta.
- **Som tirado no envio:** pelo áudio é igual a uma queda (zero exato). Só a imagem separa os dois
  casos, que é a regra do detector: sem sinal = zero **e** duas imagens seguidas iguais.
- **Imagem congelada no envio, com som:** os medidores não zeram, então o detector diz "com sinal". É
  o que a spec quer (§6.5: tela congelada com som é live normal).
- Zeros curtos com sinal: uma leitura (0,25 s) às 10:48:59 e outra às 10:51:30, dentro do já visto.
- De novo, nenhum outro atributo do input mudou.

- **Imagem congelada na origem não dá snapshots iguais.** O console do s1 só mostrou "IMAGEM IGUAL"
  com o SRT cortado (o vMix segura o último quadro). Com a imagem congelada no envio, os snapshots
  seguidos saíram diferentes: o vídeo é recomprimido no envio, e cada quadro decodificado muda um
  pouco. O detector compara o SHA-1 do JPG, então **uma tela congelada na origem e sem som conta
  como "com sinal"** e vai ao ar. Isso contraria a §6.5 ("Tela congelada sem som é sem sinal... uma
  tela parada pode ser o 'aguarde' de quem transmite") e a "consequência aceita" da primeira rodada
  acima. A queda do SRT, que era o caso principal, continua detectada. Para separar o congelado
  do parado de verdade é preciso comparar as imagens com tolerância (por exemplo, SSIM pelo
  `ffmpeg`, que o instalador do Plano 5 já põe junto com o `ffprobe`), com um limite medido nos
  snapshots desta rodada (abaixo).
- **Snapshots com o som tirado:** os 32 snapshots de 10:55:01 a 10:56:03 (um a cada 2 s) têm hashes
  MD5 todos diferentes. Com a imagem andando e o som cortado, o detector diz "com sinal": a live
  com o som cortado **não** vai para a contingência.

### Tolerância para "imagem igual" (snapshots da segunda rodada)

Os 308 snapshots (um a cada 2 s, 1920×1080) comparados com o anterior pelo `ffmpeg`, em tons de
cinza e reduzidos para 480×270:

| Trecho | Pares | PSNR | SSIM | Hash igual? |
|---|---|---|---|---|
| Queda do SRT (o vMix segura o quadro) | 53 | ∞ | 1,0000 | sim |
| Imagem congelada na origem (10:57:07 a 10:58:05) | 30 | **53 a 64 dB** | 0,9984 a 1,0000 | não |
| Imagem andando, som tirado | 31 | 11 a 35 dB | 0,45 a 0,97 | não |
| Imagem andando, normal | 193 | 2 a 36 dB, e dois de 70 dB | até 0,98, e dois de 1,0000 | não |

- Os dois pares de 70 dB são cartelas paradas **do próprio programa**: os créditos "BRDE / FSA" e o
  logo "Vaca Amarela", com som (medidores entre 0,4 e 0,9). Como o detector só compara imagens com o
  áudio zerado, uma cartela parada com som continua "com sinal", como a spec quer.
- Fora as cartelas, imagem andando nunca passou de 36 dB; imagem congelada na origem nunca ficou
  abaixo de 53 dB. **Um limite de ~45 dB separa os dois com ~10 dB de folga de cada lado.**
- O envio de teste era um programa gravado (vinhetas, créditos), não uma câmera ao vivo. Uma câmera
  parada num palco vazio e sem som pode passar do limite e contar como congelada; pela spec isso é
  aceitável (tela parada sem som é sem sinal), mas o limite deve ser conferido no ensaio com a
  câmera de verdade e com o intervalo de 1 s do detector (aqui foram 2 s).

**Correção proposta:** com o áudio zerado, "imagem igual" passa a ser PSNR ≥ 45 dB entre o snapshot e
o anterior (`ffmpeg`, cinza, 480×270), e não mais o hash igual. O hash igual continua valendo como
atalho (a queda do SRT dá arquivos idênticos).

## S4 — edição do vMix

vMix **29.0.0.49, edição 4K**. Inputs **SRT disponíveis** (o preset já tem dois: `SRT  5000` e
`SRT 192.168.18.201 4578`). O preset usa 19 inputs; o número de inputs não é limitação para a
grade.

## S2 — precisão do corte

**O que foi feito.** 10 repetições com a versão antiga do script (um vídeo de 1 min em
`C:\videos`). A cada uma: `AddInput`, `Cut` numa hora redonda do relógio, `Fade` de 1 s, e
`AddInput` com `Cut` na hora, sem esperar o arquivo abrir. Essa versão não manda `Play`.

| Medida | mín | média | máx |
|---|---|---|---|
| `AddInput` até o input aparecer | 193 ms | 292 ms | 314 ms |
| até a duração aparecer (arquivo aberto) | 194 ms | 293 ms | 315 ms |
| `Cut` até o `<active>` mudar | 49 ms | 76 ms | 108 ms |
| `Fade` de 1 s até o `<active>` mudar | 1022 ms | 1045 ms | 1071 ms |
| `AddInput` + `Cut` sem pré-carga até o `<active>` | 222 ms | 249 ms | 278 ms |
| atraso do próprio script | −1 ms | 1 ms | 2 ms |

**Resposta à pergunta do spec.**
- O corte fica bem dentro de 1 s: o programa troca 50 a 110 ms depois do comando.
- Carregar um vídeo leva 0,2 a 0,3 s, e a duração já vem junto. Os 2 min de pré-carga do motor
  sobram; mesmo uma carga na hora (serviço reiniciado) põe o vídeo no programa em 0,3 s.
- **No `Fade`, o `<active>` só muda no fim da transição** (duração + ~45 ms). O executor guarda o que
  pôs no ar e não relê o `<active>` a cada ciclo, então isso não causa transição repetida. Só a
  checagem "já está no programa" do adaptador, logo depois de um reinício, veria o input antigo
  durante um fade em andamento.

### Pelo caminho do executor (script novo, 2026-12-09)

10 repetições. Na hora marcada: `Play` e `Cut` (ou `Fade` de 1 s), com o arquivo carregado antes; e
a retomada: `AddInput` na hora, espera abrir, `SetPosition` em 30 s, `Play` e `Cut`. Tempos contados
da hora marcada:

| Medida | mín | média | máx |
|---|---|---|---|
| `AddInput` até o arquivo abrir | 186 ms | 294 ms | 319 ms |
| corte: vídeo começa a andar | 51 ms | 62 ms | 66 ms |
| corte: input no programa | 83 ms | 103 ms | 130 ms |
| fade: vídeo começa a andar | 25 ms | 56 ms | 67 ms |
| fade: `<active>` muda (fim do fade) | 1031 ms | 1067 ms | 1089 ms |
| retomada: vídeo anda | 241 ms | 253 ms | 266 ms |
| retomada: input no programa | 277 ms | 292 ms | 309 ms |
| atraso do próprio script | −1 ms | 0 ms | 2 ms |

Na retomada, o vídeo entrou no programa em **30 034 a 30 075 ms** (pedido: 30 000 ms).

**Resposta à pergunta do spec.**
- Corte na hora certa: o programa troca ~0,1 s depois do comando e o vídeo já está andando. Como o
  `Play` vai antes do `Cut`, os primeiros ~40 ms do vídeo tocam fora do ar (2 quadros a 60 fps).
- A retomada funciona: o `SetPosition` vale num arquivo que acabou de abrir, e o vídeo entra no ar
  ~0,3 s depois da hora, no ponto pedido (+34 a +75 ms).
- Os 2 min de pré-carga sobram: mesmo sem pré-carga, o vídeo entra em 0,3 s.
- Nada a mudar no executor por causa do S2.

## S3/S6 — reabrir o vMix e a saída SDI

### Login automático (2026-12-09)

- O usuário do vMix é uma **conta de domínio**. O `netplwiz` não lista conta de domínio; o
  **Autologon da Sysinternals** (usuário, domínio e senha) funcionou.
- Do clique em reiniciar até o vMix aberto com o preset (atalho na pasta Inicializar):
  **1 min 47 s**.
- **Impacto no Plano 5:** com conta de domínio, uma senha que expira ou que o TI troca quebra o
  login automático, e o vMix não volta sozinho na próxima queda de energia. O instalador precisa
  avisar isso. O caminho é pedir ao TI uma conta com senha que não expira, ou usar uma conta local
  só para o playout. Uma política do domínio (por exemplo, um aviso legal antes do login) também
  bloquearia o login automático.

### Usuário logado e saída externa (S6), 2026-12-09

Log `s3-vmix-20261209-110354.log`, script num PowerShell normal:

- script e vMix na **sessão 1** (área de trabalho), com janela `vMix 4K - 29.0.0.49 x64`;
- do `taskkill` ao vMix aberto: a **API respondeu em 5,2 s**; sem vMix por 5,7 s no total;
- **saída externa ao abrir: `False`.** Ela não volta sozinha. `StartExternal` religou em **0,4 s**.

**Impacto no Plano 5:** a rotina que reabre o vMix tem que mandar `StartExternal` logo que a API
responder. Hoje nenhum código religa a saída externa; a conferência só acusa
(`conferencia.ts`, "a saída externa (SDI) do vMix está desligada"). Sem isso, depois de reabrir, o
vMix fica no ar sem sinal na SDI.

### Serviço (sessão 0), 2026-12-09

Log `s3-PLAYOUT$-20261209-124101.log`, script rodando como serviço NSSM (conta do sistema):

- script na **sessão 0**, usuário `PLAYOUT$`;
- o `taskkill` fechou o vMix da área de trabalho e o script mandou abrir de novo com o preset;
- **a API não respondeu em 180 s**, e depois disso não havia `vMix64.exe` rodando: na sessão 0 o
  vMix não sobe.

**Resposta:** um serviço não consegue reabrir o vMix diretamente. Pior, ele consegue **fechar** o
vMix da área de trabalho. O serviço do playout nunca deve matar o vMix sem ter um caminho que o
traga de volta na sessão do usuário.

### Tarefa agendada disparada por um serviço, 2026-12-09

Tarefa `PlayoutReabrirVmix` (usuário `vmix`, "Executar somente quando o usuário estiver
conectado") disparada por um serviço NSSM com `schtasks /run /tn PlayoutReabrirVmix`. Log
`s3-vmix-20261209-124745.log`:

- script na **sessão 1**, usuário `vmix`: a tarefa roda na área de trabalho do usuário logado,
  mesmo disparada da sessão 0;
- **API respondeu em 2,8 s** depois de abrir o vMix; sem vMix por 6,5 s no total;
- saída externa ao abrir: `False` de novo; `StartExternal` religou em 3,6 s (0,4 s no caminho 1);
- o usuário viu o vMix voltar na tela, com o preset certo e a saída externa ligada.

### Resposta do S3/S6 e impacto no Plano 5

- **Caminho para reabrir o vMix:** o serviço do playout dispara uma **tarefa agendada interativa**
  do usuário do vMix (`schtasks /run`). Abrir direto do serviço não funciona (sessão 0). O
  instalador cria a tarefa; ela precisa do usuário logado, o que o login automático garante
  (1 min 47 s do reinício até o vMix com o preset).
- **Saída externa:** nunca volta sozinha. Depois de reabrir, mandar `StartExternal` assim que a API
  responder e conferir o `<external>` (levou 0,4 a 3,6 s para ficar `True`).
- **Tempo sem vMix:** 6 a 7 s do fechamento até a API responder, mais o `StartExternal`.
- O serviço do playout nunca deve matar o vMix por conta própria: o `taskkill` funciona da sessão
  0, mas o vMix só volta pela tarefa.

## S5 — gravação em sequência

**O que foi feito.** Rodado duas vezes (11:21 e 11:23) com a primeira versão do script:
`StartRecording`, 10 s, `StopRecording` e `StartRecording` na hora, 10 s, `StopRecording`. Os
arquivos da pasta de gravação, pelo `Get-ChildItem` (o vMix põe o prefixo configurado e a data e
hora no nome):

| Arquivo | Criado | Última escrita |
|---|---|---|
| `<prefixo> - 09 dezembro 2026 - 11-21-37 .mp4` | 11:21:37,706 | 11:21:47,653 |
| `<prefixo> - 09 dezembro 2026 - 11-21-47 .mp4` | 11:21:47,683 | 11:21:57,659 |
| `<prefixo> - 09 dezembro 2026 - 11-23-46 .mp4` | 11:23:46,981 | 11:23:56,993 |
| `<prefixo> - 09 dezembro 2026 - 11-23-57 .mp4` | 11:23:57,030 | 11:24:07,030 |

**Resposta à pergunta do spec.** O vMix aceita o `StartRecording` logo depois do `StopRecording`:
cada parada e reinício gera **dois arquivos**, de ~10 s cada. Entre a última escrita do primeiro e a
criação do segundo passaram **30 ms e 37 ms** (cerca de 2 quadros a 60 fps). As durações pelo
`ffprobe` não foram medidas; os horários dos arquivos já mostram que a perda fica abaixo de 0,1 s.

**Impacto.** Gravar itens seguidos em arquivos separados custa só alguns quadros entre eles.

**Terceira rodada (11:41), com o console.** Mais dois arquivos (`11-41-34`: 34,780 a 44,808;
`11-41-44`: criado 44,841, 33 ms depois). O console mostra como o `<recording>` se comporta:

- depois do `StartRecording`, o `<recording>` fica `False` por ~0,1 s e só então vira `True`;
- com `StopRecording` e `StartRecording` seguidos, ele **nunca aparece `False`**: continua `True`
  e só o nome do arquivo muda;
- depois do último `StopRecording`, ele vira `False` em até 56 ms;
- o atributo `filename1` traz o caminho do arquivo que está sendo gravado (útil para o registro
  dizer em que arquivo cada item foi gravado), e `duration` conta os segundos.

**Script novo, com as duas fases (12:32).**

| Fase | Arquivos | Entre um e outro |
|---|---|---|
| 1: `StopRecording` e `StartRecording` na hora | `12-32-10` (10,056 a 20,081) e `12-32-20` (criado 20,112) | 31 ms |
| 2: como o adaptador, espera o `False` e inicia | `12-32-33` (33,136 a 43,166) e `12-32-43` (criado 43,201) | 35 ms |

- Depois que o `StopRecording` responde, o `<recording>` continua **`True` por ~60 ms** (60 e 65 ms
  medidos; a leitura 24 ms depois do comando ainda veio `True`, com `duration="0"`).
- Depois do `StartRecording`, ele fica `False` por ~0,1 s (já com o nome do arquivo novo) e só
  então vira `True`.
- Esperar o `False` antes de iniciar não ganha nada: perde 35 ms, contra 31 ms do jeito direto.

**Defeito confirmado no executor (Plano 2).** Entre dois itens seguidos com gravação, o executor
chama `pararGravacao` e logo depois `iniciarGravacao` (`executor.ts`, `aplicarGravacao`). O
adaptador só manda `StartRecording` se o vMix **não** disser que está gravando
(`adaptador-vmix.ts`, `iniciarGravacao`), e a leitura logo depois do `StopRecording` vem `True`
por ~60 ms. Então o adaptador não manda nada, o executor marca a gravação nova como feita e
ninguém tenta de novo: **o segundo item não é gravado.** Correção: na troca de uma gravação para
outra, mandar o `StartRecording` sem conferir o estado (o vMix aceita na hora e abre o arquivo
novo). A conferência do estado continua valendo para o caso de depois de um reinício.

## Correções que os spikes trouxeram

| # | O quê | Onde | Quando |
|---|---|---|---|
| 1 | Na troca de uma gravação para outra, mandar `StartRecording` sem conferir o estado (o segundo item seguido não era gravado) | `adaptador-vmix.ts` | **feita** (2026-12-09): até 1 s depois do pedido oposto, não confere o estado |
| 2 | "Imagem igual" por PSNR ≥ 45 dB (ffmpeg), não por hash (uma tela congelada na origem e sem som ia ao ar) | `detector-de-sinal.ts` / `snapshots-vmix.ts` / `cinza-ffmpeg.ts`, `midia.ffmpeg` | **feita** (2026-12-09); veja abaixo |
| 3 | Reabrir o vMix por uma tarefa agendada interativa do usuário do vMix, disparada pelo serviço; nunca matar o vMix sem esse caminho | instalador e runtime | Plano 5 |
| 4 | Depois de reabrir, `StartExternal` e conferir `<external>` | runtime | Plano 5 |
| 5 | Login automático: Autologon da Sysinternals para conta de domínio; avisar que senha que expira quebra a volta sozinha | instalador e documentação | Plano 5 |
| 6 | Registro: guardar o `filename1` do `<recording>` (arquivo em que cada item foi gravado) | registro | Plano 4 ou 5 (opcional) |

**Como ficou a correção 2.** Conferida com os snapshots do S1 pelo código novo (`CinzaFfmpeg` + `psnrDb`): imagem
congelada na origem, 53,1 a 64,2 dB entre snapshots seguidos e 54,2 a 55,3 dB contra o primeiro da série (todos ≥ 45);
SRT caído, snapshots idênticos; imagem andando, 2,0 a 36 dB, menos os dois cartões parados de 70,9 dB, que tinham som.
O ffmpeg levou ~27 ms por snapshot (Mac). Sem ffmpeg na máquina, só o hash decide, como antes. Se o ffmpeg falha
depois de ter funcionado, o snapshot sem a imagem em cinza não decide nada, e com o áudio zerado por 10 s sem imagem
comparável a live é tratada como sem sinal. Resta uma janela pequena: o detector é recriado a cada grade, e se o
ffmpeg falhar já nos dois primeiros snapshots de uma grade, esses dois são comparados só pelo hash.

**No ensaio:** o passo 6 do teste das lives (`api/ENSAIO.md`) congela a imagem no envio, sem som; a contingência deve
entrar em ~15 s.

