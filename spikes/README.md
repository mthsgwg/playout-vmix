# Spikes do vMix (Plano 0)

Scripts descartáveis para responder às perguntas S1–S6 do spec
(`docs/superpowers/specs/2026-11-25-playout-vmix-design.md`, §10). **Rodar só na máquina de
teste.** Alguns cortam o programa, param o vMix ou gravam.

## Pré-requisitos

- Node 18 ou mais novo (o mesmo instalado para o NTV-GC). Os scripts não têm dependências.
- vMix com o **Web Controller ligado** (Configurações → Web Controller), porta 8088.
- Outro endereço: `set VMIX_URL=http://127.0.0.1:8088` antes de rodar.
- Um preset de teste com pelo menos: um input **SRT**, um vídeo qualquer
  e a saída externa (SDI) configurada.

Abra um terminal (PowerShell) na pasta do repositório.

## S1 + S4 — sinal do SRT e edição do vMix

```
node spikes/s1-sinal-srt.mjs --input 19 --saida s1.csv --snapshots .\snapshots
```

- `--input` aceita o **número** do input no vMix (o que aparece no canto do input, por exemplo 19)
  ou o título. Se não achar, o script lista todos os inputs com número e título.

- Ao iniciar, o script mostra a **versão e a edição** do vMix (S4).
- A cada 250 ms ele grava todos os atributos do input no `s1.csv` e mostra no console **só o que
  mudou**.
- Ele também avisa `ÁUDIO MUDO` / `áudio presente` pelos medidores e `IMAGEM IGUAL` quando dois
  snapshots seguidos são idênticos.

Roteiro, com cerca de 60 s em cada passo e anotando a hora de cada um:

1. O envio SRT funcionando normal (OBS ou ffmpeg em outra máquina).
2. **Parar o envio** (desconectar).
3. Voltar o envio.
4. Mandar **imagem congelada**, por exemplo uma fonte de imagem fixa no OBS.
5. Mandar **áudio mudo**.

Anote, para cada passo, qual atributo mudou e quanto tempo depois do passo.

## S2 — precisão do corte

```
node spikes/s2-precisao-corte.mjs --arquivo "C:\videos\teste-1min.mp4" --repeticoes 10
```

Antes de rodar, ponha **qualquer input no programa** (uma cor, por exemplo): o script volta para ele
entre as medidas. Use um vídeo de pelo menos 1 min. Leva uns 30 s por repetição.

O script faz o que o executor do playout faz e mede, contando da hora marcada:

- **corte**: o arquivo já carregado (o playout carrega 2 min antes); na hora, `Play` e `Cut`.
  `corteNoAr` é quando o input vira o programa; `corteAnda` é quando o vídeo começa a andar.
- **fade**: o mesmo com `Play` e `Fade` de 1 s (`fadeNoAr`, `fadeAnda`).
- **retomada**: o caso do serviço que reinicia no meio de um item. Na hora: `AddInput`, espera abrir,
  `SetPosition` em 30 s, `Play` e `Cut` (`retomadaNoAr`, `retomadaAnda`). A linha "posição ao
  entrar" mostra se o vídeo entrou mesmo em 30 s ou se o `SetPosition` foi ignorado.
- `carga` e `abriu`: quanto o `AddInput` demora até o input aparecer e até o arquivo abrir.
- `atrasoDoScript`: quanto o próprio script atrasou para mandar o comando (deve ficar perto de 0).

Se algum input de teste sobrar no vMix por causa de erro, o script avisa no fim; apague à mão.

## S3 + S6 — reabrir o vMix e a saída SDI

**Antes:** salve o preset de teste no vMix. O script mata o vMix sem salvar. Para o S6 a máquina
precisa da saída externa (placa SDI) configurada no preset; se ela não tiver placa, me avise.

```
powershell -ExecutionPolicy Bypass -File spikes\s3-reabrir.ps1 -Preset "C:\presets\teste.vmix"
```

O script mata o vMix, reabre com o preset e mede quanto tempo a API leva para responder. Depois
confere se a saída externa voltou e, se não voltou, chama `StartExternal` e mede de novo. Ele
também registra em qual sessão do Windows o vMix abriu e se tem janela. O log
(`s3-<usuário>-<data>.log`) fica na pasta `spikes`. Teste os três caminhos e anote qual abre o
vMix **na área de trabalho**:

1. **Usuário logado:** rode o comando acima num PowerShell normal.
2. **Serviço (sessão 0):** com o [NSSM](https://nssm.cc), num PowerShell **como administrador**
   (troque os caminhos pelos seus):

   ```
   nssm install PlayoutTesteS3 powershell.exe -ExecutionPolicy Bypass -File C:\playout-vmix\spikes\s3-reabrir.ps1 -Preset C:\presets\teste.vmix
   nssm set PlayoutTesteS3 AppExit Default Exit
   nssm start PlayoutTesteS3
   ```

   A linha do `AppExit` é obrigatória: sem ela o NSSM roda o script de novo quando ele termina,
   e o vMix fica sendo morto e reaberto sem parar. O log deste caminho sai com o usuário
   `SYSTEM` (`s3-SYSTEM-...log`). Em geral o vMix abre **sem janela** ou nem abre.
3. **Tarefa agendada interativa:** no Agendador de Tarefas, crie a tarefa `PlayoutReabrirVmix`,
   para o usuário do vMix, com a opção "Executar somente quando o usuário estiver conectado" e a
   ação `powershell.exe` com os argumentos
   `-ExecutionPolicy Bypass -File C:\playout-vmix\spikes\s3-reabrir.ps1 -Preset C:\presets\teste.vmix`.
   Depois dispare a tarefa **a partir de um serviço**, que é como o playout vai fazer:

   ```
   nssm install PlayoutTesteS3Tarefa schtasks.exe /run /tn PlayoutReabrirVmix
   nssm set PlayoutTesteS3Tarefa AppExit Default Exit
   nssm start PlayoutTesteS3Tarefa
   ```

   O log deste caminho sai com o nome do usuário logado.

No fim, remova os serviços de teste:

```
nssm remove PlayoutTesteS3 confirm
nssm remove PlayoutTesteS3Tarefa confirm
```

**Login automático:** configure o login automático do usuário do vMix (`netplwiz` ou
Autologon da Sysinternals) e o vMix para abrir com o preset ao entrar. Reinicie a máquina e
cronometre do botão de reiniciar até o vMix estar no ar com o preset.

## S5 — gravação em sequência

```
node spikes/s5-gravacao.mjs --segundos 10
```

O script grava em duas fases e mostra cada mudança de `<recording>`:

1. inicia, para e inicia de novo na hora, e para;
2. como o adaptador do playout, que só inicia quando o vMix diz que já parou: inicia, para,
   espera o vMix dizer que parou (mostra quanto demorou), inicia de novo e para.

Depois abra a pasta de gravação do vMix e confira quantos arquivos saíram, a
duração de cada um (VLC ou `ffprobe`) e quanto se perdeu entre eles. Com o `ffprobe`:

```
ffprobe -v error -show_entries format=duration -of csv=p=0 "<arquivo>"
```

Para ver quanto se perdeu entre eles, rode no PowerShell, trocando a pasta pela de gravação do vMix:

```
Get-ChildItem "C:\Users\<usuário>\Documents\vMixStorage" | Sort-Object CreationTime | ForEach-Object { "{0}  criado {1:HH:mm:ss.fff}  última escrita {2:HH:mm:ss.fff}" -f $_.Name, $_.CreationTime, $_.LastWriteTime }
```

O trecho perdido é mais ou menos a hora de criação do segundo arquivo menos a última escrita do
primeiro.

## Relatório

Escreva os resultados em `docs/superpowers/reports/AAAA-MM-DD-spikes-vmix.md`, com as perguntas
da Tarefa 5 do `docs/superpowers/plans/2026-11-25-plano-0-spikes-vmix.md`. Pode colar a saída do
console e anexar os CSV e logs. Se preferir, me mande as saídas e eu escrevo o relatório:

- S2: o console inteiro (as linhas `#1`… e o resumo);
- S3/S6: os três logs `s3-*.log` e o tempo do reinício com login automático;
- S5: o console, a saída do comando do `Get-ChildItem` e a duração de cada arquivo.
