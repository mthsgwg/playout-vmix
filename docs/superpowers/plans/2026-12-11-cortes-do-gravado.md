# Cortes do item gravado — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: superpowers:subagent-driven-development (recomendada) ou
> superpowers:executing-plans. Os passos usam caixas (`- [ ]`).

**Objetivo:** um item gravado pode pular um tempo no começo e cortar um tempo no fim do vídeo; o motor usa a duração
cortada e põe o vídeo no ar na posição do começo.

**Arquitetura:** o motor ganha a posição de entrada do arquivo (`Arquivo.inicioMs`) e passa a tratar `duracaoMs` como a
duração no ar; as grades (API) guardam `cortes` no item gravado e montam o arquivo do motor com eles; a tela edita e
mostra os cortes.

**Tecnologia:** NestJS 11 + Jest (API), React 19 + Vitest (web, Node ≥ 22.12).

**Desenho:** `docs/superpowers/specs/2026-12-11-cortes-do-gravado-design.md` (aprovado).

## Restrições globais

- `api/src/motor` é puro: sem E/S, sem relógio do sistema.
- **Sem cortes, nada muda:** item sem `cortes` e arquivo sem `inicioMs` não ganham chave nenhuma (nem `undefined`) no
  que se grava, no que a API devolve e nos objetos do motor (as grades são comparadas com `isDeepStrictEqual`).
- Textos para o operador em português. Durações nos textos novos: `mm:ss`, ou `h:mm:ss` a partir de 1 h.
- Nunca ler `api/playout.config.json`. Nunca dar push. Commits terminam com a linha `Co-Authored-By:` do modelo que
  escreveu.
- Vault (`/Users/matheusfaria/dev/ntv/playout-vmix-vault/`, fora do git): siga `Como manter este vault.md` (status
  **no código**, `atualizado: 2026-12-11`, fonte como caminho do repositório).

## Foco da revisão

1. A entrada **no horário** (natural) de um item cortado manda `SetPosition` = `inicioMs` antes do corte; hoje a
   entrada natural usa posição 0, e o adaptador só manda `SetPosition` com posição > 0.
2. A entrada **retomada** (serviço reiniciado no meio do item, ou nova tentativa depois de um corte que falhou) cai em
   `inicioMs` + o tempo decorrido, não só no tempo decorrido.
3. Item **sem cortes**: os objetos do motor, o JSON gravado e as respostas da API ficam iguais aos de hoje; uma grade
   armada antes da mudança continua igual à mesma grade relida depois.
4. Cortes ≥ duração: o plano mostra o problema e o item não ocupa tempo; armar responde 400 com o mesmo texto; vale
   também para um episódio de pasta mais curto que os cortes.
5. Mudar o corte do item que já começou é recusado (409, a regra de "o que já começou"); de um item futuro, os
   horários seguintes andam.

---

### Task 1: O motor põe o arquivo no ar a partir de `inicioMs`

**Arquivos:**
- Mudar: `api/src/motor/tipos.ts` (`Arquivo`, `Fonte` gravado), `api/src/motor/linha-do-tempo.ts:65-91`
  (`trechoGravado`), `api/src/motor/executor.ts:~470-495` (a posição de `colocar` do arquivo),
  `api/src/motor/validar-grade.ts`
- Testes: `api/src/motor/executor.spec.ts`, `linha-do-tempo.spec.ts`, `validar-grade.spec.ts` (e as fábricas de
  `api/src/motor/testes/` se precisar de um parâmetro)

**Interfaces:**
- Produz: `Arquivo { caminho: string; duracaoMs: number; inicioMs?: number }`. `duracaoMs` é a duração **no ar**;
  `inicioMs`, onde o arquivo entra (ms desde o começo dele), só presente quando > 0. A `Fonte` gravado leva o
  `inicioMs` do arquivo do item (só quando presente).

- [ ] **Passo 1: testes que falham:**
  - executor: `a entrada natural de um gravado com inicioMs 10_000 coloca na posição 10_000` (a porta falsa do vMix
    recebe `colocarNoAr(..., 10_000)`).
  - executor: `a retomada de um gravado com inicioMs 10_000, 5 min depois do começo, coloca na posição 310_000`.
  - executor: `a nova tentativa depois de um corte que falhou soma o inicioMs à posição do relógio`.
  - executor: `sem inicioMs, a entrada natural continua na posição 0` (o comportamento de hoje).
  - linha do tempo: `o gravado com duracaoMs 28 min e inicioMs 10 s acaba 28 min depois de entrar; o em seguida entra
    aí` (a duração já vem cortada: o motor não subtrai nada).
  - validar: `inicioMs negativo, não inteiro ou não finito é problema` (no tipo de problema que o `validarGrade` já usa
    para valores de duração inválidos).
- [ ] **Passo 2:** `cd api && npx jest src/motor` — os novos falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx jest src/motor && npx tsc --noEmit` — passam.
- [ ] **Passo 5:** commit `feat(motor): o arquivo gravado entra no ar a partir de inicioMs`.

---

### Task 2: `cortes` no item gravado (API)

**Arquivos:**
- Mudar: `api/src/grades/tipos.ts` (`ItemModeloGravado`), `api/src/grades/leitura.ts` (`CAMPOS_GRAVADO`, `lerItem`),
  `api/src/grades/para-o-motor.ts` (`itemDoMotor`, `gradeDoMotorPrevista`), `api/src/grades/plano.service.ts`
  (`achar`), `api/src/grades/armada.service.ts` (o armar e o PUT da armada), `api/SERVICO.md` (o formato do item)
- Testes: os `*.spec.ts` de `api/src/grades/` que cobrem leitura, para-o-motor, plano e armar; um teste de ponta a
  ponta com o runtime de teste e o vMix falso (`api/src/servico/testes/`, como os outros que armam uma grade)
- Vault: `Playout/Serviço e API.md` (o item), `Playout/Motor da grade.md` (`Arquivo.inicioMs`, duração no ar)

**Interfaces:**
- Consome: `Arquivo.inicioMs` (Task 1).
- Produz: `interface Cortes { inicioMs: number; fimMs: number }` e `ItemModeloGravado.cortes?: Cortes` em
  `api/src/grades/tipos.ts` (a web espelha em `web/src/api/tipos.ts`).

Comportamento:
- `lerItem` aceita `cortes` só no gravado: objeto com exatamente `inicioMs` e `fimMs`, inteiros ≥ 0 (senão o erro no
  campo, como os outros: `cortes.inicioMs: ...`). Com os dois 0, ou sem o campo, o item fica **sem** a chave `cortes`.
- O arquivo do motor do gravado (armado e previsto): `duracaoMs = duração do episódio − inicioMs − fimMs`, e
  `inicioMs` quando > 0. A reserva da live, nunca.
- Plano previsto: com a duração lida e `inicioMs + fimMs >= duração`, o item ganha o problema
  `os cortes somam <soma> e o vídeo "<nome do arquivo>" tem <duração>: não sobra nada para o ar`, e o arquivo do
  motor entra com `duracaoMs: 0` e sem `inicioMs` (não ocupa tempo, como o gravado sem arquivo). Sem a duração (o
  ffprobe não leu), como hoje.
- Armar e o PUT da grade armada: o mesmo caso responde **400** com esse texto (antes do `validarGrade`, para o operador
  ver este texto e não o genérico de duração).
- `congeladoQueServe` não muda: o corte não faz congelar de novo (o episódio é o mesmo).

- [ ] **Passo 1: testes que falham:**
  - leitura: `cortes válidos ficam no item`; `cortes 0 e 0 somem do item`; `cortes com fimMs negativo é erro no
    campo cortes.fimMs`; `cortes na live é campo desconhecido`.
  - para-o-motor: `o gravado de 30 min com cortes 10 s e 20 s vira arquivo de 29 min 30 s com inicioMs 10_000`;
    `sem cortes, o arquivo do motor é igual ao de hoje ({ caminho, duracaoMs }, sem inicioMs)`.
  - plano: `cortes que somam a duração do vídeo dão o problema e o item não ocupa tempo`.
  - armar: `cortes maiores que o episódio congelado: 400 com o texto do problema`.
  - ponta a ponta: armar uma grade com o gravado cortado (`inicioMs` 10 s, `fimMs` 5 s) seguido de outro em
    seguida; no horário, o vMix falso recebe `SetPosition` com `Value=10000` antes do corte para o primeiro, e o
    segundo entra `duração − 15 s` depois.
  - edição: `mudar o corte do item no ar é 409 (o que já começou)`.
- [ ] **Passo 2:** `cd api && npx jest src/grades` — falham.
- [ ] **Passo 3:** implementar; `api/SERVICO.md`.
- [ ] **Passo 4:** `npx jest && npx tsc --noEmit` — a suíte inteira passa.
- [ ] **Passo 5:** vault.
- [ ] **Passo 6:** commit `feat(grades): cortes no começo e no fim do item gravado`.

---

### Task 3: A tela edita e mostra os cortes

**Arquivos:**
- Mudar: `web/src/api/tipos.ts` (`Cortes`, `ItemModeloGravado.cortes?`), `web/src/telas/itens/formulario.ts`
  (`ItemFormulario`, ida e volta), `web/src/telas/itens/validar.ts`, `web/src/telas/itens/DialogoItem.tsx` (os campos
  do gravado), `web/src/telas/itens/ListaDeItens.tsx:~155` (a duração do item)
- Testes: `formulario.test.ts`, `DialogoItem.test.tsx`, `ListaDeItens.test.tsx`
- Vault: `Playout/Telas.md`

**Interfaces:**
- Consome: `ItemModeloGravado.cortes?: { inicioMs: number; fimMs: number }` (Task 2).

Comportamento:
- `ItemFormulario` ganha `pularInicio: string` e `cortarFim: string`, como digitados. Do item para o formulário:
  `''` sem corte; senão `mm:ss` (ou `hh:mm:ss` a partir de 1 h). Do formulário para o item: vazio = 0; os dois 0 →
  o item sem `cortes`.
- Leitura do texto: `mm:ss` ou `h:mm:ss`/`hh:mm:ss` (minutos e segundos de 0 a 59), espaços nas pontas ignorados; o
  resto é inválido. Erro na validação: **`Corte inválido (use mm:ss ou hh:mm:ss).`**
- Na janela do gravado, abaixo da origem: **`Pular no começo`** e **`Cortar no fim`**, placeholder `mm:ss`, dica
  **`Vazio: sem corte.`** Com a duração do arquivo conhecida (a prévia da origem) e algum corte:
  **`No ar: <no ar> (arquivo: <duração>)`**, as duas em `mm:ss`/`hh:mm:ss`; com os cortes ≥ duração, no lugar:
  **`Os cortes são maiores que o vídeo.`** (aviso, não bloqueia salvar: a API confere ao armar).
- Na lista de itens, o gravado com cortes e duração conhecida mostra `<duração no ar> no ar (arquivo <duração>)`
  (com `duracaoTexto`), no lugar da duração do arquivo.

- [ ] **Passo 1: testes que falham:**
  - formulário: `cortes 10 s e 0 viram pularInicio 00:10 e cortarFim vazio`, e de volta; `os dois vazios: o item sem
    cortes`; `1:02:03 no corte vira 3_723_000 ms`.
  - validar: `61:00 no corte é inválido`; `abc no corte é inválido`.
  - diálogo: `com o arquivo de 30:00 e 00:10 + 00:20, mostra No ar: 29:30 (arquivo: 30:00)`; `com cortes ≥ duração,
    mostra Os cortes são maiores que o vídeo.`; `salvar manda cortes { inicioMs: 10000, fimMs: 20000 }`.
  - lista: `o gravado de 30 min cortado em 1 min mostra 29 min no ar (arquivo 30 min)`.
- [ ] **Passo 2:** `cd web && npx vitest run src/telas/itens` — falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx vitest run && npx tsc -b && npx vite build`.
- [ ] **Passo 5:** vault.
- [ ] **Passo 6:** commit `feat(web): cortes no começo e no fim do item gravado`.
