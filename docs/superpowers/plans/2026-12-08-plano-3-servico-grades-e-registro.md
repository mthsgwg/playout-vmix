# Plano 3 — Serviço: persistência, grade modelo, armar, registro e conferência

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development
> (recomendado) ou superpowers:executing-plans para implementar tarefa por tarefa. Passos com caixa
> (`- [ ]`) para acompanhar.

**Objetivo:** transformar o motor e o runtime (Planos 1 e 2) num serviço que roda sozinho na máquina do
vMix. O serviço:
- guarda em SQLite a grade modelo, as grades do dia, o que aconteceu no ar e os eventos;
- arma a grade do dia com o episódio de cada pasta congelado;
- aceita edição da grade armada;
- volta de um reinício sem perder o que já aconteceu;
- mostra o registro, exportável em CSV;
- faz a conferência sozinho (sexta 18h e 1 h antes de cada dia).

Tudo isso por uma API HTTP para as telas do Plano 4.

**Arquitetura:**
- **Motor** (`api/src/motor/`) continua puro. As Tarefas 1 e 2 mudam só regras dele: edição da grade
  armada, sementes para o reinício e pendências do Plano 1.
- **Runtime** (`api/src/runtime/runtime.ts`) ganha ganchos para guardar fatos e avisos e para trocar a
  grade (Tarefa 3).
- **Serviço** NestJS, num módulo só, com pastas por assunto:
  - `servico/`: app, banco, dependências;
  - `midia/`, `grades/`, `no-ar/`, `registro/`, `conferencia/`.
  - Recebe todas as dependências de fora (`DependenciasServico`), para os testes trocarem vMix, disco,
    ffprobe, NTV-GC e Telegram por falsos.

**Stack:**
- Base: Node (mesma versão do NTV-GC), TypeScript ^5.7.3, Jest ^30 + ts-jest ^29.
- Serviço (as versões do `ntv-gc-api`):
  - `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express` e `@nestjs/typeorm`, todos ^11.0.1;
  - `typeorm` ^0.3.28;
  - `better-sqlite3` ^12.11.1;
  - `reflect-metadata` ^0.2.2;
  - `rxjs` ^7.8.1.
- Testes: `supertest` ^7.0.0, `@types/supertest` ^7.0.0, `@types/better-sqlite3` ^7.6.13.
- Duração de vídeo pelo `ffprobe` (FFmpeg) instalado na máquina.

**Spec:** `docs/superpowers/specs/2026-11-25-playout-vmix-design.md`, §6.1, §6.6, §6.7, §7.1, §7.2, §7.4,
§8 e §9. Também: `docs/superpowers/plans/2026-12-01-pendencias-planos-2-3.md`, seção "Plano 3".

**Sequência de planos:** 0 spikes → 1 motor → 2 adaptadores + runtime → **3 serviço** → 4 telas →
5 instalação Windows, vigia do vMix, recuperação, ensaio.

## Restrições globais

- **Motor puro.** `api/src/motor/**` continua puro: `pureza.spec.ts` passa. O serviço importa o motor
  só por `api/src/motor/index.ts`.
- **Uma tela congelada nunca vai ao ar.** Toda regra do motor do Plano 2 continua valendo; os testes
  existentes continuam passando.
- **Datas e horários:**
  - datas `AAAA-MM-DD`; horários `HH:MM:SS` (a API aceita `HH:MM` e devolve `HH:MM:SS`);
  - horário de America/Sao_Paulo, com −03:00 fixo, como `grade-json.ts`:
    `instante(data, h) = Date.parse(\`${data}T${h}-03:00\`)`;
  - fixos e limites de live ficam dentro do dia da grade (nada passa da meia-noite).
- **API:**
  - porta **3200**, prefixo `/api`, sem login, só rede interna;
  - todo erro responde `{ statusCode, message: string[] }`, com uma ou mais linhas em português;
  - campo inválido diz o caminho (`itens[1].limite: ...`), no estilo de `runtime/campos.ts`;
  - campo desconhecido é erro.
- **Fora de uma grade em andamento, nenhum comando ao vMix** (spec §11.6). O serviço só lê o estado do
  vMix (`GET /api/`):
  - para armar uma grade que tem live (achar a key do input);
  - na conferência.
  
  Esse acesso é só a função `vmixEstado` das dependências.
- **Timeouts:** vMix **2000 ms**; NTV-GC **1000 ms**; Telegram **10000 ms**; ffprobe **15000 ms**.
- **Episódio:**
  - é o arquivo de vídeo mais recente da pasta, pela data de modificação;
  - é antigo quando foi modificado mais de **7 dias** antes da 00:00 do dia da grade;
  - fica congelado ao armar.
- **Conferência:** semanal na **sexta às 18:00** (configurável) e **1 h antes** do primeiro item de cada
  dia armado. "Grade não armada" também avisa 1 h antes. Uma tarefa agendada vale por **10 min** depois
  da hora e roda uma vez só.
- **Segredos.** Nenhuma resposta da API, log ou mensagem de erro repete o token do Telegram nem a URL do
  sinal de vida.
- **Testes sem rede de verdade.** Nada de vMix, NTV-GC, Telegram ou ffprobe reais: falsos das
  dependências; SQLite `:memory:` (ou arquivo em pasta temporária, nos testes de reinício).
- **Ensaio.** O ensaio de bancada (`npm run ensaio`, `ENSAIO.md`) continua funcionando.

## Foco de revisão

1. **Queda de energia no meio de uma live que já começou.** O serviço volta com os fatos guardados:
   - a live segue no ar;
   - a reserva não entra por cima;
   - avisos já mandados não saem de novo.

   Testes nas Tarefas 3 e 8.
2. **Operador troca o arquivo de um item futuro que já foi pré-carregado.** O arquivo novo vai ao ar,
   não o antigo. Uma falha do arquivo antigo não pula o item novo. Testes na Tarefa 1.
3. **Episódio copiado pela metade ou trocado depois de armar.** O ffprobe falha e armar recusa, dizendo
   qual item (Tarefa 9). A conferência acusa o arquivo que mudou depois de armar (Tarefa 11).
4. **"Assumir manual" e o serviço reinicia.** Continua manual; nunca corta por cima do operador.
   Teste na Tarefa 8.
5. **Serviço reinicia dentro da janela de uma conferência agendada.** Ela roda uma vez: não se repete
   nem se perde. Teste na Tarefa 12.

## Pendências cobertas

Do documento de pendências, seção "Plano 3":
- item 1: `trocarGrade` (Tarefa 1) e sementes de fatos e avisos (Tarefas 1 e 3). Os fatos guardados
  são sempre finitos; as chaves de aviso são texto, então `-Infinity` não aparece em nada guardado;
- item 2: registro (Tarefa 2);
- item 3: conferência (Tarefas 2 e 11);
- item 4: textos (Tarefa 2).

Ficam para o Plano 5, junto com o S2 e o ensaio:
- `observarFalha` / fim antecipado de arquivo. Aqui, a duração vem do ffprobe e a conferência acusa o
  arquivo que mudou, que eram as causas principais;
- a conferência do preset em disco (§7.1), que depende de uma amostra de preset do spike S3.

## Decisões deste plano (para o usuário revisar)

- **Duração dos vídeos pelo `ffprobe`.** "Abre e tem duração legível" (§7.1) é exatamente o que o
  ffprobe responde. A alternativa seria carregar o arquivo no vMix, e isso mexe no vMix durante a
  semana. O instalador do Plano 5 põe o `ffprobe.exe`; o caminho fica em `midia.ffprobe`.
- **Configuração continua no `playout.config.json`.** A tela de configurações (Plano 4) decide se edita
  o arquivo. Os inputs fixos podem ser título ou key, resolvidos a cada comando pelo adaptador, como
  hoje (`acharInput`); a conferência confere que eles existem.
- **Contingência é o input fixo do preset**, como no Plano 2: um vídeo ou lista em loop, mantido no
  vMix. A tela "Contingência" do §8 fica como uma explicação no Plano 4, sem lista no playout.
- **Armar:**
  - recusa se algum arquivo não abre, listando todos os itens com problema;
  - recusa se a grade já começou;
  - avisa os conflitos (R4) sem recusar.
- **Editar a grade armada:** pode mudar só o que ainda não começou. Um item que entraria num horário
  que já passou também é recusado.
- **Registro:**
  - é calculado da grade armada e dos fatos guardados, não é uma tabela à parte;
  - mostra itens e GCs (previsto, real, resultado) e os eventos: avisos, manual, armar, edição,
    conferência;
  - falhas de gravação aparecem nos eventos.
- **Conferência pedida pela tela** responde só na tela; a agendada também manda aviso.
- **Espaço em disco:** mínimo fixo configurável (`conferencia.espacoMinimoGb`, padrão **50 GB**) na pasta
  de gravação do vMix (`vmix.pastaGravacoes`), conferido só quando a grade grava.

---

### Task 1: Motor — fatos com caminho, cargas por caminho, sementes e edição da grade armada

**Arquivos:**
- Modificar:
  - `api/src/motor/tipos.ts`, `linha-do-tempo.ts` (`primeiraFalha`) e `executor.ts`;
  - `avisador.ts`, `motor.ts`, `index.ts` e `testes/fabricas.ts`.
- Criar: `api/src/motor/edicao.ts`.
- Testes: `api/src/motor/edicao.spec.ts`, `executor.spec.ts`, `motor.spec.ts`, `linha-do-tempo.spec.ts` e
  os specs que constroem `arquivoFalhou`.

**Interfaces:**
- **Fato com caminho.** `Fato` → `{ tipo: 'arquivoFalhou'; itemId: string; alvo: 'item' | 'reserva';
  caminho: string; em: Instante }`.
  - A `linhaDoTempo` só conta a falha se `caminho` é o arquivo atual daquele alvo do item.
  - O executor põe no fato o caminho da carga que falhou.
  - `fabricas.falha(itemId, alvo, hora, caminho = \`C:/videos/${itemId}.mp4\`)`.
- **Cargas por caminho.** O executor guarda o caminho de cada carga (`carregadas` e `cargasFalhas`
  viram `Map<chave, caminho>`):
  - a mesma chave com outro caminho chama `descarregar(chave)` antes de `carregar(chave, novo)`;
  - uma carga que falhou volta a ser tentada com outro caminho.
- **`Executor.acrescentarGcsDaGrade(ids: readonly string[]): void`** junta os ids aos `gcsDaGrade`.
- **Sementes e ganchos do motor:**
  ```ts
  export interface SementesMotor { fatos: readonly Fato[]; avisosEmitidos: readonly string[]; manual: boolean }
  export interface OpcoesMotor {
    sementes?: SementesMotor;
    /** Chamado a cada fato novo (não para as sementes), na ordem. */
    aoAcrescentarFatos?: (fatos: readonly Fato[]) => void;
  }
  // Motor: constructor(grade, portas, tempos = TEMPOS_PADRAO, opcoes: OpcoesMotor = {})
  ```
  - `sementes.fatos` são os primeiros `_fatos`.
  - O `ultimoSinal` de cada input é o último fato de sinal dele nas sementes.
  - `manual: true` deixa o motor nascer em manual.
- **`Avisador`:** `constructor(grade, tempos, emitidas: Iterable<string> = [])` e
  `trocarGrade(grade: GradeDoDia): void`.
- **`edicao.ts`:**
  ```ts
  export type ProblemaEdicao =
    | { tipo: 'outraData' }
    | { tipo: 'mudaOQueJaComecou'; itemId: string }
    | { tipo: 'comecariaNoPassado'; itemId: string; inicio: Instante }
    | { tipo: 'mudaGravacaoPassada'; horario: Instante };
  export class EdicaoRecusada extends Error { constructor(readonly problemas: ProblemaEdicao[]) }
  export function conferirEdicao(antiga: GradeDoDia, nova: GradeDoDia, fatos: readonly Fato[], tempos: Tempos, agora: Instante): ProblemaEdicao[];
  ```
  Regra de `conferirEdicao`:
  1. Se `nova.data` é diferente de `antiga.data`, o resultado é `outraData` e nada mais é conferido.
  2. Começaram as `k` primeiras janelas de `linhaDoTempo(antiga, fatos, tempos)` com `inicio <= agora`.
     Elas formam um prefixo, porque as janelas são sequenciais.
  3. Para `i < k`, `nova.itens[i]` precisa ser igual a `antiga.itens[i]`. A comparação é `isDeepStrictEqual`,
     de `node:util`. Se não for igual, ou se o item sumiu, o problema é `mudaOQueJaComecou` com o id antigo.
  4. Em `linhaDoTempo(nova, fatos, tempos)`, toda janela `i >= k` precisa ter `inicio > agora`. Senão, o
     problema é `comecariaNoPassado`.
  5. As ações de gravação com `horario <= agora` precisam ser as mesmas nas duas grades. Senão, o problema
     é `mudaGravacaoPassada`.
- **`Motor.trocarGrade(nova: GradeDoDia, agora: Instante): void`:**
  - grade inválida: lança `Error('grade inválida: ...')`, como o construtor;
  - `conferirEdicao` com problemas: lança `EdicaoRecusada`;
  - se aceita, troca a grade, o nominal e os inputs SRT, chama `avisador.trocarGrade` e
    `executor.acrescentarGcsDaGrade(gcs da nova)`, e invalida a linha em cache;
  - os fatos ficam: só se acrescentam fatos, nunca se apagam.
- **`Motor.grade: GradeDoDia`** (getter).

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `linha-do-tempo`: `'falha de outro caminho não derruba o item'`. Fato `arquivoFalhou` de A, `item`,
    com `caminho 'C:/videos/velho.mp4'`; o arquivo de A é `C:/videos/A.mp4` ⇒ a janela de A é `'ok'`.
  - `executor`:
    - `'caminho trocado de um arquivo carregado: descarrega o antigo e carrega o novo'`. `A:item` já está
      carregado com X; o desejado é `A:item` com Y ⇒ as chamadas, em ordem, são `descarregar A:item` e
      `carregar A:item Y`.
    - `'carga que falhou é tentada de novo com outro caminho'`.
    - `'o fato de falha leva o caminho da carga'`.
  - `edicao.spec.ts`. Grade base: A fixo 10:00 de 30 min, B em seguida de 20 min, C fixo 11:00.
    - `'item que já começou não muda'`. Às 10:10, a nova grade muda a duração de A ⇒
      `[{ tipo: 'mudaOQueJaComecou', itemId: 'A' }]`.
    - `'item futuro pode mudar'`. Às 10:10, a nova grade muda o arquivo de B ⇒ `[]`.
    - `'remover o item que já começou'`. Às 10:10 ⇒ `mudaOQueJaComecou` de A.
    - `'item novo que começaria no passado'`. Variante sem B: A termina às 10:30, contingência até C. Às
      10:40, inserir X em seguida depois de A ⇒
      `[{ tipo: 'comecariaNoPassado', itemId: 'X', inicio: h('10:30') }]`.
    - `'gravação passada não muda; futura pode'`.
    - `'outra data'` ⇒ `[{ tipo: 'outraData' }]`.
  - `motor.spec.ts`:
    - `'sementes: a live que já estava no ar continua; a reserva não entra'`. Live L, input `SRT1`,
      10:00–11:00, com reserva R. Sementes: `[sinal SRT1 presente 10:00]`. Tick às 10:30 ⇒
      `colocarNoAr` de `srt SRT1`, nunca da reserva, e nenhum aviso `reserva:L`.
    - `'sementes: aviso já emitido não sai de novo'`. Semente `semSinal:L`; a live está sem sinal há
      3 min ⇒ nenhum aviso com essa chave.
    - `'sementes: manual'`. Com `manual: true` ⇒ `motor.manual === true`, e o tick não chama o vMix.
    - `'aoAcrescentarFatos recebe os fatos novos, não as sementes'`.
    - `'trocarGrade: arquivo novo de um item futuro já pré-carregado vai ao ar'`. A fixo 10:00 de 20 min,
      B em seguida com o arquivo X, pré-carregado às 10:18. Às 10:19, `trocarGrade` com B no arquivo Y;
      tick às 10:19 ⇒ `descarregar B:item` e `carregar B:item Y`. Às 10:20 ⇒ `colocarNoAr` de
      `carregado B:item`.
    - `'trocarGrade: a falha do arquivo antigo não vale para o novo'`. Fato de falha de B (arquivo X)
      às 10:18; troca B para Y ⇒ a janela de B na linha não é `'falhou'`.
    - `'trocarGrade recusada: a grade continua a antiga'`. Lança `EdicaoRecusada`; `motor.grade` é o
      mesmo objeto de antes.
    - `'trocarGrade: GC novo conta como GC da grade'`. A troca põe `gc3` num item futuro;
      `estadoDesconhecido()` e depois tick ⇒ a chamada `sair gc3` aparece.
- [ ] **Passo 2: rodar e ver falhar.** `cd api && npx jest src/motor` ⇒ os testes novos falham.
- [ ] **Passo 3: implementar** conforme as interfaces. Os specs que montam `arquivoFalhou` à mão ganham o
  `caminho`.
- [ ] **Passo 4: rodar tudo.** `npx jest && npx tsc --noEmit -p tsconfig.json` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(motor): edição da grade armada, sementes para o reinício e cargas por caminho`.

### Task 2: Motor — registro, conflitos e textos (pendências do Plano 1)

**Arquivos:**
- Modificar: `api/src/motor/registro.ts`, `conflitos.ts`, `avisador.ts` e `motor.ts`.
- Testes: `registro.spec.ts` (novo), `conflitos.spec.ts`, `avisador.spec.ts` e `motor.spec.ts`.

**Interfaces:**
- **`LinhaRegistro`** ganha `inicioNoAr: Instante | null`.
- **`registro(grade, linha, nominal, agora)`** lança `Error('linha de outra grade')` quando `linha` ou
  `nominal` não têm uma janela por item, com o mesmo `itemId` no mesmo índice.
- **GCs no registro:**
  ```ts
  export interface LinhaRegistroGc {
    itemId: string;
    gcPadraoId: string;
    previstoInicio: Instante;
    realInicio: Instante | null;
    realFim: Instante | null;
  }
  export function registroDeGcs(grade: GradeDoDia, linha: Linha, nominal: Linha, agora: Instante): LinhaRegistroGc[];
  ```
  - Uma linha por ação de GC de cada item cuja janela terminou até `agora`, na ordem da grade e das ações.
  - `previstoInicio` é a base do GC no nominal, com a regra de `gcsEm`.
  - O real é o intervalo do GC (base, base + duração, recortado pela janela) cruzado com os segmentos em
    que a fonte própria do item (gravado ou live) está no ar.
  - Sem interseção: `realInicio` e `realFim` são `null`.
- **Conflito de gravação:**
  ```ts
  Conflito |= { tipo: 'gravacaoIncoerente'; horario: Instante; problema: 'iniciarSemParar' | 'pararSemIniciar' }
  ```
  As ações de gravação são lidas em ordem de horário:
  - `pararSemIniciar`: um `parar` sem um `iniciar` aberto antes dele;
  - `iniciarSemParar`: a última ação do dia é `iniciar`, porque a gravação seguiria depois do fim da grade.
- **`conflitos`** não acusa `invadeFixo` com `excessoMs <= 0`.
- **`Motor`:**
  - `linha()` devolve cópia (`structuredClone`); por dentro, o motor usa o cache;
  - `fatos()` devolve uma cópia do array;
  - `sinais(): Array<{ input: string; presente: boolean | null }>` dá o último sinal observado de cada
    input da grade; `null` se nunca foi observado;
  - `registroDeGcs(agora)`.
- **Textos do avisador:**
  - o resumo diz `1 item` no singular;
  - live pulada porque o próprio limite chegou antes de ela começar: janela `'pulado'` com
    `inicio >= item.limite`. Texto:
    `${hh} — live ${nome} foi pulada (o limite ${hora(limite)} chegou antes de ela começar) → ${noAr}`.
  - o gravado pulado mantém o texto de hoje.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `registro.spec.ts`:
    - `'linha do registro traz inicioNoAr da live'`: a live entra às 10:02 ⇒ `inicioNoAr === h('10:02')`;
    - `'linha de outra grade: erro'`;
    - `'GC de gravado: previsto e real'`: `programaG`, `gc1` em +5 s por 8 s ⇒ real de 12:00:05 a 12:00:13;
    - `'GC de item que foi para a reserva: real null'`.
  - `conflitos.spec.ts`:
    - `'live pulada pelo próprio limite'` ⇒ `[{ tipo: 'pulado', itemId }]`;
    - `'limite igual ao próximo fixo: sem conflito'` ⇒ `[]`;
    - `'duas lives seguidas no mesmo input: sem conflito'`;
    - `'gravado fixo que estoura o próximo fixo'`: A fixo 10:00 de 70 min, B fixo 11:00 ⇒
      `[{ tipo: 'invadeFixo', itemId: 'A', excessoMs: 600_000 }]`;
    - `'gravação iniciada e nunca parada'`;
    - `'parar sem iniciar'`.
  - `avisador.spec.ts`:
    - `'resumo com 1 item no singular'` ⇒ o texto contém `': 1 item, '`;
    - `'live pulada pelo limite: texto próprio'`.
  - `motor.spec.ts`:
    - `'linha() devolve cópia'`: mudar o retorno não muda a próxima chamada;
    - `'sinais: null antes da primeira observação'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/motor` ⇒ os testes novos falham.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(motor): registro com GCs e entrada no ar, conflitos de gravação e textos`.

### Task 3: Runtime — sementes, fatos e avisos guardados, troca de grade

**Arquivos:**
- Modificar: `api/src/runtime/runtime.ts`.
- Testes: `api/src/runtime/runtime.spec.ts`.

**Interfaces** (em `DependenciasRuntime`, todos opcionais):
```ts
/** Sementes da data, lidas quando o motor nasce. `null` ou ausente = nenhuma. */
sementes?(data: string): SementesMotor | null;
/** Fatos novos do motor da data (passado como `aoAcrescentarFatos`). */
aoAcrescentarFatos?(data: string, fatos: readonly Fato[]): void;
/** Cada aviso do motor, antes de ir para a porta de avisos. */
aoAvisar?(data: string, aviso: Aviso): void;
```
- Um gancho que lança vai para o log (uma vez por sequência) e não para o tick nem o aviso.
- `Runtime.dataEmAndamento: string | null` é a data do motor corrente.
- **`Runtime.trocarGrade(grade: GradeDoDia, agora: Instante): void`:**
  - sem motor da `grade.data`: lança `Error('nenhuma grade de <data> em andamento')`;
  - senão, chama `motor.trocarGrade` (os erros dele passam para quem chamou);
  - se os inputs das lives mudaram, cria um detector novo com os inputs novos; `ticksLiberados` não volta
    a fechar.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `'motor nasce com as sementes da data'`: semente de sinal presente da live às 10:00; primeiro ciclo às
    10:30 ⇒ `colocarNoAr` de `srt` (não da reserva).
  - `'manual nas sementes: o motor nasce em manual e não comanda o vMix'`.
  - `'fatos novos vão para aoAcrescentarFatos com a data'`.
  - `'avisos passam por aoAvisar antes da porta; aoAvisar que lança não impede o aviso'`: há log, e o
    aviso chega aos `AvisosFalsos`.
  - `'trocarGrade com live nova: detector refeito com o input novo'`: `criarDetector` chamado de novo,
    com os dois inputs.
  - `'trocarGrade sem motor da data: erro'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/runtime` ⇒ os testes novos falham.
- [ ] **Passo 3: implementar.** No `criarMotor`:
  - passa `sementes?.(data)` e um `aoAcrescentarFatos` que chama o gancho com a data;
  - embrulha `portas.avisos` para chamar `aoAvisar` antes de `enviar`.
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(runtime): sementes, ganchos de fatos e avisos e troca de grade em andamento`.

### Task 4: Serviço — NestJS, SQLite, configuração e eventos

**Arquivos:**
- Modificar:
  - `api/package.json`: dependências da Stack, e o script `"servico": "node dist/main.js"`;
  - `api/src/runtime/config.ts`, `api/exemplos/playout.config.json` e `api/src/runtime/ensaio.ts` (exportar
    `lerJson`).
- Criar:
  - `api/src/main.ts`;
  - `api/src/servico/app.ts`, `dependencias.ts`, `banco.ts`, `evento.entity.ts`, `eventos.service.ts`,
    `saude.controller.ts`, `erros.ts`;
  - `api/src/servico/testes/app-de-teste.ts`.
- Testes: `api/src/servico/app.spec.ts` e `api/src/runtime/config.spec.ts`.

**Interfaces:**
- **Configuração.** `ConfigPlayout` ganha campos, com estes padrões:
  ```ts
  servico: { porta: number /* 3200 */; banco: string /* 'dados/playout.sqlite' */ };
  midia: { ffprobe: string /* 'ffprobe' */ };
  vmix: { ...; pastaGravacoes: string | null /* null */ };
  conferencia: { semanal: { diaSemana: number /* 5 */; horario: string /* '18:00' */ }; espacoMinimoGb: number /* 50 */ };
  ```
  Campo inválido dá erro com o caminho:
  - `diaSemana` precisa ser um inteiro de 0 (domingo) a 6;
  - `horario` precisa ser `HH:MM`;
  - `porta` precisa ser um inteiro de 1 a 65535;
  - `espacoMinimoGb` precisa ser um número ≥ 0.
- **Dependências do serviço.** `servico/dependencias.ts`:
  ```ts
  export const DEPENDENCIAS = Symbol('DEPENDENCIAS');
  export interface DependenciasServico {
    relogio: () => Instante;
    log: Registrador;
    // As tarefas seguintes acrescentam campos aqui.
  }
  export function criarDependencias(config: ConfigPlayout, log: Registrador): DependenciasServico;
  ```
  `criarDependencias` monta as dependências reais.
- **App.** `servico/app.ts`:
  ```ts
  export interface OpcoesApp {
    config: ConfigPlayout;
    banco: string;                                  // ':memory:' nos testes
    dependencias?: Partial<DependenciasServico>;    // troca as reais (testes)
    lacos?: boolean;                                // liga runtime e agenda; padrão true
  }
  export function criarApp(opcoes: OpcoesApp): Promise<INestApplication>;
  ```
  - Devolve o app iniciado (`init`), sem `listen`.
  - Prefixo `api`.
  - Um `AppModule` dinâmico com `TypeOrmModule.forRoot({ type: 'better-sqlite3', database, synchronize: true, entities: ENTIDADES })`.
- **Banco.** `servico/banco.ts`: `export const ENTIDADES = [Evento]`. Cada tarefa seguinte acrescenta a
  sua entidade.
- **Evento.** `Evento` (tabela `eventos`):
  - `id` inteiro automático;
  - `data` `varchar(10)`: a data da grade a que se refere;
  - `em` `integer`: epoch ms;
  - `tipo` `varchar`: `'aviso' | 'manual' | 'retomar' | 'armar' | 'desarmar' | 'edicao' | 'conferencia' | 'agenda'`;
  - `chave` `varchar` nulo;
  - `texto` `text`.
- **`EventosService`:**
  - `registrar(e: { data; em; tipo; chave?; texto }): Promise<void>`;
  - `daData(data): Promise<Evento[]>`, em ordem de `em` e depois `id`;
  - `existeChave(chave): Promise<boolean>`.
- **Erros.** `servico/erros.ts`: `falhar(status: 400 | 404 | 409 | 422, linhas: string | string[]): never`.
  Lança `HttpException` com `{ statusCode, message: string[] }`.
- **`GET /api/saude`** responde `{ ok: true, versao: <version do package.json> }`.
- **`GET /api/configuracao`** devolve a configuração para a tela do Plano 4, sem segredos:
  - `telegram` vira `{ configurado: boolean }`, sem token nem chatId;
  - `sinalDeVida` vira `{ configurado: boolean }`, sem a URL;
  - o resto vai como está.
- **`main.ts`:**
  - `--config <arquivo>` (padrão `playout.config.json` na pasta atual) e `lerJson`;
  - cria a pasta do banco;
  - `criarApp`, `enableShutdownHooks`, `listen(config.servico.porta, '0.0.0.0')`;
  - log `NTV Playout ouvindo na porta 3200`;
  - erro na partida: mensagem e código 1.
- **`testes/app-de-teste.ts`:**
  - `criarAppDeTeste(opcoes?: { agora?: string; config?: Partial<ConfigPlayout>; dependencias?: Partial<DependenciasServico>; banco?: string })`;
  - devolve `{ app, http, relogio: { agora: Instante; avancar(ms: number): void }, fechar() }`;
  - `agora` é um ISO com fuso; padrão `'2026-12-10T12:00:00-03:00'`, uma quinta;
  - `lacos: false`; `http` é o `supertest(app.getHttpServer())`.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `app.spec.ts`:
    - `'GET /api/saude responde ok'`;
    - `'GET /api/configuracao sem token nem URL do sinal de vida'`: com os dois configurados, o corpo da
      resposta não contém nenhum dos dois textos;
    - `'rota que não existe: 404'`;
    - `'eventos: registrar e ler em ordem'`, pelo serviço do app.
  - `config.spec.ts`:
    - `'campos novos têm padrão'`;
    - `'conferencia.semanal.diaSemana 7: erro com o caminho'`;
    - `'servico.porta inválida: erro'`.
- [ ] **Passo 2: instalar e ver falhar.** `npm install` com as dependências da Stack.
  - Se o npm bloquear o script de instalação do `better-sqlite3`, rodar
    `npm install-scripts approve better-sqlite3` e `npm rebuild better-sqlite3`.
  - Depois, `npx jest src/servico src/runtime/config` ⇒ os testes novos falham.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: conferir.**
  - `npx jest && npm run build` ⇒ tudo passa, e `dist/main.js` existe.
  - `pureza.spec.ts` passa.
- [ ] **Passo 5: commit** `feat(servico): esqueleto NestJS com SQLite, configuração do serviço e eventos`.

### Task 5: Mídia — duração pelo ffprobe e escolha do episódio

**Arquivos:**
- Criar:
  - `api/src/midia/leitor-de-midia.ts`, `arquivos.ts`, `episodio.ts` e os specs deles;
  - `api/src/grades/horarios.ts` e `horarios.spec.ts`. Ficam em `grades/`, que as tarefas seguintes usam,
    mas nascem aqui porque `episodioAntigo` precisa de `instante`.
- Modificar: `servico/dependencias.ts`, que ganha `midia` e `arquivos`.

**Interfaces:**
```ts
export interface LeitorDeMidia {
  /** Duração em ms; rejeita com o motivo se o arquivo não existe, não abre ou não tem duração legível. */
  duracaoMs(caminho: string): Promise<number>;
}
export type Executar = (arquivo: string, args: readonly string[], opcoes: { timeoutMs: number }) => Promise<string>;
export class LeitorFfprobe implements LeitorDeMidia {
  constructor(opcoes: { ffprobe: string; timeoutMs: number; executar?: Executar });
}
export interface InfoArquivo { caminho: string; modificadoEm: number; tamanho: number }
export interface SistemaDeArquivos {
  info(caminho: string): Promise<InfoArquivo>;
  /** Só arquivos, sem subpastas. */
  listar(pasta: string): Promise<InfoArquivo[]>;
  /** Bytes livres no disco da pasta. */
  espacoLivre(pasta: string): Promise<number>;
}
export class ArquivosDoDisco implements SistemaDeArquivos {}
export type Origem = { tipo: 'arquivo'; caminho: string } | { tipo: 'pasta'; caminho: string };
export interface Episodio extends InfoArquivo { duracaoMs: number }
export const EXTENSOES_DE_VIDEO: readonly string[];
export function escolherEpisodio(arquivos: SistemaDeArquivos, pasta: string): Promise<InfoArquivo>;
export function resolverOrigem(origem: Origem, arquivos: SistemaDeArquivos, midia: LeitorDeMidia): Promise<Episodio>;
export function episodioAntigo(ep: InfoArquivo, data: string): boolean;
// grades/horarios.ts
export type Horario = string; // 'HH:MM:SS'
export function instante(data: string, horario: Horario): Instante;  // −03:00
export function horarioDe(t: Instante): Horario;
export function dataDe(t: Instante): string;
export function diaDaSemana(data: string): number;       // 0 = domingo
export function somarDias(data: string, dias: number): string;
export function lerData(valor: unknown, caminho: string): string;    // AAAA-MM-DD que existe
```

**Valores e regras:**
- `EXTENSOES_DE_VIDEO`, comparadas sem diferença de maiúsculas: `.mp4 .mov .mxf .m4v .avi .mkv .ts .mts .m2ts .mpg .mpeg .wmv`.
- **`escolherEpisodio`:**
  - ignora nomes começados por `.` ou `~$` e terminados em `.part` ou `.tmp`;
  - fica com o `modificadoEm` maior; no empate, o nome maior;
  - sem vídeo, rejeita com `Error('a pasta "<pasta>" não tem nenhum vídeo')`.
- **`episodioAntigo`:** `instante(data, '00:00:00') - modificadoEm > 7 * 86_400_000`.
- **`LeitorFfprobe`:**
  - chama `ffprobe` com
    `['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', caminho]`;
  - converte `"1710.123000\n"` em `1710123` (arredondado);
  - `executar` padrão: `execFile` com `{ timeout, windowsHide: true }`.
- **Erros do ffprobe:**

  | Situação | Mensagem |
  |---|---|
  | `ENOENT` do executável | `ffprobe não encontrado ("<ffprobe>"); confira midia.ffprobe na configuração` |
  | saída ≠ 0 | `o arquivo "<caminho>" não abriu: <primeira linha do stderr>` |
  | `N/A` ou ≤ 0 | `o arquivo "<caminho>" não tem duração legível` |
  | estouro do tempo | `ffprobe não respondeu em 15 s` |

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - Com um `executar` falso: os argumentos exatos, a conversão e cada erro da tabela.
  - `ArquivosDoDisco`, em pasta temporária (`mkdtemp`, com `utimes` para as datas): `listar` sem
    subpasta, `info` e `espacoLivre > 0`.
  - `escolherEpisodio` com um sistema de arquivos falso: o mais recente, o empate, os ignorados e a
    pasta vazia.
  - `'episodioAntigo: 7 dias exatos não é antigo; 7 dias + 1 ms é'`.
  - `horarios.spec.ts`:
    - `instante('2026-12-12', '06:00:00') === Date.parse('2026-12-12T06:00:00-03:00')`;
    - `horarioDe` e `dataDe` são o inverso de `instante`;
    - `diaDaSemana('2026-12-12') === 6`;
    - `somarDias('2026-12-31', 1) === '2027-01-01'`;
    - `lerData` recusa `'2026-02-30'` com o caminho.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/midia src/grades` ⇒ os testes falham.
- [ ] **Passo 3: implementar.** `criarDependencias` põe `new LeitorFfprobe({ ffprobe: config.midia.ffprobe, timeoutMs: 15_000 })`
  e `new ArquivosDoDisco()`.
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(midia): duração pelo ffprobe e episódio mais recente da pasta`.

### Task 6: Grade modelo

**Arquivos:**
- Criar:
  - `api/src/grades/tipos.ts`, `leitura.ts`, `validacao.ts`;
  - `api/src/grades/modelo.entity.ts`, `modelos.service.ts`, `modelos.controller.ts`;
  - `api/src/runtime/textos-da-grade.ts` (`descreverProblema`, que sai de `ensaio.ts`).
- Testes: `api/src/grades/leitura.spec.ts` e `modelos.spec.ts` (HTTP).

**Interfaces** (`Horario` e as funções de horário vêm de `grades/horarios.ts`, da Tarefa 5):
```ts
// grades/tipos.ts
interface ItemModeloBase {
  id: string; nome: string;
  inicio: { tipo: 'fixo'; horario: Horario } | { tipo: 'emSeguida' };
  transicao: Transicao; gravar: boolean; gcs: AcaoGc[];
}
export interface ItemModeloGravado extends ItemModeloBase { tipo: 'gravado'; origem: Origem }
export interface ItemModeloLive extends ItemModeloBase { tipo: 'live'; input: string; limite: Horario; reserva: Origem | null }
export type ItemModelo = ItemModeloGravado | ItemModeloLive;
export interface GravacaoModelo { horario: Horario; comando: 'iniciar' | 'parar' }
export interface ModeloDoDia { diaSemana: number; itens: ItemModelo[]; gravacoes: GravacaoModelo[] }
// grades/leitura.ts
export function lerItens(json: unknown, caminho: string): ItemModelo[];
export function lerGravacoes(json: unknown, caminho: string): GravacaoModelo[];
// grades/validacao.ts
export function problemasDosItens(itens: ItemModelo[], gravacoes: GravacaoModelo[]): string[];
```

**Leitura** (campo desconhecido é erro com o caminho):
- `id` opcional: sem id, gera 8 hex com `randomUUID().slice(0, 8)`, único na lista.
- `nome` obrigatório.
- Horário `HH:MM` vira `HH:MM:SS`.
- `transicao`: `{tipo:'corte'}`, `{tipo:'fade', duracaoMs: inteiro > 0}` ou `{tipo:'stinger', numero: 1..4}`.
- `gcs[]`: `deslocamentoMs` é um inteiro ≥ 0 e `duracaoMs` é um inteiro > 0.
- `gravar` tem padrão `false`; `gcs` e `gravacoes`, `[]`.
- `congelado` é aceito e ignorado: a tela manda de volta o que leu.
- Live com início fixo e `limite <= inicio`:
  `itens[i].limite: o limite precisa ser depois do início (nada passa da meia-noite)`.

**Validação.** `problemasDosItens` monta uma `GradeDoDia` provisória:
- data `'2000-01-01'`, cada origem com `duracaoMs: 60_000`;
- roda `validarGrade` e devolve `descreverProblema` de cada problema, sem repetir;
- lista vazia devolve `[]`.

**Tabela `modelos`:** `diaSemana` (inteiro, chave), `itens` (simple-json), `gravacoes` (simple-json),
`atualizadoEm` (inteiro).

**Rotas:**
- **`GET /api/modelos`:** os 7 dias, de 0 a 6; um dia sem modelo vem com listas vazias.
- **`GET /api/modelos/:dia`.**
- **`PUT /api/modelos/:dia`**, corpo `{ itens, gravacoes? }`: devolve o modelo salvo, com os ids.
  - `dia` fora de 0..6: 400 `dia da semana inválido: use 0 (domingo) a 6 (sábado)`.
  - Problemas: 400 com as linhas.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `'PUT e GET devolvem o modelo com ids gerados'`.
  - `'campo desconhecido: 400 com o caminho'`: o campo `itens[0].trasicao` ⇒ `message` contém
    `'itens[0].trasicao: campo desconhecido'`.
  - `'primeiro item em seguida: 400'` ⇒ contém `'o primeiro item da grade precisa ter horário fixo'`.
  - `'horário HH:MM vira HH:MM:SS'`.
  - `'limite antes do início: 400'`.
  - `'id repetido: 400'`.
  - `'dia 7: 400'`.
  - `'itens vazios: o dia fica sem modelo'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/grades` ⇒ os testes falham.
- [ ] **Passo 3: implementar.** Acrescentar `ModeloDoDia` a `ENTIDADES`. O `ensaio.ts` passa a importar
  `descreverProblema` de `textos-da-grade.ts`.
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(grades): grade modelo por dia da semana`.

### Task 7: Grade do dia — gerar, editar o rascunho e ver a prévia

**Arquivos:**
- Criar: `api/src/grades/grade.entity.ts`, `grades.service.ts`, `grades.controller.ts` e `para-o-motor.ts`.
- Modificar: `grades/tipos.ts`.
- Testes: `api/src/grades/grades.spec.ts` (HTTP) e `para-o-motor.spec.ts`.

**Interfaces:**
```ts
export type Congelado =
  | { tipo: 'gravado'; arquivo: Episodio }
  | { tipo: 'live'; inputKey: string; reserva: Episodio | null };
export type ItemDia = ItemModelo & { congelado: Congelado | null };
export interface GradeSalva { data: string; armada: boolean; armadaEm: number | null; itens: ItemDia[]; gravacoes: GravacaoModelo[] }
export function gerarGrade(modelo: ModeloDoDia, data: string): GradeSalva;   // congelado null, não armada
/** Lança se algum item não tem `congelado`. */
export function paraGradeDoMotor(grade: GradeSalva): GradeDoDia;
export interface Previa {
  itemId: string;
  arquivo: InfoArquivo | null;
  antigo: boolean;
  erro: string | null;
  reserva: { arquivo: InfoArquivo | null; antigo: boolean; erro: string | null } | null;
}
```
- **`paraGradeDoMotor`:**
  - os horários usam `instante(data, ...)`;
  - o gravado leva `arquivo: { caminho, duracaoMs }` do congelado;
  - a live leva `inputSrt = inputKey` e `reserva` do congelado;
  - as gravações viram `acoesGravacao`.
- **Tabela `grades`:** `data` (`varchar(10)`, chave), `armada` (bool), `armadaEm` (inteiro nulo), `itens`
  (simple-json), `gravacoes` (simple-json), `atualizadoEm` (inteiro).

**Rotas** (`:data` precisa ser uma data que existe; senão 400):
- **`GET /api/grades?de=&ate=`:**
  - lista `[{ data, armada, itens: <n>, primeiro: Horario | null }]` em ordem de data;
  - `de` e `ate` são obrigatórios, com até 31 dias de intervalo.
- **`GET /api/grades/:data`:**
  - devolve `{ grade: GradeSalva, previa: Previa[] }`;
  - a prévia sem ffprobe: a pasta usa `escolherEpisodio`, o arquivo usa `info`; a armada usa o
    `congelado`;
  - `antigo` é `episodioAntigo(..., data)`; um erro de arquivo vai em `erro` e o GET responde 200;
  - sem grade: 404 `não há grade de <dia da semana> DD/MM`.
- **`POST /api/grades/:data/gerar`**, corpo `{ substituir?: boolean }`, gera a grade do modelo de
  `diaDaSemana(data)`:

  | Situação | Resposta |
  |---|---|
  | modelo vazio | 404 `não há modelo para <dia da semana>` |
  | grade já existe e não manda substituir | 409 |
  | grade armada (mesmo com `substituir`) | 409 |

- **`PUT /api/grades/:data`**, corpo `{ itens, gravacoes? }`:
  - com a grade não armada, valida como o modelo, salva com `congelado: null` e devolve a grade;
  - com a grade armada, nesta tarefa responde 409 `desarme a grade para editar` (a Tarefa 9 troca
    isso).
- **`DELETE /api/grades/:data`:** 404 se a grade não existe; 409 se está armada.
- **Dias da semana nas mensagens:** domingo, segunda, terça, quarta, quinta, sexta, sábado.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `'gerar copia o modelo do dia da semana'`: o modelo do dia 6 e a data `2026-12-12`.
  - `'gerar sem modelo: 404'`.
  - `'gerar de novo: 409; com substituir, troca'`.
  - `'prévia: episódio mais recente da pasta, marcado como antigo'`, com `arquivos` falso.
  - `'prévia com pasta vazia: erro no item, GET 200'`.
  - `'PUT do rascunho valida como o modelo'`.
  - `'DELETE de grade armada: 409'`: grade armada gravada direto no repositório.
  - `'lista entre datas'`.
  - `'paraGradeDoMotor: horários em −03:00 e arquivo do congelado'`.
  - `'paraGradeDoMotor sem congelado: erro'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/grades` ⇒ os testes falham.
- [ ] **Passo 3: implementar.** Acrescentar a entidade a `ENTIDADES`.
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(grades): grade do dia gerada do modelo, rascunho e prévia dos episódios`.

### Task 8: No ar — o runtime dentro do serviço

**Arquivos:**
- Criar:
  - `api/src/runtime/montagem.ts`: `montarAdaptadores` e `montarRuntime`, que saem de `montarEnsaio`;
  - `api/src/no-ar/fato.entity.ts`, `grades-no-ar.ts`, `playout.service.ts`, `no-ar.controller.ts`;
  - `api/src/servico/testes/runtime-de-teste.ts`.
- Modificar: `runtime/ensaio.ts` (usa `montagem.ts`) e `servico/dependencias.ts`.
- Testes: `api/src/no-ar/grades-no-ar.spec.ts` e `no-ar.spec.ts` (HTTP).

**Interfaces:**
```ts
// runtime/montagem.ts
export interface Adaptadores {
  cliente: ClienteVmix; vmix: AdaptadorVmix; gc: AdaptadorGc; telegram: AvisosTelegram | null;
  avisos: PortaAvisos; snapshots: SnapshotsVmix; sinalDeVida: SinalDeVida | null;
}
export function montarAdaptadores(config: ConfigPlayout, deps: { log: Registrador; telegramUrlBase?: string }): Adaptadores;
export type GanchosRuntime = Pick<DependenciasRuntime, 'sementes' | 'aoAcrescentarFatos' | 'aoAvisar'>;
export function montarRuntime(config: ConfigPlayout, a: Adaptadores, fonte: FonteDeGrades, ganchos: GanchosRuntime, log: Registrador): Runtime;
// DependenciasServico ganha:
avisos: PortaAvisos;                       // a mesma fila do runtime e da conferência
criarRuntime(fonte: FonteDeGrades, ganchos: GanchosRuntime): Runtime;
ligar(): void; desligar(): void;           // fila do Telegram
// criarDependencias chama montarAdaptadores uma vez só; criarRuntime e os campos das tarefas
// seguintes (vmixEstado, gcs, telegram) usam esses mesmos adaptadores.
// no-ar/grades-no-ar.ts — memória das grades armadas para o runtime (síncrona e barata)
export class GradesNoAr implements FonteDeGrades {
  constructor(tempos: Tempos);
  definir(data: string, grade: GradeDoDia | null, sementes: SementesMotor): void;
  gradeEm(agora: Instante): GradeDoDia | null;
  sementes(data: string): SementesMotor | null;
  acrescentarFatos(data: string, fatos: readonly Fato[]): void;
  acrescentarAviso(data: string, chave: string): void;
  definirManual(data: string, manual: boolean): void;
}
```
- **`gradeEm(agora)`:**
  - com `hoje = dataDe(agora)` e `ontem = somarDias(hoje, -1)`:
    - se a grade de ontem está armada e `agora < fim nominal dela + PRAZO_PARA_FECHAR_A_GRADE_MS`,
      devolve a de ontem;
    - senão, se a de hoje está armada, devolve a de hoje;
    - senão, `null`;
  - o fim nominal é o maior `fim` de `planoNominal`, calculado em `definir`.
- **Tabela `fatos`:** `id` (automático), `data` (`varchar(10)`), `fato` (simple-json).

**`PlayoutService`:**
- **Partida (`onModuleInit`):**
  - carrega, de ontem em diante, toda grade armada com `paraGradeDoMotor`, os fatos e as sementes;
  - `avisosEmitidos` são as chaves dos eventos `aviso` da data;
  - `manual` é verdadeiro se o último evento `manual`/`retomar` da data é `manual`;
  - cria o runtime com `criarRuntime(gradesNoAr, ganchos)`;
  - com `lacos`, chama `ligar()` e `runtime.iniciar()`.
- **Ganchos:**
  - `aoAcrescentarFatos` grava na tabela e na memória;
  - `aoAvisar` grava o evento `aviso` (com chave) e a chave na memória;
  - uma gravação que falha vai para o log e não lança.
- **Métodos:**
  - `recarregar(data): Promise<void>`: as Tarefas 9 e seguintes chamam depois de mudar uma grade;
  - `dataEmAndamento`;
  - `trocarGrade(grade, agora)`;
  - `onApplicationShutdown`: `runtime.parar()` e `desligar()`.
- **`runtime-de-teste.ts`:** `criarRuntimeDeTeste()` devolve `{ criarRuntime, vmix: VmixFalso, gc: GcFalso, avisos: AvisosFalsos, sinais }`.
  - Detector falso: `sinais.definir(input, presente)` decide na próxima leitura.
  - Os laços ficam desligados; o teste chama `runtime.ciclo(t)` e `runtime.lerSinais(t)`.

**Rotas:**
- **`GET /api/no-ar`** devolve:
  ```ts
  {
    agora: number;
    data: string | null;
    manual: boolean;
    noAr: string | null;  // descreverNoAr
    atual: { itemId: string | null; nome: string | null; fonte: Fonte['tipo']; inicio: number; fim: number } | null;
    proximo: { itemId: string; nome: string; inicio: number } | null;
    sinais: Array<{ input: string; presente: boolean | null }>;
  }
  ```
  Sem motor, `data` é `null`.
- **`POST /api/no-ar/assumir-manual`:**
  - sem motor: 409 `nenhuma grade no ar`;
  - com motor: `motor.assumirManual()`, evento `manual` (`HHhMM — operador assumiu o manual`) e a resposta
    do GET.
- **`POST /api/no-ar/retomar`:**
  - `motor.retomar()` e `runtime.marcarEstadoDesconhecido()`;
  - evento `retomar` (`HHhMM — automação retomada pelo relógio`).

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `grades-no-ar.spec.ts`:
    - `'prefere a grade de ontem até o fim dela + 30 min'`;
    - `'sem grade armada: null'`.
  - `no-ar.spec.ts`. Banco em arquivo de pasta temporária; grade armada gravada direto, com congelado.
    - `'fatos e avisos vão para o banco com a data'`.
    - `'serviço que reinicia no meio da live: segue a live, sem reserva nem aviso repetido'`:
      1. sinal presente às 10:00, depois ciclo;
      2. `fechar()`;
      3. novo app com o mesmo banco às 10:30, depois ciclo.

      ⇒ `colocarNoAr` de `srt`, e nenhum aviso com chave já emitida.
    - `'manual guarda e sobrevive ao reinício'`.
    - `'sem grade: GET /api/no-ar com data null; assumir-manual 409'`.
    - `'GET /api/no-ar mostra o item atual e o próximo'`.
  - `ensaio.spec.ts` continua passando, sem mudar.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/no-ar src/runtime` ⇒ os testes novos falham.
- [ ] **Passo 3: implementar.** Acrescentar `FatoSalvo` a `ENTIDADES`.
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(no-ar): runtime no serviço com fatos, avisos e manual guardados`.

### Task 9: Armar, desarmar e editar a grade armada

**Arquivos:**
- Criar:
  - `api/src/adaptadores/vmix/inputs.ts`: `procurar`, `resolverInput` e `listarInputs`, que saem de
    `ensaio.ts`;
  - `api/src/grades/resolucao.ts`, `textos.ts`;
  - `api/src/servico/vmix.controller.ts`.
- Modificar: `grades.service.ts`, `grades.controller.ts`, `runtime/ensaio.ts` e `servico/dependencias.ts`.
- Testes: `api/src/grades/armar.spec.ts` (HTTP) e `api/src/grades/textos.spec.ts`.

**Interfaces:**
```ts
// DependenciasServico ganha:
vmixEstado: () => Promise<EstadoVmix>;     // só leitura (ClienteVmix.estado)
// grades/resolucao.ts
export function congelar(item: ItemModelo, ctx: { arquivos: SistemaDeArquivos; midia: LeitorDeMidia; estado: EstadoVmix | null }): Promise<Congelado>;
// grades/textos.ts — usados ao armar e na conferência (Tarefa 11)
export function textoDoConflito(c: Conflito, grade: GradeDoDia): string;
```
- `congelar` só usa o `estado` com live: `resolverInput(estado, item.input)`.
- **`textoDoConflito`:**

  | Conflito | Texto |
  |---|---|
  | `invadeFixo` de gravado | `"<nome>" passa das HHhMM em N min` (N arredondado para cima; HHhMM é o fim da janela) |
  | `invadeFixo` de live | `live "<nome>": o limite HHhMM passa do próximo fixo (HHhMM)` |
  | `pulado` | `"<nome>" não cabe antes do próximo fixo e vai ser pulado` |
  | `gravacaoIncoerente` `iniciarSemParar` | `gravação das HHhMM: iniciada e nunca parada` |
  | `gravacaoIncoerente` `pararSemIniciar` | `gravação das HHhMM: parar sem iniciar antes` |

- **`GET /api/vmix/inputs`:** lista os inputs do vMix para a tela escolher o input da live, só leitura.
  - Devolve `[{ numero, key, titulo, tipo }]` em ordem de número; os inputs `PO·` ficam de fora.
  - Se `vmixEstado` falhar: 422 `vMix não respondeu (<motivo>)`.

**Regras de `POST /api/grades/:data/armar`:**
1. Sem grade: 404. Já armada: 409 `a grade já está armada`.
2. Se `agora >= início do primeiro item`: 409 `a grade de DD/MM já começou às HHhMM; armar agora assumiria
   o vMix no meio dela. Tire os itens que já passaram e arme de novo`.
3. Só com live na grade, chama `vmixEstado()` uma vez. Se falhar: 422
   `vMix não respondeu (<motivo>); as lives precisam do vMix para achar o input`.
4. Congela todos os itens, juntando os erros. Algum erro: 422 com uma linha `"<nome>": <motivo>` por erro.
5. `validarGrade` da grade do motor com problemas: 400 com `descreverProblema`.
6. Salva `armada: true`, `armadaEm: agora` e os congelados.
7. Registra o evento `armar`: `HHhMM — grade de <dia da semana> DD/MM armada (N itens)`.
8. Chama `playout.recarregar(data)`.
9. Responde 200 `{ grade, conflitos: string[] }`, com os textos de `textoDoConflito`.

**Regras de `POST /api/grades/:data/desarmar`:**
- não armada: 409;
- `playout.dataEmAndamento === data`: 409 `a grade está no ar; use Assumir manual`;
- senão: `armada: false`, todo `congelado: null`, evento `desarmar` e `recarregar`.

**Regras de `PUT /api/grades/:data` com a grade armada:**
1. Lê os itens novos.
2. Cada item com o mesmo id e os mesmos campos do modelo, comparados sem o `congelado`, fica com o
   congelado guardado e não chama o ffprobe de novo. Os outros são congelados agora.
3. Roda `conferirEdicao(antiga, nova, fatos da data, tempos, agora)`. Com problemas: 409, uma linha por
   problema:
   - `mudaOQueJaComecou`: `"<nome>" já começou e não pode mudar`;
   - `comecariaNoPassado`: `"<nome>" começaria às HHhMM, que já passou`;
   - `mudaGravacaoPassada`: `a gravação das HHhMM já passou e não pode mudar`.
4. Se `dataEmAndamento === data`, chama `playout.trocarGrade(nova, agora)`. `EdicaoRecusada` responde 409
   com os mesmos textos.
5. Salva e registra o evento `edicao`: `HHhMM — grade de DD/MM editada`.
6. Chama `recarregar` e devolve a grade.

**Regras de `POST /api/grades/:data/itens/:id/reescolher`:**
- grade armada; item que não existe: 404;
- item sem origem `pasta`, nem no item nem na reserva: 400 `o item não vem de uma pasta`;
- senão, congela de novo as origens de pasta e segue o caminho do PUT da grade armada.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `'armar congela o episódio da pasta, a duração do ffprobe e a key do input da live'`.
  - `'armar com dois arquivos que não abrem: 422 com os dois itens'`.
  - `'armar sem live não lê o vMix'`: o `vmixEstado` falso conta zero chamadas.
  - `'armar com live e vMix fora: 422'`.
  - `'armar grade que já começou: 409'`.
  - `'desarmar a grade no ar: 409'`.
  - `'editar a armada: item futuro troca de arquivo e o motor em andamento recebe a grade nova'`.
    `runtime.motor.grade` tem o caminho novo.
  - `'editar a armada: item que já começou dá 409 com o nome'`.
  - `'edição sem mudança no item mantém o congelado'`: o ffprobe falso não é chamado de novo.
  - `'reescolher pega o episódio mais novo da pasta'`.
  - `'armar devolve os conflitos em texto'`: A fixo 13:00 de 36 min, B fixo 13:30 ⇒
    `conflitos` contém `'"A" passa das 13h30 em 6 min'`.
  - `textos.spec.ts`: um teste por linha da tabela de `textoDoConflito`.
  - `'GET /api/vmix/inputs: lista sem os PO·; vMix fora dá 422'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/grades src/servico` ⇒ os testes falham.
- [ ] **Passo 3: implementar.** `criarDependencias` põe `vmixEstado: () => cliente.estado()`, usando o
  cliente de `montarAdaptadores`.
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa, inclusive `ensaio.spec.ts`.
- [ ] **Passo 5: commit** `feat(grades): armar, desarmar e editar a grade armada`.

### Task 10: Registro do que foi ao ar

**Arquivos:**
- Criar: `api/src/registro/registro.service.ts`, `registro.controller.ts` e `csv.ts`.
- Testes: `api/src/registro/registro.spec.ts` (HTTP) e `csv.spec.ts`.

**Interfaces:**
```ts
// GET /api/registro/:data
{
  data: string;
  itens: Array<{ itemId; nome; tipo: 'gravado' | 'live'; previstoInicio: Horario; previstoFim: Horario; realInicio: Horario; realFim: Horario; noArDesde: Horario | null; desfecho: Desfecho; resultado: string }>;
  gcs: Array<{ itemId; item: string; gc: string; previsto: Horario; realInicio: Horario | null; realFim: Horario | null; resultado: 'ok' | 'não foi ao ar' | 'falhou' }>;
  eventos: Array<{ em: Horario; tipo: string; texto: string }>;
}
// GET /api/registro/:data/csv → text/csv; charset=utf-8
export function paraCsv(linhas: string[][]): string;   // BOM + ';' + CRLF
```

**Regras:**
- **Fonte:** a grade armada da data (`paraGradeDoMotor`) e os fatos da data. Com elas, `linhaDoTempo`,
  `planoNominal`, `registro(agora)` e `registroDeGcs(agora)`.
- **Sem grade armada:** 404 `a grade de DD/MM não foi armada`.
- **`resultado` dos itens:**

  | Desfecho | Texto |
  |---|---|
  | `ok` | `ok` |
  | `limite` | `ok (limite)` |
  | `encerrada` | `encerrada antes do limite` |
  | `cortadoPorFixo` | `cortado pelo fixo` |
  | `pulado` | `pulado` |
  | `falhou` | `falhou` |
  | `semSinal` | `sem sinal (contingência)` |
  | `reserva` | `reserva` |

- **`resultado` dos GCs:**
  - `falhou` se há evento `aviso` com chave `gc:<gc>:<itemId>`;
  - senão, `não foi ao ar` se `realInicio` é `null`;
  - senão, `ok`.
- **CSV:**
  - cabeçalho `tipo;nome;previsto início;previsto fim;real início;real fim;no ar desde;resultado`;
  - linhas `item` e depois `gc`; numa linha de GC, `nome` é `<item> — GC <gc>` e o fim previsto fica
    vazio;
  - campo com `;`, `"` ou quebra de linha vai entre aspas, com `""` para cada aspa;
  - `Content-Disposition: attachment; filename="registro-AAAA-MM-DD.csv"`.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `'registro de grade passada: previsto, real e resultado'`.
  - `'item ainda no ar não aparece'`.
  - `'GC que falhou aparece como falhou'`.
  - `'eventos em ordem, com hora'`.
  - `'sem grade armada: 404'`.
  - `'CSV com BOM, ponto e vírgula e aspas escapadas'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/registro` ⇒ os testes falham.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(registro): registro por item e GC, eventos e exportação CSV`.

### Task 11: Conferência

**Arquivos:**
- Criar: `api/src/conferencia/conferencia.ts`, `conferencia.service.ts`, `conferencia.controller.ts` e
  `textos.ts`.
- Modificar:
  - `api/src/adaptadores/ntv-gc.ts`: `listar()`;
  - `api/src/adaptadores/telegram.ts`: `conferir()`;
  - `servico/dependencias.ts`.
- Testes: `api/src/conferencia/conferencia.spec.ts`, `ntv-gc.spec.ts` e `telegram.spec.ts`.

**Interfaces:**
```ts
AdaptadorGc.listar(): Promise<Array<{ id: string; nome: string | null; ativo: boolean }>>;  // GET {url}/gcs-padrao
AvisosTelegram.conferir(): Promise<void>;   // GET {urlBase}/bot{token}/getMe; erro nunca leva o token
// DependenciasServico ganha:
gcs: { listar(): Promise<Array<{ id: string; nome: string | null; ativo: boolean }>> };
telegram: { conferir(): Promise<void> } | null;
export interface ResultadoConferencia { data: string; em: Instante; problemas: string[]; observacoes: string[] }
export function textoDaConferencia(r: ResultadoConferencia): string;
// ConferenciaService
conferir(data: string, opcoes: { avisar: boolean }): Promise<ResultadoConferencia>;
servicos(): Promise<EstadoDosServicos>;
export interface EstadoDosServicos {
  vmix: { ok: boolean; motivo: string | null };
  ntvGc: { ok: boolean; motivo: string | null };
  telegram: { ok: boolean; motivo: string | null } | null;   // null = não configurado
}
```

**Rotas:**
- **`POST /api/conferencia`**, corpo `{ data }`: responde o `ResultadoConferencia`, sem aviso (`avisar: false`).
- **`GET /api/servicos`:** para a tela "No ar".
  - Chama `vmixEstado`, `gcs.listar` e `telegram.conferir`, em paralelo, cada um com o timeout dele.
  - Uma falha vira `ok: false` com o motivo, nunca 5xx.
- **`GET /api/gcs`:** a lista do NTV-GC (`gcs.listar`) para a tela escolher o GC do item.
  - NTV-GC fora: 422 `NTV-GC não respondeu (<motivo>)`.

**Conferências, nesta ordem.** Uma que falha não impede as outras.

1. **Grade.**
   - Sem grade: problema `não há grade de <dia> DD/MM`, e para por aqui.
   - Não armada: problema `a grade não está armada`.
2. **Arquivos.**
   - Armada: o arquivo vem do congelado.
     - `info` falhou: problema `"<nome>": o arquivo <caminho> não existe mais`.
     - `tamanho` ou `modificadoEm` diferente: problema `"<nome>": o arquivo <caminho> mudou depois de armar`.
     - ffprobe falhou: problema `"<nome>": <motivo>`.
     - Origem `pasta` com um vídeo mais novo: observação
       `"<nome>": há um episódio mais novo na pasta (<arquivo>, de DD/MM HHhMM); a grade usa <arquivo congelado>`.
   - Rascunho: resolve como a prévia, mais o ffprobe.
   - Em qualquer caso, episódio antigo: observação `"<nome>": o episódio <arquivo> é de DD/MM e pode ser repetido`.
3. **Conflitos.**
   - Usam a grade do motor (no rascunho, com as durações do passo 2).
   - Sem alguma duração: observação `conflitos de horário não conferidos: falta a duração de algum arquivo`.
   - Cada conflito é um problema, com o texto de `textoDoConflito` (Tarefa 9).

4. **vMix.**
   - `vmixEstado` falhou: problema `vMix não responde (<motivo>)`, e pula o resto desta conferência.
   - Cada input fixo da configuração não acha, é `PO·`, ou repete outro papel: problema `input fixo <papel>: <problema>`.
   - Input de live (key congelada ou referência) que não existe: problema `live "<nome>": o input <ref> não existe no vMix`.
   - `externo` falso: problema `a saída externa (SDI) do vMix está desligada`.
5. **NTV-GC.** `listar()` roda sempre.
   - Falhou: problema `NTV-GC não responde (<motivo>)`.
   - GC da grade que não existe: problema `GC <id> (de "<item>") não existe no NTV-GC`.
   - GC inativo: problema `GC "<nome ou id>" está desativado no NTV-GC`.
6. **Disco.** Só se algum item grava ou há `iniciar`.
   - `pastaGravacoes` nulo: observação `pasta de gravação não configurada (vmix.pastaGravacoes): espaço não conferido`.
   - Espaço livre abaixo do mínimo: problema `pouco espaço para gravar em <pasta>: N GB livres (mínimo M GB)`.
7. **Telegram.**
   - `null`: observação `Telegram não configurado: os avisos só vão para o log`.
   - `conferir()` falhou: problema `Telegram não responde (<motivo>)`.

**`textoDaConferencia`:**
```
HHhMM — conferência de sábado 12/12: OK
HHhMM — conferência de sábado 12/12: 2 problemas
• <problema>
• <problema>
Observações:
• <observação>
```
- O plural segue a contagem: `1 problema`.
- O bloco "Observações" só aparece se houver alguma.
- `avisar: true` manda o texto por `avisos.enviar` (chave `conferencia:<data>:<em>`).
- Toda conferência grava o evento `conferencia` com o texto.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - Um teste por conferência, com os falsos das dependências.
  - `'tudo certo: OK sem observações'`.
  - `'1 problema no singular'`.
  - `'vMix fora: um problema, e NTV-GC e Telegram ainda são conferidos'`.
  - `'arquivo que mudou depois de armar'`.
  - `'episódio mais novo na pasta: observação'`.
  - `'conferência pedida pela tela não manda aviso; a agendada manda'`.
  - `'GET /api/servicos: NTV-GC fora dá ok false com o motivo, e responde 200'`.
  - `'GET /api/gcs devolve a lista do NTV-GC'`.
  - `ntv-gc.spec`: `'listar'`, com o `ServidorHttpFalso`.
  - `telegram.spec`: `'conferir chama getMe; erro sem o token'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/conferencia src/adaptadores` ⇒ os testes falham.
- [ ] **Passo 3: implementar.** `criarDependencias` põe `gcs` (o `AdaptadorGc`) e `telegram` (o
  `AvisosTelegram`, ou `null`).
- [ ] **Passo 4: rodar tudo.** `npx jest` ⇒ tudo passa.
- [ ] **Passo 5: commit** `feat(conferencia): conferência da grade com resumo para o Telegram`.

### Task 12: Agenda — conferência semanal, 1 h antes e grade não armada

**Arquivos:**
- Criar: `api/src/conferencia/agenda.ts` e `agenda.service.ts`.
- Docs:
  - criar `api/SERVICO.md`;
  - modificar `api/ENSAIO.md`, passo 3.
- Testes: `api/src/conferencia/agenda.spec.ts`.

**Interfaces:**
```ts
export type Tarefa =
  | { tipo: 'semanal'; em: Instante; datas: string[] }
  | { tipo: 'antes'; em: Instante; data: string }
  | { tipo: 'naoArmada'; em: Instante; data: string; primeiro: Instante };
export interface Calendario {
  semanal: { diaSemana: number; horario: string };
  /** Datas de hoje até hoje + 7 com modelo não vazio ou grade gerada. */
  dias: Array<{ data: string; primeiro: Instante; armada: boolean }>;
}
/** As tarefas cuja hora `em` cumpre `em <= agora < em + 10 min`. */
export function tarefasEm(agora: Instante, cal: Calendario): Tarefa[];
export function chaveDaTarefa(t: Tarefa): string; // 'agenda:semanal:2026-12-11' | 'agenda:antes:2026-12-12' | 'agenda:naoArmada:2026-12-12'
```

**Regras:**
- **Tarefas:**
  - `semanal`: no dia e horário configurados; `datas` são as de `dias` depois de hoje;
  - `antes`: `primeiro − 1 h`, para cada dia armado;
  - `naoArmada`: `primeiro − 1 h`, para cada dia não armado.
- **`primeiro`:** vem da grade do dia, se existe, ou do modelo do dia da semana.
- **`AgendaService`:**
  - com `lacos`, roda a cada 30 s com um timer `unref`;
  - monta o calendário pelo banco;
  - pula a tarefa se `existeChave(chave)` ou se ela já está rodando.
- **Execução:**
  - `semanal`: `conferir(data, { avisar: true })` para cada data;
  - `antes`: `conferir(data, { avisar: true })`;
  - `naoArmada`: manda o aviso `HHhMM — a grade de <dia> DD/MM não está armada: às HHhMM (primeiro item) a Rede Minas segue no ar`.
- **Ao terminar:** registra o evento `agenda` com a chave e o texto `tarefa <chave> feita`.

**Passos:**

- [ ] **Passo 1: escrever os testes que falham.**
  - `'sexta 18:00: semanal com as datas do fim de semana'`.
  - `'janela de 10 min: 18:09 vale, 18:10 não'`.
  - `'1 h antes do primeiro item de uma grade armada'`.
  - `'grade não armada 1 h antes: aviso com o horário do primeiro item'`.
  - `'sem modelo nem grade: nenhuma tarefa'`.
  - Serviço: `'tarefa feita não se repete depois de um reinício dentro da janela'`. O evento `agenda` com
    a chave fica no banco; um app novo às 18:05 não confere de novo.
  - `'semanal manda um aviso por data'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx jest src/conferencia` ⇒ os testes falham.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: documentar.**
  - `api/SERVICO.md`, curto, em português:
    - como rodar: `npm run build`, e então `npm run servico -- --config playout.config.json`;
    - os campos novos da configuração, numa tabela;
    - o ffprobe, que precisa estar instalado e no caminho de `midia.ffprobe`;
    - a lista de rotas da API.
  - `ENSAIO.md`, passo 3: uma frase dizendo que, num pisco cujo sinal volta logo, a contingência pode
    ficar no ar até 10 s antes da live ou da reserva voltar. Isso é esperado.
- [ ] **Passo 5: conferir.** `npx jest && npm run build` ⇒ tudo passa.
- [ ] **Passo 6: commit** `feat(conferencia): agenda da conferência semanal, 1 h antes e grade não armada`.
