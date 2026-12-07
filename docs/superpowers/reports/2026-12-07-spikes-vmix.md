# Relatório dos spikes do vMix (Plano 0)

Máquina: vMix **29.0.0.49, edição 4K**, preset com 19 inputs. Spikes rodados pelo usuário;
resultados lidos do `s1.csv` e do que ele observou na tela.

| Spike | Situação |
|---|---|
| S1 — sinal do SRT | **feito** (2026-12-07) |
| S4 — edição do vMix | **feito** (2026-12-07) |
| S2 — precisão do corte | pendente |
| S3/S6 — reabrir o vMix e a saída SDI | pendente |
| S5 — gravação em sequência | pendente |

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

## S4 — edição do vMix

vMix **29.0.0.49, edição 4K**. Inputs **SRT disponíveis** (o preset já tem dois: `SRT  5000` e
`SRT 192.168.18.201 4578`). O preset usa 19 inputs; o número de inputs não é limitação para a
grade.

## S2 — precisão do corte

Pendente.

## S3/S6 — reabrir o vMix e a saída SDI

Pendente.

## S5 — gravação em sequência

Pendente.
