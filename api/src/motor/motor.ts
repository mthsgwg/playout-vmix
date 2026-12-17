import { Avisador, Aviso } from './avisador';
import { planoNominal } from './conflitos';
import { conferirEdicao, EdicaoRecusada } from './edicao';
import { estadoDesejado, fimDosGcsEm } from './estado-desejado';
import { Executor } from './executor';
import { linhaDoTempo } from './linha-do-tempo';
import { Portas } from './portas';
import {
  LinhaRegistro,
  LinhaRegistroGc,
  registro as montarRegistro,
  registroDeGcs as montarRegistroDeGcs,
} from './registro';
import { Fato, GradeDoDia, Instante, Linha, TEMPOS_PADRAO, Tempos } from './tipos';
import { validarGrade } from './validar-grade';

/**
 * Depois do fim da grade, quanto esperar o ar ficar limpo (Rede Minas no ar, nenhum GC, gravação parada) antes de dar o
 * motor por encerrado de qualquer jeito.
 */
export const PRAZO_PARA_FECHAR_A_GRADE_MS = 30 * 60_000;

export interface PortaAvisos {
  /** `data` é a da grade a que o aviso pertence (AAAA-MM-DD). */
  enviar(aviso: Aviso, data: string): Promise<void>;
}

export interface PortasMotor extends Portas {
  avisos: PortaAvisos;
}

/** O que o serviço guardou de uma grade em andamento, para o motor que nasce depois de um reinício continuar dela. */
export interface SementesMotor {
  fatos: readonly Fato[];
  avisosEmitidos: readonly string[];
  manual: boolean;
}

export interface OpcoesMotor {
  sementes?: SementesMotor;
  /** Chamado a cada fato novo (não para as sementes), na ordem. */
  aoAcrescentarFatos?: (fatos: readonly Fato[]) => void;
}

/** Lança o erro de grade inválida (`validarGrade`), com os tipos dos problemas. */
function exigirGradeValida(grade: GradeDoDia): void {
  const problemas = validarGrade(grade);
  if (problemas.length > 0) {
    throw new Error(`grade inválida: ${[...new Set(problemas.map((p) => p.tipo))].join(', ')}`);
  }
}

/** Inputs SRT das lives da grade, sem repetição. */
function inputsSrtDa(grade: GradeDoDia): string[] {
  return [...new Set(grade.itens.flatMap((item) => (item.tipo === 'live' ? [item.inputSrt] : [])))];
}

/** GCs que a grade pode pôr no ar, sem repetição. */
function gcsDa(grade: GradeDoDia): string[] {
  return [...new Set(grade.itens.flatMap((item) => item.gcs.map((gc) => gc.gcPadraoId)))];
}

/**
 * Orquestra um dia de grade: guarda os fatos observados, projeta a linha do tempo e, a cada tick, aplica nas
 * portas o que deve estar no ar e envia os avisos da situação. Uma instância por grade do dia.
 *
 * Nasce das `sementes` quando o serviço reinicia no meio da grade: os fatos guardados (o sinal de cada input volta a
 * ser o último guardado, então a live que já estava no ar continua e a reserva não entra por cima), os avisos já
 * enviados (não saem de novo) e o manual. A grade armada pode ser editada em andamento (`trocarGrade`).
 */
export class Motor {
  private readonly _fatos: Fato[] = [];
  /** Último sinal registrado de cada input SRT (para não registrar repetição). */
  private readonly ultimoSinal = new Map<string, boolean>();
  /** O `fim` do último vídeo da contingência anotado (das sementes: o do último fato de vídeo); `null` se não houve. */
  private ultimoFimDoVideo: Instante | null = null;
  private _grade: GradeDoDia;
  /** Inputs SRT das lives da grade. */
  private inputsSrt: readonly string[];
  /** Linha do tempo com os fatos atuais; `null` depois que um fato novo (ou a grade nova) a invalidou. */
  private linhaEmCache: Linha | null = null;
  private nominal: Linha;
  private readonly executor: Executor;
  private readonly avisador: Avisador;
  private readonly aoAcrescentarFatos?: (fatos: readonly Fato[]) => void;
  private tickEmAndamento = false;

  constructor(
    grade: GradeDoDia,
    private readonly portas: PortasMotor,
    private readonly tempos: Tempos = TEMPOS_PADRAO,
    opcoes: OpcoesMotor = {},
  ) {
    exigirGradeValida(grade);
    this._grade = grade;
    this.nominal = planoNominal(grade, tempos);
    this.inputsSrt = inputsSrtDa(grade);
    this.executor = new Executor(portas, tempos, gcsDa(grade));
    const sementes = opcoes.sementes;
    this.avisador = new Avisador(grade, tempos, sementes?.avisosEmitidos ?? []);
    this.aoAcrescentarFatos = opcoes.aoAcrescentarFatos;
    if (sementes) {
      this._fatos.push(...sementes.fatos);
      for (const fato of sementes.fatos) {
        if (fato.tipo === 'sinal') this.ultimoSinal.set(fato.input, fato.presente);
        else if (fato.tipo === 'videoDaContingencia') this.ultimoFimDoVideo = fato.fim;
      }
      if (sementes.manual) this.executor.assumirManual();
    }
  }

  /** A grade em vigor (a do construtor ou a da última edição aceita). */
  get grade(): GradeDoDia {
    return this._grade;
  }

  /**
   * Edição da grade armada em andamento: só muda o que ainda não começou (`conferirEdicao`, com os fatos até aqui).
   * Grade inválida lança o erro do construtor; a edição com problemas lança `EdicaoRecusada`; nos dois casos nada muda.
   * Aceita, a linha passa a ser a da grade nova, e o próximo tick a aplica: o executor troca o arquivo que mudou (mesmo
   * já pré-carregado), e a falha de um arquivo antigo não vale para o novo. Os fatos ficam (só se acrescentam), e o
   * executor não é redefinido: o que está no ar não é mexido.
   */
  trocarGrade(nova: GradeDoDia, agora: Instante): void {
    exigirGradeValida(nova);
    const problemas = conferirEdicao(this._grade, nova, this._fatos, this.tempos, agora);
    if (problemas.length > 0) throw new EdicaoRecusada(problemas);
    this._grade = nova;
    this.nominal = planoNominal(nova, this.tempos);
    this.inputsSrt = inputsSrtDa(nova);
    this.avisador.trocarGrade(nova);
    this.executor.acrescentarGcsDaGrade(gcsDa(nova));
    this.linhaEmCache = null;
  }

  /** Registra o sinal do input como fato, só se mudou em relação ao último registrado desse input. */
  observarSinal(input: string, presente: boolean, em: Instante): void {
    if (this.ultimoSinal.get(input) === presente) return;
    this.ultimoSinal.set(input, presente);
    this.acrescentar([{ tipo: 'sinal', input, presente, em }]);
  }

  /**
   * Registra o vídeo da vez da lista da contingência (começou em `inicio`, acaba em `fim`, lido em `em`) como fato, só
   * se o fim mudou mais de `fimDoVideoMudouMs` em relação ao último anotado: o vMix devolve a posição e a duração com
   * pequenas oscilações a cada leitura, e cada fato novo recalcula a linha do tempo e vai para o banco. O primeiro
   * vídeo sempre é anotado. Quem chama é que lê o vídeo, a cada tick em que a contingência está no ar.
   */
  observarVideoDaContingencia(inicio: Instante, fim: Instante, em: Instante): void {
    const mudou =
      this.ultimoFimDoVideo === null || Math.abs(fim - this.ultimoFimDoVideo) > this.tempos.fimDoVideoMudouMs;
    if (!mudou) return;
    this.ultimoFimDoVideo = fim;
    this.acrescentar([{ tipo: 'videoDaContingencia', inicio, fim, em }]);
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
      const desejado = estadoDesejado(this._grade, this.linhaAtual(), agora, this.tempos, this.inputsSemSinal());
      const { fatos, ocorrencias } = await this.executor.aplicar(desejado, agora);
      this.acrescentar(fatos);
      const avisos = this.avisador.avaliar(this.linhaAtual(), this._fatos, agora, ocorrencias);
      for (const aviso of avisos) this.enviar(aviso);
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
    const fimDaGrade = Math.max(...this.linhaAtual().janelas.map((janela) => janela.fim));
    if (agora < fimDaGrade) return false;
    if (agora >= fimDaGrade + PRAZO_PARA_FECHAR_A_GRADE_MS) return true;
    return this.executor.redeMinasNoAr && this.executor.gcsContadosNoAr.length === 0 && this.executor.gravacaoParada;
  }

  /**
   * Linha do tempo com os fatos até aqui: uma cópia, que quem chama pode mexer sem afetar o motor (por dentro, o motor
   * usa o cache, `linhaAtual`).
   */
  linha(): Linha {
    return structuredClone(this.linhaAtual());
  }

  /**
   * Os GCs que o executor conta como no ar (`gcsContadosNoAr`), em ordem de id, cada um com o fim da ação que o põe no
   * ar em `agora` (`fimDosGcsEm`). `ate` é `null` no GC sem ação valendo agora: o preso, cuja saída falhou, e o que
   * `estadoDesconhecido` deu como talvez no ar até o próximo tick.
   */
  gcsNoAr(agora: Instante): Array<{ gcPadraoId: string; ate: Instante | null }> {
    const fins = fimDosGcsEm(this._grade, this.linhaAtual(), agora);
    return [...this.executor.gcsContadosNoAr]
      .sort()
      .map((gcPadraoId) => ({ gcPadraoId, ate: fins.get(gcPadraoId) ?? null }));
  }

  /**
   * Cópia dos fatos registrados até aqui (sinais que mudaram, falhas de arquivo e o vídeo da contingência quando o fim
   * dele muda), na ordem em que chegaram.
   */
  fatos(): Fato[] {
    return [...this._fatos];
  }

  /** O último sinal observado de cada input SRT da grade; `null` se nunca foi observado. */
  sinais(): Array<{ input: string; presente: boolean | null }> {
    return this.inputsSrt.map((input) => ({ input, presente: this.ultimoSinal.get(input) ?? null }));
  }

  registro(agora: Instante): LinhaRegistro[] {
    return montarRegistro(this._grade, this.linhaAtual(), this.nominal, agora);
  }

  /** Os GCs dos itens já terminados: o previsto (plano nominal) e quando de fato estiveram no ar. */
  registroDeGcs(agora: Instante): LinhaRegistroGc[] {
    return montarRegistroDeGcs(this._grade, this.linhaAtual(), this.nominal, agora);
  }

  /** A linha do tempo em cache, sem copiar; recalculada só quando há fato novo (ou grade nova). Não sai do motor. */
  private linhaAtual(): Linha {
    this.linhaEmCache ??= linhaDoTempo(this._grade, this._fatos, this.tempos);
    return this.linhaEmCache;
  }

  /** Inputs SRT da grade cujo último sinal observado não é presente (nunca observado conta como sem sinal). */
  private inputsSemSinal(): Set<string> {
    return new Set(this.inputsSrt.filter((input) => this.ultimoSinal.get(input) !== true));
  }

  /** Fatos novos: entram no fim (nunca se apagam), invalidam a linha em cache e vão para `aoAcrescentarFatos`. */
  private acrescentar(fatos: readonly Fato[]): void {
    if (fatos.length === 0) return;
    this._fatos.push(...fatos);
    this.linhaEmCache = null;
    this.aoAcrescentarFatos?.(fatos);
  }

  /**
   * Entrega o aviso sem esperar: a porta de avisos nunca segura o tick, que comanda o ar. Erro ignorado (rejeição
   * ou lançado na hora); a fila e as novas tentativas ficam no adaptador (Plano 2).
   */
  private enviar(aviso: Aviso): void {
    try {
      this.portas.avisos.enviar(aviso, this.grade.data).catch(() => undefined);
    } catch {
      // Ignorado, como a rejeição.
    }
  }
}
