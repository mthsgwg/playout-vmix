# Plano 2 — Adaptadores reais e runtime

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development
> (recomendado) ou superpowers:executing-plans para implementar tarefa por tarefa. Passos com caixa
> (`- [ ]`) para acompanhar.

**Objetivo:** ligar o motor da grade (Plano 1) ao mundo real — vMix pela API HTTP, sinal SRT pela
regra do spike S1, NTV-GC, Telegram e sinal de vida — com um runtime que roda o relógio sozinho, e
um "ensaio de bancada" que executa uma grade escrita em JSON na máquina de teste, antes de existirem
banco, API e telas (Planos 3 e 4).

**Arquitetura:** o motor continua puro em `api/src/motor/`; as Tarefas 1–4 só mudam regras dele
(pendências do Plano 1 e a regra de sinal decidida em 2026-12-07). Os adaptadores ficam em
`api/src/adaptadores/` e implementam as portas do motor (`PortaVmix`, `PortaGc`, `PortaAvisos`). O
runtime (`api/src/runtime/`) cria um `Motor` só para a grade em andamento, alimenta os sinais, dá os
ticks e encerra; dois laços separados (ciclo do relógio e leitura do vMix) para o tick nunca esperar
um snapshot. Sem NestJS neste plano: o Plano 3 embrulha o runtime num módulo Nest.

**Stack:** Node (mesma versão do NTV-GC), TypeScript ^5.7.3, Jest ^30 + ts-jest ^29, `axios ^1.15.0` e
`fast-xml-parser ^4.5.0` (as mesmas do `ntv-gc-api`), `node:http` para os servidores falsos dos testes.

**Spec:** `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` (§6.5 atualizado em 2026-12-07).
Também: `docs/superpowers/plans/2026-12-01-pendencias-planos-2-3.md` e
`docs/superpowers/reports/2026-12-07-spikes-vmix.md` (S1 e S4; S2, S3/S6 e S5 ainda pendentes).

**Sequência de planos:** 0 spikes → 1 motor → **2 adaptadores + runtime** → 3 persistência, API, grade
modelo, armar, conferência, registro → 4 telas → 5 instalação Windows, vigia do vMix, recuperação,
ensaio.

## Restrições globais

- `api/src/motor/**` continua puro: o teste `pureza.spec.ts` do Plano 1 continua passando (nada de
  `axios`, `fs`, `http`, `child_process`, `@nestjs/*`, `typeorm`). Adaptadores e runtime importam o
  motor só por `api/src/motor/index.ts`.
- vMix: comando = `GET {url}/api/?Function=<Nome>&<Param>=<valor>`; estado = `GET {url}/api/` (XML).
  URL padrão `http://127.0.0.1:8088`. Atributos do XML confirmados no S1: `key`, `number`, `type`,
  `title`, `state`, `position`, `duration`, `meterF1`, `meterF2`; raiz: `<version>`, `<edition>`,
  `<active>` (número do input no programa), `<external>`, `<recording>` (`True`/`False`).
- Inputs criados pelo playout têm título **`PO·<chave>·<hash8>`** (`hash8` = 8 primeiros hex do SHA-1 do
  caminho do arquivo). O playout **nunca remove nem renomeia** input cujo título não comece com `PO·`;
  nos inputs fixos configurados (Rede Minas, contingência, tela de segurança) e nos SRT ele só faz
  `Play`, transição e `SnapshotInput`.
- Inputs são guardados e comandados pela **key**. Configuração e grade de ensaio aceitam número, key
  ou título (espaços repetidos e maiúsculas ignorados), resolvidos para key na partida.
- Timeouts: vMix **2000 ms**; NTV-GC **1000 ms**; Telegram **10000 ms**; sinal de vida **10000 ms**.
- Ciclo do relógio e leitura do estado do vMix: a cada **250 ms**, sem sobreposição. Snapshot de
  confirmação: a cada **1000 ms**, só enquanto o áudio do input estiver em zero exato.
- Tempos padrão do motor (spec §6.5): queda → contingência **15 s** (`quedaParaContingenciaMs: 15_000`);
  paciência do início **5 min** (o campo existente `reservaAposMs: 300_000`); aviso sem sinal **2 min**;
  espera de volta **60 s**; novos `avisoInstavelIntervaloMs: 600_000` e `voltouEstavelMs: 60_000`.
- **Uma tela congelada nunca vai ao ar.** Sem sinal = medidores em zero exato **e** dois snapshots
  seguidos iguais.
- Fora de uma grade em andamento (antes de `primeiro item − 10 min` e depois de `encerrado`), o runtime
  **não faz nenhuma chamada** ao vMix nem ao NTV-GC, nem leitura de estado.
- Avisos: `HHhMM — o que aconteceu → o que está no ar`. Logs em português, com data e hora local.

## Foco de revisão

1. **Serviço reinicia no meio de um gravado com o input `PO·` dele no programa:** o adaptador adota o
   input existente (não cria outro, não remove o que está no ar) e o runtime corta para ele na posição
   do relógio → testes nas Tarefas 6 e 9.
2. **vMix que não responde na hora de um fixo:** a chamada falha no timeout e o ciclo seguinte tenta de
   novo; nenhum laço fica preso → testes nas Tarefas 5 e 9.
3. **Telegram fora por horas:** os avisos ficam na fila em ordem, a fila tem limite, `enviar` nunca
   espera a rede → teste na Tarefa 8.
4. **Snapshot que não aparece** (vMix lento, pasta sem permissão): o detector não declara "sem sinal"
   sem duas imagens iguais; mantém o estado e registra no log → teste na Tarefa 7.
5. **Áudio que zera por 2 s com imagem em movimento** (como às 14:40:34 no S1): não é queda → teste na
   Tarefa 7.

## Pendências do Plano 1 cobertas aqui

"Corrigir primeiro" (Tarefas 1 e 2), itens 1 (Tarefa 4), 2 e 4 (Tarefas 2, 5 e 9), 3 (Tarefas 2, 6 e
9), 5 (Tarefas 3 e 7), 6 (Tarefa 6) e, do item 7, "manter a reserva no ar" e "checar `manual` entre as
fases" (Tarefa 1). Ficam para o Plano 5, depois do S2 e do ensaio: saída de GC antes do corte,
pré-carga e posição de retomada pelos números do S2, "comando de fonte tentado" antes da grade,
deduplicação de `observarSinal` pelo `em`.

---

### Tarefa 1: Correções do executor

**Arquivos:** Modificar `api/src/motor/executor.ts`, `api/src/motor/executor.spec.ts` (e
`motor.spec.ts` para o teste do registro).

- [ ] **Passo 1: testes que falham**
  - `'gravado curto cujo corte sempre falha vira arquivoFalhou e registro "falhou"'`: `Motor` com um
    gravado `g` de **35 s** fixo às 12:00 e `VmixFalso.falharNoAr('carregado:g:item')`; ticks de 1 s de
    11:58 a 12:01 → `motor.fatos()` tem exatamente um `{ tipo: 'arquivoFalhou', itemId: 'g', alvo: 'item' }`
    e `motor.registro(h('12:01'))[0].desfecho === 'falhou'`.
  - `'GC que volta a ser desejado sem ter saído não gera segundo gcPreso'`: GC no ar com a live; a live
    cai (contingência) e `sair` falha → uma ocorrência `gcPreso`; a live volta (GC desejado de novo) e
    cai outra vez com `sair` ainda falhando → nenhuma ocorrência `gcPreso` nova.
  - `'reserva continua no ar quando o corte para a live que chegou falha'`: reserva da live `L` no ar;
    o segmento passa a ser a live e `colocarNoAr(srt)` falha → nenhuma chamada de
    `colocarNoAr(fixo:contingencia)`; uma ocorrência `liveFalhou`.
  - `'assumirManual durante aplicar para as fases seguintes'`: `VmixFalso.atraso(50)`; `aplicar` em
    andamento, `assumirManual()` antes de terminar → depois do corte, nenhuma chamada de GC, carga ou
    gravação.
- [ ] **Passo 2:** `cd api && npx jest src/motor` → os quatro falham.
- [ ] **Passo 3: implementar**
  - Ramo "retomada quase no fim" de `aplicarFonte`: se `this.arquivoEmFalha?.chave` é a chave deste
    arquivo, põe a contingência (como hoje) e chama `darComoFalho` (zerando `arquivoEmFalha`) em vez de
    `marcarAplicada`.
  - `aplicarGcs`: `gcsPresos.delete(id)` só depois de um `sair` bem-sucedido (tirar do ramo
    `queridos.has(id)`).
  - Falha de `colocarNoAr` da live: se `noAr` é o carregado `chaveCarga(itemId, 'reserva')` do mesmo
    item, mantém (não corta para a contingência).
  - `aplicar`: depois de cada fase, `if (this._manual) return resultado;`.
- [ ] **Passo 4:** `npx jest` → tudo passa.
- [ ] **Passo 5:** commit `fix(motor): arquivo curto falho, gcPreso, reserva mantida e manual entre fases`.

### Tarefa 2: Estado do vMix desconhecido e fim do motor

**Arquivos:** Modificar `api/src/motor/executor.ts`, `motor.ts`, `portas.ts` (só comentários de
contrato) e os specs.

**Interfaces — produz:**
- `new Executor(portas, tempos, gcsDaGrade: readonly string[] = [])`; `Motor` passa os ids distintos de
  `grade.itens[].gcs[].gcPadraoId`.
- `Executor.redefinir(): void` — esquece tudo o que sabia do vMix (sem mudar `manual`): `aplicada = null`,
  `forcarReentrada = true`, `noAr = null`, `carregadas`, `gcsFalhos`, `gcsPresos`, `livesEmFalha`,
  `fixasEmFalha` vazios, `arquivoEmFalha = null`, `fixaTentadaEm = -Infinity`; todo GC de `gcsDaGrade`
  passa a contar como possivelmente no ar; gravação **desconhecida**.
- `Executor.retomar()` = `_manual = false` + `redefinir()`.
- `Executor.fonteAplicada: string | null` (rótulo de `aplicada`).
- `Motor.estadoDesconhecido(): void` → `executor.redefinir()`.
- `Motor.encerrado(agora: Instante): boolean` — `agora >= fimDaGrade` **e** (`fonteAplicada ===
  'fixo:redeMinas'` **ou** `agora >= fimDaGrade + 30 min`), com `fimDaGrade` = maior `fim` das janelas
  da linha atual.
- Contrato em `portas.ts`: `carregar` é idempotente (adota o input já carregado do mesmo arquivo);
  `iniciarGravacao`/`pararGravacao` são idempotentes (não fazem nada se já está no estado pedido).

- [ ] **Passo 1: testes que falham** (executor, com `gcsDaGrade = ['gc1', 'gc2']`)
  - `'redefinir: sai todo GC da grade não desejado e entra o desejado'` → no próximo `aplicar`, com `gc1`
    desejado e a fonte própria no ar: chamadas `sair gc2` e `entrar gc1` (o desejado é confirmado com
    `entrar` mesmo contado como no ar).
  - `'redefinir: gravação desconhecida'` → desejada `null` ⇒ `pararGravacao`; desejada `'G'` ⇒ só
    `iniciarGravacao` (sem parar antes).
  - `'redefinir no meio de um gravado: recarrega e corta na posição do relógio'` → programa G (12:00,
    45 min), `redefinir` e `aplicar` às 12:20 ⇒ `carregar G:item` e `colocarNoAr(carregado G:item,
    corte, 20 min)`.
  - `'retomar zera as novas tentativas'` → corte de arquivo carregado falhando desde 12:00:00;
    `assumirManual` às 12:00:05 (antes dos 10 s); `retomar` às 12:06 com o corte ainda falhando ⇒
    nenhum `arquivoFalhou` antes de 12:06:10 (sem o zerar, herdaria o `desde` de 12:00:00 e desistiria na
    hora).
  - Motor: `'encerrado: falso antes do fim; verdadeiro com a Rede Minas aplicada; verdadeiro 30 min
    depois mesmo sem aplicar'` (para o terceiro caso, `falharNoAr('fixo:redeMinas')` e
    `falharNoAr('fixo:telaSeguranca')`).
- [ ] **Passo 2:** `npx jest src/motor` → falham.
- [ ] **Passo 3: implementar** conforme as interfaces. Gravação desconhecida: um valor sentinela em
  `gravacao`; em `aplicarGravacao`, se desconhecida, chama só `pararGravacao` (desejada `null`) ou só
  `iniciarGravacao` (desejada não nula) e passa a valer a desejada.
- [ ] **Passo 4:** `npx jest` → tudo passa.
- [ ] **Passo 5:** commit `feat(motor): estado desconhecido do vMix (redefinir) e fim do motor`.

### Tarefa 3: Regra de sinal da live — paciência do início e queda em 15 s

**Arquivos:** Modificar `api/src/motor/tipos.ts` (`TEMPOS_PADRAO.quedaParaContingenciaMs = 15_000`;
comentário: `reservaAposMs` é a **paciência do início**), `linha-do-tempo.ts` (`trechoLive`),
`avisador.ts` (`chegou`), e os specs que supunham 3 s (`linha-do-tempo`, `avisador`, `executor`,
`motor`, `simulacao`).

**Regra (spec §6.5):** `fimPaciencia = inicio + reservaAposMs`. Uma queda é tratada pelo instante em
que o sinal some (`quedaEm`): se o sinal voltar antes de `quedaEm + quedaParaContingenciaMs`, nada muda.
Se não voltar, a live fica no ar até esse instante e então:
- `quedaEm < fimPaciencia` (queda **dentro da paciência**): contingência e a live volta a **esperar**
  — `inicioNoAr` volta a `null` (até uma nova entrada), sem "caiu", sem `encerrada`;
- `quedaEm >= fimPaciencia` (queda **depois da paciência**): regra de hoje — contingência; volta em
  menos de `esperaVoltaMs` desde `quedaEm` ⇒ live de novo com corte (mesmo `inicioNoAr`); senão
  `encerrada`.

Enquanto espera, o plano de espera é: contingência até `fimPaciencia`; a reserva (se houver e ainda
não tiver começado nesta janela) começa em `max(início da espera, fimPaciencia)`, do começo do arquivo,
até acabar, falhar ou a live chegar; depois contingência. A reserva começa no máximo uma vez por
janela. Toda entrada vinda da espera usa `item.transicao` e define `inicioNoAr`; a volta de uma queda
depois da paciência entra com corte. Desfecho: termina esperando ⇒ `'reserva'` (se a reserva entrou) ou
`'semSinal'`; termina no ar ⇒ `'limite'`/`'cortadoPorFixo'`; termina caída depois da paciência ⇒
`'encerrada'`.

Algoritmo (processa os eventos de sinal em ordem, disparando antes de cada evento — e no fim, em
`ate` — os prazos vencidos):

```
estado ∈ {esperando(desde), noAr(desde, entrada), congelada(desde, entrada, quedaEm), caida(quedaEm)}
início: presenteNoInicio ? noAr(inicio, item.transicao) : esperando(inicio)
prazos: congelada → em quedaEm+queda: emitir live [desde, quedaEm+queda);
          quedaEm < fimPaciencia ? esperando(quedaEm+queda), inicioNoAr = null : caida(quedaEm)
        caida → em quedaEm+esperaVolta: emitir contingência; fim = min(quedaEm+esperaVolta, ate); 'encerrada'
eventos: esperando + presente → emitir plano de espera [desde, em); noAr(em, item.transicao); inicioNoAr = em
         noAr + ausente → congelada(…, quedaEm = em)
         congelada + presente → noAr(desde, entrada)            (mesmo segmento)
         caida + presente → emitir contingência [quedaEm+queda, em); noAr(em, corte)
```

**Avisador:** `chegou` passa a ter chave `chegou:<itemId>:<inicioNoAr>` (cada chegada real depois de
`avisoSemSinalMs` avisa). `semSinal` e `caiu` não mudam de código: com `inicioNoAr = null` durante a
espera, uma queda dentro da paciência não vira "caiu" e o "sem sinal há 2 min" continua valendo.

- [ ] **Passo 1: testes que falham** (`linha-do-tempo.spec.ts`, live `L` às 10:00, limite 11:00,
  `SRT-1`; `L` com `transicao: fade 1000` onde indicado)
  - `'pisco antes da live real não consome a live'` (fade): sinais `true 10:01:00`, `false 10:01:03`,
    `true 10:04:00` ⇒ `10:00:00-10:01:00 contingencia L`, `10:01:00-10:01:18 live L`,
    `10:01:18-10:04:00 contingencia L`, `10:04:00-11:00:00 live L`; as duas lives entram com fade;
    janela `{ inicioNoAr: h('10:04'), desfecho: 'limite' }`.
  - `'pisco e nada mais: reserva no fim da paciência'` (reserva R 40 min): `true 10:01`, `false 10:01:03`
    ⇒ `…10:01:18-10:05:00 contingencia L`, `10:05:00-10:45:00 reserva L`, `10:45:00-11:00:00
    contingencia L`; `{ inicioNoAr: null, desfecho: 'reserva' }`.
  - `'queda dentro da paciência que vence depois dela: reserva entra ali'` (reserva R 40): `true 09:59`,
    `false 10:04:50` ⇒ `10:00:00-10:05:05 live L`, `10:05:05-10:45:05 reserva L`,
    `10:45:05-11:00:00 contingencia L`.
  - `'tela congelada que volta antes de 15 s não tira do ar'` (dentro e depois da paciência):
    `false 10:02:00`/`true 10:02:10` e `false 10:30:00`/`true 10:30:14` ⇒ contém
    `'10:00:00-11:00:00 live L'`.
  - `'queda depois da paciência: contingência após 15 s; volta antes de 60 s'`: `true 09:59`,
    `false 10:30:00`, `true 10:30:40` ⇒ `10:00:00-10:30:15 live L`, `10:30:15-10:30:40 contingencia L`,
    `10:30:40-11:00:00 live L` (corte), `inicioNoAr: h('10:00')`.
  - `'queda depois da paciência sem volta: encerrada, sem reserva'` (reserva R): `true 09:59`,
    `false 10:30` ⇒ `10:00:00-10:30:15 live L`, `10:30:15-10:31:00 contingencia L`, nenhum segmento
    `reserva`, `desfecho: 'encerrada'`.
  - Avisador: `'pisco dentro da paciência não gera caiu'`; `'sem sinal aos 2 min mesmo depois de um
    pisco'` (pisco 10:00:30–10:00:33 ⇒ `semSinal:L` às 10:02); `'chegou avisa cada chegada real'`
    (pisco às 10:03 ⇒ `chegou:L:<10:03>`; chegada às 10:20 durante a reserva ⇒ `chegou:L:<10:20>`).
- [ ] **Passo 2:** `npx jest src/motor` → falham.
- [ ] **Passo 3: implementar** `trechoLive` pelo algoritmo (as funções auxiliares atuais —
  `emitirPlanoDeEspera`, `primeiraFalha`, `sinaisDoInput` — podem ser adaptadas); mudar o padrão para
  15 s; atualizar os testes existentes que dependiam de 3 s (trocar os horários esperados ou passar
  `{ ...T, quedaParaContingenciaMs: 3_000 }` quando o teste for sobre outra coisa), incluindo os
  registros e chaves esperados de `simulacao.spec.ts`.
- [ ] **Passo 4:** `npx jest` → tudo passa.
- [ ] **Passo 5:** commit `feat(motor): paciência de 5 min no início da live e queda em 15 s`.

### Tarefa 4: Avisos de live instável e nome da live nos avisos

**Arquivos:** Modificar `api/src/motor/tipos.ts` (`Tempos` + `TEMPOS_PADRAO`: `avisoInstavelIntervaloMs:
600_000`, `voltouEstavelMs: 60_000`), `avisador.ts`, `avisador.spec.ts`.

**Regra:** quedas de uma live = segmentos de contingência do item que começam em/depois de `inicioNoAr`
e já começaram (`inicio <= agora`). Na primeira queda: `caiu:<id>:<ini>` (como hoje). Nas seguintes:
chave `instavel:<id>:<k>`, `k = floor((agora − inicio da 1ª queda) / avisoInstavelIntervaloMs)`, texto
`HHhMM — live <nome> instável: <N> quedas desde HHhMM → <noAr>` (N = quedas até agora; a hora é a da 1ª
queda). `voltou:<id>:<ini>` só quando a live está no ar há pelo menos `voltouEstavelMs` desde a volta.
Ocorrência `liveFalhou`: o texto usa o nome do item do segmento atual quando ele é a live daquele input
(a key do vMix não é nome de gente); senão o input.

- [ ] **Passo 1: testes que falham**
  - `'live instável: um caiu e no máximo um instável a cada 10 min'`: depois da paciência, quedas de
    20 s a cada 60 s de 10:10 a 10:40, `avaliar` a cada segundo de 10:00 a 10:41 ⇒ exatamente um aviso
    `caiu:L:*`; avisos `instavel:L:*` ≤ 4; o primeiro começa com `10h11 — live L instável: 2 quedas desde
    10h10 →`.
  - `'voltou só depois de 60 s estável'`: queda 10:30:00, volta 10:30:40 ⇒ nada às 10:31:39;
    `voltou:L:<10:30:40>` às 10:31:40.
  - `'live que volta e cai antes de 60 s não avisa voltou'`.
  - `'liveFalhou mostra o nome da live'` ⇒ texto contém `não colocou L no ar`.
- [ ] **Passo 2:** `npx jest src/motor/avisador.spec.ts` → falham.
- [ ] **Passo 3: implementar** em `Avisador.caiu`, `voltou` e `dasOcorrencias`.
- [ ] **Passo 4:** `npx jest` → tudo passa (ajustar `simulacao.spec.ts` se as chaves mudarem).
- [ ] **Passo 5:** commit `feat(motor): avisos de live instável agregados e voltou só com sinal estável`.

### Tarefa 5: Cliente do vMix, leitura do estado e vMix falso para testes

**Arquivos:**
- Modificar `api/package.json`: dependências `axios ^1.15.0`, `fast-xml-parser ^4.5.0`; scripts
  `"build": "tsc -p tsconfig.build.json"` e `"ensaio": "node dist/runtime/ensaio.js"`.
- Criar `api/tsconfig.build.json` (estende `tsconfig.json`, exclui `**/*.spec.ts` e `**/testes/**`).
- Criar `api/src/adaptadores/registrador.ts`, `api/src/adaptadores/vmix/estado-vmix.ts`,
  `api/src/adaptadores/vmix/cliente-vmix.ts`, `api/src/adaptadores/testes/vmix-http-falso.ts`, specs.

**Interfaces — produz:**

```ts
export interface Registrador { info(msg: string): void; erro(msg: string): void }
export const registradorConsole: Registrador;   // '[AAAA-MM-DD HH:MM:SS] msg', hora de America/Sao_Paulo
export const registradorMudo: Registrador;

export interface InputVmix {
  key: string; number: number; title: string; type: string; state: string;
  posicaoMs: number; duracaoMs: number; meterF1: number; meterF2: number; // ausente → 0
}
export interface EstadoVmix {
  versao: string; edicao: string; inputs: InputVmix[];
  ativo: number | null; externo: boolean; gravando: boolean;
}
export function lerEstadoVmix(xml: string): EstadoVmix;
/** Por número, key, título exato ou título normalizado (espaços repetidos e maiúsculas ignorados). */
export function acharInput(estado: EstadoVmix, ref: string): InputVmix | undefined;

export class ClienteVmix {
  constructor(opcoes: { url: string; timeoutMs: number });        // padrão 2000
  funcao(nome: string, params?: Record<string, string | number>): Promise<void>; // HTTP ≠ 2xx → Error com o nome
  estado(): Promise<EstadoVmix>;
}

/** vMix de mentira em node:http (porta 0) com um modelo mínimo do estado, para os testes dos adaptadores. */
export class VmixHttpFalso {
  iniciar(): Promise<string>; parar(): Promise<void>;              // iniciar devolve a URL
  readonly chamadas: Array<{ nome: string; params: Record<string, string>; em: number }>;
  inputs: InputVmix[]; ativo: number | null; externo: boolean; gravando: boolean;
  duracaoDe(caminho: string, ms: number | null): void;            // null = arquivo que não abre
  imagemDe(key: string, conteudo: string): void;                   // conteúdo do arquivo do SnapshotInput
  travar(ms: number): void;                                        // próximas respostas demoram ms
  falhar(nome: string): void;                                      // a função passa a responder 500
}
```

O falso responde `GET /api/` com o XML do estado e simula: `AddInput` (`Value=Video|<caminho>` → input
novo, key aleatória, título = nome do arquivo, `type="Video"`, duração de `duracaoDe` — padrão 60000),
`RemoveInput`, `SetInputName`, `Cut`/`Fade`/`Stinger1..4` (`ativo` = número do input), `Play`,
`SetPosition`, `StartRecording`/`StopRecording`, `SnapshotInput` (grava `Value` com o conteúdo de
`imagemDe`, ou não grava nada se não houver), e registra toda chamada.

- [ ] **Passo 1: testes que falham**
  - `lerEstadoVmix` com o fixture `api/src/adaptadores/vmix/testes/estado-exemplo.xml` (escrito a partir
    do S1: input 19 `SRT  5000` tipo `SRT` com medidores, um `Video` com `duration`, uma imagem sem
    medidores; `active` 2; `external` True; `recording` False) ⇒ campos certos; XML com um único input
    (não lista) também funciona.
  - `acharInput`: `'19'`, a key, `'SRT  5000'` e `'srt 5000'` acham o mesmo; `'SRT-1'` ⇒ `undefined`.
  - `ClienteVmix`: `funcao('Cut', { Input: 'abc' })` ⇒ o falso registra `Cut` com `Input=abc`; função
    que responde 500 ⇒ rejeita com mensagem contendo `Cut`; com `travar(1000)` e `timeoutMs: 200` ⇒
    rejeita em menos de 600 ms (foco de revisão 2).
- [ ] **Passo 2:** `cd api && npm install && npx jest src/adaptadores` → falham.
- [ ] **Passo 3: implementar** (parser com `fast-xml-parser` nas opções do `vmix-state.parser.ts` do
  NTV-GC: `ignoreAttributes: false`, `attributeNamePrefix: '@_'`, `parseAttributeValue: false`).
- [ ] **Passo 4:** `npx jest` e `npm run build` → passam.
- [ ] **Passo 5:** commit `feat(adaptadores): cliente do vMix, leitura do estado e vMix falso`.

### Tarefa 6: Adaptador do vMix (`PortaVmix`)

**Arquivos:** Criar `api/src/adaptadores/vmix/adaptador-vmix.ts` e spec.

**Interfaces — produz:**

```ts
export interface InputsFixos { redeMinas: string; contingencia: string; telaSeguranca: string } // keys
export function tituloCarga(chave: string, caminho: string): string;   // 'PO·<chave>·<hash8>'
export class AdaptadorVmix implements PortaVmix {
  constructor(cliente: ClienteVmix, fixos: InputsFixos,
              opcoes?: { esperaCargaMs?: number /* 10000 */; intervaloMs?: number /* 100 */; log?: Registrador });
  /** Remove inputs `PO·` que não foram carregados por esta instância e não estão no programa. */
  removerOrfaos(): Promise<string[]>;   // títulos removidos
}
```

Comportamento:
- `carregar(chave, caminho)`: se já existe input com título `tituloCarga(chave, caminho)`, **adota** (sem
  `AddInput`). Senão `AddInput Video|<caminho>`, espera aparecer um input novo (diferença de keys) e
  ficar com `duracaoMs > 0` (até `esperaCargaMs` cada); se não abrir, `RemoveInput` dele e rejeita;
  então `SetInputName` com o título (falha de renomear só vai para o log). Guarda chave → key.
- `descarregar(chave)`: `RemoveInput` da key guardada (ou do input cujo título começa com
  `PO·<chave>·`); nada a fazer ⇒ resolve.
- `colocarNoAr(fonte, transicao, posicaoMs)`: resolve a key (carregado ⇒ a guardada; srt ⇒ `fonte.input`;
  fixo ⇒ `fixos[papel]`); se ela não existe no estado atual, **rejeita sem mandar transição** (contrato:
  rejeitar quando o input não pode tocar). Carregado: `SetPosition` (só se `posicaoMs > 0`, `Value` em
  ms) e `Play`. Contingência: `Play`. Depois a transição: `Cut`; `Fade` com `Duration`; `Stinger<n>`.
- `iniciarGravacao`/`pararGravacao`: idempotentes pelo `<recording>` do estado atual.

- [ ] **Passo 1: testes que falham** (com `VmixHttpFalso`)
  - `'carregar: AddInput, espera abrir e renomeia'` ⇒ chamadas `AddInput`, `SetInputName` com `Value =
    tituloCarga('G:item', caminho)`.
  - `'carregar adota o input PO· do mesmo arquivo (reinício)'` ⇒ nenhum `AddInput` (foco 1).
  - `'arquivo que não abre: remove o input e rejeita'` (`duracaoDe(caminho, null)`, `esperaCargaMs: 300`).
  - `'gravado na posição: SetPosition, Play e Cut nessa ordem'`; `'fade usa Duration; stinger 2 usa
    Stinger2'`; `'contingência dá Play antes do corte; Rede Minas e tela só cortam'`.
  - `'input que não existe: rejeita sem transição'`.
  - `'gravação idempotente'` ⇒ `iniciarGravacao` com `gravando = true` não chama `StartRecording`;
    `pararGravacao` com `false` não chama `StopRecording`.
  - `'removerOrfaos: só PO· de fora desta instância, nunca o que está no programa, nunca sem PO·'` (foco 1).
- [ ] **Passo 2:** `npx jest src/adaptadores` → falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx jest` → tudo passa.
- [ ] **Passo 5:** commit `feat(adaptadores): adaptador do vMix (carga, corte, gravação, órfãos)`.

### Tarefa 7: Detector de sinal SRT (regra do S1)

**Arquivos:** Criar `api/src/adaptadores/vmix/detector-de-sinal.ts`,
`api/src/adaptadores/vmix/snapshots-vmix.ts` e specs.

**Interfaces — produz:**

```ts
export interface FonteSnapshots { tirar(inputKey: string): Promise<string | null> } // hash da imagem, ou null
export class SnapshotsVmix implements FonteSnapshots {
  constructor(cliente: ClienteVmix, pasta: string, opcoes?: { esperaMs?: number /* 1500 */ });
}  // SnapshotInput para <pasta>/<key>-<n>.jpg, espera o arquivo, SHA-1 do conteúdo, apaga o arquivo
export type AoMudarSinal = (input: string, presente: boolean, em: Instante) => void;
export class DetectorDeSinal {
  constructor(inputs: readonly string[], snapshots: FonteSnapshots, aoMudar: AoMudarSinal,
              opcoes?: { intervaloSnapshotMs?: number /* 1000 */; log?: Registrador });
  observar(estado: EstadoVmix, agora: Instante): Promise<void>;
  get pronto(): boolean;   // todo input já tem estado decidido
}
```

Regra por input (em cada `observar`): input ausente do estado ⇒ **ausente** (`em = agora`).
`max(meterF1, meterF2) > 0` ⇒ **presente** (`em = agora`) e esquece a sequência de snapshots. Medidor em
zero: marca `zeroDesde` (primeira leitura zerada da sequência); se passou `intervaloSnapshotMs` desde o
último snapshot, tira outro; `null` ⇒ não decide (log); igual ao anterior da sequência ⇒ **ausente** com
`em = zeroDesde`; diferente ⇒ **presente** (`em = agora`). `aoMudar` só quando o estado decidido muda (a
primeira decisão também chama).

- [ ] **Passo 1: testes que falham** (`FonteSnapshots` falsa com hashes roteirizados)
  - `'áudio presente: presente na primeira leitura e pronto'`.
  - `'áudio zero e duas imagens iguais: ausente desde o início do zero'` (zero a partir de 10:00:00,
    imagens iguais às 10:00:00 e 10:00:01 ⇒ `aoMudar(key, false, h('10:00:00'))`).
  - `'áudio zero por 2 s com imagem mudando: continua presente'` (foco 5).
  - `'snapshot que não aparece não decide'` (foco 4) — `tirar` devolve `null` ⇒ nenhum `aoMudar`.
  - `'snapshots só com o áudio zerado e no máximo um por segundo'` (leituras a cada 250 ms).
  - `'input que sumiu do vMix: ausente'`; `'volta do áudio depois de ausente: presente'`.
  - `SnapshotsVmix` com `VmixHttpFalso`: `imagemDe(key, 'x')` ⇒ devolve o SHA-1 de `'x'` e o arquivo não
    fica na pasta; sem imagem e `esperaMs: 200` ⇒ `null`.
- [ ] **Passo 2:** `npx jest src/adaptadores` → falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx jest` → tudo passa.
- [ ] **Passo 5:** commit `feat(adaptadores): detector de sinal SRT por áudio zerado e imagem parada`.

### Tarefa 8: NTV-GC, Telegram e sinal de vida

**Arquivos:** Criar `api/src/adaptadores/ntv-gc.ts`, `telegram.ts`, `sinal-de-vida.ts`,
`api/src/adaptadores/testes/servidor-http-falso.ts` (registra método, caminho e corpo; status e atraso
configuráveis) e specs.

**Interfaces — produz:**

```ts
export class AdaptadorGc implements PortaGc {
  constructor(opcoes: { url: string /* http://localhost:3100/api */; timeoutMs: number /* 1000 */ });
} // entrar: POST {url}/operador/gcs-padrao/{id}/on-air; sair: .../off-air; ≠ 2xx ou timeout ⇒ rejeita
export class AvisosTelegram implements PortaAvisos {
  constructor(opcoes: { token: string; chatId: string; urlBase?: string /* https://api.telegram.org */;
                        timeoutMs?: number /* 10000 */; limiteFila?: number /* 1000 */; log?: Registrador });
  enviar(aviso: Aviso): Promise<void>;   // só enfileira; resolve na hora, nunca rejeita
  esvaziar(agora: Instante): Promise<void>; // manda a fila em ordem; para no primeiro erro
  iniciar(): void; parar(): void;        // laço real: esvaziar(Date.now()) a cada 1 s
  get pendentes(): number;
}
export class AvisosNoLog implements PortaAvisos { constructor(log: Registrador) } // sem Telegram configurado
export class SinalDeVida {
  constructor(opcoes: { url: string; timeoutMs?: number /* 10000 */; log?: Registrador });
  pulsar(): Promise<void>;               // GET na URL; erro vai para o log, nunca rejeita
}
```

Telegram: `POST {urlBase}/bot{token}/sendMessage` com JSON `{ chat_id, text }`. Depois de uma falha, a
próxima tentativa só a partir de `agora + min(5 s × 2^(falhas−1), 60 s)`; resposta 429 usa
`parameters.retry_after` (segundos). Fila cheia: descarta o mais antigo e registra no log.

- [ ] **Passo 1: testes que falham**
  - GC: `entrar('u1')` ⇒ `POST /api/operador/gcs-padrao/u1/on-air`; 500 ⇒ rejeita; atraso 1500 ms com
    `timeoutMs: 200` ⇒ rejeita.
  - Telegram: dois avisos ⇒ dois `sendMessage` na ordem com `chat_id` e `text`; servidor respondendo 500
    ⇒ os dois ficam na fila, `enviar` resolve sem esperar; servidor volta ⇒ `esvaziar` depois do intervalo
    manda os dois na ordem (foco 3); `limiteFila: 2` e três avisos ⇒ o primeiro é descartado com log;
    429 com `retry_after: 7` ⇒ nada antes de 7 s.
  - Sinal de vida: `pulsar` ⇒ `GET` na URL; servidor fora ⇒ resolve e registra no log.
- [ ] **Passo 2:** `npx jest src/adaptadores` → falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx jest` → tudo passa.
- [ ] **Passo 5:** commit `feat(adaptadores): NTV-GC, avisos pelo Telegram com fila e sinal de vida`.

### Tarefa 9: Runtime

**Arquivos:** Criar `api/src/runtime/runtime.ts` e `runtime.spec.ts`.

**Interfaces — produz:**

```ts
export interface FonteDeGrades { gradeEm(agora: Instante): GradeDoDia | null } // a grade armada de agora
export interface DependenciasRuntime {
  fonte: FonteDeGrades;
  portas: PortasMotor;
  vmix: { estado(): Promise<EstadoVmix>; removerOrfaos(): Promise<string[]> };
  criarDetector(inputs: readonly string[], aoMudar: AoMudarSinal): { observar(e: EstadoVmix, agora: Instante): Promise<void>; readonly pronto: boolean };
  sinalDeVida: { pulsar(): Promise<void> } | null;
  log: Registrador;
  tempos?: Tempos;          // TEMPOS_PADRAO
  preparoMs?: number;       // 600_000: o motor nasce 10 min antes do primeiro item
  esperaSinaisMs?: number;  // 5_000: espera máxima pela primeira decisão de sinal antes do 1º tick
}
export class Runtime {
  constructor(deps: DependenciasRuntime);
  ciclo(agora: Instante): Promise<void>;     // nunca rejeita
  lerSinais(agora: Instante): Promise<void>; // nunca rejeita; sem motor, não chama o vMix
  pulsar(agora: Instante): Promise<void>;    // só se o último ciclo concluído foi há ≤ 10 s
  iniciar(): void;                           // laços reais: ciclo e lerSinais a cada 250 ms, sem sobreposição; pulsar a cada 60 s
  parar(): void;
  get motor(): Motor | null;
}
```

`ciclo(agora)`:
1. Sem motor: `g = fonte.gradeEm(agora)`; se `g`, a data ainda não foi encerrada e `agora >= primeiro
   item − preparoMs`, cria `new Motor(g, portas, tempos)` (erro de grade inválida ⇒ log e a data conta
   como encerrada) e o detector com os `inputSrt` distintos das lives. Se `agora >=` primeiro item (o
   serviço subiu no meio da grade), `motor.estadoDesconhecido()`.
2. Com motor: se há lives, o detector não está `pronto` e não passaram `esperaSinaisMs` desde a criação,
   não dá tick. Senão `await motor.tick(agora)` (erro ⇒ log). Depois do primeiro tick concluído,
   `vmix.removerOrfaos()` uma vez (erro ⇒ log).
3. `motor.encerrado(agora)` ⇒ log, marca a data como encerrada, descarta motor e detector.
4. Marca o ciclo como concluído em `agora`.

`lerSinais(agora)`: sem motor ⇒ retorna. Senão `estado = await vmix.estado()` (falha ⇒ log uma vez por
sequência de falhas) e `await detector.observar(estado, agora)`; o detector chama
`motor.observarSinal`.

- [ ] **Passo 1: testes que falham** (portas falsas do motor; `fonte`, `vmix` e detector falsos)
  - `'sem grade: nenhuma chamada ao vMix, nem leitura'` (ciclos e leituras de 3 h).
  - `'motor nasce 10 min antes do primeiro item, não antes'`.
  - `'serviço que sobe no meio do gravado: corta para ele na posição do relógio e depois varre órfãos'`
    (programa G, primeiro ciclo às 12:20 ⇒ `carregar G:item`, `colocarNoAr carregado G:item corte` com
    posição 20 min; `removerOrfaos` chamado uma vez, depois do tick) (foco 1).
  - `'espera a primeira decisão de sinal, no máximo 5 s, antes do primeiro tick com live'`.
  - `'ciclo nunca rejeita'` (fonte que lança ⇒ log; o próximo ciclo funciona).
  - `'porta do vMix que demora: ciclos não se sobrepõem e o laço segue'` (`VmixFalso.atraso`) (foco 2).
  - `'encerra depois do fim da grade e não recria a mesma data'`.
  - `'sinal de vida só com ciclo concluído nos últimos 10 s'`.
- [ ] **Passo 2:** `npx jest src/runtime` → falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx jest` → tudo passa.
- [ ] **Passo 5:** commit `feat(runtime): ciclo do relógio, vida do motor e leitura de sinais`.

### Tarefa 10: Ensaio de bancada (grade em JSON na máquina de teste)

**Arquivos:** Criar `api/src/runtime/grade-json.ts`, `config.ts`, `ensaio.ts`, specs,
`api/ENSAIO.md` (em português, para quem opera a máquina de teste) e `api/exemplos/grade.json`,
`api/exemplos/playout.config.json`.

**Formatos:**

```jsonc
// playout.config.json
{ "vmix": { "url": "http://127.0.0.1:8088",
            "inputs": { "redeMinas": "2", "contingencia": "CONTINGENCIA", "telaSeguranca": "TELA" },
            "pastaSnapshots": "C:\\playout\\snapshots" },
  "ntvGc": { "url": "http://localhost:3100/api" },
  "telegram": null,                 // ou { "token": "...", "chatId": "..." }
  "sinalDeVida": null,              // ou { "url": "https://hc-ping.com/..." }
  "tempos": {} }                    // opcional: sobrescreve campos de TEMPOS_PADRAO
// grade.json (horários em America/Sao_Paulo, na data da grade)
{ "data": "2026-12-12",
  "itens": [
    { "id": "a", "nome": "Programa A", "inicio": "14:00", "tipo": "gravado",
      "arquivo": "C:\\videos\\a.mp4", "duracao": "00:28:30", "transicao": "corte", "gravar": false,
      "gcs": [{ "gc": "<uuid do GC padrão>", "de": "inicio", "deslocamento": "00:00:05", "duracao": "00:00:08" }] },
    { "id": "b", "nome": "Live", "inicio": "emSeguida", "tipo": "live", "input": "19", "limite": "15:00",
      "transicao": "fade:1000", "reserva": { "arquivo": "C:\\videos\\r.mp4", "duracao": "00:30:00" } } ],
  "gravacoes": [{ "horario": "14:00", "comando": "iniciar" }] }
```

**Interfaces — produz:** `lerConfig(json: unknown): ConfigPlayout`; `lerGradeJson(json: unknown,
resolverInput: (ref: string) => string): GradeDoDia`; `ensaio.ts` (`node dist/runtime/ensaio.js --grade
<arq> --config <arq>`): lê os dois, consulta o estado do vMix, resolve os inputs fixos e os SRT com
`acharInput` (não achou ⇒ erro listando `número "título"` de todos os inputs, como o spike S1), valida a
grade (`validarGrade`; problemas ⇒ lista e sai), monta os adaptadores (`AvisosNoLog` sem Telegram;
com Telegram, `iniciar()` da fila), `Runtime.iniciar()` e `parar()` de tudo no Ctrl+C. `FonteDeGrades` devolve a grade do JSON.

- [ ] **Passo 1: testes que falham**
  - `lerGradeJson`: horários `HH:MM` ou `HH:MM:SS` viram instantes em −03:00 na data; `"emSeguida"`;
    durações `HH:MM:SS`;
    transições `corte`, `fade:1000`, `stinger:2`; GCs com `de: "fim"`; `input: "19"` passa pelo
    `resolverInput`; campo inválido ⇒ `Error` com o caminho do campo (ex.: `itens[1].limite`).
  - `lerConfig`: padrões (URLs, `telegram: null`); falta `vmix.inputs.contingencia` ⇒ erro.
  - `'ensaio contra o vMix falso'` (tempo real, ~8 s): `VmixHttpFalso` com os inputs fixos e um servidor
    falso do NTV-GC; grade de hoje com um gravado de 3 s fixo no próximo segundo inteiro + 2 s ⇒ o falso
    recebe `AddInput`, `SetInputName`, `Play` e `Cut` do input `PO·` **até 1 s depois do horário**, e
    depois `Cut` para a Rede Minas.
- [ ] **Passo 2:** `npx jest src/runtime` → falham.
- [ ] **Passo 3:** implementar; escrever `ENSAIO.md`: instalar (`npm ci`, `npm run build`), preparar o
  preset (inputs de contingência em loop, tela de segurança, Rede Minas, SRT), escrever a grade com a
  data de hoje, rodar, o que observar (cortes nos horários, GC, gravação, queda do SRT com 15 s e
  paciência de 5 min) e como parar.
- [ ] **Passo 4:** `npx jest` e `npm run build` → passam.
- [ ] **Passo 5:** commit `feat(runtime): ensaio de bancada com grade em JSON`.
