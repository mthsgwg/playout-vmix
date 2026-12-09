# Relatório dos spikes do vMix (Plano 0)

Máquina: vMix **29.0.0.49, edição 4K**, preset com 19 inputs. Spikes rodados pelo usuário;
resultados lidos do `s1.csv` e do que ele observou na tela.

| Spike | Situação |
|---|---|
| S1 — sinal do SRT | **feito** (2026-12-07) |
| S4 — edição do vMix | **feito** (2026-12-07) |
| S2 — precisão do corte | pendente (rodado com o script antigo; falta rodar o novo) |
| S3/S6 — reabrir o vMix e a saída SDI | login automático **feito** (2026-12-09); os três caminhos e a saída externa pendentes |
| S5 — gravação em sequência | **feito** (2026-12-09), menos a fase "como o adaptador" |
| S1, segunda rodada (som tirado, imagem congelada, queda longa) | **feito** (2026-12-09) |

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

- **Snapshots com o som tirado:** os 32 snapshots de 10:55:01 a 10:56:03 (um a cada 2 s) têm hashes
  MD5 todos diferentes. Com a imagem andando e o som cortado, o detector diz "com sinal": a live
  com o som cortado **não** vai para a contingência.

## S4 — edição do vMix

vMix **29.0.0.49, edição 4K**. Inputs **SRT disponíveis** (o preset já tem dois: `SRT  5000` e
`SRT 192.168.18.201 4578`). O preset usa 19 inputs; o número de inputs não é limitação para a
grade.

## S2 — precisão do corte

Pendente. A primeira tentativa (2026-12-09, 6 repetições) usou a versão antiga do script, que corta
sem mandar `Play` e não mede quando o vídeo anda. Falta rodar a versão nova (commit a3d71cc do branch
`spikes`, publicado em 2026-12-09).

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

### Os três caminhos e a saída externa

Pendente.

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

**Pendente:** a fase 2 do script novo. O adaptador só manda `StartRecording` quando o vMix diz que
não está gravando. Se o `<recording>` demorar para ficar `False` depois do `StopRecording`, o segundo
arquivo começa um ciclo do executor depois. A fase 2 mede essa demora.
