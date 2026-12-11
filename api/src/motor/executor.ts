import { Carga, EstadoDesejado, chaveCarga } from './estado-desejado';
import { FonteVmix, Portas, rotuloVmix, VmixSemResposta } from './portas';
import { Fato, Fonte, Instante, Segmento, Tempos, Transicao } from './tipos';

/** O que o executor deixou no ar quando o vMix não aceitou a live (para o aviso dizer o que está no ar). */
export type CamadaNoAr = 'reserva' | 'contingencia' | 'telaSeguranca' | 'nada';

export type Ocorrencia =
  | { tipo: 'gcFalhou'; gcPadraoId: string; itemId: string | null; em: Instante }
  | { tipo: 'gcPreso'; gcPadraoId: string; em: Instante }
  | { tipo: 'fonteFixaFalhou'; papel: 'redeMinas' | 'contingencia'; telaNoAr: boolean; em: Instante }
  | { tipo: 'liveFalhou'; input: string; noAr: CamadaNoAr; em: Instante }
  | { tipo: 'gravacaoFalhou'; em: Instante };

export interface ResultadoAplicacao {
  fatos: Fato[];
  ocorrencias: Ocorrencia[];
}

/** Até quanto depois do início do segmento a entrada ainda é "natural" (transição do segmento, posição 0). */
const TOLERANCIA_NATURAL_MS = 2_000;
const CORTE: Transicao = { tipo: 'corte' };
const TELA: FonteVmix = { tipo: 'fixo', papel: 'telaSeguranca' };
/** Valor de `gravacao` quando não se sabe se o vMix está gravando (depois de `redefinir`). */
const GRAVACAO_DESCONHECIDA = Symbol('gravacaoDesconhecida');

type FonteArquivo = Extract<Fonte, { tipo: 'gravado' | 'reserva' }>;
type PapelFixo = 'redeMinas' | 'contingencia';

function ehArquivo(fonte: Fonte): fonte is FonteArquivo {
  return fonte.tipo === 'gravado' || fonte.tipo === 'reserva';
}

function ehFixa(fonte: Fonte): fonte is Extract<Fonte, { tipo: PapelFixo }> {
  return fonte.tipo === 'redeMinas' || fonte.tipo === 'contingencia';
}

/** Onde o arquivo entra (ms desde o começo dele): o corte do começo do gravado; a reserva sempre entra do começo. */
function inicioDoArquivo(fonte: FonteArquivo): number {
  return fonte.tipo === 'gravado' ? (fonte.inicioMs ?? 0) : 0;
}

function chaveDoArquivo(fonte: FonteArquivo): string {
  return chaveCarga(fonte.itemId, fonte.tipo === 'gravado' ? 'item' : 'reserva');
}

/** Fato de falha do arquivo `caminho` a partir da chave `<itemId>:<alvo>` (inverso de `chaveCarga`). */
function falhaDaChave(chave: string, caminho: string, em: Instante): Fato {
  const separador = chave.lastIndexOf(':');
  const alvo = chave.slice(separador + 1) === 'reserva' ? 'reserva' : 'item';
  return { tipo: 'arquivoFalhou', itemId: chave.slice(0, separador), alvo, caminho, em };
}

function fonteVmix(fonte: Fonte): FonteVmix {
  switch (fonte.tipo) {
    case 'gravado':
    case 'reserva':
      return { tipo: 'carregado', chave: chaveDoArquivo(fonte) };
    case 'live':
      return { tipo: 'srt', input: fonte.input };
    case 'redeMinas':
    case 'contingencia':
      return { tipo: 'fixo', papel: fonte.tipo };
  }
}

/** `carregado:<itemId>:item`, `carregado:<itemId>:reserva`, `srt:<input>` ou `fixo:<papel>`. */
export function rotulo(fonte: Fonte): string {
  return rotuloVmix(fonteVmix(fonte));
}

/**
 * Aplica nas portas a diferença entre o estado desejado e o que já aplicou. Nunca deixa escapar erro de porta:
 * cada falha vira um fato (arquivo) ou uma ocorrência (o resto), devolvidos em `aplicar` (a falha de uma pré-carga,
 * que não é esperada, no `aplicar` seguinte).
 *
 * O vMix sem resposta (`VmixSemResposta`) não é falha do arquivo nem do input: nunca vira o fato `arquivoFalhou`, e o
 * que estava pedido é tentado de novo no próximo `aplicar`, com a posição do relógio. Se o pedido segue sem resposta por
 * `retentarArquivoMs` (o vMix pode responder a umas chamadas e não a outras), a camada de segurança é tentada a cada
 * tick até ele entrar: a contingência no lugar de um arquivo ou de uma live (a reserva da live no ar também serve), a
 * tela no lugar de uma fixa (com a ocorrência de falha da fixa). Se ela também não responde, nada vira ocorrência.
 *
 * As cargas valem pelo caminho: a edição da grade armada pode trocar o arquivo de uma chave que ainda não foi ao ar. A
 * chave carregada com outro caminho é descarregada antes de carregar o novo, e a falha de um caminho não impede a
 * carga de outro; o fato de falha leva o caminho da carga que falhou.
 */
export class Executor {
  private _manual = false;
  /** Rótulo da fonte da grade dada como aplicada (não é tentada de novo enquanto for a desejada). */
  private aplicada: string | null = null;
  /** Pedido por `redefinir()` (e `retomar()`): a próxima fonte vai ao ar mesmo que seja a Rede Minas antes da grade;
   * dura até uma fonte ser aplicada. */
  private forcarReentrada = false;
  /**
   * Lives (itens) numa sequência de falhas de `colocarNoAr`: a ocorrência sai uma vez por sequência. É por item, não
   * por input: outra live no mesmo input começa uma sequência nova.
   */
  private readonly livesEmFalha = new Set<string>();
  /** Fontes fixas numa sequência de falhas; a sequência acaba quando algo além da tela entra no ar. */
  private readonly fixasEmFalha = new Set<PapelFixo>();
  /** Última tentativa da fonte fixa pedida pela grade (base do intervalo de nova tentativa com a tela no ar). */
  private fixaTentadaEm = -Infinity;
  /** Arquivo carregado cujo corte vem falhando, desde a primeira falha da sequência (I5). */
  private arquivoEmFalha: { chave: string; desde: Instante } | null = null;
  /**
   * Fim do segmento para o qual a regra "quase no fim" pôs a contingência no lugar do arquivo pedido (dado como
   * aplicado). O fim pode mudar depois (a confirmação da live com a reserva no ar, desfeita por um pisco, devolve à
   * reserva o fim dela): se sobrar tempo, a decisão é refeita.
   */
  private quaseNoFimAte: Instante | null = null;
  /**
   * O pedido corrente (rótulo da fonte pedida) a que o vMix vem respondendo com `VmixSemResposta` (carga e corte do
   * arquivo, corte da live, corte da fixa), sem nenhum sucesso no meio, e desde quando. Zera quando o pedido é
   * aplicado ou muda.
   */
  private semRespostaDesde: { pedido: string; desde: Instante } | null = null;
  /** O que o executor colocou no ar por último com sucesso (inclui contingência e tela de segurança). */
  private noAr: FonteVmix | null = null;
  /** Chave → caminho carregado com sucesso nesta época (nunca as em andamento: as duas coleções são disjuntas). */
  private readonly carregadas = new Map<string, string>();
  /** Chave → caminho que virou o fato `arquivoFalhou` (esse caminho não é tentado de novo; outro, sim). */
  private readonly cargasFalhas = new Map<string, string>();
  /**
   * Época do que o executor sabe do vMix: `redefinir` começa outra, e o que uma carga de época anterior concluir é
   * ignorado (não entra em `carregadas` nem vira fato).
   */
  private epoca = 0;
  /**
   * Cargas desta época disparadas e não terminadas: chave → caminho e promessa que termina (nunca rejeita) com a
   * carga.
   */
  private readonly emAndamento = new Map<string, { caminho: string; carga: Promise<void> }>();
  /**
   * Cargas desta época que falharam e ainda não viraram fato (chave → caminho): o próximo `aplicar` as drena no
   * começo.
   */
  private readonly falhasADrenar = new Map<string, string>();
  /**
   * Cargas descartadas porque o vMix não respondeu, desde o começo do `aplicar` atual: não são disparadas de novo nele
   * (o próximo `aplicar` as dispara).
   */
  private readonly semResposta = new Set<string>();
  /** GCs da grade (os do construtor e os de cada edição, `acrescentarGcsDaGrade`). */
  private readonly gcsDaGrade = new Set<string>();
  private readonly gcsNoAr = new Set<string>();
  private readonly gcsFalhos = new Set<string>();
  /** GCs cuja saída falhou → instante da última tentativa (`gcPreso` sai uma vez por sequência de falhas). */
  private readonly gcsPresos = new Map<string, Instante>();
  /** GCs que `redefinir` deu como possivelmente no ar e que ainda não foram confirmados (saída ou entrada). */
  private readonly gcsAConfirmar = new Set<string>();
  /** Gravação dada como em curso (`gravacaoId` do estado desejado aplicado); `null` = parada. */
  private gravacao: string | null | typeof GRAVACAO_DESCONHECIDA = null;

  /** `gcsDaGrade`: todo GC que a grade pode pôr no ar; depois de `redefinir` qualquer um deles pode estar no ar. */
  constructor(
    private readonly portas: Portas,
    private readonly tempos: Tempos,
    gcsDaGrade: readonly string[] = [],
  ) {
    this.acrescentarGcsDaGrade(gcsDaGrade);
  }

  /**
   * A grade foi editada: os GCs dela também contam como da grade (depois de `redefinir`, podem estar no ar). Os de
   * antes continuam: um deles pode ainda estar no ar.
   */
  acrescentarGcsDaGrade(ids: readonly string[]): void {
    for (const id of ids) this.gcsDaGrade.add(id);
  }

  get manual(): boolean {
    return this._manual;
  }

  /** Para de agir na hora; o vMix fica como está. */
  assumirManual(): void {
    this._manual = true;
  }

  /** Rótulo (`rotulo(fonte)`) da fonte da grade dada como aplicada; `null` se nenhuma ainda (ou depois de `redefinir`). */
  get fonteAplicada(): string | null {
    return this.aplicada;
  }

  /**
   * A Rede Minas é o que o executor colocou no ar por último com sucesso. Diferente de `fonteAplicada`: com a
   * Rede Minas falhando e só a tela de segurança no ar, a fonte pedida conta como aplicada, mas isto é `false`.
   */
  get redeMinasNoAr(): boolean {
    return this.noAr?.tipo === 'fixo' && this.noAr.papel === 'redeMinas';
  }

  /**
   * GCs que o executor conta como no ar: os que entraram e ainda não saíram com sucesso (inclusive os presos, cuja
   * saída falhou) e, depois de `redefinir`, todos os da grade até sair ou entrar de novo. Uma cópia.
   */
  get gcsContadosNoAr(): readonly string[] {
    return [...this.gcsNoAr];
  }

  /** A gravação está sabidamente parada (`false` gravando, ou sem saber depois de `redefinir`). */
  get gravacaoParada(): boolean {
    return this.gravacao === null;
  }

  /**
   * Volta a seguir o relógio: sai do manual e esquece o que sabia do vMix (`redefinir`), de modo que o próximo
   * `aplicar` coloque no ar o que o plano pede agora, inclusive a Rede Minas fora da grade.
   */
  retomar(): void {
    this._manual = false;
    this.redefinir();
  }

  /**
   * O estado do vMix passou a ser desconhecido (serviço reiniciado no meio de uma grade, vMix reaberto, volta do
   * manual): esquece tudo o que sabia dele, sem mudar o manual. O próximo `aplicar` recarrega e coloca no ar a
   * fonte do plano (corte, na posição do relógio), tira todo GC da grade que não é desejado e confirma com
   * `entrar` os desejados, e pede só `parar` ou só `iniciar` da gravação (as portas são idempotentes).
   *
   * O que já virou fato (`cargasFalhas`) fica: o arquivo que falhou continua falho, e a linha do tempo já o sabe.
   * Começa uma nova época: cargas ainda em andamento (ou falhas ainda não drenadas) são esquecidas. O input que uma
   * delas deixar no vMix é `PO·`: se o motor precisar dele, a nova época o adota (`carregar` é idempotente); se não,
   * a varredura de órfãos o remove. Um `aplicar` em curso para na próxima fase.
   */
  redefinir(): void {
    this.epoca++;
    this.emAndamento.clear();
    this.falhasADrenar.clear();
    this.semResposta.clear();
    this.aplicada = null;
    this.forcarReentrada = true;
    this.noAr = null;
    this.carregadas.clear();
    this.gcsFalhos.clear();
    this.gcsPresos.clear();
    this.livesEmFalha.clear();
    this.fixasEmFalha.clear();
    this.arquivoEmFalha = null;
    this.semRespostaDesde = null;
    this.quaseNoFimAte = null;
    this.fixaTentadaEm = -Infinity;
    for (const id of this.gcsDaGrade) this.gcsNoAr.add(id);
    this.gcsAConfirmar.clear();
    for (const id of this.gcsNoAr) this.gcsAConfirmar.add(id);
    this.gravacao = GRAVACAO_DESCONHECIDA;
  }

  async aplicar(desejado: EstadoDesejado, agora: Instante): Promise<ResultadoAplicacao> {
    const resultado: ResultadoAplicacao = { fatos: [], ocorrencias: [] };
    if (this._manual) return resultado;
    const epoca = this.epoca;
    // Para entre as fases se `assumirManual()` ou `redefinir()` chegou durante um `await` (o vMix pode demorar).
    const interrompido = () => this._manual || this.epoca !== epoca;

    // O corte vem logo depois do arquivo que ele usa, e nenhuma chamada do tick além da carga do segmento atual espera
    // atrás de uma pré-carga lenta: as pré-cargas não são esperadas, e as descargas (que no adaptador dividem a fila
    // com as cargas) só saem sem carga em andamento. A carga do segmento atual é esperada porque o corte precisa dela,
    // e ela pode esperar atrás de uma pré-carga na fila do adaptador (em geral já foi pré-carregada). Os GCs vêm depois
    // do corte e levam no máximo cerca de dois timeouts do NTV-GC. A camada de segurança do pedido sem resposta vem
    // antes de tudo: a carga pode travar o vMix e levar junto o que viesse depois dela no tick.
    this.drenarFalhas(agora, resultado);
    await this.segurarSemResposta(desejado.segmento, agora, resultado);
    if (interrompido()) return resultado;
    await this.carregarArquivoDoSegmento(desejado.segmento, agora, resultado);
    if (interrompido()) return resultado;
    await this.aplicarFonte(desejado.segmento, desejado.inputsSemSinal, agora, resultado);
    if (interrompido()) return resultado;
    this.preCarregar(desejado.preCarregar);
    await this.descarregarSobras(desejado.preCarregar);
    if (interrompido()) return resultado;
    await this.aplicarGcs(desejado, agora, resultado);
    if (interrompido()) return resultado;
    await this.aplicarGravacao(desejado.gravacaoId, agora, resultado);
    return resultado;
  }

  /**
   * As pré-cargas que falharam desde o último `aplicar` viram fato agora, uma vez (e nunca são tentadas de novo); as
   * descartadas por falta de resposta do vMix voltam a poder ser disparadas.
   */
  private drenarFalhas(agora: Instante, resultado: ResultadoAplicacao): void {
    for (const [chave, caminho] of this.falhasADrenar) this.darComoFalho(chave, caminho, agora, resultado);
    this.falhasADrenar.clear();
    this.semResposta.clear();
  }

  /**
   * O pedido (arquivo ou live) segue sem resposta do vMix há `retentarArquivoMs`: a contingência, a menos que algo
   * seguro já esteja no ar (para a live, também a reserva dela). Se ela falhar ou também não responder, a tela; sem
   * resposta também da tela, nada: tenta de novo no próximo tick. A fixa pedida não passa por aqui: ela cai para a tela
   * no próprio corte (`colocarFixo`).
   */
  private async segurarSemResposta(segmento: Segmento, agora: Instante, resultado: ResultadoAplicacao): Promise<void> {
    const fonte = segmento.fonte;
    const pedido = rotulo(fonte);
    if (this.semRespostaDesde?.pedido !== pedido) {
      this.semRespostaDesde = null; // o pedido mudou
      return;
    }
    if (ehFixa(fonte) || agora - this.semRespostaDesde.desde < this.tempos.retentarArquivoMs) return;
    if (this.camadaDeSegurancaNoAr()) return;
    if (fonte.tipo === 'live' && this.reservaDaLiveNoAr(fonte.itemId)) return;
    // Com o pedido já vencido, a contingência sem resposta conta como falha dela (`colocarFixo` com o `pedido`).
    await this.colocarFixo('contingencia', CORTE, agora, resultado, pedido);
  }

  /** O vMix não respondeu ao pedido: começa ou segue `semRespostaDesde`. Devolve há quanto tempo ele não responde. */
  private registrarSemResposta(pedido: string, agora: Instante): number {
    if (this.semRespostaDesde?.pedido !== pedido) this.semRespostaDesde = { pedido, desde: agora };
    return agora - this.semRespostaDesde.desde;
  }

  /**
   * Só o arquivo (gravado ou reserva) do segmento atual, se ainda não carregado nem falho; o corte precisa dele, então
   * é esperado. Se já está em andamento (disparado como pré-carga), espera essa mesma carga, sem disparar outra. A
   * falha vira fato neste tick; com o vMix sem resposta, a carga só é descartada (o corte espera o próximo tick) e
   * conta para `semRespostaDesde`. Com a carga de outro caminho da mesma chave em andamento (a grade trocou o arquivo
   * depois do disparo), não espera nem dispara: sem corte neste tick, e o tick seguinte, com ela terminada, descarrega
   * o antigo e carrega o novo.
   */
  private async carregarArquivoDoSegmento(
    segmento: Segmento,
    agora: Instante,
    resultado: ResultadoAplicacao,
  ): Promise<void> {
    const fonte = segmento.fonte;
    if (!ehArquivo(fonte)) return;
    const chave = chaveDoArquivo(fonte);
    if (this.carregadas.get(chave) === fonte.caminho || this.cargasFalhas.get(chave) === fonte.caminho) return;
    const andamento = this.emAndamento.get(chave);
    if (andamento !== undefined && andamento.caminho !== fonte.caminho) return;
    // `falhasADrenar` foi drenado no começo do tick: o que estiver nele depois do `await` é a falha desta carga.
    await (andamento?.carga ?? this.disparar(chave, fonte.caminho));
    const falhou = this.falhasADrenar.get(chave);
    if (falhou !== undefined) {
      this.falhasADrenar.delete(chave);
      this.darComoFalho(chave, falhou, agora, resultado);
    } else if (this.semResposta.has(chave)) {
      this.registrarSemResposta(rotulo(fonte), agora);
    }
  }

  /**
   * Dispara a carga do que falta, sem esperar: ao terminar, a chave entra em `carregadas` ou, se falhou, vira fato no
   * começo do próximo `aplicar`. Uma chave já carregada ou falha com o mesmo caminho não é disparada de novo, nem uma
   * em andamento (com qualquer caminho: a de outro caminho termina antes, e um tick seguinte troca), nem uma que o
   * vMix deixou sem resposta neste `aplicar`.
   */
  private preCarregar(cargas: readonly Carga[]): void {
    for (const { chave, caminho } of cargas) {
      if (this.carregadas.get(chave) === caminho || this.cargasFalhas.get(chave) === caminho) continue;
      if (this.emAndamento.has(chave) || this.falhasADrenar.has(chave) || this.semResposta.has(chave)) continue;
      void this.disparar(chave, caminho);
    }
  }

  /**
   * Chama `carregar` (já, na ordem das chamadas) e acompanha a carga em `emAndamento` até terminar. A promessa
   * devolvida nunca rejeita (nem se a porta lançar na hora); o resultado fica em `carregadas` ou `falhasADrenar`, se a
   * época ainda for a do disparo. Com o vMix sem resposta não fica em nenhum: a chave é disparada de novo depois. A
   * chave carregada com outro caminho é descarregada antes (sem esperar, erro ignorado): no adaptador, a descarga tira
   * todo input da chave e entra na fila antes da carga.
   */
  private disparar(chave: string, caminho: string): Promise<void> {
    const anterior = this.carregadas.get(chave);
    if (anterior !== undefined && anterior !== caminho) {
      this.carregadas.delete(chave);
      // Ignorado: no pior caso o arquivo antigo fica carregado no vMix.
      void (async () => this.portas.vmix.descarregar(chave))().catch(() => undefined);
    }
    const epoca = this.epoca;
    const carga = (async () => this.portas.vmix.carregar(chave, caminho))().then(
      () => this.concluirCarga(chave, caminho, epoca, 'carregou'),
      (erro: unknown) =>
        this.concluirCarga(chave, caminho, epoca, erro instanceof VmixSemResposta ? 'semResposta' : 'falhou'),
    );
    this.emAndamento.set(chave, { caminho, carga });
    return carga;
  }

  private concluirCarga(
    chave: string,
    caminho: string,
    epoca: number,
    resultado: 'carregou' | 'falhou' | 'semResposta',
  ): void {
    if (epoca !== this.epoca) return; // disparada antes de `redefinir`: ignorada
    this.emAndamento.delete(chave);
    if (resultado === 'carregou') this.carregadas.set(chave, caminho);
    else if (resultado === 'falhou') this.falhasADrenar.set(chave, caminho);
    else this.semResposta.add(chave); // descartada, sem virar fato; o próximo `aplicar` a dispara de novo
  }

  private async aplicarFonte(
    segmento: Segmento,
    inputsSemSinal: ReadonlySet<string>,
    agora: Instante,
    resultado: ResultadoAplicacao,
  ): Promise<void> {
    const fonte = segmento.fonte;
    const pedido = rotulo(fonte);
    // A contingência da regra "quase no fim" foi decidida para outro fim, e agora sobra tempo (a reserva voltou a ter o
    // fim dela): o arquivo volta, na posição do relógio. Com o fim mudado e ainda perto, a contingência só fica.
    const quaseNoFimDesfeito =
      this.quaseNoFimAte !== null &&
      segmento.fim !== this.quaseNoFimAte &&
      segmento.fim - agora >= this.tempos.retomarMinimoRestanteMs;
    if (pedido === this.aplicada && !this.retentarFixa(fonte, agora) && !quaseNoFimDesfeito) return;
    // R6: antes da grade, sem nada aplicado ainda (serviço recém-iniciado), a Rede Minas já está no ar e o
    // playout não mexe. Depois da grade ela sempre vai (o serviço pode ter reiniciado no meio do último item),
    // e depois de `retomar()` também (o estado do vMix é desconhecido).
    const antesDaGrade = segmento.inicio === -Infinity;
    if (fonte.tipo === 'redeMinas' && antesDaGrade && this.aplicada === null && !this.forcarReentrada) return;
    if (ehArquivo(fonte) && this.cargasFalhas.get(chaveDoArquivo(fonte)) === fonte.caminho) return;
    // Arquivo que não carregou porque o vMix não respondeu (ou cuja carga de outro caminho ainda não terminou): sem
    // corte; o próximo tick carrega de novo (a camada de segurança, só depois de `retentarArquivoMs` sem resposta, já
    // veio no começo do tick).
    if (ehArquivo(fonte) && this.carregadas.get(chaveDoArquivo(fonte)) !== fonte.caminho) return;

    const natural = agora - segmento.inicio < TOLERANCIA_NATURAL_MS;
    const transicao = natural ? segmento.entrada : CORTE;

    if (ehFixa(fonte)) {
      // Só conta como aplicada com algo seguro no ar (a fixa ou a tela); senão tenta de novo no próximo tick.
      this.fixaTentadaEm = agora;
      if (await this.colocarFixo(fonte.tipo, transicao, agora, resultado, pedido)) this.marcarAplicada(pedido);
      return;
    }

    if (fonte.tipo === 'live') {
      // Uma tela congelada nunca vai ao ar: a live já aplicada fica nos 15 s de imagem parada (retornou acima), mas
      // não se corta para uma que não está no ar. Fica a camada que estiver no ar (a reserva da própria live, a
      // contingência ou a tela); sem nenhuma, a contingência. Não é falha do vMix (sem `liveFalhou`); a live segue
      // não aplicada e é tentada de novo no próximo tick, então entra quando o sinal voltar.
      if (inputsSemSinal.has(fonte.input)) {
        if (!this.camadaDeSegurancaNoAr() && !this.reservaDaLiveNoAr(fonte.itemId)) {
          await this.colocarFixo('contingencia', CORTE, agora, resultado);
        }
        return;
      }
      try {
        await this.colocar({ tipo: 'srt', input: fonte.input }, transicao, 0);
        this.marcarAplicada(pedido);
        this.livesEmFalha.delete(fonte.itemId);
      } catch (erro) {
        // vMix sem resposta: a live é tentada de novo no próximo tick, sem ocorrência; a camada de segurança, só
        // depois de `retentarArquivoMs` sem resposta (`segurarSemResposta`).
        if (erro instanceof VmixSemResposta) {
          this.registrarSemResposta(pedido, agora);
          return;
        }
        // A live não conta como aplicada (tenta de novo a cada tick); enquanto isso, nada de quadro congelado:
        // contingência por baixo, uma vez (se ela falhar, a tela de segurança; se nem a tela entrar, as duas são
        // tentadas de novo no próximo tick).
        const posicao = resultado.ocorrencias.length;
        // A reserva da própria live já no ar é melhor que a contingência: segue até a live entrar.
        if (!this.camadaDeSegurancaNoAr() && !this.reservaDaLiveNoAr(fonte.itemId)) {
          await this.colocarFixo('contingencia', CORTE, agora, resultado);
        }
        if (!this.livesEmFalha.has(fonte.itemId)) {
          this.livesEmFalha.add(fonte.itemId);
          // O que ficou no ar só se sabe depois da camada de segurança; a ocorrência da live segue antes das da fonte
          // fixa que essa camada gerou (a ordem de sempre).
          resultado.ocorrencias.splice(posicao, 0, {
            tipo: 'liveFalhou',
            input: fonte.input,
            noAr: this.camadaNoAr(fonte.itemId),
            em: agora,
          });
        }
      }
      return;
    }

    const chave = chaveDoArquivo(fonte);

    // Retomada (não natural) de um arquivo quase no fim: contingência no lugar até o próximo segmento.
    if (!natural && segmento.fim - agora < this.tempos.retomarMinimoRestanteMs) {
      const contingenciaNoAr = await this.colocarFixo('contingencia', CORTE, agora, resultado);
      if (this.arquivoEmFalha?.chave === chave) {
        // O corte para este arquivo já vinha falhando: a contingência não esconde a falha, o arquivo vira fato (a
        // linha encerra o item e o registro mostra "falhou"). Sem isto, `marcarAplicada` zeraria a sequência.
        this.arquivoEmFalha = null;
        this.darComoFalho(chave, fonte.caminho, agora, resultado);
      } else if (contingenciaNoAr) {
        this.marcarAplicada(pedido);
        this.quaseNoFimAte = segmento.fim;
      }
      return;
    }

    // Nova tentativa depois de um corte que falhou: sempre corte, na posição do relógio (a partir de onde o arquivo
    // entra: o corte do começo).
    const retentando = this.arquivoEmFalha?.chave === chave;
    const inicioMs = inicioDoArquivo(fonte);
    try {
      if (retentando) await this.colocar({ tipo: 'carregado', chave }, CORTE, inicioMs + agora - segmento.inicio);
      else await this.colocar({ tipo: 'carregado', chave }, transicao, inicioMs + (natural ? 0 : agora - segmento.inicio));
      this.marcarAplicada(pedido);
    } catch (erro) {
      // vMix sem resposta: não começa nem avança a sequência de falhas do arquivo (`arquivoEmFalha`); o arquivo segue
      // pedido e é tentado de novo no próximo tick, na posição do relógio. A camada de segurança, só depois de
      // `retentarArquivoMs` sem resposta (`segurarSemResposta`).
      if (erro instanceof VmixSemResposta) {
        this.registrarSemResposta(pedido, agora);
        return;
      }
      await this.arquivoNaoEntrou(chave, fonte.caminho, agora, resultado);
    }
  }

  /**
   * Corte para arquivo que o vMix recusou. Carregado: camada de segurança por baixo (se nenhuma está no ar), o arquivo
   * segue não aplicado e é tentado de novo a cada tick; só depois de `retentarArquivoMs` de recusas seguidas vira o
   * fato `arquivoFalhou` (uma vez). Não carregado (só se um `redefinir` chegou durante o corte): vira o fato na hora.
   */
  private async arquivoNaoEntrou(
    chave: string,
    caminho: string,
    agora: Instante,
    resultado: ResultadoAplicacao,
  ): Promise<void> {
    if (this.carregadas.get(chave) !== caminho) {
      this.darComoFalho(chave, caminho, agora, resultado);
      return;
    }
    const falha = this.arquivoEmFalha?.chave === chave ? this.arquivoEmFalha : { chave, desde: agora };
    this.arquivoEmFalha = falha;
    if (!this.camadaDeSegurancaNoAr()) await this.colocarFixo('contingencia', CORTE, agora, resultado);
    if (agora - falha.desde >= this.tempos.retentarArquivoMs) {
      this.arquivoEmFalha = null;
      this.darComoFalho(chave, caminho, agora, resultado);
    }
  }

  /** A chave não é mais tentada com este caminho (nem carga nem corte) e vira o fato `arquivoFalhou` dele. */
  private darComoFalho(chave: string, caminho: string, agora: Instante, resultado: ResultadoAplicacao): void {
    this.cargasFalhas.set(chave, caminho);
    resultado.fatos.push(falhaDaChave(chave, caminho, agora));
  }

  /** Contingência ou tela de segurança já no ar (posta pelo executor). */
  private camadaDeSegurancaNoAr(): boolean {
    return this.noAr?.tipo === 'fixo' && this.noAr.papel !== 'redeMinas';
  }

  /** A reserva (arquivo carregado) deste item de live é o que está no ar. */
  private reservaDaLiveNoAr(itemId: string): boolean {
    return this.noAr?.tipo === 'carregado' && this.noAr.chave === chaveCarga(itemId, 'reserva');
  }

  /** O que está no ar de seguro, para a ocorrência da live que não entrou. */
  private camadaNoAr(itemId: string): CamadaNoAr {
    if (this.reservaDaLiveNoAr(itemId)) return 'reserva';
    if (this.noAr?.tipo === 'fixo' && this.noAr.papel === 'contingencia') return 'contingencia';
    return this.telaNoAr() ? 'telaSeguranca' : 'nada';
  }

  private telaNoAr(): boolean {
    return this.noAr?.tipo === 'fixo' && this.noAr.papel === 'telaSeguranca';
  }

  /** A fonte fixa pedida já foi dada como aplicada, mas é a tela que está no ar: tenta de novo a cada intervalo. */
  private retentarFixa(fonte: Fonte, agora: Instante): boolean {
    return ehFixa(fonte) && this.telaNoAr() && agora - this.fixaTentadaEm >= this.tempos.retentarFonteFixaMs;
  }

  private marcarAplicada(pedido: string): void {
    this.aplicada = pedido;
    this.forcarReentrada = false;
    this.arquivoEmFalha = null;
    this.semRespostaDesde = null;
    this.quaseNoFimAte = null;
  }

  /**
   * Input fixo; se falhar, a tela de segurança (sem novo corte se ela já está no ar) e uma ocorrência por
   * sequência de falhas. Devolve se algo seguro foi ao ar: a fixa ou a tela. Nunca lança. Com o vMix sem resposta
   * (na fixa ou na tela), devolve `false` sem ocorrência: quem chamou tenta de novo no próximo tick. A exceção vem com
   * `pedido`, o rótulo do pedido da grade que a fixa atende (ela mesma, ou o arquivo ou a live que ela protege como
   * camada de segurança): com ele sem resposta há `retentarArquivoMs`, a fixa sem resposta conta como falha dela e
   * segue para a tela.
   */
  private async colocarFixo(
    papel: PapelFixo,
    transicao: Transicao,
    agora: Instante,
    resultado: ResultadoAplicacao,
    pedido?: string,
  ): Promise<boolean> {
    try {
      await this.colocar({ tipo: 'fixo', papel }, transicao, 0);
      return true;
    } catch (erro) {
      if (erro instanceof VmixSemResposta) {
        if (pedido === undefined || this.registrarSemResposta(pedido, agora) < this.tempos.retentarArquivoMs) {
          return false;
        }
      }
      let telaNoAr = this.telaNoAr();
      if (!telaNoAr) {
        try {
          await this.colocar(TELA, CORTE, 0);
          telaNoAr = true;
        } catch (erroDaTela) {
          // Sem a última camada nada está confirmado no ar; quem chamou tenta de novo no próximo tick. Se foi o vMix
          // que parou de responder, a ocorrência espera: a falha da fixa volta a ser vista na próxima tentativa.
          if (erroDaTela instanceof VmixSemResposta) return false;
        }
      }
      if (!this.fixasEmFalha.has(papel)) {
        this.fixasEmFalha.add(papel);
        resultado.ocorrencias.push({ tipo: 'fonteFixaFalhou', papel, telaNoAr, em: agora });
      }
      return telaNoAr;
    }
  }

  private async colocar(fonte: FonteVmix, transicao: Transicao, posicaoMs: number): Promise<void> {
    await this.portas.vmix.colocarNoAr(fonte, transicao, posicaoMs);
    this.noAr = fonte;
    // Algo além da tela entrou: acabam as sequências de falha das fontes fixas.
    if (fonte.tipo !== 'fixo' || fonte.papel !== 'telaSeguranca') this.fixasEmFalha.clear();
  }

  /**
   * Descarrega o que não precisa mais estar carregado e não está no ar (erro ignorado). Só olha `carregadas`, então
   * nunca uma chave em andamento: se ela terminar e não for mais necessária, um tick seguinte a descarrega. Com
   * qualquer carga em andamento não descarrega nada: no adaptador a descarga entraria na fila atrás dela (até ~32 s
   * para um arquivo que não abre) e seguraria o tick. As sobras ficam em `carregadas` até um tick sem carga em
   * andamento.
   */
  private async descarregarSobras(cargas: readonly Carga[]): Promise<void> {
    if (this.emAndamento.size > 0) return;
    const necessarias = new Set(cargas.map((c) => c.chave));
    const chaveNoAr = this.noAr?.tipo === 'carregado' ? this.noAr.chave : null;
    for (const chave of [...this.carregadas.keys()]) {
      if (necessarias.has(chave) || chave === chaveNoAr) continue;
      this.carregadas.delete(chave);
      try {
        await this.portas.vmix.descarregar(chave);
      } catch {
        // Ignorado: no pior caso o arquivo fica carregado no vMix.
      }
    }
  }

  /**
   * GCs pela diferença: todas as saídas juntas e, terminadas elas, todas as entradas juntas (com o NTV-GC fora, a
   * fase leva cerca de dois timeouts, não um por GC). Só entram com a fonte própria do item de fato no ar (não
   * sobre a contingência posta no lugar de um arquivo quase no fim, nem com a troca de fonte falhando). Um GC
   * que falhou ao entrar só é tentado de novo depois de sair de `desejado.gcs`; um que falhou ao sair é
   * tentado de novo a cada `retentarGcMs` (não a cada tick, para um NTV-GC fora não segurar todos os ticks).
   * Depois de `redefinir`, um GC "a confirmar" que é desejado recebe `entrar` mesmo contado como no ar (o NTV-GC
   * pode tê-lo perdido ou nunca o ter recebido); o que não é desejado sai pelo caminho normal. As ocorrências saem
   * na ordem dos GCs (a de sempre), não na ordem em que as chamadas terminam.
   */
  private async aplicarGcs(desejado: EstadoDesejado, agora: Instante, resultado: ResultadoAplicacao): Promise<void> {
    const desejados = new Set(desejado.gcs);
    const fontePropriaNoAr = this.noAr !== null && rotuloVmix(this.noAr) === rotulo(desejado.segmento.fonte);
    const queridos = fontePropriaNoAr ? desejados : new Set<string>();

    for (const id of [...this.gcsFalhos]) if (!desejados.has(id)) this.gcsFalhos.delete(id);

    const saidas = [...this.gcsNoAr].filter((id) => {
      // O GC voltou a ser desejado sem ter saído: segue no ar e a sequência de falhas de saída continua (só um
      // `sair` bem-sucedido a encerra), senão uma nova queda geraria outro `gcPreso` para a mesma falha.
      if (queridos.has(id)) return false;
      const tentativa = this.gcsPresos.get(id);
      return tentativa === undefined || agora - tentativa >= this.tempos.retentarGcMs;
    });
    const saiu = await Promise.allSettled(saidas.map(async (id) => this.portas.gc.sair(id)));
    saidas.forEach((id, i) => {
      if (saiu[i].status === 'fulfilled') {
        this.gcsNoAr.delete(id);
        this.gcsAConfirmar.delete(id);
        this.gcsPresos.delete(id);
        return;
      }
      // O GC continua contado como no ar; a saída é tentada de novo depois do intervalo.
      if (!this.gcsPresos.has(id)) resultado.ocorrencias.push({ tipo: 'gcPreso', gcPadraoId: id, em: agora });
      this.gcsPresos.set(id, agora);
    });

    const entradas = [...queridos].filter(
      (id) => !((this.gcsNoAr.has(id) && !this.gcsAConfirmar.has(id)) || this.gcsFalhos.has(id)),
    );
    const entrou = await Promise.allSettled(entradas.map(async (id) => this.portas.gc.entrar(id)));
    entradas.forEach((id, i) => {
      if (entrou[i].status === 'fulfilled') {
        this.gcsNoAr.add(id);
        this.gcsAConfirmar.delete(id);
        return;
      }
      this.gcsFalhos.add(id);
      resultado.ocorrencias.push({ tipo: 'gcFalhou', gcPadraoId: id, itemId: desejado.segmento.itemId, em: agora });
    });
  }

  /**
   * Gravação pela diferença de id: para a atual (se houver) e inicia a pedida (se houver), então dois itens
   * seguidos com `gravar` dão duas gravações. Cada passo só muda o estado aplicado se der certo; o que faltar
   * é tentado no próximo tick. Com a gravação desconhecida (depois de `redefinir`), um só comando leva ao estado
   * pedido: `parar` se nada deve gravar, `iniciar` se algo deve (nunca parar antes de iniciar, para não cortar uma
   * gravação em curso do mesmo item); ambos são idempotentes nas portas.
   */
  private async aplicarGravacao(
    desejada: string | null,
    agora: Instante,
    resultado: ResultadoAplicacao,
  ): Promise<void> {
    const atual = this.gravacao;
    if (desejada === atual) return;
    try {
      if (atual === GRAVACAO_DESCONHECIDA) {
        if (desejada === null) await this.portas.vmix.pararGravacao();
        else await this.portas.vmix.iniciarGravacao();
        this.gravacao = desejada;
        return;
      }
      if (atual !== null) {
        await this.portas.vmix.pararGravacao();
        this.gravacao = null;
      }
      if (desejada !== null) {
        await this.portas.vmix.iniciarGravacao();
        this.gravacao = desejada;
      }
    } catch {
      resultado.ocorrencias.push({ tipo: 'gravacaoFalhou', em: agora });
    }
  }
}
