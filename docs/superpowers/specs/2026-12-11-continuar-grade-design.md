# Continuar a grade depois que ela terminou — desenho

Data: 2026-12-11. Branch: `feat/continuar-grade`. Base: main 174ef90.

## 1. Por quê

O operador armou a grade do dia com um programa, ele foi ao ar e a grade terminou. Agora ele precisa pôr mais
programas no mesmo dia e não consegue. Desarmar é recusado ("já começou; desarmar apagaria o registro dela"). Editar é
recusado ("já terminou e não pode mais ser editada", `api/src/grades/armada.service.ts:276`). Mesmo que a edição
passasse, o runtime não cria motor de novo para uma data encerrada até o serviço reiniciar (`datasEncerradas`,
`api/src/runtime/runtime.ts:187`).

Isso apareceu num teste, mas vale para o ar: uma grade que acabou mais cedo, ou um programa que entra à tarde, fora do
que foi armado de manhã.

## 2. Objetivo

Na grade armada de hoje que já terminou, o operador acrescenta programas depois do último, salva, e eles vão ao ar nos
horários deles. Até o primeiro programa novo, a Rede Minas fica no ar, como no fim de qualquer grade. O que já foi ao ar
não muda, e o registro do dia continua um só, com tudo.

## 3. Não objetivos

- Várias grades independentes no mesmo dia. Continua sendo uma grade por data.
- Mudar o que acontece numa grade que **ainda está no ar**. A edição da armada em andamento continua como hoje: um item
  novo depois de um buraco, com a grade rodando, tem a contingência no buraco (regra R3 do motor).
- Desarmar uma grade que já começou. Continua recusado, por causa do registro.
- Continuar a grade de uma data que não é hoje. As de ontem ficam no Registro.
- Mexer no motor (`api/src/motor`). O motor não muda; a continuação chega a ele como uma grade normal.

## 4. Antiobjetivos (o que tornaria isto um fracasso mesmo funcionando)

- A contingência no ar entre o fim da grade e o primeiro programa novo. Tem de ser a Rede Minas.
- O registro perder o que já foi ao ar, ou misturar o que foi ao ar com o que só foi acrescentado.
- Depois de um reinício do serviço, a grade recomeçar do primeiro item da manhã, ou pôr a contingência no ar até o item
  novo. Esse é o motivo da recusa de hoje (comentário em `armada.service.ts:271-275`).
- O operador achar que "continuou" quando o item novo não vai ao ar (por exemplo, porque o horário já passou), sem uma
  mensagem clara.

## 5. Como funciona hoje (o que esta mudança toca)

- **Motor** (`api/src/motor`): Rede Minas de −∞ até o primeiro item fixo e do fim do último item até +∞; contingência
  nos buracos antes de cada fixo (R3 e R6 do motor). O primeiro item tem de ter horário fixo (`validarGrade`).
- **Runtime:** `criarMotor` (`runtime.ts:469`) pega `fonte.gradeEm(agora)` e não cria motor se a data está em
  `datasEncerradas` ou se falta mais que `preparoMs` (600 000 ms) para o primeiro item. Quando o motor diz `encerrado`, a
  data entra em `datasEncerradas` (`runtime.ts:696`). `encerrou(data)` é lido pela situação do No ar (`fase`,
  `no-ar/situacao.ts:231`) e pela edição da armada (`armada.service.ts:279`).
- **Fonte das grades:** `GradesNoAr.gradeEm` (`no-ar/grades-no-ar.ts:66`) devolve a armada de hoje, ou a de ontem até
  `PRAZO_PARA_FECHAR_A_GRADE_MS` depois do fim dela. Guarda também as sementes da data (fatos, avisos já emitidos,
  manual).
- **Edição da armada** (`armada.service.ts`, `editarJa` → `aplicarEdicao`): congela os arquivos novos, passa pelo
  `recusarSeTerminou`, aplica no runtime (`PlayoutService.aplicar`) e grava. Com o motor rodando, `conferirEdicao` do
  motor recusa mudar o que já começou, começar no passado e mudar gravação passada.
- **Tela Fim de semana** (`web/src/telas/semana/`): na armada, só os itens que não começaram se mexem
  (`TelaSemana.tsx:304`).
- **Banco:** TypeORM com `synchronize: true` (`servico/app.ts:209`).

## 6. Abordagens consideradas

1. **Continuar a mesma grade em trechos (escolhida pelo usuário).** A grade passa a ter trechos. Cada continuação abre um
   trecho novo, que começa num item com horário fixo depois do fim do que já foi ao ar. O runtime e o motor só veem o
   trecho atual: para eles é uma grade normal, com a Rede Minas antes do primeiro item. O registro e as telas veem a
   grade inteira.
2. **Várias grades no mesmo dia.** Mais flexível, mas muda o modelo inteiro (uma grade por data): banco, telas,
   conferência, registro. Descartada pelo tamanho.
3. **Desarmar a grade terminada.** Volta a rascunho e arma de novo. Exige separar antes o registro da grade, senão ele
   se perde, e são mais passos para o operador. Descartada.

## 7. O desenho

### 7.1 Trechos

- A grade armada guarda a **lista dos trechos** abertos por continuação, em ordem: para cada um, o id do primeiro item
  e o instante em que foi aberto (no banco, um campo novo e opcional da grade; vazio = a grade inteira é um trecho só,
  como hoje). A lista sobrevive a um reinício e permite desfazer a última continuação (§7.2).
- O **trecho atual** vai do primeiro item do último trecho da lista até o fim da lista de itens. Os itens antes dele são
  de trechos que já terminaram e não se mexem mais.
- Um trecho **terminou** quando o runtime o encerrou neste processo (o motor fechou) ou, depois de um reinício, quando
  pelo relógio e pelos fatos todas as janelas dele fecharam (o critério do `recusarSeTerminou` de hoje, aplicado ao
  trecho).
- **Motor ainda fechando.** O motor só fecha com a Rede Minas confirmada no ar, nenhum GC contado e a gravação parada,
  ou passados `PRAZO_PARA_FECHAR_A_GRADE_MS` (30 min) do fim (`motor.ts:185`). Nesse meio tempo a tela já mostra a
  grade como terminada, e o motor antigo ainda está vivo: uma continuação passada a ele poria a contingência no buraco.
  Por isso:
  - com o trecho em **manual**, continuar fecha o motor antigo na hora (no manual ele não comanda nada, e quem cuida
    do ar é o operador), e o trecho novo nasce dele;
  - fora do manual, continuar é recusado com 409 enquanto o motor antigo não fechou, dizendo o que falta (a Rede Minas
    confirmada, o GC, a gravação) e o horário-limite (o fim mais 30 min). Nunca se passa uma continuação ao motor antigo.

### 7.2 Continuar (a API)

- Uma ação própria da armada terminada: acrescentar itens (e gravações deles) depois do último. Pode ser uma rota nova
  (`POST /api/grades/:data/continuar`) ou o `PUT` de hoje aceitando o acréscimo quando a grade terminou. Fica para o
  construtor, desde que a recusa e a mensagem de cada caso sejam claras.
- Regras:
  - só a grade **armada** de **hoje** (`dataDe(agora)`), e só com o trecho atual terminado;
  - os itens que já existem vêm iguais (nada muda no que foi ao ar; mudar algo = 409, como hoje);
  - pelo menos um item novo, e o **primeiro item novo tem horário fixo** no futuro (depois de `agora`) e depois do fim
    do último item que já foi ao ar;
  - os itens novos passam pela validação de sempre (`validarGrade` no trecho novo) e são congelados como na edição da
    armada (episódios fixados, vMix lido quando há live);
  - **gravações:** as gravações da grade são uma lista solta de horários de iniciar e parar, não presas a itens. A
    continuação pode acrescentar gravações, todas no futuro. O motor do trecho novo recebe só as ações de gravação
    marcadas a partir do instante em que o trecho foi aberto. Assim um "iniciar" da manhã sem "parar" não liga a
    gravação da tarde, e um "iniciar" no buraco antes do primeiro item novo vale. As da manhã ficam como estão, no
    registro;
  - grava o trecho novo na lista (§7.1), e um evento no registro, por exemplo `grade de 11/12 continuada às 15h20 (2
    itens novos, a partir das 16h00)`.
- **Desfazer antes de começar.** Depois de continuar, e antes do primeiro item novo começar, a edição da armada de
  sempre vale para os itens novos:
  - tirar todos os itens novos desfaz a continuação: o trecho sai da lista, a grade volta a "terminou", e um evento vai
    ao registro;
  - tirar o primeiro item novo faz o seguinte virar o primeiro do trecho, e ele também precisa ter horário fixo;
  - o primeiro item do trecho nunca pode ficar "em seguida" (400, como o primeiro item de qualquer grade).
- Recusas, com texto em português no padrão das outras:
  - grade não armada, ou de outra data: 409;
  - trecho atual ainda no ar ou por começar: 409, "a grade ainda não terminou; edite os itens que não começaram";
  - motor do trecho anterior ainda fechando, fora do manual: 409, com o que falta e o horário-limite (§7.1);
  - primeiro item novo sem horário fixo: 400;
  - primeiro item novo no passado, ou antes do fim do que já foi ao ar: 409, dizendo o horário mínimo;
  - arquivo que não congela, vMix fora com live: 422, como no armar.

### 7.3 Runtime

- A fonte das grades entrega ao runtime **só o trecho atual** (a grade com os itens a partir do início do trecho), com
  a mesma data. O motor nasce normalmente: no preparo do primeiro item novo (até 600 000 ms antes), com a Rede Minas no
  ar até ele.
- O encerramento passa a ser **do trecho**, não da data. Um trecho que terminou não volta a ter motor; um trecho novo da
  mesma data tem. Na prática, a chave de `datasEncerradas` vira a data mais o início do trecho, e `encerrou(data)` diz se
  o **trecho atual** da data encerrou. O nome fica para o construtor.
- Reinício no meio da tarde: a fonte entrega o trecho atual. Se ele ainda não começou, o motor nasce no preparo; se está
  no meio, nasce no meio dele, como hoje numa grade normal. Nunca refaz a manhã.
- Sementes (fatos, avisos já emitidos, manual): as do dia continuam valendo para o motor do trecho novo. O construtor
  confere se fatos de itens que não estão no trecho atrapalham o motor e, se atrapalham, filtra pelos ids do trecho.
  Exceção: o aviso do resumo do fim da grade (`resumo:<data>`, `avisador.ts:360`) **não** passa como já emitido, para
  cada trecho mandar o seu resumo no fim, contando só os itens dele.
- O vigia do vMix segue a corrente: o trecho novo é uma corrente nova, e o `fimDaGrade` do trecho anterior já rodou.
- Manual: o manual é da corrente. Um trecho novo começa automático.

### 7.4 Situação do No ar e conferência

- `fase`: a data com um trecho novo à frente volta para `antes`, depois `preparo` e `noAr`, e `encerrada` no fim do
  trecho novo. O `fimDaGrade` e a lista do dia mostram a grade inteira (todos os trechos).
- A trava de grade dos scripts (`Ler-GradeNoAr`) lê a `fase` e passa a ver o trecho novo sem mudar nada nela.
- Conferência e prévia: olham o trecho atual. Os itens de trechos encerrados são história e não geram problema (um
  arquivo que já foi ao ar e saiu da pasta não é problema).

### 7.5 Registro

- Continua um registro por data, com todos os itens de todos os trechos e o `congelado` de cada um. Nada do que já foi
  ao ar se perde.
- O evento da continuação aparece no registro.

### 7.6 Tela Fim de semana

Na armada de hoje que terminou, a tela mostra que terminou e oferece **Continuar a grade**:

```
Sexta, 11/12 — armada · terminou às 15h02           [Conferir]

 14h00  Programa X                       foi ao ar
 ── Continuar a grade ──────────────────────────────────────
 A Rede Minas fica no ar até o primeiro programa novo.
 O primeiro precisa de horário fixo, a partir de agora.
 [+ Incluir item]
 16h00  Programa Y   (novo)                         [tirar]
 16h30  Programa Z   (novo)                         [tirar]
 Gravações  [+ Incluir]
 15h58  iniciar   ·   17h00  parar   (novas)        [tirar]
                                    [Cancelar] [Continuar]
```

- Os itens que já foram ao ar ficam só leitura.
- **Continuar** chama a API (prazo longo, porque congela). Uma recusa mostra a mensagem como no armar (`Não dá para
  continuar` / `Resolva antes:`).
- Enquanto o motor do trecho anterior ainda fecha (fora do manual), o botão aparece desligado, com o que falta e o
  horário-limite (§7.1).
- Depois de continuar, a tela é a da armada em andamento: os itens novos se editam como hoje até começarem, e tirar
  todos desfaz a continuação (§7.2).
- Na grade que ainda não terminou, nada muda.

### 7.7 Testes que provam

- API: continuar uma grade terminada; cada recusa da §7.2; reinício do serviço depois de continuar (o motor nasce no
  trecho novo, com a Rede Minas até ele, e não refaz a manhã); registro com os dois trechos; `fase` voltando para
  `antes`.
- Runtime: o trecho novo da mesma data ganha motor; o trecho encerrado não volta.
- Web: o botão só na armada de hoje terminada; os itens que foram ao ar travados; a mensagem de recusa.
- Uma continuação de uma continuação (três trechos no dia).
- Documentação: `api/SERVICO.md` (rotas e regras) e o vault (`Playout/Serviço e API`, `Playout/Runtime`,
  `Playout/Telas`).

## 8. Deixado ao construtor

- Rota nova ou `PUT` ampliado (§7.2).
- O nome e a forma do campo do início do trecho no banco.
- Como a chave das datas encerradas passa a incluir o trecho (§7.3).
- Filtrar ou não os fatos das sementes pelo trecho (§7.3).
- O texto exato do evento e das recusas, no padrão dos outros.

## 9. Decisões minhas (para o usuário revisar)

- **Só hoje e só depois que terminou.** Continuar no meio do ar é a edição de sempre. Continuar uma data passada não faz
  sentido para o ar.
- **O primeiro item novo com horário fixo, no futuro.** É a regra de toda grade (o motor exige o primeiro fixo) e o que
  garante a Rede Minas até ele, em vez da contingência.
- **Desarmar continua proibido** depois que a grade começou. A saída para uma continuação feita por engano é tirar
  os itens novos antes de começarem (§7.2).
- **Um trecho novo começa automático**, mesmo que o anterior tenha terminado em manual.
- **Motor ainda fechando:** em manual, continuar fecha o motor antigo na hora; fora do manual, recusa até ele fechar
  (no máximo 30 min depois do fim), dizendo o que falta (§7.1).
- **Gravações do trecho novo:** só as marcadas a partir do instante da continuação (§7.2).
- **Um resumo por trecho** no fim de cada um (§7.3).
