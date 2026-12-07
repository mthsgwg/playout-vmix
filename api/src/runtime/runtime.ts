import { escreverNoLog, Registrador } from '../adaptadores/registrador';
import { AoMudarSinal } from '../adaptadores/vmix/detector-de-sinal';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { GradeDoDia, hora, Instante, Motor, PortasMotor, TEMPOS_PADRAO, Tempos } from '../motor';

/** Ciclo do relógio e leitura do estado do vMix: cada um a cada 250 ms, sem se sobrepor a si mesmo. */
const INTERVALO_CICLO_MS = 250;
const INTERVALO_LEITURA_MS = 250;
/** Sinal de vida externo: um pulso por minuto. */
const INTERVALO_PULSO_MS = 60_000;
/**
 * O pulso só sai se o último ciclo concluído (sem motor) ou o último tick bem-sucedido (com motor) foi há no máximo
 * isto: um ciclo preso, ou um motor cujo tick lança, para o sinal de vida.
 */
const CICLO_RECENTE_MS = 10_000;

export interface FonteDeGrades {
  /** A grade armada de agora, ou `null` se não há. Sem motor, é chamada a cada ciclo (250 ms): precisa ser barata. */
  gradeEm(agora: Instante): GradeDoDia | null;
}

/** O que o runtime usa do detector de sinal (`DetectorDeSinal`). `observar` não é reentrante. */
export interface DetectorDoRuntime {
  observar(e: EstadoVmix, agora: Instante): Promise<void>;
  /** Todo input já tem uma decisão entregue ao `aoMudar`. */
  readonly pronto: boolean;
}

/**
 * Cada chamada a uma porta precisa terminar sozinha (os adaptadores têm timeout): o runtime nunca abandona um tick
 * em andamento, e um ciclo preso faz o sinal de vida parar, que é o alarme.
 */
export interface DependenciasRuntime {
  fonte: FonteDeGrades;
  portas: PortasMotor;
  vmix: { estado(): Promise<EstadoVmix>; removerOrfaos(): Promise<string[]> };
  criarDetector(inputs: readonly string[], aoMudar: AoMudarSinal): DetectorDoRuntime;
  sinalDeVida: { pulsar(): Promise<void> } | null;
  log: Registrador;
  /** Padrão: `TEMPOS_PADRAO`. */
  tempos?: Tempos;
  /** Quanto antes do primeiro item o motor nasce. Padrão: 600_000 (10 min). */
  preparoMs?: number;
  /** Espera máxima pela primeira decisão de sinal das lives antes do primeiro tick. Padrão: 5_000. */
  esperaSinaisMs?: number;
}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/**
 * Uma falha que se repete a cada volta de um laço (a cada 250 ms): vai para o log a primeira da sequência e a volta
 * ao normal, não cada uma.
 */
class SequenciaDeFalhas {
  private emFalha = false;

  constructor(
    private readonly log: Registrador,
    private readonly textoDaFalha: (motivo: string) => string,
    private readonly textoDaVolta: string,
  ) {}

  falhou(erro: unknown): void {
    if (this.emFalha) return;
    this.emFalha = true;
    escreverNoLog(this.log, 'erro', this.textoDaFalha(motivoDe(erro)));
  }

  passou(): void {
    if (!this.emFalha) return;
    this.emFalha = false;
    escreverNoLog(this.log, 'info', this.textoDaVolta);
  }

  esquecer(): void {
    this.emFalha = false;
  }
}

/** O motor da grade em andamento e o que o runtime acompanha dele. */
interface Corrente {
  motor: Motor;
  detector: DetectorDoRuntime;
  data: string;
  criadoEm: Instante;
  inputs: readonly string[];
  /** Os ticks já podem sair: a primeira decisão de sinal chegou, a espera acabou ou não há live. Não volta a fechar. */
  ticksLiberados: boolean;
  /** Instante do último tick que terminou sem lançar; `null` antes do primeiro. */
  ultimoTickOk: Instante | null;
}

/** Início do primeiro item; sem um fixo no começo a grade é inválida e o motor, ao nascer, diz por quê. */
function inicioDaGrade(grade: GradeDoDia): Instante {
  const primeiro = grade.itens[0];
  return primeiro?.inicio.tipo === 'fixo' ? primeiro.inicio.horario : -Infinity;
}

function inputsDasLives(grade: GradeDoDia): string[] {
  return [...new Set(grade.itens.flatMap((item) => (item.tipo === 'live' ? [item.inputSrt] : [])))];
}

/**
 * Põe o motor para rodar: cria um `Motor` só para a grade em andamento (do preparo, 10 min antes do primeiro item, até
 * `encerrado`), dá os ticks, alimenta os sinais das lives, varre os inputs órfãos e pulsa o sinal de vida. Fora de
 * uma grade em andamento não chama o vMix nem o NTV-GC, nem lê o estado.
 *
 * Dois laços independentes: o ciclo do relógio (tick) e a leitura do vMix (estado e detector, que pode levar ~3,5 s
 * num snapshot), cada um sem se sobrepor a si mesmo; um nunca espera o outro. `ciclo`, `lerSinais` e `pulsar` nunca
 * rejeitam.
 */
export class Runtime {
  private readonly fonte: FonteDeGrades;
  private readonly portas: PortasMotor;
  private readonly vmix: DependenciasRuntime['vmix'];
  private readonly criarDetector: DependenciasRuntime['criarDetector'];
  private readonly sinalDeVida: DependenciasRuntime['sinalDeVida'];
  private readonly log: Registrador;
  private readonly tempos: Tempos;
  private readonly preparoMs: number;
  private readonly esperaSinaisMs: number;

  private corrente: Corrente | null = null;
  /** Datas cuja grade encerrou (ou não pôde ser usada): a fonte pode seguir devolvendo a grade, que não volta. */
  private readonly datasEncerradas = new Set<string>();
  /** `marcarEstadoDesconhecido` pediu; o próximo ciclo avisa o motor antes do tick. */
  private estadoDesconhecidoPedido = false;
  /** Varrer os órfãos depois do próximo tick concluído (fora do manual, sem outra varredura em andamento). */
  private varreduraPedida = false;
  private varrendo = false;
  private ciclando = false;
  private lendo = false;
  private pulsando = false;
  private ultimoCicloConcluido: Instante | null = null;
  private timers: NodeJS.Timeout[] = [];

  private readonly falhaCiclo: SequenciaDeFalhas;
  private readonly falhaTick: SequenciaDeFalhas;
  private readonly falhaLeitura: SequenciaDeFalhas;
  private readonly falhaDetector: SequenciaDeFalhas;
  private readonly pulsoSuspenso: SequenciaDeFalhas;

  constructor(deps: DependenciasRuntime) {
    this.fonte = deps.fonte;
    this.portas = deps.portas;
    this.vmix = deps.vmix;
    this.criarDetector = deps.criarDetector;
    this.sinalDeVida = deps.sinalDeVida;
    this.log = deps.log;
    this.tempos = deps.tempos ?? TEMPOS_PADRAO;
    this.preparoMs = deps.preparoMs ?? 600_000;
    this.esperaSinaisMs = deps.esperaSinaisMs ?? 5_000;
    this.falhaCiclo = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Ciclo do relógio falhou: ${motivo}`,
      'Ciclo do relógio voltou a funcionar',
    );
    this.falhaTick = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Tick do motor falhou: ${motivo}`,
      'Tick do motor voltou a funcionar',
    );
    this.falhaLeitura = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Leitura do estado do vMix falhou (${motivo}); os sinais ficam como estavam`,
      'Leitura do estado do vMix voltou',
    );
    this.falhaDetector = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Detector de sinal falhou: ${motivo}`,
      'Detector de sinal voltou a funcionar',
    );
    this.pulsoSuspenso = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Sinal de vida suspenso: ${motivo} nos últimos ${CICLO_RECENTE_MS / 1000} s`,
      'Sinal de vida retomado',
    );
  }

  /** O motor da grade em andamento; `null` fora dela. */
  get motor(): Motor | null {
    return this.corrente?.motor ?? null;
  }

  /**
   * Um passo do relógio. Sem motor, cria o da grade armada quando chega o preparo (no meio da grade, o motor nasce
   * com o estado do vMix desconhecido). Com motor, dá o tick (esperando antes, no máximo `esperaSinaisMs`, a primeira
   * decisão de sinal das lives), descarta o motor quando ele encerra e, se não encerrou, varre os órfãos depois do
   * primeiro tick e de cada estado desconhecido. Se o ciclo anterior ainda está rodando (vMix lento), retorna sem fazer
   * nada.
   */
  async ciclo(agora: Instante): Promise<void> {
    if (this.ciclando) return;
    this.ciclando = true;
    try {
      this.corrente ??= this.criarMotor(agora);
      if (this.corrente) await this.avancar(this.corrente, agora);
      this.falhaCiclo.passou();
      this.ultimoCicloConcluido = agora;
    } catch (erro) {
      this.falhaCiclo.falhou(erro);
    } finally {
      this.ciclando = false;
    }
  }

  /**
   * Lê o estado do vMix e o entrega ao detector, que informa o motor dos sinais das lives. Sem motor não lê nada.
   * Se a leitura anterior ainda está rodando (o detector espera os snapshots), retorna sem fazer nada.
   */
  async lerSinais(agora: Instante): Promise<void> {
    const corrente = this.corrente;
    if (!corrente || this.lendo) return;
    this.lendo = true;
    try {
      let estado: EstadoVmix;
      try {
        estado = await this.vmix.estado();
      } catch (erro) {
        this.falhaLeitura.falhou(erro);
        return;
      }
      this.falhaLeitura.passou();
      // A grade encerrou durante a leitura: nenhum snapshot fora dela.
      if (this.corrente !== corrente) return;
      await corrente.detector.observar(estado, agora);
      this.falhaDetector.passou();
    } catch (erro) {
      this.falhaDetector.falhou(erro);
    } finally {
      this.lendo = false;
    }
  }

  /**
   * Pulso do sinal de vida, só se o pulso anterior já terminou e, sem motor, o último ciclo concluído foi há no máximo
   * 10 s; com motor, o último tick bem-sucedido (antes do primeiro, a criação do motor, que pode esperar até 5 s pela
   * decisão de sinal das lives). Um ciclo que só capturou o erro do tick não conta.
   */
  async pulsar(agora: Instante): Promise<void> {
    const sinalDeVida = this.sinalDeVida;
    if (!sinalDeVida || this.pulsando) return;
    const corrente = this.corrente;
    const referencia = corrente ? (corrente.ultimoTickOk ?? corrente.criadoEm) : this.ultimoCicloConcluido;
    if (referencia === null || agora - referencia > CICLO_RECENTE_MS) {
      this.pulsoSuspenso.falhou(corrente ? 'nenhum tick do motor bem-sucedido' : 'nenhum ciclo do relógio concluído');
      return;
    }
    this.pulsoSuspenso.passou();
    this.pulsando = true;
    try {
      await sinalDeVida.pulsar();
    } catch (erro) {
      escreverNoLog(this.log, 'erro', `Sinal de vida falhou: ${motivoDe(erro)}`);
    } finally {
      this.pulsando = false;
    }
  }

  /**
   * O estado do vMix passou a ser desconhecido (vMix reaberto, operador retomou): o próximo ciclo avisa o motor antes
   * do tick (nunca durante um) e varre os órfãos depois dele. Sem motor não faz nada: o próximo nasce sem saber nada
   * do vMix e, se nascer no meio da grade, refaz tudo.
   */
  marcarEstadoDesconhecido(): void {
    if (this.corrente) this.estadoDesconhecidoPedido = true;
  }

  /**
   * Laços reais: ciclo e leitura a cada 250 ms, pulso a cada 60 s; não seguram o processo. Uma segunda chamada não faz
   * nada.
   */
  iniciar(): void {
    if (this.timers.length > 0) return;
    const laco = (intervaloMs: number, passo: () => Promise<void>): NodeJS.Timeout => {
      const timer = setInterval(() => void passo(), intervaloMs);
      timer.unref();
      return timer;
    };
    this.timers = [
      laco(INTERVALO_CICLO_MS, () => this.ciclo(Date.now())),
      laco(INTERVALO_LEITURA_MS, () => this.lerSinais(Date.now())),
      laco(INTERVALO_PULSO_MS, () => this.pulsar(Date.now())),
    ];
  }

  /** Para os laços. Um ciclo, leitura ou pulso em andamento termina sozinho. */
  parar(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }

  /** Motor da grade armada, se chegou o preparo e a data não encerrou; grade que o motor recusa encerra a data. */
  private criarMotor(agora: Instante): Corrente | null {
    const grade = this.fonte.gradeEm(agora);
    if (!grade || this.datasEncerradas.has(grade.data)) return null;
    const inicio = inicioDaGrade(grade);
    if (agora < inicio - this.preparoMs) return null;

    let motor: Motor;
    try {
      motor = new Motor(grade, this.portas, this.tempos);
    } catch (erro) {
      this.datasEncerradas.add(grade.data);
      const motivo = motivoDe(erro);
      escreverNoLog(this.log, 'erro', `Grade de ${grade.data} não pôde ser usada (${motivo}); a data fica encerrada`);
      return null;
    }
    const inputs = inputsDasLives(grade);
    const detector = this.criarDetector(inputs, (input, presente, em) => motor.observarSinal(input, presente, em));

    escreverNoLog(this.log, 'info', `Grade de ${grade.data}: motor criado (primeiro item às ${hora(inicio)})`);
    // Pedidos de um motor anterior não valem para este; a varredura vem depois do primeiro tick.
    this.estadoDesconhecidoPedido = false;
    this.varreduraPedida = true;
    if (agora >= inicio) {
      // O serviço subiu no meio da grade: o vMix pode ter qualquer coisa no ar.
      this.estadoDesconhecidoPedido = true;
      escreverNoLog(
        this.log,
        'info',
        `Grade de ${grade.data}: serviço iniciado no meio da grade; o motor refaz o ar pelo relógio`,
      );
    }
    return {
      motor,
      detector,
      data: grade.data,
      criadoEm: agora,
      inputs,
      ticksLiberados: inputs.length === 0,
      ultimoTickOk: null,
    };
  }

  private async avancar(corrente: Corrente, agora: Instante): Promise<void> {
    const { motor } = corrente;
    // Encerrado sem precisar de tick: num motor recém-criado, só quando o serviço subiu 30 min ou mais depois do fim da
    // grade (aí nada a fazer no vMix). Num motor que vem ticando, o fim já é visto logo depois do tick, abaixo.
    if (motor.encerrado(agora)) {
      this.encerrar(corrente);
      return;
    }
    if (this.estadoDesconhecidoPedido) {
      this.estadoDesconhecidoPedido = false;
      motor.estadoDesconhecido();
      this.varreduraPedida = true;
    }
    let tickOk = false;
    if (this.liberarTicks(corrente, agora)) {
      try {
        await motor.tick(agora);
        this.falhaTick.passou();
        corrente.ultimoTickOk = agora;
        tickOk = true;
      } catch (erro) {
        this.falhaTick.falhou(erro);
      }
    }
    // O fim antes da varredura: depois de encerrada, nenhuma chamada ao vMix.
    if (motor.encerrado(agora)) {
      this.encerrar(corrente);
      return;
    }
    // As cargas que o tick pediu já estão na fila do adaptador, à frente da varredura: o que o motor adota não é órfão.
    // Em manual o tick não recarrega nada, então a varredura espera.
    if (tickOk && this.varreduraPedida && !motor.manual) this.varrer();
  }

  /**
   * Com live na grade, o primeiro tick espera o detector decidir o sinal de todas (no máximo `esperaSinaisMs` desde a
   * criação): sem isso, uma live com sinal passaria pela contingência por um tick.
   */
  private liberarTicks(corrente: Corrente, agora: Instante): boolean {
    if (corrente.ticksLiberados) return true;
    if (corrente.detector.pronto) {
      corrente.ticksLiberados = true;
    } else if (agora - corrente.criadoEm >= this.esperaSinaisMs) {
      corrente.ticksLiberados = true;
      escreverNoLog(
        this.log,
        'info',
        `Grade de ${corrente.data}: sem decisão de sinal de ${corrente.inputs.join(', ')} em ` +
          `${this.esperaSinaisMs / 1000} s; o motor segue sem ela`,
      );
    }
    return corrente.ticksLiberados;
  }

  /**
   * Dispara a varredura de órfãos sem esperar (ela passa pela fila de cargas do adaptador, que pode demorar). Com outra
   * em andamento, fica pedida para depois de um tick seguinte: nunca duas ao mesmo tempo.
   */
  private varrer(): void {
    if (this.varrendo) return;
    this.varreduraPedida = false;
    this.varrendo = true;
    void (async () => {
      try {
        await this.vmix.removerOrfaos();
      } catch (erro) {
        escreverNoLog(this.log, 'erro', `Varredura de inputs órfãos falhou: ${motivoDe(erro)}`);
      } finally {
        this.varrendo = false;
      }
    })();
  }

  private encerrar(corrente: Corrente): void {
    escreverNoLog(this.log, 'info', `Grade de ${corrente.data} encerrada`);
    this.datasEncerradas.add(corrente.data);
    this.corrente = null;
    this.estadoDesconhecidoPedido = false;
    this.varreduraPedida = false;
    // A próxima grade começa a contar as falhas de leitura do zero (e as registra de novo).
    this.falhaLeitura.esquecer();
    this.falhaDetector.esquecer();
    this.falhaTick.esquecer();
  }
}
