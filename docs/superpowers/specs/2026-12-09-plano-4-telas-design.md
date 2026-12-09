# Desenho: Plano 4 — as telas do NTV Playout

Data: 2026-12-09. Parte da spec `2026-11-25-playout-vmix-design.md` (§8 Telas, §9 Arquitetura). Referência visual
aprovada pelo usuário: o protótipo `2026-12-09-plano-4-telas-prototipo.html` (abre direto no navegador; dados de
mentira; o simulador do canto é só do protótipo e **não** entra no produto).

## 1. Intenção e porquê

O motor, os adaptadores e a API (Planos 1 a 3) já armam e executam a grade, mas só por chamadas HTTP. O operador
precisa de telas para:

- montar a **grade modelo** da semana;
- preparar o **fim de semana**: gerar as grades das datas, ver os episódios escolhidos e os conflitos, conferir e armar;
- acompanhar **o que está no ar** e, se preciso, assumir à mão;
- consultar o **registro** do que foi ao ar.

As telas são abertas no navegador de qualquer computador da rede interna, não só na máquina do vMix.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- As seis telas do §8: No ar, Grade modelo, Fim de semana, Registro, Contingência, Configurações, como no protótipo.
- Escolher pasta ou arquivo de vídeo **navegando pelas pastas da máquina do vMix**, pela tela.
- Mostrar, antes de armar, o que vai acontecer: horário previsto de cada item, vídeo escolhido, contingência entre
  itens, conflitos (§6.3 R4/R5) e problemas (arquivo que falta, input que não existe).

**Não-objetivos (Plano 4)**
- Editar a configuração pela tela (decisão do usuário: só mostra).
- Gerenciar as peças da contingência (é um input do preset do vMix; a tela só explica e mostra o estado).
- Login, acesso pela internet, celular (spec §2).
- Instalador, reabrir o vMix, saída externa depois de reabrir (Plano 5).

**Anti-objetivos**
- A tela mandar no vMix por fora do motor. Os únicos comandos que mexem no ar são **Assumir manual** e **Retomar**,
  pela API que já existe.
- A tela "No ar" travar ou pesar a máquina do vMix: a consulta de 500 ms precisa ser barata (sem disco, sem ffprobe,
  sem rede externa).
- Expor segredos (token do Telegram) ou pastas fora das liberadas.

## 3. Restrições

- Stack e visual do NTV-GC (`ntv-gc/ntv-gc-web`): React 19, Vite, Tailwind 3 com as mesmas variáveis de cor
  (azul `--primary`, laranja `--accent`, vermelho `--onair`), componentes no estilo Radix/shadcn (`Button`, `Dialog`,
  `Input`, `Label`), TanStack Query, axios, react-router. Cabeçalho azul com abas, conteúdo com `max-w-6xl`.
- Processo único: a API Nest serve a web pronta (como o `ServeStaticModule` do NTV-GC) na porta 3200, prefixo `/api`.
- Toda chamada que não é GET manda `Content-Type: application/json`, mesmo sem corpo: a API responde 415 sem ele.
- Horário de Brasília (−03:00 fixo) em tudo que a tela mostra; a API já trabalha assim.
- Textos em português, no tom do resto do sistema (curtos, dizendo o que aconteceu e o que o sistema fez).

## 4. Abordagens consideradas

1. **Projeto `web/` com o stack do NTV-GC, servido pela API** (escolhida). Igual ao que a equipe já conhece; a
   spec §9 já previa isso.
2. Páginas geradas pelo servidor (Nest + templates). Menos peças, mas foge do NTV-GC e fica ruim para a tela "No ar"
   que atualiza sozinha.
3. Aproveitar o HTML do protótipo. Depende de internet para carregar React/Tailwind/Babel no navegador e não tem
   testes; serve só como referência.

O usuário deixou o "como" comigo ("pode ser" o visual do NTV-GC); a escolha é minha.

## 5. O que o usuário decidiu

- Configurações: **só mostram** nesta versão.
- Visual: **o do NTV-GC**.
- Tela "No ar": **consulta a API a cada 500 ms**.
- Escolher pasta/arquivo: **navegando pelas pastas da máquina do vMix**, presas a pastas-raiz configuradas
  (`midia.pastas`); o campo de texto continua editável para quem quiser colar o caminho.
- O protótipo, como está, é o desenho das telas ("assim ficou legal").

## 6. As telas

Abas no cabeçalho: **No ar · Grade modelo · Fim de semana · Registro · Contingência · Configurações**. Abre em "No ar".
A aba fica no endereço (`/no-ar`, `/modelo`, `/fim-de-semana`, `/registro`, `/contingencia`, `/configuracoes`).

### 6.1 No ar (consulta a cada 500 ms)

- Relógio grande (hora do serviço, não do navegador), dia da semana e data; estado de vMix, NTV-GC e Telegram
  (verde/vermelho, atualizado a cada 5 s).
- Com grade em andamento:
  - cartão "NO AR": o que está no ar (o texto do `descreverNoAr` e o trecho atual: item, contingência, reserva, Rede
    Minas), horário de início e fim, **tempo restante**, barra de progresso, **● REC** se o vMix está gravando,
    **GC no ar** (qual e até quando);
  - "Próximo": nome, horário e quanto falta;
  - "Sinais das lives": cada input SRT da grade, com ou sem sinal;
  - **Assumir manual** (vermelho) / **Retomar**, os dois com confirmação; em manual, faixa laranja "Automação parada —
    operação manual desde HH:MM:SS" e o cartão esmaecido com "Pelo relógio, agora seria:";
  - "Grade de hoje": a lista do dia com horários, contingências entre itens, o item no ar destacado, os que já
    passaram esmaecidos, conflitos e itens que serão pulados marcados.
- Grade de hoje armada, mas fora da execução (antes do preparo, 10 min antes do primeiro item, ou depois do último):
  o mesmo cartão com "NO AR: Rede Minas" e "a grade começa às HH:MM" (nos 10 min do preparo: "preparando: primeiro item
  às HH:MM") ou "grade encerrada às HH:MM", e a "Grade de hoje" pelo plano previsto. Depois do fim, a lista fica toda
  esmaecida, com o link "o que foi ao ar de fato está no Registro" (decisão minha: o plano, não o que aconteceu, para
  não ler o banco a cada 500 ms).
- Sem grade de hoje (ou não armada e sem nada no ar): "Sem grade em andamento" e as próximas datas com modelo, cada uma com o primeiro horário e o
  estado (armada / gerada, não armada / não gerada) e o link para abri-la em "Fim de semana".
- Grade de hoje que existe mas não está armada: faixa âmbar "A grade de hoje não está armada: o playout não mexe no
  vMix", com link.

### 6.2 Grade modelo

- Um botão por dia da semana (Dom a Sáb) com a quantidade de itens; abre no próximo sábado ou no dia com itens.
- Texto fixo: mudar o modelo vale para as grades geradas depois; as já geradas não mudam.
- Lista dos itens na ordem: FIXO com horário ou EM SEGUIDA com "≈ HH:MM" (o horário previsto com os episódios que
  estão hoje nas pastas), nome, tipo, transição, pasta/arquivo ou input/limite/reserva, "hoje seria: <arquivo> · duração
  · data", GCs (`+00:00:05 GC "Programa C" por 8 s`), selos (pasta sem vídeos, mais de 7 dias, conflito, gravar).
  Contingência entre itens aparece numa linha cinza com a duração.
- Ações por item: subir, descer, editar, tirar (com confirmação). "+ Item" no fim.
- Cada ação **salva o modelo do dia inteiro na hora** (`PUT /api/modelos/:dia`); se a API recusar (primeiro item não
  fixo, fixos fora de ordem...), a mudança não fica e a mensagem da API aparece.
- "Gravações soltas": linhas com horário e iniciar/parar, salvas no mesmo `PUT`.

**Diálogo do item** (o mesmo no modelo e na grade de uma data): nome; tipo (vídeo gravado / live SRT); início (horário
fixo / em seguida); transição (corte, fade com duração, stinger 1 a 4); para o gravado, a origem (pasta do programa ou
arquivo fixo) com o campo de caminho e **Escolher…**, e a prévia "hoje entraria: …"; para a live, o input SRT (lista
dos inputs SRT do vMix), o horário limite e a reserva (sem reserva / pasta / arquivo, com **Escolher…**); "gravar este
item"; GCs (GC do NTV-GC, inativos desabilitados; depois do início / antes do fim; deslocamento HH:MM:SS; duração em s).
Erros de preenchimento aparecem no próprio diálogo, que não fecha.

**Escolher pasta/arquivo**: começa na pasta do caminho atual (ou nas pastas liberadas); mostra o caminho; "↑ .." sobe
(acima de uma raiz, volta à lista de raízes); mostra as subpastas e os vídeos com data, tamanho e **duração** (o
usuário precisa dela para ver se o vídeo cabe no horário). A lista aparece na hora com nome, data e tamanho, e a
duração de cada vídeo vai aparecendo em seguida, lida um vídeo por vez pelo ffprobe e guardada no cache de durações
(§7.2): reabrir a mesma pasta já vem com todas. No modo pasta, o vídeo mais recente leva o selo "o playout escolhe este" e o botão é "Usar esta
pasta"; no modo arquivo, clicar no vídeo escolhe.

### 6.3 Fim de semana

- À esquerda, as próximas datas (de hoje a 14 dias) cujo dia da semana tem modelo ou que já têm grade, com o estado
  (armada / não armada / não gerada). As que passaram ficam no Registro.
- À direita, a data escolhida:
  - sem grade: "Gerar do modelo de <dia>";
  - cabeçalho com o estado ("armada em 09/12 11:20" / "não armada: o playout não vai agir neste dia") e os botões
    **Conferir**, **Armar** (não armada), **Desarmar** (armada; desabilitado a partir do preparo, como a API já
    recusa, com a dica "use Assumir manual"), **Gerar de novo do modelo** (não armada; confirmação: as exceções se perdem);
  - resultado da última conferência pedida pela tela (guardado só no navegador, por data): "Conferência: OK" ou "N problema(s)", os problemas em vermelho e
    as observações em âmbar, com a hora em que rodou;
  - a lista dos itens como no modelo, com o horário previsto `HH:MM–HH:MM` e "vai entrar <arquivo>" (ou o selo
    "congelado" na grade armada), selos de problema, de conflito, de "alterado/incluído só nesta data", e
    "Tirados só nesta data: …";
  - na grade armada, se a pasta tem episódio mais novo que o congelado: "Chegou episódio mais novo: <arquivo> (data)
    [Trocar para este]" (`POST …/itens/:id/reescolher`);
  - itens que já foram ao ar (grade de hoje, em andamento) ficam esmaecidos e sem ações;
  - subir/descer, editar e tirar, como no modelo (o protótipo não tinha subir/descer aqui; sem eles, um item incluído
    só iria para o fim da lista), e as gravações soltas da data, como no modelo;
  - "+ Incluir item nesta data". Texto fixo: mudanças aqui são exceções só desta data; numa grade armada, só os itens
    que ainda não foram ao ar.
- **Armar** recusado mostra a lista de problemas que a API devolveu; armado com conflitos mostra os conflitos.
- **Conferir** chama `POST /api/conferencia`; a conferência pedida pela tela não manda Telegram (já é assim na API).

### 6.4 Registro

Escolher a data (as que têm registro, da mais nova para a mais velha); três tabelas: o que foi ao ar (item, previsto,
real, resultado com cor), GCs (item, GC, previsto, real, resultado) e eventos/avisos (hora, tipo, texto); **Baixar
CSV** (`GET /api/registro/:data/csv`).

### 6.5 Contingência

Só explica (texto do protótipo: o que é, quando entra, a camada da tela de segurança) e mostra se os inputs fixos
(contingência, tela de segurança, Rede Minas) existem agora no vMix, com o número de cada um.

### 6.6 Configurações

Só leitura, em cartões (vMix, NTV-GC, avisos, vídeos, conferência, tempos, serviço), com a frase "Para mudar, edite o
`playout.config.json` e reinicie o serviço". O token do Telegram nunca aparece ("configurado").

## 7. O que muda na API

1. **Pastas para escolher vídeos.** Configuração nova `midia.pastas` (lista de caminhos; padrão: lista vazia, e aí o
   Escolher… diz que não há pastas liberadas e o campo de texto continua valendo). Rota nova
   `GET /api/arquivos?pasta=<caminho>`: sem `pasta`, as raízes; com `pasta`, subpastas e vídeos (extensões de
   `EXTENSOES_DE_VIDEO`) com data de modificação, tamanho e a duração quando ela já está no cache. Uma segunda rota dá a
   duração de um vídeo (lendo pelo ffprobe e guardando no cache, um pedido por vez), para a tela completar a lista.
   Caminho fora das raízes (depois de normalizar `..`, barras e
   maiúsculas) é recusado com 403; pasta que não existe, 404.
2. **Plano previsto de uma grade e de um modelo.** O horário previsto de cada item, a contingência entre itens, os
   conflitos (os textos de `textoDoConflito`) e os problemas, pelo motor (`planoNominal` + conflitos), para:
   - a grade de uma data (armada: pelo congelado; não armada: pelo que a prévia escolhe, com a duração lida pelo
     ffprobe);
   - o modelo de um dia, como se fosse a próxima data desse dia.
   Item cujo vídeo não abre entra no plano como pulado (duração zero), como aconteceria no ar. As durações lidas ficam em
   cache por caminho + data de modificação + tamanho, para a tela não rodar o ffprobe a cada abertura.
3. **Prévia da grade armada com o episódio mais novo.** Para item de pasta numa grade armada, a prévia diz também qual
   é o mais novo da pasta agora, se for diferente do congelado.
4. **"No ar" mais completo**, sem custo extra por consulta. Fora da janela do motor (o runtime só tem motor do preparo
   ao fim da grade), a rota responde pela grade armada de hoje, com o plano previsto guardado em memória (refeito ao
   armar, desarmar, editar, reescolher e na virada do dia), para a consulta de 500 ms nunca ler o banco nem o disco.
   Dentro da janela: a lista do dia (os trechos da linha do tempo com nome,
   fonte, início, fim e se o item será pulado), **gravando** (do último estado do vMix que o runtime já leu) e os **GCs
   no ar** (do executor, que já os acompanha), com o nome do GC e até quando.
5. **Pendências do Plano 3 que entram aqui:**
   - `/api/servicos` guarda a resposta do Telegram (`getMe`) por um tempo em vez de chamar a cada pedido;
   - `/api/configuracao` passa a montar a resposta pelo que pode ser mostrado (lista do que mostrar), não tirando os
     segredos de uma cópia;
   - o CSV do registro protege células que começam com `=`, `+`, `-` ou `@` (contra fórmula no Excel);
   - o cliente web manda `Content-Type: application/json` em toda chamada que não é GET.
6. **Servir a web.** A API serve os arquivos prontos da web (rotas que não são `/api` caem no `index.html`, para o
   endereço de cada aba funcionar ao recarregar).

7. **Duas pessoas editando ao mesmo tempo.** O `PUT` do dia inteiro (modelo e grade) leva a versão que a tela leu; se
   outra pessoa salvou no meio, a API recusa com 409 e a tela diz "outra pessoa mudou esta grade; recarregue" (decisão
   minha: sem isso, salvar um modelo velho desfaz em silêncio a mudança do outro, até numa grade armada).
8. **Rotas de apoio da tela:** a prévia "hoje entraria" de uma origem ainda não salva, a lista das datas que têm
   registro e os números dos inputs fixos para a tela Contingência.

## 8. Testes

- API: como até aqui (Jest, TDD), para cada rota nova ou mudada, inclusive a recusa de pasta fora das raízes e de
  caminho com `..`.
- Web: Vitest + Testing Library para o que tem regra (formatar horário e tempo restante, montar o texto dos selos,
  chamadas com `Content-Type`, o diálogo do item validando e mandando o corpo certo, o Escolher… navegando), com a API
  falsa. Sem testes de pixel.
- Ensaio manual pelo `ENSAIO.md` ganha um roteiro curto das telas.

## 9. Deixado ao construtor

- Nomes exatos das rotas e dos campos novos, e se o plano previsto vem junto de `GET /api/grades/:data` ou numa rota
  própria.
- Quanto tempo o `getMe` fica guardado e o tamanho do cache de durações.
- Componentes: copiar os do NTV-GC (`button`, `dialog`, `input`, `label`) e criar os que faltam (selo, cartão) no
  mesmo estilo.
- Como o "alterado/incluído/tirado só nesta data" é sabido (comparar com o modelo guardado na geração da grade é o que
  eu faria; comparar com o modelo atual erra quando o modelo muda depois).
- Como a web chega ao serviço instalado (copiar o `dist` para a pasta que a API serve, como o NTV-GC faz), alinhado
  com o instalador do Plano 5.
