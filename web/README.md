# Telas do playout (web)

As seis telas do NTV Playout (**No ar**, **Grade modelo**, **Fim de semana**, **Registro**, **Contingência** e
**Configurações**), em React 19, Vite, Tailwind, TanStack Query e React Router 7, com o visual do NTV-GC. Elas só falam
com a API do serviço (`api/`, porta 3200, prefixo `/api`) e, em produção, são servidas por ele mesmo: veja
[As telas](../api/SERVICO.md#as-telas) em `api/SERVICO.md`.

## Desenvolver

Para desenvolver e testar, use o **Node 22.12 ou mais novo**: o Vitest 5 aceita 22.12 em diante na linha 22, a 24 e a 26
em diante (as versões 23 e 25 não servem). Para só gerar as telas, o Node 20 basta (veja [Gerar o `dist`](#gerar-o-dist)).
Dentro da pasta `web`:

```
npm ci
npm run dev
```

O `npm run dev` abre o Vite na porta **5300** (`http://localhost:5300`) e repassa tudo o que começa por `/api` para
`http://localhost:3200`. Por isso o serviço precisa estar rodando ao lado, na porta 3200 (na pasta `api`:
`npm run build` e `npm run servico -- --config <arquivo>`; veja [Como rodar](../api/SERVICO.md#como-rodar)). Sem o
serviço, as telas abrem, mas cada uma mostra "o serviço do playout não respondeu".

Cuidado: o serviço de desenvolvimento age no vMix de verdade se houver uma grade armada para hoje. Rode-o numa
máquina que não está no ar, ou com uma configuração que aponte para um vMix de teste.

## Testar

```
npx vitest run
```

(`npm test` faz o mesmo.) Os testes **não usam a rede**: a API é falsa (`src/testes/api-falsa.ts`), e cada tela é testada
no jsdom pelo `src/testes/renderizar.tsx`. A conferência de tipos (`tsc -b`) já faz parte do `npm run build`.

## Gerar o `dist`

```
npm ci
npm run build
```

Para gerar, o **Node 20 ou mais novo** basta (é o da máquina do vMix, o mesmo do NTV-GC). Num Node mais velho que o
22.12, o `npm ci` avisa do `engines` do Vitest (`npm warn EBADENGINE`): não é erro, só os testes é que não rodam. Na
máquina do vMix, quem gera e copia as telas é o instalador (veja [`deploy/README.md`](../deploy/README.md)).

O resultado fica em `web/dist` (`index.html` e a pasta `assets`). Para o serviço mostrar as telas, copie o **conteúdo**
de `web/dist` para a pasta `web` de onde o serviço roda, ou aponte a variável `WEB_DIST` para o `dist` (de `api`,
`WEB_DIST=../web/dist`). Os detalhes (e o que acontece sem `index.html`) estão em
[As telas](../api/SERVICO.md#as-telas).

O `dist` não vai para o git.

## Onde está cada coisa

- `src/api/`: o cliente da API (`cliente.ts`, que manda `Content-Type: application/json` em todo pedido que não é `GET`),
  as consultas (`consultas.ts`) e os tipos das respostas (`tipos.ts`).
- `src/componentes/`: a casca com as abas (`Casca.tsx`) e os componentes de interface (`ui/`).
- `src/telas/<tela>/`: uma pasta por tela; `itens/` é o que o modelo e o fim de semana dividem (a lista de itens, o
  diálogo de um item e o **Escolher…**).
- `src/lib/`: horários e textos (tudo em horário de Brasília, −03:00 fixo, como a API).
- `src/index.css` e `tailwind.config.js`: as variáveis de cor do NTV-GC.
