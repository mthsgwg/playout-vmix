# Pendências do Plano 1 para os Planos 2 e 3

Origem: revisão final da branch `motor-da-grade` (Plano 1 — motor da grade). Os itens abaixo **não
foram corrigidos no Plano 1** por dependerem do runtime real, dos adaptadores, da persistência ou do
resultado dos spikes. Cada um precisa virar **critério de aceite** no plano indicado.

## Corrigir primeiro (achado na re-revisão final, sem efeito no ar)

- **Arquivo curto cujo corte continua falhando é registrado como "ok", sem aviso.** Em
  `executor.ts:194-196`, a retomada "quase no fim" (menos de 30 s restantes) chama `marcarAplicada`
  e apaga `arquivoEmFalha`. Por isso um gravado ou reserva com menos de ~40 s
  (`retentarArquivoMs` + `retomarMinimoRestanteMs`) nunca vira `arquivoFalhou`. A contingência fica
  no ar (o ar está seguro), mas o registro diz `ok` e não sai aviso, o que viola o spec §7.3 e §7.4.
  Correção de uma linha: nesse ramo, se `arquivoEmFalha?.chave` for a chave deste arquivo, chamar
  `darComoFalho` em vez de `marcarAplicada`. Teste: item de 35 s com corte sempre falhando →
  `arquivoFalhou` e registro `falhou`.
- Junto com o item 3 abaixo: `retomar()` também precisa zerar o estado de nova tentativa
  (`arquivoEmFalha`, `fixasEmFalha`, `gcsPresos`). Hoje uma retomada 5 min depois desiste na hora
  porque herda o `desde` antigo.
- Junto com o item 1 abaixo: a sequência de `gcPreso` é zerada quando o GC volta a ser desejado
  (cada queda da live gera um aviso novo). Zerar só quando o GC realmente sair.

## Plano 2 — adaptadores reais e runtime

1. **Avisos de SRT instável (spam).** Um link que cai 5 s a cada 20 s gera ~181 avisos em 30 min
   (`caiu`/`voltou` com chave nova a cada queda). Antes de ligar o Telegram: avisar a primeira queda
   e depois agregar ("live X instável: N quedas desde HHhMM", no máximo um a cada N min); "voltou"
   só com sinal estável.
2. **Ciclo de vida do Motor.** O runtime só cria um `Motor` para a grade **armada da data atual** e
   para de dar ticks depois do fim da última janela (considerar `encerrado(agora)`). Um `Motor` de
   domingo criado numa terça corta para a Rede Minas por cima do operador — viola "não mexer no
   vMix fora da grade armada".
3. **Estado do vMix desconhecido (reinício do serviço e recuperação do vMix).** Um reset explícito
   que: chama `sair` para todo GC referenciado pela grade que não deveria estar no ar; esquece
   `carregadas`, `gravando`, `gcsNoAr`, `noAr`; e força a reentrada. Usar no executor novo, no
   `retomar` e depois de reabrir o vMix. Varrer inputs `PO·` órfãos no início do dia e após
   recuperação.
4. **Timeouts e vida do tick.** Toda chamada das portas tem timeout (axios não tem por padrão);
   chamadas de GC e gravação não podem segurar o corte (raia própria ou timeout ≤ 1 s); o sinal de
   vida externo deve refletir **ticks concluídos**, não só o processo vivo; o runtime captura
   rejeições do `tick`.
5. **Sinal SRT** (spike S1 feito; regra decidida em 2026-12-07, spec §6.5). Adaptador de sinal:
   sem sinal = medidores do input em zero exato **e** dois snapshots seguidos iguais (snapshots só
   enquanto o áudio estiver zerado, ~1 s de intervalo, input pela key). Mudanças no motor:
   - `quedaParaContingenciaMs` passa de 3000 para **15000**;
   - **paciência do início** (5 min, mesmo tempo da reserva): dentro dela, uma queda volta a
     "esperando" (contingência no ar), sem `caiu`, sem `encerrada`; isso resolve o "pisco" de
     1 s antes da live real, que hoje conta como "a live começou" e faz a live real ser ignorada;
   - no fim da paciência, live fora do ar com reserva → reserva entra (mesmo que tenha piscado).
   Entregar os sinais em ordem; não dar ticks antes da primeira leitura de sinais após um
   reinício.
6. **Contrato de `colocarNoAr`.** Rejeitar só quando o input não pode tocar; distinguir falha
   transitória. O motor já tolera falha transitória de gravado/reserva por 10 s.
7. **Itens menores do executor:** manter a reserva no ar se o corte para a live que chegou falhar;
   registrar "comando de fonte tentado" antes da grade (em vez de `aplicada === null`); checar
   `manual` entre as fases do `aplicar`; deduplicar `observarSinal` pelo `em`; saída de GC antes do
   corte quando o NTV-GC estiver saudável; usar os números do spike S2 para o tempo de pré-carga e
   compensar a carga na posição de retomada.

## Plano 3 — persistência, API, grade modelo, armar, conferência, registro

1. **Entradas da API do Motor:** `observarFalha` / fim de arquivo (o adaptador precisa reportar um
   arquivo truncado); `trocarGrade` preservando estado (spec §6.1 permite editar grade armada);
   sementes no construtor para fatos e chaves de aviso já emitidas (evita reenviar avisos antigos
   depois de reinício); usar uma sentinela em vez de `-Infinity` se as chaves forem persistidas.
2. **Registro:** incluir `inicioNoAr` (quando a live realmente entrou); `linha()`/`fatos()` devolvem
   cópias; `registro()` exportado valida que a linha é da mesma grade.
3. **Conferência:** testes de regressão de `conflitos` para live pulada pelo próprio limite, limite
   = fixo, input compartilhado e gravado fixo que estoura o próximo fixo; checar ações de gravação
   soltas incoerentes (iniciar sem parar).
4. **Textos:** "1 itens" (plural); texto de `pulado` para live que passa do próprio limite.

## Decisões de produto a confirmar com o usuário

- **Gravação por item** (Plano 1 implementou o que o spec diz: um arquivo por item). Se o spike S5
  mostrar perda relevante entre parar e iniciar, ou se o usuário preferir um arquivo contínuo para
  itens seguidos com "gravar", é uma mudança pequena em `estadoDesejado`/executor.
