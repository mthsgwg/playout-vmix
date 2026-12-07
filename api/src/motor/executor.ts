import { Carga, EstadoDesejado, chaveCarga } from './estado-desejado';
import { FonteVmix, Portas, rotuloVmix } from './portas';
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

function chaveDoArquivo(fonte: FonteArquivo): string {
  return chaveCarga(fonte.itemId, fonte.tipo === 'gravado' ? 'item' : 'reserva');
}

/** Fato de falha a partir da chave `<itemId>:<alvo>` (inverso de `chaveCarga`). */
function falhaDaChave(chave: string, em: Instante): Fato {
  const separador = chave.lastIndexOf(':');
  const alvo = chave.slice(separador + 1) === 'reserva' ? 'reserva' : 'item';
  return { tipo: 'arquivoFalhou', itemId: chave.slice(0, separador), alvo, em };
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
 * cada falha vira um fato (arquivo) ou uma ocorrência (o resto), devolvidos em `aplicar`.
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
  /** O que o executor colocou no ar por último com sucesso (inclui contingência e tela de segurança). */
  private noAr: FonteVmix | null = null;
  private readonly carregadas = new Set<string>();
  private readonly cargasFalhas = new Set<string>();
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
    private readonly gcsDaGrade: readonly string[] = [],
  ) {}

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
   */
  redefinir(): void {
    this.aplicada = null;
    this.forcarReentrada = true;
    this.noAr = null;
    this.carregadas.clear();
    this.gcsFalhos.clear();
    this.gcsPresos.clear();
    this.livesEmFalha.clear();
    this.fixasEmFalha.clear();
    this.arquivoEmFalha = null;
    this.fixaTentadaEm = -Infinity;
    for (const id of this.gcsDaGrade) this.gcsNoAr.add(id);
    this.gcsAConfirmar.clear();
    for (const id of this.gcsNoAr) this.gcsAConfirmar.add(id);
    this.gravacao = GRAVACAO_DESCONHECIDA;
  }

  async aplicar(desejado: EstadoDesejado, agora: Instante): Promise<ResultadoAplicacao> {
    const resultado: ResultadoAplicacao = { fatos: [], ocorrencias: [] };
    if (this._manual) return resultado;

    // O corte vem logo depois do arquivo que ele usa: nenhuma outra chamada (carga, GC) o atrasa. Cada fase é um
    // `await` (o vMix pode demorar): se `assumirManual()` chegar no meio, as fases seguintes não rodam.
    await this.carregarArquivoDoSegmento(desejado.segmento, agora, resultado);
    if (this._manual) return resultado;
    await this.aplicarFonte(desejado.segmento, desejado.inputsSemSinal, agora, resultado);
    if (this._manual) return resultado;
    await this.preCarregar(desejado.preCarregar, agora, resultado);
    if (this._manual) return resultado;
    await this.descarregarSobras(desejado.preCarregar);
    if (this._manual) return resultado;
    await this.aplicarGcs(desejado, agora, resultado);
    if (this._manual) return resultado;
    await this.aplicarGravacao(desejado.gravacaoId, agora, resultado);
    return resultado;
  }

  /** Só o arquivo (gravado ou reserva) do segmento atual, se ainda não carregado nem falho. */
  private async carregarArquivoDoSegmento(
    segmento: Segmento,
    agora: Instante,
    resultado: ResultadoAplicacao,
  ): Promise<void> {
    const fonte = segmento.fonte;
    if (!ehArquivo(fonte)) return;
    await this.preCarregar([{ chave: chaveDoArquivo(fonte), caminho: fonte.caminho }], agora, resultado);
  }

  /** Carrega o que falta; uma chave que falhou vira um fato uma vez e nunca é tentada de novo. */
  private async preCarregar(cargas: readonly Carga[], agora: Instante, resultado: ResultadoAplicacao): Promise<void> {
    for (const { chave, caminho } of cargas) {
      if (this.carregadas.has(chave) || this.cargasFalhas.has(chave)) continue;
      try {
        await this.portas.vmix.carregar(chave, caminho);
        this.carregadas.add(chave);
      } catch {
        this.darComoFalho(chave, agora, resultado);
      }
    }
  }

  private async aplicarFonte(
    segmento: Segmento,
    inputsSemSinal: ReadonlySet<string>,
    agora: Instante,
    resultado: ResultadoAplicacao,
  ): Promise<void> {
    const fonte = segmento.fonte;
    const pedido = rotulo(fonte);
    if (pedido === this.aplicada && !this.retentarFixa(fonte, agora)) return;
    // R6: antes da grade, sem nada aplicado ainda (serviço recém-iniciado), a Rede Minas já está no ar e o
    // playout não mexe. Depois da grade ela sempre vai (o serviço pode ter reiniciado no meio do último item),
    // e depois de `retomar()` também (o estado do vMix é desconhecido).
    const antesDaGrade = segmento.inicio === -Infinity;
    if (fonte.tipo === 'redeMinas' && antesDaGrade && this.aplicada === null && !this.forcarReentrada) return;
    if (ehArquivo(fonte) && this.cargasFalhas.has(chaveDoArquivo(fonte))) return;

    const natural = agora - segmento.inicio < TOLERANCIA_NATURAL_MS;
    const transicao = natural ? segmento.entrada : CORTE;

    if (ehFixa(fonte)) {
      // Só conta como aplicada com algo seguro no ar (a fixa ou a tela); senão tenta de novo no próximo tick.
      this.fixaTentadaEm = agora;
      if (await this.colocarFixo(fonte.tipo, transicao, agora, resultado)) this.marcarAplicada(pedido);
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
      } catch {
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
        this.darComoFalho(chave, agora, resultado);
      } else if (contingenciaNoAr) {
        this.marcarAplicada(pedido);
      }
      return;
    }

    // Nova tentativa depois de um corte que falhou: sempre corte, na posição do relógio.
    const retentando = this.arquivoEmFalha?.chave === chave;
    try {
      if (retentando) await this.colocar({ tipo: 'carregado', chave }, CORTE, agora - segmento.inicio);
      else await this.colocar({ tipo: 'carregado', chave }, transicao, natural ? 0 : agora - segmento.inicio);
      this.marcarAplicada(pedido);
    } catch {
      await this.arquivoNaoEntrou(chave, agora, resultado);
    }
  }

  /**
   * Corte para arquivo que falhou. Carregado: camada de segurança por baixo (se nenhuma está no ar), o arquivo
   * segue não aplicado e é tentado de novo a cada tick; só depois de `retentarArquivoMs` de falhas seguidas
   * vira o fato `arquivoFalhou` (uma vez). Não carregado: vira o fato na hora.
   */
  private async arquivoNaoEntrou(chave: string, agora: Instante, resultado: ResultadoAplicacao): Promise<void> {
    if (!this.carregadas.has(chave)) {
      this.darComoFalho(chave, agora, resultado);
      return;
    }
    const falha = this.arquivoEmFalha?.chave === chave ? this.arquivoEmFalha : { chave, desde: agora };
    this.arquivoEmFalha = falha;
    if (!this.camadaDeSegurancaNoAr()) await this.colocarFixo('contingencia', CORTE, agora, resultado);
    if (agora - falha.desde >= this.tempos.retentarArquivoMs) {
      this.arquivoEmFalha = null;
      this.darComoFalho(chave, agora, resultado);
    }
  }

  /** A chave não é mais tentada (nem carga nem corte) e vira o fato `arquivoFalhou`. */
  private darComoFalho(chave: string, agora: Instante, resultado: ResultadoAplicacao): void {
    this.cargasFalhas.add(chave);
    resultado.fatos.push(falhaDaChave(chave, agora));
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
  }

  /**
   * Input fixo; se falhar, a tela de segurança (sem novo corte se ela já está no ar) e uma ocorrência por
   * sequência de falhas. Devolve se algo seguro foi ao ar: a fixa ou a tela. Nunca lança.
   */
  private async colocarFixo(
    papel: PapelFixo,
    transicao: Transicao,
    agora: Instante,
    resultado: ResultadoAplicacao,
  ): Promise<boolean> {
    try {
      await this.colocar({ tipo: 'fixo', papel }, transicao, 0);
      return true;
    } catch {
      let telaNoAr = this.telaNoAr();
      if (!telaNoAr) {
        try {
          await this.colocar(TELA, CORTE, 0);
          telaNoAr = true;
        } catch {
          // Sem a última camada nada está confirmado no ar; quem chamou tenta de novo no próximo tick.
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

  /** Descarrega o que não precisa mais estar carregado e não está no ar (erro ignorado). */
  private async descarregarSobras(cargas: readonly Carga[]): Promise<void> {
    const necessarias = new Set(cargas.map((c) => c.chave));
    const chaveNoAr = this.noAr?.tipo === 'carregado' ? this.noAr.chave : null;
    for (const chave of [...this.carregadas]) {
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
   * GCs pela diferença, saídas antes das entradas. Só entram com a fonte própria do item de fato no ar (não
   * sobre a contingência posta no lugar de um arquivo quase no fim, nem com a troca de fonte falhando). Um GC
   * que falhou ao entrar só é tentado de novo depois de sair de `desejado.gcs`; um que falhou ao sair é
   * tentado de novo a cada `retentarGcMs` (não a cada tick, para um NTV-GC fora não segurar todos os ticks).
   * Depois de `redefinir`, um GC "a confirmar" que é desejado recebe `entrar` mesmo contado como no ar (o NTV-GC
   * pode tê-lo perdido ou nunca o ter recebido); o que não é desejado sai pelo caminho normal.
   */
  private async aplicarGcs(desejado: EstadoDesejado, agora: Instante, resultado: ResultadoAplicacao): Promise<void> {
    const desejados = new Set(desejado.gcs);
    const fontePropriaNoAr = this.noAr !== null && rotuloVmix(this.noAr) === rotulo(desejado.segmento.fonte);
    const queridos = fontePropriaNoAr ? desejados : new Set<string>();

    for (const id of [...this.gcsFalhos]) if (!desejados.has(id)) this.gcsFalhos.delete(id);

    for (const id of [...this.gcsNoAr]) {
      // O GC voltou a ser desejado sem ter saído: segue no ar e a sequência de falhas de saída continua (só um
      // `sair` bem-sucedido a encerra), senão uma nova queda geraria outro `gcPreso` para a mesma falha.
      if (queridos.has(id)) continue;
      const tentativa = this.gcsPresos.get(id);
      if (tentativa !== undefined && agora - tentativa < this.tempos.retentarGcMs) continue;
      try {
        await this.portas.gc.sair(id);
        this.gcsNoAr.delete(id);
        this.gcsAConfirmar.delete(id);
        this.gcsPresos.delete(id);
      } catch {
        // O GC continua contado como no ar; a saída é tentada de novo depois do intervalo.
        if (tentativa === undefined) resultado.ocorrencias.push({ tipo: 'gcPreso', gcPadraoId: id, em: agora });
        this.gcsPresos.set(id, agora);
      }
    }

    for (const id of queridos) {
      if ((this.gcsNoAr.has(id) && !this.gcsAConfirmar.has(id)) || this.gcsFalhos.has(id)) continue;
      try {
        await this.portas.gc.entrar(id);
        this.gcsNoAr.add(id);
        this.gcsAConfirmar.delete(id);
      } catch {
        this.gcsFalhos.add(id);
        resultado.ocorrencias.push({ tipo: 'gcFalhou', gcPadraoId: id, itemId: desejado.segmento.itemId, em: agora });
      }
    }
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
