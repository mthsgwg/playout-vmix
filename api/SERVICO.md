# Serviço do playout

O serviço guarda no banco (SQLite) os modelos de grade de cada dia da semana e as grades das datas, leva a grade
armada ao ar pelo vMix, registra o que aconteceu e confere tudo antes do fim de semana. Ele roda como um programa só,
numa janela de comando, e fala com o resto por uma API HTTP em JSON.

Rode-o na **máquina do vMix**: os arquivos de vídeo e as pastas de gravação são lidos do disco da máquina em que o
serviço roda.

## Como rodar

**Para instalar na máquina do vMix**, como serviço do Windows (sobe sozinho com a máquina, reinicia se cair e reabre o
vMix), use o instalador: veja [`deploy/README.md`](../deploy/README.md). O que vem abaixo é rodar o serviço à mão, numa
janela de comando (para desenvolver, ou num teste rápido).

Na pasta `api`:

```
npm run build
npm run servico -- --config playout.config.json
```

- Sem `--config`, ele lê `playout.config.json` da pasta de onde roda. O arquivo de exemplo é
  `exemplos/playout.config.json`. A configuração não tem segredo: a central de avisos fica no ambiente do serviço (veja
  [A central de avisos](#a-central-de-avisos)).
- Ele ouve na porta de `servico.porta` (todas as interfaces) e cria a pasta do banco se ela não existir. Se o banco
  não abre ou a configuração tem um campo errado, escreve `Erro: ...` e termina sem ter feito nada.
- As telas abrem em `http://<máquina>:3200`, no navegador; veja [As telas](#as-telas).
- **Não rode o ensaio (`npm run ensaio`) junto**: os dois mandam no mesmo vMix.
- Para parar, aperte **Ctrl+C**. O que já está no vMix fica como está. Os relatos que ainda esperavam a central de
  avisos (sem internet, por exemplo) se perdem: o reenvio fica só na memória, e depois de reiniciar o serviço não os
  manda de novo. Todo aviso continua no log e no registro da data.

## Configuração

Os campos de `vmix`, `ntvGc` e `tempos` são os do [ensaio](ENSAIO.md#3-escrever-a-configuração).
O serviço acrescenta estes (todos opcionais):

| Campo | Padrão | O que é |
| --- | --- | --- |
| `servico.porta` | `3200` | Porta em que o serviço ouve. |
| `servico.banco` | `dados/playout.sqlite` | O arquivo do banco, relativo à pasta de onde o serviço roda. |
| `midia.ffprobe` | `ffprobe` | O programa que lê a duração dos vídeos: o nome (se está no caminho do sistema) ou o caminho inteiro. |
| `midia.ffmpeg` | `ffmpeg` | O programa que compara os snapshots das lives (imagem congelada na origem): o nome ou o caminho inteiro. |
| `midia.pastas` | lista vazia | As pastas que o **Escolher…** das telas pode navegar (e onde pode ler a duração dos vídeos), com as subpastas delas, como `["D:\\Programas"]`; vazio: o Escolher… não mostra pasta nenhuma e o caminho só se digita. Os itens da grade aceitam qualquer caminho digitado: a lista só limita a navegação. |
| `conferencia.semanal.diaSemana` | `5` | O dia da conferência semanal: 0 (domingo) a 6 (sábado). |
| `conferencia.semanal.horario` | `18:00` | A hora dela, `HH:MM`, de Brasília. |
| `conferencia.espacoMinimoGb` | `50` | Abaixo disso de espaço livre na pasta de gravações, a conferência avisa. |
| `vmix.pastaGravacoes` | sem pasta | Onde o vMix grava. Sem ela, a conferência não olha o espaço em disco. |
| `vmix.reabrir.tarefa` | `PlayoutReabrirVmix` | O nome da tarefa agendada do Windows que fecha e abre o vMix de novo; o playout só a dispara. Veja [Reabrir o vMix](#reabrir-o-vmix). |
| `vmix.reabrir.programa` | obrigatório, com `vmix.reabrir` | O caminho do `.exe` do vMix, como `"C:\\Program Files (x86)\\vMix\\vMix64.exe"`. Dele sai o nome do processo que o playout procura (`vMix64.exe`), que não pode ter aspa simples. Veja [Reabrir o vMix](#reabrir-o-vmix). |
| `vmix.reabrir.preset` | obrigatório, com `vmix.reabrir` | O preset (`.vmix`) com que o vMix é aberto de novo, como `"D:\\vMix\\playout.vmix"`. Veja [Reabrir o vMix](#reabrir-o-vmix). |

Sem `vmix.reabrir` (o padrão), o playout não reabre o vMix. Com ele, `vmix.url` precisa apontar para **esta máquina**
(`127.0.0.1`, `localhost`, `::1` ou o nome dela): o playout não fecha nem abre o vMix de outra máquina, e o serviço não
sobe com a `vmix.url` de outra.

Os campos `telegram` e `sinalDeVida` não valem mais (os avisos e o sinal de vida vão pela
[central de avisos](#a-central-de-avisos)). A configuração que ainda os tem sobe do mesmo jeito: os dois são ignorados,
com qualquer valor, e a partida escreve uma linha por campo, sem repetir o valor:

```
Configuração: o campo "telegram" não é mais usado (os avisos vão pela central de avisos) e guarda um segredo velho: apague-o
```

(sem `e guarda um segredo velho: apague-o` quando o campo é `null`). Apague os dois do arquivo.

### A central de avisos

Os avisos que pedem atenção e o sinal de vida do serviço vão para a central de avisos da NTV (o NTV Avisos), que avisa
por WhatsApp e e-mail e percebe quando o serviço para de mandar sinal. Ela não fica na configuração, e sim no ambiente
do serviço do Windows, onde o `deploy\avisos.bat` a põe (veja [`deploy/README.md`](../deploy/README.md)):

| Variável | O que é |
| --- | --- |
| `AVISOS_URL` | O endereço da central (`https://avisos.ntv.tv.br`). |
| `AVISOS_CHAVE` | A chave do projeto na central. É segredo: nunca vai ao log, à tela nem a uma resposta da API. |
| `AVISOS_AMBIENTE` | `producao` (o padrão) na máquina do ar; `teste` numa máquina de teste, cujos relatos a central só grava. |

- **Sem `AVISOS_URL` ou `AVISOS_CHAVE`**, a central fica desligada: os avisos ficam só no log e no registro, e a partida
  diz `Central de avisos desligada: sem AVISOS_URL ou AVISOS_CHAVE; os avisos ficam só no log`. Rodando o serviço à mão
  (`npm run servico`), é o normal.
- **Todo aviso** continua no log (`Aviso: <texto>`) e no registro da data; os que pedem atenção vão também à central,
  sem esperar por ela: sem internet, nada atrasa nem trava, e o relato espera (até 100) para ser reenviado.
- **O sinal de vida** vai ao monitor `servico` da central, um por minuto, enquanto o serviço está saudável; com o motor
  travado, ele para, e a central avisa.
- **O estado da central** (como o último pedido a ela terminou) aparece em `GET /api/servicos` (`avisos`, o ponto
  "Avisos" da tela **No ar**) e no último passo da conferência: `chave recusada` ou `monitor não cadastrado` é problema;
  `desligada` ou `sem resposta desde 10h47`, observação. Nenhum dos dois faz pedido à central.
- **O ensaio** (`npm run ensaio`) nunca liga a central, nem com as variáveis no ambiente: os avisos dele ficam só no
  log.

## As telas

O próprio serviço serve as telas, na mesma porta da API: **No ar**, **Grade modelo**, **Fim de semana**, **Registro**,
**Contingência** e **Configurações**. Abra `http://<máquina>:3200` num navegador (o endereço `/` leva ao **No ar**; cada
tela também tem o seu: `/no-ar`, `/modelo`, `/fim-de-semana`, `/registro`, `/contingencia`, `/configuracoes`).

> **Não há login.** Quem alcança a porta 3200 pode armar, desarmar e assumir o manual. Deixe o serviço **só na rede
> interna**, nunca exposto à internet (nem com redirecionamento de porta no roteador).
> Uma página aberta em outro endereço (um site qualquer, ou outro computador da rede) não mexe no serviço pelo
> navegador do jeito comum: os pedidos que mudam alguma coisa (`POST`, `PUT`, `DELETE`) exigem
> `Content-Type: application/json`, e as rotas de arquivos (`/api/arquivos*`, que leem o disco da máquina e rodam o
> `ffprobe`) exigem o cabeçalho `X-Playout: 1`, que as telas mandam em todo pedido. Uma página de outro endereço não
> consegue mandar nenhum dos dois sem a permissão do serviço (CORS), e ele não a dá. Sem o `X-Playout: 1`, a rota de
> arquivos responde 403 (`pedido de outro site recusado`) e não toca o disco. O `Sec-Fetch-Site` que o navegador manda
> também é conferido (`cross-site` e `same-site` são recusados em toda a API), mas o navegador só o manda para
> `localhost` e https: na rede interna, quem barra são os dois cuidados acima. O `curl` e os scripts não passam pelo
> navegador, mas nas rotas de arquivos precisam mandar o cabeçalho:
> `curl -H "X-Playout: 1" "http://localhost:3200/api/arquivos"`. Esses cuidados barram o caso comum, não um ataque
> feito sob medida para esta rede: um site que faz o nome dele apontar para o endereço desta máquina (DNS rebinding)
> vira, para o navegador, o mesmo endereço das telas e passa por eles (o serviço não confere o nome pedido).

**Gerar as telas** (uma vez, e de novo a cada versão nova do código; o Node 20 ou mais novo basta, veja
[`web/README.md`](../web/README.md)):

```
cd web
npm ci
npm run build
```

O resultado fica em `web/dist`. O serviço procura as telas na pasta `web` **da pasta de onde ele roda**
(`<pasta de onde roda>\web`, com o `index.html` dentro dela), ou na pasta que a variável de ambiente `WEB_DIST` indicar.
Copie o **conteúdo** de `web/dist` para lá (o [instalador](../deploy/README.md) faz isso), de modo que `index.html` e a
pasta `assets` fiquem direto dentro de `web`. Depois de trocar as telas por uma versão nova, recarregue a página no
navegador (Ctrl+F5).

`WEB_DIST`:

- É um caminho absoluto (`WEB_DIST=C:\playout\web`) ou relativo, e o relativo vale **a partir da pasta de onde o
  serviço roda** (de `api`, `WEB_DIST=../web/dist` é o `dist` que acabou de ser gerado).
- Para rodar **sem as telas** (só a API) no Windows, aponte `WEB_DIST` para uma pasta sem `index.html` (o log avisa
  uma vez, como abaixo) ou tire a pasta `web` de onde o serviço roda. Deixar `WEB_DIST` vazia não serve: no Windows,
  `set WEB_DIST=` e `$env:WEB_DIST = ""` apagam a variável, e o serviço volta a procurar `<pasta de onde roda>\web`.
- Uma pasta **sem `index.html`** (por exemplo, o `npm run build` ainda não foi feito) não é servida, e o log avisa uma
  vez na partida: `A pasta da web (...) não tem index.html: as telas não abrem; a API funciona`. Sem a pasta `web` e sem
  `WEB_DIST`, o aviso é o mesmo, e a API funciona do mesmo jeito.
- No Windows, antes de `npm run servico`: `set WEB_DIST=C:\playout\web` (janela de comando comum) ou
  `$env:WEB_DIST = "C:\playout\web"` (PowerShell).

As telas só falam com as [Rotas da API](#rotas-da-api). Um endereço que não é arquivo da web nem começa por `/api`
devolve o `index.html` (a própria tela leva ao **No ar** se o endereço não é de nenhuma tela), mas um `/api/...` que não
existe continua sendo o erro em JSON do serviço, `{ "statusCode": 404, "message": [...] }`.

O que vale saber ao usar:

- **A tela não manda no vMix.** Os únicos pedidos das telas que mexem no ar são **Assumir manual** e **Retomar**
  (`POST /api/no-ar/assumir-manual` e `POST /api/no-ar/retomar`); fora de uma grade em andamento, o serviço só **lê** o
  vMix.
- **Continuar a grade.** Na tela **Fim de semana**, a grade armada de hoje que já terminou tem o botão **Continuar a
  grade**: o operador acrescenta programas depois do último e eles vão ao ar nos horários deles. A continuação só **lê**
  o vMix (para achar o input das lives novas): quem muda o ar é o motor do trecho novo, no preparo do primeiro item. Veja
  [Continuar a grade](#continuar-a-grade).
- **Duas pessoas editando.** As telas mandam de volta a `versao` da grade ou do modelo que leram (veja
  [Edição ao mesmo tempo](#edição-ao-mesmo-tempo-versao)); quem salva depois de outra pessoa recebe "outra pessoa mudou
  ...; recarregue a tela e refaça a mudança", e a tela relê o que está salvo.
- **Escolher… (pasta ou arquivo).** Navega pelo disco **da máquina do vMix**, só dentro de `midia.pastas`, e mostra os
  vídeos (`.mp4`, `.mov`, `.mxf`, `.m4v`, `.avi`, `.mkv`, `.ts`, `.mts`, `.m2ts`, `.mpg`, `.mpeg` e `.wmv`) com a data, o
  tamanho e a duração; as durações que faltam são lidas pelo `ffprobe`, uma de cada vez, e guardadas na memória (um
  reinício as esquece).
  **Vídeo que o serviço não consegue ler** (sem permissão, em uso por outro programa, atalho quebrado): a **escolha do
  episódio** de uma grade que **não está armada** (a prévia, o plano e o armar) e o reescolher falham, com o nome do
  vídeo e o motivo, como `não deu para ler o vídeo "D:\Programas\Jornal\ep.mp4" (EBUSY)`, em vez de pular o vídeo e
  escolher um episódio mais antigo; resolva o arquivo e tente de novo. Na grade **armada**, quem toca é o episódio
  congelado: a conferência traz uma observação (`"Jornal": não deu para ver se há episódio mais novo (não deu para ler
  o vídeo "..." (EBUSY))`) e a prévia deixa `maisNovo` em `null`. O **Escolher…** deixa esse vídeo fora da lista e
  escreve no log uma linha (`Escolher…: o vídeo "..." não pôde ser lido (EBUSY); fica fora da lista`), uma vez por
  vídeo enquanto o serviço roda. O vídeo que sumiu no meio da leitura, ou que não é arquivo, fica fora sem erro.
  **Limitação conhecida:** atalhos (links simbólicos) para **pastas** não são seguidos nem listados, mas um atalho para
  um **arquivo de vídeo** dentro de uma pasta liberada aparece na lista e pode ser lido; não aponte atalhos para fora das
  pastas liberadas.

## ffprobe e ffmpeg

O `ffprobe` e o `ffmpeg` (os dois vêm no FFmpeg) **precisam estar instalados** na máquina, e o serviço precisa achá-los:
ou eles estão no caminho do sistema (`ffprobe -version` e `ffmpeg -version` funcionam numa janela de comando nova), ou o
caminho inteiro de cada executável vai em `midia.ffprobe` e `midia.ffmpeg`, por exemplo
`"C:\\ffmpeg\\bin\\ffprobe.exe"`.

- Sem o `ffprobe` não há como saber a duração dos vídeos: armar uma grade e conferir os arquivos falham, com a mensagem
  `ffprobe não encontrado`.
- Sem o `ffmpeg`, o detector de sinal só reconhece a imagem parada quando o SRT cai (o vMix repete o mesmo quadro). Uma
  imagem **congelada na origem**, sem som, passaria por live normal e iria ao ar. O log diz isso uma vez por input:
  `Imagem em cinza do snapshot do input ... falhou: ffmpeg não encontrado`.
- Se o `ffmpeg` funcionou e depois falha (travou, demorou mais de 2 s), o detector não decide pelos snapshots sem a
  imagem em cinza; com o áudio zerado por 10 s sem imagem que dê para comparar, a live é tratada como sem sinal.

## A agenda

O serviço confere sozinho, olhando o relógio a cada 30 s. Cada tarefa vale por 10 min depois da hora e, feita, não se
repete (nem depois de um reinício). O resumo de cada conferência fica no registro da data, e o resumo que aponta
problema vai também para a [central de avisos](#a-central-de-avisos).

- **Semanal**: no dia e na hora de `conferencia.semanal`, confere cada data dos próximos 7 dias que tem grade ou modelo.
- **1 h antes**: confere uma grade **armada** 1 h antes do primeiro item. Na grade
  [continuada](#continuar-a-grade), 1 h antes do primeiro item do **trecho atual**: cada trecho ganha a sua, mesmo com
  a da manhã já feita (a chave da tarefa leva o primeiro item do trecho, `agenda:antes:2026-12-11#<id>`; a da grade sem
  continuação segue `agenda:antes:2026-12-11`).
- **Grade não armada**: 1 h antes do primeiro item de uma grade que não está armada (ou que ainda é só o modelo), avisa
  que a Rede Minas segue no ar.

A conferência de uma data **sem grade armada** não falha: com a grade ainda rascunho, ela aponta "a grade não está
armada" e confere o resto do mesmo jeito (os arquivos que a prévia escolheria, os conflitos, o vMix, o NTV-GC, o disco e
a central de avisos); sem grade nenhuma (só o modelo), aponta só "não há grade de ...". Já o registro
(`GET /api/registro/:data`) só existe para a grade armada: de outra data, 404.

O que a agenda **não** faz, sem avisar:

- **Serviço parado a janela inteira**: a tarefa cuja janela de 10 min passou com o serviço desligado não acontece
  depois.
- **Grade armada em cima da hora**: armada depois da janela de 1 h antes (a menos de 50 min do primeiro item), a grade
  fica sem essa conferência; o aviso de grade não armada, se saiu, já saiu. Confira-a pela tela. O mesmo vale para uma
  [continuação](#continuar-a-grade) feita a menos de 50 min do primeiro item novo (**Conferir** olha só o trecho atual).
- **Conferência semanal demorada**: as tarefas rodam uma depois da outra, e a semanal confere as datas uma a uma (com o
  ffprobe de cada arquivo). Se ela passar de 10 min, a tarefa de 1 h antes que vencer nesse meio-tempo pode perder a
  janela.

## Reabrir o vMix

Com `vmix.reabrir` na [configuração](#configuração), o serviço vigia o vMix durante a grade e, se ele fecha ou fica mudo,
o reabre pela tarefa agendada do Windows (`vmix.reabrir.tarefa`, `PlayoutReabrirVmix` por padrão), que o instalador
cria. Sem `vmix.reabrir`, nada disto acontece.

### Quando o vigia age

Só com as **três coisas ao mesmo tempo**:

- há uma **grade em andamento** (do preparo, 10 min antes do primeiro item, até a grade encerrar);
- o operador **não assumiu o manual**;
- a configuração tem `vmix.reabrir`.

O ensaio (`npm run ensaio`) **nunca** vigia o vMix, mesmo que a configuração dele tenha `vmix.reabrir` (a cópia do
exemplo tem): quem reabre o vMix é o serviço.

**Fora da grade, ninguém vigia** (o serviço não lê nem manda nada ao vMix). O buraco que isso deixa: se o vMix fecha
na madrugada, entre duas grades do fim de semana, ele só volta no preparo da próxima grade, quando o vigia vê o vMix
fechado e o reabre na hora; até lá a Rede Minas fica sem saída pelo vMix. No manual, o vigia **não reabre** (o operador
pode ter fechado o vMix de propósito): só avisa, uma vez, "vMix sem resposta desde 10h47; em manual, o playout não
reabre o vMix".

### Os casos e os prazos

O serviço lê o estado do vMix a cada 0,25 s. O vigia abre uma **falta** quando a última leitura que deu certo tem
**2 s** ou mais; aí olha o Windows (o processo do vMix e se o usuário do vMix está logado) e decide. Dois cuidados para
não confundir o serviço ocupado com um vMix calado:

- A primeira leitura de cada grade: o vigia só começa a vigiar depois que ela termina (deu certo ou não; no máximo os
  2 s do prazo do cliente do vMix). Se ela falha, a falta abre contada da criação da grade menos esses 2 s.
- Uma leitura que demora no detector de sinal das lives (a espera do snapshot de uma live sem sinal, até ~5,5 s) não é
  silêncio do vMix: enquanto ela dura (até 15 s), o vigia conta o vMix como respondendo e, quando ela termina, o silêncio
  passa a contar do último passo do vigia dentro dela (a cada 0,5 s), não do começo da leitura.

Com a falta aberta, o que o vigia vê no Windows decide:

| O que ele vê | O que faz |
| --- | --- |
| O vMix **fechou** (já foi visto aberto e não há processo) | Reabre na hora. |
| Aberto e **mudo** (o processo existe e já carregou) | Espera **30 s** sem resposta e reabre. Se ele responde antes, nada acontece; um vMix que responde aos trancos não é reaberto. |
| **Abrindo** (o processo começou há menos de 120 s: está carregando o preset) | Espera. Os 30 s só contam depois dos 120 s do começo do processo. |
| **Sem login** (ninguém logado: a máquina acabou de ligar, ou o login automático falhou) | Espera o login, sem disparar a tarefa (ela não roda sem o usuário) e sem contar tentativa. Aos **5 min** assim, avisa uma vez. |
| **Depois do login**, sem nunca ter visto o vMix (a tarefa de logon o está abrindo) | Espera até **60 s** desde que viu o usuário logado; sem o processo, reabre. |

O vigia guarda o número do processo (PID) do vMix que responde. Se o vMix volta a responder com **outro** processo
(alguém o reabriu à mão, ou ele reiniciou sozinho, ou abriu depois de uma queda de energia), o vigia faz o mesmo que
depois de uma reabertura sua: religa a saída SDI e retoma pelo relógio, e avisa.

Com o vMix respondendo, fora de uma falta e fora do manual, o vigia confere também a saída externa (SDI), uma vez por
processo do vMix: desligada (o vMix que a tarefa de logon abriu depois de um reboot fora da grade abre assim), ele a
liga como na sequência abaixo (passo 3) e avisa `10h47 — a saída externa (SDI) do vMix estava desligada; liguei` (ou
`... está desligada e não consegui ligar; ligue no vMix`), sem abrir falta nem mexer no ar; se o operador a desliga de
novo no mesmo vMix, o vigia não a religa.

### A sequência

1. **Tarefa:** avisa e dispara `schtasks /run /tn <vmix.reabrir.tarefa>` (quem fecha o vMix travado e o abre de novo com
   o preset é a tarefa). Se o `schtasks` falha (a tarefa não existe, por exemplo), a tentativa falha, com o motivo no
   aviso. Com ninguém logado, o vigia não dispara (veja a tabela acima); se disparasse, o `schtasks` provavelmente
   sairia com 0 sem abrir nada, e a tentativa só falharia 120 s depois, como "o vMix não respondeu" (ainda não visto: o
   roteiro da máquina de teste anota o que ele faz).
2. **API:** espera o vMix voltar a responder, por até **120 s** (3 a 5 s depois de abrir; um preset grande ou o disco
   frio demoram mais).
3. **SDI:** manda `StartExternal` e confere a saída externa por até **10 s**; se não ligou, manda de novo, mais 10 s;
   se ainda não, segue e o aviso da volta diz "a saída SDI não religou: confira o vMix".
4. **Retomada pelo relógio:** o serviço esquece o que sabia dos inputs `PO·` (o vMix reaberto não os tem) e o motor
   refaz o ar pelo relógio (a fonte, a gravação e os GCs, como quando o serviço sobe no meio da grade); a varredura de
   inputs órfãos vem depois do próximo tick. Se o operador assumiu o manual no meio da reabertura, ela termina (o vMix
   volta), mas o ar não é refeito.
5. **Aviso** da volta, com o que está no ar.

### As tentativas

Se uma tentativa falha (a tarefa não rodou, ou a API não voltou em 120 s), a **segunda** vem logo em seguida. Depois de
**duas** falhas, avisa uma vez que não reabriu e passa a tentar **a cada 2 min**, contados de um disparo ao seguinte,
até o vMix voltar ou a grade encerrar. Quando ele volta, o aviso diz quantas tentativas levou. A tarefa não fecha um
vMix aberto há menos de 90 s (ele ainda está abrindo); o que uma tentativa falha deixou aberto já passou disso quando
vem a seguinte, e é fechado.

### Os avisos

Seguem o formato dos outros avisos (`HHhMM — o que aconteceu → o que o sistema fez / o que está no ar`, hora de
Brasília), vão para o log e para a [central de avisos](#a-central-de-avisos) e ficam no registro da data como eventos
`aviso`. Cada tipo sai **uma vez por falta**, nunca repetido:

- o início: `10h47 — vMix fechou → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar` (ou `vMix sem resposta há
  30 s`, ou `o vMix não abriu depois do login → abrindo o vMix`);
- depois de duas tentativas falhas: `10h51 — o vMix não reabriu depois de 2 tentativas (o vMix não respondeu em 120 s);
  continuo tentando a cada 2 min; sem vMix, nada vai ao ar`;
- a volta: `10h49 — vMix reaberto em 42 s, saída SDI religada → no ar: Missa no ar` (com `(3 tentativas)` quando foram
  várias, e `mas a saída SDI não religou: confira o vMix` no lugar de `saída SDI religada` quando ela não ligou);
- o vMix aberto por outra pessoa ou sozinho: `vMix reaberto fora do playout, ...` (já tinha sido visto) ou `vMix aberto,
  ...` (nunca visto: depois de uma queda de energia, por exemplo);
- `vMix voltou a responder → no ar: ...`, quando ele calou, o vigia já tinha avisado e voltou com o mesmo processo;
- sem login: `o usuário do vMix não entrou há 5 min: o login automático pode ter falhado; sem vMix, nada vai ao ar`;
- em manual: `vMix sem resposta desde 10h47; em manual, o playout não reabre o vMix`.

### O que o serviço nunca faz

**O serviço nunca fecha o vMix.** Ele só dispara a tarefa agendada com `schtasks /run`; quem fecha e abre o vMix é a
tarefa. Um vMix que está abrindo (o processo começou há menos de 120 s) não dispara a tarefa: o vigia espera. O estado
do vigia aparece no campo `vmix` de [`GET /api/no-ar`](#o-que-get-apino-ar-diz).

## Rotas da API

Todas começam por `/api`, falam JSON e, no erro, respondem `{ "statusCode": 409, "message": ["texto em português"] }`.
`:data` é `AAAA-MM-DD`; `:dia` é o dia da semana, de 0 (domingo) a 6 (sábado).

Os pedidos que mudam alguma coisa (`POST`, `PUT`, `DELETE`) precisam do cabeçalho `Content-Type: application/json`,
mesmo os que não levam corpo (mande `{}`); sem ele, a resposta é 415 (`tipo de conteúdo não aceito: envie
application/json`). Assim uma página qualquer aberta num navegador da rede interna não consegue mandar o serviço armar,
desarmar ou assumir o manual.

| Método e rota | O que faz |
| --- | --- |
| `GET /api/saude` | O serviço está de pé, e a versão. |
| `GET /api/configuracao` | A configuração, com as URLs sem usuário e senha; da central de avisos, só `avisos: { ligada, ambiente }` (o endereço e a chave nunca saem). Também `telegram` e `sinalDeVida` com `configurado: false`, fixos, só para as telas abertas antes da atualização (saem numa versão seguinte). |
| `GET /api/modelos` | Os 7 modelos de dia da semana, cada um com a `versao`. |
| `GET /api/modelos/:dia` | O modelo de um dia da semana, com a `versao` (`null`: o dia não tem modelo). |
| `GET /api/modelos/:dia/plano` | O plano do modelo na próxima data com esse dia da semana (hoje, se hoje é ele): o horário previsto de cada item, as contingências, os conflitos e os problemas, com os vídeos que as pastas têm hoje. Dia sem modelo: 404. |
| `PUT /api/modelos/:dia` | Troca o modelo do dia (`itens`, `gravacoes` e, opcional, `versao`); sem itens, o dia fica sem modelo. Com `versao` que já não é a do modelo: 409 (veja [Edição ao mesmo tempo](#edição-ao-mesmo-tempo-versao)). |
| `GET /api/grades?de=&ate=` | As grades de `de` a `ate`, as duas inclusive, com `ate` até 31 dias depois de `de` (até 32 datas): data, se está armada, quantos itens, o primeiro horário. |
| `GET /api/grades/:data` | A grade da data, a prévia do arquivo de cada item, as exceções da data e se ela pode ser continuada: `{ "grade", "previa", "excecoes", "continuacao" }`. A `grade` leva a `versao` e os `trechos`. Na grade armada, `previa[].maisNovo` traz o episódio que a pasta escolheria agora, quando é outro que o congelado (veja [Episódio mais novo](#episódio-mais-novo-na-grade-armada)). Na grade continuada, a prévia é só a do trecho atual. `continuacao` é `{ "pode": true, "fechaOManual", "minimo", "terminouEm" }` ou `{ "pode": false, "motivo" }` (veja [Continuar a grade](#continuar-a-grade)). |
| `GET /api/grades/:data/plano` | O plano da grade da data: o horário previsto de cada item, as contingências, os conflitos e os problemas (vídeo que falta, input que não existe), antes de armar. A grade armada vem do que foi congelado; as outras, dos vídeos que as pastas têm agora. Na grade continuada, um plano por trecho, juntos na ordem: o intervalo entre dois trechos não é contingência. Sem grade: 404. |
| `POST /api/grades/:data/gerar` | Copia o modelo do dia da semana para a data; com grade já gravada, só com `{ "substituir": true }`. |
| `PUT /api/grades/:data` | Troca os itens (`itens`, `gravacoes` e, opcional, `versao`): o rascunho inteiro, ou, na grade armada, só o que ainda não começou. A grade armada que já terminou não se edita mais (409); a continuada só muda o trecho atual (veja [Editar e desfazer depois de continuar](#editar-e-desfazer-depois-de-continuar)). Com `versao` que já não é a da grade: 409 (veja [Edição ao mesmo tempo](#edição-ao-mesmo-tempo-versao)). |
| `POST /api/grades/:data/armar` | Escolhe os arquivos, congela a grade e a arma; devolve também os conflitos do plano. |
| `POST /api/grades/:data/desarmar` | Volta a grade a rascunho. A grade no ar (lá o caminho é "Assumir manual") ou que já começou não se desarma (409): o registro dela vem do que foi armado. |
| `POST /api/grades/:data/continuar` | Continua a grade armada de hoje que já terminou: acrescenta os itens e as gravações novos (`itens`, `gravacoes` e a `versao`, obrigatória) e abre um trecho novo, que vai ao ar com a Rede Minas até o primeiro item novo. Devolve a grade. Veja [Continuar a grade](#continuar-a-grade). |
| `POST /api/grades/:data/itens/:id/reescolher` | Escolhe de novo o episódio das pastas de um item da grade armada (a que já terminou, não: 409; um item de um trecho que já terminou, também não: 409). |
| `DELETE /api/grades/:data` | Apaga a grade (não armada). |
| `GET /api/no-ar` | O que está no ar agora, para a tela **No ar**: a fase do dia, a grade de hoje (na continuada, o trecho atual dela), o trecho de agora, o próximo item, o manual, o sinal das lives, se o vMix grava e os GCs no ar (veja [O que `GET /api/no-ar` diz](#o-que-get-apino-ar-diz)). Lê só a memória do serviço. |
| `POST /api/no-ar/assumir-manual` | O motor para de comandar o ar. |
| `POST /api/no-ar/retomar` | Volta ao automático, refazendo o ar pelo relógio. |
| `GET /api/vmix/inputs` | Os inputs do vMix (sem os `PO·`), para escolher o de uma live. vMix fora: 422. |
| `GET /api/vmix/fixos` | Os três inputs fixos da configuração (`redeMinas`, `contingencia`, `telaSeguranca`): como a configuração os escreve (`ref`), o número e o título que o vMix tem para cada um e, se o input não serve, o `problema`. Só lê o vMix; vMix fora: 422. |
| `GET /api/arquivos?pasta=` | (Exige `X-Playout: 1`, como todo `/api/arquivos*`.) O que o **Escolher…** mostra. Sem `pasta`, as pastas liberadas (`midia.pastas`). Com `pasta`, as subpastas (cada uma com o caminho inteiro) e os vídeos dela, o mais novo primeiro: caminho, nome, data, tamanho, `duracaoMs` (só a que já foi lida, senão `null`) e `maisNovo` (o que um item de pasta tocaria hoje); e `acima`, a pasta de cima (`null` numa raiz). Só dentro de `midia.pastas`: fora, 403; pasta que não existe, 404; pasta que o serviço não tem permissão de abrir, 403. |
| `GET /api/arquivos/duracao?caminho=` | (Exige `X-Playout: 1`.) A duração (`duracaoMs`) de um vídeo das pastas liberadas, lida pelo `ffprobe` (um por vez) e guardada na memória. Fora das pastas: 403; arquivo que não existe: 404; o que não é vídeo: 400; o arquivo que não dá para ler (sem permissão, não é arquivo) ou que o `ffprobe` não leu: 422. |
| `GET /api/arquivos/origem?tipo=&caminho=&data=` | (Exige `X-Playout: 1`.) O que uma origem tocaria na `data` (padrão hoje): `tipo` é `pasta` (o episódio mais novo dela) ou `arquivo`. Devolve `arquivo`, `duracaoMs`, `antigo` (mais de 7 dias) e `erro`: o que falha no disco ou no `ffprobe` vem em `erro`, não é erro da rota. Aceita qualquer caminho, como a prévia da grade. |
| `GET /api/registro` | As datas que têm registro (as grades armadas até hoje), da mais nova para a mais velha, no máximo 60. |
| `GET /api/registro/:data` | O registro do que foi ao ar na data, por item e GC, e os eventos; só da grade armada (senão, 404). Na grade continuada, o dia inteiro: os itens de todos os trechos, e o evento `continuar` de cada continuação. |
| `GET /api/registro/:data/csv` | O mesmo registro, para baixar em CSV. |
| `POST /api/conferencia` | Confere a grade de uma data (`{ "data": "2026-12-12" }`), armada ou não, e mostra o resultado, sem mandar aviso. |
| `GET /api/servicos` | O vMix e o NTV-GC respondem? E `avisos`, como a central de avisos respondeu por último: `{ ok, texto, motivo }`, com `ok` `null` desligada ou aguardando (sem pedido à central). Também `telegram: null`, fixo, só para as telas abertas antes da atualização (sai numa versão seguinte). |
| `GET /api/gcs` | Os GCs padrão do NTV-GC, para escolher o de um item. |

### Edição ao mesmo tempo (`versao`)

A grade de uma data e o modelo de um dia da semana carregam a `versao`: um número que muda a cada gravação (o `GET`
devolve a atual, e o `PUT` devolve a nova). A tela manda de volta a que leu, no corpo do `PUT`:

```
PUT /api/grades/2026-12-12
{ "itens": [ ... ], "gravacoes": [ ... ], "versao": 1765300000000 }
```

- Se a `versao` ainda é a da grade (ou do modelo), a mudança é gravada.
- Se outra pessoa gravou no meio, a resposta é **409** com `outra pessoa mudou a grade de sábado 12/12; recarregue a
  tela e refaça a mudança` (no modelo, `outra pessoa mudou o modelo de sábado; ...`), e **nada é gravado**: a mudança de
  quem gravou primeiro nunca é desfeita em silêncio.
- **Sem `versao`, o `PUT` não confere nada** (é o caso do `curl` e dos testes): grava por cima do que houver (as demais
  regras, como a da grade armada, seguem valendo).
- No modelo, a `versao` de um dia sem modelo é `null`; mande `"versao": null` para dizer "o dia não tinha modelo
  quando li". Na grade, `null` é erro (400): a grade que se edita sempre tem versão.

### Episódio mais novo na grade armada

Os itens de **pasta** da grade armada tocam o episódio escolhido ao armar (o congelado), mesmo que um episódio mais novo
chegue à pasta depois. No `GET /api/grades/:data`, `previa[].maisNovo` (e, nas lives, `previa[].reserva.maisNovo`) traz
o episódio que a pasta escolheria **agora**, quando ele é outro que o congelado (outro caminho, outra data de
modificação ou outro tamanho); fica `null` se é o mesmo, se a pasta não pôde ser lida (inclusive quando um vídeo dela
não pôde ser lido: a conferência da grade então avisa, em observação, que não deu para ver se há episódio mais novo) e
em toda grade que não está armada. Para trocar, use `POST /api/grades/:data/itens/:id/reescolher` (na tela, **Trocar para
este**).

### Cortes do item gravado

Um item **gravado** (no modelo e na grade de uma data) pode tirar o começo e o fim do vídeo sem editar o arquivo, com o
campo `cortes`, em milissegundos inteiros, maiores ou iguais a zero:

```
{ "id": "jornal", "nome": "Jornal", "tipo": "gravado", "inicio": { "tipo": "fixo", "horario": "10:00" },
  "origem": { "tipo": "pasta", "caminho": "D:\\Programas\\Jornal" },
  "cortes": { "inicioMs": 10000, "fimMs": 5000 } }
```

- `inicioMs` é quanto pular no começo do vídeo; `fimMs`, quanto cortar no fim. O vídeo entra no ar já em `inicioMs`, e o
  item dura `duração do arquivo − inicioMs − fimMs`: os horários do plano, o "em seguida", os GCs contados do fim e o fim
  da grade usam essa duração.
- O corte é do **item**, não do arquivo: num item de pasta, vale para o episódio da semana, qualquer que seja.
- Os dois campos são obrigatórios dentro de `cortes`, e nada mais é aceito nele (`itens[0].cortes.fimMs: deve ser um
  número inteiro maior ou igual a zero, não -1`). **Sem cortes**, o item não tem o campo: os dois `0` (ou o campo
  ausente) somem do que se grava e do que se lê. Só o gravado tem cortes: na live, `cortes` é campo desconhecido.
- **Cortes que não deixam nada do vídeo** (`inicioMs + fimMs` maior ou igual à duração do arquivo): o plano mostra no
  item `os cortes somam 30:00 e o vídeo "ep-1.mp4" tem 30:00: não sobra nada para o ar` (as durações em `mm:ss`, ou
  `h:mm:ss` de 1 h em diante), e o item não ocupa tempo no plano. Armar a grade, ou mudar a grade armada para isso
  (`PUT`, reescolher um episódio mais curto), responde **400** com uma linha por item, o nome dele antes do mesmo
  texto (como as outras recusas do armar): `"Jornal": os cortes somam 30:00 e o vídeo "ep-1.mp4" tem 30:00: não sobra
  nada para o ar`; e nada muda. Sem a duração (o `ffprobe` não leu o vídeo), o plano só diz isso, como sem cortes.
- Na grade armada, mudar os cortes de um item que **ainda não começou** fica com o episódio congelado (sem disco nem
  `ffprobe`) e vale no ar. Mudar os cortes do item que **já começou** é recusado (409), como qualquer mudança nele.

### Item Rede Minas

Um terceiro tipo de item (`"tipo": "rede"`, no modelo e na grade de uma data), ao lado do gravado e do ao vivo, põe a
**Rede Minas** no ar no início dele e a deixa no ar até o horário do **próximo item FIXO**. Serve para o dia de
programação partida: um programa às 8h, a Rede Minas das 9h às 14h e o resto da programação só às 14h. Sem o item, o
buraco das 9h às 14h seria contingência (R3 do [desenho](../docs/superpowers/specs/2026-11-25-playout-vmix-design.md)).
O desenho do item está em
[`2026-12-16-cortar-para-rede-design.md`](../docs/superpowers/specs/2026-12-16-cortar-para-rede-design.md).

```
{ "id": "rede-manha", "nome": "Rede Minas", "tipo": "rede", "inicio": { "tipo": "fixo", "horario": "09:00" } }
```

- **Os campos** são só os comuns: `id`, `nome`, `tipo`, `inicio` (fixo ou em seguida, como nos outros itens) e
  `transicao` (padrão `corte`: no meio da grade, a Rede Minas entra com a transição do item; como **último** item, ele
  não tem trecho próprio, e a Rede Minas que fecha a grade entra sempre com corte, qualquer que seja a transição).
  `gravar` e `gcs` podem faltar, e a API devolve `gravar: false` e `gcs: []`. `origem`, `cortes`, `input`, `limite` e
  `reserva` são campos desconhecidos (`itens[0].origem:
  campo desconhecido (os aceitos aqui são: id, nome, tipo, inicio, transicao, gravar, gcs, congelado)`). O item não tem
  arquivo, input nem reserva.
- **Sem gravar nem GCs.** `gravar: true` é recusado (400) com `itens[0].gravar: o item Rede Minas não grava (use false
  ou tire o campo)`, e `gcs` com algum GC, com `itens[0].gcs: o item Rede Minas não tem GCs (use [] ou tire o campo)`.
  As gravações soltas (`gravacoes`) valem na hora em que estão marcadas, com o item Rede Minas no ar ou não.
- **O item seguinte precisa ser FIXO.** Um item em seguida depois do item Rede Minas é um problema da validação
  (`redeSemFixoDepois`), recusado com 400 no `PUT` do modelo e da grade, no armar e na continuação. O texto leva o `id`
  do item **Rede Minas**, não o do seguinte:

  ```
  item "rede-manha": o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)
  ```

- **O último item acaba a grade.** Sem item FIXO depois, o item Rede Minas não ocupa tempo: a grade acaba no início
  dele, e a Rede Minas segue no ar, como depois de qualquer último item. Serve para "volta para a rede às 9h" no fim do
  dia (a sobra antes das 9h é contingência, R3) e para apagar o resto do dia com a Rede Minas já no ar: o motor aceita
  a edição da grade armada que tira os itens depois dela, e a grade acaba ali (`fimDaGrade`, a fase `encerrada` e o
  resumo de "fim da grade" vêm do início do item). Numa grade que já nasce com a Rede Minas por último, o resumo sai no
  início dela. Se a edição acaba a grade **depois** desse início (o operador apaga o resto do dia às 9h10, com a Rede
  Minas no ar desde as 9h), o resumo sai no **ciclo seguinte à edição** (uns 250 ms depois): o motor que já vinha
  ticando dá mais um tick antes de encerrar, mesmo com o fim no passado.
- **No meio da grade, a grade segue.** A fase é `noAr`, o vigia continua vigiando o vMix, o próximo item é pré-carregado
  2 min antes como sempre, e o "fim da grade" só vem com o último item. O trecho em rede não vira contingência.
- **O que está no ar.** Durante o item, `GET /api/no-ar` diz em `noAr` `Rede Minas no ar até 14h00 (Programa)`: a hora
  do fim do item e o nome do item seguinte. A Rede Minas de antes do primeiro item e de depois do último segue
  `Rede Minas no ar`. O trecho de agora (`atual`) é de fonte `redeMinas`, com o `itemId` e o nome do item, e o item tem
  a linha dele na `lista` e no registro (`GET /api/registro/:data`), com o previsto e o real (início e fim), como os
  outros.
- **Se a Rede Minas não entra** (o vMix não a põe no ar), o executor tenta a tela de segurança, como em qualquer
  Rede Minas: o aviso é `10h47 — Rede Minas falhou → tela de segurança no ar`.
- **Armar.** O congelado do item é `{ "tipo": "rede" }`: não há o que escolher, e o armar não lê o disco, não roda o
  `ffprobe` nem lê o vMix por ele (o vMix só é lido se a grade tem uma live). O reescolher não vale para ele (400, `o
  item não vem de uma pasta`), e mudar o item na grade armada segue a regra de todo item: o que ainda não começou
  muda, e o que já começou é recusado (409).
- **Plano e conferência.** O plano põe o item do início ao próximo FIXO, com `desfecho: 'ok'`, `arquivo: null` e
  `reserva: null`. A conferência não acha nada a conferir nele (não tem arquivo nem input próprio). Um item Rede Minas
  que não cabe antes do próximo FIXO (o início dele é igual ou depois do FIXO) é `pulado`, como os outros.

### Continuar a grade

A grade armada de hoje que **já terminou** pode seguir no mesmo dia: o operador acrescenta programas depois do último, e
eles vão ao ar nos horários deles. Continua sendo uma grade por data, e um registro só, com tudo. Mas a grade passa a ter
**trechos**: cada continuação abre um trecho novo, que começa no primeiro item novo. Em `grade.trechos` ficam eles, do
mais antigo ao atual, cada um com `primeiroItemId` e `abertoEm`; `[]` é a grade inteira como um trecho só. O motor e o
runtime só veem o **trecho atual**: para eles é uma grade comum, com a Rede Minas no ar até o primeiro item dele. (O
trecho da grade não é o "trecho de agora" do campo `atual` de [`GET /api/no-ar`](#o-que-get-apino-ar-diz).)

```
POST /api/grades/2026-12-11/continuar
{ "itens": [ ... ], "gravacoes": [ ... ], "versao": 1765300000000 }
```

- **O corpo** é o do `PUT`, só com os itens e as gravações **novos**. A `versao` é obrigatória (a que veio com a grade).
  Responde 200 com a grade: os itens e as gravações acrescentados, os `trechos` e a `versao` nova.
- **Quando:** só a grade **armada de hoje**, e só depois que o trecho atual **terminou**: todas as janelas dele fecharam
  (pela linha do tempo, com os fatos), ou o runtime o encerrou. O `continuacao` de `GET /api/grades/:data` diz se pode,
  com o mesmo texto da recusa; quando pode, diz também quando a grade terminou (`terminouEm`: o fim do trecho atual pela
  linha do tempo com os fatos, que a tela mostra como `terminou às 15h02`).
- **Os itens novos:** pelo menos um. O **primeiro tem horário fixo** e começa **depois de agora e não antes do
  `minimo`** (o maior entre agora e o fim do que foi ao ar): é ele que mantém a Rede Minas no ar até lá, e não a
  contingência. Os ids não podem repetir os da grade. Passam pelo `validarGrade` do trecho novo e são congelados como no
  armar: episódios fixados, e o vMix lido se há live.
- **As gravações novas** têm de ser do futuro. O motor do trecho novo recebe as ações de gravação marcadas **a partir do
  instante em que o trecho foi aberto**, inclusive as que já estavam na grade (um `parar` das 18h00 que já estava lá vale
  para ele). As de antes ficam com os trechos que terminaram: um `iniciar` da manhã sem `parar` não liga a gravação da
  tarde.
- **Começa no automático**, mesmo que o anterior tenha terminado em manual, e manda o **seu** resumo no fim (`16h40 —
  fim da grade de 11/12: 2 itens, 2 ok, 0 com ocorrência`), contando só os itens dele. A Rede Minas fica no ar entre os
  dois trechos, e esse intervalo **não é contingência** (nem no plano).
- **O registro** (`GET /api/registro/:data`) segue um só, com os itens de todos os trechos. Cada continuação grava um
  evento `continuar`: `16h20 — grade de 11/12 continuada: 2 itens a partir das 16h00`.

**O trecho anterior ainda fechando.** O motor de um trecho só fecha com a Rede Minas confirmada no ar, nenhum GC contado
no ar e a gravação parada, ou 30 min depois do fim dele (`PRAZO_PARA_FECHAR_A_GRADE_MS`). Nesse meio tempo a grade já
aparece como terminada, mas o motor antigo está vivo: a Rede Minas ainda sem confirmação, um GC que não saiu, a gravação
que não parou, ou o **manual** (nele o motor não manda comando nenhum: o que faltava para fechar não se resolve sozinho, e
ele só fecha pelo prazo). Uma continuação passada a ele poria a contingência no buraco até o item novo. Por isso:

- **fora do manual**, continuar é recusado (409) até o motor fechar, com o horário-limite (o fim mais 30 min);
- **no manual**, continuar **fecha o motor antigo na hora** (o operador cuida do ar), e o trecho novo nasce dele
  (`continuacao.fechaOManual`). Uma continuação recusada nunca o fecha.

**As recusas**, na ordem em que a rota as confere (o texto vem do código; `sexta 11/12`, as horas e os nomes variam):

| Resposta | Quando | Texto |
| --- | --- | --- |
| 400 | Sem `versao` (ou `null`). | `versao: obrigatório (o número que veio com a grade)` |
| 404 | A data não tem grade. | `não há grade de sexta 11/12` |
| 409 | A grade não está armada. | `a grade de sexta 11/12 não está armada` |
| 409 | Não é a grade de hoje. | `só a grade de hoje pode ser continuada` |
| 409 | Outra pessoa mudou a grade (`versao`). | `outra pessoa mudou a grade de sexta 11/12; recarregue a tela e refaça a mudança` |
| 409 | O trecho atual ainda está no ar ou por começar. | `a grade de sexta 11/12 ainda não terminou; edite os itens que não começaram` |
| 409 | O motor do trecho ainda fecha, fora do manual. | `a grade de sexta 11/12 ainda está fechando (a Rede Minas no ar, os GCs fora e a gravação parada); tente de novo até 15h32, ou assuma o manual para fechar agora` |
| 400 | Nenhum item novo. | `mande pelo menos um item novo para continuar a grade` |
| 400 | Um id novo é de um item da grade. | `o item "Jornal" tem um id que a grade já usa` |
| 400 | O primeiro item novo não tem horário fixo. | `o primeiro item novo ("Jornal") precisa de horário fixo` |
| 400 | O `validarGrade` ou o `problemasDosItens` acha problema nos itens novos. | Os problemas, um por linha. |
| 409 | O primeiro item novo está no passado, ou antes do fim do que foi ao ar. | `o primeiro item novo ("Jornal") começa às 15h40; ele precisa começar depois das 15h50` |
| 409 | Uma gravação nova já passou. | `a gravação das 15h40 já passou` |
| 422 | Um arquivo novo não congela. | Uma linha por item, `"Jornal": <motivo>`. |
| 422 | O vMix não responde, com live nos itens novos. | `vMix não respondeu (...); as lives precisam do vMix para achar o input` |
| 500 | O evento `continuar` não gravou. | `a grade foi continuada, mas isso não foi gravado: se o serviço reiniciar antes do primeiro item novo, ela pode voltar ao manual` |

No 500 a continuação vale (no banco e no ar); o que falta é o evento, que é o que diz, depois de um reinício, que o
trecho novo começa no automático (veja [Depois de um reinício](#depois-de-um-reinício)).

#### Editar e desfazer depois de continuar

Depois de continuar, e até o primeiro item novo começar, a edição de sempre (`PUT /api/grades/:data`, com a lista
inteira) vale para os itens novos. O que é dos trechos que **terminaram** fica como está:

- os itens deles vêm iguais e na mesma ordem, no começo da lista, e as gravações marcadas antes de o trecho atual abrir
  também. Senão, 409, uma linha por item e por horário: `o item "Jornal" é de uma parte da grade que já terminou` e `a
  gravação das 10h00 é de uma parte da grade que já terminou`. Reescolher o episódio de um item deles também é 409 (o
  mesmo texto do item);
- **tirar o primeiro item novo** faz o seguinte virar o primeiro do trecho, e ele também precisa de horário fixo (400:
  `item "c": o primeiro item da grade precisa ter horário fixo (não pode ser "emSeguida")`, com o id do item);
- **tirar todos os itens novos desfaz a continuação:** o trecho sai de `trechos`, a grade volta a "terminou" (e pode ser
  continuada de novo), e as gravações do trecho desfeito saem com ele, mesmo que a tela as mande. O trecho anterior volta
  como estava antes da continuação, com o manual dele e o resumo que já saiu: se o serviço reiniciar até 30 min depois
  do fim dele, o motor dele nasce de novo como nasceria sem a continuação (no manual, se ele terminou no manual), sem
  cortar o ar nem mandar o resumo outra vez. Grava o evento `continuar` com a chave `continuar:desfeita`: `16h05 —
  continuação da grade de 11/12 desfeita`. Como o da continuação, esse evento é o que vale depois de um reinício: se ele
  não grava, 500 (`a continuação foi desfeita, mas isso não foi gravado: se o serviço reiniciar logo, a grade pode voltar
  ao automático`), e o desfazer vale do mesmo jeito;
- desfazer só antes de o primeiro item novo começar **e** antes do preparo dele (10 min antes). Depois, 409: `a grade de
  sexta 11/12 já terminou e não pode mais ser editada` (o trecho acabou), `"Jornal" já começou e não pode mudar` (o
  primeiro item já começou) ou `a continuação já está no preparo; para ela não ir ao ar, use Assumir manual` (o motor do
  trecho novo já nasceu). Tirar só alguns itens novos no preparo é a edição de sempre, feita no motor em andamento.

**Desarmar** continua recusado depois que a grade começou: a saída de uma continuação feita por engano é tirar os itens
novos antes de começarem.

#### Depois de um reinício

O serviço guarda os `trechos` no banco e carrega só o trecho atual: o motor nasce dele (no preparo do primeiro item, ou
no meio dele, como numa grade comum), nunca refaz a manhã. Os eventos `continuar` da data, na ordem em que foram
gravados, formam uma pilha: a continuação entra, o desfazer (a chave `continuar:desfeita`) tira a última. A continuação
que ficou no topo é o que diz que o trecho atual começa no **automático**: um `manual` de antes dela não volta (um
`manual` ou `retomar` depois dela vale). E o resumo do fim da grade que saiu antes dela não conta como já emitido: o
trecho atual manda o dele. Com a pilha vazia (nenhuma continuação, ou todas desfeitas), é como numa grade sem trechos:
o último `manual`/`retomar` decide, e o resumo que já saiu não sai de novo.

#### Encerramento por trecho

O runtime guarda, de cada data, **qual trecho** encerrou, e não só que a data encerrou. Um trecho que encerrou (o motor
fechou, ou a grade dele não pôde ser usada) não volta a ter motor até o serviço reiniciar, nem com a grade editada. O
trecho novo da mesma data tem. A tela **No ar**, a conferência (`POST /api/conferencia`) e a prévia olham só o trecho
atual: o arquivo de um item de um trecho que terminou e saiu da pasta não é problema nem aviso.

### O que `GET /api/no-ar` diz

É a rota que a tela **No ar** consulta a cada 0,5 s, por isso ela lê **só a memória** do serviço: nada de banco, disco,
`ffprobe` nem rede. Campos:

| Campo | O que é |
| --- | --- |
| `agora` | O relógio do serviço, em milissegundos desde a época (as telas mostram tudo em horário de Brasília). |
| `fase` | `semGrade` (nem motor, nem grade armada hoje), `antes` (a grade de hoje ainda não está no preparo), `preparo` (do preparo, 10 min antes do primeiro item, até ele), `noAr`, ou `encerrada`. Na grade continuada, a fase é a do **trecho atual**: continuar a grade volta a data de `encerrada` para `antes` (ou `preparo`, se o primeiro item novo começa em menos de 10 min). |
| `data`, `inicioDaGrade`, `fimDaGrade` | A data da grade de hoje e o início e o fim dela (na continuada, os do trecho atual); `null` em `semGrade`. |
| `lista` | A grade de hoje: cada item (com o `desfecho` e o texto do `conflito` do plano) e a contingência entre itens, em ordem. Com a grade em andamento, é o que o motor fez de fato; sem ela, o plano previsto. Na continuada, só o trecho atual: o dia inteiro está no **Registro** e no **Fim de semana**. |
| `atual`, `proximo`, `noAr` | O trecho de agora (item, fonte, início e fim), o próximo item e o texto do aviso (`Missa no ar`, `contingência no ar até 11h05 ...`). |
| `manual`, `manualDesde` | Se o operador assumiu o manual e desde quando (nesta execução do serviço); `null` fora do manual, e também no manual que veio de antes de um reinício. |
| `sinais` | Para cada input de live (SRT ou SDI) da grade em andamento, o último sinal observado (`true`, `false`, ou `null` se ainda não foi observado); vazio sem grade em andamento. |
| `gravando` | Se o vMix está gravando, pela última leitura que o serviço fez dele (só com a grade em andamento). Ela vale **15 s**; passado isso, ou sem grade em andamento, é `null`: não se sabe. A rota não pergunta nada ao vMix. |
| `gcsNoAr` | Os GCs que o motor conta como no ar e até quando (`ate`, ou `null` se estão saindo). |
| `vmix` | O vigia do vMix (veja [Reabrir o vMix](#reabrir-o-vmix)), só da memória: `null` sem `vmix.reabrir`, sem grade em andamento ou no manual; senão `{ situacao, desde, tentativas }`. `situacao` é `ok`, `semResposta` (o vMix calou), `esperandoLogin`, `abrindo` (o vMix está abrindo), `reabrindo` (a tarefa foi disparada) ou `naoReabriu` (duas tentativas falharam, e segue tentando a cada 2 min). `desde` é o começo da falta (a última resposta do vMix; em `ok`, só indica quando a última falta fechou, e `0` é nenhuma) e `tentativas`, quantas reaberturas a falta já pediu. |
