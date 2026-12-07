import { Avisador, Aviso } from './avisador';
import { planoNominal } from './conflitos';
import { estadoDesejado } from './estado-desejado';
import { Executor } from './executor';
import { linhaDoTempo } from './linha-do-tempo';
import { Portas } from './portas';
import { LinhaRegistro, registro as montarRegistro } from './registro';
import { Fato, GradeDoDia, Instante, Linha, TEMPOS_PADRAO, Tempos } from './tipos';
import { validarGrade } from './validar-grade';

/**
 * Depois do fim da grade, quanto esperar o ar ficar limpo (Rede Minas no ar, nenhum GC, gravação parada) antes de dar o
 * motor por encerrado de qualquer jeito.
 */
export const PRAZO_PARA_FECHAR_A_GRADE_MS = 30 * 60_000;

export interface PortaAvisos {
  enviar(aviso: Aviso): Promise<void>;
}

export interface PortasMotor extends Portas {
  avisos: PortaAvisos;
}

/**
 * Orquestra um dia de grade: guarda os fatos observados, projeta a linha do tempo e, a cada tick, aplica nas
 * portas o que deve estar no ar e envia os avisos da situação. Uma instância por grade do dia.
 */
export class Motor {
  private readonly _fatos: Fato[] = [];
  /** Último sinal registrado de cada input SRT (para não registrar repetição). */
  private readonly ultimoSinal = new Map<string, boolean>();
  /** Inputs SRT das lives da grade. */
  private readonly inputsSrt: readonly string[];
  /** Linha do tempo com os fatos atuais; `null` depois que um fato novo a invalidou. */
  private linhaEmCache: Linha | null = null;
  private readonly nominal: Linha;
  private readonly executor: Executor;
  private readonly avisador: Avisador;
  private tickEmAndamento = false;

  constructor(
    private readonly grade: GradeDoDia,
    private readonly portas: PortasMotor,
    private readonly tempos: Tempos = TEMPOS_PADRAO,
  ) {
    const problemas = validarGrade(grade);
    if (problemas.length > 0) {
      throw new Error(`grade inválida: ${[...new Set(problemas.map((p) => p.tipo))].join(', ')}`);
    }
    this.nominal = planoNominal(grade, tempos);
    this.inputsSrt = [...new Set(grade.itens.flatMap((item) => (item.tipo === 'live' ? [item.inputSrt] : [])))];
    const gcsDaGrade = [...new Set(grade.itens.flatMap((item) => item.gcs.map((gc) => gc.gcPadraoId)))];
    this.executor = new Executor(portas, tempos, gcsDaGrade);
    this.avisador = new Avisador(grade, tempos);
  }

  /** Registra o sinal do input como fato, só se mudou em relação ao último registrado desse input. */
  observarSinal(input: string, presente: boolean, em: Instante): void {
    if (this.ultimoSinal.get(input) === presente) return;
    this.ultimoSinal.set(input, presente);
    this.acrescentar([{ tipo: 'sinal', input, presente, em }]);
  }

  /**
   * Um passo do relógio. Se o tick anterior ainda está rodando (vMix lento), retorna sem fazer nada. Os avisos
   * são avaliados com a linha já recalculada pelos fatos deste tick, para o texto de uma falha descrever o que
   * entrou no lugar.
   */
  async tick(agora: Instante): Promise<void> {
    if (this.tickEmAndamento) return;
    this.tickEmAndamento = true;
    try {
      const desejado = estadoDesejado(this.grade, this.linha(), agora, this.tempos, this.inputsSemSinal());
      const { fatos, ocorrencias } = await this.executor.aplicar(desejado, agora);
      this.acrescentar(fatos);
      for (const aviso of this.avisador.avaliar(this.linha(), this._fatos, agora, ocorrencias)) this.enviar(aviso);
    } finally {
      this.tickEmAndamento = false;
    }
  }

  /** Se a automação está parada por "assumir manual" (até `retomar`). */
  get manual(): boolean {
    return this.executor.manual;
  }

  assumirManual(): void {
    this.executor.assumirManual();
  }

  retomar(): void {
    this.executor.retomar();
  }

  /**
   * O estado do vMix passou a ser desconhecido (o runtime chama quando o serviço inicia no meio de uma grade, ou
   * quando o vMix volta de uma queda): o próximo tick refaz o que o plano pede, sem mudar o manual.
   */
  estadoDesconhecido(): void {
    this.executor.redefinir();
  }

  /**
   * A grade terminou e o ar já está limpo: passou o fim da linha atual (que segue os fatos, então uma live que
   * acabou mais cedo encerra antes), a Rede Minas está de fato no ar (não só a tela de segurança, que o executor
   * põe no lugar dela quando ela falha e de onde tenta de novo a cada 30 s), nenhum GC conta como no ar (um GC cuja
   * saída falhou é tentado de novo a cada 5 s: §6.6, nunca GC pendurado na Rede Minas) e a gravação está parada (um
   * `parar` que falhou é tentado de novo a cada tick). Se o ar não ficar limpo, o motor desiste
   * `PRAZO_PARA_FECHAR_A_GRADE_MS` depois do fim para o runtime não ficar tentando para sempre.
   */
  encerrado(agora: Instante): boolean {
    const fimDaGrade = Math.max(...this.linha().janelas.map((janela) => janela.fim));
    if (agora < fimDaGrade) return false;
    if (agora >= fimDaGrade + PRAZO_PARA_FECHAR_A_GRADE_MS) return true;
    return this.executor.redeMinasNoAr && this.executor.gcsContadosNoAr.length === 0 && this.executor.gravacaoParada;
  }

  /** Linha do tempo com os fatos até aqui; recalculada só quando há fato novo. */
  linha(): Linha {
    this.linhaEmCache ??= linhaDoTempo(this.grade, this._fatos, this.tempos);
    return this.linhaEmCache;
  }

  /** Fatos registrados até aqui (sinais que mudaram e falhas de arquivo), na ordem em que chegaram. */
  fatos(): readonly Fato[] {
    return this._fatos;
  }

  registro(agora: Instante): LinhaRegistro[] {
    return montarRegistro(this.grade, this.linha(), this.nominal, agora);
  }

  /** Inputs SRT da grade cujo último sinal observado não é presente (nunca observado conta como sem sinal). */
  private inputsSemSinal(): Set<string> {
    return new Set(this.inputsSrt.filter((input) => this.ultimoSinal.get(input) !== true));
  }

  private acrescentar(fatos: readonly Fato[]): void {
    if (fatos.length === 0) return;
    this._fatos.push(...fatos);
    this.linhaEmCache = null;
  }

  /**
   * Entrega o aviso sem esperar: a porta de avisos nunca segura o tick, que comanda o ar. Erro ignorado (rejeição
   * ou lançado na hora); a fila e as novas tentativas ficam no adaptador (Plano 2).
   */
  private enviar(aviso: Aviso): void {
    try {
      this.portas.avisos.enviar(aviso).catch(() => undefined);
    } catch {
      // Ignorado, como a rejeição.
    }
  }
}
