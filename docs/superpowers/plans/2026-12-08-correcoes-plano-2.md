# Correções do Plano 2 — vMix meio fora do ar e pisco de sinal da live

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development
> (recomendado) ou superpowers:executing-plans para implementar tarefa por tarefa. Passos com caixa
> (`- [ ]`) para acompanhar.

**Objetivo:** fechar os problemas que a revisão final do Plano 2 deixou abertos (N1–N4) e aplicar a
decisão do usuário de 2026-12-08 sobre o pisco de sinal da live depois da paciência.

**Arquitetura:** tudo dentro do que o Plano 2 já criou. A Tarefa 1 muda o executor
(`api/src/motor/executor.ts`) e o adaptador do vMix (`api/src/adaptadores/vmix/adaptador-vmix.ts`). A
Tarefa 2 muda a linha do tempo da live (`api/src/motor/linha-do-tempo.ts`), os tempos
(`api/src/motor/tipos.ts`), o spec (§6.5) e o `api/ENSAIO.md`.

**Stack:** a mesma do Plano 2 (TypeScript ^5.7.3, Jest ^30 + ts-jest ^29). Testes: `cd api && npx jest`.

**Spec:** `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` (§6.5; a Tarefa 2 atualiza o
texto com a decisão de 2026-12-08). Contexto da revisão: o ledger do Plano 2 em
`.superpowers/sdd/2026-12-07-plano-2-adaptadores-e-runtime/progress.md` (fora do git) e as sondas do
revisor em `/private/tmp/claude-501/s/655027207423/scratchpad/sondas/` (`sonda-revisao.spec.ts`,
`sonda-real.spec.ts`).

## Restrições globais

- `api/src/motor/**` continua puro: `pureza.spec.ts` continua passando.
- **Uma tela congelada nunca vai ao ar**: nunca se corta para um input sem sinal. Os 15 s de imagem
  parada depois de uma queda de uma live **já no ar** são decisão do usuário (§6.5) e não mudam.
- A tela nunca fica preta nem parada sem limite: se o que foi pedido não entra, sobe a camada de
  segurança (contingência; se ela falhar, a tela de segurança).
- Contrato da `PortaVmix` (Plano 2): rejeitar com `VmixSemResposta` (de `motor/portas.ts`) = o vMix
  não respondeu; `Error` comum = o input ou o arquivo não pode tocar. `VmixSemResposta` **nunca** vira
  o fato `arquivoFalhou` (não é culpa do arquivo).
- O playout **nunca remove nem renomeia** input cujo título não comece com `PO·`, exceto para adotar o
  input que ele mesmo pediu com `AddInput` (renomeando para `PO·<chave>·<hash8>`).
- Tempos novos entram em `Tempos`/`TEMPOS_PADRAO` (configuráveis pelo `playout.config.json`, que já
  lê qualquer chave de `TEMPOS_PADRAO`) e na tabela de tempos do `api/ENSAIO.md`.
- Nada de segredo em log, teste ou exemplo (token do Telegram).
- Commits pequenos, mensagens em português no estilo do repositório.

## Foco da revisão

- vMix que responde a umas chamadas e não a outras (5xx só no Play de um input; AddInput que trava o
  vMix por mais que `esperaCargaMs`): o ar não pode ficar com imagem parada ou preta por mais de
  `retentarArquivoMs` + um tick.
- vMix totalmente fora: as tentativas da camada de segurança falham em silêncio (sem fato, sem
  ocorrência) e, quando o vMix volta, o pedido entra na posição do relógio.
- AddInput que o vMix executa atrasado: nenhum input solto acumulando a cada nova tentativa.
- Pisco de sinal com a reserva no ar: a reserva não pode sair do ar nem ser recortada.
- Pisco de sinal depois da paciência com a contingência no ar: a live de verdade que chega depois
  ainda tem de entrar.

---

### Task 1: vMix meio fora do ar não segura a camada de segurança (N1–N4)

**Arquivos:**
- Modificar: `api/src/motor/executor.ts`, `api/src/motor/executor.spec.ts`, `api/src/motor/simulacao.spec.ts`
- Modificar: `api/src/adaptadores/vmix/adaptador-vmix.ts`, `api/src/adaptadores/vmix/adaptador-vmix.spec.ts`
- Modificar: `api/src/motor/portas.ts` (só o comentário do contrato, N4), `api/ENSAIO.md` (N3)

**Interfaces:** nenhuma assinatura pública muda.

**Regra (N1).** O executor guarda, para o pedido corrente (o `rotulo` da fonte pedida: carga e corte
do arquivo, corte da live, corte de uma fixa), **desde quando** o vMix vem respondendo com
`VmixSemResposta` sem nenhum sucesso no meio (`semRespostaDesde`). Zera em `marcarAplicada` e quando o
pedido muda.
- Passados `retentarArquivoMs` (10 s) de `semRespostaDesde`, **a cada tick**, se nenhuma camada de
  segurança estiver no ar (para uma live, a reserva dela também conta como segura), o executor tenta a
  contingência (`colocarFixo('contingencia', CORTE, …)`, que cai para a tela se a contingência falhar).
- Essa tentativa vem **antes** de tentar de novo a carga do arquivo do segmento no mesmo tick (fase 1
  do `aplicar`), não depois. Motivo, medido pelo revisor: uma carga que trava o vMix fazia a tentativa
  seguinte da contingência cair dentro da trava, e o quadro anterior ficava no ar.
- Depois disso, no mesmo tick, o pedido continua sendo tentado como hoje (carga, e o corte na posição do
  relógio). Quando o vMix responde, o pedido entra e `semRespostaDesde` zera.
- `VmixSemResposta` nunca chama `darComoFalho` nem começa a sequência de `arquivoEmFalha`.
- Fixa pedida (Rede Minas, contingência) sem resposta por `retentarArquivoMs`: `colocarFixo` passa a
  tratar o `VmixSemResposta` da fixa como uma falha dela e tenta a tela. Se a tela entrar, é o caminho
  de falha que já existe: ocorrência `fonteFixaFalhou` uma vez por sequência, `telaNoAr: true`, e a
  fixa volta a ser tentada a cada `retentarFonteFixaMs`. Antes desse prazo, e com a tela também sem
  resposta, devolve `false` sem ocorrência, como hoje.
- Live sem resposta por `retentarArquivoMs`: contingência, a menos que a reserva dela já esteja no ar.
  Sem `liveFalhou` (o aviso "vMix sem resposta" é do Plano 5).

**Regra (N2).** No adaptador, quando o `AddInput` de um caminho ficou sem resposta e o mesmo caminho é
carregado de novo, o adaptador primeiro procura no estado do vMix **o único input novo com o nome do
arquivo** que apareceu desde aquela tentativa. Achou: adota esse input via `abrirERenomear`, como já
faz com `semRespostaNaAbertura`, sem mandar outro `AddInput`. Achou mais de um: não adota nenhum e
segue a regra de ambiguidade que o adaptador já usa. Não achou: manda o `AddInput` de novo. Lembrar a
tentativa sem resposta respeita o `lembrarAbandonoMs` que já existe.

**Regra (N3).** Apagar a cerca de código solta em `api/ENSAIO.md:224` (o ```` ``` ```` logo depois do
parágrafo "A hora de cada linha tem milissegundos…"). Depois disso, o número de linhas com ```` ``` ````
no arquivo é par e cada bloco abre e fecha onde deve.

**Regra (N4).** O adaptador rejeita a carga com `VmixSemResposta` quando a **última** tentativa dentro
de `esperaCargaMs` ficou sem resposta (é o que o código faz). Documentar isso no comentário do
contrato em `portas.ts` e no do `carregar` do adaptador. Sem mudança de comportamento.

- [ ] **Passo 1: testes que falham (executor)**, no `describe('vMix sem resposta')` de
  `executor.spec.ts`, com o fake de portas já usado ali:
  - `corte do arquivo sempre sem resposta: contingência em retentarArquivoMs, o arquivo tentado de novo na posição do relógio`:
    a carga de H responde, o `colocarNoAr` de H rejeita com `VmixSemResposta`. G fica no ar até
    H.início + 10 s; no primeiro tick depois disso a contingência vai ao ar; H segue tentado a cada
    tick; quando o vMix volta (por exemplo em +25 s), H entra com `posicaoMs` 25000. Nenhum fato
    `arquivoFalhou`.
  - `carga sempre sem resposta: a contingência é tentada antes da carga no tick`: `carregar(H)` rejeita
    com `VmixSemResposta`. Em H.início + 10 s a contingência vai ao ar, e a ordem das chamadas ao fake
    nesse tick é `colocarNoAr(contingência)` antes de `carregar(H)`.
  - `Rede Minas sem resposta: a tela em retentarArquivoMs, uma ocorrência`: o corte da Rede Minas
    rejeita com `VmixSemResposta`. Em +10 s a tela vai ao ar e sai uma `fonteFixaFalhou` com
    `telaNoAr: true`, só uma; quando a Rede Minas responde, ela entra.
  - `live sem resposta: contingência em retentarArquivoMs; a reserva da própria live fica`.
  - `um sem resposta seguido de sucesso não deixa prazo correndo`: uma rejeição e depois sucesso; 10 s
    depois, nenhuma tentativa de camada de segurança.
  - `vMix todo fora: as tentativas falham em silêncio e o pedido entra na volta`: tudo rejeita com
    `VmixSemResposta`; nenhum fato e nenhuma ocorrência; na volta, o pedido entra na posição do relógio.
- [ ] **Passo 2: ajustar os testes que afirmam "nenhuma tentativa de camada de segurança durante a
  queda"**: as três listas `noAr` do `describe('vMix sem resposta')` em `executor.spec.ts` e o
  `expect` correspondente em `simulacao.spec.ts`. Passam a afirmar as tentativas depois de 10 s, que
  falham em silêncio. A sonda I1 (`simulacao.spec.ts:225`) continua dando H às 12:45:25 com `pos:25000`,
  sem fatos e sem o aviso "nada confirmado".
- [ ] **Passo 3: testes que falham (caminho real)**, em `adaptador-vmix.spec.ts` (Motor + `AdaptadorVmix`
  + `ClienteVmix` + `VmixHttpFalso`), a partir das sondas do revisor em `sonda-real.spec.ts`:
  - `HTTP 500 só no Play do input de H: contingência em 10 s`: G sai do ar para a contingência
    (`k-ct`) e H segue tentado.
  - `AddInput de H que trava o vMix: a contingência entra e não sobra input solto`: em 4 minutos de
    grade, a contingência fica no ar, há no máximo um input com o nome do arquivo `H.mp4` sem `PO·` a
    qualquer momento, e no fim ele foi adotado (título `PO·…`) ou não existe. (Na base de hoje são 16
    `AddInput` e 16 inputs `H.mp4`.)
- [ ] **Passo 4: implementar N1 (executor) e N2 (adaptador)** até os passos 1–3 passarem.
- [ ] **Passo 5: N3 e N4** (a cerca do ENSAIO e os comentários do contrato).
- [ ] **Passo 6: rodar tudo**: `cd api && npx jest && npx tsc --noEmit -p tsconfig.json && npm run build`.
  Esperado: todas as suítes passando, `tsc` e build limpos.
- [ ] **Passo 7: commits** (por exemplo, um para o executor, um para o adaptador, um para a doc).

### Task 2: pisco de sinal da live depois da paciência (decisão de 2026-12-08)

**Decisão do usuário (2026-12-08):** um pisco de sinal não tira a reserva do ar, e um pisco depois da
paciência com a contingência no ar não consome a live.

**Arquivos:**
- Modificar: `api/src/motor/tipos.ts`, `api/src/motor/linha-do-tempo.ts`, `api/src/motor/linha-do-tempo.spec.ts`,
  `api/src/motor/simulacao.spec.ts` (e `avisador.spec.ts` se a regra mexer em avisos)
- Modificar: `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` (§6.5), `api/ENSAIO.md` (tabela de tempos)

**Interfaces:**
- Produz: `Tempos.liveEstavelMs: number`, `TEMPOS_PADRAO.liveEstavelMs = 10_000`, com o comentário: sinal
  contínuo para a live contar como começada (§6.5); com a reserva no ar, a live só entra depois disso;
  com a contingência no ar, entra na hora, mas uma queda antes disso é pisco (volta a esperar, não
  consome a live).

**Regras (em `trechoLive`):**
- **R1, reserva no ar.** Em ESPERANDO, um sinal `presente` no instante `t` em que o plano de espera tem
  a reserva da live no ar **não corta**: a live entra em confirmação e a reserva segue. Se vier
  `ausente` antes do prazo, volta a ESPERANDO sem mudar nada no ar (a reserva continua de onde está,
  sem novo corte). O prazo é o menor entre `t + liveEstavelMs` e o fim da reserva no plano (fim do
  arquivo, ou a falha dela pelo fato `arquivoFalhou` de alvo `reserva`). No prazo, corta para a live com
  a transição do item; `inicioNoAr` = o prazo. Se a janela acabar (limite ou próximo fixo) ainda em
  confirmação, a live não foi ao ar: desfecho `reserva`.
- **R2, live que ainda não começou.** Uma live que foi ao ar vinda de ESPERANDO só conta como
  **começada** depois de `liveEstavelMs` de sinal contínuo, contado desde o `presente` que a trouxe
  (em R1, desde `t`, não desde o corte). Uma volta do sinal dentro dos 15 s de imagem parada recomeça a
  contagem. Uma queda de live não começada segue a regra que hoje vale para a queda dentro da paciência,
  **mesmo depois da paciência**: 15 s de imagem parada no ar (inalterado), depois contingência e de
  volta a ESPERANDO, `inicioNoAr = null`, a live não é consumida. Se a reserva ainda não começou nesta
  janela, o plano de espera a põe no ar como hoje (`reservaEm = max(de, fimPaciencia)`).
- **R3.** Live começada: as regras de hoje não mudam (queda depois da paciência → 15 s → CAÍDA →
  contingência; volta em até `esperaVoltaMs`, senão encerrada).
- **R4.** Janela que acaba com uma live não começada congelada no ar: desfecho como o da queda dentro
  da paciência (`semLive()`: `reserva` se houve reserva, senão `semSinal`).
- **R5.** Avisos: um pisco (R1 ou R2) não gera aviso de live que caiu, voltou, chegou ou encerrou, o
  mesmo tratamento que a queda dentro da paciência já tem. Se o avisador depender de
  `quedaEm < fimPaciencia`, ele passa a usar a mesma noção de "começada".
- Para saber se a reserva está no ar em `t` e quando ela acaba, fatorar o cálculo de
  `emitirPlanoDeEspera` numa função pura que devolve os segmentos do plano, sem emitir. A emissão segue
  usando a mesma função, para os dois caminhos não divergirem.

- [ ] **Passo 1: testes que falham** em `linha-do-tempo.spec.ts` (paciência de 5 min, `liveEstavelMs`
  10 s, queda 15 s, volta 60 s; horários relativos ao início da live):
  - `pisco com a reserva no ar não tira a reserva`: reserva no ar desde 5:00; `presente` 6:00,
    `ausente` 6:02 → um único segmento de reserva de 5:00 até o fim do arquivo, nenhum segmento de
    live, desfecho `reserva`.
  - `sinal estável com a reserva no ar corta depois de liveEstavelMs`: `presente` 6:00 sem queda →
    reserva 5:00–6:10, live a partir de 6:10 com a transição do item, `inicioNoAr` 6:10.
  - `a reserva que acaba durante a confirmação corta no fim dela`: reserva de 30 s (5:00–5:30),
    `presente` 5:25 → live a partir de 5:30.
  - `a reserva que falha durante a confirmação corta na falha`: `presente` 6:00, `arquivoFalhou`
    (alvo `reserva`) 6:05 → live a partir de 6:05.
  - `a janela que acaba em confirmação termina em reserva`.
  - `pisco depois da paciência com a contingência no ar não consome a live`: sem reserva; `presente`
    6:00, `ausente` 6:03 → live 6:00–6:18, contingência a partir de 6:18 e de volta a esperar;
    `presente` 8:00 sem queda → live a partir de 8:00 até o limite; desfecho `limite`, `inicioNoAr` 8:00.
  - `pisco logo depois da paciência deixa a reserva entrar`: com reserva; `presente` 4:58 (corte na
    hora), `ausente` 5:04 → live 4:58–5:19, reserva a partir de 5:19.
  - `a volta dentro dos 15 s recomeça a contagem`: `presente` 6:00, `ausente` 6:05, `presente` 6:08,
    `ausente` 6:15 → pisco: contingência a partir de 6:30 e de volta a esperar, sem `encerrada`.
  - `live começada que cai segue a regra de hoje`: `presente` 6:00, `ausente` 6:20 → CAÍDA,
    contingência 6:35, encerrada 7:20 sem volta.
  - `a janela que acaba com a live não começada congelada não é encerrada` (R4).
- [ ] **Passo 2: teste de ponta a ponta** em `simulacao.spec.ts` (Motor + executor com as portas
  falsas): reserva no ar, pisco de 2 s → o executor nunca chama `colocarNoAr` para o input SRT, e a
  reserva não é cortada de novo (nenhum `colocarNoAr` da reserva depois do primeiro).
- [ ] **Passo 3: implementar** `liveEstavelMs` e R1–R5 até os passos 1–2 passarem, com os testes que já
  existem passando. Atualizar o comentário de `trechoLive` (a descrição dos estados) com R1–R2.
- [ ] **Passo 4: spec e ENSAIO.** No §6.5 do spec:
  - "Live que não chega → programa reserva": o sinal que chega durante a reserva corta para a live
    depois de **10 s** de sinal contínuo (um pisco não tira a reserva do ar).
  - "Paciência do início": depois da paciência, com a contingência no ar, a live entra na hora, mas só
    conta como começada com 10 s de sinal contínuo; se cair antes, é pisco: 15 s de imagem parada,
    contingência, e continua esperando (não consome a live; a reserva ainda vale se não começou).
  - "Queda durante a live": vale para a live **começada**.
  - Citar a decisão do usuário de 2026-12-08.
  No `api/ENSAIO.md`, uma linha `liveEstavelMs` | `10000` na tabela de tempos.
- [ ] **Passo 5: rodar tudo**: `cd api && npx jest && npx tsc --noEmit -p tsconfig.json && npm run build`.
- [ ] **Passo 6: commits** (motor e testes; spec e ENSAIO).
