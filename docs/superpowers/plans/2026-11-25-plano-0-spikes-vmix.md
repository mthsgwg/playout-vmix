# Plano 0 — Spikes no vMix (máquina de teste)

> **Para quem executa:** este plano é de **spike** (descartável): scripts sem testes automatizados,
> escritos no Mac e **rodados na máquina de teste Windows com vMix**. O produto é um relatório,
> não código de produção. Passos com caixa (`- [ ]`) para acompanhar.

**Objetivo:** responder às perguntas S1–S6 do spec antes de escrever os adaptadores reais (Plano 2).

**Arquitetura:** scripts Node puros (`.mjs`, sem dependências, `fetch` nativo) em `spikes/`, que
falam com a API HTTP do vMix e gravam o que observam em CSV/console. Um script PowerShell só onde
é preciso matar/abrir processo.

**Stack:** Node ≥ 18 (o mesmo instalado para o NTV-GC), PowerShell 5+.

**Spec:** `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` (§6.5, §7.3, §9, §10)

## Restrições globais

- Rodar **somente na máquina de teste**, nunca na de produção.
- `VMIX_URL` padrão `http://127.0.0.1:8088`; Web Controller do vMix ligado.
- Os scripts não interpretam nomes de campos do XML de antemão: **despejam todos os atributos** e
  mostram o que mudou, porque descobrir os nomes é o objetivo do spike.
- Resultado de cada spike vai para `docs/superpowers/reports/2026-xx-xx-spikes-vmix.md`
  (data do dia em que rodar).

## Foco de revisão

- Sinal SRT que **trava sem desconectar** (imagem parada, áudio mudo) — é o caso que a conexão não
  denuncia; S1 precisa cobrir.
- vMix reaberto **por um serviço** (sessão 0) abre sem janela ou não abre — S3 precisa testar os
  três caminhos.
- Saída externa (SDI) que **não volta sozinha** depois de reabrir — S6.
- Corte atrasado porque o arquivo **ainda está carregando** — S2 mede carregado vs. não carregado.
- Duas gravações seguidas **perdendo trecho** entre parar e iniciar — S5.

---

### Tarefa 1: Biblioteca comum + S1/S4 (sinal SRT, edição)

**Arquivos:**
- Criar: `spikes/lib/vmix.mjs`
- Criar: `spikes/s1-sinal-srt.mjs`
- Criar: `spikes/README.md` (como rodar cada script)

**Interfaces (`spikes/lib/vmix.mjs`):**
- `fn(nome: string, params?: Record<string,string>): Promise<void>` — `GET ${VMIX_URL}/api/?Function=nome&...`; lança erro se `!res.ok`.
- `estadoXml(): Promise<string>` — `GET ${VMIX_URL}/api/` como texto.
- `inputs(xml: string): Array<Record<string,string>>` — atributos de cada `<input ...>` via regex de atributos (`/(\w+)="([^"]*)"/g`), mais `texto` com o conteúdo interno.
- `raiz(xml: string, tag: string): string | null` — conteúdo de uma tag de primeiro nível (`<external>`, `<recording>`, `<edition>`, `<version>`).

- [ ] **Passo 1: escrever `spikes/lib/vmix.mjs`** com as quatro funções acima.
- [ ] **Passo 2: escrever `spikes/s1-sinal-srt.mjs`**
  - Argumentos: `--input <título do input SRT>` `--ms 250` `--saida s1.csv` `--snapshots <pasta>`.
  - Ao iniciar, imprime `edition`, `version` e quantos inputs existem (S4).
  - A cada `--ms`: lê o XML, pega o input pelo título, grava no CSV `instante_iso;json_dos_atributos`; imprime no console **só os atributos que mudaram** em relação à leitura anterior, com o instante.
  - A cada 2 s: `fn('SnapshotInput', { Input: titulo, Value: <pasta>/snap-<n>.jpg })`; compara o tamanho e o hash SHA-1 com o snapshot anterior e imprime `IMAGEM IGUAL` quando forem idênticos.
- [ ] **Passo 3: rodar `node spikes/s1-sinal-srt.mjs --help`** no Mac só para ver que não há erro de sintaxe (sem vMix, deve falhar na conexão com uma mensagem clara).
- [ ] **Passo 4: commit**

```bash
git add spikes/
git commit -m "spike: script de observação do sinal SRT no vMix"
```

### Tarefa 2: S2 — precisão do corte

**Arquivos:** Criar: `spikes/s2-precisao-corte.mjs`

- [ ] **Passo 1: escrever o script**
  - Argumentos: `--arquivo <caminho.mp4>` `--repeticoes 10`.
  - Por repetição: marca `t0`, chama `fn('AddInput', { Value: 'Video|' + caminho })`, lê o XML a cada 50 ms até aparecer um input com o título do arquivo → **latência de carga**. Espera a próxima fronteira de 10 s do relógio (`T`), chama `fn('Cut', { Input: key })` exatamente em `T`, lê o XML a cada 20 ms até `<active>` ser o número desse input → **latência do corte**. Repete o corte com `fn('Fade', { Input: key, Duration: '1000' })`. Remove com `fn('RemoveInput', { Input: key })`.
  - Variante "sem pré-carga": `AddInput` e `Cut` no mesmo instante `T`; mede até `<active>`.
  - Ao final imprime mínimo/média/máximo de cada latência.
- [ ] **Passo 2: commit** (`spike: medição de latência de carga e corte`)

### Tarefa 3: S3/S6 — reabrir o vMix e a saída SDI

**Arquivos:** Criar: `spikes/s3-reabrir.ps1`

- [ ] **Passo 1: escrever o script PowerShell**
  - Parâmetros: `-Exe "C:\Program Files (x86)\vMix\vMix64.exe"` `-Preset "C:\...\preset.vmix"`.
  - `taskkill /IM vMix64.exe /F`; inicia `& $Exe $Preset`; mede quanto tempo até `Invoke-WebRequest http://127.0.0.1:8088/api/` responder 200.
  - Lê `<external>` do XML; se não estiver `True`, chama `Function=StartExternal` e mede até ficar `True` (S6).
  - Grava tudo em `s3-<caminho>.log`.
- [ ] **Passo 2: escrever em `spikes/README.md` os três caminhos a testar:**
  1. rodando o script num PowerShell **do usuário logado**;
  2. rodando como **serviço NSSM** (sessão 0) — anotar se o vMix aparece na área de trabalho;
  3. via **tarefa agendada** "executar somente quando o usuário estiver conectado", disparada por `schtasks /run /tn PlayoutReabrirVmix` a partir do serviço.
  E o teste de **login automático**: reiniciar a máquina e cronometrar até o vMix estar no ar com o preset.
- [ ] **Passo 3: commit** (`spike: reabrir vMix com preset e religar saída externa`)

### Tarefa 4: S5 — gravação em itens seguidos

**Arquivos:** Criar: `spikes/s5-gravacao.mjs`

- [ ] **Passo 1: escrever o script**: `StartRecording`; 10 s; `StopRecording` e logo em seguida `StartRecording`; 10 s; `StopRecording`. Lê `<recording>` a cada 100 ms e imprime as mudanças com instante.
- [ ] **Passo 2: anotar no README** que, depois de rodar, é preciso abrir a pasta de gravação do vMix e conferir: quantos arquivos, duração de cada um (VLC/ffprobe) e quanto tempo se perdeu entre eles.
- [ ] **Passo 3: commit** (`spike: gravação parar/iniciar em sequência`)

### Tarefa 5: Rodar na máquina de teste e escrever o relatório

**Arquivos:** Criar: `docs/superpowers/reports/AAAA-MM-DD-spikes-vmix.md`

- [ ] **Passo 1: S1** com um envio SRT de verdade (OBS ou ffmpeg em outra máquina) para um input SRT do preset de teste, nesta ordem, ~60 s cada: envio normal → **parar o envio** → voltar → **imagem congelada** (fonte de imagem fixa no OBS) → **áudio mudo**. Guardar CSV e console.
- [ ] **Passo 2: S2** com um vídeo de 1 min do acervo.
- [ ] **Passo 3: S3/S6** nos três caminhos + reinício com login automático.
- [ ] **Passo 4: S5.**
- [ ] **Passo 5: escrever o relatório** com, para cada spike: o que foi feito, o que se observou (campos do XML que mudaram e em quanto tempo), a resposta à pergunta do spec, e o impacto no Plano 2. Perguntas que o relatório precisa responder:
  - S1: qual campo do XML indica **sem sinal** num input SRT, e com que atraso? Imagem parada e áudio mudo são detectáveis (snapshot igual / medidor de áudio zerado)?
  - S2: latência de carga e de corte; quanto antes pré-carregar; o corte fica dentro de 1 s?
  - S3: qual dos três caminhos reabre o vMix na área de trabalho; tempo até a API responder; o login automático funciona?
  - S4: edição e versão; SRT disponível.
  - S5: quantos arquivos e quanto se perde entre eles.
  - S6: a saída externa volta sozinha? `StartExternal` funciona? quanto tempo sem sinal.
- [ ] **Passo 6: commit** (`docs: relatório dos spikes do vMix`)
