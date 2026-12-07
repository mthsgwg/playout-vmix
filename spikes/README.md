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

Mede três coisas e mostra mínimo, média e máximo de cada uma:

- quanto o `AddInput` demora até o input aparecer e ficar pronto;
- o atraso do `Cut` e do `Fade` disparados numa hora exata;
- o atraso de um corte **sem pré-carga** (`AddInput` e corte ao mesmo tempo).

## S3 + S6 — reabrir o vMix e a saída SDI

```
powershell -ExecutionPolicy Bypass -File spikes\s3-reabrir.ps1 -Preset "C:\presets\teste.vmix"
```

O script mata o vMix, reabre com o preset e mede quanto tempo a API leva para responder. Depois
confere se a saída externa voltou e, se não voltou, chama `StartExternal` e mede de novo. Ele
também registra em qual sessão do Windows o vMix abriu e se tem janela. Teste os três caminhos e
anote qual abre o vMix **na área de trabalho**:

1. **Usuário logado:** rode o comando acima num PowerShell normal.
2. **Serviço (sessão 0):** crie um serviço temporário com NSSM que rode o mesmo comando
   (`nssm install PlayoutTesteS3 powershell.exe -ExecutionPolicy Bypass -File <caminho>\s3-reabrir.ps1 -Preset <preset>`),
   inicie o serviço e veja o log. Em geral o vMix abre **sem janela** ou nem abre. Remova depois
   com `nssm remove PlayoutTesteS3 confirm`.
3. **Tarefa agendada interativa:** no Agendador de Tarefas, crie a tarefa `PlayoutReabrirVmix`
   que roda o mesmo comando, com a opção "Executar somente quando o usuário estiver conectado".
   Dispare de dentro do serviço do passo 2 com `schtasks /run /tn PlayoutReabrirVmix`.

**Login automático:** configure o login automático do usuário do vMix (`netplwiz` ou
Autologon da Sysinternals) e o vMix para abrir com o preset ao entrar. Reinicie a máquina e
cronometre do botão de reiniciar até o vMix estar no ar com o preset.

## S5 — gravação em sequência

```
node spikes/s5-gravacao.mjs --segundos 10
```

O script inicia a gravação, para e inicia de novo na hora e depois para, mostrando cada mudança
de `<recording>`. Depois abra a pasta de gravação do vMix e confira quantos arquivos saíram, a
duração de cada um (VLC ou `ffprobe`) e quanto se perdeu entre eles.

## Relatório

Escreva os resultados em `docs/superpowers/reports/AAAA-MM-DD-spikes-vmix.md`, com as perguntas
da Tarefa 5 do `docs/superpowers/plans/2026-11-25-plano-0-spikes-vmix.md`. Pode colar a saída do
console e anexar os CSV e logs. Se preferir, me mande as saídas e eu escrevo o relatório.
