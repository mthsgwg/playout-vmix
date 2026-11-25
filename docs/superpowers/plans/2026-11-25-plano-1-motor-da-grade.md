# Plano 1 — Motor da grade

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development
> (recomendado) ou superpowers:executing-plans para implementar tarefa por tarefa. Passos com caixa
> (`- [ ]`) para acompanhar.

**Objetivo:** construir o núcleo do playout: dada a grade do dia e o que foi observado (sinais
SRT, falhas), decidir o que vai ao ar a cada instante, comandar portas abstratas (vMix, NTV-GC,
avisos) e provar o comportamento simulando um sábado e um domingo inteiros com um vMix falso.

**Arquitetura:** TypeScript puro em `api/src/motor/`, sem nenhuma dependência de infraestrutura.
O centro é uma **função pura** `linhaDoTempo(grade, fatos, tempos)` que projeta o dia inteiro em
segmentos (o futuro assume que o último estado observado persiste). Em cima dela:
`estadoDesejado` (o que deve estar no ar agora), `Executor` (aplica a diferença nas portas),
`Avisador` (situações → avisos sem repetição) e `Motor` (orquestra o tick). Os planos seguintes
plugam os adaptadores reais nas portas.

**Stack:** Node (versão do NTV-GC), TypeScript ^5.7.3, Jest ^30 + ts-jest ^29, mesmo `tsconfig`
do `ntv-gc-api`.

**Spec:** `docs/superpowers/specs/2026-11-25-playout-vmix-design.md`

**Sequência de planos:** 0 spikes (paralelo a este) → **1 motor** → 2 adaptadores reais (vMix,
NTV-GC, Telegram, sinal de vida) + runtime → 3 persistência, API, grade modelo, armar,
conferência, registro → 4 telas → 5 instalação Windows, vigia do vMix, recuperação, ensaio.

## Restrições globais

- `api/src/motor/**` **não importa** nada de `@nestjs/*`, `typeorm`, `axios`, `fs`, `http`,
  `child_process` (verificado por teste na Tarefa 1).
- Instantes são **epoch em ms** (`number`); fuso de exibição `America/Sao_Paulo` (UTC−3, sem
  horário de verão).
- Tempos padrão (spec §6.5): aviso sem sinal **2 min**; reserva após **5 min** sem sinal; queda →
  contingência após **3 s**; espera de volta **60 s**; pré-carga **2 min** antes; retomada exige
  **30 s** restantes.
- **R1** fixo sempre corta o que estiver no ar; **R2** em seguida entra quando o anterior termina;
  **R3** sobra antes de fixo → contingência; **R4** em seguida que não cabe entra e é cortado;
  **R5** live sai no horário limite; **R6** antes do primeiro item e depois do último → Rede Minas.
- Fora da grade o executor **não envia comando de fonte** ao vMix (só pré-carga antes do primeiro
  item e o corte para a Rede Minas ao sair do último).
- GC só fica no ar enquanto a **fonte própria** do item (gravado ou live) está no ar; sai quando o
  item sai.
- Textos de aviso em português, formato `HHhMM — o que aconteceu → o que está no ar`.
- Primeiro item da grade é sempre fixo (pré-condição validada).

## Foco de revisão

1. **Serviço reinicia no meio de um gravado** (ex.: 12:20 dentro de G, que começou 12:00): deve
   retomar G na posição 20 min, com corte, sem transição do item → teste na Tarefa 6.
2. **Mesmo input SRT em duas lives seguidas**: o sinal da primeira vale como estado inicial da
   segunda → teste na Tarefa 3.
3. **Grade que passa da meia-noite**: segmentos continuam corretos no dia seguinte → teste na
   Tarefa 2.
4. **Arquivo que falha ao carregar** não pode gerar um fato/aviso por tick → teste na Tarefa 6.
5. **vMix lento** (chamada demorando mais que o tick): ticks não podem se sobrepor → teste na
   Tarefa 8.

---

### Tarefa 1: Projeto, tipos, validação da grade e utilitários de teste

**Arquivos:**
- Criar: `.gitignore` (raiz: `node_modules/`, `dist/`, `coverage/`)
- Criar: `api/package.json`, `api/tsconfig.json`
- Criar: `api/src/motor/tipos.ts`
- Criar: `api/src/motor/validar-grade.ts`, `api/src/motor/validar-grade.spec.ts`
- Criar: `api/src/motor/pureza.spec.ts`
- Criar: `api/src/motor/testes/tempo.ts`, `api/src/motor/testes/fabricas.ts`, `api/src/motor/testes/faixas.ts`

**Interfaces — produz (`tipos.ts`):**

```ts
export type Instante = number;
export type Inicio = { tipo: 'fixo'; horario: Instante } | { tipo: 'emSeguida' };
export type Transicao = { tipo: 'corte' } | { tipo: 'fade'; duracaoMs: number } | { tipo: 'stinger'; numero: 1 | 2 | 3 | 4 };
export interface AcaoGc { gcPadraoId: string; referencia: 'inicio' | 'fim'; deslocamentoMs: number; duracaoMs: number }
export interface Arquivo { caminho: string; duracaoMs: number }
interface ItemBase { id: string; nome: string; inicio: Inicio; transicao: Transicao; gravar: boolean; gcs: AcaoGc[] }
export interface ItemGravado extends ItemBase { tipo: 'gravado'; arquivo: Arquivo }
export interface ItemLive extends ItemBase { tipo: 'live'; inputSrt: string; limite: Instante; reserva: Arquivo | null }
export type Item = ItemGravado | ItemLive;
export interface AcaoGravacao { horario: Instante; comando: 'iniciar' | 'parar' }
export interface GradeDoDia { data: string /* AAAA-MM-DD */; itens: Item[]; acoesGravacao: AcaoGravacao[] }

export type Fato =
  | { tipo: 'sinal'; input: string; presente: boolean; em: Instante }
  | { tipo: 'arquivoFalhou'; itemId: string; alvo: 'item' | 'reserva'; em: Instante };

export interface Tempos {
  avisoSemSinalMs: number; reservaAposMs: number; quedaParaContingenciaMs: number;
  esperaVoltaMs: number; preCarregarMs: number; retomarMinimoRestanteMs: number;
}
export const TEMPOS_PADRAO: Tempos = {
  avisoSemSinalMs: 120_000, reservaAposMs: 300_000, quedaParaContingenciaMs: 3_000,
  esperaVoltaMs: 60_000, preCarregarMs: 120_000, retomarMinimoRestanteMs: 30_000,
};

export type Fonte =
  | { tipo: 'redeMinas' }
  | { tipo: 'contingencia' }
  | { tipo: 'gravado'; itemId: string; caminho: string }
  | { tipo: 'reserva'; itemId: string; caminho: string }
  | { tipo: 'live'; itemId: string; input: string };

export interface Segmento { inicio: Instante; fim: Instante; fonte: Fonte; itemId: string | null; entrada: Transicao }
export type Desfecho = 'ok' | 'cortadoPorFixo' | 'pulado' | 'falhou' | 'limite' | 'encerrada' | 'semSinal' | 'reserva';
export interface JanelaItem { itemId: string; inicio: Instante; fim: Instante; inicioNoAr: Instante | null; desfecho: Desfecho }
export interface Linha { segmentos: Segmento[]; janelas: JanelaItem[] }
```

`Segmento.itemId` = item dono da janela (contingência durante a espera/queda de uma live tem o id
da live; contingência entre itens tem `null`). Os dois segmentos de Rede Minas usam
`-Infinity`/`+Infinity`.

**Produz (`validar-grade.ts`):**
`export type Problema = { tipo: 'gradeVazia' } | { tipo: 'primeiroNaoFixo' | 'fixosForaDeOrdem' | 'limiteInvalido' | 'duracaoInvalida'; itemId: string };`
`export function validarGrade(grade: GradeDoDia): Problema[]`

**Produz (utilitários de teste):**
- `testes/tempo.ts`: `DIA_PADRAO = '2026-11-29'`; `h(hora: string): Instante` aceita `'HH:MM'`, `'HH:MM:SS'` ou `'AAAA-MM-DD HH:MM[:SS]'` → `Date.parse(\`${dia}T${hh:mm:ss}-03:00\`)`; `hms(t: Instante): string` → `'HH:MM:SS'` em −03:00, `'…'` para ±Infinity.
- `testes/fabricas.ts`:
  - `gravado(id: string, duracaoMin: number, fixoEm?: string, extra?: Partial<ItemGravado>): ItemGravado` — `nome = id`, `transicao` corte, `gravar` false, `gcs` [], `arquivo = { caminho: \`C:/videos/${id}.mp4\`, duracaoMs: duracaoMin * 60_000 }`; sem `fixoEm` → em seguida.
  - `live(id: string, input: string, fixoEm: string | undefined, limite: string, extra?: Partial<ItemLive>): ItemLive` — `reserva` null.
  - `reserva(id: string, duracaoMin: number): Arquivo` — caminho `C:/videos/${id}.mp4`.
  - `grade(itens: Item[], acoesGravacao: AcaoGravacao[] = [], data = DIA_PADRAO): GradeDoDia`
  - `sinal(input: string, presente: boolean, hora: string): Fato`; `falha(itemId: string, alvo: 'item' | 'reserva', hora: string): Fato`
- `testes/faixas.ts`: `faixas(segmentos: Segmento[]): string[]` → `` `${hms(inicio)}-${hms(fim)} ${fonte.tipo}${itemId ? ' ' + itemId : ''}` ``

- [ ] **Passo 1: criar `api/package.json`** (`name: "playout-vmix-api"`, `private: true`, script `"test": "jest"`, devDependencies `typescript ^5.7.3`, `jest ^30.0.0`, `ts-jest ^29.2.5`, `@types/jest ^30.0.0`, `@types/node ^24.0.0`, e o bloco `jest` idêntico ao de `ntv-gc/ntv-gc-api/package.json`), `api/tsconfig.json` (cópia do `ntv-gc-api/tsconfig.json`) e o `.gitignore`. Rodar `cd api && npm install`.

- [ ] **Passo 2: escrever os testes que falham**

```ts
// validar-grade.spec.ts
it('aceita grade válida', () => expect(validarGrade(grade([gravado('A', 30, '10:00'), gravado('B', 30)]))).toEqual([]));
it('grade vazia', () => expect(validarGrade(grade([]))).toEqual([{ tipo: 'gradeVazia' }]));
it('primeiro item precisa ser fixo', () => expect(validarGrade(grade([gravado('A', 30)]))).toEqual([{ tipo: 'primeiroNaoFixo', itemId: 'A' }]));
it('fixos em ordem crescente', () =>
  expect(validarGrade(grade([gravado('A', 30, '10:00'), gravado('B', 30, '09:00')]))).toEqual([{ tipo: 'fixosForaDeOrdem', itemId: 'B' }]));
it('limite depois do início fixo', () =>
  expect(validarGrade(grade([live('L', 'SRT-1', '10:00', '10:00')]))).toEqual([{ tipo: 'limiteInvalido', itemId: 'L' }]));
it('duração positiva', () => expect(validarGrade(grade([gravado('A', 0, '10:00')]))).toEqual([{ tipo: 'duracaoInvalida', itemId: 'A' }]));

// pureza.spec.ts — lê todos os .ts de src/motor (exceto testes/ e *.spec.ts) e falha se algum
// tiver import de: @nestjs/, typeorm, axios, fs, http, child_process
it('motor não depende de infraestrutura', () => expect(importsProibidos()).toEqual([]));
```

- [ ] **Passo 3: rodar** `cd api && npx jest src/motor` → FALHA (`validarGrade` não existe).
- [ ] **Passo 4: implementar `tipos.ts`, `validarGrade` e os utilitários de teste.** `limiteInvalido` só é checado para live fixa (`limite <= horario`).
- [ ] **Passo 5: rodar** `cd api && npx jest src/motor` → PASSA (7 testes).
- [ ] **Passo 6: commit**

```bash
git add .gitignore api/
git commit -m "feat(motor): tipos da grade, validação e utilitários de teste"
```

### Tarefa 2: Linha do tempo — gravados e horários

**Arquivos:**
- Criar: `api/src/motor/linha-do-tempo.ts`, `api/src/motor/linha-do-tempo.spec.ts`

**Interfaces:**
- Consome: tipos da Tarefa 1.
- Produz: `export function linhaDoTempo(grade: GradeDoDia, fatos: readonly Fato[], tempos: Tempos): Linha` (pré-condição: `validarGrade(grade)` vazio). Nesta tarefa, um item `live` pode lançar `Error('live: Tarefa 3')`.

Algoritmo (o laço principal; os ramos por tipo vêm abaixo e na Tarefa 3):

```
F(i) = horário do primeiro item j > i com início fixo; senão +Infinity
cursor = itens[0].inicio.horario
segmentos = [ redeMinas (-Infinity, cursor) ]
para cada item i:
  inicio = fixo ? horario : cursor
  se fixo e cursor < inicio: contingência [cursor, inicio) com itemId null      (R3)
  se inicio >= F(i): janela { inicio, fim: inicio, inicioNoAr: null, desfecho: 'pulado' }; continua
  gravado: fimNatural = inicio + duracaoMs;  fim = min(fimNatural, F(i))
           falha = primeiro fato arquivoFalhou(item.id, 'item') com em < fim
           se falha: fim = max(inicio, falha.em)
           desfecho = falha ? 'falhou' : fimNatural > F(i) ? 'cortadoPorFixo' : 'ok'
           se fim > inicio: segmento gravado [inicio, fim), entrada = item.transicao
           inicioNoAr = fim > inicio ? inicio : null
  cursor = fim
segmentos += redeMinas [cursor, +Infinity)
fundir segmentos adjacentes com mesma fonte (tipo + itemId da fonte) e mesmo itemId; mantém a entrada do primeiro
```

Todo segmento que não é a entrada da fonte própria do item usa `entrada = { tipo: 'corte' }`.

- [ ] **Passo 1: escrever os testes que falham** (`const T = TEMPOS_PADRAO`)

```ts
it('Rede Minas antes e depois; em seguida encadeia (R2, R6)', () => {
  const l = linhaDoTempo(grade([gravado('A', 50, '06:00'), gravado('B', 30)]), [], T);
  expect(faixas(l.segmentos)).toEqual(['…-06:00:00 redeMinas', '06:00:00-06:50:00 gravado A', '06:50:00-07:20:00 gravado B', '07:20:00-… redeMinas']);
  expect(l.janelas.map(j => [j.itemId, j.desfecho])).toEqual([['A', 'ok'], ['B', 'ok']]);
});
it('sobra antes de fixo vira contingência (R3)', () =>
  expect(faixas(linhaDoTempo(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]), [], T).segmentos))
    .toContain('10:30:00-11:00:00 contingencia'));
it('fixo corta o em seguida que não cabe (R1, R4)', () => {
  const l = linhaDoTempo(grade([gravado('A', 30, '10:00'), gravado('B', 45), gravado('C', 30, '11:00')]), [], T);
  expect(faixas(l.segmentos)).toContain('10:30:00-11:00:00 gravado B');
  expect(l.janelas[1].desfecho).toBe('cortadoPorFixo');
});
it('fixo corta fixo anterior longo', () =>
  expect(linhaDoTempo(grade([gravado('A', 90, '10:00'), gravado('C', 30, '11:00')]), [], T).janelas[0])
    .toMatchObject({ fim: h('11:00'), desfecho: 'cortadoPorFixo' }));
it('em seguida sem espaço é pulado', () => {
  const l = linhaDoTempo(grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]), [], T);
  expect(l.janelas[1]).toEqual({ itemId: 'B', inicio: h('11:00'), fim: h('11:00'), inicioNoAr: null, desfecho: 'pulado' });
  expect(faixas(l.segmentos).some(f => f.endsWith(' B'))).toBe(false);
});
it('falha no meio encerra o item na hora da falha', () => {
  const l = linhaDoTempo(grade([gravado('A', 30, '10:00'), gravado('B', 20)]), [falha('A', 'item', '10:10')], T);
  expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-10:10:00 gravado A', '10:10:00-10:30:00 gravado B', '10:30:00-… redeMinas']);
  expect(l.janelas[0].desfecho).toBe('falhou');
});
it('falha antes do início: duração zero e contingência até o próximo fixo', () => {
  const l = linhaDoTempo(grade([gravado('B', 30, '10:00'), gravado('C', 30, '11:00')]), [falha('B', 'item', '09:58')], T);
  expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-11:00:00 contingencia', '11:00:00-11:30:00 gravado C', '11:30:00-… redeMinas']);
  expect(l.janelas[0]).toMatchObject({ inicio: h('10:00'), fim: h('10:00'), inicioNoAr: null, desfecho: 'falhou' });
});
it('transição do item só na entrada da fonte própria', () => {
  const l = linhaDoTempo(grade([gravado('A', 30, '10:00', { transicao: { tipo: 'fade', duracaoMs: 1000 } }), gravado('B', 30, '11:00')]), [], T);
  expect(l.segmentos[1].entrada).toEqual({ tipo: 'fade', duracaoMs: 1000 });
  expect(l.segmentos[2].entrada).toEqual({ tipo: 'corte' }); // contingência
});
it('grade que passa da meia-noite', () => {
  const l = linhaDoTempo(grade([gravado('A', 60, '2026-11-28 23:30')], [], '2026-11-28'), [], T);
  expect(l.janelas[0].fim).toBe(h('2026-11-29 00:30'));
});
```

- [ ] **Passo 2: rodar** `cd api && npx jest src/motor/linha-do-tempo` → FALHA.
- [ ] **Passo 3: implementar `linhaDoTempo`** conforme o algoritmo acima.
- [ ] **Passo 4: rodar** → PASSA (9 testes).
- [ ] **Passo 5: commit** — `git commit -m "feat(motor): linha do tempo de gravados e horários fixos"`

### Tarefa 3: Linha do tempo — lives SRT

**Arquivos:**
- Modificar: `api/src/motor/linha-do-tempo.ts` (ramo `live`)
- Modificar: `api/src/motor/linha-do-tempo.spec.ts`

**Interfaces:** sem mudança de assinatura. O ramo `live` devolve os segmentos da janela, `fim`,
`inicioNoAr` e `desfecho`.

Regras da janela de uma live (`s = inicio`, `e = min(item.limite, F(i))`):

```
sinal inicial = último fato sinal do input com em <= s (padrão: ausente)
eventos = fatos sinal do input com s < em < e, em ordem
AGUARDANDO (nunca foi ao ar):
  plano de espera a partir de s: contingência [s, s+reservaAposMs);
    se reserva: reserva [s+reservaAposMs, min(s+reservaAposMs+reserva.duracaoMs, falhaReserva.em, e)); depois contingência até e
    (falhaReserva = fato arquivoFalhou(item.id, 'reserva'))
  sinal presente em t (t >= s) → corta o plano em t; live a partir de t; inicioNoAr = t; vai para NO_AR
NO_AR:
  sinal ausente em t1 → live continua até t1+quedaParaContingenciaMs; depois contingência
    sinal volta em t2 < t1+esperaVoltaMs → live a partir de t2 (contínua se t2 < t1+queda)
    sem volta até t1+esperaVoltaMs → fim = min(t1+esperaVoltaMs, e); desfecho 'encerrada'
chegou em e:
  NO_AR com sinal → 'limite' se e == item.limite, senão 'cortadoPorFixo'
  NO_AR esperando volta → 'encerrada'
  AGUARDANDO → 'reserva' se algum segmento de reserva existiu, senão 'semSinal'
```

Contingência e reserva dentro da janela têm `itemId` da live. A entrada da live (primeiro
segmento `live`) usa `item.transicao`; retorno de queda e reserva usam corte.

- [ ] **Passo 1: escrever os testes que falham** (`const L = (lim = '11:00', extra = {}) => live('L', 'SRT-1', '10:00', lim, extra)`)

```ts
it('sinal desde antes: live no horário', () => {
  const l = linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '09:59')], T);
  expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-11:00:00 live L', '11:00:00-… redeMinas']);
  expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), desfecho: 'limite' });
});
it('sem sinal no começo: contingência até chegar', () =>
  expect(faixas(linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '10:01')], T).segmentos))
    .toEqual(['…-10:00:00 redeMinas', '10:00:00-10:01:00 contingencia L', '10:01:00-11:00:00 live L', '11:00:00-… redeMinas']));
it('queda menor que 3 s não tira do ar', () =>
  expect(faixas(linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30:00'), sinal('SRT-1', true, '10:30:02')], T).segmentos))
    .toContain('10:00:00-11:00:00 live L'));
it('queda: contingência após 3 s; volta antes de 60 s', () => {
  const l = linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30:00'), sinal('SRT-1', true, '10:30:40')], T);
  expect(faixas(l.segmentos).slice(1, 4)).toEqual(['10:00:00-10:30:03 live L', '10:30:03-10:30:40 contingencia L', '10:30:40-11:00:00 live L']);
  expect(l.segmentos[3].entrada).toEqual({ tipo: 'corte' });
});
it('queda sem volta: encerrada 60 s depois e o em seguida começa ali', () => {
  const l = linhaDoTempo(grade([L(), gravado('B', 30), gravado('C', 30, '12:00')]), [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30')], T);
  expect(faixas(l.segmentos).slice(1, 5)).toEqual(['10:00:00-10:30:03 live L', '10:30:03-10:31:00 contingencia L', '10:31:00-11:01:00 gravado B', '11:01:00-12:00:00 contingencia']);
  expect(l.janelas[0].desfecho).toBe('encerrada');
});
it('limite tira a live mesmo com sinal (R5)', () =>
  expect(faixas(linhaDoTempo(grade([L('10:45'), gravado('B', 30)]), [sinal('SRT-1', true, '09:59')], T).segmentos).slice(1, 3))
    .toEqual(['10:00:00-10:45:00 live L', '10:45:00-11:15:00 gravado B']));
it('limite depois do próximo fixo: o fixo corta', () =>
  expect(linhaDoTempo(grade([L('11:30'), gravado('C', 30, '11:00')]), [sinal('SRT-1', true, '09:59')], T).janelas[0])
    .toMatchObject({ fim: h('11:00'), desfecho: 'cortadoPorFixo' }));
it('reserva após 5 min; live que chega tem prioridade', () => {
  const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 40) })]), [sinal('SRT-1', true, '10:20')], T);
  expect(faixas(l.segmentos).slice(1, 4)).toEqual(['10:00:00-10:05:00 contingencia L', '10:05:00-10:20:00 reserva L', '10:20:00-11:00:00 live L']);
  expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:20'), desfecho: 'limite' });
});
it('reserva acaba e a live não chegou: contingência', () => {
  const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 10) })]), [], T);
  expect(faixas(l.segmentos).slice(1, 4)).toEqual(['10:00:00-10:05:00 contingencia L', '10:05:00-10:15:00 reserva L', '10:15:00-11:00:00 contingencia L']);
  expect(l.janelas[0].desfecho).toBe('reserva');
});
it('nunca chega, sem reserva: semSinal', () =>
  expect(linhaDoTempo(grade([L()]), [], T).janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'semSinal' }));
it('reserva que falha: contingência no lugar', () => {
  const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 40) })]), [falha('L', 'reserva', '10:05')], T);
  expect(faixas(l.segmentos)).toContain('10:00:00-11:00:00 contingencia L');
  expect(l.janelas[0].desfecho).toBe('semSinal');
});
it('mesmo input em duas lives seguidas (foco de revisão 2)', () => {
  const l = linhaDoTempo(grade([live('L1', 'SRT-1', '10:00', '11:00'), live('L2', 'SRT-1', '11:00', '12:00')]), [sinal('SRT-1', true, '09:59')], T);
  expect(faixas(l.segmentos).slice(1, 3)).toEqual(['10:00:00-11:00:00 live L1', '11:00:00-12:00:00 live L2']);
});
```

- [ ] **Passo 2: rodar** `cd api && npx jest src/motor/linha-do-tempo` → os 12 novos FALHAM.
- [ ] **Passo 3: implementar o ramo `live`** conforme as regras.
- [ ] **Passo 4: rodar** → PASSA (21 testes no arquivo).
- [ ] **Passo 5: commit** — `git commit -m "feat(motor): lives SRT com queda, limite e programa reserva"`

### Tarefa 4: Plano nominal e conflitos de montagem

**Arquivos:**
- Criar: `api/src/motor/conflitos.ts`, `api/src/motor/conflitos.spec.ts`

**Interfaces:**
- Consome: `linhaDoTempo`.
- Produz:
  - `export function planoNominal(grade: GradeDoDia, tempos: Tempos): Linha` — `linhaDoTempo` com um fato `sinal presente` em `-Infinity` para cada `inputSrt` da grade (todas as lives com sinal o tempo todo).
  - `export type Conflito = { tipo: 'invadeFixo'; itemId: string; excessoMs: number } | { tipo: 'pulado'; itemId: string };`
  - `export function conflitos(grade: GradeDoDia, tempos: Tempos): Conflito[]` — no plano nominal: `cortadoPorFixo` → `invadeFixo` com `excessoMs = fimNatural − janela.fim` (gravado: `inicio + duracaoMs`; live: `limite`); `pulado` → `pulado`. Na ordem da grade.

- [ ] **Passo 1: escrever os testes que falham**

```ts
it('em seguida que passa do fixo (exemplo do spec: D passa das 13h30 em 6 min)', () =>
  expect(conflitos(grade([gravado('C', 45, '12:00'), gravado('D', 51), gravado('E', 30, '13:30')]), T))
    .toEqual([{ tipo: 'invadeFixo', itemId: 'D', excessoMs: 6 * 60_000 }]));
it('live com limite depois do próximo fixo', () =>
  expect(conflitos(grade([live('L', 'SRT-1', '10:00', '11:20'), gravado('C', 30, '11:00')]), T))
    .toEqual([{ tipo: 'invadeFixo', itemId: 'L', excessoMs: 20 * 60_000 }]));
it('pulado', () =>
  expect(conflitos(grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]), T)).toEqual([{ tipo: 'pulado', itemId: 'B' }]));
it('sem conflito', () => expect(conflitos(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]), T)).toEqual([]));
it('plano nominal: live vai do início ao limite', () =>
  expect(planoNominal(grade([live('L', 'SRT-1', '10:00', '11:00')]), T).janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), fim: h('11:00') }));
```

- [ ] **Passo 2: rodar** `npx jest src/motor/conflitos` → FALHA.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: rodar** → PASSA (5).
- [ ] **Passo 5: commit** — `git commit -m "feat(motor): plano nominal e conflitos de montagem"`

### Tarefa 5: Estado desejado (fonte, GCs, gravação, pré-carga)

**Arquivos:**
- Criar: `api/src/motor/estado-desejado.ts`, `api/src/motor/estado-desejado.spec.ts`

**Interfaces:**
- Consome: `Linha`, `GradeDoDia`, `Tempos`.
- Produz:
  - `export interface Carga { chave: string; caminho: string }`
  - `export function chaveCarga(itemId: string, alvo: 'item' | 'reserva'): string` → `` `${itemId}:${alvo}` ``
  - `export interface EstadoDesejado { segmento: Segmento; gcs: string[]; gravando: boolean; preCarregar: Carga[] }`
  - `export function estadoDesejado(grade: GradeDoDia, linha: Linha, agora: Instante, tempos: Tempos): EstadoDesejado`

Regras:
- `segmento` = o que contém `agora` (`inicio <= agora < fim`).
- `preCarregar` = segmentos `gravado`/`reserva` com `inicio − preCarregarMs <= agora < fim`, um por chave.
- GC (por item com `inicioNoAr != null`): base = `referencia 'inicio'` ? `inicioNoAr + deslocamentoMs` : `fimRef − deslocamentoMs`, com `fimRef` = gravado `inicioNoAr + arquivo.duracaoMs`, live `item.limite`. Janela `[base, base + duracaoMs)` ∩ `[janela.inicio, janela.fim)`. No ar se `agora` está nessa janela **e** o `segmento` atual tem a fonte própria do item (`gravado`/`live` com o mesmo `itemId`). `gcs` ordenados.
- `gravando` = `agora` dentro da janela de um item com `gravar` **ou** a última `acaoGravacao` com `horario <= agora` é `iniciar`.

- [ ] **Passo 1: escrever os testes que falham**

```ts
const G = gravado('G', 45, '12:00', { gcs: [
  { gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5_000, duracaoMs: 8_000 },
  { gcPadraoId: 'gc2', referencia: 'fim', deslocamentoMs: 120_000, duracaoMs: 10_000 } ] });
const em = (g: GradeDoDia, hora: string, fatos: Fato[] = []) => estadoDesejado(g, linhaDoTempo(g, fatos, T), h(hora), T);

it('Rede Minas fora da grade', () => expect(em(grade([G]), '11:00').segmento.fonte).toEqual({ tipo: 'redeMinas' }));
it('pré-carrega 2 min antes e mantém no ar', () => {
  expect(em(grade([G]), '11:57:59').preCarregar).toEqual([]);
  expect(em(grade([G]), '11:58').preCarregar).toEqual([{ chave: 'G:item', caminho: 'C:/videos/G.mp4' }]);
  expect(em(grade([G]), '12:30').preCarregar).toEqual([{ chave: 'G:item', caminho: 'C:/videos/G.mp4' }]);
});
it('reserva também é pré-carregada', () =>
  expect(em(grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]), '10:03').preCarregar)
    .toEqual([{ chave: 'L:reserva', caminho: 'C:/videos/R.mp4' }]));
it('GCs pelo início e pelo fim', () => {
  const g = grade([G]);
  expect(['12:00:04', '12:00:05', '12:00:13', '12:43:00', '12:43:10'].map(x => em(g, x).gcs)).toEqual([[], ['gc1'], [], ['gc2'], []]);
});
it('GC da live conta da entrada real e some na contingência', () => {
  const g = grade([live('L', 'SRT-1', '10:00', '11:00', { gcs: [{ gcPadraoId: 'gc', referencia: 'inicio', deslocamentoMs: 60_000, duracaoMs: 30_000 }] })]);
  expect(em(g, '10:02:00', [sinal('SRT-1', true, '10:01')]).gcs).toEqual(['gc']);
  expect(em(g, '10:02:14', [sinal('SRT-1', true, '10:01'), sinal('SRT-1', false, '10:02:10')]).gcs).toEqual([]);
});
it('GC fora do item nunca aparece', () => {
  const g = grade([gravado('A', 45, '12:00', { gcs: [
    { gcPadraoId: 'x', referencia: 'inicio', deslocamentoMs: 50 * 60_000, duracaoMs: 10_000 },
    { gcPadraoId: 'y', referencia: 'fim', deslocamentoMs: 50 * 60_000, duracaoMs: 10_000 } ] })]);
  for (let m = 0; m < 60; m++) expect(estadoDesejado(g, linhaDoTempo(g, [], T), h('11:55') + m * 60_000, T).gcs).toEqual([]);
});
it('gravação pelo item e por ação solta', () => {
  const g = grade([gravado('D', 40, '09:30', { gravar: true })], [{ horario: h('14:00'), comando: 'iniciar' }, { horario: h('14:30'), comando: 'parar' }]);
  expect(['09:29', '09:30', '10:10', '14:10', '14:31'].map(x => em(g, x).gravando)).toEqual([false, true, false, true, false]);
});
```

- [ ] **Passo 2: rodar** `npx jest src/motor/estado-desejado` → FALHA.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: rodar** → PASSA (7).
- [ ] **Passo 5: commit** — `git commit -m "feat(motor): estado desejado com GCs, gravação e pré-carga"`

### Tarefa 6: Portas e executor

**Arquivos:**
- Criar: `api/src/motor/portas.ts`
- Criar: `api/src/motor/executor.ts`, `api/src/motor/executor.spec.ts`
- Criar: `api/src/motor/testes/portas-falsas.ts`

**Interfaces — produz (`portas.ts`):**

```ts
export type FonteVmix = { tipo: 'carregado'; chave: string } | { tipo: 'srt'; input: string } | { tipo: 'fixo'; papel: 'redeMinas' | 'contingencia' | 'telaSeguranca' };
export interface PortaVmix {
  carregar(chave: string, caminho: string): Promise<void>;
  descarregar(chave: string): Promise<void>;
  colocarNoAr(fonte: FonteVmix, transicao: Transicao, posicaoMs: number): Promise<void>;
  iniciarGravacao(): Promise<void>;
  pararGravacao(): Promise<void>;
}
export interface PortaGc { entrar(gcPadraoId: string): Promise<void>; sair(gcPadraoId: string): Promise<void> }
export interface Portas { vmix: PortaVmix; gc: PortaGc }
```

**Produz (`executor.ts`):**

```ts
export type Ocorrencia =
  | { tipo: 'gcFalhou'; gcPadraoId: string; itemId: string | null; em: Instante }
  | { tipo: 'fonteFixaFalhou'; papel: 'redeMinas' | 'contingencia'; em: Instante }
  | { tipo: 'liveFalhou'; input: string; em: Instante }
  | { tipo: 'gravacaoFalhou'; em: Instante };
export interface ResultadoAplicacao { fatos: Fato[]; ocorrencias: Ocorrencia[] }
export class Executor {
  constructor(portas: Portas, tempos: Tempos);
  aplicar(desejado: EstadoDesejado, agora: Instante): Promise<ResultadoAplicacao>;
  assumirManual(): void;
  retomar(): void;
  get manual(): boolean;
}
```

**Produz (`testes/portas-falsas.ts`):** `class VmixFalso implements PortaVmix` e `class GcFalso implements PortaGc`, com `agora: Instante` (o teste/simulador atualiza), `chamadas: string[]` e `falharCarregar(caminho)`, `falharNoAr(rotulo)`, `falharGc(id)`, `atraso(ms)` (Tarefa 8). Formato das chamadas:
`'HH:MM:SS carregar G:item C:/videos/G.mp4'`, `'HH:MM:SS descarregar G:item'`,
`'HH:MM:SS noAr carregado:G:item fade:1000 pos:0'` (rótulos `carregado:<chave>`, `srt:<input>`, `fixo:<papel>`; transição `corte` | `fade:<ms>` | `stinger:<n>`),
`'HH:MM:SS gravacao iniciar'`, `'HH:MM:SS gc entrar gc1'`. Os falsos **registram a chamada antes
de lançar** o erro configurado.

Regras do `aplicar` (nesta ordem; com `manual` → retorna vazio sem chamar nada):
1. **Pré-carga:** cada `Carga` ainda não carregada e não marcada como falha → `carregar`; erro → marca a chave como falha **uma vez** e devolve `arquivoFalhou` (itemId e alvo vêm da chave).
2. **Fonte:** `rotulo(fonte)` = gravado → `carregado:<itemId>:item`; reserva → `carregado:<itemId>:reserva`; live → `srt:<input>`; contingência/redeMinas → `fixo:<papel>`. Se diferente do aplicado:
   - `redeMinas` com nada aplicado ainda → não envia (fora da grade).
   - `natural = agora − segmento.inicio < 2000`. Natural → `segmento.entrada`, `pos 0`. Senão → corte e `pos = agora − segmento.inicio` (gravado/reserva).
   - Não natural, gravado/reserva com `segmento.fim − agora < retomarMinimoRestanteMs` → coloca a contingência no lugar e considera o rótulo aplicado.
   - Gravado/reserva cuja carga falhou → não envia.
   - Erro no `colocarNoAr`: gravado/reserva → fato `arquivoFalhou`; live → ocorrência `liveFalhou` (tenta de novo no próximo tick); contingência/redeMinas → `colocarNoAr(fixo:telaSeguranca, corte, 0)` + ocorrência `fonteFixaFalhou`, e o rótulo pedido passa a contar como aplicado (não tenta de novo a cada tick).
3. **Descarga:** chaves carregadas fora de `preCarregar` e fora do ar → `descarregar` (erro ignorado).
4. **GCs:** entram os de `desejado.gcs` que não estão no ar nem falharam; saem os que não estão mais em `desejado.gcs` (erro ignorado). Erro ao entrar → ocorrência `gcFalhou` uma vez; o id só é tentado de novo depois de sair de `desejado.gcs`.
5. **Gravação:** se `desejado.gravando` diferente do aplicado → iniciar/parar; erro → ocorrência `gravacaoFalhou`, estado aplicado não muda.

`retomar()` → `manual = false` e esquece a fonte aplicada (força a reentrada no próximo `aplicar`).

- [ ] **Passo 1: escrever os testes que falham** (cada teste monta `linhaDoTempo` + `estadoDesejado` com a grade indicada e chama `aplicar` nos instantes; `vmix.agora` acompanha)

```ts
it('entrada natural: transição do segmento e posição 0', ...)
  // grade([gravado('A', 30, '10:00', { transicao: { tipo: 'fade', duracaoMs: 1000 } })]); aplicar 09:58, 10:00
  // chamadas: ['09:58:00 carregar A:item C:/videos/A.mp4', '10:00:00 noAr carregado:A:item fade:1000 pos:0']
it('retomada no meio (foco de revisão 1): corte e posição pelo relógio', ...)
  // grade([gravado('G', 45, '12:00')]); primeiro aplicar às 12:20
  // chamadas: ['12:20:00 carregar G:item C:/videos/G.mp4', '12:20:00 noAr carregado:G:item corte pos:1200000']
it('retomada com menos de 30 s restantes vai para a contingência', ...)
  // mesmo G, primeiro aplicar às 12:44:40 → contém '12:44:40 noAr fixo:contingencia corte pos:0'
it('fora da grade sem nada aplicado não envia fonte', ...)
  // grade([gravado('A', 30, '10:00')]); aplicar 09:00 e 10:40 com executor novo → nenhuma chamada 'noAr'
it('ao sair do último item corta para a Rede Minas', ...)
  // aplicar 10:00 e 10:30 → contém '10:30:00 noAr fixo:redeMinas corte pos:0'
it('falha ao carregar vira um fato só (foco de revisão 4)', ...)
  // vmix.falharCarregar('C:/videos/A.mp4'); aplicar 09:58 e 09:58:01
  // fatos somados = [{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', em: h('09:58') }]; 'carregar' chamado 1 vez
it('contingência que falha vai para a tela de segurança', ...)
  // grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]); vmix.falharNoAr('fixo:contingencia'); aplicar 10:00, 10:30
  // contém '10:30:00 noAr fixo:telaSeguranca corte pos:0'; ocorrência { tipo: 'fonteFixaFalhou', papel: 'contingencia' }
it('GCs pela diferença; GC que falha não é repetido', ...)
  // G da Tarefa 5; gc.falharGc('gc2'); aplicar 12:00:05, 12:00:13, 12:43:00, 12:43:01
  // gc.chamadas: ['12:00:05 gc entrar gc1', '12:00:13 gc sair gc1', '12:43:00 gc entrar gc2'] e 1 ocorrência gcFalhou
it('gravação pela diferença', ...)
  // gravado('D', 40, '09:30', { gravar: true }); aplicar 09:30, 09:31, 10:10 → '09:30:00 gravacao iniciar', '10:10:00 gravacao parar'
it('manual não envia nada; retomar força a fonte com corte', ...)
  // A às 10:00; assumirManual; aplicar 10:05 → nenhuma chamada; retomar; aplicar 10:06 → '10:06:00 noAr carregado:A:item corte pos:360000'
it('descarrega o que não é mais necessário', ...)
  // gravado('A', 30, '10:00'), gravado('B', 30); aplicar 10:00, 10:30 → contém '10:30:00 descarregar A:item'
```

- [ ] **Passo 2: rodar** `npx jest src/motor/executor` → FALHA.
- [ ] **Passo 3: implementar `portas.ts`, `Executor` e as portas falsas.**
- [ ] **Passo 4: rodar** → PASSA (11).
- [ ] **Passo 5: commit** — `git commit -m "feat(motor): executor aplica a diferença nas portas com fallbacks"`

### Tarefa 7: Avisador

**Arquivos:**
- Criar: `api/src/motor/hora.ts`
- Criar: `api/src/motor/avisador.ts`, `api/src/motor/avisador.spec.ts`

**Interfaces:**
- Consome: `Linha`, `Fato`, `Ocorrencia`, `GradeDoDia`, `Tempos`.
- Produz:
  - `hora.ts`: `hora(t: Instante): string` → `'13h32'` (fuso America/Sao_Paulo); `diaMes(data: string): string` → `'29/11'`.
  - `export interface Aviso { chave: string; texto: string; em: Instante }`
  - `export function descreverNoAr(grade: GradeDoDia, linha: Linha, agora: Instante): string`
  - `export class Avisador { constructor(grade: GradeDoDia, tempos: Tempos); avaliar(linha: Linha, fatos: readonly Fato[], agora: Instante, ocorrencias: readonly Ocorrencia[]): Aviso[] }` — devolve só avisos com chave nunca emitida antes por esta instância.

`descreverNoAr` (pelo segmento em `agora`): gravado/live → `'<nome> no ar'`; reserva →
`'reserva de <nome> no ar'`; Rede Minas → `'Rede Minas no ar'`; contingência →
`'contingência no ar até <hora do fim da sequência de contingências> (<próximo>)'`, com
`<próximo>` = nome do item do segmento seguinte, `'reserva de <nome>'` ou `'Rede Minas'`.

Situações (`<hora>` = `hora(agora)`, salvo indicação; `<noAr>` = `descreverNoAr`):

| Chave | Quando | Texto |
|---|---|---|
| `semSinal:<id>` | live ainda não foi ao ar e `agora − janela.inicio >= avisoSemSinalMs`, dentro da janela | `<hora> — live <nome> sem sinal há 2 min → <noAr>` (minutos = `avisoSemSinalMs/60000`) |
| `reserva:<id>` | segmento atual é reserva da live | `<hora> — live <nome> não chegou → <noAr>` |
| `caiu:<id>:<inicio do segmento>` | segmento atual é contingência da live depois de `inicioNoAr` | `<hora> — live <nome> caiu → <noAr>` |
| `voltou:<id>:<inicio do segmento>` | segmento atual é live e houve contingência da mesma live depois de `inicioNoAr` | `<hora> — live <nome> voltou → <noAr>` |
| `encerrada:<id>` | janela `encerrada` e `agora >= janela.fim` | `<hora> — live <nome> encerrou antes do limite → <noAr>` |
| `falhou:<id>:<alvo>` | fato `arquivoFalhou` com `em <= agora` | `<hora> — arquivo de <nome> falhou → <noAr>` (alvo reserva: `arquivo de <nome> (reserva) falhou`) |
| `cortado:<id>` | gravado com `cortadoPorFixo` e `agora >= janela.fim` | `<hora> — <nome> foi cortado pelo horário fixo → <noAr>` |
| `pulado:<id>` | janela `pulado` e `agora >= janela.fim` | `<hora> — <nome> foi pulado (sem espaço antes do horário fixo) → <noAr>` |
| `gc:<gcId>:<itemId>` | ocorrência `gcFalhou` | `<hora> — GC <gcId> não entrou (NTV-GC sem resposta)` |
| `fonteFixa:<papel>` | ocorrência `fonteFixaFalhou` | `<hora> — contingência falhou → tela de segurança no ar` (papel redeMinas: `Rede Minas falhou`) |
| `liveFalhou:<input>` | ocorrência `liveFalhou` | `<hora> — vMix não colocou <input> no ar` |
| `gravacao` | ocorrência `gravacaoFalhou` | `<hora> — gravação não respondeu` |
| `resumo:<data>` | `agora >=` fim da última janela | `<hora> — fim da grade de <dd/mm>: <n> itens, <k> ok, <n−k> com ocorrência` (ok = `ok`, `limite`, `encerrada`) |

Lives com `limite`/`cortadoPorFixo` não geram aviso (é o fim normal).

- [ ] **Passo 1: escrever os testes que falham**

```ts
const I = live('I', 'SRT-1', '13:30', '14:30');
it('sem sinal: avisa aos 2 min, uma vez só, com texto exato', () => {
  const g = grade([I]); const a = new Avisador(g, T); const l = linhaDoTempo(g, [], T);
  expect(a.avaliar(l, [], h('13:31:59'), [])).toEqual([]);
  expect(a.avaliar(l, [], h('13:32'), [])).toEqual([{ chave: 'semSinal:I', em: h('13:32'),
    texto: '13h32 — live I sem sinal há 2 min → contingência no ar até 14h30 (Rede Minas)' }]);
  expect(a.avaliar(l, [], h('13:32:01'), [])).toEqual([]);
});
it('queda, volta e encerramento', () => {
  // live L 10:00–11:00; sinais: true 09:59, false 10:30, true 10:30:40, false 10:40
  // avaliar 10:30:03 → chave `caiu:L:${h('10:30:03')}`; 10:30:40 → `voltou:L:${h('10:30:40')}`;
  // 10:40:03 → `caiu:L:${h('10:40:03')}`; 10:41:00 → 'encerrada:L' com texto
  // '10h41 — live L encerrou antes do limite → Rede Minas no ar'   (L é o último item: R6)
});
it('arquivo falhou', ...)   // grade [gravado B 30 fixo 07:00, gravado C 70 fixo 08:00, gravado D 40 fixo 09:30], fato falha C item 07:58
  // avaliar 07:58 → texto '07h58 — arquivo de C falhou → contingência no ar até 09h30 (D)'
it('cortado e pulado', ...)  // chaves 'cortado:B' às 11:00 e 'pulado:B' na grade da Tarefa 2
it('ocorrências viram avisos', ...)  // gcFalhou, fonteFixaFalhou, gravacaoFalhou → chaves e textos da tabela
it('resumo no fim da grade', ...)    // grade([gravado('A', 30, '10:00'), gravado('B', 30, '10:30', ...)]) com B falhado
  // às 11:00 → '11h00 — fim da grade de 29/11: 2 itens, 1 ok, 1 com ocorrência'
```

- [ ] **Passo 2: rodar** `npx jest src/motor/avisador` → FALHA.
- [ ] **Passo 3: implementar `hora.ts` (via `Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })`) e o `Avisador`.**
- [ ] **Passo 4: rodar** → PASSA (6).
- [ ] **Passo 5: commit** — `git commit -m "feat(motor): avisador com situações, textos e sem repetição"`

### Tarefa 8: Motor, registro e fim de semana simulado

**Arquivos:**
- Criar: `api/src/motor/registro.ts`
- Criar: `api/src/motor/motor.ts`, `api/src/motor/motor.spec.ts`
- Criar: `api/src/motor/testes/simulador.ts`
- Modificar: `api/src/motor/testes/portas-falsas.ts` (acrescenta `AvisosFalsos`)
- Criar: `api/src/motor/simulacao.spec.ts`
- Criar: `api/src/motor/index.ts` (reexporta a API pública do motor)

**Interfaces:**
- Consome: tudo das Tarefas 1–7.
- Produz:
  - `registro.ts`: `export interface LinhaRegistro { itemId: string; nome: string; previstoInicio: Instante; previstoFim: Instante; realInicio: Instante; realFim: Instante; desfecho: Desfecho }` e `export function registro(grade: GradeDoDia, linha: Linha, nominal: Linha, agora: Instante): LinhaRegistro[]` — janelas com `fim <= agora`, na ordem da grade; previsto vem da janela de mesmo `itemId` no `nominal`.
  - `motor.ts`:

```ts
export interface PortaAvisos { enviar(aviso: Aviso): Promise<void> }
export interface PortasMotor extends Portas { avisos: PortaAvisos }
export class Motor {
  constructor(grade: GradeDoDia, portas: PortasMotor, tempos?: Tempos); // lança Error('grade inválida: <tipos>') se validarGrade não vier vazio
  observarSinal(input: string, presente: boolean, em: Instante): void;   // só registra fato se mudou em relação ao último do input
  tick(agora: Instante): Promise<void>;
  assumirManual(): void;
  retomar(): void;
  linha(): Linha;
  registro(agora: Instante): LinhaRegistro[];
}
```

  `tick`: se um tick anterior ainda está rodando, retorna sem fazer nada. Senão: usa a linha em
  cache (recalcula só quando há fato novo), `estadoDesejado`, `executor.aplicar`; acrescenta os
  fatos devolvidos (invalidando o cache); `avisador.avaliar` com a **linha recalculada** (assim o
  aviso de falha já descreve a contingência) e as ocorrências; `avisos.enviar`
  de cada aviso, com erro ignorado (a fila fica no adaptador, Plano 2).
  - `testes/simulador.ts`: `simular(opts: { motor: Motor; relogios: { agora: Instante }[]; de: Instante; ate: Instante; passoMs: number; sinais: Array<[input: string, presente: boolean, hora: string]> }): Promise<void>` — anda de `de` a `ate` em `passoMs`; antes de cada tick, atualiza `agora` das portas falsas e aplica os sinais com hora `<= t` ainda não aplicados (`observarSinal` com o instante do roteiro).
  - `AvisosFalsos implements PortaAvisos` em `testes/portas-falsas.ts`, com `avisos: Aviso[]`.

- [ ] **Passo 1: escrever os testes do motor que falham**

```ts
it('grade inválida não constrói', () => expect(() => new Motor(grade([gravado('A', 30)]), portas())).toThrow('grade inválida: primeiroNaoFixo'));
it('observarSinal ignora repetição', ...)  // true, true, false → linha() reflete 2 fatos
it('ticks não se sobrepõem (foco de revisão 5)', async () => {
  // vmix.atraso(500); grade A às 10:00; p1 = motor.tick(h('10:00')); p2 = motor.tick(h('10:00') + 250)
  // await ambos → só uma chamada 'noAr'
});
```

- [ ] **Passo 2: escrever a simulação do fim de semana** (`simulacao.spec.ts`, `jest.setTimeout(60_000)`, `passoMs: 250`)

**Sábado** (`data '2026-11-28'`, de 05:55 a 11:35):
`A` gravado 50 min fixo 06:00 · `B` 30 min em seguida · `C` 70 min fixo 08:00 (`vmix.falharCarregar('C:/videos/C.mp4')`) · `D` 40 min fixo 09:30 `gravar` · `E` 60 min em seguida · `F` 30 min fixo 11:00.

```ts
expect(vmix.chamadas.filter(c => c.includes(' noAr '))).toEqual([
  '06:00:00 noAr carregado:A:item corte pos:0', '06:50:00 noAr carregado:B:item corte pos:0',
  '07:20:00 noAr fixo:contingencia corte pos:0', '09:30:00 noAr carregado:D:item corte pos:0',
  '10:10:00 noAr carregado:E:item corte pos:0', '11:00:00 noAr carregado:F:item corte pos:0',
  '11:30:00 noAr fixo:redeMinas corte pos:0' ]);
expect(vmix.chamadas.filter(c => c.includes('gravacao'))).toEqual(['09:30:00 gravacao iniciar', '10:10:00 gravacao parar']);
expect(motor.registro(h('2026-11-28 11:35')).map(r => `${r.itemId} ${hms(r.realInicio)}-${hms(r.realFim)} ${r.desfecho}`)).toEqual([
  'A 06:00:00-06:50:00 ok', 'B 06:50:00-07:20:00 ok', 'C 08:00:00-08:00:00 falhou',
  'D 09:30:00-10:10:00 ok', 'E 10:10:00-11:00:00 cortadoPorFixo', 'F 11:00:00-11:30:00 ok' ]);
expect(avisos.avisos.map(a => a.texto)).toEqual([
  '07h58 — arquivo de C falhou → contingência no ar até 09h30 (D)',
  '11h00 — E foi cortado pelo horário fixo → F no ar',
  '11h30 — fim da grade de 28/11: 6 itens, 4 ok, 2 com ocorrência' ]);
```

**Domingo** (`data '2026-11-29'`, de 09:55 a 14:35):
`L1` live SRT-1 fixo 10:00 limite 11:00 `gravar` · `L2` live SRT-2 fixo 11:00 limite 12:00 reserva `RB` 40 min · `G` (Tarefa 5, com gc1/gc2) · `H` 30 min em seguida · `I` live SRT-1 fixo 13:30 limite 14:30.
Sinais: `['SRT-1', true, '09:59']`, `['SRT-1', false, '10:48']`, `['SRT-2', true, '11:20']`, `['SRT-2', false, '12:10']`.

```ts
expect(vmix.chamadas.filter(c => c.includes(' noAr '))).toEqual([
  '10:00:00 noAr srt:SRT-1 corte pos:0', '10:48:03 noAr fixo:contingencia corte pos:0',
  '11:05:00 noAr carregado:L2:reserva corte pos:0', '11:20:00 noAr srt:SRT-2 corte pos:0',
  '12:00:00 noAr carregado:G:item corte pos:0', '12:45:00 noAr carregado:H:item corte pos:0',
  '13:15:00 noAr fixo:contingencia corte pos:0', '14:30:00 noAr fixo:redeMinas corte pos:0' ]);
expect(vmix.chamadas.filter(c => c.includes('gravacao'))).toEqual(['10:00:00 gravacao iniciar', '10:49:00 gravacao parar']);
expect(vmix.chamadas).toContain('11:03:00 carregar L2:reserva C:/videos/RB.mp4');
expect(vmix.chamadas).toContain('11:20:00 descarregar L2:reserva');
expect(gc.chamadas).toEqual(['12:00:05 gc entrar gc1', '12:00:13 gc sair gc1', '12:43:00 gc entrar gc2', '12:43:10 gc sair gc2']);
expect(motor.registro(h('14:35')).map(r => `${r.itemId} ${hms(r.realInicio)}-${hms(r.realFim)} ${r.desfecho}`)).toEqual([
  'L1 10:00:00-10:49:00 encerrada', 'L2 11:00:00-12:00:00 limite', 'G 12:00:00-12:45:00 ok',
  'H 12:45:00-13:15:00 ok', 'I 13:30:00-14:30:00 semSinal' ]);
expect(avisos.avisos.map(a => a.chave)).toEqual([
  `caiu:L1:${h('10:48:03')}`, 'encerrada:L1', 'semSinal:L2', 'reserva:L2', 'semSinal:I', 'resumo:2026-11-29' ]);
```

(Nesta grade, `G` começa às 12:00 — não há queda de SRT-2 no ar depois das 12:00, porque `L2`
já saiu no limite.)

- [ ] **Passo 3: rodar** `npx jest src/motor/motor src/motor/simulacao` → FALHA.
- [ ] **Passo 4: implementar `registro`, `Motor`, `simulador`, `AvisosFalsos` e `index.ts`.**
- [ ] **Passo 5: rodar** `npx jest src/motor/motor src/motor/simulacao` → PASSA.
- [ ] **Passo 6: rodar a suíte inteira** `cd api && npx jest` → tudo PASSA (Tarefas 1–8).
- [ ] **Passo 7: commit** — `git commit -m "feat(motor): motor, registro e simulação de um fim de semana"`
