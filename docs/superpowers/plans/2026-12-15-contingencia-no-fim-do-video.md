# A contingência sai no fim do vídeo — plano de construção

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a contingência no ar só sai no fim do vídeo da vez da lista do vMix (só um horário FIXO corta na hora), e os
itens seguintes andam junto.

**Architecture:** o runtime lê no XML a posição e a duração do vídeo da vez da contingência no programa e entrega ao motor,
que anota um fato `videoDaContingencia`. Uma função pura, `saidaDaContingencia`, diz quando a contingência sai de fato
a partir da hora da regra de hoje, usando só o que se sabia em cada instante; a linha do tempo (`trechoLive`,
`planoDeEspera`) passa todas as saídas da contingência por ela. Sem fato de vídeo, tudo fica como hoje.

**Tech Stack:** TypeScript, NestJS, Jest (`api/`); React, Vitest (`web/`, só um tipo).

**Spec:** `docs/superpowers/specs/2026-12-15-contingencia-no-fim-do-video-design.md` (aprovado em 2026-12-15). As
regras da live estão no §6.5 de `docs/superpowers/specs/2026-11-25-playout-vmix-design.md`.

## Global Constraints

- Trabalho na worktree `.worktrees/feat-contingencia-fim-do-video`, branch `feat/contingencia-fim-do-video`. Um commit
  por tarefa, com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nunca no `main`, nunca push.
- `api/src/motor` é puro: sem E/S e sem `Date.now()` (o `pureza.spec.ts` confere).
- Nunca ler nem commitar `api/playout.config.json`.
- Textos para o operador e para o log em português.
- Valores (em `Tempos`, `api/src/motor/tipos.ts`): `fimDoVideoMudouMs: 500`, `trocaNoFimMs: 1_000`,
  `leituraDoVideoMs: 2_000`, `antecipacaoSaidaMs: 300`, `videoMaximoContingenciaMs: 600_000`.
- Nenhum teste que já existe muda de resultado: sem fato `videoDaContingencia`, toda saída é a de hoje.
- Comandos de teste: `cd api && npx jest <arquivo>`; tudo: `cd api && npm test`; tipos: `cd api && npx tsc --noEmit`;
  web: `cd web && npm test` e `cd web && npx tsc -b`.

## Review Focus

1. **Leitura que chega depois de um corte já feito:** a linha não muda o passado; o programa seguinte não volta para a
   contingência. (Tarefa 1, teste "sabido em x"; Tarefa 2, teste "fato anotado depois da saída".)
2. **Fato velho de outra contingência** (a lista roda o dia inteiro fora do ar): não segura uma saída quando a
   contingência não estava no ar logo antes, como a reserva que entra direto depois de um pisco. (Tarefa 2.)
3. **Live com fade entrando da contingência:** a saída antecipa 300 ms mais a duração do fade. (Tarefa 2.)
4. **Contingência no programa sem leitura do vídeo** (imagem, duração 0, parada): sai na hora de hoje e o log diz uma vez
   por sequência. (Tarefas 1 e 4.)
5. **Duração absurda no XML** (mais de 10 min): ignorada, a contingência não fica presa; o log diz. (Tarefas 1 e 4.)

---

### Task 1: O fato, os tempos e a regra da saída

**Files:**
- Modify: `api/src/motor/tipos.ts` (o `Fato` e `Tempos`/`TEMPOS_PADRAO`)
- Create: `api/src/motor/saida-da-contingencia.ts`
- Test: `api/src/motor/saida-da-contingencia.spec.ts`
- Modify: `api/src/motor/testes/fabricas.ts` (fábrica `video`)
- Modify: `web/src/api/tipos.ts:429-442` (o espelho de `Tempos` ganha os cinco campos)

**Interfaces:**
- Produces:
  - `Fato` ganha `| { tipo: 'videoDaContingencia'; inicio: Instante; fim: Instante; em: Instante }` (o vídeo da vez,
    lido em `em`: começou em `inicio`, acaba em `fim`).
  - `Tempos` ganha os cinco campos das Global Constraints, cada um com uma linha de doc.
  - `export type VideoDaContingencia = Extract<Fato, { tipo: 'videoDaContingencia' }>`
  - `export function videosDaContingencia(fatos: readonly Fato[], tempos: Tempos): VideoDaContingencia[]`: os fatos de
    vídeo em ordem de `em` (ordenação estável), **sem** os de `fim − inicio > videoMaximoContingenciaMs` (a guarda).
  - `export function saidaDaContingencia(t: Instante, videos: readonly VideoDaContingencia[], tempos: Tempos, transicao: Transicao, teto: Instante): Instante`
  - Em `testes/fabricas.ts`: `video(inicio: string, fim: string, em: string): Fato` (horas no formato de `h()`).

- [ ] **Step 0: Preparar a worktree**

Run: `cd api && npm ci && npm test` e `cd web && npm ci && npm test`
Expected: tudo passa (é a base; se algo falhar, pare e avise).

- [ ] **Step 1: Escrever os testes que falham** em `saida-da-contingencia.spec.ts`, com `T = TEMPOS_PADRAO`,
  `CORTE = { tipo: 'corte' }`, `FADE = { tipo: 'fade', duracaoMs: 1_000 }`, `s = (x) => h(x)` e `ms` para somar
  milissegundos a um `h()`. Cada caso, `saidaDaContingencia(t, videosDaContingencia(fatos, T), T, transicao, teto)`:

| Teste | Fatos | t / transição / teto | Esperado |
| --- | --- | --- | --- |
| nada sabido: sai em t | nenhum | 10:31 / CORTE / ∞ | `h('10:31')` |
| vídeo no meio: sai no fim, 300 ms antes | `video('10:30:50','10:31:20','10:30:51')` | 10:31 / CORTE / ∞ | `h('10:31:20') − 300` |
| com 30 s, roda o seguinte (o pedido) | `video('10:30:20','10:30:50','10:30:21')`, `video('10:30:50','10:31:20','10:30:51')` | 10:31 / CORTE / ∞ | `h('10:31:20') − 300` |
| fade: antecipa também a duração dele | o do "vídeo no meio" | 10:31 / FADE / ∞ | `h('10:31:20') − 1_300` |
| nunca antes de t | vídeo de 10:30:50 a `h('10:31') + 200`, lido 10:30:51 | 10:31 / CORTE / ∞ | `h('10:31')` |
| teto do próximo FIXO | o do "vídeo no meio" | 10:31 / CORTE / `h('10:31:10')` | `h('10:31:10')` |
| vídeo velho: sai em t | `video('10:20:00','10:20:30','10:20:01')` | 10:31 / CORTE / ∞ | `h('10:31')` |
| seguinte não lido (regra 2), e não lido até `fim + 2 s` | `video('10:30:30','10:30:59','10:30:31')` | 10:31 / CORTE / ∞ | `h('10:31:01')` |
| seguinte não lido em t, lido antes de `fim + 2 s` | o anterior + vídeo de 10:30:59 a 10:31:29 lido em `h('10:31') + 500` | 10:31 / CORTE / ∞ | `h('10:31:29') − 300` |
| sabido em x: fato lido depois da saída não a muda | o do "vídeo no meio" + `video('10:31:10','10:31:40','10:31:25')` | 10:31 / CORTE / ∞ | `h('10:31:20') − 300` |
| conferência: troca até 1 s antes do fim previsto conta como o fim | o do "vídeo no meio" + vídeo de `h('10:31:20') − 500` a `h('10:31:50')` lido em `h('10:31:19')` | 10:31 / CORTE / ∞ | `h('10:31:20') − 300` |
| conferência: troca mais de 1 s antes (salto, pausa) empurra | o do "vídeo no meio" + `video('10:31:05','10:31:35','10:31:06')` | 10:31 / CORTE / ∞ | `h('10:31:35') − 300` |
| conferência: vídeo que acabou logo antes do fim marcado espera a leitura do seguinte | o do "vídeo no meio" + vídeo de 10:31:05 a `h('10:31:19')` lido 10:31:06 | 10:31 / CORTE / ∞ | `h('10:31:21')` |
| guarda: vídeo de mais de 10 min é ignorado | `video('10:25:00','10:36:00','10:25:01')` | 10:31 / CORTE / ∞ | `h('10:31')` |
| fatos fora de ordem de `em` valem pela ordem de `em` | os dois do "conferência empurra", na ordem inversa | 10:31 / CORTE / ∞ | `h('10:31:35') − 300` |

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/motor/saida-da-contingencia.spec.ts`
Expected: FAIL (módulo `./saida-da-contingencia` não existe).

- [ ] **Step 3: Implementar** `tipos.ts` (fato e tempos), `videosDaContingencia` e `saidaDaContingencia`, com a regra do
  §2 do desenho. `ultimoSabido(x)` = o último vídeo (na ordem de `em`) com `em ≤ x`. A conta, sem o teto
  (`saidaDaContingencia` devolve `Math.min(conta(t), teto)`):

```ts
const antecipacao = tempos.antecipacaoSaidaMs + (transicao.tipo === 'fade' ? transicao.duracaoMs : 0);

// A primeira conta, no instante x (regras 1, 2 e 3).
function primeira(x: Instante): Instante {
  const v = ultimoSabido(x);
  if (v && v.inicio < x && x < v.fim) return conferir(v, x);
  if (v && v.fim <= x && x < v.fim + tempos.leituraDoVideoMs) {
    const y = v.fim + tempos.leituraDoVideoMs;
    const w = ultimoSabido(y);
    return w && w !== v && w.inicio < y && y < w.fim ? conferir(w, y) : y;
  }
  return x;
}

// A conferência no fim marcado: só a regra 1 e a tolerância, nunca a regra 2.
function conferir(v: VideoDaContingencia, desde: Instante): Instante {
  for (;;) {
    const marcado = Math.max(desde, v.fim - antecipacao);
    const w = ultimoSabido(marcado);
    if (!w || w === v || w.inicio >= v.fim - tempos.trocaNoFimMs) return marcado;
    if (!(w.inicio < marcado && marcado < w.fim)) return primeira(marcado);
    v = w;
    desde = marcado;
  }
}
```

Cada volta anda para um fato de `em` maior (`ultimoSabido` só avança), então termina.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest src/motor/saida-da-contingencia.spec.ts && npx tsc --noEmit && npm test && cd ../web && npx tsc -b`
Expected: PASS; nenhum teste antigo falha (os de configuração aceitam as chaves novas porque `lerTempos` usa
`Object.keys(TEMPOS_PADRAO)`); o web compila (fixtures de `Tempos` no web, se houver, ganham os cinco campos).

- [ ] **Step 5: Commit**

```bash
git add api/src/motor/tipos.ts api/src/motor/saida-da-contingencia.ts api/src/motor/saida-da-contingencia.spec.ts api/src/motor/testes/fabricas.ts web/src/api/tipos.ts
git commit -m "feat(motor): a regra da saída da contingência no fim do vídeo"
```

---

### Task 2: A linha do tempo passa as saídas da contingência pela regra

**Files:**
- Modify: `api/src/motor/linha-do-tempo.ts` (`trechoLive`, `planoDeEspera`, `linhaDoTempo` e o doc de `trechoLive`)
- Test: `api/src/motor/linha-do-tempo.spec.ts` (novo `describe('linhaDoTempo — contingência sai no fim do vídeo')`)

**Interfaces:**
- Consumes: `videosDaContingencia`, `saidaDaContingencia`, `video` (Tarefa 1).
- Produces: nada novo exportado; `linhaDoTempo(grade, fatos, tempos)` mantém a assinatura.

- [ ] **Step 1: Escrever os testes que falham.** Use `T0 = { ...TEMPOS_PADRAO, antecipacaoSaidaMs: 0 }` para as faixas
  ficarem em segundos redondos (menos no teste do fade, com `TEMPOS_PADRAO`), e `L = live('L', 'SRT-1', '10:00', '11:00')`
  como no `describe` das lives. Cada teste confere as faixas (`faixas(l.segmentos)`) e a janela da live:

| Teste | Grade | Fatos | Esperado |
| --- | --- | --- | --- |
| queda sem volta: o em seguida entra no fim do vídeo | `L`, `gravado('B', 30)`, `gravado('C', 30, '12:00')` | sinal on 09:59, off 10:30; `video('10:30:50','10:31:20','10:30:51')` | `10:30:15-10:31:20 contingencia L`, `10:31:20-11:01:20 gravado B`, `11:01:20-12:00:00 contingencia`; janela L `fim` 10:31:20, `encerrada` |
| com 30 s, roda o seguinte | igual | sinal on 09:59, off 10:30; `video('10:30:20','10:30:50','10:30:21')`, `video('10:30:50','10:31:20','10:30:51')` | B entra 10:31:20 |
| a live chega com a contingência no ar: entra no fim do vídeo | `L` | sinal on 10:01; `video('10:00:40','10:01:10','10:00:41')` | `10:00:00-10:01:10 contingencia L`, `10:01:10-11:00:00 live L`; `inicioNoAr` 10:01:10 |
| ausente antes do fim do vídeo: segue esperando | `L` | on 10:01, off 10:01:05, on 10:02; `video('10:00:40','10:01:10','10:00:41')`, `video('10:01:50','10:02:30','10:01:51')` | `10:00:00-10:02:30 contingencia L`, live desde 10:02:30 |
| a live volta da queda no fim do vídeo, com corte | `L` | on 09:59, off 10:30, on 10:30:40; `video('10:30:20','10:30:50','10:30:21')` | `10:30:15-10:30:50 contingencia L`, `10:30:50-11:00:00 live L` com `entrada` corte; `inicioNoAr` 10:00, `limite` |
| volta antes dos 60 s, vídeo acaba depois: a live volta | `L`, `gravado('B', 30)` | on 09:59, off 10:30, on 10:30:55; `video('10:30:40','10:31:10','10:30:41')` | live de novo desde 10:31:10; `limite` |
| volta e cai antes do fim do vídeo: a mesma queda | `L`, `gravado('B', 30)` | on 09:59, off 10:30, on 10:30:40, off 10:30:45; `video('10:30:20','10:31:10','10:30:21')` | `10:30:15-10:31:10 contingencia L`, B desde 10:31:10; `encerrada` |
| volta depois dos 60 s, durante a espera: não traz a live | `L`, `gravado('B', 30)` | on 09:59, off 10:30, on 10:31:05; `video('10:30:50','10:31:20','10:30:51')` | B desde 10:31:20; `encerrada` |
| a reserva entra no fim do vídeo depois da paciência | `live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })` | `video('10:04:50','10:05:20','10:04:51')` | `10:00:00-10:05:20 contingencia L`, `10:05:20-10:45:20 reserva L` |
| limite com a contingência no ar e o próximo em seguida: espera | `L`, `gravado('B', 30)` | `video('10:59:40','11:00:20','10:59:41')` | `10:00:00-11:00:20 contingencia L`, `11:00:20-11:30:20 gravado B`; janela L `fim` 11:00:20, `semSinal` |
| limite e o próximo é FIXO: corta na hora | `L`, `gravado('C', 30, '11:00')` | o mesmo vídeo | contingência até 11:00:00, C desde 11:00:00 |
| a espera não passa do próximo fixo | `L`, `gravado('B', 30)`, `gravado('C', 30, '10:31:10')` | on 09:59, off 10:30; `video('10:30:50','10:31:20','10:30:51')` | contingência até 10:31:10; B `pulado`; C desde 10:31:10 |
| último item: a Rede Minas espera o vídeo | `L` | on 09:59, off 10:30; `video('10:30:50','10:31:20','10:30:51')` | `10:31:20-… redeMinas` |
| fade da live: antecipa 300 ms + o fade (`TEMPOS_PADRAO`) | `live('L', …, { transicao: { tipo: 'fade', duracaoMs: 1_000 } })` | on 10:01; `video('10:00:40','10:01:10','10:00:41')` | o segmento `live` começa em `h('10:01:10') − 1_300` |
| fato anotado depois da saída não muda o passado | o da "queda sem volta" | + `video('10:31:20','10:31:50','10:31:30')` (lido depois da saída) | as mesmas faixas da "queda sem volta" |
| a reserva e a live no mesmo fim de vídeo: a live ganha | `live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })` | on 10:04:55; `video('10:04:40','10:05:20','10:04:41')` | `10:00:00-10:05:20 contingencia L`, `10:05:20-11:00:00 live L`; nenhum segmento `reserva` |
| pisco depois da paciência: a reserva entra direto, sem esperar vídeo (a contingência não estava no ar) | a do teste `pisco logo depois da paciência deixa a reserva entrar` (`linha-do-tempo.spec.ts:457`) | os sinais dele + `video('10:04:30','10:05:40','10:05:00')` (sabido só depois da entrada da live) | as mesmas faixas do teste original: a reserva entra 10:05:19, não 10:05:40 |

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/motor/linha-do-tempo.spec.ts`
Expected: FAIL nos testes novos (as saídas ainda são as de hoje); os antigos passam.

- [ ] **Step 3: Implementar em `linha-do-tempo.ts`:**
  - `linhaDoTempo` calcula `videosDaContingencia(fatos, tempos)` uma vez e passa a `trechoLive`, junto com
    `proximoFixo = proximos[i]` e `seguinte`: a transição do item `i + 1` se ele existe e é EM SEGUIDA; `CORTE` se não há
    item seguinte (Rede Minas); `null` se o seguinte é FIXO (a sobra R3 continua a contingência e o FIXO corta).
  - Em `trechoLive`, `sair(x, transicao) = saidaDaContingencia(x, videos, tempos, transicao, proximoFixo)`.
  - **ESPERANDO + `presente`** com a contingência no ar (`fimDaReservaNoAr` nulo): vai para `confirmando` com
    `prazo = sair(em, item.transicao)` (em vez de entrar na hora). O caminho do prazo de `confirmando` já existe e serve
    como está; se `prazo === em`, entra na hora como hoje.
  - **CAÍDA + `presente`:** nova fase `{ fase: 'voltando'; quedaEm; prazo }` com `prazo = sair(em, CORTE)` (se
    `prazo === em`, volta na hora como hoje). No laço: `prazo < em` (estrito, como o de `confirmando`) põe a live de volta
    (`emitir(quedaEm + queda, prazo, CONTINGENCIA)`, `noAr` desde `prazo`, entrada `CORTE`, `comecaEm: -Infinity`); o
    prazo de encerramento **não** vale em `voltando`; um `ausente` volta a `{ fase: 'caida', quedaEm }`.
  - **CAÍDA vencida** (`quedaEm + encerraApos <= em`): `encerraEm` como hoje; a janela acaba em
    `fim = seguinte ? sair(encerraEm, seguinte) : encerraEm`, com a contingência até `fim`.
  - **Fim da janela** (depois do laço): em `esperando`/`confirmando` com a contingência no ar em `ate` (o último pedaço do
    plano é contingência), em `caida` e em `voltando`: `fim = seguinte ? sair(ate, seguinte) : ate`, a contingência vai
    até `fim` e a janela acaba em `fim` (`semLive` e `trecho` recebem esse fim). Como `sair` tem o teto do próximo FIXO,
    a janela que acaba no FIXO corta nele.
  - **`planoDeEspera`** ganha o parâmetro `sair: (x: Instante) => Instante` (a saída com `CORTE`) e usa
    `reservaEm = Math.min(de < fimPaciencia ? sair(fimPaciencia) : de, ate)`: só espera o vídeo quando há contingência no
    ar antes da reserva (`de < fimPaciencia`).
  - O doc de `trechoLive` passa a dizer "com a contingência no ar, a live entra no fim do vídeo da vez" e cita a regra.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest src/motor && npx tsc --noEmit`
Expected: PASS, inclusive `avisador.spec.ts`, `motor.spec.ts`, `simulacao.spec.ts` e `edicao.spec.ts` sem mudança.

- [ ] **Step 5: Commit**

```bash
git add api/src/motor/linha-do-tempo.ts api/src/motor/linha-do-tempo.spec.ts
git commit -m "feat(motor): a linha do tempo espera o fim do vídeo para tirar a contingência"
```

---

### Task 3: O motor anota o vídeo da contingência

**Files:**
- Modify: `api/src/motor/motor.ts`
- Modify: `api/src/motor/testes/simulador.ts`
- Test: `api/src/motor/motor.spec.ts`, `api/src/motor/simulacao.spec.ts`

**Interfaces:**
- Consumes: o fato `videoDaContingencia` e `Tempos.fimDoVideoMudouMs` (Tarefa 1).
- Produces: `Motor.observarVideoDaContingencia(inicio: Instante, fim: Instante, em: Instante): void`; em
  `OpcoesSimulacao`, `videos?: Array<[inicio: string, fim: string, em: string]>`, entregues no primeiro tick em ou
  depois de `em`, como os sinais.

- [ ] **Step 1: Escrever os testes que falham** em `motor.spec.ts`:
  - `observarVideoDaContingencia: anota o primeiro vídeo`: `fatos()` termina com
    `{ tipo: 'videoDaContingencia', inicio, fim, em }`.
  - `não anota de novo quando o fim muda até 500 ms`: segunda chamada com `fim + 400` e `em` maior não acrescenta fato.
  - `anota quando o fim muda mais de 500 ms`: `fim + 600` acrescenta.
  - `nasce das sementes sabendo o último fim`: motor com `sementes.fatos` contendo um vídeo; a chamada com o mesmo `fim`
    não acrescenta.
  - `o fato novo muda a linha`: grade com `live` que cai (como o "queda sem volta" da Tarefa 2); depois de
    `observarVideoDaContingencia`, `linha()` mostra a contingência até o fim do vídeo.
  - Em `simulacao.spec.ts`, `domingo: a live cai e o em seguida entra no fim de um vídeo da contingência`: grade
    `live('L', 'SRT-1', '10:00', '11:00')`, `gravado('B', 30)`; sinais on 09:59, off 10:30; vídeos
    `['10:30:00','10:30:30','10:30:16']`, `['10:30:30','10:31:15','10:30:31']`; `passoMs: 250`. Em `noAr(vmix.chamadas)`,
    a linha da contingência começa com `10:30:15 noAr fixo:contingencia` e a seguinte com
    `10:31:14 noAr carregado:B:item` (o primeiro tick em ou depois de 10:31:14,7, 300 ms antes do fim do vídeo; a hora
    sai em segundos). Sem os vídeos, o mesmo roteiro daria `10:31:00`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/motor/motor.spec.ts src/motor/simulacao.spec.ts`
Expected: FAIL (`observarVideoDaContingencia` não existe).

- [ ] **Step 3: Implementar.** No `Motor`, `ultimoFimDoVideo: Instante | null` (das sementes: o `fim` do último fato
  de vídeo); `observarVideoDaContingencia` acrescenta o fato quando `ultimoFimDoVideo === null` ou
  `Math.abs(fim − ultimoFimDoVideo) > this.tempos.fimDoVideoMudouMs`. O doc de `fatos()` passa a citar o vídeo da
  contingência. No simulador, os vídeos do roteiro entram em ordem de `em`, como os sinais.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest src/motor && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/motor/motor.ts api/src/motor/motor.spec.ts api/src/motor/testes/simulador.ts api/src/motor/simulacao.spec.ts
git commit -m "feat(motor): anota o vídeo da contingência quando o fim dele muda"
```

---

### Task 4: O runtime lê o vídeo da vez no vMix

**Antes de começar:** a linha `<input` da lista `CONTINGENCIA` da máquina do ar precisa estar anotada em
`../playout-vmix-vault/vMix/Estado XML.md`, confirmando `type="VideoList"`, `state="Running"` com a lista tocando, e
`position`/`duration` em ms **do vídeo da vez** (a `position` voltando a zero a cada vídeo). Se ela não estiver lá, ou
mostrar outra coisa, **pare e avise**: o desenho volta para o usuário (§5 do desenho).

**Files:**
- Modify: `api/src/adaptadores/vmix/estado-vmix.ts` (tipo `LeituraDoVideo` e função `videoDaVez`)
- Modify: `api/src/adaptadores/vmix/adaptador-vmix.ts` (método `videoDaContingencia`)
- Modify: `api/src/runtime/runtime.ts` (`DependenciasRuntime`, `lerSinais`)
- Modify: `api/src/runtime/montagem.ts:96-100` (o `vmix` do runtime)
- Test: `api/src/adaptadores/vmix/estado-vmix.spec.ts`, `api/src/adaptadores/vmix/adaptador-vmix.spec.ts`,
  `api/src/runtime/runtime.spec.ts` (o `LeitorVmixFalso` e o objeto de `montarComVigia` ganham o método)

**Interfaces:**
- Consumes: `Motor.observarVideoDaContingencia` (Tarefa 3); `acharInput` (já existe).
- Produces:
  - `export type LeituraDoVideo = { tipo: 'foraDoPrograma' } | { tipo: 'semLeitura'; motivo: string } | { tipo: 'video'; inicio: number; fim: number }`
  - `export function videoDaVez(estado: EstadoVmix, referencia: string, lido: number): LeituraDoVideo`
  - `AdaptadorVmix.videoDaContingencia(estado: EstadoVmix, lido: number): LeituraDoVideo` (com `inputs.contingencia`)
  - `DependenciasRuntime.vmix` ganha `videoDaContingencia(estado: EstadoVmix, lido: Instante): LeituraDoVideo`;
    `DependenciasRuntime` ganha `relogio?: () => Instante` (padrão `Date.now`).

- [ ] **Step 1: Escrever os testes que falham.**
  - `estado-vmix.spec.ts`, `describe('videoDaVez')`, com a lista `type="VideoList"`, `title="CONTINGENCIA - Vinheta 1.mp4"`,
    `shortTitle="CONTINGENCIA"`, número 3:
    - no programa (`ativo: 3`), `Running`, `posicaoMs: 12_000`, `duracaoMs: 30_000`, `lido = 100_000` →
      `{ tipo: 'video', inicio: 88_000, fim: 118_000 }`;
    - outro input no programa → `{ tipo: 'foraDoPrograma' }`; referência que não existe → `foraDoPrograma`;
    - `state: 'Paused'` → `{ tipo: 'semLeitura', motivo: 'parada (Paused)' }`;
    - `duracaoMs: 0` → `{ tipo: 'semLeitura', motivo: 'sem duração' }`.
  - `adaptador-vmix.spec.ts`: `videoDaContingencia` usa a referência `contingencia` da configuração (a lista achada pelo
    nome `CONTINGENCIA`).
  - `runtime.spec.ts`, no `describe('Runtime — leitura de sinais')`:
    - `a contingência no programa vira fato, com o instante no meio da leitura`: `relogio` devolve `h('10:30:21')`,
      `ler(h('10:30:20'))` com o leitor devolvendo `{ tipo: 'video', inicio, fim }`; o leitor recebeu `lido` =
      `h('10:30:20') + 500`; `motor.fatos()` termina com o vídeo, `em` = esse `lido`;
    - `fora do programa: nenhum fato e nenhum log`;
    - `sem leitura: uma linha de log por sequência, e outra quando volta`: duas leituras `semLeitura` dão uma linha
      `erro: Contingência no ar sem leitura do vídeo da vez (sem duração): ela sai na hora da grade, mesmo no meio de um vídeo`;
      uma leitura `video` depois dá `info: Contingência: a leitura do vídeo da vez voltou`;
    - `vídeo de mais de 10 min: vai para o log como sem leitura` (motivo `vídeo de 11 min, mais que 10 min`).

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/adaptadores/vmix src/runtime/runtime.spec.ts`
Expected: FAIL (`videoDaVez`, `videoDaContingencia` e `relogio` não existem).

- [ ] **Step 3: Implementar.**
  - `videoDaVez`: `acharInput(estado, referencia)`; nulo ou `estado.ativo !== input.number` → `foraDoPrograma`;
    `state !== 'Running'` → `semLeitura` `parada (<state>)`; `duracaoMs <= 0` → `semLeitura` `sem duração`; senão
    `inicio = lido − posicaoMs`, `fim = inicio + duracaoMs`.
  - Runtime: em `lerSinais`, depois de `if (this.corrente !== corrente) return;` e antes do detector,
    `lido = Math.round((agora + this.relogio()) / 2)` e a leitura de `this.vmix.videoDaContingencia(estado, lido)`:
    `foraDoPrograma` → `esquecer()` da sequência; `semLeitura` → `falhou(motivo)`; `video` com `fim − inicio` acima de
    `videoMaximoContingenciaMs` → `falhou` com o motivo em minutos inteiros; senão `passou()`. Todo `video` vai para
    `corrente.motor.observarVideoDaContingencia(inicio, fim, lido)` (a guarda fica na regra do motor). A sequência é uma
    `SequenciaDeFalhas` nova, com os textos dos testes; `esquecer()` também quando o motor da grade encerra.
  - `montagem.ts`: `videoDaContingencia: (estado, lido) => a.vmix.videoDaContingencia(estado, lido)`.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/adaptadores/vmix/estado-vmix.ts api/src/adaptadores/vmix/estado-vmix.spec.ts api/src/adaptadores/vmix/adaptador-vmix.ts api/src/adaptadores/vmix/adaptador-vmix.spec.ts api/src/runtime/runtime.ts api/src/runtime/runtime.spec.ts api/src/runtime/montagem.ts
git commit -m "feat(runtime): lê no vMix o vídeo da vez da contingência no programa"
```

---

### Task 5: Documentos, ensaio e vault

**Files:**
- Modify: `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` (§6.4 e §6.5)
- Modify: `api/ENSAIO.md` (tabela de tempos, "O que observar" e "O que conferir e anotar")
- Fora do git: `../playout-vmix-vault/` (`Playout/Motor da grade.md`, `Playout/Decisões.md`, `Playout/Pendências.md`,
  `vMix/Estado XML.md`, e a nota do runtime que descreve `lerSinais`), seguindo `Como manter este vault.md`.

- [ ] **Step 1: Desenho principal.** Em §6.4, depois de "Na hora do fixo, corte seco": "Fora do horário de um fixo, a
  contingência só sai no fim do vídeo da vez (decisão do usuário, 2026-12-15; ver
  `2026-12-15-contingencia-no-fim-do-video-design.md`)." Em §6.5, "com a contingência no ar, a live entra na hora" passa a
  "com a contingência no ar, a live entra no fim do vídeo da vez", e a volta da queda e o "a grade segue" ganham a mesma
  nota.

- [ ] **Step 2: Ensaio.** Na linha de `liveEstavelMs` e em "O que observar" (linha 279), "entra na hora" com a
  contingência no ar passa a "entra no fim do vídeo da contingência". Em "O que conferir e anotar", um item novo:
  lista `CONTINGENCIA` com um vídeo de 30 s e um de 10 s; derrubar a live depois da paciência e anotar se o próximo item
  entra no fim de um vídeo depois do minuto; devolver o sinal no meio de um vídeo e anotar se a live entra no fim dele;
  um FIXO no meio de um vídeo corta na hora; e copiar para o vault a linha `<input` da lista.

- [ ] **Step 3: Verificar tudo**

Run: `cd api && npm test && npx tsc --noEmit && cd ../web && npm test && npx tsc -b`
Expected: tudo passa.

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-11-25-playout-vmix-design.md api/ENSAIO.md
git commit -m "docs: a contingência sai no fim do vídeo (desenho principal e ensaio)"
```

- [ ] **Step 5: Vault** (sem commit): o fato `videoDaContingencia` e a regra da saída em `Motor da grade.md`, com fonte
  `api/src/motor/saida-da-contingencia.ts`; a decisão de 2026-12-15 em `Decisões.md`; a pendência vira "no código, falta
  o ensaio de bancada" em `Pendências.md`; a leitura do vídeo da vez em `vMix/Estado XML.md` e na nota do runtime;
  `atualizado:` em cada nota.
