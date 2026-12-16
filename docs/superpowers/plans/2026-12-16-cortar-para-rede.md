# Cortar para a Rede Minas no meio da grade — plano de construção

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** um terceiro tipo de item na grade, **Rede Minas**, que põe a Rede Minas no ar do início dele até o horário
do próximo item FIXO (no último item, a grade acaba no início dele).

**Architecture:** o motor ganha `ItemRede` (`tipo: 'rede'`). A linha do tempo projeta o item como um segmento da fonte
`redeMinas` que já existe, com o `itemId` dele, do início até o próximo FIXO. O executor já sabe cortar para a Rede
Minas, então não muda. O serviço lê, valida, arma (o congelado é `{ tipo: 'rede' }`) e manda o item ao motor. As telas
ganham a terceira opção no diálogo do item.

**Tech Stack:** TypeScript, NestJS, Jest (`api/`); React, Vitest (`web/`).

**Spec:** `docs/superpowers/specs/2026-12-16-cortar-para-rede-design.md` (aprovado em 2026-12-16). A regra da saída
da contingência está em `docs/superpowers/specs/2026-12-15-contingencia-no-fim-do-video-design.md`.

## Global Constraints

- Trabalho na worktree `.worktrees/feat-cortar-para-rede`, branch `feat/cortar-para-rede`, que saiu de
  `feat/contingencia-fim-do-video`. Um commit por tarefa (ou mais), cada um terminando com
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nunca no `main`, nunca push.
- `api/src/motor` é puro: sem E/S e sem `Date.now()` (o `pureza.spec.ts` confere).
- Nunca ler nem commitar `api/playout.config.json`.
- Textos para o operador em português; horas com `hora()` do motor (`14h00`).
- Uma grade sem item Rede Minas se comporta exatamente como hoje: nenhum teste que já existe muda de resultado.
- Textos exatos (usar como estão):
  - problema da validação (`descreverProblema`): `o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)`;
  - leitura, `gravar: true`: `o item Rede Minas não grava (use false ou tire o campo)`;
  - leitura, `gcs` com algo: `o item Rede Minas não tem GCs (use [] ou tire o campo)`;
  - no ar, durante o item: `Rede Minas no ar até 14h00 (B)` (hora do fim do item; nome do item seguinte na grade);
  - tela, nome do tipo: `Gravado`, `Ao vivo`, `Rede Minas`;
  - tela, ajuda do diálogo: `A Rede Minas fica no ar até o próximo item com horário fixo. Se for o último item, a grade acaba nele.`;
  - tela, a fonte na lista de itens: `Rede Minas até o próximo horário fixo`.
- Comandos: `cd api && npx jest <arquivo>`; tudo: `cd api && npm test`; tipos: `cd api && npx tsc --noEmit`; web:
  `cd web && npm test` e `cd web && npx tsc -b`.

## Review Focus

1. **O serviço reinicia no meio da Rede Minas** (12h, executor sem nada aplicado): põe a Rede Minas no ar com corte, uma
   vez, e nada mais. (Tarefa 1, simulação.)
2. **O operador apaga os itens depois da Rede Minas que já está no ar:** a edição é aceita, e a grade acaba no início
   da Rede Minas (que vira o último item). (Tarefa 1, edição.)
3. **O operador muda o horário do FIXO seguinte com a Rede Minas no ar** (14h00 → 13h00, às 12h): a edição é aceita e
   a Rede Minas sai às 13h00. (Tarefa 1, edição.)
4. **Rede Minas EM SEGUIDA depois de uma live que ficou sem sinal:** a contingência sai no fim do vídeo da vez, e a
   Rede Minas entra ali. (Tarefa 1, linha do tempo.)
5. **Um item Rede Minas vindo da API com campos de outro tipo** (`origem`, `input`) ou com `gravar`/`gcs`: recusado na
   leitura, com o caminho do campo. (Tarefa 2.)

---

### Task 1: O item Rede Minas no motor

**Files:**
- Modify: `api/src/motor/tipos.ts` (o `ItemRede` e o `Item`)
- Modify: `api/src/motor/validar-grade.ts` (o problema `redeSemFixoDepois`; `valoresDoItem`)
- Modify: `api/src/motor/linha-do-tempo.ts` (`trechoRede` e o laço de `linhaDoTempo`)
- Modify: `api/src/motor/conflitos.ts:21` (`fimNatural`), `api/src/motor/estado-desejado.ts:51` (`fimReferencia`)
- Modify: `api/src/motor/avisador.ts:60` (`descreverNoAr`)
- Modify: `api/src/runtime/textos-da-grade.ts` (o texto do problema), `api/src/grades/textos.ts:28` (`textoDoConflito`
  com o tipo novo)
- Modify: `api/src/motor/testes/fabricas.ts` (fábrica `rede`)
- Test: `linha-do-tempo.spec.ts`, `validar-grade.spec.ts`, `conflitos.spec.ts`, `estado-desejado.spec.ts`,
  `avisador.spec.ts`, `edicao.spec.ts`, `simulacao.spec.ts` (todos em `api/src/motor/`)

**Interfaces:**
- Produces:
  - `export interface ItemRede extends ItemBase { tipo: 'rede' }` e `Item = ItemGravado | ItemLive | ItemRede`. Doc:
    a Rede Minas no ar do início do item até o horário do próximo item FIXO; no último item, a grade acaba no início
    dele; sem GCs nem `gravar` (quem recusa é a leitura do serviço).
  - `Problema` ganha `'redeSemFixoDepois'` (com `itemId`): um item Rede Minas seguido de um item EM SEGUIDA.
  - Em `testes/fabricas.ts`: `rede(id: string, fixoEm?: string, extra: Partial<ItemRede> = {}): ItemRede` (nome = id,
    corte, `gravar: false`, `gcs: []`).

- [ ] **Step 1: Escrever os testes que falham.** Grade de base `G = grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')])`,
  `T = TEMPOS_PADRAO`, segmentos lidos como `[hms(inicio), hms(fim), fonte.tipo, itemId]`.

  `linha-do-tempo.spec.ts`, `describe('item Rede Minas')`:

  | Teste | Grade e fatos | Esperado |
  | --- | --- | --- |
  | fixo: a sobra antes é contingência e a Rede Minas vai até o próximo fixo | `G`, sem fatos | segmentos `['…','08:00:00','redeMinas',null]`, `['08:00:00','08:50:00','gravado','A']`, `['08:50:00','09:00:00','contingencia',null]`, `['09:00:00','14:00:00','redeMinas','R']`, `['14:00:00','14:30:00','gravado','B']`, `['14:30:00','…','redeMinas',null]`; janela de R `{ itemId: 'R', inicio: h('09:00'), fim: h('14:00'), inicioNoAr: h('09:00'), desfecho: 'ok' }` |
  | em seguida: entra quando o anterior acaba, sem contingência | `G` com `rede('R')` | janela de R de `h('08:50')` a `h('14:00')`; nenhum segmento `contingencia` |
  | entra com a transição do item | `G` com `rede('R', '09:00', { transicao: { tipo: 'fade', duracaoMs: 1_000 } })` | o segmento de R tem `entrada` `{ tipo: 'fade', duracaoMs: 1_000 }` |
  | último item: a grade acaba no início dele | `grade([gravado('A', 50, '08:00'), rede('R', '09:00')])` | segmentos `['…','08:00:00','redeMinas',null]`, `['08:00:00','08:50:00','gravado','A']`, `['08:50:00','09:00:00','contingencia',null]`, `['09:00:00','…','redeMinas',null]`; janela de R `{ inicio: h('09:00'), fim: h('09:00'), inicioNoAr: h('09:00'), desfecho: 'ok' }` |
  | em seguida de uma live sem sinal: entra no fim do vídeo da contingência | `grade([live('L', 'SRT1', '10:00', '10:30'), rede('R'), gravado('B', 30, '14:00')])`, fatos `[video('10:29:50', '10:30:20', '10:29:51')]` | janela de R começa em `h('10:30:20') − T.antecipacaoSaidaMs` |
  | fixo: corta o programa que passa da hora | `grade([gravado('A', 70, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')])` | janela de A com `desfecho: 'cortadoPorFixo'` e `fim: h('09:00')`; janela de R começa em `h('09:00')` |
  | pulado: não cabe antes do próximo fixo | `grade([gravado('A', 70, '08:00'), rede('R'), gravado('B', 30, '09:00')])` | janela de R com `desfecho: 'pulado'` |

  `validar-grade.spec.ts`:
  - "Rede Minas seguida de um item em seguida": `grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30)])`
    → `[{ tipo: 'redeSemFixoDepois', itemId: 'R' }]`.
  - "Rede Minas seguida de um fixo, ou como último item, não é problema": `G` → `[]`;
    `grade([gravado('A', 50, '08:00'), rede('R', '09:00')])` → `[]`.

  `conflitos.spec.ts`: "a Rede Minas até o próximo fixo não é conflito": `conflitos(G, T)` → `[]`.

  `estado-desejado.spec.ts`: "na Rede Minas do meio, sem GC e sem carga até 2 min antes do próximo": com a linha de `G`,
  em `h('12:00')`: `segmento.fonte` `{ tipo: 'redeMinas' }`, `segmento.itemId` `'R'`, `gcs` `[]`, `preCarregar` `[]`;
  em `h('13:58:30')`: `preCarregar` `[{ chave: 'B:item', caminho: 'C:/videos/B.mp4' }]`.

  `avisador.spec.ts`: "no ar, na Rede Minas do meio, diz até quando e o próximo": `descreverNoAr(G, linha, h('12:00'))`
  → `'Rede Minas no ar até 14h00 (B)'`; em `h('14:40')` → `'Rede Minas no ar'`.

  `edicao.spec.ts` (com a função de conferir a edição que o arquivo já testa, `agora = h('12:00')`, sem fatos):
  - "apagar os itens depois da Rede Minas no ar é aceito": antiga `G`, nova sem B → nenhum problema; e a última janela
    da linha nova acaba em `h('09:00')`.
  - "mudar o fixo seguinte com a Rede Minas no ar é aceito": antiga `G`, nova com B fixo às 13:00 → nenhum problema; a
    janela de R na linha nova acaba em `h('13:00')`.

  `simulacao.spec.ts`, `describe('Rede Minas no meio da grade (passos de 250 ms)')`, com
  `sab = (hora) => '2026-11-28 ' + hora` e `G2 = grade([gravado('A', 50, sab('08:00')), rede('R', sab('09:00')), gravado('B', 30, sab('14:00'))], [], '2026-11-28')`:
  - "sábado: programa, Rede Minas das 9h às 14h, programa": simular de `sab('07:55')` a `sab('14:35')` →
    `noAr(vmix.chamadas)` igual a `['08:00:00 noAr carregado:A:item corte pos:0', '08:50:00 noAr fixo:contingencia corte pos:0', '09:00:00 noAr fixo:redeMinas corte pos:0', '14:00:00 noAr carregado:B:item corte pos:0', '14:30:00 noAr fixo:redeMinas corte pos:0']`;
    `registroLegivel(motor, h(sab('14:35')))` igual a `['A 08:00:00-08:50:00 ok', 'R 09:00:00-14:00:00 ok', 'B 14:00:00-14:30:00 ok']`;
    `motor.encerrado(h(sab('12:00')))` é `false`.
  - "serviço reiniciado no meio da Rede Minas": um motor novo com `G2`, simulado de `sab('12:00')` a `sab('12:01')` →
    `noAr(vmix.chamadas)` igual a `['12:00:00 noAr fixo:redeMinas corte pos:0']`.

- [ ] **Step 2: Rodar e ver falhar.** Run: `cd api && npx jest src/motor` — Expected: os testes novos falham (`rede`
  não existe; depois de criada a fábrica, as asserções).

- [ ] **Step 3: Implementar.**
  - `trechoRede(item: ItemRede, inicio: Instante, proximoFixo: Instante): Trecho` em `linha-do-tempo.ts`: com
    `proximoFixo` finito, um segmento `{ inicio, fim: proximoFixo, fonte: { tipo: 'redeMinas' }, itemId: item.id, entrada: item.transicao }`,
    `fim = proximoFixo` e a janela `{ itemId, inicio, fim, inicioNoAr: inicio, desfecho: 'ok' }`; com
    `proximoFixo === Infinity` (o último item), sem segmento, `fim = inicio` e a mesma janela com `fim: inicio`. O laço
    escolhe o trecho pelo tipo; o "pulado" de antes do trecho vale igual (`fimMaximo = proximos[i]`).
  - `validarGrade`: `redeSemFixoDepois` quando o item é `rede` e o seguinte existe com início `emSeguida`;
    `valoresDoItem` do `rede` só tem o horário fixo.
  - `fimNatural` (conflitos) do `rede`: `janela.fim`. `fimReferencia` (estado desejado) do `rede`: `inicioNoAr`, com uma
    linha dizendo que o item Rede Minas não tem GCs.
  - `descreverNoAr`: segmento `redeMinas` com `itemId` → o texto das Global Constraints (o nome é o do item seguinte na
    grade); sem `itemId`, `'Rede Minas no ar'` como hoje.
  - `TEXTO_DO_PROBLEMA` ganha `redeSemFixoDepois` com o texto das Global Constraints. Em `textoDoConflito`, o
    `invadeFixo` de um item `rede` lança `Error` (não acontece: o item Rede Minas nunca passa do fixo).
  - Qualquer outro erro do `tsc` que o tipo novo cause se resolve com o caso `rede` que o tipo pede, sem mudar o
    comportamento dos outros tipos.

- [ ] **Step 4: Rodar e ver passar.** Run: `cd api && npm test` e `cd api && npx tsc --noEmit` — Expected: tudo passa,
  sem erro de tipo.

- [ ] **Step 5: Commit.** `git add api/src && git commit` com a mensagem
  `feat(motor): item Rede Minas, que fica no ar até o próximo FIXO`.

### Task 2: O item Rede Minas no serviço

**Files:**
- Modify: `api/src/grades/tipos.ts` (`ItemModeloRede`, `ItemModelo`, `Congelado`)
- Modify: `api/src/grades/leitura.ts` (`lerItem`)
- Modify: `api/src/grades/validacao.ts` (`paraOMotor`)
- Modify: `api/src/grades/resolucao.ts` (`congelar`, `vemDePasta`, o re-escolher do congelado)
- Modify: `api/src/grades/armada.service.ts:77` (`oQueCongelaLe`)
- Modify: `api/src/grades/para-o-motor.ts` (as duas idas ao motor, `:72` e `:120`)
- Modify: `api/src/grades/plano.service.ts` (`achar`), `api/src/grades/grades.service.ts` (`previaDoDisco`,
  `previaDoCongelado`)
- Modify: `api/src/conferencia/conferencia.ts` (`arquivosCongelados`, o laço dos arquivos do rascunho,
  `gradeDoRascunho`)
- Modify: `api/src/runtime/grade-json.ts` (a grade do ensaio aceita `"tipo": "rede"`)
- Test: `api/src/grades/leitura.spec.ts`, `validacao.spec.ts`, `modelos.spec.ts`, `armar.spec.ts`,
  `para-o-motor.spec.ts`, `plano.spec.ts`; `api/src/conferencia/conferencia.spec.ts`; `api/src/runtime/grade-json.spec.ts`

**Interfaces:**
- Consumes: `ItemRede` e `redeSemFixoDepois` da Tarefa 1.
- Produces:
  - `export interface ItemModeloRede extends ItemModeloBase { tipo: 'rede' }`; `ItemModelo` ganha ele.
  - `Congelado` ganha `{ tipo: 'rede' }`: o armar congela todo item, e o do Rede Minas não tem nada a escolher.
  - JSON do item (API): `{ "id", "nome", "tipo": "rede", "inicio", "transicao"?, "gravar"?: false, "gcs"?: [] }`.
  - JSON do ensaio (`grade-json.ts`): `{ "id", "nome"?, "tipo": "rede", "inicio", "transicao"? }` (os outros campos são
    desconhecidos).

- [ ] **Step 1: Escrever os testes que falham**, no estilo de cada arquivo:
  - `leitura.spec.ts`:
    - "lê o item Rede Minas": `lerItens([{ nome: 'Rede Minas', tipo: 'rede', inicio: { tipo: 'fixo', horario: '09:00' } }], 'itens')`
      → um item `{ id: <8 hex>, nome: 'Rede Minas', tipo: 'rede', inicio: { tipo: 'fixo', horario: '09:00:00' }, transicao: { tipo: 'corte' }, gravar: false, gcs: [] }`.
    - "Rede Minas com gravar true": lança `itens[0].gravar: o item Rede Minas não grava (use false ou tire o campo)`.
    - "Rede Minas com GC": lança `itens[0].gcs: o item Rede Minas não tem GCs (use [] ou tire o campo)`.
    - "Rede Minas com origem": lança o erro de campo desconhecido que o arquivo já usa, com `itens[0]` e `origem`.
  - `validacao.spec.ts`: "Rede Minas seguida de um em seguida": `problemasDosItens` de A fixo 08:00, R rede fixo 09:00,
    B em seguida → `['item "R": o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)']`.
  - `modelos.spec.ts`: "PUT do modelo com a Rede Minas no meio": A fixo 08:00, R rede fixo 09:00, B fixo 14:00 → 200, e o
    GET devolve R como foi mandado (`gravar: false`, `gcs: []`). Com B em seguida → 400 com o texto acima.
  - `armar.spec.ts`: "armar com a Rede Minas no meio": o item R da grade armada tem `congelado: { tipo: 'rede' }`, a grade
    arma sem ler o vMix quando não há live, e o item R que vai ao motor é `{ id: 'R', nome: 'Rede Minas', tipo: 'rede', inicio: { tipo: 'fixo', horario: <instante das 09:00 da data> }, transicao: { tipo: 'corte' }, gravar: false, gcs: [] }`.
  - `para-o-motor.spec.ts`: "item Rede Minas com congelado de outro tipo": lança
    `o item "Rede Minas" tem um congelado que não é de um item Rede Minas`.
  - `plano.spec.ts`: "o plano com a Rede Minas no meio": o item R vai de 09:00 a 14:00, `desfecho: 'ok'`, `arquivo: null`,
    `reserva: null`.
  - `conferencia.spec.ts`: "a grade com a Rede Minas no meio": a conferência não acha problema nem observação por causa
    do item R.
  - `grade-json.spec.ts`: "lê o item Rede Minas do ensaio": `{ "id": "r", "tipo": "rede", "inicio": "09:00" }` → item
    `{ id: 'r', nome: 'r', tipo: 'rede', inicio: fixo às 09:00 da data, transicao: corte, gravar: false, gcs: [] }`;
    com `"arquivo"` → erro de campo desconhecido em `itens[0]`; com `"tipo": "x"` → `deve ser "gravado", "live" ou "rede"`.

- [ ] **Step 2: Rodar e ver falhar.** Run: `cd api && npx jest src/grades src/conferencia src/runtime/grade-json.spec.ts`
  — Expected: os testes novos falham.

- [ ] **Step 3: Implementar.** O item `rede` passa por cada ponto da lista de arquivos sem arquivo, input nem reserva:
  - `lerItem` aceita `'rede'` com os campos comuns e recusa `gravar: true` e `gcs` não vazia com os textos das Global
    Constraints (`erroNoCampo` no campo);
  - o congelar devolve `{ tipo: 'rede' }` sem ler o vMix nem o disco;
  - `vemDePasta` é `false`;
  - o re-escolher devolve o congelado como está;
  - a ida ao motor dá `{ ...base, tipo: 'rede' }` e confere o congelado;
  - a prévia e o plano não têm arquivo;
  - a conferência não tem arquivo para o item.

  Depois, `grep -n "'live'\|'gravado'"` nos arquivos tocados: todo `else` que supunha "não é gravado, então é live"
  agora decide o `rede` de propósito.

- [ ] **Step 4: Rodar e ver passar.** Run: `cd api && npm test` e `cd api && npx tsc --noEmit` — Expected: tudo passa.

- [ ] **Step 5: Commit.** Mensagem: `feat(grades): o item Rede Minas no modelo, na grade armada e no ensaio`.

### Task 3: O item Rede Minas nas telas

**Files:**
- Modify: `web/src/api/tipos.ts` (`ItemModeloRede`, `ItemModelo`, `Congelado`, o `tipo` da linha do registro `:384`)
- Create: `web/src/telas/itens/tipo-do-item.ts`
- Modify: `web/src/telas/itens/formulario.ts` (`doItem`, `paraItem`)
- Modify: `web/src/telas/itens/DialogoItem.tsx` (a terceira opção e os campos que somem)
- Modify: `web/src/telas/itens/ListaDeItens.tsx` (`Fonte` e o rótulo do tipo `:292`)
- Modify: `web/src/telas/semana/ContinuarGrade.tsx:145`, `web/src/telas/semana/TelaSemana.tsx:128`
- Modify: `web/src/telas/no-ar/situacao.ts` (`tituloDoTrecho`)
- Test: `formulario.test.ts`, `DialogoItem.test.tsx`, `ListaDeItens.test.tsx` (em `web/src/telas/itens/`),
  `web/src/telas/no-ar/situacao.test.ts`

**Interfaces:**
- Consumes: o JSON do item da Tarefa 2.
- Produces: `export function nomeDoTipo(tipo: ItemModelo['tipo']): string` em `tipo-do-item.ts`: `'Gravado'`,
  `'Ao vivo'`, `'Rede Minas'`.

- [ ] **Step 1: Escrever os testes que falham:**
  - `formulario.test.ts`: "Rede Minas: do item ao form e de volta": com
    `R = { id: 'r1', nome: 'Rede Minas', tipo: 'rede', inicio: { tipo: 'fixo', horario: '09:00:00' }, transicao: { tipo: 'corte' }, gravar: false, gcs: [] }`,
    `paraItem(doItem(R))` igual a `R`.
  - `DialogoItem.test.tsx`: "escolher Rede Minas":
    - num item novo, clicar em "Rede Minas" preenche o nome com `Rede Minas`;
    - somem o campo "Vídeo", a entrada da live, os GCs e "Gravar";
    - aparece a ajuda das Global Constraints;
    - com o horário 09:00, salvar chama `onSalvar` com um objeto que contém
      `{ tipo: 'rede', nome: 'Rede Minas', gravar: false, gcs: [] }`.
  - `ListaDeItens.test.tsx`: "o item Rede Minas": a linha mostra `Rede Minas` como tipo e
    `Rede Minas até o próximo horário fixo`.
  - `situacao.test.ts`: `tituloDoTrecho` de um trecho `redeMinas` com `nome: 'Rede Minas da tarde'` →
    `'Rede Minas da tarde'`; com `nome: null` → `'Rede Minas'`.

- [ ] **Step 2: Rodar e ver falhar.** Run: `cd web && npm test` — Expected: os testes novos falham.

- [ ] **Step 3: Implementar:**
  - o tipo do form é `ItemModelo['tipo']`;
  - `paraItem` do `rede` dá `{ ...base, tipo: 'rede', gravar: false, gcs: [] }`;
  - no diálogo, a opção "Rede Minas" fica depois de "Ao vivo". Escolhê-la com o nome vazio põe `Rede Minas`. Com ela
    escolhida, a parte de baixo mostra só a ajuda, e GCs e "Gravar" não aparecem;
  - `nomeDoTipo` substitui os `item.tipo === 'live' ? 'Ao vivo' : 'Gravado'` da lista e do continuar;
  - `textoDaTroca` trata o congelado `rede` como sem arquivo;
  - `tituloDoTrecho` do `redeMinas` é `trecho.nome ?? 'Rede Minas'`.

- [ ] **Step 4: Rodar e ver passar.** Run: `cd web && npm test` e `cd web && npx tsc -b` — Expected: tudo passa.

- [ ] **Step 5: Commit.** Mensagem: `feat(web): o item Rede Minas no diálogo, na lista e no ar`.

### Task 4: Documentos e vault

**Files:**
- Modify: `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` (R6, §6.3)
- Modify: `api/SERVICO.md` (uma seção "Item Rede Minas", perto de "Cortes do item gravado")
- Modify: `api/ENSAIO.md` (a tabela dos campos, §4; um passo para conferir a Rede Minas no meio; uma linha em "O que
  conferir e anotar")
- Modify (fora do git): `../playout-vmix-vault/Playout/Motor da grade.md`, `Visão geral.md`, `Telas.md`,
  `Serviço e API.md`, `Decisões.md`, `Ensaio.md`

- [ ] **Step 1: Escrever.**
  - **R6 do desenho principal:** a Rede Minas também fica no ar no meio da grade, com o item Rede Minas (até o
    próximo FIXO; no último item, a grade acaba nele). Aponte para o desenho de 2026-12-16.
  - **SERVICO.md:** o JSON do item (o da Tarefa 2); as recusas de `gravar` e `gcs`; o problema
    `redeSemFixoDepois` com o texto; o último item que acaba a grade; o congelado `{ tipo: 'rede' }`.
  - **ENSAIO.md:**
    - o `"rede"` na tabela dos campos;
    - uma grade curta para o passo: gravado de 2 min fixo, Rede Minas fixa 3 min depois do início e gravado fixo
      10 min depois do início;
    - o que observar: a contingência na sobra, a Rede Minas no horário, o programa no horário dele, e a tela No ar com
      `Rede Minas no ar até HHhMM (...)`.
  - **Vault:**
    - cada nota com o status **no código**, a branch `feat/cortar-para-rede` (ainda não no `main`), as fontes como
      caminho do repositório e `atualizado: 2026-12-16` no frontmatter;
    - `Decisões.md`: as regras do item. O seguinte precisa ser FIXO, o último acaba a grade e não há GC nem gravar,
      cada regra com o custo se estiver errada (ver `Como manter este vault.md`).

- [ ] **Step 2: Conferir.** Run: `git diff --stat` — Expected: só os três documentos do repositório (o vault fica fora do
  git).

- [ ] **Step 3: Commit.** Mensagem: `docs: o item Rede Minas no desenho, no manual do serviço e no ensaio`.
