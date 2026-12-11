# Plano 5 — Instalar na máquina do vMix e reabrir o vMix

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development
> (recomendado) ou superpowers:executing-plans para implementar tarefa por tarefa. Passos com caixa
> (`- [ ]`) para acompanhar.

**Objetivo:** deixar o playout instalado na máquina do vMix como o NTV-GC (serviço `NTV-Playout` que sobe sozinho),
com o vigia que reabre o vMix quando ele fecha ou trava no meio de uma grade, e fechar as duas pendências do Plano 4.

**Arquitetura:**
- **API** (`api/`): o vigia (`runtime/vigia-do-vmix.ts`) é uma máquina de estados movida por `passo(agora, ctx)`, sem
  esperas internas, com portas injetadas: o Windows (`adaptadores/windows/windows-do-vmix.ts`, que roda PowerShell e
  `schtasks`) e o vMix (`ClienteVmix`). O `Runtime` o chama num laço próprio só com grade em andamento. O motor
  (`api/src/motor/**`) não muda.
- **Web** (`web/`): o cliente manda `X-Playout: 1`; a tela No ar ganha a faixa do vMix; Configurações mostra o bloco
  `vmix.reabrir`.
- **Instalação** (`deploy/`, novo, na raiz): scripts PowerShell finos (o que é do Windows) e dois programas Node
  testados pelo Jest (`api/src/instalacao/`: criar a configuração nova e conferir a configuração).

**Stack:** a dos Planos 1 a 4, sem dependência nova no `api/` nem no `web/`. Windows PowerShell 5.1 (o que vem no
Windows) nos scripts; NSSM 2.24; ffmpeg "essentials" (gyan.dev) de versão fixa.

**Spec:** `docs/superpowers/specs/2026-12-10-plano-5-instalador-design.md` (o desenho aprovado em 2026-12-10). Spec
principal: `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` §7.3 e §9. Spikes:
`docs/superpowers/reports/2026-12-07-spikes-vmix.md` (S3/S6). Padrão de instalação:
o deploy do NTV-GC (`ntv-gc-api/deploy`, no repositório do NTV-GC: `setup.ps1`, `update.ps1`, `update.bat`, `uninstall.ps1`,
`create-shortcuts.ps1`).

**Sequência de planos:** 0 spikes → 1 motor → 2 adaptadores + runtime → 3 serviço → 4 telas → **5 instalação e
reabrir o vMix** → ensaio na máquina de teste → 6 ajustes do ensaio.

## Restrições globais

- **Motor puro.** `api/src/motor/**` não muda e `pureza.spec.ts` passa. Todos os testes que já existem continuam
  passando (os que comparam respostas inteiras com `toEqual` ganham os campos novos, sem mudar o que já afirmavam).
- **O serviço nunca fecha o vMix.** Nenhum código em `api/src` roda `taskkill` nem encerra processo: quem fecha e abre
  é a tarefa agendada (`deploy/reabrir-vmix.ps1`), disparada por `schtasks /run`.
- **Sem grade em andamento, nenhum comando ao vMix** (spec §11, critério 6): o vigia só roda com motor; fora disso o
  serviço não lê nem manda nada ao vMix, como hoje.
- **`GET /api/no-ar` lê só memória:** o campo novo `vmix` vem do estado guardado no vigia, sem PowerShell nem vMix.
- **Segredos:** nenhuma resposta, log, saída de script ou tela mostra o token do Telegram, o chat ou a URL do sinal de
  vida. `api/playout.config.json` nunca é lido nem commitado.
- **Testes sem processos nem rede de verdade:** nada de PowerShell, `schtasks`, vMix, Telegram ou ffprobe reais; o
  Windows entra por um `Executar` falso; SQLite `:memory:`.
- **Avisos** no formato da spec §7.2: `HHhMM — o que aconteceu → o que o sistema fez / o que está no ar`, com
  `hora()` de `api/src/motor/hora.ts` (Brasília), e chave única por falta do vMix (sem repetição).
- **Nomes fixos:** serviço `NTV-Playout`; porta `3200`; pasta de dados `C:\ProgramData\NTV-Playout`; tarefas
  `PlayoutReabrirVmix` (sem gatilho) e `PlayoutAbrirVmix` (no logon); regra de firewall `NTV-Playout 3200`; atalhos
  **Playout** e **Atualizar Playout** na área de trabalho pública.
- **Scripts do Windows:**
  - compatíveis com o **Windows PowerShell 5.1** (nada de `??`, `?.`, ternário `a ? b : c`, `&&`/`||` entre
    comandos);
  - salvos em **UTF-8 com BOM** (sem o BOM, o 5.1 lê acentos errado), começando com `$ErrorActionPreference = 'Stop'` e
    `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`;
  - todo comando nativo com o código de saída conferido (como o `Invoke-Checked` do NTV-GC);
  - `.bat` só em ASCII.
- **Binários fora do Git:** `deploy/bin/` no `.gitignore`. O NSSM e o ffmpeg são baixados de endereço fixo e conferidos
  pelo SHA-256 escrito no script.
- **Node da máquina:** exige `node` ≥ 20 (o `better-sqlite3` 12 e o Vite 6 aceitam) e **não troca** o Node (é o mesmo do
  NTV-GC). Na máquina de desenvolvimento, os testes da web pedem Node ≥ 22.12 (`web/README.md`).
- Textos para o usuário em português. Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Scripts que só rodam no Windows** (o Mac não roda PowerShell 5.1): um acento lido errado, uma sintaxe só do
   PowerShell 7 ou um `$LASTEXITCODE` esquecido quebram a instalação na máquina de teste. Esperado: o teste estático da
   Tarefa 9 (BOM, sintaxe, `#Requires`) e a leitura de sintaxe pelo Docker passam em todo `.ps1`.
2. **Rodar o `setup.ps1` de novo por cima** (reinstalar, ou depois de atualizar o código): esperado que não mexa na
   configuração, troque serviço e tarefas sem erro, não duplique a regra do firewall e não mova de novo os atalhos já
   movidos. Fica no roteiro do `deploy/README.md` (Tarefa 11) e na revisão das Tarefas 10 e 11.
3. **A configuração trancada demais:** com a herança tirada, o serviço (SYSTEM) precisa continuar lendo
   `playout.config.json`, e o usuário do vMix também (a tarefa lê o programa e o preset). Esperado: SYSTEM e
   Administradores com controle total, o usuário do vMix com leitura (Tarefa 10, roteiro da Tarefa 11).
4. **vMix que responde aos trancos** (uma resposta a cada 20 s por minutos): esperado que o vigia não reabra (o vMix
   respondeu) e não mande aviso a cada volta. Teste na Tarefa 5.
5. **Caminhos com espaço e acento** (`C:\Program Files (x86)\vMix\vMix64.exe`, `D:\Presets\Programação.vmix`): esperado
   que a tarefa abra o vMix com o preset certo. Os caminhos vêm da configuração (JSON) e só o preset vai como argumento,
   entre aspas (Tarefa 9); a configuração nova os escreve escapados (teste na Tarefa 8).

---

### Task 1: Rotas de arquivos só com o cabeçalho das telas (`X-Playout: 1`)

Pendência do Plano 4: uma página aberta num computador da rede, chamando o serviço por `http://<máquina>:3200`, ainda
dispara `GET /api/arquivos/origem` (o navegador não manda `Sec-Fetch-Site` para http fora de `localhost`).

**Files:**
- Modify: `api/src/servico/app.ts` (middleware novo logo depois de `recusarOutroSite`)
- Modify: `web/src/api/cliente.ts` (o `axios.create` manda o cabeçalho em todo pedido)
- Modify: `api/SERVICO.md` (o aviso de "Não há login" e as linhas de `/api/arquivos*` na tabela de rotas)
- Test: `api/src/servico/web.spec.ts` (ou o spec onde `recusarOutroSite` já é testado), `web/src/api/cliente.test.ts`

**Interfaces:**
- Produces: toda rota cujo caminho, em minúsculas, é `/api/arquivos` ou começa por `/api/arquivos/` exige o cabeçalho
  `X-Playout` com valor `1` (depois de `trim`); sem ele, `403` `{ statusCode: 403, message: ['pedido de outro site
  recusado'] }`. As outras rotas não mudam.

- [ ] **Step 1: Testes que falham (API)**

```ts
it('GET /api/arquivos sem X-Playout: 403 "pedido de outro site recusado"', ...)          // corpo { statusCode: 403, message: ['pedido de outro site recusado'] }
it('GET /api/arquivos/origem?... com X-Playout: 1 segue para a rota', ...)               // status != 403
it('GET /api/ARQUIVOS/duracao sem o cabeçalho: 403', ...)
it('X-Playout: 0 conta como sem o cabeçalho: 403', ...)
it('GET /api/no-ar e GET /api/arquivosx sem o cabeçalho não são barrados por ele', ...)  // 200 e 404 em JSON
it('sem o cabeçalho, a rota de arquivos não toca o disco', ...)                          // espião no navegador de pastas: 0 chamadas
```

- [ ] **Step 2: Teste que falha (web):** `it('todo pedido do cliente leva X-Playout: 1', ...)`, conferindo um `ler` e um
  `enviar` pelo mesmo mecanismo que `web/src/testes/` já usa para interceptar o `axios`.
- [ ] **Step 3: Rodar e ver falhar:** `cd api && npx jest src/servico` e `cd web && npx vitest run src/api`.
- [ ] **Step 4: Implementar** `exigirCabecalhoDasTelas(req, _res, proximo)` em `app.ts`, registrado logo depois de
  `recusarOutroSite`, reaproveitando `ehDaApi`/`FalhaDoServico`; no web, `headers: { 'X-Playout': '1' }` no
  `axios.create`.
- [ ] **Step 5: `SERVICO.md`:** o parágrafo de "Não há login" deixa de prometer que o `Sec-Fetch-Site` barra páginas
  da rede. Diz o que barra o quê: os pedidos que mudam alguma coisa exigem JSON, as rotas de arquivos exigem
  `X-Playout: 1`, e uma página de outro endereço não consegue mandar nenhum dos dois sem a permissão (CORS), que o
  serviço não dá. Dá o exemplo `curl -H "X-Playout: 1" "http://localhost:3200/api/arquivos"`. As linhas de
  `/api/arquivos*` na tabela citam o cabeçalho.
- [ ] **Step 6: Rodar tudo:** `cd api && npx jest` e `cd web && npx vitest run && npx tsc --noEmit`. Esperado: tudo
  passa.
- [ ] **Step 7: Commit** `fix(api): rotas de arquivos só com o cabeçalho X-Playout das telas`

### Task 2: Vídeo que não dá para ler não é pulado em silêncio na escolha do episódio

Pendência do Plano 4: `soVideos` (`api/src/midia/arquivos.ts`) pula o vídeo cujo `stat` falha (EBUSY, EPERM, EIO...),
e `listar` (o que a escolha do episódio usa) também; um episódio mais antigo podia ser escolhido e congelado sem nada
no log.

**Files:**
- Modify: `api/src/midia/arquivos.ts`, `api/src/servico/dependencias.ts` (passa o `log` ao `ArquivosDoDisco`)
- Modify: `api/SERVICO.md` (o item do **Escolher…** em "O que vale saber ao usar")
- Test: `api/src/midia/arquivos.spec.ts` e o spec do serviço onde a prévia/armar já mostram erro de pasta

**Interfaces:**
- Produces: `new ArquivosDoDisco(opcoes: { log?: Registrador } = {})`. `listar(pasta)` rejeita com
  `Error('não deu para ler o vídeo "<caminho>" (<code>)')` (sem `code`, a mensagem do erro no lugar) quando um vídeo da
  pasta não pode ser lido. O que sumiu no meio (ENOENT) e o que não é arquivo continuam fora, sem erro. `conteudo(pasta)`
  continua pulando esse vídeo e escreve no log (`erro`), **uma vez por caminho** enquanto o serviço roda:
  `Escolher…: o vídeo "<caminho>" não pôde ser lido (<code>); fica fora da lista`.

- [ ] **Step 1: Testes que falham** (pasta temporária real; o vídeo ilegível é feito tirando a permissão de execução
  da pasta, `chmod 0o444`: o `readdir` funciona e o `stat` falha com EACCES; pule o caso com `it.skip` quando o
  processo é root ou no Windows):

```ts
it('listar: vídeo que não dá para ler rejeita com o nome dele e o código', ...)   // toThrow('não deu para ler o vídeo "<pasta>/a.mp4" (EACCES)')
it('listar: vídeo apagado entre o readdir e o stat continua fora, sem erro', ...)
it('conteudo: vídeo que não dá para ler fica fora e vai ao log uma vez só', ...)  // duas chamadas, uma linha de log
```

  E, no nível do serviço, com o disco falso cujo `listar` rejeita com essa mensagem: a prévia da grade, o plano e o
  armar mostram o item com esse texto (armar recusa), como já fazem com "a pasta não existe".
- [ ] **Step 2: Rodar e ver falhar:** `cd api && npx jest src/midia`.
- [ ] **Step 3: Implementar** `soVideos(pasta, nomes, seIlegivel: 'falhar' | 'pular')`: `listar` usa `'falhar'`,
  `conteudo` usa `'pular'` (e o log); o `Set` de caminhos já logados fica na instância.
- [ ] **Step 4: Rodar `cd api && npx jest` e `npx tsc --noEmit`.** Esperado: tudo passa.
- [ ] **Step 5: `SERVICO.md`:** a escolha do episódio falha, com o nome do vídeo, quando um vídeo da pasta não pode
  ser lido; o **Escolher…** o deixa de fora e escreve no log.
- [ ] **Step 6: Commit** `fix(api): vídeo que não dá para ler faz a escolha do episódio falhar em vez de pular`

### Task 3: Configuração `vmix.reabrir`

**Files:**
- Modify: `api/src/runtime/config.ts`, `api/exemplos/playout.config.json`, `api/src/servico/saude.controller.ts`
  (`configuracaoPublica`)
- Modify: `web/src/api/tipos.ts`, `web/src/telas/configuracoes/TelaConfiguracoes.tsx`
- Modify: `api/SERVICO.md` (tabela "Configuração")
- Test: `api/src/runtime/config.spec.ts`, o spec de `GET /api/configuracao`, `TelaConfiguracoes.test.tsx`

**Interfaces:**
- Produces:
  - `ConfigPlayout['vmix']['reabrir']: { tarefa: string; programa: string; preset: string } | null`;
  - `export function nomeDoProcesso(programa: string): string` em `config.ts`: o nome do arquivo depois da última `\`
    ou `/` (`'C:\\Program Files (x86)\\vMix\\vMix64.exe'` → `'vMix64.exe'`), em qualquer sistema;
  - `ConfiguracaoPublica['vmix']['reabrir']`: o mesmo bloco (não tem segredo).

Regras de `lerConfig` para `vmix.reabrir`:
- ausente ou `null` → `null`;
- objeto só com `tarefa`, `programa` e `preset` (outro campo: o erro de campo desconhecido que `bloco` já dá);
  `tarefa` padrão `'PlayoutReabrirVmix'`; `programa` e `preset`, texto não vazio, obrigatórios;
- `programa` precisa terminar em `.exe` (sem diferença de maiúsculas), e `nomeDoProcesso(programa)` não pode ter `'`
  (vai num filtro do PowerShell): `vmix.reabrir.programa: deve ser o caminho do .exe do vMix (por exemplo
  "C:\\Program Files (x86)\\vMix\\vMix64.exe")`;
- com `reabrir`, o host de `vmix.url` precisa ser `127.0.0.1`, `localhost`, `::1` ou `os.hostname()` (sem diferença
  de maiúsculas): `vmix.reabrir: com ele, vmix.url precisa apontar para esta máquina (127.0.0.1, localhost ou o nome
  dela): o playout não fecha nem abre o vMix de outra máquina`.

- [ ] **Step 1: Testes que falham:** `reabrir` ausente e `null` → `null`; completo; sem `tarefa` → padrão; sem `preset`
  → erro no caminho `vmix.reabrir.preset`; campo a mais → erro; `programa` sem `.exe` → o erro acima; `vmix.url`
  `http://outra-maquina:8088` com `reabrir` → o erro acima, e sem `reabrir` → aceito; `nomeDoProcesso` com `\` e `/`;
  `GET /api/configuracao` traz `reabrir`; a tela mostra "Reabrir o vMix": `pela tarefa PlayoutReabrirVmix`, o programa
  e o preset, ou `desligado: o playout não reabre o vMix`.
- [ ] **Step 2: Rodar e ver falhar:** `cd api && npx jest src/runtime/config src/servico` e
  `cd web && npx vitest run src/telas/configuracoes`.
- [ ] **Step 3: Implementar.** No exemplo: `"reabrir": { "tarefa": "PlayoutReabrirVmix", "programa": "C:\\Program
  Files (x86)\\vMix\\vMix64.exe", "preset": "D:\\vMix\\playout.vmix" }` (o exemplo usa `127.0.0.1`, então continua
  válido).
- [ ] **Step 4: `SERVICO.md`:** linhas `vmix.reabrir.tarefa`, `.programa`, `.preset` na tabela, com a regra do
  `vmix.url` e um link para a seção "Reabrir o vMix" (escrita na Tarefa 6).
- [ ] **Step 5: Rodar tudo** (`cd api && npx jest && npx tsc --noEmit`; `cd web && npx vitest run && npx tsc
  --noEmit`). Esperado: tudo passa.
- [ ] **Step 6: Commit** `feat(api): configuração vmix.reabrir`

### Task 4: Portas do vigia — o Windows e o esquecimento do adaptador

**Files:**
- Create: `api/src/adaptadores/windows/windows-do-vmix.ts`, `api/src/adaptadores/windows/windows-do-vmix.spec.ts`
- Modify: `api/src/adaptadores/vmix/adaptador-vmix.ts` (+ spec)

**Interfaces:**
- Produces (em `windows-do-vmix.ts`):

```ts
export interface SaidaDoProcesso { codigo: number; saida: string; erro: string }
export type Executar = (programa: string, args: readonly string[], timeoutMs: number) => Promise<SaidaDoProcesso>;
export interface OlharDoWindows {
  /** O processo do vMix (o mais antigo, se houver mais de um) e se há alguém logado no console. */
  olhar(): Promise<{ processo: { pid: number; inicio: number } | null; usuarioNoConsole: boolean }>;
  /** `schtasks /run /tn <tarefa>`. Rejeita se o código de saída não é 0. */
  dispararTarefa(): Promise<void>;
}
export class WindowsDoVmix implements OlharDoWindows {
  constructor(opcoes: { processo: string; tarefa: string; executar?: Executar });
}
```

- O `executar` padrão usa `child_process.execFile` com `windowsHide: true` e o `timeout` dado; resolve com o código de
  saída (não rejeita por código ≠ 0), e só rejeita se o programa não pôde ser iniciado.
- `olhar()` roda `powershell.exe` com `['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
  script]`, prazo 10 000 ms, onde `script` é (com `<nome>` = `opcoes.processo`):

```powershell
$u = (Get-CimInstance Win32_ComputerSystem).UserName
"usuario=$u"
Get-CimInstance Win32_Process -Filter "Name='<nome>'" | ForEach-Object { "processo={0} {1}" -f $_.ProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }
```

  A saída é lida por linha: `usuario=` seguido de texto não vazio → `usuarioNoConsole: true`; cada `processo=<pid>
  <ms>` é um processo; nenhum → `processo: null`. Código ≠ 0 ou saída sem a linha `usuario=` → rejeita com
  `não deu para olhar o vMix no Windows: <erro, ou "código N">`.
- `dispararTarefa()` roda `schtasks.exe` com `['/run', '/tn', tarefa]`, prazo 10 000 ms; código ≠ 0 → rejeita com
  `a tarefa <tarefa> não rodou: <erro ou saída, sem espaços nas pontas>`.
- `AdaptadorVmix.esquecerInputs(): Promise<void>`: entra na `fila` (espera a carga em andamento) e esvazia
  `guardados`, `proprios`, `abandonadas`, `semRespostaNaAbertura`, `semRespostaNoAddInput` e `ultimoPedidoDeGravacao`. É
  o que o runtime chama depois que o vMix foi reaberto (os inputs `PO·` sumiram).

- [ ] **Step 1: Testes que falham** (com `Executar` falso que guarda programa, args e prazo):
  - `olhar`: usuário e um processo; usuário vazio e sem processo; dois processos → o de `inicio` menor; o nome do
    processo dentro do filtro; código 1 com erro → rejeita com o texto; saída sem `usuario=` → rejeita;
  - `dispararTarefa`: os args exatos; código 1 → rejeita com `a tarefa PlayoutReabrirVmix não rodou: ...`;
  - `esquecerInputs`: depois dele, `carregar` de uma chave já carregada manda `AddInput` de novo (com o vMix falso sem
    o input); com uma carga em andamento, ele só esvazia depois dela;
  - nenhum arquivo de `api/src` (fora de `*.spec.ts`) contém `taskkill` (o serviço nunca fecha o vMix).
- [ ] **Step 2: Rodar e ver falhar:** `cd api && npx jest src/adaptadores`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `cd api && npx jest && npx tsc --noEmit`.** Esperado: tudo passa.
- [ ] **Step 5: Commit** `feat(api): portas do vigia — olhar o vMix no Windows, disparar a tarefa e esquecer os inputs`

### Task 5: O vigia do vMix

**Files:**
- Create: `api/src/runtime/vigia-do-vmix.ts`, `api/src/runtime/vigia-do-vmix.spec.ts`

**Interfaces:**
- Consumes: `OlharDoWindows` (Tarefa 4); `Aviso` e `hora` do motor (`api/src/motor/index.ts`); `EstadoVmix`
  (`adaptadores/vmix/estado-vmix.ts`); `Registrador`/`escreverNoLog`.
- Produces:

```ts
export const OLHAR_APOS_MS = 2_000;            // silêncio que abre uma falta
export const REOLHAR_MS = 5_000;               // olhar() no máximo a cada 5 s (menos na volta de uma falta)
export const AVISO_SEM_LOGIN_MS = 300_000;
export const ESPERA_LOGON_MS = 60_000;
export const CARREGANDO_MS = 120_000;
export const SEM_RESPOSTA_MS = 30_000;
export const ESPERA_API_MS = 120_000;
export const ESPERA_SAIDA_MS = 10_000;
export const INTERVALO_TENTATIVAS_MS = 120_000;

export type SituacaoDoVmix = 'ok' | 'semResposta' | 'esperandoLogin' | 'abrindo' | 'reabrindo' | 'naoReabriu';
export interface EstadoDoVigia { situacao: SituacaoDoVmix; desde: number; tentativas: number }
export interface VmixDoVigia { estado(): Promise<Pick<EstadoVmix, 'externo'>>; ligarSaidaExterna(): Promise<void> }
export interface ContextoDoVigia {
  /** A última leitura bem-sucedida do estado do vMix pelo runtime (antes da primeira, a criação do motor). */
  ultimaRespostaEm: number;
  manual: boolean;
  /** O texto do que está no ar agora (o mesmo de `SituacaoNoAr.noAr`). */
  noAr(): string;
  avisar(aviso: Aviso): void;
  /** O vMix voltou depois de reaberto: esquecer os inputs e refazer o ar pelo relógio. */
  aoVoltar(): Promise<void>;
}
export class VigiaDoVmix {
  constructor(deps: { windows: OlharDoWindows; vmix: VmixDoVigia; log: Registrador });
  /** Nunca rejeita. Não reentrante: com um passo em andamento, retorna sem chamar nada. */
  passo(agora: number, ctx: ContextoDoVigia): Promise<void>;
  estado(): EstadoDoVigia;
  /** Fim da grade: a falta em andamento é esquecida (situação ok, 0 tentativas); "já viu o vMix" e o PID ficam. */
  fimDaGrade(): void;
}
```

**Regras** (as decisões do desenho §7.2 e §7.3; `silencio = agora - ctx.ultimaRespostaEm`; cada passo usa o `agora`
com que começou):

1. **Respondendo** (`silencio < OLHAR_APOS_MS`):
   - sem falta aberta: se o PID ainda não é conhecido, `olhar()` (no máximo a cada `REOLHAR_MS`) para guardá-lo;
     processo visto ⇒ "já viu o vMix" = verdadeiro;
   - **volta de uma falta:** `olhar()` na hora. Se houve tentativa nesta falta, ou o PID não era conhecido, ou é outro
     PID, vai para a **saída SDI** (regra 4) e depois o **sucesso** (regra 5). Senão (mesmo PID, sem tentativa): fecha a
     falta; se algum aviso desta falta saiu, avisa `voltou a responder`.
2. **Em falta** (`silencio ≥ OLHAR_APOS_MS`; a falta começa em `ctx.ultimaRespostaEm`, que é o `desde`): `olhar()` na
   abertura da falta e depois a cada `REOLHAR_MS`. Com o último olhar `o`:
   - a. `!o.usuarioNoConsole` → `esperandoLogin`. Nenhuma tentativa. Passados `AVISO_SEM_LOGIN_MS` nesse estado, aviso
     `login`, uma vez.
   - b. sem processo e o vMix **nunca visto** nesta execução → `abrindo`. Conta a partir do primeiro olhar desta falta
     com usuário no console; passados `ESPERA_LOGON_MS`, **reabrir** (causa `naoAbriu`).
   - c. sem processo e o vMix já visto → **reabrir** na hora (causa `fechou`).
   - d. processo com `agora - inicio < CARREGANDO_MS` → `abrindo`.
   - e. processo → `semResposta`. Quando `agora - max(ctx.ultimaRespostaEm, inicio + CARREGANDO_MS) ≥
     SEM_RESPOSTA_MS`, **reabrir** (causa `mudo`).
   - `olhar()` que rejeita: log uma vez por falta; sem saber do processo, só a regra **e** vale, contando do
     `ctx.ultimaRespostaEm`.
   - **Reabrir em manual:** não reabre. Fica `semResposta` e manda o aviso `manual`, uma vez por falta.
   - Em `naoReabriu`, a próxima tentativa só sai em `proximaTentativaEm`.
3. **Tentativa:** `tentativas += 1`. Na primeira, aviso `inicio` com a causa. Depois, `dispararTarefa()`:
   - rejeitou → tentativa falha, com o motivo dela;
   - senão, `reabrindo` (ou `naoReabriu`, depois da segunda falha), esperando a API: a cada passo, `vmix.estado()`;
     respondeu → regra 4; sem resposta até `ESPERA_API_MS` desde o disparo → falha, motivo `o vMix não respondeu em
     120 s`;
   - **falha:** na primeira, a próxima tentativa sai no passo seguinte; na segunda, aviso `naoReabriu` (uma vez) e
     `proximaTentativaEm = agora + INTERVALO_TENTATIVAS_MS`; da terceira em diante, só o novo prazo.
4. **Saída SDI:** com `externo` já `true`, segue. Senão `ligarSaidaExterna()` (erro vai ao log) e, a cada passo,
   `vmix.estado()` até `externo` ficar `true`. Passados `ESPERA_SAIDA_MS`, manda de novo, uma vez; mais
   `ESPERA_SAIDA_MS` sem `true`: segue com "SDI não religou".
5. **Sucesso:** `olhar()` para o PID novo (falha: PID desconhecido). Sem manual, `await ctx.aoVoltar()` (erro vai ao
   log). Aviso `voltou`, ou `reabertoFora` se não houve tentativa. Situação `ok`, 0 tentativas, "já viu o vMix".

**Avisos** (`hh = hora(agora)`, `desde` = início da falta, `noAr = ctx.noAr()`; chave `vmix:<tipo>:<desde>`):

| Tipo | Texto |
|---|---|
| `inicio` (fechou) | `${hh} — vMix fechou → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar` |
| `inicio` (mudo) | `${hh} — vMix sem resposta há 30 s → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar` |
| `inicio` (naoAbriu) | `${hh} — o vMix não abriu depois do login → abrindo o vMix; sem vMix, nada vai ao ar até ele voltar` |
| `naoReabriu` | `${hh} — o vMix não reabriu depois de 2 tentativas (${motivo}); continuo tentando a cada 2 min; sem vMix, nada vai ao ar` |
| `voltou` | `${hh} — vMix reaberto em ${s} s${n > 1 ? ` (${n} tentativas)` : ''}, ${sdi} → no ar: ${noAr}` |
| `reabertoFora` | `${hh} — vMix reaberto fora do playout, ${sdi} → no ar: ${noAr}` |
| `voltouAResponder` | `${hh} — vMix voltou a responder → no ar: ${noAr}` |
| `login` | `${hh} — o usuário do vMix não entrou há 5 min: o login automático pode ter falhado; sem vMix, nada vai ao ar` |
| `manual` | `${hh} — vMix sem resposta desde ${hora(desde)}; em manual, o playout não reabre o vMix` |

`s` = segundos (arredondados) do primeiro disparo até o sucesso. `n` = tentativas. `sdi` = `saída SDI religada` ou
`mas a saída SDI não religou: confira o vMix`.

- [ ] **Step 1: Testes que falham** (`Executar` não entra aqui: Windows e vMix falsos, roteirizados por instante;
  passos de 500 ms por um laço de teste, como o `simular` do motor):

```ts
it('respondendo: aprende o PID com um olhar só, em muitos passos', ...)
it('vMix já visto que fecha: aos 2 s dispara a tarefa uma vez e avisa "vMix fechou → reabrindo"', ...)
it('aberto e mudo: não dispara aos 29,5 s, dispara aos 30 s e avisa "sem resposta há 30 s"', ...)
it('mudo que responde aos 29 s com o mesmo PID: nenhuma tarefa e nenhum aviso', ...)
it('responde aos trancos, uma vez a cada 20 s por 5 min: nenhuma tarefa e nenhum aviso', ...)    // Review Focus 4
it('em manual: nunca dispara; aviso "em manual, o playout não reabre" uma vez só', ...)
it('sem usuário no console: esperandoLogin, nenhuma tarefa em 10 min, aviso de login aos 5 min e não aos 4:55', ...)
it('nunca visto, usuário entrou e sem processo: abrindo até 60 s; dispara aos 60 s (causa naoAbriu)', ...)
it('processo aberto há 100 s e mudo: só dispara aos inicio + 120 s + 30 s', ...)
it('reabertura: API aos 5 s com externo false → ligarSaidaExterna, externo true → aoVoltar e "vMix reaberto em 5 s, saída SDI religada → no ar: <noAr>"', ...)
it('SDI que não liga: dois pedidos (0 e 10 s), sucesso aos 20 s com "mas a saída SDI não religou: confira o vMix"', ...)
it('API que não volta: segunda tentativa logo depois de 120 s; duas falhas → aviso naoReabriu uma vez; depois a cada 2 min sem aviso; volta → "(4 tentativas)"', ...)
it('tarefa que não roda conta como tentativa falha, e o motivo aparece no aviso naoReabriu', ...)
it('outro PID respondendo sem tentativa: religa a SDI, aoVoltar e "vMix reaberto fora do playout"', ...)
it('queda de energia: sem usuário 40 s → usuário sem processo 10 s → processo novo mudo 20 s → responde: nenhuma tarefa, SDI religada e aoVoltar', ...)
it('manual durante a reabertura: o vMix volta, a SDI é religada, sem aoVoltar', ...)
it('fimDaGrade no meio da falta: ok e 0 tentativas; na grade seguinte, sem processo, dispara aos 2 s (já visto)', ...)
it('olhar que rejeita: log uma vez por falta, e só a regra dos 30 s reabre', ...)
it('passo não reentrante: um segundo passo durante um olhar() pendente não chama nada', ...)
it('aoVoltar que rejeita não derruba o passo (log) e a situação volta a ok', ...)
```

- [ ] **Step 2: Rodar e ver falhar:** `cd api && npx jest src/runtime/vigia-do-vmix`.
- [ ] **Step 3: Implementar** a máquina de estados com as regras e os textos acima (campos internos: `fase`
  `'livre' | 'esperandoApi' | 'ligandoSaida'`, `jaViu`, `pid`, `faltaDesde`, `ultimoOlhar`, avisos já mandados na
  falta, `primeiroDisparoEm`, `proximaTentativaEm`).
- [ ] **Step 4: Rodar `cd api && npx jest && npx tsc --noEmit`.** Esperado: tudo passa.
- [ ] **Step 5: Commit** `feat(api): vigia que reabre o vMix pela tarefa agendada`

### Task 6: O vigia no runtime, na montagem e em `GET /api/no-ar`

**Files:**
- Modify: `api/src/runtime/runtime.ts`, `api/src/runtime/montagem.ts`, `api/src/servico/testes/runtime-de-teste.ts`
- Modify: `api/src/no-ar/situacao.ts` (+ onde `FontesDaSituacao` é montada)
- Modify: `api/SERVICO.md` (seção nova "Reabrir o vMix"; campo `vmix` na tabela de `GET /api/no-ar`)
- Test: `api/src/runtime/runtime.spec.ts`, o spec de `GET /api/no-ar`

**Interfaces:**
- Consumes: `VigiaDoVmix`, `ContextoDoVigia`, `EstadoDoVigia` (Tarefa 5); `WindowsDoVmix` (Tarefa 4);
  `AdaptadorVmix.esquecerInputs` (Tarefa 4); `nomeDoProcesso` e `vmix.reabrir` (Tarefa 3).
- Produces:
  - `DependenciasRuntime.vmix` ganha `esquecerInputs(): Promise<void>`;
  - `DependenciasRuntime.vigia?: Pick<VigiaDoVmix, 'passo' | 'estado' | 'fimDaGrade'> | null`;
  - `Runtime.estadoDoVigia(): EstadoDoVigia | null`: `null` sem vigia, sem grade em andamento ou em manual;
  - `SituacaoNoAr.vmix: EstadoDoVigia | null` (de `runtime.estadoDoVigia()`; só memória).

Como liga:
- `Runtime` guarda `ultimaLeituraOk` (o `agora` de cada `vmix.estado()` que deu certo em `lerSinais`), que zera quando
  um motor nasce.
- Um terceiro laço, a cada **500 ms**, chama `vigiar(agora)`. Ele não faz nada sem motor ou sem vigia, nunca rejeita, e
  chama `vigia.passo(agora, ctx)` com:
  - `ultimaRespostaEm = ultimaLeituraOk ?? corrente.criadoEm`;
  - `manual = motor.manual`;
  - `noAr = () => descreverNoAr(motor.grade, motor.linha(), agora)`;
  - `avisar`: pela porta de avisos da data (`portasDeAvisos(data)`, que já passa por `aoAvisar` e vai ao registro);
    uma rejeição vai ao log;
  - `aoVoltar = async () => { await this.vmix.esquecerInputs(); this.marcarEstadoDesconhecido(); }`.
- `encerrar` chama `vigia.fimDaGrade()`.
- `montarRuntime`, com `config.vmix.reabrir`, monta `new VigiaDoVmix({ windows: new WindowsDoVmix({ processo:
  nomeDoProcesso(reabrir.programa), tarefa: reabrir.tarefa }), vmix: { estado: () => a.cliente.estado(),
  ligarSaidaExterna: () => a.cliente.funcao('StartExternal') }, log })`; sem `reabrir`, `vigia: null`.
- `vmix.esquecerInputs = () => a.vmix.esquecerInputs()`.

- [ ] **Step 1: Testes que falham** (`runtime.spec.ts`, com um vigia falso que guarda os `ctx` e, no cenário, o vigia
  de verdade com Windows falso):

```ts
it('sem vigia: nada muda (os testes que já existem passam)', ...)
it('o vigia só é chamado com motor, com a última leitura boa (ou a criação do motor) e o manual', ...)
it('aoVoltar: esquece os inputs e o próximo ciclo refaz o ar pelo relógio e varre os órfãos', ...)
it('aviso do vigia vai ao aoAvisar com a data e à porta de avisos', ...)
it('fim da grade chama fimDaGrade; estadoDoVigia é null fora da grade e em manual', ...)
it('cenário: vMix trava no meio de um gravado, a tarefa sai aos 30 s, o vMix volta sem o input PO· → o gravado volta ao ar na posição do relógio', ...)
```

  E no spec de `GET /api/no-ar`: `vmix` é `null` sem vigia e traz `{ situacao, desde, tentativas }` com ele.
- [ ] **Step 2: Rodar e ver falhar:** `cd api && npx jest src/runtime src/no-ar`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: `SERVICO.md`, seção "Reabrir o vMix":**
  - quando o vigia age (grade em andamento, fora do manual, com `vmix.reabrir`);
  - os casos e os prazos (fechou: na hora; aberto e mudo: 30 s; abrindo: até 120 s; sem login: espera e avisa aos
    5 min; depois do login: até 60 s);
  - a sequência: tarefa, API, SDI, retomada pelo relógio;
  - as tentativas: duas, depois a cada 2 min;
  - os avisos;
  - que o serviço nunca fecha o vMix sozinho;
  - que fora da grade ninguém vigia (o buraco da madrugada).

  O campo `vmix` entra na tabela de `GET /api/no-ar`.
- [ ] **Step 5: Rodar `cd api && npx jest && npx tsc --noEmit && npm run build`.** Esperado: tudo passa.
- [ ] **Step 6: Commit** `feat(api): o runtime vigia o vMix durante a grade e a tela No ar sabe do vigia`

### Task 7: Faixa do vMix na tela No ar

**Files:**
- Create: `web/src/telas/no-ar/FaixaDoVmix.tsx`
- Modify: `web/src/api/tipos.ts` (`SituacaoNoAr.vmix`), `web/src/telas/no-ar/TelaNoAr.tsx`
- Test: `web/src/telas/no-ar/TelaNoAr.test.tsx` (ou `FaixaDoVmix.test.tsx`)

**Interfaces:**
- Consumes: `SituacaoNoAr.vmix: { situacao: 'ok' | 'semResposta' | 'esperandoLogin' | 'abrindo' | 'reabrindo' |
  'naoReabriu'; desde: number; tentativas: number } | null` (Tarefa 6).

Faixa vermelha (as cores de "no ar"/erro que a tela já usa na faixa de serviço fora), acima do cartão do No ar, com
`role="alert"`. Nada com `null` ou `ok`. Textos, com o horário por `horaDe` de `web/src/lib/tempo.ts` (`HH:MM`, como o
resto das telas):
- `semResposta`: `vMix sem resposta desde 10:47`
- `esperandoLogin`: `Esperando o usuário do vMix entrar (desde 10:47)`
- `abrindo`: `O vMix está abrindo`
- `reabrindo`: `Reabrindo o vMix (tentativa 2)`
- `naoReabriu`: `O vMix não reabriu: tentando a cada 2 min (3 tentativas)`

- [ ] **Step 1: Testes que falham:** um por situação com o texto exato; nenhuma faixa com `null` e com `ok`; a API
  falsa da web devolve `vmix` no formato da API (regra dos falsos do Plano 4).
- [ ] **Step 2: Rodar e ver falhar:** `cd web && npx vitest run src/telas/no-ar`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `cd web && npx vitest run && npx tsc --noEmit && npm run build`.** Esperado: tudo passa.
- [ ] **Step 5: Commit** `feat(web): faixa do vMix na tela No ar`

### Task 8: Programas da instalação — criar e conferir a configuração

**Files:**
- Create: `api/src/instalacao/criar-config.ts`, `api/src/instalacao/conferir-config.ts` (+ `*.spec.ts`)

**Interfaces:**
- Consumes: `lerConfig` (`runtime/config.ts`); o modelo `api/exemplos/playout.config.json`.
- Produces (usados pelos scripts das Tarefas 9 e 10; o CLI segue o padrão de `runtime/ensaio.ts`: `main(argv, deps)`
  testável e `if (require.main === module)`):

```ts
// criar-config.ts — node api/dist/instalacao/criar-config.js --saida <arquivo> --programa <exe> --preset <vmix> --ffmpeg <pasta bin> --dados <pasta>
export interface OpcoesDaConfigNova { programa: string; preset: string; ffmpeg: string; dados: string }
export function configNova(modelo: unknown, o: OpcoesDaConfigNova): string; // JSON com 2 espaços e \n no fim
export function main(argv: readonly string[], deps?: { existe?(c: string): boolean; ler?(c: string): string; escrever?(c: string, t: string): void; saida?(t: string): void }): number;

// conferir-config.ts — node api/dist/instalacao/conferir-config.js --config <arquivo>
export interface LinhaDaConferencia { ok: boolean; texto: string }
export interface AmbienteDaConferencia { existe(caminho: string): boolean; roda(programa: string, args: readonly string[]): Promise<boolean> }
export function conferirConfig(texto: string, amb: AmbienteDaConferencia): Promise<LinhaDaConferencia[]>;
export function main(argv: readonly string[], deps?: { ler?(c: string): string; amb?: AmbienteDaConferencia; saida?(t: string): void }): Promise<number>;
```

`configNova`: o modelo com:
- `vmix.reabrir = { tarefa: 'PlayoutReabrirVmix', programa, preset }`;
- `vmix.pastaSnapshots = win32.join(dados, 'snapshots')`;
- `vmix.pastaGravacoes = null`;
- `midia.ffprobe = win32.join(ffmpeg, 'ffprobe.exe')` e `midia.ffmpeg = win32.join(ffmpeg, 'ffmpeg.exe')`;
- `midia.pastas = []`;
- `servico = { porta: 3200, banco: 'dados/playout.sqlite' }`;
- `telegram = null` e `sinalDeVida = null`;
- o resto como no modelo.

O texto passa no `lerConfig`.

`criar-config` `main`:
- se `--saida` já existe: escreve `A configuração <saida> já existe: não mexo nela.` e devolve 1;
- argumento faltando: escreve o uso e devolve 2;
- senão, escreve o arquivo (UTF-8 sem BOM), escreve `Configuração criada em <saida>. Escreva à mão o token do Telegram,
  o chat e a URL do sinal de vida (veja api/ENSAIO.md, Segredos).` e devolve 0.

`conferirConfig`:
- se o texto não vale (JSON ou `lerConfig`): só `{ ok: false, texto: 'a configuração não vale: <mensagem>' }`;
- senão, em ordem:
  - `ok: true` `a configuração é válida`;
  - `vmix.reabrir`: `null` → `sem vmix.reabrir: o playout não reabre o vMix se ele fechar ou travar`; com ele, o
    programa e o preset existem (`programa do vMix: <p>` / `o programa do vMix não existe: <p>`, e o mesmo para
    `preset`);
  - ffprobe e ffmpeg rodam com `-version` (`ffprobe: <p>` / `o ffprobe não roda (<p>): sem ele, armar e conferir
    falham`; `ffmpeg: <p>` / `o ffmpeg não roda (<p>): sem ele, uma imagem congelada na origem passa por live
    normal`);
  - `midia.pastas`: vazia → `midia.pastas vazia: o Escolher… das telas não mostra pasta nenhuma`; cada uma que não
    existe → `a pasta de vídeos não existe: <p>`;
  - `vmix.pastaGravacoes`: `null` → `vmix.pastaGravacoes vazia: a conferência não olha o espaço em disco`; que não
    existe → `a pasta de gravações não existe: <p>`;
  - Telegram: `Telegram configurado` / `sem Telegram: os avisos ficam só no log; ninguém fica sabendo dos problemas do
    fim de semana`;
  - sinal de vida: `sinal de vida configurado` / `sem sinal de vida: ninguém fica sabendo se a máquina desligar`.

O CLI escreve cada linha como `OK       <texto>` ou `ATENÇÃO  <texto>` e devolve 0 sempre (é um relatório).

- [ ] **Step 1: Testes que falham:**
  - `configNova` passa no `lerConfig` e tem os campos acima;
  - um preset com espaço e acento (`D:\Presets\Programação da Tarde.vmix`) volta igual depois de
    `JSON.parse` (Review Focus 5);
  - `main` do criar: saída já existe → 1, e nada é escrito;
  - `conferirConfig`: configuração inválida; tudo certo; cada `ATENÇÃO` acima;
  - com `telegram.token` `'123:SEGREDO'`, `chatId` e a URL do sinal de vida, nenhum dos três aparece na saída;
  - a ordem das linhas.
- [ ] **Step 2: Rodar e ver falhar:** `cd api && npx jest src/instalacao`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `cd api && npx jest && npx tsc --noEmit && npm run build`** e conferir que
  `api/dist/instalacao/criar-config.js` e `conferir-config.js` existem. Esperado: tudo passa.
- [ ] **Step 5: Commit** `feat(api): programas da instalação — criar e conferir a configuração`

### Task 9: Scripts comuns, a tarefa de abrir/reabrir o vMix e a conferência da instalação

**Files:**
- Create: `deploy/comum.ps1`, `deploy/reabrir-vmix.ps1`, `deploy/conferir.ps1`, `deploy/testes/sintaxe.ps1`
- Create: `api/src/instalacao/scripts.spec.ts` (teste estático dos scripts)
- Modify: `.gitignore` (`deploy/bin/`)

**Interfaces:**
- Consumes: `api/dist/instalacao/conferir-config.js` (Tarefa 8); `GET /api/saude`, `GET /api/vmix/fixos`.
- Produces:
  - **`comum.ps1`** (carregado com `. "$PSScriptRoot\comum.ps1"`): as constantes `$NomeDoServico = 'NTV-Playout'`,
    `$Porta = 3200`, `$PastaDeDados = 'C:\ProgramData\NTV-Playout'`, `$TarefaReabrir = 'PlayoutReabrirVmix'`,
    `$TarefaAbrir = 'PlayoutAbrirVmix'`, `$RegraDoFirewall = 'NTV-Playout 3200'`; `$Raiz` (a pasta do repositório, pai
    de `deploy`); e as funções:
    - `Exigir-Programa($nome)`;
    - `Invocar-Conferido($rotulo, [scriptblock]$bloco)` (confere `$LASTEXITCODE`);
    - `Baixar-Conferido($url, $sha256, $destino, $arquivoLocal)` (com `$arquivoLocal`, usa o zip dado; confere o
      SHA-256 com `Get-FileHash` e para se não bate);
    - `Escrever-Linha($ok, $texto)` (`OK` em verde, `ATENÇÃO` em amarelo).
  - **`reabrir-vmix.ps1 -Config <arquivo> -Modo Abrir|Reabrir`** (o desenho §6.3):
    - lê `vmix.reabrir.programa` e `.preset` com `ConvertFrom-Json`;
    - o nome do processo é o do arquivo do programa, sem `.exe`, para o `Get-Process`;
    - `Abrir`: com o vMix rodando, não faz nada;
    - `Reabrir`: com ele rodando, `taskkill /IM <nome.exe> /F` e espera ele sumir, até 10 s;
    - abre com `Start-Process -FilePath $programa -ArgumentList ('"{0}"' -f $preset)` (como o spike S3);
    - cada passo vai, com hora ISO e modo, para `<PastaDeDados>\logs\tarefa\reabrir-vmix.log`. Um `Global\` mutex nomeado
      (`PlayoutAbrirVmix`) impede as duas tarefas de rodarem ao mesmo tempo;
    - no modo `Reabrir`, um vMix aberto há menos de 90 s não é fechado (já está abrindo) e só vai ao log (eram 120 s; a
      revisão final, Ruling R14, baixou para 90 s, para a tentativa logo depois de uma falha fechar o vMix dela).
  - **`conferir.ps1`** (`#Requires -RunAsAdministrator`): as linhas do desenho §6.5 com `Escrever-Linha`, nesta ordem:
    - serviço rodando; `GET http://localhost:3200/api/saude` responde; `GET /` devolve HTML;
    - a saída de `node <Raiz>\api\dist\instalacao\conferir-config.js --config <PastaDeDados>\playout.config.json`,
      repassada como veio;
    - com o vMix respondendo, `GET /api/vmix/fixos` sem `problema` em nenhum dos três;
    - as duas tarefas: do usuário do vMix, interativas (`LogonType Interactive`), e a de abrir com o gatilho de logon;
    - nenhum outro lançador do `vMix64.exe` no logon (pastas Inicializar, `Run` do usuário e da máquina, outras
      tarefas);
    - a regra do firewall existe, e nenhuma regra permitida do `node.exe` vale para o perfil Público;
    - `DontShowUI` = 1;
    - login automático (`Winlogon`: `AutoAdminLogon` = `1` e `DefaultUserName`/`DefaultDomainName` do usuário do
      vMix); se não, os passos do Autologon da Sysinternals e o aviso da senha que expira (pedir ao TI senha que não
      expira, ou uma conta local);
    - suspensão desligada (`powercfg /query`); `NoAutoRebootWithLoggedOnUsers` = 1;
    - os dois lembretes que o script não confere (BIOS que liga com a energia, horário ativo do Windows Update).

    O usuário do vMix vem do parâmetro `-UsuarioVmix` ou, sem ele, do `UserId` da tarefa `PlayoutAbrirVmix`.
  - **`deploy/testes/sintaxe.ps1`:** lê cada `deploy/*.ps1` com `[System.Management.Automation.Language.Parser]::ParseFile` e
    termina com código 1 se houver erro de sintaxe.

- [ ] **Step 1: Teste estático que falha** (`scripts.spec.ts`, lendo `../../../deploy` a partir de `api/src/instalacao`):

```ts
it('todo deploy/*.ps1 começa com o BOM do UTF-8', ...)                                   // bytes EF BB BF
it('nenhum deploy/*.ps1 usa sintaxe só do PowerShell 7 (??, ?., && e || entre comandos)', ...)  // fora de comentários e de strings
it('todo deploy/*.ps1 põe $ErrorActionPreference = Stop e a saída do console em UTF-8', ...)
it('setup, atualizar, desinstalar e conferir têm #Requires -RunAsAdministrator', ...)    // os que existirem
it('todo deploy/*.bat é ASCII', ...)
it('deploy/bin está no .gitignore', ...)
```

- [ ] **Step 2: Rodar e ver falhar:** `cd api && npx jest src/instalacao/scripts`.
- [ ] **Step 3: Escrever os scripts.** Os que ainda não existem (setup, atualizar, desinstalar) entram nas Tarefas 10
  e 11; o teste vale para os que existirem.
- [ ] **Step 4: Verificar:** `cd api && npx jest`. Depois, se o Docker responde (`docker info`), rode
  `docker run --rm -v "$PWD/deploy:/deploy:ro" mcr.microsoft.com/powershell:lts-7.4-ubuntu-22.04 pwsh -NoProfile -File /deploy/testes/sintaxe.ps1`.
  Esperado: código 0. Sem Docker, escreva no relatório "sintaxe não conferida pelo Docker".
- [ ] **Step 5: Commit** `feat(deploy): scripts comuns, abrir/reabrir o vMix e a conferência da instalação`

### Task 10: `setup.ps1`

**Files:**
- Create: `deploy/setup.ps1`, `deploy/criar-atalhos.ps1`

**Interfaces:**
- Consumes: `comum.ps1`, `reabrir-vmix.ps1`, `conferir.ps1` (Tarefa 9); `criar-config.js` (Tarefa 8).
- Produces: `setup.ps1 [-UsuarioVmix <DOMINIO\usuario>] [-Preset <arquivo>] [-ProgramaVmix <exe>] [-ArquivoFfmpeg
  <zip>] [-ArquivoNssm <zip>]`, `#Requires -RunAsAdministrator`.
  - `-UsuarioVmix` padrão: o dono da sessão do console, `(Get-CimInstance Win32_ComputerSystem).UserName`.
  - `-ProgramaVmix` padrão: `C:\Program Files (x86)\vMix\vMix64.exe`.

Os passos são os do desenho §6.2, nesta ordem. Cada um escreve `==> <o que faz>` e o resultado.

1. **Pré-requisitos:** `node` ≥ 20 (lido de `node -p "process.versions.node"`), `npm`, `git`. Sem eles, para com a
   mensagem; não instala nem troca o Node.
2. **Pastas:** `<PastaDeDados>`, `dados`, `logs`, `snapshots`, `ffmpeg`, `atalhos-antigos`.
3. **NSSM e ffmpeg:**
   - NSSM 2.24 de `https://nssm.cc/release/nssm-2.24.zip` (`win64\nssm.exe` → `deploy\bin\nssm.exe`);
   - ffmpeg "essentials" de uma versão fixa do `GyanD/codexffmpeg` no GitHub (por exemplo
     `https://github.com/GyanD/codexffmpeg/releases/download/7.1.1/ffmpeg-7.1.1-essentials_build.zip`) →
     `<PastaDeDados>\ffmpeg\bin`;
   - o SHA-256 de cada um fica escrito no script. **Baixe os dois arquivos aqui** (`curl -L -o ...`), calcule
     (`shasum -a 256`) e confira que o endereço existe;
   - já presentes na versão certa: pula.
4. **Build:**
   - API: `npm ci` e `npm run build`;
   - web: `npm ci` e `npm run build`. O `npm ci` da web avisa do `engines` do Vitest num Node 20: isso não é erro;
   - troca `<PastaDeDados>\web` inteira pelo conteúdo de `web\dist`.
5. **Configuração:**
   - não existe: `-Preset` obrigatório, e o setup para com a mensagem se faltar. Cria pelo
     `node <Raiz>\api\dist\instalacao\criar-config.js --saida ... --programa ... --preset ... --ffmpeg
     <PastaDeDados>\ffmpeg\bin --dados <PastaDeDados>`;
   - existe: não mexe (a conferência do passo 14 diz o que falta);
   - em qualquer caso, a ACL do arquivo: `icacls <arquivo> /inheritance:r /grant:r "*S-1-5-18:(F)"
     "*S-1-5-32-544:(F)" "<UsuarioVmix>:(R)"` (SYSTEM e Administradores com controle total, o usuário do vMix com
     leitura: Review Focus 3);
   - na pasta `logs`, o usuário do vMix ganha `(OI)(CI)(M)` (a tarefa escreve o log dela).
6. **Serviço `NTV-Playout` pelo NSSM**, como o `setup.ps1` do NTV-GC:
   - se já existe, `stop` e `remove confirm` antes;
   - `install <node.exe> "<Raiz>\api\dist\main.js" --config "<PastaDeDados>\playout.config.json"`;
   - `AppDirectory <PastaDeDados>`; `AppStdout`/`AppStderr` em `logs\playout.out.log` e `logs\playout.err.log`;
   - `AppRotateFiles 1`, `AppRotateOnline 1`, `AppRotateBytes 10485760`;
   - `Start SERVICE_AUTO_START`, `AppExit Default Restart`, `AppRestartDelay 3000`, `AppEnvironmentExtra
     NODE_ENV=production`;
   - `start`.
7. **Cópia do script:** `reabrir-vmix.ps1` e `comum.ps1` → `<PastaDeDados>\` (a tarefa não depende da pasta do código).
8. **As duas tarefas**, com `Register-ScheduledTask -Force`:
   - principal `New-ScheduledTaskPrincipal -UserId <UsuarioVmix> -LogonType Interactive`;
   - ação `powershell.exe` com `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File
     "<PastaDeDados>\reabrir-vmix.ps1" -Config "<PastaDeDados>\playout.config.json" -Modo Reabrir` (ou `Abrir`);
   - configurações: `-AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan
     -Minutes 5) -MultipleInstances IgnoreNew`;
   - `PlayoutReabrirVmix` sem gatilho; `PlayoutAbrirVmix` com `New-ScheduledTaskTrigger -AtLogOn -User <UsuarioVmix>`.
9. **Outros lançadores do vMix:**
   - atalhos `.lnk` cujo alvo é o `vMix64.exe`, na pasta Inicializar comum e na do usuário do vMix (o caminho do
     perfil vem do `Win32_UserProfile` pelo SID): **move** para `atalhos-antigos\`, com uma linha
     `<arquivo>|<pasta de origem>` em `atalhos-antigos\origem.txt` (o desinstalador devolve);
   - os que já estão em `atalhos-antigos` não se movem de novo;
   - `Run` (HKLM, as duas vistas; HKU do usuário, se o perfil está carregado) e outras tarefas que rodam o
     `vMix64.exe`: só listados como `ATENÇÃO`.
10. **Energia:** `powercfg /change standby-timeout-ac 0`, `hibernate-timeout-ac 0` e `monitor-timeout-ac 0`.
11. **Windows Update:** `HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU`, `NoAutoRebootWithLoggedOnUsers`
    = 1 (DWORD). Com `WUServer` em `...\WindowsUpdate` (o domínio manda no Windows Update), escreve também `ATENÇÃO`:
    o TI pode desfazer.
12. **Janela de erro:** `HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting`, `DontShowUI` = 1 (DWORD).
13. **Firewall:** sem a regra, `New-NetFirewallRule -DisplayName 'NTV-Playout 3200' -Direction Inbound -Protocol TCP
    -LocalPort 3200 -Action Allow -Profile Domain,Private -RemoteAddress LocalSubnet`; com ela, não cria outra.
14. **Atalhos e conferência:** `criar-atalhos.ps1` põe **Playout** (`http://localhost:3200`) e **Atualizar Playout**
    (`deploy\atualizar.bat`) na área de trabalho pública. Depois, `& "$PSScriptRoot\conferir.ps1" -UsuarioVmix
    <UsuarioVmix>`, e por fim `Instalado. Telas: http://localhost:3200 (ou http://<esta máquina>:3200 na rede).`

- [ ] **Step 1: Escrever `setup.ps1` e `criar-atalhos.ps1`** (o teste estático da Tarefa 9 já cobre os dois).
- [ ] **Step 2: Verificar:** `cd api && npx jest src/instalacao/scripts` e a leitura de sintaxe pelo Docker (como na
  Tarefa 9). Releia cada passo contra o desenho §6.2 e o Review Focus 2 (rodar de novo por cima) e 3 (ACL).
- [ ] **Step 3: Commit** `feat(deploy): setup.ps1 — serviço, tarefas, ffmpeg, firewall e ajustes do Windows`

### Task 11: Atualizar, desinstalar e a documentação da instalação

**Files:**
- Create: `deploy/atualizar.ps1`, `deploy/atualizar.bat`, `deploy/desinstalar.ps1`, `deploy/README.md`
- Modify: `api/SERVICO.md` ("Como rodar" aponta o `deploy/README.md` para instalar), `api/ENSAIO.md` (passo de testar
  a reabertura), `web/README.md` (Node 20 basta para gerar as telas; 22.12 para os testes)

**Interfaces:**
- Consumes: `comum.ps1` (Tarefa 9); o layout e os nomes da Tarefa 10.
- Produces:
  - **`atualizar.ps1 [-Forcar]`** (`#Requires -RunAsAdministrator`):
    - `GET http://localhost:3200/api/no-ar`: com `fase` `preparo` ou `noAr` e sem `-Forcar`, para e diz que há uma
      grade em andamento até `fimDaGrade` (hora de Brasília), e que `-Forcar` reinicia no meio (o ar pode piscar).
      Sem resposta do serviço, segue com `ATENÇÃO` (é quando mais se precisa atualizar);
    - `git fetch origin` e `git checkout -f -B main origin/main` (como o NTV-GC), na `$Raiz`;
    - build da API e da web, troca da `web`, cópia de `reabrir-vmix.ps1` e `comum.ps1`;
    - `nssm restart NTV-Playout`, espera `GET /api/saude` (até 60 s) e mostra a versão;
    - lembra o Ctrl+F5 nas telas abertas.
  - **`atualizar.bat`**: como o `update.bat` do NTV-GC (se eleva sozinho e chama `atualizar.ps1`), em ASCII.
  - **`desinstalar.ps1`** (`#Requires -RunAsAdministrator`):
    - para e remove o serviço;
    - apaga as duas tarefas, os dois atalhos da área de trabalho pública e a regra do firewall;
    - devolve os atalhos de `atalhos-antigos\origem.txt` às pastas de origem;
    - **mantém** `<PastaDeDados>` (configuração, banco, logs) e os ajustes de energia, Windows Update e janela de
      erro, e escreve os comandos para desfazê-los.
  - **`deploy/README.md`**, para quem instala, no tom do `README-deploy.md` do NTV-GC:
    - pré-requisitos (Node ≥ 20 e Git, os mesmos do NTV-GC);
    - clonar `https://github.com/mthsgwg/playout-vmix.git` (por exemplo em `C:\ntv\playout-vmix`);
    - instalar: `powershell -ExecutionPolicy Bypass -File .\setup.ps1 -Preset "D:\vMix\playout.vmix"`;
    - escrever os segredos à mão;
    - login automático: o passo a passo do Autologon da Sysinternals e o aviso da senha que expira;
    - o dia a dia; atualizar; onde estão as coisas; backup do banco; desinstalar; problemas comuns;
    - o **roteiro da máquina de teste**: instalar do zero; rodar o setup de novo por cima (nada duplica, a configuração
      fica igual); abrir as telas de outro computador da rede; fechar o vMix à mão no meio de uma grade (volta em
      segundos, com a SDI); reiniciar a máquina no meio de uma grade (login automático, vMix pela tarefa de logon, SDI
      religada, ar retomado pelo relógio); atualizar fora e durante uma grade; desinstalar e conferir o que ficou;
    - a limpeza da máquina de teste: `nssm remove PlayoutTesteS3Tarefa confirm` (o serviço do spike).

- [ ] **Step 1: Escrever os scripts e a documentação.**
- [ ] **Step 2: Verificar:** `cd api && npx jest` (o teste estático pega `atualizar.ps1`, `desinstalar.ps1` e o
  `.bat`) e a leitura de sintaxe pelo Docker. Confira que todo comando citado no `README.md` existe nos scripts com o
  mesmo nome e os mesmos parâmetros.
- [ ] **Step 3: Commit** `feat(deploy): atualizar, desinstalar e o guia da instalação`

---

## Decisões deste plano (para o usuário revisar)

- **"Usuário entrou há menos de 60 s" vira "o vMix nunca foi visto nesta execução do serviço"** (regra 2b da Tarefa 5).
  O Windows não dá a hora do login sem ler texto traduzido, e o caso que importa é a máquina que acabou de ligar. Um
  vMix que já foi visto e sumiu é reaberto na hora. Se errado: um serviço reiniciado com o vMix fechado espera 60 s
  antes de reabrir.
- **Sem aviso na segunda tentativa.** São três avisos no máximo: o começo, "não reabriu" (depois de duas falhas) e a
  volta. Se errado: um aviso a mais.
- **Um mutex e "não fecha vMix com menos de 90 s"** no `reabrir-vmix.ps1` (eram 120 s até a Ruling R14). Isso cobre a corrida entre a tarefa de
  logon e uma reabertura pedida ao mesmo tempo. Se errado: nada; é uma proteção a mais.
- **A conferência da configuração em Node** (Jest), e o resto da conferência em PowerShell. Se errado: só onde o código
  mora.
- **Sintaxe dos scripts conferida pelo Docker** (imagem oficial do PowerShell), sem instalar nada no Mac. Se o Docker
  não estiver de pé, a tarefa diz que não conferiu.
