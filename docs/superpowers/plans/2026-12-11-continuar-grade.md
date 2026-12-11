# Continuar a grade — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: superpowers:subagent-driven-development (recomendada) ou
> superpowers:executing-plans, tarefa por tarefa. Os passos usam caixas (`- [ ]`).

**Objetivo:** na grade armada de hoje que já terminou, o operador acrescenta programas e gravações depois do último e
eles vão ao ar, com a Rede Minas até o primeiro, sem perder o registro do que já foi ao ar.

**Arquitetura:** a grade guarda uma lista de **trechos** (`trechos`, um por continuação). O runtime, o motor, a edição
em andamento e a conferência veem só o **trecho atual** (`trechoAtual`), que para eles é uma grade normal. O encerramento
deixa de ser da data e passa a ser do trecho (`chaveDoTrecho`). Uma rota nova, `POST /api/grades/:data/continuar`,
abre o trecho; o `PUT` de sempre edita e desfaz. A tela Fim de semana ganha o painel **Continuar a grade**.

**Tecnologia:** NestJS 11, TypeORM (`synchronize: true`), better-sqlite3, Jest (API); React 19, Vite 6, Vitest (web,
Node ≥ 22.12).

**Desenho:** `docs/superpowers/specs/2026-12-11-continuar-grade-design.md` (aprovado). O funcionamento atual está no
vault `/Users/matheusfaria/dev/ntv/playout-vmix-vault/` (`Playout/Runtime.md`, `Playout/Serviço e API.md`,
`Playout/Motor da grade.md`, `Playout/Telas.md`).

## Restrições globais

- `api/src/motor` **não muda** (nem `motor.ts`, nem `avisador.ts`, nem `edicao.ts`). O trecho chega ao motor como uma
  grade comum.
- Uma grade sem `trechos` (todas as que existem hoje) se comporta **exatamente** como hoje: nenhum teste atual muda de
  resultado. Coluna nova `trechos` nula = lista vazia.
- Textos para o operador em português, no padrão dos outros; as horas pelo `hora()` do motor ("16h00"); as datas por
  `textoDaData`/`diaMes`.
- Toda resposta de erro pelo `falhar(status, texto)` de `servico/erros.ts`.
- Cada mudança da armada de uma data passa pela fila `umaPorVez` do `ArmadaService`, e troca o runtime **antes** de
  gravar (`aplicar`/`abrirTrecho`), com `desfazer` se a gravação não acontece — o mesmo padrão de `aplicarEdicao`.
- Nunca ler `api/playout.config.json`. Nunca dar push. Commits terminam com
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Ao fim de cada tarefa: `cd api && npx jest && npx tsc --noEmit` (e, na T5, `cd web && npx vitest run && npx tsc -b`).

## Foco da revisão

1. **Reinício depois de continuar:** o motor nasce só do trecho novo (Rede Minas até ele, nada da manhã refeito), no
   automático, e o resumo do trecho novo ainda sai. Teste na T2 (sementes do banco) e na T3 (cenário de serviço).
2. **Motor antigo ainda fechando:** fora do manual, `continuar` é 409 com o horário-limite; em manual, fecha na hora e
   continua. Teste na T3.
3. **Gravação da manhã sem "parar":** não liga a gravação do trecho novo. Teste na T1 (`trechoAtual`) e na T3.
4. **Desfazer no preparo:** tirar todos os itens novos com o motor do trecho já nascido é 409; antes do preparo, desfaz.
   Teste na T4.
5. **Grade de ontem ainda fechando depois da meia-noite, ou outra data:** `continuar` é 409 ("só a grade de hoje").
   Teste na T3.

---

### Task 1: Trechos na grade

**Arquivos:**
- Criar: `api/src/grades/trechos.ts`, `api/src/grades/trechos.spec.ts`
- Mudar: `api/src/grades/grade.entity.ts` (coluna), `api/src/grades/tipos.ts` (`GradeSalva.trechos`),
  `api/src/grades/grades.service.ts` (`doBanco`), `web/src/api/tipos.ts` (`GradeSalva.trechos`, `Trecho`)

**Interfaces:**
- Produz:
  - `export interface Trecho { primeiroItemId: string; abertoEm: Instante }` em `grades/tipos.ts`.
  - `GradeSalva.trechos: Trecho[]` (sempre lista; `[]` = a grade inteira é um trecho).
  - `GradeEntidade.trechos: Trecho[] | null` — `@Column({ type: 'simple-json', nullable: true })`.
  - `doBanco(linha)` devolve `trechos: linha.trechos ?? []`.
  - Em `grades/trechos.ts`:
    - `interface ComTrechos { data: string; itens: ItemDia[]; gravacoes: GravacaoModelo[]; trechos: readonly Trecho[] | null }`
    - `export function inicioDoTrechoAtual(grade: ComTrechos): number` — o índice em `itens` do `primeiroItemId` do
      último trecho; `0` sem trechos. Lança `Error` se o id não está nos itens (estado impossível, dado corrompido).
    - `export function trechoAtual<T extends ComTrechos>(grade: T): T` — os itens de `inicioDoTrechoAtual` em diante;
      as gravações com `instante(grade.data, g.horario) >= abertoEm` do último trecho (todas, sem trechos). O resto de
      `grade` igual.
    - `export function itensDeTrechosEncerrados(grade: ComTrechos): ItemDia[]` — os itens antes de
      `inicioDoTrechoAtual`.

- [ ] **Passo 1: testes que falham** em `grades/trechos.spec.ts`:
  - `sem trechos, o trecho atual é a grade inteira` — `trechoAtual(g)` igual a `g` (itens e gravações).
  - `com um trecho, só os itens a partir do primeiro dele` — itens `[a, b, c]`, `trechos: [{ primeiroItemId: 'b', abertoEm }]`
    → itens `[b, c]`.
  - `com dois trechos, vale o último` — `trechos: [{b}, {c}]` → `[c]`.
  - `gravações do trecho: só as marcadas a partir da abertura` — gravações `08:00 iniciar`, `15:58 iniciar`,
    `17:00 parar`, `abertoEm = instante(data, '15:20')` → só `15:58` e `17:00` (a `iniciar` da manhã sem `parar` fica
    de fora).
  - `itensDeTrechosEncerrados` → `[a]` no caso de um trecho; `[]` sem trechos.
  - `trechos: null` (linha antiga do banco) vale como `[]`.
  - `primeiroItemId que não está nos itens lança`.
- [ ] **Passo 2:** `npx jest src/grades/trechos.spec.ts` — falha (módulo não existe).
- [ ] **Passo 3:** implementar os tipos, a coluna, `doBanco` e `trechos.ts`. Onde uma `GradeSalva` é montada à mão
  (armar, desarmar, gerar, editar, testes), acrescentar `trechos` (o armar e o gerar começam com `[]`; desarmar zera
  para `[]`, porque só se desarma o que não começou).
- [ ] **Passo 4:** `npx jest && npx tsc --noEmit` — tudo passa.
- [ ] **Passo 5:** commit `feat(grades): a grade guarda os trechos abertos por continuação`.

### Task 2: Runtime e no-ar por trecho

**Arquivos:**
- Mudar: `api/src/runtime/runtime.ts`, `api/src/no-ar/playout.service.ts`, `api/src/no-ar/situacao.ts`,
  `api/src/servico/evento.entity.ts`, e quem mais usa `runtime.encerrou`
- Testes: `api/src/runtime/runtime.spec.ts`, `api/src/no-ar/situacao.spec.ts`, `api/src/no-ar/no-ar.spec.ts`

**Interfaces:**
- Consome: `trechoAtual` (T1).
- Produz:
  - `export function chaveDoTrecho(grade: GradeDoDia): string` em `runtime/runtime.ts` — `` `${grade.data}#${grade.itens[0]?.id ?? ''}` ``.
  - `Runtime`: `datasEncerradas: Set<string>` vira `trechosEncerrados: Map<string, string>` (data → chave do último
    trecho encerrado). `criarMotor` não cria motor se `trechosEncerrados.get(grade.data) === chaveDoTrecho(grade)`;
    `encerrar` e o motor recusado gravam `set(data, chaveDoTrecho(grade))`.
  - `Runtime.trechoEncerrado(data: string): string | null` (substitui `encerrou(data)`).
  - `Runtime.encerrarNoManual(data: string): boolean` — se a corrente é de `data` e o motor está em manual, encerra
    (o mesmo `encerrar` de sempre: log, `vigia.fimDaGrade`, corrente `null`) e devolve `true`; senão `false`.
  - `PlayoutService.encerrou(data: string): boolean` — o trecho **atual** da data encerrou:
    `trechoEncerrado(data) !== null && (planoDe(data) === null || trechoEncerrado(data) === chaveDoTrecho(planoDe(data).grade))`.
  - `PlayoutService.carregar` põe na memória `paraGradeDoMotor(trechoAtual(grade))`.
  - `PlayoutService.abrirTrecho(data: string, grade: GradeDoDia): void` — `gradesNoAr.definir` com as sementes da
    memória, menos `` `resumo:${data}` `` em `avisosEmitidos`, e `manual: false`; tira a data de `manuais`.
  - `PlayoutService.encerrarNoManual(data: string): boolean` — repassa ao runtime.
  - `sementesDoBanco(data)`: o `manual` é o do último evento entre `manual`, `retomar` e `continuar` (pelo `id`;
    `continuar` = automático); `avisosEmitidos` deixa de fora as chaves `` `resumo:${data}` `` de eventos com `id`
    menor que o do último `continuar`.
  - `TipoEvento` ganha `'continuar'`.
  - `FontesDaSituacao`: sai `'encerrou'` do `Pick` do runtime; entra `encerrou(data: string): boolean` no nível de
    cima (o `PlayoutService` cumpre). `situacaoNoAr` usa `fontes.encerrou(hoje)`.

- [ ] **Passo 1: testes que falham:**
  - runtime: `um trecho novo da mesma data ganha motor; o encerrado não volta` — grade `[a]` encerra; a fonte passa a
    devolver `[b]` (mesma data, `b` às 16h00) → às 15h50 (preparo de 600 000 ms) nasce motor; a fonte voltando a `[a]`
    não cria motor.
  - runtime: `encerrarNoManual fecha a corrente em manual e não mexe na automática` — `true` e `motor === null` com o
    motor em manual; `false` e o motor intacto sem manual.
  - situação: `a data com um trecho novo à frente volta para antes` — com o trecho `[a]` encerrado e o plano trocado
    para `[b]` (16h00), às 15h20 `fase === 'antes'`; às 15h55 `'preparo'`.
  - no-ar (serviço): `sementes do banco depois de continuar` — eventos `manual`, aviso `resumo:<data>`, `continuar`
    gravados nessa ordem → `sementesDoBanco` dá `manual: false` e sem `resumo:<data>`; um `resumo:<data>` gravado
    **depois** do `continuar` fica.
  - no-ar (serviço): `abrirTrecho começa no automático e sem o resumo emitido`.
  - runtime/serviço: `os fatos do trecho encerrado vão ao motor novo e não mudam o plano dele` — um `arquivoFalhou` de
    `a` e um `sinal` de um input que só `a` usa, nas sementes → a linha do motor de `[b]` é a do plano nominal de `[b]`;
    e `fatosDe(data)` com esse motor rodando ainda traz os fatos de `a` (o registro do dia lê daí). Se o motor se
    confundir com eles, filtrar pelos ids e inputs do trecho **só** o que vai ao motor, nunca o que a memória guarda.
- [ ] **Passo 2:** rodar os specs acima — falham.
- [ ] **Passo 3:** implementar. Quem chama `runtime.encerrou` passa a chamar `playout.encerrou` (o `recusarSeTerminou`
  do `ArmadaService` já chama `this.playout.encerrou`).
- [ ] **Passo 4:** `npx jest && npx tsc --noEmit`.
- [ ] **Passo 5:** commit `feat(runtime): o encerramento é do trecho, e um trecho novo da data ganha motor`.

### Task 3: `POST /api/grades/:data/continuar`

**Arquivos:**
- Mudar: `api/src/grades/armada.service.ts`, `api/src/grades/grades.controller.ts`
- Teste: `api/src/grades/continuar.spec.ts` (novo, no padrão de `grades/armar.spec.ts`, com o app de teste e o relógio
  falso)

**Interfaces:**
- Consome: `trechoAtual`, `itensDeTrechosEncerrados` (T1); `PlayoutService.encerrou`, `encerrarNoManual`,
  `abrirTrecho`, `dataEmAndamento`, `TipoEvento 'continuar'` (T2).
- Produz:
  - Rota `POST /api/grades/:data/continuar`, corpo `{ itens: ItemModelo[]; gravacoes: GravacaoModelo[]; versao: number }`
    — **só os itens e as gravações novos**; os itens passam pelo mesmo `problemasDosItens` do `PUT`. Devolve a
    `GradeSalva` (200).
  - `ArmadaService.continuar(data, itens, gravacoes, versao): Promise<GradeSalva>` (pela fila `umaPorVez`).
  - `ArmadaService.estadoDaContinuacao(data: string): Promise<EstadoDaContinuacao>` e o tipo, em `grades/tipos.ts`:
    `type EstadoDaContinuacao = { pode: true; fechaOManual: boolean; minimo: Instante } | { pode: false; motivo: string }`.
    `minimo` = o maior entre agora e o fim do trecho atual pela linha do tempo com os fatos.

Regras do `continuar`, nesta ordem (as recusas com o texto exato):
1. Linha não existe: 404 (`semGrade`). Não armada: 409 `naoArmada(data)`. `data !== dataDe(agora)`: 409
   `só a grade de hoje pode ser continuada`. `versao` diferente: 409 `gradeMudou(data)`.
2. Trecho atual não terminou (há janela com `fim > agora` na linha do tempo do trecho com os fatos, e
   `!playout.encerrou(data)`): 409 `` `a grade de ${textoDaData(data)} ainda não terminou; edite os itens que não começaram` ``.
3. Trecho terminou pelo relógio, mas `playout.dataEmAndamento === data` (motor ainda fechando): se o motor está em
   manual, segue (o `encerrarNoManual` é no passo 7, não aqui); senão 409
   `` `a grade de ${textoDaData(data)} ainda está fechando (a Rede Minas no ar, os GCs fora e a gravação parada); tente de novo até ${hora(fim + PRAZO_PARA_FECHAR_A_GRADE_MS)}, ou assuma o manual para fechar agora` ``.
4. `itens` vazio: 400 `mande pelo menos um item novo para continuar a grade`. Id repetido com um item da grade: 400
   `` `o item "${nome}" tem um id que a grade já usa` ``. Primeiro item sem horário fixo: 400
   `` `o primeiro item novo ("${nome}") precisa de horário fixo` ``. Primeiro item começando antes de `minimo` ou em
   `agora`: 409 `` `o primeiro item novo ("${nome}") começa às ${hora(inicio)}; ele precisa começar depois das ${hora(minimo)}` ``.
   Gravação nova com `instante <= agora`: 409 `` `a gravação das ${horario} já passou` ``.
5. Congela os itens novos (`congelarItens` + `congelar`, com `lerVmix` se há live) — 422 como no armar.
6. Monta a nova `GradeSalva` (itens e gravações acrescentados no fim; `trechos` com
   `{ primeiroItemId: itens[0].id, abertoEm: agora }`) e valida o trecho: `gradeValida(trechoAtual(nova))` (400).
7. Depois do `congelar` (que espera o disco e o vMix), refaz as conferências dos passos 1 a 4 com o `agora` novo e,
   no mesmo bloco síncrono (sem `await` entre a conferência e a troca): se o motor antigo ainda está fechando em
   manual, `playout.encerrarNoManual(data)`; então `playout.abrirTrecho(data, paraGradeDoMotor(trechoAtual(nova)))`.
   Uma continuação recusada nunca fecha o motor antigo.
8. Grava condicionado a `{ data, armada: true, atualizadoEm: versao }` com `gravarDepoisDeAplicar`. **Sem
   `recarregar` depois** (o `abrirTrecho` já pôs na memória a grade gravada, no automático e sem o resumo; o
   `recarregar` leria do banco o manual e o resumo de antes, porque o evento ainda não existe). Então o evento
   `continuar`: `` `grade de ${diaMes(data)} continuada: ${quantosItens(n)} a partir das ${hora(inicio)}` ``. Se o
   evento não grava, 500 `a grade foi continuada, mas isso não foi gravado: se o serviço reiniciar antes do primeiro
   item novo, ela pode voltar ao manual` (o padrão do manual e do retomar).

- [ ] **Passo 1: testes que falham** (`continuar.spec.ts`), com uma grade armada de hoje `[A 14h00, 30 min]` que já foi
  ao ar e encerrou:
  - `continua a grade terminada: o item novo vai ao ar às 16h00, com a Rede Minas até lá` — 200; `trechos` com o item
    novo; às 15h50 nasce o motor; o vMix falso recebe a Rede Minas no ar antes de 16h00 e o item às 16h00; nenhuma
    contingência entre 14h30 e 16h00.
  - `o registro do dia tem os dois trechos e o evento continuar` — às 16h10, com o motor do trecho novo rodando e um
    fato da manhã guardado, `GET /api/registro/:data` mostra A (com o desfecho da manhã) e o item novo, e o evento com
    o texto acima.
  - cada recusa da lista acima, com status e texto: não armada, outra data (inclusive a de ontem às 00h10, ainda
    fechando), versão velha, ainda não terminou, ainda fechando fora do manual (com o horário-limite), itens vazios, id
    repetido, primeiro sem horário fixo, primeiro antes do mínimo, gravação no passado.
  - `em manual, continuar fecha a grade anterior na hora` — a grade terminou em manual, motor ainda vivo → 200, e o
    motor do trecho novo nasce no automático.
  - `reinício do serviço depois de continuar` — app novo com o mesmo banco às 15h40 → às 15h50 nasce o motor do
    trecho novo (não do A), no automático.
  - `a gravação da manhã sem parar não liga a gravação da tarde` — gravações `08:00 iniciar` + continuação sem
    gravações → o vMix falso não recebe `StartRecording` no trecho novo.
  - `continuar uma continuação` — três trechos no dia, o terceiro vai ao ar.
  - `estadoDaContinuacao` — `{ pode: false, motivo }` com o texto da recusa (não armada, ainda não terminou, fechando);
    `{ pode: true, fechaOManual: true, minimo }` em manual fechando; `{ pode: true, fechaOManual: false, minimo }`
    terminada.
- [ ] **Passo 2:** `npx jest src/grades/continuar.spec.ts` — falha.
- [ ] **Passo 3:** implementar o serviço e a rota (`@Post(':data/continuar')`, com o mesmo leitor de corpo do `PUT`).
- [ ] **Passo 4:** `npx jest && npx tsc --noEmit`.
- [ ] **Passo 5:** commit `feat(grades): continuar a grade armada de hoje depois que ela terminou`.

### Task 4: Edição, desfazer, reescolher, conferência e leitura com trechos

**Arquivos:**
- Mudar: `api/src/grades/armada.service.ts` (`editarJa`, `reescolherJa`, `aplicarEdicao`),
  `api/src/grades/grades.service.ts` (`daTela`) ou `grades.controller.ts` (compor a resposta),
  `api/src/conferencia/conferencia.service.ts` (a grade que confere), `api/src/grades/leitura.ts` ou onde a prévia é
  montada
- Teste: `api/src/grades/continuar.spec.ts` (mesmo arquivo da T3), `api/src/conferencia/conferencia.spec.ts`

**Interfaces:**
- Consome: T1, T2, T3.
- Produz:
  - `GradeDaTela` ganha `continuacao: EstadoDaContinuacao` (o controller junta `daTela` e `estadoDaContinuacao`).
  - Edição (`PUT`) de uma grade com `trechos`:
    - os itens de `itensDeTrechosEncerrados(atual)` têm de vir iguais e na mesma ordem no começo da lista nova; senão
      409 `` `o item "${nome}" é de uma parte da grade que já terminou` ``;
    - as gravações com `instante < abertoEm` do trecho atual têm de vir iguais; senão 409 com o mesmo padrão
      (`` `a gravação das ${horario} é de uma parte da grade que já terminou` ``);
    - o trecho atual da grade nova começa no primeiro item depois desse prefixo (o `primeiroItemId` do último trecho
      passa a ser ele): tirar o primeiro item novo faz o seguinte ser o primeiro, e o `validarGrade` do trecho exige
      que ele seja fixo (400);
    - `aplicarEdicao` compara e aplica `paraGradeDoMotor(trechoAtual(...))` das duas grades.
  - **Desfazer:** a lista nova sem nenhum item depois do prefixo, numa grade com `trechos`:
    - se `playout.dataEmAndamento === data` (o motor do trecho novo já nasceu, no preparo): 409
      `a continuação já está no preparo; para ela não ir ao ar, use Assumir manual`;
    - senão: tira o último trecho, grava (itens = o prefixo, gravações como vieram), `playout.aplicar` com o trecho
      anterior (que já está encerrado: nenhum motor nasce), evento `continuar` com
      `` `continuação da grade de ${diaMes(data)} desfeita` ``. Não passa por `conferirEdicao` (ela recusaria o trecho
      antigo, que está no passado).
  - Reescolher um item de `itensDeTrechosEncerrados`: 409 `` `o item "${nome}" é de uma parte da grade que já terminou` ``.
  - Conferência e prévia da armada olham `trechoAtual(grade)`: um arquivo de um trecho encerrado que saiu da pasta não é
    problema nem aviso.

- [ ] **Passo 1: testes que falham:**
  - `editar a continuação antes de começar troca o item novo` (200; o motor do trecho, se já nasceu, recebe a troca).
  - `mudar um item que já foi ao ar é 409` e `mudar uma gravação da manhã é 409`.
  - `tirar o primeiro item novo faz o seguinte ser o primeiro` (200, `trechos.at(-1).primeiroItemId` = o seguinte) e
    `... se ele não tem horário fixo, 400`.
  - `tirar todos os itens novos antes do preparo desfaz a continuação` — 200, `trechos` sem o último, a `fase` volta a
    `encerrada`, nenhum motor nasce às 15h50, evento `continuação ... desfeita`.
  - `tirar todos no preparo é 409` (às 15h52, com o motor do trecho novo nascido).
  - `reescolher um item do trecho encerrado é 409`.
  - `GET /api/grades/:data` traz `continuacao` (os três casos da T3).
  - conferência: `arquivo do trecho encerrado que sumiu da pasta não é problema`.
- [ ] **Passo 2:** rodar — falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx jest && npx tsc --noEmit`.
- [ ] **Passo 5:** commit `feat(grades): editar e desfazer a continuação, e conferir só o trecho atual`.

### Task 5: Tela Fim de semana — Continuar a grade

**Arquivos:**
- Criar: `web/src/telas/semana/ContinuarGrade.tsx`
- Mudar: `web/src/telas/semana/TelaSemana.tsx`, `web/src/api/tipos.ts` (`EstadoDaContinuacao`, `GradeDaTela.continuacao`),
  o cliente da API (`continuarGrade(data, corpo)` em `web/src/api/`, no padrão das outras chamadas, com
  `PRAZO_LONGO_MS`)
- Teste: `web/src/telas/semana/TelaSemana.test.tsx`

**Interfaces:**
- Consome: `POST /api/grades/:data/continuar` (T3) e `GradeDaTela.continuacao` (T4).
- Produz: o painel do desenho §7.6.

Comportamento:
- Só na grade **armada de hoje** com `continuacao.pode === true`: botão **Continuar a grade**. Abre o painel com o
  texto `A Rede Minas fica no ar até o primeiro programa novo. O primeiro precisa de horário fixo, a partir das
  ${hora(continuacao.minimo)}.` e, se `fechaOManual`, mais `A grade está em manual: continuar fecha a grade agora.`
- O painel reusa o editor de itens e de gravações que a tela já tem (incluir, editar, tirar), começando vazio.
  **Continuar** manda os itens e as gravações novos com a `versao`; **Cancelar** fecha sem mandar.
- `continuacao.pode === false` com a grade terminada (o motivo fala em "fechando"): o botão aparece desligado, com o
  `motivo` como dica.
- Recusa: a caixa mostra `Não dá para continuar` / `Resolva antes:` e as mensagens (o mesmo componente do armar);
  depois de um 404 ou 409, a tela relê a grade.
- Sucesso: a tela relê a grade; os itens novos aparecem e se editam como os da armada em andamento.

- [ ] **Passo 1: testes que falham** em `TelaSemana.test.tsx`:
  - `mostra Continuar a grade só na armada de hoje que pode continuar`.
  - `fora disso, o botão não aparece` (rascunho, outra data, `pode: false` sem "fechando").
  - `fechando: o botão aparece desligado com o motivo`.
  - `continuar manda só os itens e as gravações novos, com a versão` (o corpo do `POST`).
  - `uma recusa mostra Não dá para continuar e as mensagens`.
  - `em manual, o painel avisa que continuar fecha a grade agora`.
  - `depois de continuar, os itens que já foram ao ar ficam só leitura e os novos se editam`.
- [ ] **Passo 2:** `cd web && npx vitest run src/telas/semana` — falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx vitest run && npx tsc -b && npx vite build`.
- [ ] **Passo 5:** commit `feat(web): Continuar a grade na tela Fim de semana`.

### Task 6: Documentação

**Arquivos:**
- Mudar: `api/SERVICO.md` (a rota nova, as regras e as recusas; a edição com trechos; o evento `continuar`; o
  encerramento por trecho)
- Mudar fora do git: as notas do vault `/Users/matheusfaria/dev/ntv/playout-vmix-vault/Playout/Serviço e API.md`,
  `Runtime.md`, `Telas.md`, `Conferência.md` (seguindo `Como manter este vault.md`: `atualizado: 2026-12-11`, fontes)

- [ ] **Passo 1:** escrever. Conferir cada rota, texto e regra citados contra o código (os textos exatos das recusas).
- [ ] **Passo 2:** commit `docs: continuar a grade no SERVICO.md` (só o que está no repositório).

## Decisões deste plano (para o usuário revisar)

- **A tela No ar mostra o trecho atual** (a lista, o início e o fim da grade). O dia inteiro continua no Registro e no
  Fim de semana. O desenho dizia "a lista do dia mostra a grade inteira"; mostrar os trechos encerrados no No ar
  exigiria juntar linhas do tempo de motores diferentes, por um ganho pequeno.
- **As gravações do trecho novo** são as marcadas a partir do instante em que ele foi aberto, inclusive as que já
  estavam na grade (um `parar` das 18h00 que já estava lá vale para o trecho novo).
- **A rota recebe só os itens novos**; editar e desfazer depois é o `PUT` de sempre.
- **Desfazer no preparo é recusado**: com o motor do trecho novo já nascido, o caminho é Assumir manual.
