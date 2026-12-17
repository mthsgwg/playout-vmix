# Avisos pelo NTV Avisos, no lugar do Telegram — desenho

Aprovado pelo usuário em 2026-12-17.

## Por quê

O playout avisa hoje por um bot do Telegram, que o usuário não usa. A NTV tem agora uma central de alertas própria, o
**NTV Avisos** (`https://avisos.ntv.tv.br`, repositório `../notifications-ntv`), que recebe relatos de erro e sinais de
vida e avisa por WhatsApp e e-mail. Ela roda na AWS, fora da emissora: se o playout morrer, ou a emissora cair, a
central percebe o silêncio e avisa. O Telegram não cobre esse caso: um playout morto não consegue avisar nada.

Referências da central: o `README.md` de `../notifications-ntv` (seções "Integrar um projeto", "Cliente Node" e "Regras
de avisos") e `https://avisos.ntv.tv.br/docs`. O repositório da central não é alterado por este trabalho.

## Objetivo

1. Os avisos do playout que pedem atenção vão para a central, como relatos (`POST /v1/eventos`), com gravidade, título
   estável, agrupamento e contexto.
2. O serviço manda sinal de vida (`POST /v1/sinais/servico`) enquanto está saudável; a central avisa quando ele para.
3. O Telegram e o sinal de vida antigo (um `GET` numa URL) saem inteiros: código, configuração, telas e documentação.
4. Algumas falhas que hoje só vão ao log passam a avisar.

## Fora do escopo

- Mudar o repositório da central. O que falta lá está em [Para a central](#para-a-central).
- Mudar o que o operador vê no log e no registro local: todo aviso continua escrito no log (`Aviso: <texto>`) e gravado
  como evento `aviso` do registro (gancho `aoAvisar`), saia ou não para a central.
- Mudar as chaves dos avisos (`semSinal:<item>`, `vmix:<tipo>:<desde>`...): o reinício no meio da grade
  (`avisosEmitidos` das sementes) e o registro de GCs (`registro.service.ts:199`) dependem delas.

## Regras que não podem ser quebradas (do usuário)

1. Nenhum relato atrasa o motor, um corte ou uma resposta: `void relatarErro(...)`, nunca `await` no caminho crítico.
2. O playout funciona igual sem internet: nada trava nem cai sem rede.
3. Título estável: o que varia (nome, horário, número do item, arquivo) vai em `detalhe` ou `contexto`, nunca no título.
4. Nada de repetir pedido em laço: o cliente cuida do reenvio. Uma falha que se repete gera **um relato por sequência**,
   não um por ocorrência.
5. Nenhum `process.on('SIGTERM')` (nem outro `process.on`) para encerrar o cliente: os temporizadores dele não seguram o
   processo.
6. O celular tem teto de 20 avisos por hora, somando todos os projetos. `critico` só para o que pede ação na hora, com a
   programação em risco.
7. Nunca senha, chave ou token em `contexto` ou `detalhe`.
8. A chave é segredo: o usuário a cria e põe na máquina. O código só a lê do ambiente (`AVISOS_CHAVE`); ela não vai ao
   git, ao log, à tela nem a uma linha de comando.

## O que a central faz e importa aqui

- A **gravidade não escolhe o canal** (`notifications-ntv/src/motor/politica.ts`): o primeiro relato de um grupo, em
  `producao`, sai por WhatsApp e e-mail, seja `aviso`, `erro` ou `critico`. A gravidade só rotula ({{1}} do WhatsApp) e
  escala: uma ocorrência mais grave que o grupo avisa de novo. Por isso o que é só informativo **não sai** do playout.
- O WhatsApp leva só o título ({{3}}); o `detalhe` e o `contexto` vão no e-mail.
- Grupo = mesmo `agrupamento` (ou título); repetição com o grupo aberto só conta; o grupo fecha após 30 min sem
  ocorrência; resumo no máximo 1 por hora.
- Relato com `ambiente` diferente de `producao` fica gravado e não avisa. O sinal de vida **não tem ambiente**.
- Relato recebido mais de 15 min depois de `ocorridoEm` vai só por e-mail (o reenvio depois de uma queda de rede).
- Monitor: `intervalo` é informativo; só a `tolerancia` decide o alerta, mais 60 s de consolidação. Três ou mais
  monitores do mesmo local atrasados viram um aviso só ("perdi contato com N sistemas na emissora").

## Abordagens

### Onde decidir o que vai para a central

1. **Um campo `tipo` no `Aviso`, preenchido por quem gera, e uma tabela única por `tipo` no adaptador (escolhida).** A
   chave sozinha não basta: `fonteFixa:<papel>:<trecho>` é a mesma com a tela de segurança no ar e com nada no ar, e
   `vmix:voltou:<desde>` é a mesma com a SDI religada e sem ela. Quem gera sabe a diferença; a tabela guarda título,
   gravidade e agrupamento num lugar só, e o compilador exige uma linha por `tipo`.
2. Classificar pelo prefixo da chave e ler o texto nos casos ambíguos. Menos mudança, mas depende de frases que podem
   mudar sem ninguém perceber.
3. A gravidade e o título dentro de cada origem. Espalha a política pelo motor, vigia, agenda e conferência.

### Sinal de vida

1. **Ligar e parar o sinal do cliente conforme a saúde do playout (escolhida).** A regra de hoje fica: com motor, um
   tick bom nos últimos 10 s; sem motor, um ciclo do relógio concluído nos últimos 10 s. Saudável e parado →
   `iniciarSinalDeVida('servico', 60_000)` (manda um já e um por minuto); doente e ligado → a função de parar. Usa o
   cliente como ele foi feito (`pararSinal()` "serve para parar o sinal com o processo vivo").
2. `iniciarSinalDeVida` na partida e mais nada. Perde o caso do motor travado com o processo vivo.
3. Pedir à central um envio avulso (`enviarSinal`). Não é preciso.

### Máquina de teste

1. **Um projeto à parte na central, `playout-teste`, com chave própria e `AVISOS_AMBIENTE=teste` (escolhida).** O sinal
   não tem ambiente: no mesmo projeto, a máquina de teste ligada mandaria sinal para o monitor da máquina do ar e
   esconderia a morte dela.
2. O mesmo projeto, com o nome do monitor derivado do ambiente. Mistura o histórico e põe uma regra a mais no código.

**Adiado (usuário, 2026-12-17):** a máquina de teste fica fora do escopo por enquanto. O projeto `playout-teste` só é
criado quando ela voltar; o código não muda por isso (`AVISOS_AMBIENTE` já existe).

### Proxy da emissora

A máquina do ar sai para a internet por proxy e tem Node 24.16 (usuário, 2026-12-17). O axios do Telegram seguia o proxy
do ambiente; o `fetch` do cliente não segue, a menos que o Node seja mandado.

1. **As opções do próprio Node, no ambiente do serviço (escolhida).** `NODE_USE_ENV_PROXY=1` (Node 24.0+) faz o `fetch`
   seguir `HTTPS_PROXY` e `NO_PROXY`; `NODE_USE_SYSTEM_CA=1` (Node 24.6+) faz o Node aceitar também os certificados do
   Windows, para o caso de o proxy abrir o HTTPS com um certificado da emissora. Sem dependência nova e sem mudar o
   cliente. Conferido em 2026-12-17 no Node 26 do Mac, com um proxy local: sem `NODE_USE_ENV_PROXY`, o `fetch` ignora
   o `HTTPS_PROXY`; com ele, o pedido HTTPS passa pelo proxy (CONNECT), e o axios para `http://127.0.0.1` continua
   direto. Na documentação do Node 24, as duas opções estão em "Active Development" (estabilidade 1.1).
2. Um `buscar` com o `ProxyAgent` do pacote `undici`: só a central passa pelo proxy, mas é uma dependência nova, e o
   `undici` do npm tem de usar o `fetch` dele, não o do Node.

## Desenho

### Peças

- **Cliente:** `../notifications-ntv/clientes/node/avisos-ntv.ts` copiado **sem mudança** para
  `api/src/adaptadores/avisos-ntv.ts` (o `api` não tem linter; recopiar é sobrescrever). O teste dele (vitest) não vem.
  Precisa compilar com o `tsconfig` do `api` (`lib` ES2023, `@types/node` 24, que declara o `fetch`).
- **Adaptador da central** (no lugar de `adaptadores/telegram.ts`): implementa `PortaAvisos`.
  - `enviar(aviso)`: escreve `Aviso: <texto>` no log (como hoje), procura `aviso.tipo` na tabela e, se a linha não é
    "não sai", chama `void cliente.relatarErro(relato)`. Resolve na hora e nunca rejeita.
  - Uma segunda entrada, para as falhas novas (abaixo), que também nunca espera.
  - Sem `AVISOS_URL` ou `AVISOS_CHAVE`, o cliente fica desligado (ele mesmo avisa uma vez no log) e os avisos ficam só
    no log, como hoje com `telegram: null`.
- **`Aviso.tipo`:** campo novo, obrigatório, de um tipo união (lista abaixo). O motor continua puro (é só um rótulo).
  As chaves não mudam.
- **Sinal de vida da central:** `manter(saudavel)`, chamado pelo runtime a cada 5 s (hoje o pulso é a cada 60 s,
  `INTERVALO_PULSO_MS`). Na partida, antes do primeiro ciclo do relógio, não conta como doente.
- **Estado da central para a tela:** o adaptador passa ao cliente um `buscar` que embrulha o `fetch` global e guarda o
  desfecho do último pedido (sem ler o corpo, que o cliente lê). Estados: `aguardando` (nenhum pedido ainda),
  `respondendo` (2xx), `chave recusada` (401), `monitor não cadastrado` (404 num sinal), `sem resposta desde 10h47`
  (rede, prazo, 429, 5xx), `desligada` (sem URL ou chave).
- **Quem lê o ambiente:** só `main.ts` lê `AVISOS_URL`, `AVISOS_CHAVE` e `AVISOS_AMBIENTE` (e o `HTTPS_PROXY`, só para a
  lista de segredos do log) e os passa ao `criarApp`. O proxy em si é com o Node (ver [Instalação](#instalação-no-windows)).
  Os testes não passam nada (central desligada). O ensaio nunca liga a central: avisos só no log, sem sinal de vida
  (ele roda num terminal, fora do serviço, e não pode se passar pelo serviço).
- **Ambiente:** `AVISOS_AMBIENTE`; sem ela, `producao`. Não se usa o `NODE_ENV`: o setup põe `production` nas duas
  máquinas.
- **Segredos no log:** `AVISOS_CHAVE` entra na lista de segredos do `FiltroDeErros` e do log (`segredosDe`, `app.ts:231`), no lugar
  do token, do chat e da URL do sinal antigo.

### Relato

- `gravidade`, `titulo`, `agrupamento`: da tabela.
- `detalhe`: o `texto` do aviso, como o operador lê ("10h47 — live Missa caiu → contingência no ar até 11h05"). Nas
  falhas novas, o motivo do erro (e a pilha, no 5xx).
- `contexto`: `{ chave, data, maquina, versao }`. `chave` é a do aviso (acha o evento na tela Registro); `data`, a da
  grade (o runtime a conhece em `portasDeAvisos(data)`; a agenda e a conferência também); `maquina`, o
  `os.hostname()`; `versao`, a do `package.json` do `api` (a mesma do `/api/saude`, `saude.controller.ts:8`). Nada da configuração, do corpo de pedido nem de cabeçalho.
- Sem `ocorridoEm`: o cliente cuida disso.

### A tabela

`aviso`, `erro`, `critico` são as gravidades da central; "não sai" = só log e registro. Agrupamento "—" = vale o título.
Os números entre parênteses são as linhas de hoje.

**Motor** (`api/src/motor/avisador.ts`)

| `tipo` (chave de hoje) | Quando | Gravidade | Título | Agrupamento |
|---|---|---|---|---|
| `semSinal` (:156) | live sem sinal `avisoSemSinalMs` (120 000 ms) depois do início da janela, fora do ar | erro | Live sem sinal | `live-sem-sinal:<item>` |
| `reserva` (:169) | a reserva entrou: a live não chegou, ou caiu no começo e não voltou | erro | Live não entrou: reserva no ar | `live-reserva:<item>` |
| `caiu` (:211) | primeira queda da live no ar | erro | Live caiu | `live-caiu:<item>` |
| `instavel` (:217) | quedas seguintes, até uma por `avisoInstavelIntervaloMs` (600 000 ms) | erro | Live instável | `live-instavel:<item>` |
| `chegou` (:187) | live chegou depois do aviso de sem sinal e ficou `voltouEstavelMs` (60 000 ms) | aviso | Live chegou atrasada | `live-chegou:<item>` |
| `voltou` (:236) | voltou depois de uma queda e ficou 60 000 ms | aviso | Live voltou | `live-voltou:<item>` |
| `liveFalhou` (:337) | o vMix não pôs a live no ar; algo ficou no ar (reserva, contingência, tela) | erro | vMix não pôs a live no ar | `live-falhou` |
| `liveFalhouNadaNoAr` (:337) | idem, com `noAr: 'nada'` | critico | vMix não pôs a live no ar | `live-falhou` |
| `fonteFixa` (:324) | Rede Minas ou contingência falhou; tela de segurança no ar | erro | Fonte fixa do vMix falhou | `fonte-fixa` |
| `fonteFixaNadaNoAr` (:324) | idem, e a tela também falhou | critico | Fonte fixa do vMix falhou | `fonte-fixa` |
| `falhou` (:264) | arquivo do item ou da reserva falhou | erro | Arquivo da grade falhou | — |
| `gravacao` (:342) | a gravação não respondeu | erro | Gravação não respondeu | — |
| `gcPreso` (:318) | GC não saiu do ar | erro | GC preso no ar | — |
| `pulado` (:295) | o item não foi ao ar | erro | Item da grade pulado | — |
| `gc` (:313) | GC não entrou | aviso | GC não entrou | — |
| `cortado` (:276) | gravado cortado pelo horário fixo | aviso | Gravado cortado pelo horário fixo | — |
| `encerrada` (:246) | a live terminou antes do limite (fim normal) | não sai | | |
| `resumo` (:360) | fim da grade (ou do trecho) | não sai | | |

As lives levam o id do item no agrupamento (o mesmo da chave): duas lives com problema na mesma meia hora avisam as
duas. O arquivo não: um disco que cai faz um aviso e o resumo por hora, não um por programa. O par
`liveFalhou`/`liveFalhouNadaNoAr` (e o de `fonteFixa`) divide o agrupamento: a central escala para `critico`.

O motor hoje deduplica por chave: o `fonteFixa` com tela e o que vem depois sem tela, no mesmo trecho, têm a mesma
chave, e o segundo não sai. Isso não muda neste trabalho; a escalada só acontece quando o primeiro do trecho já é o
grave. (Mudar a chave para separar os dois é decisão do construtor, com teste; não é exigido.)

**Vigia do vMix** (`api/src/runtime/vigia-do-vmix.ts`; o `TipoDeAviso` interno de lá continua, e cada aviso ganha o
`tipo` da tabela)

| `tipo` | Quando (de hoje) | Gravidade | Título | Agrupamento |
|---|---|---|---|---|
| `vmixFora` | `inicio` (:425): fechou, mudo 30 s ou não abriu depois do login; reabrindo | erro | vMix fora do ar | `vmix-fora` |
| `vmixNaoReabriu` | `naoReabriu` (:458): 2 tentativas falharam; tenta a cada 2 min | critico | vMix não reabriu | `vmix-fora` |
| `vmixSemLogin` | `login` (:343): o usuário do vMix não entrou há 5 min | critico | Usuário do vMix não entrou no Windows | `vmix-fora` |
| `vmixManual` | `manual` (:403): vMix sem resposta em manual | critico | vMix sem resposta em manual | `vmix-fora` |
| `vmixVoltou` | `voltou` (:555), `voltouAResponder` (:488), `reabertoFora` (:557), `abriu` (:559), com a SDI no ar, **se a falta já tinha mandado algum aviso** (`falta.avisos.size > 0` antes deste) | aviso | vMix voltou | `vmix-voltou` |
| `vmixAbriu` | `reabertoFora` ou `abriu` sem aviso antes na falta | não sai | | |
| `vmixSemSdi` | os quatro de volta, com "a saída SDI não religou"; e `saidaExterna` (:283), "não consegui ligar" | critico | Saída SDI do vMix desligada | `vmix-sem-sdi` |
| `vmixSdiLigada` | `saidaExterna` (:270): estava desligada e o vigia ligou | não sai | | |

`vmix-fora` comum: o `erro` do início toca, e o `critico` que vier depois toca de novo (escalada).

**Agenda e conferência** (`conferencia/agenda.service.ts`, `conferencia/conferencia.service.ts`)

| `tipo` | Quando | Gravidade | Título | Agrupamento |
|---|---|---|---|---|
| `gradeNaoArmada` | 1 h antes do primeiro item, a grade não está armada (`agenda.service.ts:178`) | critico | Grade não armada | — |
| `conferenciaAntes` | a conferência 1 h antes de uma grade armada, **só com problema** | erro | Conferência antes da grade com problemas | — |
| `conferenciaSemanal` | a conferência semanal, **só com problema**, **um relato para a semana** | aviso | Conferência semanal com problemas | — |
| `conferenciaOk` | conferência sem problema | não sai | | |

Hoje a conferência semanal manda um aviso por data (`agenda.service.ts:161`). Passa a conferir as datas (cada uma
ainda grava o seu evento `conferencia`) e mandar um aviso só, com o texto de cada data com problema no `texto`. Sem
problema em nenhuma, `conferenciaOk`.

**Falhas novas** (hoje só no log). Um relato **por sequência de falhas** (na primeira falha; de novo só depois de uma
volta), nunca um por ocorrência. Vão direto ao cliente pelo adaptador, sem passar pelo log de avisos nem pelo registro.

| `tipo` | Quando | Onde nasce hoje | Gravidade | Título | Agrupamento |
|---|---|---|---|---|---|
| `playoutTravado` | o sinal de vida fica suspenso **60 s seguidos** (com motor, nenhum tick bom; sem motor, nenhum ciclo concluído) | `pulsoSuspenso` (`runtime.ts:256`) | critico com motor; erro sem | Playout travado | — |
| `vigiaComFalha` | o passo do vigia lança | `falhaVigia` (`runtime.ts:271`) | erro | Vigia do vMix com falha | — |
| `detectorComFalha` | o detector de sinal lança | `falhaDetector` (`runtime.ts:251`) | erro | Detector de sinal com falha | — |
| `registroSemGravar` | o banco não grava fatos ou avisos da grade (as sementes de um reinício) | `PlayoutService.gravar` (`no-ar/playout.service.ts:349`) e os ganchos (`runtime.ts:261`, `:266`) | erro | Registro da grade não está gravando | — |
| `reinicioNaGrade` | o primeiro motor deste processo nasce de sementes com fatos (o serviço caiu, reiniciou ou a máquina voltou no meio de uma grade); um trecho novo de uma continuação no mesmo processo não conta | `Runtime.criarMotor` (`runtime.ts:495`) | aviso | Playout reiniciou no meio da grade | — |
| `erroNoServico` | uma rota responde 500: o bug do `FiltroDeErros` (`erros.ts:155`) e o `falhar(500, ...)` | `servico/erros.ts` | erro | Erro do serviço numa ação do operador | `<nome do erro>:<método> <rota>`, com a rota do Express (`/api/grades/:data`), não o caminho |

No 5xx, a resposta sai primeiro, igual à de hoje; o relato vem depois, sem esperar. O `contexto` leva
`{ metodo, rota, status }` e nunca o corpo nem os cabeçalhos.

O `playoutTravado` espera 60 s seguidos de suspensão, e não os 10 s do sinal (decisão do controlador, depois da
revisão do desenho): com o vMix mudo, cada chamada espera até 2 s (`TIMEOUT_VMIX_MS`) e um tick pode passar de 10 s
sem o motor estar travado. Sem a espera, um vMix lento daria um `critico` "Playout travado" ao lado do "vMix fora do
ar". O sinal segue a regra de 10 s: um tick lento que termina religa o sinal na checagem seguinte, e cada religada manda
um sinal na hora, então não abre buraco na central.

Pior caso de um incidente: uma live ruim dá 3 toques (sem sinal, reserva, chegou); uma queda do vMix, 2 (fora,
voltou).

### Monitor

| Projeto | Monitor | Intervalo | Tolerância | Local |
|---|---|---|---|---|
| `playout` | `servico` | 60 s | 300 s | `emissora` |

Quando a máquina de teste voltar, o mesmo monitor no projeto `playout-teste`.

- Cobre o serviço morto, a queda em laço, a máquina desligada ou travada, o motor travado com o processo vivo e a
  emissora sem internet (aí o aviso é verdadeiro: nada do playout chega à central).
- 300 s: o aviso chega de 5 a 6 min depois da queda. 180 s daria 3 a 4 min, mas um `atualizar` lento (o `npm ci` no
  Windows) passaria disso fora da grade e geraria um "sem sinal" falso.
- O vigia não tem monitor: é um laço dentro do serviço, só durante a grade; entre grades não haveria sinal. A falha dele
  é o relato `vigiaComFalha`.
- O vMix não tem monitor: fechado fora da grade é normal.

### Telegram e sinal antigo: o que sai

- `api/src/adaptadores/telegram.ts` e o spec (com o `AvisosNoLog`), `api/src/adaptadores/sinal-de-vida.ts` e o spec.
- Os campos `telegram` e `sinalDeVida` da configuração deixam de valer, mas **continuam aceitos**: toda configuração
  instalada tem os dois (o `criar-config` os escreve como `null`, `criar-config.ts:62`) e o `lerConfig` recusa campo
  desconhecido (`config.ts:90`); sem isso o serviço não sobe depois do `atualizar`. Qualquer valor é ignorado; na
  partida, uma linha no log diz que o campo não é mais usado. O `conferir-config` avisa; com valor diferente de `null`,
  diz que ele tem um segredo velho e deve ser apagado. Nenhuma mensagem repete o valor.
- `criar-config`: não escreve mais os dois campos; a mensagem final deixa de falar do token e da URL e aponta o
  `deploy\avisos.bat`.
- O passo 7 da conferência (`conferirTelegram`) vira "Central de avisos": `chave recusada` ou `monitor não cadastrado`
  é problema; `desligada` ou `sem resposta` é observação. Não faz pedido à rede: lê o estado guardado.
- `GET /api/servicos`: `telegram` sai, `avisos` entra (o estado acima). Tela No ar: o ponto "Telegram" vira "Avisos",
  sempre visível, com o motivo ao passar o mouse.
- `GET /api/configuracao`: `telegram` e `sinalDeVida` saem; `avisos: { ligada, ambiente }` entra. Tela Configurações:
  uma linha "Central de avisos", ligada com o ambiente, ou desligada. A chave e a URL nunca chegam à tela.
- Textos: `deploy/reiniciar.ps1`, `deploy/README.md`, `api/SERVICO.md`, `api/ENSAIO.md`,
  `api/exemplos/playout.config.json`. Os planos e desenhos antigos em `docs/superpowers/` ficam como histórico.
- Nada a manter: o registro local continua com todos os avisos.

### Instalação no Windows

As variáveis vão no ambiente do serviço no NSSM, o valor `AppEnvironmentExtra` (`REG_MULTI_SZ`) de
`HKLM\SYSTEM\CurrentControlSet\Services\NTV-Playout\Parameters`, onde hoje já está `NODE_ENV=production`:

| Variável | Quem lê | Valor |
|---|---|---|
| `AVISOS_URL` | o playout | `https://avisos.ntv.tv.br` |
| `AVISOS_CHAVE` | o playout | a chave do projeto (segredo) |
| `AVISOS_AMBIENTE` | o playout | `producao` (ou `teste`, numa máquina de teste) |
| `HTTPS_PROXY` | o Node | o proxy da emissora (`http://host:porta`); só com proxy |
| `NO_PROXY` | o Node | `localhost,127.0.0.1`; só com proxy |
| `NODE_USE_ENV_PROXY` | o Node | `1`; só com proxy |
| `NODE_USE_SYSTEM_CA` | o Node | `1` |

Só o `HTTPS_PROXY`, nunca o `HTTP_PROXY`: as chamadas ao vMix e ao NTV-GC são `http://` e não podem passar pelo proxy.
O código só lê as três `AVISOS_*` (e o `HTTPS_PROXY` apenas para escondê-lo do log, se ele tiver usuário e senha).

- **`deploy\avisos.ps1` e `avisos.bat`** (novos; o `.bat` eleva como o `atualizar.bat`; `#Requires -RunAsAdministrator`;
  UTF-8 com BOM):
  1. Sem o serviço instalado, para.
  2. Pergunta a URL (padrão `https://avisos.ntv.tv.br`); a chave, com `Read-Host -AsSecureString` (confere que começa
     com `ntv_`); se é a máquina do ar (`producao`, o padrão) ou de teste (`teste`); e o proxy, sugerindo o do Windows
     (`netsh winhttp show proxy`) e o `HTTPS_PROXY` da máquina, se houver (vazio = sem proxy). `-Desligar` tira todas.
  3. Proxy com usuário e senha (`http://usuario:senha@host:porta`) é aceito, e a senha é tratada como a chave. Proxy que
     só aceita o login do Windows (NTLM, Kerberos) o Node não atravessa: o TI libera `avisos.ntv.tv.br` para esta
     máquina no proxy. Se a máquina tem `HTTP_PROXY` ou `HTTPS_PROXY` nas variáveis do sistema, o script mostra e avisa
     (o serviço herda as duas).
  4. Grava direto no registro (`Set-ItemProperty -Type MultiString`), mantendo as outras linhas. A chave e a senha do
     proxy nunca passam por linha de comando, nunca são impressas e não vão a arquivo nem transcrição.
  5. Reinicia o serviço; com grade em andamento, pergunta, como o `reiniciar.ps1`. Espera o `/api/saude`.
  6. Espera até 15 s o estado da central no `/api/servicos` e mostra: `respondendo`, `chave recusada`,
     `monitor não cadastrado` ou `sem resposta` (com a dica: proxy errado, proxy que pede o login do Windows, ou
     certificado).
- **A chave de registro não é trancada** (decisão do controlador): sem máquina de teste, uma trava que atrapalhasse o
  NSSM deixaria o serviço do ar sem subir. A exposição é a de hoje: o usuário do vMix já lê a configuração, onde ficava
  o token do Telegram.
- **`setup.ps1`:** o passo 6 remove e reinstala o serviço, o que apagaria as variáveis. Passa a ler o
  `AppEnvironmentExtra` antes e regravar depois, pelo registro, todas as linhas que não são o `NODE_ENV`. No fim, OK
  "central de avisos configurada (<ambiente>)" ou ATENÇÃO "sem a central de avisos: rode deploy\avisos.bat".
- **`atualizar.ps1`:** não mexe no serviço; as variáveis ficam. No fim, mostra a mesma linha.
- **`conferir.ps1`:** parte nova "Central de avisos": as três `AVISOS_*` existem, o ambiente, o proxy (host e porta, sem
  usuário e senha) e as duas opções do Node; ATENÇÃO com `HTTPS_PROXY` sem `NODE_USE_ENV_PROXY=1`, ou com `HTTP_PROXY`
  no serviço. Nunca mostra a chave.
- **`desinstalar.ps1`:** nada novo (o registro do serviço sai com ele).
- **`scripts.spec.ts`:** `avisos.ps1` entra em `DE_ADMINISTRADOR`; o `.bat` chama o `.ps1` de mesmo nome.

### Riscos

- **Opções do Node em desenvolvimento.** `NODE_USE_ENV_PROXY` e `NODE_USE_SYSTEM_CA` estão em "Active Development" no
  Node 24; uma atualização do Node pode mudá-las. O ponto "Avisos" e o `conferir.ps1` mostram quando o envio para.
- **Sem máquina de teste.** O `avisos.ps1` e as mudanças do `setup.ps1` rodam num Windows de verdade pela primeira vez na
  máquina do ar. Por isso os dois só mexem no ambiente do serviço e não em permissões, e o setup não precisa rodar
  para esta entrega.
- **Branches abertas.** `feat/contingencia-fim-do-video` e `feat/cortar-para-rede` mexem no `avisador.ts`
  (`semSinal`, `descreverNoAr`) e no `runtime.ts`. Conflito pequeno; resolve-se ao juntar, na ordem em que forem
  juntadas.

## Testes

**Automáticos (jest), sem rede real.** O cliente roda contra o `ServidorHttpFalso` (`adaptadores/testes`) ou com um
`buscar` falso; nenhum teste lê `AVISOS_*`.

- A tabela: cada `tipo` tem linha (o compilador exige); títulos sem nada que varie; o corpo enviado (gravidade, título,
  agrupamento, ambiente, `Authorization: Bearer`).
- O `enviar` resolve antes de o pedido terminar: com o servidor que não responde, o tick do motor não atrasa.
- Porta fechada e servidor que não responde: nada lança, nada trava.
- O sinal: liga com o playout saudável, para quando o tick some por 10 s, liga de novo na volta; na partida não conta
  como doente.
- Um relato por sequência de falhas, e de novo depois de uma volta.
- O corpo nunca leva a chave.
- A configuração com `telegram` e `sinalDeVida` (null e com valor) sobe.
- O 5xx: a resposta sai igual à de hoje e o relato sai depois.
- O estado da central para a tela, a partir dos desfechos do `buscar`.

- O proxy: um proxy local (CONNECT) e o cliente num processo filho do Node com `NODE_USE_ENV_PROXY=1`, `HTTPS_PROXY`
  e `NO_PROXY=localhost,127.0.0.1`: o CONNECT para o host da central chega ao proxy, e um pedido `http://127.0.0.1` não
  passa por ele. Sem rede de fora (o host da central é falso; basta o CONNECT chegar).

**Na máquina do ar**, só o que não mexe no ar, fora de uma grade:

1. Se a configuração dela tem `sinalDeVida` com URL (um monitor externo), desligar esse monitor: o pulso vai parar.
2. `atualizar`. A versão nova sobe com a central desligada (avisos só no log, como hoje).
3. `avisos.bat`: a chave do `playout`, `producao`, o proxy. O script mostra `respondendo`.
4. O usuário confere o `servico` em `ok` em `/v1/admin/monitores?projeto=playout`.
5. O ponto "Avisos" verde na tela No ar e o `conferir.ps1` sem ATENÇÃO na parte nova.

O primeiro relato de verdade sai no primeiro problema real; o usuário o confere em `/v1/admin/eventos?projeto=playout`.
O "sem sinal" de verdade não é provocado: nada destrutivo na máquina do ar.

**Quando a máquina de teste voltar** (projeto `playout-teste`, `AVISOS_AMBIENTE=teste`: os relatos ficam gravados e
não avisam; quem consulta a API de administração é o usuário):

1. `atualizar` e `avisos.bat`; o ponto "Avisos" fica verde; o `servico` do `playout-teste` em `ok` no
   `/v1/admin/monitores`.
2. Uma grade que provoca: live sem sinal até a reserva, arquivo que falha, fechar o vMix (fora e voltou), grade não
   armada, conferência com problema. Conferir em `/v1/admin/eventos?projeto=playout-teste` um relato por situação, com
   título, gravidade, agrupamento e contexto certos, nenhum segredo, e nada dos que não saem.
3. Cabo de rede fora por 2 min no meio da grade: os cortes saem na hora (o registro mostra) e os relatos guardados
   chegam com a rede de volta.
4. O único aviso de verdade, de propósito: parar o serviço por 6 min, fora da grade. Chega o "sem sinal" do
   `playout-teste`; ao religar, o "voltou".
5. `monitor:pausar playout-teste servico`.

Na máquina do ar: só a instalação e a conferência do sinal; nada provocado.

## Vault

No mesmo trabalho: a decisão em `Playout/Decisões`; como os avisos funcionam em `Playout/Runtime` (Avisos e entrega,
Sinal de vida), `Playout/Configuração`, `Playout/Conferência`, `Playout/Telas`, `Playout/Serviço e API`,
`Playout/Instalação no Windows`, `Playout/Ensaio`, `Playout/Testes`, `Playout/Visão geral` e o roteiro em
`Playout/Pendências`.

## Para a central

Nada disto bloqueia; é para a conversa do NTV Avisos.

- Relato não tem "resolvido". As voltas ("Live voltou", "vMix voltou") vão como relatos próprios e gastam um toque cada.
  Fechar um grupo pelo agrupamento, com o "voltou" que os monitores já têm, seria mais barato e mais claro.
- A gravidade não escolhe o canal. Um nível "só e-mail" deixaria o playout mandar "GC não entrou" ou "Gravado cortado"
  sem gastar o celular.

## Cadastro na central

```
projeto:criar playout "Playout NTV"
chave:criar playout                 # o usuário, no terminal dele
monitor:criar playout servico --local emissora --intervalo 60 --tolerancia 300
```

Quando a máquina de teste voltar:

```
projeto:criar playout-teste "Playout NTV (máquina de teste)"
chave:criar playout-teste           # o usuário
monitor:criar playout-teste servico --local emissora --intervalo 60 --tolerancia 300
# depois do teste:
monitor:pausar playout-teste servico
```

## Decisões do usuário (2026-12-17)

1. Título sem o nome do programa (regra 3); o programa vai no `detalhe` e no e-mail.
2. As voltas (Live voltou, Live chegou atrasada, vMix voltou) saem como `aviso`.
3. Projeto `playout-teste` para a máquina de teste, **adiado**: a máquina de teste fica fora do escopo por enquanto.
4. `AVISOS_AMBIENTE` como terceira variável (não é segredo).
5. Tolerância de 300 s.
6. A máquina do ar sai para a internet por proxy e tem Node 24.16.

## Decisões do controlador (depois da revisão do desenho)

- O relato "Playout travado" espera 60 s seguidos de suspensão do sinal (ver a tabela das falhas novas).
- Proxy pelas opções do próprio Node (`NODE_USE_ENV_PROXY`, `HTTPS_PROXY`, `NO_PROXY`), e `NODE_USE_SYSTEM_CA=1`
  sempre, para um proxy que abre o HTTPS.
- A chave de registro do serviço não é trancada (sem máquina de teste para conferir o NSSM).

## Fica com o construtor

- Os nomes dos tipos, dos arquivos e das classes novas.
- Como o agrupamento por item pega o id (da chave, ou um campo a mais no `Aviso`).
- Os textos exatos das linhas de log, do `conferir-config`, do `conferir.ps1` e do `avisos.ps1`, no tom dos de hoje.
- Separar as chaves de `fonteFixa` e `liveFalhou` com e sem nada no ar (opcional, ver a tabela do motor).
