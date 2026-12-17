# Avisos pelo NTV Avisos — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** os avisos do playout que pedem atenção saem como relatos para o NTV Avisos, o serviço manda sinal de vida
enquanto está saudável, e o Telegram e o sinal antigo saem inteiros.

**Architecture:** cada `Aviso` ganha um `tipo`; um adaptador novo (`CentralDeAvisos`) traduz o `tipo` por uma tabela
única em gravidade, título e agrupamento e chama o cliente copiado do NTV Avisos sem esperar. O runtime liga e para o
sinal do cliente conforme a saúde do motor e relata as falhas que hoje só vão ao log. O ambiente do serviço no Windows
(NSSM) recebe as variáveis por um script novo, `deploy\avisos.bat`.

**Tech Stack:** NestJS 11, TypeScript (tsc, `strict`), Jest + ts-jest (api), React + Vitest (web), Windows PowerShell 5.1
e NSSM (deploy). Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-17-avisos-ntv-design.md`. Leia o desenho antes de cada tarefa: as tabelas de
`tipo` (títulos, gravidades, agrupamentos) estão lá e valem ao pé da letra.

## Global Constraints

- Trabalho na branch `feat/avisos-ntv`, no worktree `.worktrees/feat-avisos-ntv`. Nunca commitar no `main`, nunca dar push.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Nunca ler nem commitar `api/playout.config.json`.
- `api/src/motor` é puro: sem E/S, sem relógio do sistema. O `tipo` é só um rótulo.
- Textos para o operador em português; horas pelo `hora()` do motor ("10h47").
- Relato nunca com `await` no caminho crítico: `void cliente.relatarErro(...)`. `enviar` resolve na hora e nunca rejeita.
- Nenhum `process.on(...)` novo.
- Título estável: exatamente os títulos do desenho; nada que varie (nome, hora, número, arquivo) no título.
- Uma falha que se repete gera um relato por sequência (de novo só depois de uma volta), nunca um por ocorrência.
- Nunca chave, senha ou token em `detalhe`, `contexto`, log, tela ou linha de comando. Só `main.ts` lê o ambiente:
  `AVISOS_URL`, `AVISOS_CHAVE`, `AVISOS_AMBIENTE` (padrão `producao`) e `HTTPS_PROXY` (só para a lista de segredos).
- As chaves dos avisos (`semSinal:<item>`, `vmix:<tipo>:<desde>`, ...) não mudam.
- Monitor da central: `servico`, intervalo `60_000` ms.
- O cliente `api/src/adaptadores/avisos-ntv.ts` é cópia byte a byte de
  `/Users/matheusfaria/dev/ntv/notifications-ntv/clientes/node/avisos-ntv.ts`; nunca é editado. O repositório
  `notifications-ntv` não é alterado.
- `deploy/*.ps1`: UTF-8 com BOM, só sintaxe do 5.1, `$ErrorActionPreference = 'Stop'` e saída em UTF-8; `deploy/*.bat` em ASCII.
- Comandos: na pasta `api`, `npx jest <arquivo>` e `npm test`; `npx tsc --noEmit -p tsconfig.json`. Na pasta `web`,
  `npx vitest run <arquivo>` e `npm run build`.

## Review Focus

1. **Central inalcançável no meio da grade** (sem internet, proxy que pendura a conexão): nenhum `enviar` atrasa, e uma
   rajada de avisos resolve toda na hora. Teste na Tarefa 3.
2. **Variáveis incompletas ou sujas** (`AVISOS_CHAVE` sem `AVISOS_URL`, `AVISOS_AMBIENTE=""`, URL com barra no fim): a
   central fica desligada sem erro, ou o ambiente vale `producao`; o serviço sobe sempre. Testes na Tarefa 3.
3. **Uma rota quebrada que a tela consulta a cada 5 s**: um relato `erroNoServico` a cada 10 min por agrupamento, não
   12 por minuto. Teste na Tarefa 6.
4. **Um 500 cuja mensagem ou pilha traz a chave ou o proxy**: o `detalhe` sai com `***`. Teste na Tarefa 6.
5. **A configuração instalada com `telegram` preenchido** (token de verdade) ou malformado: o serviço sobe, ignora o
   campo, e nenhuma linha repete o valor. Teste na Tarefa 5.

## Decisões deste plano (do controlador, a partir do desenho)

- `Aviso` ganha `tipo` (obrigatório) e `item?` (o id do item, só nos avisos de live): o agrupamento por item usa o campo,
  não a chave.
- A data da grade chega ao adaptador como segundo argumento de `PortaAvisos.enviar(aviso, data)`.
- O "Playout travado" vira dois tipos na tabela: `playoutTravado` (critico, com motor) e `playoutTravadoSemGrade`
  (erro, sem motor), com o mesmo título; a central escala entre os dois.
- `erroNoServico`: o mesmo agrupamento relata no máximo uma vez a cada 10 min (`600_000` ms). Assim o grupo da central
  fica aberto enquanto a rota falha, sem um relato por pedido.
- Sem `AVISOS_URL` ou `AVISOS_CHAVE`, o adaptador não cria o cliente e escreve uma linha no log; o estado é `desligada`.

## Mapa dos arquivos

| Arquivo | Papel |
|---|---|
| `api/src/motor/avisador.ts` | `TipoAviso`; `Aviso.tipo`, `Aviso.item`; cada candidato com o seu tipo |
| `api/src/motor/motor.ts` | `PortaAvisos.enviar(aviso, data)` |
| `api/src/runtime/vigia-do-vmix.ts` | o `tipo` de cada aviso do vigia |
| `api/src/conferencia/agenda.service.ts` | `gradeNaoArmada`; a semanal num aviso só |
| `api/src/conferencia/conferencia.service.ts`, `conferencia.ts` | tipo da conferência; passo 7 "central de avisos"; estado para a tela |
| `api/src/adaptadores/avisos-ntv.ts` | **novo**, cópia do cliente |
| `api/src/adaptadores/central-de-avisos.ts` | **novo**: tabela, relatos, falhas, sinal, estado |
| `api/src/adaptadores/testes/central-falsa.ts` | **novo**: a central de mentira dos testes |
| `api/src/runtime/runtime.ts` | saúde → sinal a cada 5 s; travado; falhas em sequência; reinício na grade |
| `api/src/runtime/montagem.ts`, `servico/dependencias.ts`, `servico/app.ts`, `main.ts` | a central no lugar do Telegram |
| `api/src/versao.ts` | **novo**: a versão do `package.json` (o `/api/saude` e o `contexto`) |
| `api/src/runtime/config.ts`, `instalacao/criar-config.ts`, `instalacao/conferir-config.ts` | campos obsoletos |
| `api/src/servico/erros.ts`, `no-ar/playout.service.ts` | `erroNoServico`, `registroSemGravar` |
| `api/src/adaptadores/telegram.ts`, `sinal-de-vida.ts` (e specs) | **apagados** |
| `web/src/...` | ponto "Avisos" e linha "Central de avisos" |
| `deploy/avisos.ps1`, `deploy/avisos.bat` | **novos** |
| `deploy/comum.ps1`, `setup.ps1`, `atualizar.ps1`, `conferir.ps1`, `reiniciar.ps1`, `README.md` | ambiente do serviço e textos |
| `api/src/instalacao/proxy-do-node.spec.ts` | **novo**: o `fetch` segue o proxy com as variáveis do `avisos.bat` |

---

### Task 1: Cada aviso com o seu tipo

**Files:**
- Modify: `api/src/motor/avisador.ts`, `api/src/motor/motor.ts:24` (`PortaAvisos`) e `:276` (`enviar`)
- Modify: `api/src/runtime/vigia-do-vmix.ts` (`avisar`, `enviarAviso` e os pontos de chamada: `:270`, `:283`, `:343`,
  `:403`, `:425`, `:458`, `:488`, `:549-559`)
- Modify: `api/src/runtime/runtime.ts` (`portasDeAvisos`, `avisarPeloVigia`)
- Modify: `api/src/conferencia/agenda.service.ts:178` (`avisarNaoArmada`), `conferencia/conferencia.service.ts:177` (`avisar`)
- Test: `api/src/motor/avisador.spec.ts`, `motor/motor.spec.ts`, `runtime/vigia-do-vmix.spec.ts`,
  `runtime/runtime.spec.ts`, `conferencia/agenda.spec.ts`, `conferencia/conferencia.spec.ts`, `runtime/ensaio.spec.ts`

**Interfaces:**
- Produces (em `motor/avisador.ts`, exportado pelo `motor/index.ts`):

```ts
export type TipoAviso =
  | 'semSinal' | 'reserva' | 'caiu' | 'instavel' | 'chegou' | 'voltou'
  | 'liveFalhou' | 'liveFalhouNadaNoAr' | 'fonteFixa' | 'fonteFixaNadaNoAr'
  | 'falhou' | 'gravacao' | 'gcPreso' | 'pulado' | 'gc' | 'cortado' | 'encerrada' | 'resumo'
  | 'vmixFora' | 'vmixNaoReabriu' | 'vmixSemLogin' | 'vmixManual' | 'vmixVoltou' | 'vmixAbriu'
  | 'vmixSemSdi' | 'vmixSdiLigada'
  | 'gradeNaoArmada' | 'conferenciaAntes' | 'conferenciaSemanal' | 'conferenciaOk';

export interface Aviso {
  chave: string;
  texto: string;
  em: Instante;
  tipo: TipoAviso;
  /** O id do item, só nos avisos de live (semSinal, reserva, caiu, instavel, chegou, voltou). */
  item?: string;
}
```

- Produces (em `motor/motor.ts`): `PortaAvisos.enviar(aviso: Aviso, data: string): Promise<void>`. O motor passa
  `this.grade.data`; o runtime repassa a `data` do motor (`portasDeAvisos`) e a do vigia (`avisarPeloVigia`); a agenda
  passa `tarefa.data`; a conferência, a `data` conferida.

- [ ] **Step 1: Escrever os testes que falham**

Em `avisador.spec.ts`, os `toEqual` com objetos de aviso ganham `tipo` (e `item` nas lives). Novos:

```ts
it('cada aviso leva o tipo; os de live levam o item', () => {
  // o mesmo cenário do teste de semSinal às 13:32
  expect(a.avaliar(l, [], h('13:32'), [])).toEqual([
    { chave: 'semSinal:I', tipo: 'semSinal', item: 'I', em: h('13:32'),
      texto: '13h32 — live I sem sinal há 2 min → contingência no ar até 14h30 (Rede Minas)' },
  ]);
});
it('liveFalhou com nada no ar é liveFalhouNadaNoAr; com reserva, contingência ou tela, liveFalhou', ...);
it('fonteFixa sem a tela de segurança (telaNoAr false) é fonteFixaNadaNoAr; com ela, fonteFixa', ...);
it('encerrada, resumo, falhou, cortado, pulado, gc, gcPreso e gravacao levam o tipo e não levam item', ...);
```

Em `motor.spec.ts`: `it('a porta de avisos recebe a data da grade como segundo argumento')` — o falso grava
`(aviso, data)` e `expect(data).toBe(grade.data)`.

Em `vigia-do-vmix.spec.ts`, um `it.each` pela tabela, cada caso montado com o cenário que já existe para aquele aviso:

| aviso do vigia | `tipo` esperado |
|---|---|
| `inicio` | `vmixFora` |
| `naoReabriu` | `vmixNaoReabriu` |
| `login` | `vmixSemLogin` |
| `manual` | `vmixManual` |
| `voltouAResponder` | `vmixVoltou` |
| `voltou` / `reabertoFora` / `abriu`, SDI religada, a falta já mandou aviso | `vmixVoltou` |
| `reabertoFora` / `abriu`, SDI religada, nenhum aviso antes na falta | `vmixAbriu` |
| `voltou` / `reabertoFora` / `abriu`, SDI não religou | `vmixSemSdi` |
| `saidaExterna`, ligou | `vmixSdiLigada` |
| `saidaExterna`, não ligou | `vmixSemSdi` |

Em `runtime.spec.ts`: `it('o aviso do vigia chega à porta com a data da grade')`.
Em `agenda.spec.ts`: o aviso da grade não armada tem `tipo: 'gradeNaoArmada'` e a porta recebe `tarefa.data`.
Em `conferencia.spec.ts` (`:1048`, `:1063`): `toHaveBeenCalledWith({ chave, texto, em, tipo: 'conferenciaAntes' }, SABADO)`
com problemas; `tipo: 'conferenciaOk'` sem problema.

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/motor src/runtime/vigia-do-vmix.spec.ts src/runtime/runtime.spec.ts src/conferencia`
Expected: FAIL (falta `tipo`; `enviar` chamado com um argumento).

- [ ] **Step 3: Implementar**

- `avisador.ts`: `Candidato` ganha `tipo: TipoAviso` e `item?: string`; `avaliar` copia os dois para o `Aviso` (sem
  `item: undefined` quando não há: o `toEqual` dos testes não liga, mas o registro grava o objeto). `liveFalhou`:
  `o.noAr === 'nada'` → `liveFalhouNadaNoAr`. `fonteFixaFalhou`: `!o.telaNoAr` → `fonteFixaNadaNoAr`.
- `vigia-do-vmix.ts`: `enviarAviso(agora, ctx, tipo, desde, texto, central: TipoAviso)` e `avisar(..., texto, central)`;
  cada chamada passa o `tipo` da tabela acima. Em `sucesso`, calcule o tipo **antes** do `avisar` (que acrescenta à
  `falta.avisos`): `!sdiReligada ? 'vmixSemSdi' : falta.avisos.size > 0 ? 'vmixVoltou' : 'vmixAbriu'`. O
  `TipoDeAviso` interno e a chave `vmix:<tipo>:<desde>` não mudam.
- `runtime.ts`: o `enviar` embrulhado em `portasDeAvisos` recebe `(aviso, data)` e repassa os dois;
  `avisarPeloVigia(data, aviso)` chama `enviar(aviso, data)`.
- `agenda.service.ts`: `{ chave, texto, em: agora, tipo: 'gradeNaoArmada' }`, `tarefa.data`.
- `conferencia.service.ts` (`avisar`): `tipo: resultado.problemas.length > 0 ? 'conferenciaAntes' : 'conferenciaOk'`,
  `data`. (A semanal passa a outro caminho na Tarefa 2.)
- `ensaio.spec.ts`: as chamadas diretas a `ensaio.avisos.enviar` ganham `tipo` e a data.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx tsc --noEmit -p tsconfig.json && npm test`
Expected: sem erro de tipo; todos os testes passam.

- [ ] **Step 5: Commit**

```bash
git add api/src
git commit -m "feat(avisos): cada aviso com o seu tipo, e a data da grade na porta de avisos"
```

---

### Task 2: A conferência semanal num aviso só

**Files:**
- Modify: `api/src/conferencia/agenda.service.ts:159-176` (`executar`, `conferir`)
- Test: `api/src/conferencia/agenda.spec.ts`

**Interfaces:**
- Consumes: `ConferenciaService.conferir(data, { avisar: false }): Promise<ResultadoConferencia>` (grava o evento
  `conferencia` da data, não avisa); `textoDaConferencia(resultado)` de `conferencia/textos.ts`; `TipoAviso`.

- [ ] **Step 1: Escrever os testes que falham**

```ts
it('a semanal confere cada data e manda um aviso só, com o texto das datas com problema', async () => {
  // sábado com um arquivo que falta, domingo sem problema
  expect(enviados).toHaveLength(1);
  expect(enviados[0].aviso).toMatchObject({ tipo: 'conferenciaSemanal', chave: `conferencia:semanal:${agora}`, em: agora });
  expect(enviados[0].aviso.texto).toContain(/* texto do sábado */);
  expect(enviados[0].aviso.texto).not.toContain(/* texto do domingo */);
  expect(enviados[0].data).toBe(dataDe(tarefa.em));
});
it('sem problema em nenhuma data, um aviso conferenciaOk com o texto de todas', ...);
it('cada data ainda grava o seu evento conferencia', ...);
it('a data cuja conferência lança vai ao log e as outras seguem no aviso', ...);
it('a semanal sem nenhuma data não manda aviso', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/conferencia/agenda.spec.ts`
Expected: FAIL (hoje sai um aviso por data).

- [ ] **Step 3: Implementar `avisarSemanal(tarefa, agora): Promise<void>` em `agenda.service.ts`**

Para cada `tarefa.datas`, `conferir(data, { avisar: false })`; a que lança vai ao log como hoje e fica de fora. Com
alguma com problema: `tipo: 'conferenciaSemanal'`, `texto` = os `textoDaConferencia` das datas com problema, na ordem,
separados por `\n\n`; sem nenhuma: `tipo: 'conferenciaOk'`, os textos de todas. `enviar` com `dataDe(tarefa.em)`; o erro
do `enviar` vai ao log como no `avisarNaoArmada`. A tarefa `antes` não muda.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest src/conferencia`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/conferencia
git commit -m "feat(agenda): a conferência semanal manda um aviso só, com as datas que têm problema"
```

---

### Task 3: O cliente e o adaptador da central

**Files:**
- Create: `api/src/adaptadores/avisos-ntv.ts` (cópia)
- Create: `api/src/adaptadores/central-de-avisos.ts`
- Create: `api/src/adaptadores/testes/central-falsa.ts`
- Test: `api/src/adaptadores/central-de-avisos.spec.ts`

**Interfaces:**
- Consumes: `Aviso`, `TipoAviso`, `PortaAvisos`, `Instante`, `hora` (motor); `Registrador`, `escreverNoLog`;
  `criarAvisosNtv`, `AvisosNtv`, `RelatoDeErro` (cliente); `ServidorHttpFalso` (testes).
- Produces (em `central-de-avisos.ts`):

```ts
export const MONITOR_DO_SERVICO = 'servico';
export const INTERVALO_DO_SINAL_MS = 60_000;

export type TipoFalha =
  | 'playoutTravado' | 'playoutTravadoSemGrade' | 'vigiaComFalha' | 'detectorComFalha'
  | 'registroSemGravar' | 'reinicioNaGrade' | 'erroNoServico';

export interface Falha {
  tipo: TipoFalha;
  /** Em português; vai no `detalhe`. Nunca segredo. */
  detalhe: string;
  /** A data da grade, quando há uma. */
  data?: string;
  /** Só `erroNoServico`: `<nome do erro>:<método> <rota>`. */
  agrupamento?: string;
  /** Só `erroNoServico`: `{ metodo, rota, status }`. */
  contexto?: Record<string, string | number>;
}

export type EstadoDaCentral =
  | { situacao: 'desligada' }
  | { situacao: 'aguardando' }
  | { situacao: 'respondendo' }
  | { situacao: 'chaveRecusada' }
  | { situacao: 'monitorNaoCadastrado' }
  | { situacao: 'semResposta'; desde: Instante };

export interface OpcoesDaCentral { url?: string; chave?: string; ambiente?: string }

export interface CentralDoServico {
  readonly ligada: boolean;
  /** `producao` sem `AVISOS_AMBIENTE` (ou com ela em branco). */
  readonly ambiente: string;
  estado(): EstadoDaCentral;
  relatarFalha(falha: Falha): void;
  /** Liga o sinal de vida se `saudavel` e parado; para se doente e ligado. Nunca lança. */
  manterSinal(saudavel: boolean): void;
  /** Para o sinal e o reenvio do cliente. Pode ser chamado mais de uma vez. */
  encerrar(): void;
}

export class CentralDeAvisos implements PortaAvisos, CentralDoServico {
  constructor(opcoes: OpcoesDaCentral & {
    maquina: string; versao: string; log: Registrador;
    buscar?: typeof fetch; relogio?: () => Instante;
  });
  enviar(aviso: Aviso, data: string): Promise<void>;
}
```

- Produces (em `testes/central-falsa.ts`): `class CentralFalsa implements PortaAvisos, CentralDoServico` com
  `ligada = false`, `ambiente = 'producao'`, `situacao: EstadoDaCentral = { situacao: 'desligada' }`,
  `readonly avisos: { aviso: Aviso; data: string }[]`, `readonly falhas: Falha[]`, `readonly sinal: boolean[]` (cada
  `manterSinal`), `encerrada = false`; `estado()` devolve `situacao`.

- [ ] **Step 1: Copiar o cliente**

```bash
cp /Users/matheusfaria/dev/ntv/notifications-ntv/clientes/node/avisos-ntv.ts api/src/adaptadores/avisos-ntv.ts
cmp /Users/matheusfaria/dev/ntv/notifications-ntv/clientes/node/avisos-ntv.ts api/src/adaptadores/avisos-ntv.ts
```

Expected: `cmp` sem saída.

- [ ] **Step 2: Escrever os testes que falham**

Contra o `ServidorHttpFalso` (`url: await servidor.iniciar()`), `chave: 'ntv_teste'`, `maquina: 'PC-AR'`,
`versao: '1.2.3'`, um registrador de teste e `relogio` fixo. Espere os pedidos com um `aguardarPedidos(n)` local (poll
curto), nunca com `await` no `enviar`.

```ts
it('um aviso que sai: um POST /v1/eventos com gravidade, título, agrupamento, detalhe, contexto e o Bearer', async () => {
  await central.enviar({ chave: 'caiu:I:5', tipo: 'caiu', item: 'I', em: 5, texto: '10h47 — live Missa caiu → ...' }, '2026-12-19');
  const [p] = await aguardarPedidos(1);
  expect(p.caminho).toBe('/v1/eventos');
  expect(p.cabecalhos.authorization).toBe('Bearer ntv_teste');
  expect(JSON.parse(p.corpo)).toMatchObject({
    gravidade: 'erro', titulo: 'Live caiu', agrupamento: 'live-caiu:I',
    detalhe: '10h47 — live Missa caiu → ...',
    contexto: { chave: 'caiu:I:5', data: '2026-12-19', maquina: 'PC-AR', versao: '1.2.3' },
  });
  expect(p.corpo).not.toContain('ntv_teste');
});
it.each(['encerrada', 'resumo', 'vmixAbriu', 'vmixSdiLigada', 'conferenciaOk'])('%s não sai: nenhum pedido', ...);
it('todo aviso, saia ou não, escreve "Aviso: <texto>" no log (info)', ...);
it('cada tipo da tabela tem título sem dígito e gravidade aviso, erro ou critico', ...);
it('liveFalhou e liveFalhouNadaNoAr dividem o agrupamento live-falhou; fonteFixa e fonteFixaNadaNoAr, fonte-fixa', ...);
it('relatarFalha: título e gravidade da tabela; o erroNoServico usa o agrupamento e o contexto da falha', ...);
it('com a central que não responde (atrasoMs 10 000), 50 enviar resolvem antes do próximo setImmediate', async () => {
  servidor.atrasoMs = 10_000;
  const todos = Promise.all(Array.from({ length: 50 }, (_, i) => central.enviar(avisoDeErro(i), DATA)));
  await expect(Promise.race([todos.then(() => 'ok'), new Promise((r) => setImmediate(() => r('preso')))])).resolves.toBe('ok');
});
it('porta fechada: nada lança, e o estado vira semResposta com a hora', ...);
it('manterSinal(true) duas vezes: um POST /v1/sinais/servico só; false para; true de novo manda na hora', ...);
it('estado: aguardando → respondendo (2xx); 401 ou 403 → chaveRecusada; 404 num sinal → monitorNaoCadastrado até um sinal 2xx', ...);
it('sem url, ou sem chave: desligada, nenhum pedido, uma linha no log, e enviar ainda escreve o Aviso:', ...);
it('ambiente vazio ou só espaços vale producao; teste vai no corpo como teste', ...);
it('a url com barra no fim não vira barra dupla', ...);
it('encerrar para o sinal e pode ser chamado duas vezes', ...);
```

- [ ] **Step 3: Rodar e ver falhar**

Run: `cd api && npx jest src/adaptadores/central-de-avisos.spec.ts`
Expected: FAIL (módulo não existe).

- [ ] **Step 4: Implementar `central-de-avisos.ts` e `testes/central-falsa.ts`**

- A tabela: `const DOS_AVISOS: Record<TipoAviso, Linha | null>` e `const DAS_FALHAS: Record<TipoFalha, Linha>`, com
  `interface Linha { gravidade: 'aviso' | 'erro' | 'critico'; titulo: string; agrupamento?: string | ((aviso: Aviso) => string) }`.
  Títulos, gravidades e agrupamentos copiados das tabelas do desenho; `null` = "não sai". Os seis de live usam
  `live-sem-sinal:`, `live-reserva:`, `live-caiu:`, `live-instavel:`, `live-chegou:`, `live-voltou:` + `aviso.item`
  (sem `item`, vale o título). `playoutTravado`: critico; `playoutTravadoSemGrade`: erro; os dois "Playout travado".
- Cliente: só com `url` e `chave` (depois de `trim`) não vazias; senão, uma linha `info`
  `Central de avisos desligada: sem AVISOS_URL ou AVISOS_CHAVE; os avisos ficam só no log` e nenhum cliente.
  `logar: (m) => escreverNoLog(log, 'erro', \`Central de avisos: ${m}\`)`.
- `enviar`: `escreverNoLog(log, 'info', \`Aviso: ${aviso.texto}\`)`; com linha e cliente,
  `void cliente.relatarErro(relato)`; devolve `Promise.resolve()`. Nada lança (um `try` em volta de tudo).
- `relatarFalha`: o mesmo caminho, sem a linha `Aviso:`; `contexto = { data?, maquina, versao, ...falha.contexto }`.
- O `buscar` que vai ao cliente embrulha `opcoes.buscar ?? fetch` e guarda o desfecho:

```
estado():
  sem cliente                       → desligada
  nenhum pedido terminou            → aguardando
  último pedido 401 ou 403          → chaveRecusada
  último pedido falhou (rejeitou, 408, 429, 5xx) → semResposta { desde: o primeiro da sequência de falhas }
  último sinal foi 404              → monitorNaoCadastrado (vale até um sinal 2xx)
  senão                             → respondendo
```

  O embrulho só olha `status` e a URL (`/v1/sinais/` = sinal); nunca lê o corpo (o cliente lê) e devolve a mesma
  resposta, ou relança o mesmo erro.
- `manterSinal`: guarda a função de parar que `iniciarSinalDeVida(MONITOR_DO_SERVICO, INTERVALO_DO_SINAL_MS)` devolve.
- `ambiente = opcoes.ambiente?.trim() || 'producao'`; vai ao cliente como `ambiente`.

- [ ] **Step 5: Rodar e ver passar**

Run: `cd api && npx jest src/adaptadores/central-de-avisos.spec.ts && npx tsc --noEmit -p tsconfig.json`
Expected: PASS; o cliente copiado compila com o `tsconfig` do `api`.

- [ ] **Step 6: Commit**

```bash
git add api/src/adaptadores
git commit -m "feat(avisos): o cliente do NTV Avisos e o adaptador da central, com a tabela dos tipos"
```

---

### Task 4: O runtime cuida do sinal e relata as falhas

**Files:**
- Modify: `api/src/runtime/runtime.ts` (`DependenciasRuntime:66-90`, `SequenciaDeFalhas:93`, constantes `:20-31`,
  `pulsar:483`, `iniciar:540`, `criarMotor:567`, as sequências `:256-300`)
- Modify: `api/src/runtime/montagem.ts` (passa `central: null` ao `Runtime` por enquanto; a Tarefa 5 liga)
- Modify: `api/src/servico/testes/runtime-de-teste.ts:80`
- Test: `api/src/runtime/runtime.spec.ts`

**Interfaces:**
- Consumes: `Falha` (Tarefa 3), `CentralFalsa` (testes).
- Produces:
  - `DependenciasRuntime.central?: CentralDoRuntime | null`, no lugar de `sinalDeVida`, com
    `export interface CentralDoRuntime { manterSinal(saudavel: boolean): void; relatarFalha(falha: Falha): void }`.
  - `Runtime.cuidarDoSinal(agora: Instante): void`, no lugar de `pulsar`.
  - Constantes: `INTERVALO_SAUDE_MS = 5_000` (no lugar de `INTERVALO_PULSO_MS`), `CICLO_RECENTE_MS = 10_000` (fica),
    `TRAVADO_APOS_MS = 60_000`.

- [ ] **Step 1: Escrever os testes que falham**

O `montar` do `runtime.spec.ts` troca o `SinalDeVidaFalso` pela `CentralFalsa`; os testes do `pulsar` viram do
`cuidarDoSinal`.

```ts
it('na partida, antes do primeiro ciclo do relógio, não chama manterSinal', ...);
it('sem motor, com um ciclo concluído há até 10 s: manterSinal(true); 10,001 s: manterSinal(false)', ...);
it('com motor, vale o último tick bom (ou a criação, antes do primeiro)', ...);
it('60 s seguidos sem tick bom, com motor: um playoutTravado com a data; aos 59 s, nenhum', () => {
  expect(central.falhas).toEqual([{ tipo: 'playoutTravado', data: SABADO, detalhe: expect.stringContaining('o sinal de vida parou') }]);
});
it('sem motor, 60 s sem ciclo concluído: playoutTravadoSemGrade, sem data', ...);
it('a suspensão que volta e cai de novo relata de novo; a que continua, não', ...);
it('o passo do vigia que lança: um vigiaComFalha por sequência; de novo só depois de um passo que passa', ...);
it('o detector que lança: um detectorComFalha por sequência', ...);
it('o gancho de fatos ou de avisos que lança: um registroSemGravar com a data', ...);
it('o primeiro motor do processo que nasce de sementes com fatos: um reinicioNaGrade com a data', ...);
it('sementes sem fatos, sem sementes, ou o segundo motor do mesmo processo: nenhum reinicioNaGrade', ...);
it('sem central, cuidarDoSinal não faz nada e nada lança', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/runtime/runtime.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**

- `SequenciaDeFalhas` ganha um quarto parâmetro opcional, `aoComecar?: (texto: string) => void`, chamado com a mesma
  linha que vai ao log, só na primeira falha da sequência. `falhaVigia` → `vigiaComFalha`, `falhaDetector` →
  `detectorComFalha`, `falhaGanchoDeFatos` e `falhaGanchoDeAvisos` → `registroSemGravar` com `data: this.corrente?.data`;
  `detalhe` = a linha do log. O `esquecer()` do fim da grade continua (a grade seguinte conta de novo).
- `cuidarDoSinal(agora)`: sem central, volta. A referência é a de hoje (`ultimoTickOk ?? criadoEm` com motor;
  `ultimoCicloConcluido` sem); `null` → volta sem nada. `saudavel = agora - referencia <= CICLO_RECENTE_MS`;
  `central.manterSinal(saudavel)`. Saudável: `pulsoSuspenso.passou()`, zera `suspensoDesde` e `travadoRelatado`.
  Doente: `pulsoSuspenso.falhou(motivo)` (a linha de hoje), `suspensoDesde ??= agora`; com
  `agora - suspensoDesde >= TRAVADO_APOS_MS` e ainda não relatado, relata `playoutTravado` (com motor, `data`) ou
  `playoutTravadoSemGrade`, `detalhe` `${hora(agora)} — ${motivo} há ${s} s; o sinal de vida parou`, com
  `s = Math.round((agora - referencia) / 1000)`.
- `iniciar`: o laço `INTERVALO_SAUDE_MS` chama `cuidarDoSinal(Date.now())` no lugar do pulso.
- `criarMotor`: lê as sementes numa variável antes do `new Motor`; depois de criado, se é o primeiro motor do processo
  (`private motorJaCriado = false`) e `sementes?.fatos.length > 0`, relata `reinicioNaGrade` com `data` e `detalhe`
  `${hora(agora)} — o playout voltou no meio da grade e retomou de onde parou`; marca `motorJaCriado = true`.
- Cada `relatarFalha` dentro de `try`: a central nunca derruba o laço.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx tsc --noEmit -p tsconfig.json && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src
git commit -m "feat(runtime): o sinal de vida segue a saúde do motor e as falhas viram relatos"
```

---

### Task 5: O serviço usa a central; o Telegram e o sinal antigo saem

**Files:**
- Delete: `api/src/adaptadores/telegram.ts`, `telegram.spec.ts`, `sinal-de-vida.ts`, `sinal-de-vida.spec.ts`
  (e `falha-http.ts` só se ficar sem uso; hoje o `ntv-gc.ts` usa)
- Create: `api/src/versao.ts` (`export const VERSAO: string`, lido de `join(__dirname, '../package.json')`)
- Modify: `api/src/runtime/montagem.ts`, `runtime/config.ts:28-30,85-95,203-212`, `runtime/ensaio.ts:39-50,134-160,215-216`
- Modify: `api/src/servico/dependencias.ts`, `servico/app.ts:31-45,230-233,263`, `servico/saude.controller.ts`, `main.ts`
- Modify: `api/src/conferencia/conferencia.ts:350-370`, `conferencia/conferencia.service.ts`, `conferencia.controller.ts:31`
- Modify: `api/src/instalacao/criar-config.ts:10,62-63,169`, `instalacao/conferir-config.ts:10,42,135-141`
- Modify: `api/src/servico/testes/app-de-teste.ts`, `adaptadores/testes/servidor-http-falso.ts:23` (comentário)
- Modify: `api/exemplos/playout.config.json`, `api/SERVICO.md`, `api/ENSAIO.md`
- Test: `runtime/config.spec.ts`, `runtime/ensaio.spec.ts`, `servico/app.spec.ts`, `conferencia/conferencia.spec.ts`,
  `instalacao/criar-config.spec.ts`, `instalacao/conferir-config.spec.ts`, `no-ar/no-ar.spec.ts`

**Interfaces:**
- Consumes: `CentralDeAvisos`, `CentralDoServico`, `OpcoesDaCentral`, `EstadoDaCentral` (Tarefa 3); `CentralDoRuntime` (Tarefa 4).
- Produces:
  - `montarAdaptadores(config, deps: { log: Registrador; central?: OpcoesDaCentral }): Adaptadores`; `Adaptadores`
    perde `telegram` e `sinalDeVida` e ganha `central: CentralDeAvisos` (`avisos` é a mesma). `montarRuntime` passa
    `central: a.central`.
  - `DependenciasServico`: sai `telegram`, entra `central: CentralDoServico`; `ligar: () => undefined`;
    `desligar: () => central.encerrar()`. `criarDependencias(config, log, central?: OpcoesDaCentral)`.
  - `OpcoesApp` ganha `avisos?: OpcoesDaCentral` e `segredos?: readonly string[]` (os do ambiente: o proxy). O filtro
    recebe `[avisos?.chave, ...segredos]`.
  - `ConfigPlayout` perde `telegram` e `sinalDeVida`. `camposObsoletos(raiz: unknown): { campo: 'telegram' | 'sinalDeVida'; comValor: boolean }[]`
    em `config.ts`.
  - `conferirCentral(estado: EstadoDaCentral): Achados` e `estadoNaTela(estado: EstadoDaCentral): EstadoDaCentralNaTela`
    em `conferencia/conferencia.ts`, com
    `export interface EstadoDaCentralNaTela { ok: boolean | null; texto: string; motivo: string | null }`.
  - `EstadoDosServicos = { vmix; ntvGc; avisos: EstadoDaCentralNaTela }` (`GET /api/servicos`).
  - `ConfiguracaoPublica`: saem `telegram` e `sinalDeVida`, entra `avisos: { ligada: boolean; ambiente: string }`;
    `configuracaoPublica(config, central: { ligada: boolean; ambiente: string })`.

Textos fixos:

| situação | `estadoNaTela` (ok, texto, motivo) | `conferirCentral` |
|---|---|---|
| desligada | `null`, `desligada`, `sem AVISOS_URL ou AVISOS_CHAVE no serviço: rode deploy\avisos.bat` | observação `Central de avisos desligada: os avisos só vão para o log` |
| aguardando | `null`, `aguardando`, `nenhum pedido à central ainda` | nada |
| respondendo | `true`, `ok`, `null` | nada |
| chaveRecusada | `false`, `chave recusada`, `a central recusou a AVISOS_CHAVE: rode deploy\avisos.bat com a chave certa` | problema `Central de avisos recusou a chave (AVISOS_CHAVE)` |
| monitorNaoCadastrado | `false`, `monitor não cadastrado`, `o monitor servico não está cadastrado no projeto da central` | problema `Central de avisos: o monitor servico não está cadastrado` |
| semResposta | `false`, `sem resposta desde 10h47`, `sem internet, proxy errado ou a central fora; os relatos esperam (até 100)` | observação `Central de avisos sem resposta desde 10h47` |

- [ ] **Step 1: Escrever os testes que falham**

```ts
// config.spec.ts
it.each([
  ['null', { telegram: null, sinalDeVida: null }],
  ['com valor', { telegram: { token: 'x', chatId: '1' }, sinalDeVida: { url: 'https://x' } }],
  ['malformado', { telegram: 42, sinalDeVida: 'texto' }],
])('a configuração com telegram e sinalDeVida %s sobe e os ignora', (_n, campos) => {
  const config = lerConfig({ ...valida, ...campos });
  expect(config).not.toHaveProperty('telegram');
  expect(config).not.toHaveProperty('sinalDeVida');
});
it('camposObsoletos diz quais existem e se têm valor', () => {
  expect(camposObsoletos({ telegram: { token: 'x' }, sinalDeVida: null })).toEqual([
    { campo: 'telegram', comValor: true }, { campo: 'sinalDeVida', comValor: false },
  ]);
});
// conferir-config.spec.ts
it('telegram com valor: ATENÇÃO que manda apagar o segredo velho, sem repetir o valor', ...);
// criar-config.spec.ts
it('a configuração criada não tem telegram nem sinalDeVida, e a mensagem aponta deploy\\avisos.bat', ...);
// conferencia.spec.ts
it.each(/* as seis linhas da tabela acima */)('conferirCentral e estadoNaTela: %s', ...);
it('o passo 7 é "central de avisos" e lê o estado guardado, sem pedido à rede', ...);
// app.spec.ts
it('GET /api/servicos traz avisos com ok, texto e motivo', ...);
it('GET /api/configuracao traz avisos { ligada, ambiente } e não traz telegram nem sinalDeVida', ...);
it('a AVISOS_CHAVE e o proxy entram nos segredos do filtro: um 500 com eles no texto loga ***', ...);
// ensaio.spec.ts
it('o ensaio monta a central desligada mesmo com AVISOS_URL e AVISOS_CHAVE no ambiente', ...);
// no-ar.spec.ts (:1151): desligar chama central.encerrar
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/runtime/config.spec.ts src/conferencia src/servico src/instalacao src/runtime/ensaio.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**

- `config.ts`: `telegram` e `sinalDeVida` continuam na lista do `somenteCampos` e não são lidos (qualquer valor);
  saem `lerTelegram` e `lerSinalDeVida`.
- `main.ts`: lê o JSON, escreve uma linha por campo obsoleto
  (`Configuração: o campo "telegram" não é mais usado (os avisos vão pela central de avisos)`; com valor, acrescenta
  `e guarda um segredo velho: apague-o`), lê `AVISOS_URL`, `AVISOS_CHAVE`, `AVISOS_AMBIENTE` e
  `HTTPS_PROXY ?? https_proxy`, e chama `criarApp({ ..., avisos, segredos })`. Único lugar que lê `process.env` dessas.
- `montagem.ts`: `new CentralDeAvisos({ ...deps.central, maquina: hostname(), versao: VERSAO, log })`. Saem
  `TIMEOUT_TELEGRAM_MS` e `TIMEOUT_SINAL_DE_VIDA_MS`.
- `saude.controller.ts`: `VERSAO` de `../versao`; injeta `DEPENDENCIAS` para `central.ligada` e `central.ambiente`.
- `conferencia.service.ts`: sai o cache do Telegram (`TELEGRAM_VALE_MS`, `PerguntaAoTelegram`); `servicos()` devolve
  `avisos: estadoNaTela(central.estado())`; passo 7 `passo('central de avisos', async () => conferirCentral(central.estado()))`.
- `ensaio.ts`: `montarAdaptadores(config, { log })` (central desligada); sai `telegramUrlBase`; `parar` chama
  `adaptadores.central.encerrar()`; a linha diz `Avisos: só no log (o ensaio não liga a central de avisos)`; sai a do
  sinal de vida.
- `app-de-teste.ts`: `central` padrão é uma `CentralFalsa`.
- `criar-config.ts`, `conferir-config.ts`, o exemplo, `SERVICO.md` e `ENSAIO.md`: sem Telegram nem sinal de vida; a
  central aparece como "configure com `deploy\avisos.bat`".

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx tsc --noEmit -p tsconfig.json && npm test && grep -rni "telegram\|sinalDeVida" src exemplos SERVICO.md ENSAIO.md`
Expected: PASS; o `grep` só acha `camposObsoletos`, `config.ts`, `conferir-config.ts`, `main.ts` e os testes deles.

- [ ] **Step 5: Commit**

```bash
git add -A api
git commit -m "feat(avisos): o serviço avisa pela central de avisos; saem o Telegram e o sinal de vida antigo"
```

---

### Task 6: As falhas do serviço viram relatos

**Files:**
- Modify: `api/src/servico/erros.ts:58-62` (`RequisicaoHttp`), `:117-175` (`FiltroDeErros`)
- Modify: `api/src/servico/app.ts` (o filtro recebe a central e o relógio)
- Modify: `api/src/no-ar/playout.service.ts:349` (`gravar`)
- Test: `api/src/servico/erros.spec.ts`, `api/src/registro/registro.spec.ts:585`, `api/src/no-ar/no-ar.spec.ts:1040`

**Interfaces:**
- Consumes: `Falha`, `CentralDoServico.relatarFalha` (Tarefas 3 e 5).
- Produces: `new FiltroDeErros(log, segredos = [], opcoes: { relatar?: (falha: Falha) => void; relogio?: () => Instante } = {})`;
  `RequisicaoHttp.route?: { path?: string }`; `INTERVALO_DO_MESMO_ERRO_MS = 600_000`.

- [ ] **Step 1: Escrever os testes que falham**

```ts
// erros.spec.ts — o `chamar` ganha a requisição opcional e registra a ordem (resposta, relato)
it('500 de um bug: a resposta sai igual e depois um erroNoServico com a rota do Express', () => {
  const falhas: Falha[] = [];
  const filtro = new FiltroDeErros(log, ['ntv_segredo'], { relatar: (f) => falhas.push(f), relogio: () => 0 });
  const resposta = chamar(filtro, new TypeError('quebrou ntv_segredo'), { method: 'GET', originalUrl: '/api/grades/2026-12-19', route: { path: '/api/grades/:data' } });
  expect(resposta).toEqual({ status: 500, corpo: { statusCode: 500, message: ['erro interno do serviço'] } });
  expect(falhas).toEqual([{
    tipo: 'erroNoServico', agrupamento: 'TypeError:GET /api/grades/:data',
    detalhe: expect.stringContaining('TypeError: quebrou ***'),
    contexto: { metodo: 'GET', rota: '/api/grades/:data', status: 500 },
  }]);
  expect(falhas[0].detalhe).not.toContain('ntv_segredo');
});
it('a pilha vai no detalhe, com os segredos trocados por ***', ...);
it('falhar(500, ...) também relata, com as linhas da mensagem no detalhe', ...);
it('sem rota (erro antes do roteamento): rota "(sem rota)"', ...);
it('o mesmo agrupamento a cada 5 s: um relato; passados 10 min, outro', ...);
it('4xx e FalhaDoServico 4xx não relatam', ...);
it('o relato vem depois da resposta', ...);
// registro.spec.ts (o 500 de verdade): a CentralFalsa recebe erroNoServico com contexto.rota '/api/registro/:data'
// no-ar.spec.ts
it('o banco que falha: um registroSemGravar com a data; outra falha seguida, nenhum; depois de gravar, de novo', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/servico/erros.spec.ts src/registro/registro.spec.ts src/no-ar/no-ar.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**

- `FiltroDeErros`: no caminho do 500 e na `FalhaDoServico` com status ≥ 500, depois do `resposta.status(...).json(...)`,
  relata. `nome` = `erro.name` (o que foi lançado e não é um `Error`: `Erro`); `rota` = `requisicao.route?.path ?? '(sem rota)'`;
  `agrupamento` = `${nome}:${metodo} ${rota}`; `detalhe` = `ocultar(\`${name}: ${message}\n${stack}\`)` no bug, as
  linhas da mensagem juntas por `; ` na `FalhaDoServico`; `contexto` = `{ metodo, rota, status }`. Um `Map` de
  agrupamento → último relato: não relata de novo antes de `INTERVALO_DO_MESMO_ERRO_MS`. O relato dentro de `try`.
- `app.ts`: `new FiltroDeErros(log, segredos, { relatar: (f) => dependencias.central.relatarFalha(f), relogio: dependencias.relogio })`.
- `playout.service.ts`: `private registroEmFalha = false`; na falha do `gravar`, se não estava em falha, relata
  `registroSemGravar` com a `data` e a mesma linha do log como `detalhe`; num `gravar` que dá certo, volta a `false`.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx tsc --noEmit -p tsconfig.json && npm test`
Expected: PASS. Se o `registro.spec.ts` mostrar que o Nest não preenche `req.route` no filtro, pare e diga: a rota cai
em `(sem rota)` e o agrupamento perde a rota.

- [ ] **Step 5: Commit**

```bash
git add api/src
git commit -m "feat(avisos): o 500 do serviço e o banco que não grava viram relatos, um por sequência"
```

---

### Task 7: As telas

**Files:**
- Modify: `web/src/api/tipos.ts:296-306,456-472`, `web/src/api/consultas.ts:96`
- Modify: `web/src/telas/no-ar/EstadoDosServicos.tsx`, `web/src/telas/configuracoes/TelaConfiguracoes.tsx:58-120,159`
- Test: `web/src/telas/no-ar/TelaNoAr.test.tsx`, `web/src/telas/configuracoes/TelaConfiguracoes.test.tsx`,
  `web/src/api/consultas.test.tsx`

**Interfaces:**
- Consumes: `GET /api/servicos` → `avisos: { ok: boolean | null; texto: string; motivo: string | null }`;
  `GET /api/configuracao` → `avisos: { ligada: boolean; ambiente: string }` (Tarefa 5).

- [ ] **Step 1: Escrever os testes que falham**

```ts
it('o ponto Avisos aparece sempre, com o texto e o motivo ao passar o mouse', () => {
  // servicos com avisos: { ok: false, texto: 'chave recusada', motivo: 'a central recusou a AVISOS_CHAVE: ...' }
  expect(screen.getByText(/Avisos chave recusada/)).toHaveAttribute('title', 'a central recusou a AVISOS_CHAVE: ...');
});
it('avisos desligada: ponto cinza e "Avisos desligada"', ...);
it('Configurações: "Central de avisos" ligada (producao), ou desligada; nada de Telegram nem sinal de vida', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd web && npx vitest run src/telas/no-ar src/telas/configuracoes src/api`
Expected: FAIL.

- [ ] **Step 3: Implementar**

`EstadoDosServicos`: um componente para a central, `<Ponto ok={avisos.ok} /> Avisos {avisos.texto}`, `title` com o
`motivo`; o "Telegram" sai. `TelaConfiguracoes`: as duas linhas viram `Central de avisos` com `ligada (<ambiente>)` ou
`desligada (configure com deploy\avisos.bat)`; a URL e a chave nunca chegam aqui.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd web && npm test && npm run build && grep -rni "telegram\|sinalDeVida" src`
Expected: PASS; build sem erro; o `grep` sem resultado.

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "feat(web): o ponto Avisos na tela No ar e a central de avisos nas Configurações"
```

---

### Task 8: O Windows — `avisos.bat`, setup, atualizar, conferir e o proxy

**Files:**
- Create: `deploy/avisos.ps1`, `deploy/avisos.bat`
- Modify: `deploy/comum.ps1` (recebe `$ChaveDoServico` de `setup.ps1:75` e as funções abaixo)
- Modify: `deploy/setup.ps1:405-456` (passo 6) e o fim; `deploy/atualizar.ps1` (fim); `deploy/conferir.ps1` (parte nova);
  `deploy/reiniciar.ps1` e `reiniciar.bat` (textos do Telegram); `deploy/README.md`
- Modify: `api/src/instalacao/scripts.spec.ts:18` e testes novos
- Create: `api/src/instalacao/proxy-do-node.spec.ts`

**Interfaces:**
- Produces (em `comum.ps1`):
  - `$VariaveisDaCentral = @('AVISOS_URL','AVISOS_CHAVE','AVISOS_AMBIENTE','HTTPS_PROXY','NO_PROXY','NODE_USE_ENV_PROXY','NODE_USE_SYSTEM_CA')`
  - `Ler-AmbienteDoServico` → `[string[]]` do `AppEnvironmentExtra` (vazio sem ele)
  - `Gravar-AmbienteDoServico([string[]]$linhas)` → `Set-ItemProperty -LiteralPath $ChaveDoServico -Name AppEnvironmentExtra -Type MultiString`
  - `Resumo-DaCentral([string[]]$linhas)` → `$null` sem `AVISOS_URL` e `AVISOS_CHAVE`; senão
    `central de avisos configurada (<ambiente>)` ou `... (<ambiente>, proxy <host>:<porta>)`. Nunca a chave nem
    usuário e senha do proxy.

- [ ] **Step 1: Escrever os testes que falham**

```ts
// scripts.spec.ts
// DE_ADMINISTRADOR ganha 'avisos.ps1'; o teste do .bat já cobre avisos.bat → avisos.ps1
it('avisos.ps1 lê a chave com Read-Host -AsSecureString e nenhuma linha que escreve mostra $chaveDoProjeto', () => {
  const codigo = lerScript(join(DEPLOY, 'avisos.ps1'));
  expect(codigo).toMatch(/Read-Host[^\n]*-AsSecureString/);
  const escreve = /Write-Host|Write-Output|Escrever-|Out-File|Set-Content|Add-Content/;
  expect(codigo.split('\n').filter((l) => escreve.test(l) && l.includes('chaveDoProjeto'))).toEqual([]);
  expect(codigo).not.toMatch(/Start-Transcript/);
});
it('nenhum script de deploy grava HTTP_PROXY', () => { /* nenhum deploy/*.ps1 contém 'HTTP_PROXY=' */ });
it('o setup guarda o ambiente antes do nssm remove e o regrava depois do nssm set', () => {
  // índice de Ler-AmbienteDoServico < 'nssm remove' < último 'nssm set' < Gravar-AmbienteDoServico
});
it('atualizar e conferir mostram o Resumo-DaCentral', ...);

// proxy-do-node.spec.ts — pulado com Node < 24
it('com as variáveis do avisos.bat, o fetch HTTPS passa pelo proxy e o http local não', async () => {
  // um proxy local (node:http, evento 'connect' guarda req.url e fecha) e um servidor http local
  // node -e '<script>' com env só { PATH, NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: proxy, NO_PROXY: 'localhost,127.0.0.1', NODE_USE_SYSTEM_CA: '1' }
  // o script: fetch POST https://avisos.teste.invalid/v1/sinais/servico (erro ignorado), fetch http://127.0.0.1:<l>/fetch,
  //           require('axios').get('http://127.0.0.1:<l>/axios'), com cwd = api
  expect(proxy.conexoes).toEqual(['avisos.teste.invalid:443']);
  expect(local.caminhos.sort()).toEqual(['/axios', '/fetch']);
});
it('sem NODE_USE_ENV_PROXY, o fetch ignora o HTTPS_PROXY', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest src/instalacao/scripts.spec.ts src/instalacao/proxy-do-node.spec.ts`
Expected: FAIL nos de `scripts.spec`; os do proxy **passam** (confirmam o Node, não código nosso). Se falharem, pare:
o desenho do proxy não vale nesta versão do Node.

- [ ] **Step 3: Implementar**

- `avisos.ps1` (`#Requires -RunAsAdministrator`, `param([switch]$Desligar, [switch]$Forcar)`), na ordem do desenho
  ("Instalação no Windows", passos 1 a 6):
  1. Serviço instalado; com grade em andamento, pergunta como o `reiniciar.ps1` (a não ser com `-Forcar`).
  2. URL (padrão `https://avisos.ntv.tv.br`); chave (`Read-Host -AsSecureString`, em `$chaveDoProjeto` só na memória,
     começa com `ntv_`; Enter vazio mantém a atual, se há); ambiente (`producao` padrão, ou `teste`); proxy: mostra o do
     Windows (`netsh winhttp show proxy`) e o `HTTPS_PROXY` da máquina como sugestão e pergunta (Enter vazio = sem
     proxy; aceita `http(s)://[usuario:senha@]host:porta`). Com proxy e `node -v` abaixo de 24.6, ATENÇÃO. Com
     `HTTP_PROXY` ou `HTTPS_PROXY` nas variáveis da máquina, ATENÇÃO (o serviço herda).
  3. Grava pelo `Gravar-AmbienteDoServico`: as linhas que não são de `$VariaveisDaCentral` ficam; entram as `AVISOS_*`,
     `NODE_USE_SYSTEM_CA=1` e, com proxy, `HTTPS_PROXY`, `NO_PROXY=localhost,127.0.0.1`, `NODE_USE_ENV_PROXY=1`.
     `-Desligar` tira as sete.
  4. Para e liga o serviço; `Esperar-Saude 60`.
  5. Até 15 s, `GET /api/servicos` até `avisos.texto` deixar de ser `aguardando`; mostra o texto, com a dica do
     `motivo` quando não é `ok`.
- `avisos.bat`: cópia do `reiniciar.bat` (eleva, chama `avisos.ps1`, `pause`), em ASCII.
- `setup.ps1` passo 6: antes do `nssm remove`, guarda `Ler-AmbienteDoServico` sem a linha `NODE_ENV=`; depois do laço
  `nssm set`, se havia algo, `Gravar-AmbienteDoServico (@('NODE_ENV=production') + $guardado)`. No fim, OK com o
  `Resumo-DaCentral` ou ATENÇÃO `sem a central de avisos: rode deploy\avisos.bat`.
- `atualizar.ps1`: no fim, a mesma linha.
- `conferir.ps1`: `Conferir-Parte 'a central de avisos'`: `AVISOS_URL` e `AVISOS_CHAVE` existem (sem mostrar), o
  ambiente, o proxy (host e porta), `NODE_USE_SYSTEM_CA`; ATENÇÃO com `HTTPS_PROXY` sem `NODE_USE_ENV_PROXY=1`, ou com
  `HTTP_PROXY` no serviço; e o `avisos.texto` do `/api/servicos`.
- `reiniciar.ps1`/`.bat`: "os avisos do Telegram ainda na fila se perdem" → "os relatos à central que esperam reenvio
  se perdem".
- `README.md`: a seção da central (o `avisos.bat`, o proxy, a ordem na máquina do ar do desenho), sem Telegram.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest src/instalacao` e
`docker run --rm -v "$PWD/deploy:/deploy:ro" mcr.microsoft.com/powershell:lts-7.4-ubuntu-22.04 pwsh -NoProfile -File /deploy/testes/sintaxe.ps1`
(da raiz do repositório; sem Docker, diga que a checagem de sintaxe não rodou).
Expected: PASS; `ok` para todo `.ps1`.

- [ ] **Step 5: Commit**

```bash
git add deploy api/src/instalacao
git commit -m "feat(deploy): o avisos.bat põe a central e o proxy no ambiente do serviço; setup, atualizar e conferir os mostram"
```

---

### Task 9: Vault e conferência final

**Files:**
- Modify (fora do git): `../playout-vmix-vault/Playout/` — `Runtime.md` (Avisos e entrega, Sinal de vida),
  `Configuração.md`, `Conferência.md`, `Telas.md`, `Serviço e API.md`, `Instalação no Windows.md`, `Ensaio.md`,
  `Testes.md`, `Visão geral.md`, `Pendências.md`, `Decisões.md`
- Modify: a memória `project_playout_vmix.md`

- [ ] **Step 1: Rodar tudo**

Run: `cd api && npx tsc --noEmit -p tsconfig.json && npm test && npm run build`, depois `cd ../web && npm test && npm run build`,
e `grep -rni "telegram" api/src web/src deploy --include=*.ts --include=*.tsx --include=*.ps1 --include=*.bat --include=*.md`.
Expected: tudo passa; o `grep` só acha os campos obsoletos e os testes deles.

- [ ] **Step 2: Atualizar o vault**

Seguindo `../playout-vmix-vault/Como manter este vault.md`: status **no código** para o que esta branch fez, fonte como
caminho do repositório, valores exatos (`servico`, 60 s, 300 s, 5 s, 10 s, 60 s do travado, 10 min do `erroNoServico`),
`atualizado: 2026-12-17` (ou a data do dia). Em `Pendências`, a ordem na máquina do ar e o que fica para a máquina de teste.

- [ ] **Step 3: Atualizar a memória**

O parágrafo do NTV Avisos em `project_playout_vmix.md`: implementado na branch, falta a instalação na máquina do ar.
