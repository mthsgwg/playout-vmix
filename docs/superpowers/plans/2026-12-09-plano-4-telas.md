# Plano 4 — As telas do NTV Playout

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development
> (recomendado) ou superpowers:executing-plans para implementar tarefa por tarefa. Passos com caixa
> (`- [ ]`) para acompanhar.

**Objetivo:** dar ao operador as seis telas do §8 (No ar, Grade modelo, Fim de semana, Registro, Contingência,
Configurações) numa web servida pela própria API, com o que a API ainda não tinha para elas: navegar pelas pastas
da máquina do vMix, plano previsto com horários e conflitos, exceções da data, episódio mais novo, "No ar" completo
e edição sem atropelar outra pessoa.

**Arquitetura:**
- **API** (`api/`, Planos 1 a 3): as Tarefas 1 a 6 acrescentam rotas e campos; o motor continua puro e só ganha
  uma leitura (`Motor.gcsNoAr`). A rota `GET /api/no-ar`, consultada a cada 500 ms, lê só memória.
- **Web** (`web/`, novo, na raiz do repositório): React 19 + Vite + Tailwind com o visual do NTV-GC. Tarefas 7 a 12.
  Os tipos das respostas da API são espelhados à mão em `web/src/api/tipos.ts`.
- **Um processo só:** a API serve o `dist` da web (`@nestjs/serve-static`, como o NTV-GC), na porta 3200; rotas fora
  de `/api` caem no `index.html`.

**Stack:**
- API: a do Plano 3, mais `@nestjs/serve-static` ^5.0.5 (a versão do `ntv-gc-api`).
- Web (versões do `ntv-gc-web`): `react` e `react-dom` ^19.2.0, `react-router-dom` ^6.30.3,
  `@tanstack/react-query` ^5.97.0, `axios` ^1.15.0, `@radix-ui/react-dialog` ^1.1.15, `@radix-ui/react-label`
  ^2.1.8, `@radix-ui/react-slot` ^1.2.4, `class-variance-authority` ^0.7.1, `clsx` ^2.1.1, `tailwind-merge` ^3.5.0,
  `lucide-react` ^0.468.0, `sonner` ^2.0.7; dev: `vite` ^6.0.5, `@vitejs/plugin-react` ^4.3.4, `typescript` ~5.7.3,
  `tailwindcss` ^3.4.17, `postcss` ^8.5.0, `autoprefixer` ^10.4.20, `@types/react` e `@types/react-dom` ^19.2.0,
  `@types/node` ^24.0.0.
- Testes da web: `vitest` ^3.2.4, `jsdom` ^26.1.0, `@testing-library/react` ^16.3.0, `@testing-library/dom` ^10.4.0,
  `@testing-library/user-event` ^14.6.1, `@testing-library/jest-dom` ^6.6.3.

**Spec:** `docs/superpowers/specs/2026-12-09-plano-4-telas-design.md` (o desenho aprovado) e o protótipo aprovado
`docs/superpowers/specs/2026-12-09-plano-4-telas-prototipo.html` (layout e textos de cada tela; o simulador do canto
não entra). Spec principal: `docs/superpowers/specs/2026-11-25-playout-vmix-design.md` §8 e §9.

**Sequência de planos:** 0 spikes → 1 motor → 2 adaptadores + runtime → 3 serviço → **4 telas** → 5 instalação
Windows, vigia do vMix, recuperação, ensaio.

## Restrições globais

- **Motor puro.** `api/src/motor/**` continua puro (`pureza.spec.ts` passa); o serviço importa o motor só por
  `api/src/motor/index.ts`. Todos os testes que já existem continuam passando (os que comparam respostas inteiras
  com `toEqual` são atualizados para os campos novos, sem mudar o que já afirmavam).
- **A tela não manda no vMix.** Os únicos pedidos da web que mexem no ar são `POST /api/no-ar/assumir-manual` e
  `POST /api/no-ar/retomar`. Fora de uma grade em andamento, o serviço só **lê** o vMix (`vmixEstado`).
- **`GET /api/no-ar` lê só memória:** nada de banco, disco, ffprobe nem rede; o custo por consulta não cresce com o
  tamanho da grade além de montar a lista.
- **Datas e horários:** datas `AAAA-MM-DD`; horários `HH:MM:SS` (a API aceita `HH:MM`); instantes em milissegundos
  desde a época; tudo que a tela mostra é horário de Brasília, **−03:00 fixo**, como a API
  (`instante(data, h) = Date.parse(\`${data}T${h}-03:00\`)`).
- **API:** porta **3200**, prefixo `/api`; todo erro `{ statusCode, message: string[] }` em português; campo
  desconhecido é erro; caminho do campo na mensagem (`itens[1].limite: ...`).
- **Content-Type:** todo pedido da web que não é GET manda `Content-Type: application/json` e um corpo JSON (`{}`
  quando não há o que mandar); sem isso a API responde 415.
- **Pastas:** navegar e ler duração pela rota de arquivos só dentro de `midia.pastas`, depois de normalizar `..`,
  barras e (no Windows) maiúsculas.
- **Segredos:** nenhuma resposta, log ou tela mostra o token do Telegram, o chat nem a URL do sinal de vida.
- **Testes sem rede de verdade:** nada de vMix, NTV-GC, Telegram ou ffprobe reais; SQLite `:memory:`; na web, a API
  é falsa (`web/src/testes/api-falsa.ts`).
- **Visual do NTV-GC:** as mesmas variáveis de `ntv-gc-web/src/index.css` (`--primary: 214 100% 31%`,
  `--accent: 36 100% 50%`, `--onair: 0 84% 55%`, `--muted: 210 20% 96%`, `--border: 214 32% 91%`,
  `--destructive: 0 84% 60%`...), cabeçalho `bg-primary` com as abas, conteúdo `max-w-6xl`. Layout e textos de cada
  tela: os do protótipo.
- **Textos** em português, curtos, dizendo o que aconteceu e o que o sistema fez.
- **Ensaio.** `npm run ensaio` e `ENSAIO.md` continuam funcionando.

## Foco de revisão

1. **Caminho que escapa das pastas liberadas** (`D:\Programas\..\Windows`, `D:\Programas2`, `d:/programas/../..`,
   relativo, UNC, outro disco): 403, nunca a listagem. Testes na Tarefa 2 (`pastas-liberadas.spec.ts`).
2. **Duas pessoas salvando a mesma data ou o mesmo modelo:** a segunda recebe 409 e nada se perde em silêncio,
   inclusive na grade armada. Testes na Tarefa 4.
3. **A consulta de 500 ms tocando o banco:** um teste espiona os repositórios durante `GET /api/no-ar` (Tarefa 5).
4. **Pasta com centenas de vídeos no Escolher…:** a tela pede uma duração por vez e para quando o diálogo fecha; o
   serviço roda um ffprobe por vez, mesmo com dois navegadores pedindo. Testes nas Tarefas 2 e 9.
5. **Serviço que para de responder com a tela "No ar" aberta:** a tela avisa ("o serviço do playout não responde
   desde HH:MM:SS") em vez de mostrar o último estado como se fosse o de agora. Teste na Tarefa 8.

## Pendências cobertas

Do desenho, §7.5 (pendências do Plano 3): cache do `getMe`, configuração pública por lista, CSV contra fórmula
(Tarefa 1); `Content-Type` na web (Tarefa 7).

## Decisões deste plano (para o usuário revisar)

- **Rotas novas:** `GET /api/arquivos`, `GET /api/arquivos/duracao`, `GET /api/arquivos/origem`,
  `GET /api/grades/:data/plano`, `GET /api/modelos/:dia/plano`, `GET /api/registro` (datas), `GET /api/vmix/fixos`.
- **Plano previsto em rota própria:** a lista aparece na hora e os horários chegam quando o ffprobe termina.
- **Versão = `atualizadoEm` da linha**, sempre crescente. O `PUT` sem `versao` continua valendo (curl, ensaio); a web
  sempre manda.
- **Durações em cache só na memória** (até 5000 arquivos, chave caminho + data + tamanho); um reinício lê de novo.
- **`getMe` guardado por 60 s** (resposta boa ou falha).
- **Exceções da data** comparadas com o modelo guardado quando a grade foi gerada; grades geradas antes deste plano
  não têm marcas.
- **Prévia de uma origem** (`/arquivos/origem`) aceita qualquer caminho, como a prévia da grade já aceita; navegar e
  ler a duração de um vídeo da lista ficam presos a `midia.pastas`. Atalhos e links simbólicos não aparecem na
  navegação.
- **"Desde quando está em manual"** fica na memória do serviço; depois de um reinício em manual, a faixa diz só
  "operação manual".
- **Inputs SRT do diálogo:** os de tipo `SRT` no vMix; se nenhum tiver esse tipo, a lista mostra todos.
- **Ids de item novos** gerados com `crypto.getRandomValues` (o `crypto.randomUUID` não existe em página aberta por
  `http://` de outro computador).
- **"Desarmar" desabilitado pelo relógio do navegador** (10 min antes do primeiro item); a API recusa de qualquer
  jeito.
- **A web fica em `<pasta do serviço>/web`** (ou `WEB_DIST`); o Plano 5 põe lá no instalador.

---

### Task 1: Configuração e pendências do Plano 3

**Files:**
- Modify: `api/src/runtime/config.ts` (`midia.pastas`)
- Modify: `api/src/servico/saude.controller.ts` (`configuracaoPublica` por lista)
- Modify: `api/src/registro/csv.ts` (fórmula)
- Modify: `api/src/conferencia/conferencia.service.ts` (cache do `getMe`)
- Modify: `api/exemplos/playout.config.json`, `api/ENSAIO.md` e `api/SERVICO.md` (linha de `midia.pastas` na tabela
  da configuração)
- Test: `api/src/runtime/config.spec.ts`, `api/src/servico/app.spec.ts`, `api/src/registro/csv.spec.ts`,
  `api/src/conferencia/conferencia.spec.ts`

**Interfaces:**
- Produces: `ConfigPlayout['midia']['pastas']: string[]`;
  `configuracaoPublica(config: ConfigPlayout): ConfiguracaoPublica` (interface exportada, campo a campo:
  `vmix {url, inputs, pastaSnapshots, pastaGravacoes}`, `ntvGc {url}`, `telegram {configurado}`,
  `sinalDeVida {configurado}`, `tempos`, `servico {porta, banco}`, `midia {ffprobe, ffmpeg, pastas}`,
  `conferencia`).

- [ ] **Step 1: Testes que falham**

```ts
// config.spec.ts (BASE: a configuração mínima que o spec já usa)
it('midia.pastas: padrão lista vazia', () => expect(lerConfig(BASE).midia.pastas).toEqual([]));
it('midia.pastas: lista de caminhos', () => {
  const c = lerConfig({ ...BASE, midia: { pastas: ['D:\\Programas', 'E:\\Institucionais'] } });
  expect(c.midia.pastas).toEqual(['D:\\Programas', 'E:\\Institucionais']);
});
it('midia.pastas: recusa o que não é lista de textos, com o caminho', () => {
  expect(() => lerConfig({ ...BASE, midia: { pastas: 'D:\\Programas' } })).toThrow('midia.pastas: ');
  expect(() => lerConfig({ ...BASE, midia: { pastas: ['D:\\Programas', ''] } })).toThrow('midia.pastas[1]: ');
});

// app.spec.ts
it('GET /api/configuracao monta a resposta pela lista: campo novo da configuração não vaza', async () => {
  // config com telegram { token: 'TOKEN-123', chatId: '-100999' } e um bloco a mais posto à força:
  // { ...config, extra: { segredo: 'NAO-MOSTRAR' } } as unknown as ConfigPlayout
  const res = await http.get('/api/configuracao').expect(200);
  expect(res.body.telegram).toEqual({ configurado: true });
  for (const s of ['TOKEN-123', '-100999', 'NAO-MOSTRAR']) expect(JSON.stringify(res.body)).not.toContain(s);
});
it('GET /api/configuracao tira usuário e senha das URLs', async () => {
  // vmix.url = 'http://admin:senha@127.0.0.1:8088'
  expect((await http.get('/api/configuracao')).body.vmix.url).toBe('http://127.0.0.1:8088');
});

// csv.spec.ts
it.each(['=1+1', '+5', '-2', '@SOMA(A1)', '\tx'])('protege %j contra fórmula no Excel', (v) => {
  expect(paraCsv([[v]])).toBe(`\uFEFF'${v}\r\n`);
});
it('texto comum não muda', () => expect(paraCsv([['Missa', '10:00:00']])).toBe('\uFEFFMissa;10:00:00\r\n'));

// conferencia.spec.ts (dependencias.telegram = { conferir })
it('GET /api/servicos pergunta ao Telegram no máximo uma vez a cada 60 s', async () => {
  const conferir = jest.fn(async () => {});
  // ...app com { telegram: { conferir } }
  await http.get('/api/servicos'); await http.get('/api/servicos');
  expect(conferir).toHaveBeenCalledTimes(1);
  relogio.avancar(60_001);
  await http.get('/api/servicos');
  expect(conferir).toHaveBeenCalledTimes(2);
});
it('a falha do Telegram também fica guardada pelos 60 s', async () => {
  const conferir = jest.fn(async () => { throw new Error('401 Unauthorized'); });
  const a = await http.get('/api/servicos'); const b = await http.get('/api/servicos');
  expect(conferir).toHaveBeenCalledTimes(1);
  expect(b.body.telegram).toEqual(a.body.telegram);
  expect(b.body.telegram.ok).toBe(false);
});
it('dois pedidos ao mesmo tempo esperam a mesma pergunta', async () => {
  await Promise.all([http.get('/api/servicos'), http.get('/api/servicos')]);
  expect(conferir).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest runtime/config servico/app registro/csv conferencia/conferencia`
Expected: FAIL nos testes novos (`pastas` indefinido, token vazando pelo bloco extra, `=1+1` sem aspa, `conferir`
chamado 2 vezes).

- [ ] **Step 3: Implementar**

- `lerMidia`: bloco aceita `pastas`; cada item texto não vazio; padrão `[]`.
- `configuracaoPublica`: monta campo a campo (nunca `...resto`); `semCredenciais(url)` troca
  `^([a-z][a-z0-9+.-]*://)[^/@]*@` por `$1`.
- `campo` do CSV: valor que começa com `=`, `+`, `-`, `@`, tab ou CR ganha `'` na frente, antes da regra das aspas.
- `ConferenciaService.servicos`: o resultado do `telegram.conferir()` (bom ou falha) vale 60 s
  (`TELEGRAM_VALE_MS = 60_000`, pelo `dependencias.relogio`); o pedido em andamento é compartilhado. vMix e NTV-GC
  continuam perguntados a cada pedido.
- Exemplo de configuração com `"pastas": ["D:\\Programas"]`; linha de `midia.pastas` nas tabelas do `ENSAIO.md` e
  do `SERVICO.md`: "pastas que as telas podem navegar para escolher vídeos; vazio: só digitando o caminho".

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest && npx tsc --noEmit`
Expected: tudo PASS, sem erro de tipo.

- [ ] **Step 5: Commit**

```bash
git add api && git commit -m "feat(api): midia.pastas, configuração pública por lista, CSV contra fórmula e getMe em cache"
```

---

### Task 2: Arquivos — navegar pelas pastas, duração em cache, prévia de uma origem

**Files:**
- Create: `api/src/midia/pastas-liberadas.ts`, `api/src/midia/duracoes.ts`, `api/src/midia/arquivos.controller.ts`
- Create: `api/src/servico/testes/disco-falso.ts` (falsos de disco e de ffprobe para os specs desta e das próximas
  tarefas)
- Modify: `api/src/midia/arquivos.ts` (`NavegadorDePastas`, `ArquivosDoDisco.conteudo`),
  `api/src/midia/episodio.ts` (exportar `ehVideo`), `api/src/servico/dependencias.ts` (`pastas`),
  `api/src/servico/app.ts` (controlador e provider)
- Test: `api/src/midia/pastas-liberadas.spec.ts`, `api/src/midia/duracoes.spec.ts`,
  `api/src/midia/arquivos.controller.spec.ts`, `api/src/midia/arquivos.spec.ts`

**Interfaces:**
- Produces:
  - `pastaLiberada(caminho: string, raizes: readonly string[]): string | null` — o caminho normalizado se está numa
    raiz (ou é uma), senão `null`. Estilo pelo das raízes: alguma raiz `^[A-Za-z]:[\\/]` ou `^\\\\` → `path.win32`
    (comparação sem maiúsculas); senão `path.posix`. Relativo → `null`. Sem barra no fim.
  - `acimaDe(pasta: string, raizes: readonly string[]): string | null` — a pasta de cima se ainda está numa raiz;
    `null` quando `pasta` é uma raiz.
  - `interface NavegadorDePastas { conteudo(pasta: string): Promise<{ pastas: string[]; arquivos: InfoArquivo[] }> }`
    — subpastas (caminho inteiro, em ordem de nome sem maiúsculas, sem as que começam com `.` e sem links
    simbólicos) e arquivos; pasta que não existe ou não é pasta rejeita com `code` `ENOENT`/`ENOTDIR`.
    `DependenciasServico.pastas: NavegadorDePastas` (a real é a mesma instância de `ArquivosDoDisco`).
  - `class CacheDeDuracoes { constructor(midia: LeitorDeMidia, maximo = 5000); duracaoMs(info: InfoArquivo): Promise<number>; emCache(info: InfoArquivo): number | null }`
    — provider do Nest (`useFactory` com `DEPENDENCIAS`).
  - Rotas e tipos (exportados de `arquivos.controller.ts`):
    - `GET /api/arquivos[?pasta=]` → `ConteudoDePasta { pasta: string | null; acima: string | null; pastas: string[]; videos: VideoDaPasta[] }`;
      sem `pasta`: `{ pasta: null, acima: null, pastas: <midia.pastas como estão>, videos: [] }`.
    - `VideoDaPasta { caminho: string; nome: string; modificadoEm: number; tamanho: number; duracaoMs: number | null; maisNovo: boolean }`,
      do mais novo para o mais velho (o desempate de `escolherEpisodio`); `maisNovo` no que `escolherEpisodio`
      escolheria; `duracaoMs` só do cache.
    - `GET /api/arquivos/duracao?caminho=` → `{ duracaoMs: number }`.
    - `GET /api/arquivos/origem?tipo=pasta|arquivo&caminho=&data=` → `PreviaDeOrigem { arquivo: InfoArquivo | null; duracaoMs: number | null; antigo: boolean; erro: string | null }`
      (`data` opcional: hoje).
  - `servico/testes/disco-falso.ts`: `discoFalso(pastas: Record<string, InfoArquivo[]>, soltos?: InfoArquivo[]): SistemaDeArquivos & NavegadorDePastas`
    (subpastas: as chaves cuja pasta de cima é a pedida; mutável para os testes acrescentarem vídeos) e
    `midiaFalsa(duracoes?: Record<string, number>, padraoMs = 30 * 60_000): LeitorDeMidia & { duracaoMs: jest.Mock }`
    (caminho com duração `-1` rejeita com `Error('arquivo corrompido')`).

- [ ] **Step 1: Testes que falham**

```ts
// pastas-liberadas.spec.ts
const W = ['D:\\Programas', 'E:\\Institucionais'];
it.each([
  ['D:\\Programas', 'D:\\Programas'],
  ['D:\\Programas\\Missa\\', 'D:\\Programas\\Missa'],
  ['d:/programas/missa', 'd:\\programas\\missa'],
  ['D:\\Programas\\Missa\\..\\Novela', 'D:\\Programas\\Novela'],
])('%j fica dentro', (c, esperado) => expect(pastaLiberada(c, W)).toBe(esperado));
it.each(['D:\\Programas\\..\\Windows', 'd:/programas/../..', 'D:\\Programas2', 'D:\\', 'Programas\\Missa',
  '\\\\servidor\\Programas', 'C:\\Programas', ''])('%j fica fora', (c) => expect(pastaLiberada(c, W)).toBeNull());
it('posix diferencia maiúsculas', () => {
  expect(pastaLiberada('/midia/Programas/x', ['/midia/programas'])).toBeNull();
  expect(pastaLiberada('/midia/programas/../programas/x', ['/midia/programas'])).toBe('/midia/programas/x');
});
it('sem raízes, nada fica dentro', () => expect(pastaLiberada('D:\\Programas', [])).toBeNull());
it('acimaDe', () => {
  expect(acimaDe('D:\\Programas\\Missa', W)).toBe('D:\\Programas');
  expect(acimaDe('D:\\Programas', W)).toBeNull();
});

// duracoes.spec.ts
const a = { caminho: 'D:\\P\\a.mp4', modificadoEm: 1, tamanho: 10 };
it('lê uma vez por arquivo e versão', async () => {
  const midia = { duracaoMs: jest.fn(async () => 1000) };
  const cache = new CacheDeDuracoes(midia);
  await cache.duracaoMs(a); await cache.duracaoMs(a);
  expect(midia.duracaoMs).toHaveBeenCalledTimes(1);
  expect(cache.emCache(a)).toBe(1000);
  await cache.duracaoMs({ ...a, tamanho: 11 });
  expect(midia.duracaoMs).toHaveBeenCalledTimes(2);
});
it('um ffprobe por vez', async () => { /* midia com promessas controladas; pede a, b, c sem esperar:
  só 1 chamada até a primeira resolver; depois 2; depois 3 */ });
it('o mesmo arquivo pedido duas vezes ao mesmo tempo lê uma vez', async () => { /* 1 chamada, as duas resolvem */ });
it('falha não fica guardada', async () => { /* rejeita; emCache null; o próximo pedido chama de novo */ });
it('passou do máximo: o mais velho sai', async () => { /* maximo 2; a, b, c → emCache(a) null, emCache(c) número */ });

// arquivos.controller.spec.ts — config.midia.pastas = W; disco falso:
// 'D:\\Programas': [], 'D:\\Programas\\Missa': [ep1 (05/12), ep2 (12/12), leia-me.txt], 'E:\\Institucionais': []
it('sem pasta: as raízes', async () => {
  expect((await http.get('/api/arquivos').expect(200)).body)
    .toEqual({ pasta: null, acima: null, pastas: W, videos: [] });
});
it('com pasta: subpastas e vídeos, o mais novo primeiro e marcado', async () => {
  const raiz = (await http.get('/api/arquivos').query({ pasta: 'D:\\Programas' })).body;
  expect(raiz).toMatchObject({ pasta: 'D:\\Programas', acima: null, pastas: ['D:\\Programas\\Missa'] });
  const missa = (await http.get('/api/arquivos').query({ pasta: 'D:\\Programas\\Missa' })).body;
  expect(missa.acima).toBe('D:\\Programas');
  expect(missa.videos.map((v) => [v.nome, v.maisNovo, v.duracaoMs])).toEqual([['ep2.mp4', true, null], ['ep1.mp4', false, null]]);
});
it('duração lida aparece na listagem', async () => {
  await http.get('/api/arquivos/duracao').query({ caminho: 'D:\\Programas\\Missa\\ep2.mp4' })
    .expect(200, { duracaoMs: 30 * 60_000 });
  const missa = (await http.get('/api/arquivos').query({ pasta: 'D:\\Programas\\Missa' })).body;
  expect(missa.videos[0].duracaoMs).toBe(30 * 60_000);
});
it('fora das raízes: 403', async () => {
  const res = await http.get('/api/arquivos').query({ pasta: 'D:\\Programas\\..\\Windows' }).expect(403);
  expect(res.body.message[0]).toContain('fora das pastas liberadas');
});
it('pasta que não existe: 404', () => http.get('/api/arquivos').query({ pasta: 'D:\\Programas\\Nada' }).expect(404));
it('duração: fora 403, não é vídeo 400, ffprobe que falha 422 com o motivo', async () => { /* leia-me.txt → 400;
  vídeo com duração -1 no falso → 422 e message[0] contém 'arquivo corrompido' */ });
it('origem pasta: o mais novo, com duração e antigo', async () => {
  const res = await http.get('/api/arquivos/origem')
    .query({ tipo: 'pasta', caminho: 'D:\\Programas\\Missa', data: '2026-12-12' }).expect(200);
  expect(res.body).toEqual({ arquivo: { caminho: 'D:\\Programas\\Missa\\ep2.mp4', modificadoEm: EP2, tamanho: 1000 },
    duracaoMs: 30 * 60_000, antigo: false, erro: null });
});
it('origem pasta sem vídeo: erro, sem arquivo', async () => { /* erro 'a pasta "D:\\Programas" não tem nenhum vídeo' */ });
it('origem: tipo inválido ou data inválida 400', async () => { /* tipo 'disco' → 400; data '2026-13-01' → 400 */ });
it('dois pedidos de duração ao mesmo tempo: um ffprobe por vez', async () => { /* ver midiaFalsa com promessa presa */ });

// arquivos.spec.ts (ArquivosDoDisco de verdade, pasta temporária)
it('conteudo: subpastas em ordem, sem escondidas nem links; arquivos', async () => { /* mkdtemp com 'b', 'A', '.x',
  link simbólico 'atalho' → pastas [A, b]; arquivo 'v.mp4' em arquivos */ });
it('conteudo de pasta que não existe rejeita com ENOENT', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest midia`
Expected: FAIL (módulos e rotas que não existem).

- [ ] **Step 3: Implementar**

- Rotas no `ArquivosController` (`@Controller('arquivos')`): textos dos erros — 403
  `a pasta "<caminho>" está fora das pastas liberadas (midia.pastas)`; 404 `a pasta "<caminho>" não existe` /
  `o arquivo "<caminho>" não existe`; 400 `"<nome>" não é um vídeo`; 422 `não deu para ler a duração de "<nome>": <motivo>`.
  `caminho`/`pasta`/`tipo` faltando ou vazios: 400 com o nome do parâmetro.
- `CacheDeDuracoes`: chave `${caminho}|${modificadoEm}|${tamanho}`; fila de uma leitura por vez; pedido igual em
  andamento compartilha a promessa; falha não entra; acima de `maximo`, sai a entrada mais antiga (ordem de inserção
  do `Map`).
- `GET /api/arquivos/origem`: `infoDaOrigem` + `CacheDeDuracoes`; falha do disco ou da pasta vai em `erro` (com
  `arquivo: null`); falha do ffprobe vai em `erro` com o arquivo achado e `duracaoMs: null`.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest && npx tsc --noEmit`
Expected: tudo PASS.

- [ ] **Step 5: Commit**

```bash
git add api && git commit -m "feat(api): navegar pelas pastas liberadas, duração em cache e prévia de uma origem"
```

---

### Task 3: Plano previsto de uma grade e de um modelo

**Files:**
- Create: `api/src/grades/plano.ts` (montar o plano a partir da grade do motor), `api/src/grades/plano.service.ts`
- Modify: `api/src/grades/para-o-motor.ts` (grade do motor sem congelado), `api/src/grades/horarios.ts`
  (`proximaDataDoDia`), `api/src/grades/grades.controller.ts`, `api/src/grades/modelos.controller.ts`,
  `api/src/servico/app.ts`
- Test: `api/src/grades/plano.spec.ts`, `api/src/grades/horarios.spec.ts`, `api/src/grades/para-o-motor.spec.ts`

**Interfaces:**
- Consumes: `CacheDeDuracoes` (Tarefa 2), `infoDaOrigem`, `episodioAntigo`, `procurar`, `planoNominal`,
  `conflitos`, `textoDoConflito`, `discoFalso`/`midiaFalsa` (Tarefa 2).
- Produces (exportados de `grades/plano.ts`):

```ts
export type ArquivoPrevisto = InfoArquivo & { duracaoMs: number | null; antigo: boolean };
export interface ItemPrevisto {
  itemId: string;
  inicio: number; fim: number;          // a janela do item no plano nominal
  desfecho: Desfecho;                    // da janela: 'ok' | 'cortadoPorFixo' | 'pulado' ...
  arquivo: ArquivoPrevisto | null;       // gravado: o vídeo que entraria (null: não achou)
  reserva: ArquivoPrevisto | null;       // live: a reserva que entraria (null: sem reserva ou não achou)
}
export interface PlanoPrevisto {
  data: string;
  itens: ItemPrevisto[];                                  // um por item, na ordem da grade
  contingencias: Array<{ inicio: number; fim: number }>;  // contingência entre itens (entre o primeiro início e o último fim)
  conflitos: Array<{ itemId: string | null; texto: string }>;
  problemas: Array<{ itemId: string; texto: string }>;
}
```
  - `proximaDataDoDia(hoje: string, dia: number): string` — `hoje` se for o dia; senão a próxima data com esse dia.
  - `gradeDoMotorPrevista(data: string, itens: ItemModelo[], gravacoes: GravacaoModelo[], escolhidos: ReadonlyMap<string, { item: Arquivo | null; reserva: Arquivo | null }>): GradeDoDia`
    em `para-o-motor.ts` — como `paraGradeDoMotor`, mas o arquivo vem de `escolhidos`; gravado sem arquivo entra
    como `{ caminho: '', duracaoMs: 0 }`; a live usa `item.input` como `inputSrt` e a reserva escolhida (ou `null`).
  - `PlanoService.daGrade(data: string): Promise<PlanoPrevisto>` e `PlanoService.doModelo(dia: number): Promise<PlanoPrevisto>`.
  - Rotas `GET /api/grades/:data/plano` (sem grade: 404) e `GET /api/modelos/:dia/plano` (modelo sem itens: 404
    `não há modelo para <dia>`; dia inválido: 400).

- [ ] **Step 1: Testes que falham**

```ts
// plano.spec.ts — agora: quinta 2026-12-10 12:00; MIN = 60_000; hm(t) = horário −03:00 'HH:MM' (helper do teste)
// disco: 'D:\\P\\A': [a1 (30 min)], 'D:\\P\\C': [c1 (30 min)], solto 'D:\\P\\b.mp4' (20 min)
// A: fixo 10:00 pasta D:\P\A; B: em seguida arquivo D:\P\b.mp4; C: fixo 11:00 pasta D:\P\C
it('modelo: horários, contingência entre itens, na próxima data do dia', async () => {
  await http.put('/api/modelos/6').send({ itens: [A, B, C], gravacoes: [] }).expect(200);
  const { body } = await http.get('/api/modelos/6/plano').expect(200);
  expect(body.data).toBe('2026-12-12');
  expect(body.itens.map((i) => [i.itemId, hm(i.inicio), hm(i.fim), i.desfecho]))
    .toEqual([['a', '10:00', '10:30', 'ok'], ['b', '10:30', '10:50', 'ok'], ['c', '11:00', '11:30', 'ok']]);
  expect(body.contingencias.map((c) => [hm(c.inicio), hm(c.fim)])).toEqual([['10:50', '11:00']]);
  expect(body.itens[0].arquivo).toMatchObject({ caminho: 'D:\\P\\A\\a1.mp4', duracaoMs: 30 * MIN, antigo: false });
  expect(body.conflitos).toEqual([]); expect(body.problemas).toEqual([]);
});
it('conflito: o texto do motor, com o item', async () => {
  // b.mp4 com 40 min
  expect(body.conflitos).toEqual([{ itemId: 'b', texto: '"B" passa das 11h00 em 10 min' }]); // `hora` do motor
});
it('pasta sem vídeo: problema, arquivo null e o item com duração zero', async () => {
  // 'D:\\P\\A' vazia
  expect(body.problemas).toEqual([{ itemId: 'a', texto: 'a pasta "D:\\P\\A" não tem nenhum vídeo' }]);
  expect(body.itens[0].arquivo).toBeNull();
  expect(hm(body.itens[1].inicio)).toBe('10:00');
});
it('ffprobe que falha: problema com o motivo, arquivo sem duração', async () => {
  // a1 com duração -1 no falso
  expect(body.problemas).toEqual([{ itemId: 'a', texto: 'não deu para ler a duração de "a1.mp4": arquivo corrompido' }]);
  expect(body.itens[0].arquivo).toMatchObject({ caminho: 'D:\\P\\A\\a1.mp4', duracaoMs: null });
});
it('live: input que não está no vMix', async () => {
  // live L fixo 12:00 limite 13:00 input 'SRT9'; vmixEstado sem esse input
  expect(body.problemas).toContainEqual({ itemId: 'l', texto: 'não achei o input "SRT9" no vMix' });
});
it('live com o vMix fora: diz que não deu para conferir', async () => {
  expect(body.problemas).toContainEqual({ itemId: 'l', texto: 'não deu para conferir o input "SRT9": o vMix não respondeu' });
});
it('grade armada: pelo congelado, sem ffprobe nem disco', async () => {
  // gerar e armar a grade de 2026-12-12; midia.duracaoMs.mockClear()
  const { body } = await http.get('/api/grades/2026-12-12/plano').expect(200);
  expect(midia.duracaoMs).not.toHaveBeenCalled();
  expect(hm(body.itens[1].inicio)).toBe('10:30');
});
it('não armada: o ffprobe roda uma vez por arquivo entre dois planos', async () => {
  await http.get('/api/grades/2026-12-12/plano'); await http.get('/api/grades/2026-12-12/plano');
  expect(midia.duracaoMs).toHaveBeenCalledTimes(3);
});
it('sem grade: 404; modelo vazio: 404; dia 7: 400', ...);

// horarios.spec.ts
it('proximaDataDoDia', () => {
  expect(proximaDataDoDia('2026-12-10', 4)).toBe('2026-12-10');
  expect(proximaDataDoDia('2026-12-10', 6)).toBe('2026-12-12');
  expect(proximaDataDoDia('2026-12-10', 3)).toBe('2026-12-16');
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest grades/plano grades/horarios grades/para-o-motor`
Expected: FAIL (rotas e funções que não existem).

- [ ] **Step 3: Implementar**

- `montarPlano(grade: GradeDoDia, tempos: Tempos, extras: { arquivos: Map<string, {arquivo, reserva}>; problemas: PlanoPrevisto['problemas'] }): PlanoPrevisto`
  em `plano.ts`: `planoNominal` dá as janelas (uma por item, na ordem) e os segmentos; contingências são os
  segmentos de fonte `contingencia` entre o início da primeira janela e o fim da última, juntando os vizinhos;
  conflitos por `conflitos` + `textoDoConflito` (o de gravação sai com `itemId: null`).
- `PlanoService`: grade armada → `paraGradeDoMotor`, arquivos do congelado (com `antigo`), sem problemas;
  não armada e modelo → para cada origem, `infoDaOrigem` + `CacheDeDuracoes`; o vMix é lido uma vez, só se há live
  e a grade não está armada. Textos dos problemas: o `erro` da origem como veio; ffprobe
  `não deu para ler a duração de "<nome>": <motivo>`; reserva `reserva: <texto>`; input pelo `procurar`; vMix fora
  `não deu para conferir o input "<input>": o vMix não respondeu`.
- Modelo: data `proximaDataDoDia(dataDe(relogio()), dia)`; a grade do motor sai de `gerarGrade(modelo, data)`.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest && npx tsc --noEmit`
Expected: tudo PASS.

- [ ] **Step 5: Commit**

```bash
git add api && git commit -m "feat(api): plano previsto da grade e do modelo, com conflitos e problemas"
```

---

### Task 4: Grade — versão contra edição atropelada, exceções da data, episódio mais novo

**Files:**
- Create: `api/src/grades/versao.ts`, `api/src/grades/excecoes.ts`
- Modify: `api/src/grades/grade.entity.ts` (coluna `modelo`), `api/src/grades/tipos.ts` (`GradeSalva.versao`,
  `ModeloDoDia.versao`, `maisNovo` na prévia), `api/src/grades/leitura.ts` (`versao` no corpo do PUT),
  `api/src/grades/grades.service.ts`, `api/src/grades/armada.service.ts`, `api/src/grades/modelos.service.ts`,
  `api/src/grades/grades.controller.ts`, `api/src/grades/modelos.controller.ts`
- Test: `api/src/grades/grades.spec.ts`, `api/src/grades/armar.spec.ts`, `api/src/grades/modelos.spec.ts`,
  `api/src/grades/excecoes.spec.ts`, `api/src/grades/leitura.spec.ts`

**Interfaces:**
- Consumes: `escolherEpisodio`, `discoFalso`/`midiaFalsa` (Tarefa 2).
- Produces:
  - `GradeSalva.versao: number` (o `atualizadoEm` da linha) e `ModeloDoDia.versao: number | null` (`null`: o dia não
    tem modelo guardado) em toda resposta que traz uma grade ou um modelo.
  - `proximaVersao(anterior: number | null, agora: number): number` = `anterior === null ? agora : Math.max(agora, anterior + 1)`;
    **todo** `atualizadoEm` gravado em `grades.service.ts`, `armada.service.ts` e `modelos.service.ts` passa por ela.
  - Corpo do `PUT /api/grades/:data` e `PUT /api/modelos/:dia`: `{ itens, gravacoes, versao? }` — `versao` número
    (ou `null`, só no modelo: "o dia não tinha modelo"); ausente: sem conferência (compatível com curl e ensaio).
    `lerCorpoDeItens` devolve `{ itens, gravacoes, versao: number | null | undefined }`.
  - 409 da versão velha: grade `outra pessoa mudou a grade de <textoDaData>; recarregue a tela e refaça a mudança`;
    modelo `outra pessoa mudou o modelo de <nomeDoDiaDaSemana>; recarregue a tela e refaça a mudança`.
  - `GradeEntidade.modelo: ItemModelo[] | null` (`simple-json`, nullable): os itens do modelo quando a grade foi
    gerada; `gerar` grava.
  - `excecoesDaData(itens: readonly ItemModelo[], modelo: readonly ItemModelo[] | null): Excecoes`, com
    `Excecoes { itens: Record<string, 'incluido' | 'alterado'>; tirados: string[] }` — por id: fora do modelo
    `incluido`; diferente do item do modelo (sem `congelado`, `isDeepStrictEqual`) `alterado`; `tirados`: nomes dos
    itens do modelo que a grade não tem, na ordem do modelo; `modelo` `null` → `{ itens: {}, tirados: [] }`.
  - `GET /api/grades/:data` → `{ grade: GradeSalva; previa: Previa[]; excecoes: Excecoes }`.
  - Prévia: a parte de cada arquivo (`arquivo`, `antigo`, `erro`) ganha `maisNovo: InfoArquivo | null` — na grade
    armada, origem `pasta` (do gravado e da reserva), o `escolherEpisodio` de agora quando difere do congelado
    (caminho, data ou tamanho); falha ao listar a pasta → `null`. Nas outras grades, sempre `null`.

- [ ] **Step 1: Testes que falham**

```ts
// grades.spec.ts — SABADO = '2026-12-12'
it('PUT com a versão lida salva e devolve versão maior', async () => {
  const { grade } = (await http.get(`/api/grades/${SABADO}`)).body;
  const res = await http.put(`/api/grades/${SABADO}`).send({ itens: grade.itens, gravacoes: [], versao: grade.versao }).expect(200);
  expect(res.body.versao).toBeGreaterThan(grade.versao);
});
it('PUT com versão velha: 409 e a grade fica como a outra pessoa deixou', async () => {
  const v = (await http.get(`/api/grades/${SABADO}`)).body.grade.versao;
  await http.put(`/api/grades/${SABADO}`).send({ itens: [A_RENOMEADO], gravacoes: [], versao: v }).expect(200);
  const res = await http.put(`/api/grades/${SABADO}`).send({ itens: [A], gravacoes: [], versao: v }).expect(409);
  expect(res.body.message[0]).toContain('outra pessoa mudou a grade de');
  expect((await http.get(`/api/grades/${SABADO}`)).body.grade.itens[0].nome).toBe(A_RENOMEADO.nome);
});
it('PUT sem versão continua valendo', ...);
it('relógio parado: duas gravações seguidas têm versões diferentes', ...); // proximaVersao
it('gerar de novo, armar, desarmar e reescolher mudam a versão', ...);

// armar.spec.ts
it('grade armada: PUT com versão velha 409, sem tocar no runtime', async () => { /* armar; v; editar com v → 200;
  editar de novo com v → 409; a grade do runtime é a da primeira edição */ });
it('armada: a prévia mostra o episódio mais novo da pasta', async () => {
  // armar com ep1; acrescentar ep2 (mais novo) no disco falso
  const { previa } = (await http.get(`/api/grades/${SABADO}`)).body;
  expect(previa[0].maisNovo).toMatchObject({ caminho: 'D:\\P\\A\\ep2.mp4' });
});
it('depois de reescolher, maisNovo some', ...);
it('não armada: maisNovo sempre null', ...);

// modelos.spec.ts
it('dia sem modelo tem versão null; PUT com null cria; outro PUT com null: 409', async () => {
  expect((await http.get('/api/modelos/6')).body.versao).toBeNull();
  await http.put('/api/modelos/6').send({ itens: [A], gravacoes: [], versao: null }).expect(200);
  const res = await http.put('/api/modelos/6').send({ itens: [A], gravacoes: [], versao: null }).expect(409);
  expect(res.body.message[0]).toContain('outra pessoa mudou o modelo de sábado');
});
it('modelo: PUT com versão velha 409; tirar todos os itens com a versão certa apaga e volta a null', ...);

// excecoes.spec.ts
it('incluído, alterado e tirados', () => {
  expect(excecoesDaData([A_RENOMEADO, C, D], [A, B, C]))
    .toEqual({ itens: { a: 'alterado', d: 'incluido' }, tirados: ['B'] });
});
it('só a ordem mudou: nenhuma exceção', () => expect(excecoesDaData([C, A], [A, C])).toEqual({ itens: {}, tirados: [] }));
it('o congelado não conta como mudança', ...);
it('sem modelo guardado: nenhuma marca', () => expect(excecoesDaData([A], null)).toEqual({ itens: {}, tirados: [] }));
// grades.spec.ts
it('GET mostra as exceções pelo modelo de quando a grade foi gerada, não pelo de agora', async () => {
  /* gerar; mudar o modelo do sábado; GET → excecoes vazio */
});
// leitura.spec.ts
it('versao: número, null ou ausente; texto é erro com o caminho', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest grades`
Expected: FAIL nos testes novos.

- [ ] **Step 3: Implementar**

- Rascunho: a condição do `update` (`trocarSeNaoArmada`) ganha `atualizadoEm: versao` quando há `versao`; nada
  afetado → 404 sem linha, 409 armada (texto de hoje) ou 409 da versão.
- Grade armada: `ArmadaService.editar(data, itens, gravacoes, versao?)` confere a versão dentro da vez da data
  (`umaPorVez`), antes de aplicar no runtime.
- Modelo: `versao === null` insere só se não há linha; número → `update`/`delete` condicionados a
  `atualizadoEm: versao`; nada afetado → 409.
- A web manda os itens sem `congelado`; a grade armada continua decidindo o congelado por id e origem.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest && npx tsc --noEmit`
Expected: tudo PASS (os testes antigos que comparavam a grade inteira passam a esperar `versao`).

- [ ] **Step 5: Commit**

```bash
git add api && git commit -m "feat(api): versão contra edição atropelada, exceções da data e episódio mais novo"
```

---

### Task 5: "No ar" completo, só da memória

**Files:**
- Create: `api/src/no-ar/situacao.ts` (a montagem da `SituacaoNoAr`, tirada do controlador)
- Modify: `api/src/motor/estado-desejado.ts` (`fimDosGcsEm`), `api/src/motor/motor.ts` (`gcsNoAr`),
  `api/src/runtime/runtime.ts` (`gravandoEm`, `preparoMs`), `api/src/no-ar/grades-no-ar.ts` (`planoDe`),
  `api/src/no-ar/playout.service.ts` (`planoArmadoDe`, `manualDesde`), `api/src/no-ar/no-ar.controller.ts`
- Test: `api/src/motor/estado-desejado.spec.ts`, `api/src/motor/motor.spec.ts`, `api/src/runtime/runtime.spec.ts`,
  `api/src/no-ar/grades-no-ar.spec.ts`, `api/src/no-ar/situacao.spec.ts`, `api/src/no-ar/no-ar.spec.ts`

**Interfaces:**
- Produces:
  - `fimDosGcsEm(grade: GradeDoDia, linha: Linha, agora: Instante): Map<string, Instante>` (motor, exportada) — para
    cada `gcPadraoId` que `gcsEm` põe no ar em `agora`, o fim da ação (base + duração, recortado pela janela); `gcsEm`
    passa a usá-la.
  - `Motor.gcsNoAr(agora: Instante): Array<{ gcPadraoId: string; ate: Instante | null }>` — os ids de
    `executor.gcsContadosNoAr`, com `ate` de `fimDosGcsEm` (`null` para o GC preso fora de ação).
  - `Runtime.gravandoEm(agora: Instante): boolean | null` — o `gravando` do último estado do vMix lido por
    `lerSinais`, se lido há no máximo 5 s (`GRAVANDO_VALE_MS = 5_000`); senão `null`. `Runtime.preparoMs` (getter).
  - `GradesNoAr.planoDe(data: string): { grade: GradeDoDia; linha: Linha } | null` (a linha nominal que `definir`
    já calcula); `PlayoutService.planoArmadoDe(data)` repassa.
  - `PlayoutService.manualDesde(data: string): Instante | null` — o `agora` do último `assumirManual` da data nesta
    execução do serviço; `retomar` limpa.
  - `SituacaoNoAr` (em `situacao.ts`; o controlador só chama `situacaoNoAr(fontes, agora)`) — os campos de hoje e:

```ts
fase: 'semGrade' | 'antes' | 'preparo' | 'noAr' | 'encerrada';
data: string | null;              // a data da grade da tela: a do motor, ou a armada de hoje; null em 'semGrade'
inicioDaGrade: number | null;     // início da primeira janela
fimDaGrade: number | null;        // fim da última janela
manualDesde: number | null;
lista: LinhaDoDia[];
gravando: boolean | null;
gcsNoAr: Array<{ gcPadraoId: string; ate: number | null }>;

export interface LinhaDoDia {
  tipo: 'item' | 'contingencia';
  itemId: string | null; nome: string | null;
  inicio: number; fim: number;
  desfecho: Desfecho | null;      // item: o da janela; contingência: null
  conflito: string | null;        // texto do conflito do item no plano nominal
}
export function listaDoDia(grade: GradeDoDia, linha: Linha, conflitos: readonly Conflito[]): LinhaDoDia[];
```
  - Fases: **com motor** — `agora < inicioDaGrade` `preparo`; `agora < fimDaGrade` `noAr`; senão `encerrada`; a lista
    vem de `motor.linha()` (com o que aconteceu de fato). **Sem motor, com grade armada de hoje** (`planoArmadoDe`) —
    `agora < inicio − preparoMs` `antes`; `runtime.encerrou(data)` ou `agora ≥ fim` `encerrada`; senão `preparo`; a
    lista vem do plano nominal. **Senão** `semGrade`, `data: null`, lista vazia.
  - Conflitos guardados por objeto de grade (`WeakMap<GradeDoDia, Conflito[]>`): a consulta não recalcula a cada 500 ms.

- [ ] **Step 1: Testes que falham**

```ts
// estado-desejado.spec.ts / motor.spec.ts (fábricas de motor/testes)
it('fimDosGcsEm: o fim da ação que está no ar', ...);       // GC 'gc1' de +5 s por 8 s no item que entrou 10:00 → 10:00:13
it('gcsNoAr: GC que entrou tem até; GC preso depois da ação tem até null', ...);

// runtime.spec.ts
it('gravandoEm: o último estado lido vale 5 s', async () => {
  // estado com gravando true lido em t
  expect(rt.gravandoEm(t + 1_000)).toBe(true);
  expect(rt.gravandoEm(t + 5_001)).toBeNull();
});
it('gravandoEm antes de qualquer leitura: null', ...);

// grades-no-ar.spec.ts
it('planoDe: a linha nominal da data definida; null depois de definir null', ...);

// situacao.spec.ts
it('listaDoDia: contingência entre dois itens e item pulado com o texto do conflito', () => {
  // A fixo 10:00 30 min; B fixo 11:00; C em seguida que não cabe antes de D fixo 11:30 (B tem 30 min)
  const lista = listaDoDia(grade, planoNominal(grade, TEMPOS_PADRAO), conflitos(grade, TEMPOS_PADRAO));
  expect(lista.map((l) => [l.tipo, l.nome, l.desfecho, l.conflito])).toEqual([
    ['item', 'A', 'ok', null],
    ['contingencia', null, null, null],
    ['item', 'B', 'ok', null],
    ['item', 'C', 'pulado', '"C" não cabe antes do próximo fixo e vai ser pulado'],
    ['item', 'D', 'ok', null],
  ]);
  expect([hm(lista[1].inicio), hm(lista[1].fim)]).toEqual(['10:30', '11:00']);
});

// no-ar.spec.ts (grade armada de hoje, primeiro item 10:00, último fim 12:00)
it('antes do preparo: fase antes, data de hoje e a lista pelo plano', async () => {
  // agora 03:00
  const { body } = await http.get('/api/no-ar').expect(200);
  expect(body).toMatchObject({ fase: 'antes', data: HOJE, inicioDaGrade: t('10:00'), fimDaGrade: t('12:00'), atual: null });
  expect(body.lista[0]).toMatchObject({ tipo: 'item', nome: 'A', inicio: t('10:00') });
});
it('09:55 sem motor: preparo; 12:01: encerrada', ...);
it('sem grade armada hoje: semGrade, data null, lista vazia', ...);
it('armar e desarmar mudam a lista na hora', ...);
it('a consulta não lê o banco', async () => {
  const repos = [GradeEntidade, ModeloEntidade, FatoEntidade, EventoEntidade].map((e) => app.get(getRepositoryToken(e)));
  const espias = repos.flatMap((r) => ['find', 'findBy', 'findOne', 'findOneBy', 'count', 'query']
    .map((m) => jest.spyOn(r, m)));
  await http.get('/api/no-ar').expect(200);
  for (const e of espias) expect(e).not.toHaveBeenCalled();
});
it('com motor: noAr, contingência na lista, gravando, GC no ar e manual desde', async () => {
  // como os testes de no-ar.spec.ts que sobem o runtime de teste: estado do vMix com gravando true,
  // GC do item no ar, POST assumir-manual às 10:05:00
  expect(body).toMatchObject({ fase: 'noAr', gravando: true, manual: true, manualDesde: t('10:05') });
  expect(body.gcsNoAr).toEqual([{ gcPadraoId: 'gc1', ate: t('10:00:13') }]);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npx jest motor/estado-desejado motor/motor runtime/runtime no-ar`
Expected: FAIL nos testes novos.

- [ ] **Step 3: Implementar** conforme as Interfaces. A consulta usa só `runtime`, `planoArmadoDe`, `manualDesde`
  e os conflitos guardados.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest && npx tsc --noEmit`
Expected: tudo PASS (inclusive `pureza.spec.ts`; os testes antigos de `no-ar.spec.ts` atualizados para os campos novos).

- [ ] **Step 5: Commit**

```bash
git add api && git commit -m "feat(api): No ar com fase, lista do dia, gravando, GCs no ar e manual desde"
```

---

### Task 6: Servir a web e as rotas de apoio

**Files:**
- Modify: `api/package.json` (`@nestjs/serve-static` ^5.0.5), `api/src/servico/app.ts` (`OpcoesApp.web`),
  `api/src/main.ts`, `api/src/registro/registro.controller.ts` e `registro.service.ts` (`GET /api/registro`),
  `api/src/servico/vmix.controller.ts` (`GET /api/vmix/fixos`)
- Test: `api/src/servico/web.spec.ts`, `api/src/registro/registro.spec.ts`, `api/src/servico/app.spec.ts`

**Interfaces:**
- Produces:
  - `OpcoesApp.web?: string | null` — pasta do `dist` da web; ausente ou `null`: não serve. Pasta sem `index.html`:
    não serve e o log avisa uma vez `A pasta da web (<pasta>) não tem index.html: as telas não abrem; a API funciona`.
    `ServeStaticModule.forRoot({ rootPath: web, exclude: ['/api/{*splat}'] })`. `main.ts` passa
    `process.env.WEB_DIST ?? join(process.cwd(), 'web')`.
  - `GET /api/registro` → `string[]`: datas das grades armadas até hoje, da mais nova para a mais velha, no máximo 60.
  - `GET /api/vmix/fixos` → `InputFixo[]` na ordem redeMinas, contingencia, telaSeguranca:
    `InputFixo { papel: 'redeMinas' | 'contingencia' | 'telaSeguranca'; ref: string; numero: number | null; titulo: string | null; problema: string | null }`
    (`acharInput`; o problema é o de `procurar`); vMix fora: 422 como `GET /api/vmix/inputs`.

- [ ] **Step 1: Testes que falham**

```ts
// web.spec.ts — pasta temporária com index.html ('<div id="root"></div>') e assets/app.js
it('rota de tela devolve o index.html', async () => {
  const res = await http.get('/fim-de-semana').expect(200);
  expect(res.text).toContain('<div id="root">');
});
it('arquivo da web', () => http.get('/assets/app.js').expect(200));
it('rota da API que não existe continua 404 em JSON', async () => {
  const res = await http.get('/api/nada').expect(404);
  expect(res.body).toMatchObject({ statusCode: 404 });
  expect(Array.isArray(res.body.message)).toBe(true);
});
it('sem index.html: a API funciona e o log avisa', async () => { /* web: pasta vazia; GET /api/saude 200;
  log com 'não tem index.html' */ });

// registro.spec.ts — linhas gravadas direto no repositório: armadas 2026-12-05, 2026-12-10 (hoje), 2026-12-12;
// não armada 2026-12-09
it('GET /api/registro: datas armadas até hoje, da mais nova', async () => {
  expect((await http.get('/api/registro').expect(200)).body).toEqual(['2026-12-10', '2026-12-05']);
});

// app.spec.ts — inputs fixos '2', 'CONTINGENCIA', 'TELA'; vMix com input 2 "Rede Minas" e 3 "TELA"
it('GET /api/vmix/fixos', async () => {
  expect((await http.get('/api/vmix/fixos').expect(200)).body).toEqual([
    { papel: 'redeMinas', ref: '2', numero: 2, titulo: 'Rede Minas', problema: null },
    { papel: 'contingencia', ref: 'CONTINGENCIA', numero: null, titulo: null, problema: 'não achei o input "CONTINGENCIA" no vMix' },
    { papel: 'telaSeguranca', ref: 'TELA', numero: 3, titulo: 'TELA', problema: null },
  ]);
});
it('GET /api/vmix/fixos com o vMix fora: 422', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd api && npm install && npx jest servico registro`
Expected: FAIL nos testes novos.

- [ ] **Step 3: Implementar** conforme as Interfaces.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd api && npx jest && npx tsc --noEmit && npm run build`
Expected: tudo PASS; build sem erro.

- [ ] **Step 5: Commit**

```bash
git add api && git commit -m "feat(api): serve a web e rotas de apoio (datas do registro, inputs fixos)"
```

---

### Task 7: Web — projeto, visual, cliente da API e casca com as abas

**Files:**
- Create: `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json` (+ `tsconfig.app.json`, `tsconfig.node.json`
  como no NTV-GC), `web/tailwind.config.js`, `web/postcss.config.js`, `web/index.html` (título "NTV Playout"),
  `web/src/index.css`, `web/src/main.tsx`, `web/src/rotas.tsx`
- Create (copiados do `ntv-gc-web`): `web/src/componentes/ui/{button,dialog,input,label}.tsx`, `web/src/lib/utils.ts`
- Create: `web/src/componentes/ui/{selo,cartao,confirmar}.tsx`, `web/src/componentes/Casca.tsx`
- Create: `web/src/api/cliente.ts`, `web/src/api/tipos.ts`, `web/src/api/consultas.ts`, `web/src/lib/tempo.ts`,
  `web/src/lib/texto.ts`
- Create: `web/src/testes/setup.ts`, `web/src/testes/api-falsa.ts`, `web/src/testes/renderizar.tsx`
- Modify: `.gitignore` (`web/node_modules`, `web/dist`, se ainda não cobertos)
- Test: `web/src/lib/tempo.test.ts`, `web/src/lib/texto.test.ts`, `web/src/api/cliente.test.ts`,
  `web/src/componentes/Casca.test.tsx`

**Interfaces:**
- Produces:
  - `vite.config.ts`: alias `@` → `src`; dev na porta **5300** com proxy `/api` → `http://localhost:3200`; `test`:
    `environment: 'jsdom'`, `setupFiles: './src/testes/setup.ts'`. Scripts: `dev`, `build` (`tsc -b && vite build`),
    `test` (`vitest run`).
  - `api/cliente.ts`: `api` (axios, `baseURL: '/api'`, `timeout: 10_000`);
    `ler<T>(url: string, params?: Record<string, string>, opcoes?: { timeoutMs?: number }): Promise<T>`;
    `enviar<T>(metodo: 'post' | 'put' | 'delete', url: string, corpo: unknown = {}, opcoes?: { timeoutMs?: number }): Promise<T>`
    (sempre `Content-Type: application/json` e corpo JSON); `mensagensDoErro(e: unknown): string[]` (o `message` da
    API; sem resposta: `['o serviço do playout não respondeu']`); `statusDoErro(e: unknown): number | null`.
  - `api/tipos.ts`: espelho, à mão, de `SituacaoNoAr`, `LinhaDoDia`, `EstadoDosServicos`, `GcPadrao`, `InputDoVmix`,
    `InputFixo`, `ItemModelo` (e partes: `Origem`, `Transicao`, `AcaoGc`, `GravacaoModelo`), `ModeloDoDia`,
    `GradeSalva`, `ItemDia`, `Previa`, `Excecoes`, `PlanoPrevisto`, `ItemPrevisto`, `ArquivoPrevisto`,
    `ResumoDaGrade`, `ConteudoDePasta`, `VideoDaPasta`, `PreviaDeOrigem`, `ResultadoConferencia`, `RegistroDoDia` (e
    linhas), `ConfiguracaoPublica` — cada um com um comentário dizendo o arquivo da API de onde vem.
  - `api/consultas.ts`: chaves e ganchos do TanStack Query que mais de uma tela usa: `useServicos()` (5 s),
    `useGcs()` (`staleTime` 5 min), `useModelos()`, `useGradesEntre(de, ate)`, `useInputsDoVmix()`; cada tarefa
    seguinte acrescenta os seus.
  - `lib/tempo.ts` (−03:00 fixo): `horaDe(t): string` ('HH:MM'), `horaSegDe(t)` ('HH:MM:SS'), `dataDe(t)`
    ('AAAA-MM-DD'), `instante(data, horario): number`, `restante(ms)`, `duracaoTexto(ms)`, `dataBr(data)`
    ('DD/MM/AAAA'), `dataCurta(data)` ('DD/MM'), `diaDaSemana(data)` (0–6), `somarDias(data, n)`,
    `quando(t)` ('DD/MM HH:MM'), `lerHorario(texto): string | null` (→ 'HH:MM:SS'), `msParaHms(ms)`,
    `hmsParaMs(texto): number | null`, `DIAS` (Domingo…Sábado), `DIAS_CURTOS` (Dom…Sáb).
  - `lib/texto.ts`: `nomeDoCaminho(c)`, `pastaDoCaminho(c)` (aceitam `\` e `/`), `tamanhoTexto(bytes)`,
    `descreverTransicao(t: Transicao)` ('corte' | 'fade 1 s' | 'stinger 2'), `novoId()` (12 caracteres hexa por
    `crypto.getRandomValues`).
  - Componentes: `Selo({ cor: 'vermelho' | 'ambar' | 'laranja' | 'azul' | 'cinza' | 'verde', children, title? })`,
    `Cartao({ titulo?, acoes?, className?, children })`, `Confirmar({ titulo, texto, botao?, perigo?, onSim, onNao })`
    (no estilo dos do protótipo), `Casca` (cabeçalho `bg-primary` "NTV Playout" com as abas em `NavLink`, `<Outlet/>`
    em `max-w-6xl`, `<Toaster/>` do sonner).
  - `rotas.tsx` exporta `RotasDoApp` (a árvore de `<Routes>` dentro da `Casca`; o `main.tsx` a põe num
    `BrowserRouter`, os testes num `MemoryRouter`): `/` → `/no-ar`; `/no-ar`, `/modelo`, `/fim-de-semana`,
    `/registro`, `/contingencia`, `/configuracoes`; o resto → `/no-ar`. Nesta tarefa cada tela é um componente provisório com o título; as tarefas
    seguintes trocam.
  - Testes: `instalarApiFalsa(rotas: Record<string, (pedido: { params: Record<string, string>; corpo: unknown }) => unknown>): { chamadas: Array<{ metodo: string; url: string; headers: Record<string, unknown>; corpo: unknown }> }`
    (chave `'GET /no-ar'`, `'PUT /modelos/6'`...; troca o `adapter` do `api`; função que lança
    `falhaDaApi(status, mensagens)` vira resposta de erro); `renderizar(ui, { rota?: string })` com
    `QueryClientProvider` (`retry: false`) e `MemoryRouter`.

- [ ] **Step 1: Testes que falham**

```ts
// tempo.test.ts
const t = (iso: string) => Date.parse(iso);
it('horários em Brasília', () => {
  expect(horaDe(t('2026-12-12T10:05:09-03:00'))).toBe('10:05');
  expect(horaSegDe(t('2026-12-12T10:05:09-03:00'))).toBe('10:05:09');
  expect(dataDe(t('2026-12-13T02:00:00Z'))).toBe('2026-12-12');
  expect(instante('2026-12-12', '10:00:00')).toBe(t('2026-12-12T10:00:00-03:00'));
});
it('restante e duração como no protótipo', () => {
  expect(restante(3_723_000)).toBe('01:02:03'); expect(restante(83_000)).toBe('01:23'); expect(restante(-5)).toBe('00:00');
  expect(duracaoTexto(1_800_000)).toBe('30 min'); expect(duracaoTexto(3_900_000)).toBe('1h05'); expect(duracaoTexto(45_000)).toBe('45 s');
});
it('lerHorario', () => {
  expect(lerHorario('9:05')).toBe('09:05:00'); expect(lerHorario('10:00:30')).toBe('10:00:30');
  for (const v of ['9:5', '24:00', '10:00:60', '', 'abc']) expect(lerHorario(v)).toBeNull();
});
it('datas', () => {
  expect(somarDias('2026-12-31', 1)).toBe('2027-01-01'); expect(diaDaSemana('2026-12-12')).toBe(6);
  expect(dataCurta('2026-12-09')).toBe('09/12'); expect(quando(t('2026-12-09T11:20:00-03:00'))).toBe('09/12 11:20');
  expect(msParaHms(5_000)).toBe('00:00:05'); expect(hmsParaMs('00:01:05')).toBe(65_000); expect(hmsParaMs('1:5')).toBeNull();
});
// texto.test.ts
it('caminhos, tamanhos, transição e id', () => {
  expect(nomeDoCaminho('D:\\P\\Missa\\ep.mp4')).toBe('ep.mp4'); expect(pastaDoCaminho('D:\\P\\Missa\\ep.mp4')).toBe('D:\\P\\Missa');
  expect(tamanhoTexto(1_288_490_189)).toBe('1,2 GB'); expect(tamanhoTexto(850 * 1024 * 1024)).toBe('850 MB');
  expect(descreverTransicao({ tipo: 'fade', duracaoMs: 1500 })).toBe('fade 1,5 s');
  vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) }); // sem randomUUID
  expect(novoId()).toMatch(/^[0-9a-f]{12}$/);
});
// cliente.test.ts
it('POST sem corpo vai com Content-Type JSON e {}', async () => {
  const falsa = instalarApiFalsa({ 'POST /grades/2026-12-12/armar': () => ({ ok: true }) });
  await enviar('post', '/grades/2026-12-12/armar');
  expect(String(falsa.chamadas[0].headers['Content-Type'])).toContain('application/json');
  expect(falsa.chamadas[0].corpo).toEqual({});
});
it('mensagens do erro: as da API, ou "não respondeu"', async () => { /* 400 com message ['a','b'] → ['a','b'];
  erro de rede → ['o serviço do playout não respondeu'] */ });
// Casca.test.tsx
it('as seis abas, na ordem, e "/" abre No ar', async () => {
  renderizar(<RotasDoApp />, { rota: '/' });
  expect(screen.getAllByRole('link').map((l) => l.textContent))
    .toEqual(['No ar', 'Grade modelo', 'Fim de semana', 'Registro', 'Contingência', 'Configurações']);
  expect(screen.getByRole('link', { name: 'No ar' })).toHaveAttribute('aria-current', 'page');
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd web && npm install && npx vitest run`
Expected: FAIL (módulos que não existem).

- [ ] **Step 3: Implementar** conforme as Interfaces. `index.css` e `tailwind.config.js` copiados do `ntv-gc-web`
  (mesmas variáveis, incluindo `--onair`).

- [ ] **Step 4: Rodar e ver passar**

Run: `cd web && npx vitest run && npm run build`
Expected: PASS; `web/dist/index.html` gerado.

- [ ] **Step 5: Commit**

```bash
git add web .gitignore && git commit -m "feat(web): projeto com o visual do NTV-GC, cliente da API e abas"
```

---

### Task 8: Tela "No ar"

**Files:**
- Create: `web/src/telas/no-ar/TelaNoAr.tsx`, `CartaoNoAr.tsx`, `GradeDeHoje.tsx`, `EstadoDosServicos.tsx`,
  `ProximasDatas.tsx`, `situacao.ts`
- Modify: `web/src/api/consultas.ts` (`useNoAr`), `web/src/rotas.tsx`
- Test: `web/src/telas/no-ar/situacao.test.ts`, `web/src/telas/no-ar/TelaNoAr.test.tsx`

**Interfaces:**
- Consumes: `SituacaoNoAr`/`LinhaDoDia` (Tarefa 5), `useServicos`, `useGcs`, `useModelos`, `useGradesEntre`,
  `enviar`, `Confirmar`, `lib/tempo`.
- Produces: `useNoAr()` (`refetchInterval: 500`); `situacao.ts`:
  `textoDaFase(s: SituacaoNoAr): string | null` ('a grade começa às HH:MM', 'preparando: primeiro item às HH:MM',
  'grade encerrada às HH:MM'; `null` em `noAr`/`semGrade`), `progresso(s: SituacaoNoAr): number | null` (0–1 do
  trecho atual; `null` sem trecho com início e fim).
- Layout e textos: os de `TelaNoAr` do protótipo. Regras:
  - relógio pelo `agora` do serviço; vMix, NTV-GC e Telegram por `useServicos` (verde/vermelho, `title` com o motivo;
    Telegram `null` não aparece);
  - `noAr`/`preparo` com motor: cartão "NO AR" com `noAr`, nome e horário do trecho, restante, barra, "● REC" quando
    `gravando === true`, "GC "<nome>" até HH:MM:SS" para cada `gcsNoAr` (nome por `useGcs`, o id se não achar);
    "Próximo" com o restante até ele; "Sinais das lives";
  - **Assumir manual** (vermelho, `Confirmar` com perigo) e **Retomar** (`Confirmar`): `POST`; a resposta troca os
    dados da consulta; erro em toast;
  - `manual`: faixa laranja "Automação parada — operação manual desde HH:MM:SS" (`manualDesde` `null`: "Automação
    parada — operação manual") e o cartão esmaecido com "Pelo relógio, agora seria:";
  - `antes`/`preparo` sem motor/`encerrada`: o cartão com "NO AR: Rede Minas" e `textoDaFase`; depois do fim, lista
    toda esmaecida e o link "o que foi ao ar de fato está no Registro" (`/registro?data=`);
  - "Grade de hoje": `lista`, a linha de agora destacada, as que acabaram esmaecidas, `pulado` com selo "será
    pulado", `conflito` em âmbar, contingência em linha cinza com a duração;
  - `semGrade`: "Sem grade em andamento" e as próximas datas (hoje a 14 dias, por `useModelos` + `useGradesEntre`,
    30 s) com primeiro horário e estado, cada uma com link `/fim-de-semana?data=`; se hoje tem grade não armada, a
    faixa âmbar "A grade de hoje não está armada: o playout não mexe no vMix" com link;
  - **consulta que falha** depois de ter dado certo: faixa vermelha "O serviço do playout não responde desde
    HH:MM:SS (o que aparece abaixo pode estar velho)", com o `agora` da última resposta boa, e o conteúdo esmaecido.

- [ ] **Step 1: Testes que falham**

```tsx
// situacao.test.ts
it('textoDaFase e progresso', () => {
  expect(textoDaFase({ ...BASE, fase: 'antes', inicioDaGrade: t('10:00') })).toBe('a grade começa às 10:00');
  expect(textoDaFase({ ...BASE, fase: 'preparo', inicioDaGrade: t('10:00') })).toBe('preparando: primeiro item às 10:00');
  expect(textoDaFase({ ...BASE, fase: 'encerrada', fimDaGrade: t('12:00') })).toBe('grade encerrada às 12:00');
  expect(progresso({ ...BASE, agora: t('10:15'), atual: { ...ATUAL, inicio: t('10:00'), fim: t('10:30') } })).toBeCloseTo(0.5);
});
// TelaNoAr.test.tsx (api falsa: GET /no-ar, /servicos, /gcs, /modelos, /grades)
it('no ar: item, restante, REC e GC', async () => {
  // agora 10:10, atual Missa 10:00–10:30, gravando true, gcsNoAr [{ gcPadraoId: 'gc1', ate: t('10:10:30') }], gcs [{ id: 'gc1', nome: 'Programa C' }]
  expect(await screen.findByText('Missa')).toBeInTheDocument();
  expect(screen.getByText('20:00')).toBeInTheDocument();
  expect(screen.getByText('● REC')).toBeInTheDocument();
  expect(screen.getByText(/GC "Programa C" até 10:10:30/)).toBeInTheDocument();
});
it('assumir manual pede confirmação e chama a API com JSON', async () => {
  await user.click(await screen.findByRole('button', { name: 'Assumir manual' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assumir manual' }));
  expect(falsa.chamadas.find((c) => c.url === '/no-ar/assumir-manual')?.headers['Content-Type']).toContain('application/json');
});
it('manual: faixa com o desde', async () => {
  expect(await screen.findByText('Automação parada — operação manual desde 10:05:00')).toBeInTheDocument();
});
it('antes: Rede Minas e a hora de começar', ...);
it('sem grade: as próximas datas com link para o Fim de semana', ...);
it('hoje com grade não armada: faixa âmbar', ...);
it('serviço que para de responder: faixa vermelha com a hora da última resposta', async () => {
  // GET /no-ar responde a primeira vez (agora 10:10:00) e depois lança falhaDaApi(0, [])
  expect(await screen.findByText(/não responde desde 10:10:00/, undefined, { timeout: 3000 })).toBeInTheDocument();
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd web && npx vitest run src/telas/no-ar`
Expected: FAIL.

- [ ] **Step 3: Implementar** conforme as Interfaces e o protótipo.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd web && npx vitest run && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "feat(web): tela No ar"
```

---

### Task 9: Diálogo do item e Escolher…

**Files:**
- Create: `web/src/telas/itens/formulario.ts`, `validar.ts`, `DialogoItem.tsx`, `CampoOrigem.tsx`,
  `SeletorDeArquivo.tsx`
- Modify: `web/src/api/consultas.ts`
- Test: `web/src/telas/itens/formulario.test.ts`, `validar.test.ts`, `SeletorDeArquivo.test.tsx`,
  `DialogoItem.test.tsx`

**Interfaces:**
- Consumes: `ItemModelo` e partes, `ConteudoDePasta`, `VideoDaPasta`, `PreviaDeOrigem`, `GcPadrao`, `InputDoVmix`,
  `useGcs`, `useInputsDoVmix`, `lib/tempo`, `lib/texto`.
- Produces:
  - `ItemFormulario` (o estado do diálogo, com textos: horário, limite, fade em segundos, deslocamento `HH:MM:SS`,
    duração do GC em segundos) e `doItem(item: ItemModelo | null): ItemFormulario` (novo: gravado, em seguida,
    corte, pasta vazia, sem GC) / `paraItem(f: ItemFormulario): ItemModelo` (horários por `lerHorario`; fade e GC em
    ms; id novo por `novoId()`).
  - `validarItem(f: ItemFormulario): string | null` com os textos do `validarItem` do protótipo, exatos: 'Dê um
    nome ao item.'; 'Horário de início inválido (use HH:MM ou HH:MM:SS).'; 'Escolha a pasta do programa.' /
    'Escolha o arquivo.'; 'Escolha o input SRT.'; 'A live precisa de horário limite (HH:MM).'; 'O limite precisa ser
    depois do início.'; 'Escolha a reserva, ou marque "sem reserva".'; 'Duração do fade inválida.'; 'Escolha o GC.';
    'Deslocamento do GC inválido (HH:MM:SS).'; 'Duração do GC inválida.'.
  - `DialogoItem({ titulo, inicial: ItemModelo | null, data: string, onSalvar: (item: ItemModelo) => Promise<void>, onFechar })`
    — campos e ordem do `DialogoItem` do protótipo; "Salvar" valida (erro no diálogo); depois chama `onSalvar`; se ela
    rejeitar, mostra `mensagensDoErro` no diálogo e não fecha. Inputs: os de `tipo` `SRT` (nenhum: todos, com a
    nota "nenhum input SRT achado; mostrando todos"); o valor atual fica na lista mesmo se o vMix não o tem. GCs:
    `useGcs`, inativos desabilitados; NTV-GC fora: "NTV-GC não respondeu" e os GCs do item continuam.
  - `CampoOrigem({ rotulo, origem: Origem | null, permitirNenhuma?, data, onMudar })` — pasta/arquivo (e "sem
    reserva"), campo de texto editável, **Escolher…** e a prévia "hoje entraria: <arquivo> · <duração> · <quando>"
    (`GET /arquivos/origem`, 400 ms depois da última tecla; `erro` em vermelho; `antigo` em âmbar).
  - `SeletorDeArquivo({ modo: 'pasta' | 'arquivo', inicial: string, onEscolher: (caminho: string) => void, onFechar })`
    — abre na pasta de `inicial` (modo arquivo: a pasta de cima do arquivo); 403/404 → lista de raízes. Mostra o
    caminho, "↑ .." (`acima`, ou a lista de raízes quando `acima` é `null`), as subpastas e os vídeos (nome, `quando`,
    tamanho, duração). Durações que faltam: pedidas **uma por vez**, na ordem da lista, por
    `GET /arquivos/duracao`; "…" enquanto não chega, "—" com `title` do motivo se falhar; trocar de pasta ou fechar
    para de pedir. Modo pasta: selo "o playout escolhe este" no `maisNovo` e botão "Usar esta pasta" (desabilitado na
    lista de raízes); modo arquivo: clicar no vídeo escolhe. Sem raízes: "Nenhuma pasta liberada. Peça para
    configurar midia.pastas, ou digite o caminho no campo."

- [ ] **Step 1: Testes que falham**

```tsx
// formulario.test.ts
it('ida e volta de um item com GC e fade', () => {
  const item = { id: 'a', nome: 'Missa', tipo: 'gravado', inicio: { tipo: 'fixo', horario: '10:00:00' },
    transicao: { tipo: 'fade', duracaoMs: 1500 }, gravar: true, origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
    gcs: [{ gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }] };
  expect(paraItem(doItem(item))).toEqual(item);
});
// validar.test.ts — um caso por mensagem
it.each([[{ nome: ' ' }, 'Dê um nome ao item.'], /* ... */])('%o → %s', (mudanca, texto) =>
  expect(validarItem({ ...VALIDO, ...mudanca })).toBe(texto));
// SeletorDeArquivo.test.tsx (api falsa de /arquivos e /arquivos/duracao)
it('entra na subpasta e volta por ↑ ..; acima da raiz, a lista de raízes', ...);
it('pede uma duração por vez, na ordem', async () => {
  // três vídeos sem duração; /arquivos/duracao responde só quando o teste solta
  expect(pedidosDeDuracao()).toEqual(['ep3.mp4']);
  soltar(); await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep2.mp4']));
});
it('fechar o diálogo para de pedir durações', async () => {
  /* fecha com a primeira pendente; solta; nenhuma segunda chamada */
});
it('modo pasta: selo no mais novo e "Usar esta pasta" devolve o caminho', ...);
it('sem raízes: a mensagem de midia.pastas', ...);
// DialogoItem.test.tsx
it('preenche um gravado de pasta e salva o item certo', async () => {
  // nome 'Missa', horário fixo '10:00', pasta digitada 'D:\\P\\Missa'
  expect(onSalvar).toHaveBeenCalledWith(expect.objectContaining({ nome: 'Missa', tipo: 'gravado',
    inicio: { tipo: 'fixo', horario: '10:00:00' }, origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' } }));
});
it('erro de preenchimento fica no diálogo', ...);           // sem nome → 'Dê um nome ao item.'
it('a API recusa: mensagens no diálogo, que não fecha', ...); // onSalvar rejeita 400 ['itens[0]: ...']
it('prévia "hoje entraria"', ...);                            // GET /arquivos/origem → 'ep2.mp4 · 30 min · 12/12 08:00'
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd web && npx vitest run src/telas/itens`
Expected: FAIL.

- [ ] **Step 3: Implementar** conforme as Interfaces e o protótipo (`DialogoItem`, `CampoOrigem`,
  `SeletorDeArquivo`).

- [ ] **Step 4: Rodar e ver passar**

Run: `cd web && npx vitest run && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "feat(web): diálogo do item e Escolher pasta/arquivo"
```

---

### Task 10: Tela "Grade modelo" e a lista de itens

**Files:**
- Create: `web/src/telas/itens/ListaDeItens.tsx`, `GravacoesSoltas.tsx`, `selos.ts`, `editar-lista.ts`
- Create: `web/src/telas/modelo/TelaModelo.tsx`
- Modify: `web/src/api/consultas.ts` (`useModelo`, `usePlanoDoModelo`), `web/src/rotas.tsx`
- Test: `web/src/telas/itens/selos.test.ts`, `editar-lista.test.ts`, `web/src/telas/modelo/TelaModelo.test.tsx`

**Interfaces:**
- Consumes: `DialogoItem` (Tarefa 9), `PlanoPrevisto`, `ModeloDoDia`, `Excecoes`, `Previa`, `GcPadrao`.
- Produces:
  - `editar-lista.ts`: `subir<T>(l: readonly T[], i: number): T[]`, `descer`, `trocar(l, i, novo)`, `tirar(l, i)`,
    `incluir(l, novo)` — sempre lista nova.
  - `selos.ts`: `selosDoItem(e: { item: ItemModelo; previsto?: ItemPrevisto; problemas: string[]; conflito: string | null; excecao?: 'incluido' | 'alterado' }): Array<{ cor: CorDoSelo; texto: string }>`,
    textos do `SelosDaLinha` do protótipo: problema do gravado `✕ <texto>: será pulado`, da live `✕ <texto>`;
    `⚠ episódio com mais de 7 dias: pode ser repetido` (âmbar, `previsto.arquivo.antigo`); `⚠ <conflito>` (âmbar);
    `● gravar` (vermelho); `incluído só nesta data` / `alterado só nesta data` (laranja).
  - `ListaDeItens({ itens, plano, modo: 'modelo' | 'data', excecoes?, previa?, armada?, semAcoes?: ReadonlySet<string>, gcs, onSubir, onDescer, onEditar, onTirar, onTrocarEpisodio? })`
    — o layout do protótipo (`TelaModelo`/`TelaSemana`): FIXO HH:MM ou EM SEGUIDA "≈ HH:MM" (modo modelo) /
    `HH:MM–HH:MM` (modo data); "…" sem plano; nome, tipo, transição, origem ou input/limite/reserva; "hoje seria" (modelo)
    / "vai entrar" ou selo "congelado" (data armada) com arquivo · duração · data; linhas de GC
    (`+00:00:05 GC "Programa C" por 8 s`); selos; contingência entre itens em linha cinza com a duração; na data
    armada, `previa[].maisNovo`: "Chegou episódio mais novo: <arquivo> (<quando>) [Trocar para este]". Ações subir,
    descer, editar, tirar (tirar com `Confirmar`); item em `semAcoes` esmaecido e sem ações.
  - `GravacoesSoltas({ gravacoes, onMudar })` — linhas horário + iniciar/parar, incluir e tirar.
  - `TelaModelo`: botões Dom…Sáb com a quantidade de itens; abre no sábado se tem itens, senão no primeiro dia com
    itens, senão no sábado; texto fixo do protótipo; "+ Item"; cada ação faz `PUT /modelos/:dia`
    `{ itens, gravacoes, versao }` na hora; sucesso troca os dados do modelo e refaz o plano; 400 mostra as mensagens
    em toast e a lista continua a do servidor; 409 mostra a mensagem e recarrega. O diálogo salva pelo mesmo
    caminho (`onSalvar` rejeita com o erro da API). Data da prévia: a próxima data do dia.

- [ ] **Step 1: Testes que falham**

```tsx
// selos.test.ts
it('problema, antigo, conflito, gravar e exceção', () => {
  expect(selosDoItem({ item: { ...GRAVADO, gravar: true }, previsto: { ...PREV, arquivo: { ...ARQ, antigo: true } },
    problemas: ['a pasta "D:\\P" não tem nenhum vídeo'], conflito: '"A" passa das 11:00 em 10 min', excecao: 'incluido' })
    .map((s) => s.texto)).toEqual(['✕ a pasta "D:\\P" não tem nenhum vídeo: será pulado',
      '⚠ episódio com mais de 7 dias: pode ser repetido', '⚠ "A" passa das 11:00 em 10 min', '● gravar', 'incluído só nesta data']);
});
// editar-lista.test.ts
it('subir o primeiro e descer o último não mudam nada', ...);
// TelaModelo.test.tsx
it('subir salva o dia inteiro na hora, com a versão', async () => {
  await user.click(within(linha('Novela')).getByRole('button', { name: 'Subir' }));
  expect(ultimaChamada('PUT /modelos/6').corpo).toEqual({ itens: [NOVELA, MISSA], gravacoes: [], versao: 77 });
});
it('a API recusa: a mensagem aparece e a lista fica como no servidor', ...); // 400 ['o primeiro item do dia precisa ter horário fixo']
it('outra pessoa mudou: 409, mensagem e recarrega', ...);
it('em seguida mostra ≈ do plano; contingência entre itens com a duração', ...); // '≈ 10:30', 'contingência · 10 min'
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd web && npx vitest run src/telas/itens src/telas/modelo`
Expected: FAIL.

- [ ] **Step 3: Implementar** conforme as Interfaces e o protótipo.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd web && npx vitest run && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "feat(web): tela Grade modelo e lista de itens"
```

---

### Task 11: Tela "Fim de semana"

**Files:**
- Create: `web/src/telas/semana/TelaSemana.tsx`, `ListaDeDatas.tsx`, `CabecalhoDaData.tsx`,
  `ResultadoDaConferencia.tsx`, `datas.ts`, `conferencias.ts`
- Modify: `web/src/api/consultas.ts` (`useGrade`, `usePlanoDaGrade`), `web/src/rotas.tsx`
- Test: `web/src/telas/semana/datas.test.ts`, `web/src/telas/semana/TelaSemana.test.tsx`

**Interfaces:**
- Consumes: `ListaDeItens`, `GravacoesSoltas`, `editar-lista`, `DialogoItem`, `useModelos`, `useGradesEntre`,
  `GradeSalva`, `Previa`, `Excecoes`, `PlanoPrevisto`, `ResultadoConferencia`.
- Produces:
  - `datas.ts`: `proximasDatas(hoje: string, modelos: ModeloDoDia[], grades: ResumoDaGrade[]): Array<{ data: string; estado: 'armada' | 'naoArmada' | 'naoGerada'; primeiro: string | null }>`
    — de `hoje` a `hoje + 14`, as datas cujo dia tem modelo com itens ou que têm grade.
  - `conferencias.ts`: `guardarConferencia(data, resultado, em: number)` / `lerConferencia(data)` no `localStorage`
    (chave `playout-conferencia-<data>`).
  - `TelaSemana` (`/fim-de-semana?data=`): layout e textos de `TelaSemana` do protótipo. Regras:
    - sem grade (404): "Gerar do modelo de <dia>" → `POST /grades/:data/gerar {}`;
    - cabeçalho: "armada em DD/MM HH:MM" / "não armada: o playout não vai agir neste dia"; **Conferir**
      (`POST /conferencia {data}`, guarda o resultado); **Armar** (não armada; recusa → caixa com a lista de
      `mensagensDoErro`; armada com conflitos → caixa âmbar com eles); **Desarmar** (armada; `Confirmar` com o texto do protótipo; desabilitado quando
      `Date.now() ≥ inicio do primeiro item − 10 min`, com `title` "use Assumir manual"); **Gerar de novo do modelo**
      (não armada; `Confirmar` "as exceções desta data se perdem"; `POST gerar {substituir: true}`);
    - resultado da última conferência (da data, do `localStorage`): "Conferência: OK" ou "N problema(s)", problemas em
      vermelho, observações em âmbar, com a hora;
    - `ListaDeItens` modo `data`, com `excecoes`, `previa` e "Tirados só nesta data: …"; na grade de hoje armada, os
      itens com início ≤ agora vão em `semAcoes`; "Trocar para este" → `POST /grades/:data/itens/:id/reescolher`;
    - edições: `PUT /grades/:data {itens (sem congelado), gravacoes, versao}`, com as mesmas regras de erro da
      Grade modelo; texto fixo "mudanças aqui são exceções só desta data; numa grade armada, só os itens que ainda não
      foram ao ar".

- [ ] **Step 1: Testes que falham**

```tsx
// datas.test.ts
it('datas de hoje a 14 dias com modelo ou grade, com o estado', () => {
  // hoje quinta 2026-12-10; modelo só no sábado; grade armada 2026-12-12; grade não armada 2026-12-15 (terça, sem modelo)
  // hoje + 14 = 2026-12-24: o sábado 26 fica de fora
  expect(proximasDatas('2026-12-10', MODELOS, GRADES).map((d) => [d.data, d.estado])).toEqual([
    ['2026-12-12', 'armada'], ['2026-12-15', 'naoArmada'], ['2026-12-19', 'naoGerada']]);
});
// TelaSemana.test.tsx
it('armar recusado mostra os problemas', async () => {
  // POST armar → 422 ['"Missa": a pasta "D:\\P\\Missa" não tem nenhum vídeo']
  expect(await screen.findByText('"Missa": a pasta "D:\\P\\Missa" não tem nenhum vídeo')).toBeInTheDocument();
});
it('desarmar desabilitado a partir de 10 min antes do primeiro item', ...);
it('trocar para o episódio mais novo chama reescolher', ...);
it('a conferência guardada da data reaparece ao voltar', ...);
it('gerar de novo pede confirmação e manda substituir', ...);
it('item que já foi ao ar fica sem ações', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd web && npx vitest run src/telas/semana`
Expected: FAIL.

- [ ] **Step 3: Implementar** conforme as Interfaces e o protótipo.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd web && npx vitest run && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "feat(web): tela Fim de semana"
```

---

### Task 12: Telas "Registro", "Contingência" e "Configurações"

**Files:**
- Create: `web/src/telas/registro/TelaRegistro.tsx`, `web/src/telas/contingencia/TelaContingencia.tsx`,
  `web/src/telas/configuracoes/TelaConfiguracoes.tsx`
- Modify: `web/src/api/consultas.ts`, `web/src/rotas.tsx`
- Test: `web/src/telas/registro/TelaRegistro.test.tsx`, `web/src/telas/contingencia/TelaContingencia.test.tsx`,
  `web/src/telas/configuracoes/TelaConfiguracoes.test.tsx`

**Interfaces:**
- Consumes: `GET /registro`, `GET /registro/:data`, `GET /vmix/fixos`, `GET /configuracao`, `RegistroDoDia`,
  `InputFixo`, `ConfiguracaoPublica`.
- Produces: as três telas com layout e textos do protótipo (`TelaRegistro`, `TelaContingencia`, `TelaConfig`):
  - Registro (`/registro?data=`): seletor das datas (`GET /registro`, a mais nova primeiro; abre na de `?data=` ou
    na mais nova); três tabelas (o que foi ao ar, GCs, eventos e avisos) com o resultado em cor; link **Baixar CSV**
    `href="/api/registro/<data>/csv"`; sem datas: "Nenhuma grade armada ainda".
  - Contingência: o texto do protótipo e a tabela dos inputs fixos (papel, configurado, número ou o problema em
    vermelho); vMix fora: "vMix não respondeu".
  - Configurações: cartões vMix, NTV-GC, avisos (Telegram e sinal de vida: "configurado" / "não configurado"),
    vídeos (ffprobe, ffmpeg, pastas liberadas), conferência, tempos, serviço; a frase "Para mudar, edite o
    `playout.config.json` e reinicie o serviço".

- [ ] **Step 1: Testes que falham**

```tsx
it('registro: abre na data mais nova, com as tabelas e o CSV', async () => {
  expect(await screen.findByRole('link', { name: 'Baixar CSV' })).toHaveAttribute('href', '/api/registro/2026-12-10/csv');
  expect(screen.getByText('Missa')).toBeInTheDocument();
});
it('contingência: número de cada input fixo e o problema do que falta', ...);
it('configurações: avisos dizem "configurado" e as pastas liberadas aparecem', ...);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd web && npx vitest run src/telas/registro src/telas/contingencia src/telas/configuracoes`
Expected: FAIL.

- [ ] **Step 3: Implementar** conforme as Interfaces e o protótipo.

- [ ] **Step 4: Rodar e ver passar**

Run: `cd web && npx vitest run && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "feat(web): telas Registro, Contingência e Configurações"
```

---

### Task 13: Entrega — documentação, roteiro do ensaio e conferência ponta a ponta

**Files:**
- Modify: `api/SERVICO.md` (seção "As telas"), `api/ENSAIO.md` (roteiro curto das telas)
- Create: `web/README.md` (desenvolver: `npm run dev` com a API na 3200; testar; gerar o `dist`)

**Interfaces:**
- Consumes: tudo acima.

- [ ] **Step 1: Documentar**

- `SERVICO.md`, "As telas": gerar (`cd web && npm ci && npm run build`); o serviço serve `<pasta de onde roda>/web`
  ou `WEB_DIST`; copiar `web/dist` para lá (o instalador do Plano 5 faz isso); endereço `http://<máquina>:3200`;
  sem login, só rede interna.
- `ENSAIO.md`, roteiro das telas (cada passo com o que deve aparecer): montar o modelo de sábado com um gravado de
  pasta, um em seguida e uma live (Escolher… navegando, durações aparecendo); ver "≈" e contingência; gerar o
  sábado, mudar um item (selo "alterado só nesta data"), conferir, armar; abrir em dois navegadores e salvar nos dois
  (o segundo recebe "outra pessoa mudou..."); copiar um episódio mais novo para a pasta e trocar; acompanhar "No ar"
  (antes, preparo, no ar, REC, GC, manual e retomar); parar o serviço com a tela aberta (faixa vermelha); baixar o
  CSV do Registro.

- [ ] **Step 2: Conferência ponta a ponta**

Run: `cd api && npx jest && npx tsc --noEmit && npm run build && cd ../web && npx vitest run && npm run build`
Expected: tudo PASS.

Run (com uma configuração de ensaio sem Telegram): `cd api && WEB_DIST=../web/dist node dist/main.js --config <config de teste>`
e, em outro terminal, `curl -s localhost:3200/fim-de-semana | head -c 200` e `curl -s localhost:3200/api/no-ar`.
Expected: o HTML da web e o JSON da situação (`"fase":"semGrade"` sem grade armada). O log pode reclamar do vMix
fora; isso é esperado.

- [ ] **Step 3: Commit**

```bash
git add api/SERVICO.md api/ENSAIO.md web/README.md && git commit -m "docs: telas no serviço e roteiro do ensaio"
```
