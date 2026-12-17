import { Falha, TipoFalha } from '../adaptadores/central-de-avisos';
import { escreverNoLog, Registrador } from '../adaptadores/registrador';
import { AoMudarSinal } from '../adaptadores/vmix/detector-de-sinal';
import { EstadoVmix, LeituraDoVideo } from '../adaptadores/vmix/estado-vmix';
import {
  Aviso,
  descreverNoAr,
  Fato,
  GradeDoDia,
  hora,
  Instante,
  Motor,
  PortasMotor,
  SementesMotor,
  TEMPOS_PADRAO,
  Tempos,
} from '../motor';
import { PosicaoParada } from './posicao-parada';
import { ContextoDoVigia, EstadoDoVigia, OLHAR_APOS_MS, VigiaDoVmix } from './vigia-do-vmix';

/** Ciclo do relógio e leitura do estado do vMix: cada um a cada 250 ms, sem se sobrepor a si mesmo. */
const INTERVALO_CICLO_MS = 250;
const INTERVALO_LEITURA_MS = 250;
/** O vigia do vMix (só com `vmix.reabrir`): um passo a cada 500 ms. */
const INTERVALO_VIGIA_MS = 500;
/** A saúde do playout, que liga ou para o sinal de vida da central: vista a cada 5 s. */
const INTERVALO_SAUDE_MS = 5_000;
/**
 * Saudável: o último ciclo concluído (sem motor) ou o último tick bem-sucedido (com motor) foi há no máximo isto. Um
 * ciclo preso, ou um motor cujo tick lança, para o sinal de vida.
 */
const CICLO_RECENTE_MS = 10_000;
/**
 * O sinal suspenso por isto, seguidos, vira o relato "Playout travado". Não os 10 s do sinal: com o vMix mudo, cada
 * chamada espera até 2 s, e um tick pode passar de 10 s sem o motor estar travado (aí o aviso é o "vMix fora do ar").
 */
const TRAVADO_APOS_MS = 60_000;
/**
 * Por quanto tempo o `gravando` do último estado lido do vMix vale para a tela "No ar". Cerca de 3 vezes a leitura mais
 * lenta (~5,5 s, quando o detector espera um snapshot de uma live sem sinal): a leitura presa não pode apagar o "● REC"
 * a cada volta; só uma leitura que parou de vez o deixa sem saber.
 */
const GRAVANDO_VALE_MS = 15_000;
/**
 * Por quanto tempo uma leitura presa no detector ainda prova que o vMix responde (o vigia: `contextoDoVigia`). A mesma
 * conta do `GRAVANDO_VALE_MS`: cerca de 3 vezes a leitura mais lenta; uma leitura que não termina em 15 s não cega o vigia.
 */
const DETECTANDO_VALE_MS = 15_000;
/**
 * Uma leitura do vMix mais lenta que isto (do pedido à resposta) não conta para o vídeo da contingência: o `lido` (o meio
 * dela) erra até metade disso, e com até 200 ms o fim do mesmo vídeo não muda mais que `fimDoVideoMudouMs` (500 ms) e
 * não vira um fato novo, que a conferência da saída não distingue de um salto.
 */
const LEITURA_DO_VIDEO_LENTA_MS = 400;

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
 * O que o runtime usa da central de avisos (`CentralDeAvisos`): nenhuma das duas espera a rede nem lança (mesmo assim,
 * o runtime as chama dentro de `try`).
 */
export interface CentralDoRuntime {
  /** Liga o sinal de vida se `saudavel` e parado; para se doente e ligado. */
  manterSinal(saudavel: boolean): void;
  relatarFalha(falha: Falha): void;
}

/**
 * Cada chamada a uma porta precisa terminar sozinha (os adaptadores têm timeout): o runtime nunca abandona um tick
 * em andamento, e um ciclo preso faz o sinal de vida parar, que é o alarme.
 */
export interface DependenciasRuntime {
  fonte: FonteDeGrades;
  portas: PortasMotor;
  vmix: {
    estado(): Promise<EstadoVmix>;
    removerOrfaos(): Promise<string[]>;
    esquecerInputs(): Promise<void>;
    /** O vídeo da vez da lista da contingência no estado lido em `lido`; só lê o estado, não fala com o vMix. */
    videoDaContingencia(estado: EstadoVmix, lido: Instante): LeituraDoVideo;
  };
  /** O vigia que reabre o vMix; `null` ou ausente: ninguém vigia. */
  vigia?: Pick<VigiaDoVmix, 'passo' | 'estado' | 'fimDaGrade'> | null;
  criarDetector(inputs: readonly string[], aoMudar: AoMudarSinal): DetectorDoRuntime;
  /** A central de avisos: o sinal de vida e as falhas novas. `null` ou ausente: nenhum sinal, falhas só no log. */
  central?: CentralDoRuntime | null;
  log: Registrador;
  /** Padrão: `TEMPOS_PADRAO`. */
  tempos?: Tempos;
  /** Quanto antes do primeiro item o motor nasce. Padrão: 600_000 (10 min). */
  preparoMs?: number;
  /** Espera máxima pela primeira decisão de sinal das lives antes do primeiro tick. Padrão: 5_000. */
  esperaSinaisMs?: number;
  /** Sementes da data, lidas quando o motor nasce. `null` ou ausente = nenhuma. */
  sementes?(data: string): SementesMotor | null;
  /** Fatos novos do motor da data (passado como `aoAcrescentarFatos`). */
  aoAcrescentarFatos?(data: string, fatos: readonly Fato[]): void;
  /** Cada aviso do motor, antes de ir para a porta de avisos. */
  aoAvisar?(data: string, aviso: Aviso): void;
  /** O relógio do sistema, para a chegada de uma leitura do vMix (e o meio dela). Padrão: `Date.now`. */
  relogio?: () => Instante;
}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/**
 * Uma falha que se repete a cada volta de um laço (a cada 250 ms): vai para o log a primeira da sequência e a volta
 * ao normal, não cada uma. Com `aoComecar`, a primeira da sequência também vai para ele, com a mesma linha do log e a
 * `data` da grade que quem falhou passou (o relato à central: um por sequência, de novo só depois de uma volta).
 * `aoComecar` não pode lançar.
 */
class SequenciaDeFalhas {
  private emFalha = false;

  constructor(
    private readonly log: Registrador,
    private readonly textoDaFalha: (motivo: string) => string,
    private readonly textoDaVolta: string,
    private readonly aoComecar?: (texto: string, data?: string) => void,
  ) {}

  falhou(erro: unknown, data?: string): void {
    if (this.emFalha) return;
    this.emFalha = true;
    const texto = this.textoDaFalha(motivoDe(erro));
    escreverNoLog(this.log, 'erro', texto);
    this.aoComecar?.(texto, data);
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
  /** O instante de cada `vmix.estado()` que deu certo em `lerSinais` (a última); `null` antes da primeira. */
  ultimaLeituraOk: Instante | null;
  /** A saída externa (SDI) nessa leitura, para o vigia (R13); `null` antes da primeira. */
  externo: boolean | null;
  /**
   * Com uma leitura em andamento dentro do detector (o `estado()` dela já deu certo): o instante em que ela começou;
   * senão `null`. Durante esse tempo não há leitura nova do estado, e o vMix que respondeu no começo dela não está calado.
   */
  detectandoDesde: Instante | null;
  /**
   * O último passo do vigia que contou o vMix como respondendo por estar dentro de uma detecção (`detectandoDesde`).
   * Quando a detecção termina, a leitura seguinte só sai até 250 ms depois: nesse intervalo, o silêncio conta daqui, não
   * do começo da leitura que acabou de terminar (que pode ter ~5 s).
   */
  respondeuAte: Instante | null;
  /** A primeira tentativa de `vmix.estado()` deste motor terminou (deu certo ou não): só então o vigia o vigia (R7). */
  primeiraLeituraConcluida: boolean;
  /** A posição do vídeo da vez da lista da contingência no programa: parada com a lista tocando é sem leitura. */
  posicaoDaContingencia: PosicaoParada;
  /**
   * O motor nasceu de um reinício no meio da grade (o primeiro do processo, de sementes com fatos, entre o início e o
   * fim dela): o relato sai no primeiro tick bom, se o motor seguir corrente depois dele (`avancar`).
   */
  reinicioPendente: boolean;
}

/** O fim da grade pela linha do tempo do motor (com os fatos que ele tem): o fim da última janela. */
function fimDaGrade(motor: Motor): Instante {
  return Math.max(...motor.linha().janelas.map((janela) => janela.fim));
}

/** Início do primeiro item; sem um fixo no começo a grade é inválida e o motor, ao nascer, diz por quê. */
function inicioDaGrade(grade: GradeDoDia): Instante {
  const primeiro = grade.itens[0];
  return primeiro?.inicio.tipo === 'fixo' ? primeiro.inicio.horario : -Infinity;
}

/**
 * O trecho da grade que o motor recebe: a data e o primeiro item. A fonte entrega só o trecho atual de cada data (uma
 * continuação abre outro, com outro primeiro item), então a chave muda quando um trecho novo começa.
 */
export function chaveDoTrecho(grade: GradeDoDia): string {
  return `${grade.data}#${grade.itens[0]?.id ?? ''}`;
}

function inputsDasLives(grade: GradeDoDia): string[] {
  return [...new Set(grade.itens.flatMap((item) => (item.tipo === 'live' ? [item.inputSrt] : [])))];
}

/** Os mesmos inputs, em qualquer ordem (as duas listas vêm de `inputsDasLives`: sem repetição). */
function mesmosInputs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && b.every((input) => a.includes(input));
}

/**
 * Põe o motor para rodar: cria um `Motor` só para a grade em andamento (do preparo, 10 min antes do primeiro item, até
 * `encerrado`), dá os ticks, alimenta os sinais das lives, varre os inputs órfãos, liga ou para o sinal de vida da
 * central conforme a saúde do playout e relata a ela as falhas que se repetem. Fora de uma grade em andamento não chama
 * o vMix nem o NTV-GC, nem lê o estado.
 *
 * Dois laços independentes: o ciclo do relógio (tick) e a leitura do vMix (estado e detector, que pode levar ~5,5 s
 * num snapshot: a espera do arquivo, o vMix e o ffmpeg), cada um sem se sobrepor a si mesmo; um nunca espera o
 * outro. Com `vigia` (a configuração tem `vmix.reabrir`), um terceiro laço, a cada 500 ms, o chama enquanto há motor
 * (`vigiar`): ele reabre o vMix quando ele cala, pela tarefa agendada. `ciclo`, `lerSinais` e `vigiar` nunca rejeitam;
 * `cuidarDoSinal` nunca lança. Nenhum relato à central é esperado.
 */
export class Runtime {
  private readonly fonte: FonteDeGrades;
  private readonly portas: PortasMotor;
  private readonly vmix: DependenciasRuntime['vmix'];
  private readonly vigia: DependenciasRuntime['vigia'];
  private readonly criarDetector: DependenciasRuntime['criarDetector'];
  private readonly central: CentralDoRuntime | null;
  private readonly log: Registrador;
  private readonly _tempos: Tempos;
  private readonly _preparoMs: number;
  private readonly esperaSinaisMs: number;
  private readonly sementes: DependenciasRuntime['sementes'];
  private readonly aoAcrescentarFatos: DependenciasRuntime['aoAcrescentarFatos'];
  private readonly aoAvisar: DependenciasRuntime['aoAvisar'];
  private readonly relogio: () => Instante;

  private corrente: Corrente | null = null;
  /**
   * Data → a chave (`chaveDoTrecho`) do último trecho dela que encerrou (ou não pôde ser usado): a fonte pode seguir
   * devolvendo esse trecho, que não volta; um trecho novo da data (outra chave) ganha motor.
   */
  private readonly trechosEncerrados = new Map<string, string>();
  /** `marcarEstadoDesconhecido` pediu; o próximo ciclo avisa o motor antes do tick. */
  private estadoDesconhecidoPedido = false;
  /** Varrer os órfãos depois do próximo tick concluído (fora do manual, sem outra varredura em andamento). */
  private varreduraPedida = false;
  private varrendo = false;
  private ciclando = false;
  private lendo = false;
  private ultimoCicloConcluido: Instante | null = null;
  /** A primeira `cuidarDoSinal` doente da suspensão em curso; `null` com o playout saudável. */
  private suspensoDesde: Instante | null = null;
  /** A suspensão em curso já foi relatada como "Playout travado" (uma vez por suspensão). */
  private travadoRelatado = false;
  /** Um motor já nasceu neste processo: o motor seguinte (outra grade, ou outro trecho dela) não é um reinício. */
  private motorJaCriado = false;
  /** O `gravando` do último estado do vMix lido por `lerSinais`, e quando; `null` antes da primeira leitura. */
  private ultimaGravacaoLida: { gravando: boolean; em: Instante } | null = null;
  private timers: NodeJS.Timeout[] = [];

  private readonly falhaCiclo: SequenciaDeFalhas;
  private readonly falhaTick: SequenciaDeFalhas;
  private readonly falhaLeitura: SequenciaDeFalhas;
  private readonly falhaDetector: SequenciaDeFalhas;
  private readonly pulsoSuspenso: SequenciaDeFalhas;
  private readonly falhaDoSinal: SequenciaDeFalhas;
  private readonly falhaGanchoDeFatos: SequenciaDeFalhas;
  private readonly falhaGanchoDeAvisos: SequenciaDeFalhas;
  private readonly falhaVigia: SequenciaDeFalhas;
  private readonly falhaVideoDaContingencia: SequenciaDeFalhas;

  constructor(deps: DependenciasRuntime) {
    this.fonte = deps.fonte;
    this.portas = deps.portas;
    this.vmix = deps.vmix;
    this.vigia = deps.vigia ?? null;
    this.criarDetector = deps.criarDetector;
    this.central = deps.central ?? null;
    this.log = deps.log;
    this._tempos = deps.tempos ?? TEMPOS_PADRAO;
    this._preparoMs = deps.preparoMs ?? 600_000;
    this.esperaSinaisMs = deps.esperaSinaisMs ?? 5_000;
    // Presos a `deps`: um método passado solto continua com o `this` de quem o definiu.
    this.sementes = deps.sementes?.bind(deps);
    this.aoAcrescentarFatos = deps.aoAcrescentarFatos?.bind(deps);
    this.aoAvisar = deps.aoAvisar?.bind(deps);
    this.relogio = deps.relogio ?? Date.now;
    // As sequências que vão à central: a primeira falha de cada uma vira um relato, com a linha do log e a data da
    // grade de quem falhou (não a da grade corrente: um fato ou uma leitura pode chegar depois do fim da sua).
    const relatarComo =
      (tipo: TipoFalha) =>
      (texto: string, data?: string): void =>
        this.relatar({ tipo, detalhe: texto, data });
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
      relatarComo('detectorComFalha'),
    );
    this.pulsoSuspenso = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Sinal de vida suspenso: ${motivo} nos últimos ${CICLO_RECENTE_MS / 1000} s`,
      'Sinal de vida retomado',
    );
    this.falhaDoSinal = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Sinal de vida da central falhou: ${motivo}`,
      'Sinal de vida da central voltou a funcionar',
    );
    this.falhaGanchoDeFatos = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Gancho de fatos falhou: ${motivo}`,
      'Gancho de fatos voltou a funcionar',
      relatarComo('registroSemGravar'),
    );
    this.falhaGanchoDeAvisos = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Gancho de avisos falhou: ${motivo}`,
      'Gancho de avisos voltou a funcionar',
      relatarComo('registroSemGravar'),
    );
    this.falhaVigia = new SequenciaDeFalhas(
      this.log,
      (motivo) => `Vigia do vMix falhou: ${motivo}`,
      'Vigia do vMix voltou a funcionar',
      relatarComo('vigiaComFalha'),
    );
    this.falhaVideoDaContingencia = new SequenciaDeFalhas(
      this.log,
      (motivo) =>
        `Contingência no ar sem leitura do vídeo da vez (${motivo}): ela sai na hora da grade, mesmo no meio de um vídeo`,
      'Contingência: a leitura do vídeo da vez voltou',
    );
  }

  /** O motor da grade em andamento; `null` fora dela. */
  get motor(): Motor | null {
    return this.corrente?.motor ?? null;
  }

  /** A data da grade em andamento (a do motor corrente); `null` fora dela. */
  get dataEmAndamento(): string | null {
    return this.corrente?.data ?? null;
  }

  /** Quanto antes do primeiro item o motor nasce. */
  get preparoMs(): number {
    return this._preparoMs;
  }

  /** Os tempos com que o motor roda. */
  get tempos(): Tempos {
    return this._tempos;
  }

  /**
   * Se o vMix está gravando, pelo último estado lido por `lerSinais` (só há leitura com motor), se ele foi lido há no
   * máximo 15 s (`GRAVANDO_VALE_MS`); senão, `null` (não se sabe). Só memória: não lê o vMix.
   */
  gravandoEm(agora: Instante): boolean | null {
    const lida = this.ultimaGravacaoLida;
    if (lida === null || agora - lida.em > GRAVANDO_VALE_MS) return null;
    return lida.gravando;
  }

  /**
   * A chave (`chaveDoTrecho`) do último trecho da data que encerrou neste processo (o motor dele fechou, ou a grade
   * dele não pôde ser usada); `null` se nenhum encerrou. Nenhum motor nasce desse trecho de novo até o serviço
   * reiniciar, nem com ele editado; um trecho novo da data, sim.
   */
  trechoEncerrado(data: string): string | null {
    return this.trechosEncerrados.get(data) ?? null;
  }

  /**
   * Fecha na hora o motor da data, se ele está em manual (no manual ele não comanda nada, e quem cuida do ar é o
   * operador): o mesmo encerramento do fim da grade, e `true`. Sem motor da data, ou com ele no automático, nada muda e
   * devolve `false`.
   */
  encerrarNoManual(data: string): boolean {
    const corrente = this.corrente;
    if (!corrente || corrente.data !== data || !corrente.motor.manual) return false;
    this.encerrar(corrente);
    return true;
  }

  /**
   * Edição da grade armada em andamento: o motor da data aceita ou recusa (`Error('grade inválida: ...')` ou
   * `EdicaoRecusada`, que passam para quem chamou, e nada muda). Aceita, se os inputs das lives mudaram (como
   * conjunto), o detector é refeito com os novos, ligado ao mesmo motor; uma leitura em andamento no antigo termina
   * sozinha. `ticksLiberados` não volta a fechar: o detector novo não segura os ticks que já saíam.
   */
  trocarGrade(grade: GradeDoDia, agora: Instante): void {
    const corrente = this.corrente;
    if (!corrente || corrente.data !== grade.data) throw new Error(`nenhuma grade de ${grade.data} em andamento`);
    corrente.motor.trocarGrade(grade, agora);
    const inputs = inputsDasLives(grade);
    if (mesmosInputs(corrente.inputs, inputs)) return;
    corrente.detector = this.criarDetector(inputs, (input, presente, em) =>
      corrente.motor.observarSinal(input, presente, em),
    );
    corrente.inputs = inputs;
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
   * Lê o estado do vMix, guarda o `gravando` dele (`gravandoEm`), anota para o motor o vídeo da vez da contingência (se
   * ela está no programa) e entrega o estado ao detector, que informa o motor dos sinais das lives. Sem motor não lê nada.
   * Se a leitura anterior ainda está rodando (o detector espera os snapshots), retorna sem fazer nada.
   */
  async lerSinais(agora: Instante): Promise<void> {
    const corrente = this.corrente;
    if (!corrente || this.lendo) return;
    this.lendo = true;
    try {
      let estado: EstadoVmix;
      let chegada: Instante;
      try {
        estado = await this.vmix.estado();
        chegada = this.relogio();
      } catch (erro) {
        this.falhaLeitura.falhou(erro);
        return;
      } finally {
        corrente.primeiraLeituraConcluida = true;
      }
      this.falhaLeitura.passou();
      this.ultimaGravacaoLida = { gravando: estado.gravando, em: agora };
      // No motor que a leitura começou: uma que termina depois de a grade encerrar não conta para o motor seguinte.
      corrente.ultimaLeituraOk = agora;
      corrente.externo = estado.externo;
      // A grade encerrou durante a leitura: nenhum snapshot fora dela.
      if (this.corrente !== corrente) return;
      this.anotarVideoDaContingencia(corrente, estado, agora, chegada);
      corrente.detectandoDesde = agora;
      await corrente.detector.observar(estado, agora);
      this.falhaDetector.passou();
    } catch (erro) {
      this.falhaDetector.falhou(erro, corrente.data);
    } finally {
      corrente.detectandoDesde = null;
      this.lendo = false;
    }
  }

  /**
   * O vídeo da vez da lista da contingência, se ela está no programa: vai para o motor, que decide se o fim mudou o
   * bastante para virar fato e se um vídeo longo demais vale. O `lido` é o meio entre o começo do pedido (`agora`) e a
   * chegada da resposta (`chegada`): o vMix mediu a posição em algum ponto dessa janela, e é dele que saem o começo e o
   * fim do vídeo. O fato é anotado com a `chegada`, quando ele passa a ser sabido: um fato anotado com um instante do
   * passado poderia mudar uma saída que já foi ao ar. Uma leitura de mais de `LEITURA_DO_VIDEO_LENTA_MS` é ignorada. A
   * lista tocando com a posição parada (`PosicaoParada`) conta como sem leitura, motivo `posição parada`: nenhum fato até
   * ela andar de novo, e a saída fica no fim que as últimas leituras boas deram. Nunca lança: uma leitura que não sai
   * conta como sem leitura, e o detector de sinal segue.
   */
  private anotarVideoDaContingencia(corrente: Corrente, estado: EstadoVmix, agora: Instante, chegada: Instante): void {
    // Lenta demais: não conta (nem fato, nem a sequência de falhas, nem log); a próxima leitura sai em 250 ms.
    if (chegada - agora > LEITURA_DO_VIDEO_LENTA_MS) return;
    try {
      const lido = Math.round((agora + chegada) / 2);
      const leitura = this.vmix.videoDaContingencia(estado, lido);
      if (leitura.tipo !== 'video') corrente.posicaoDaContingencia.esquecer();
      if (leitura.tipo === 'foraDoPrograma') {
        this.falhaVideoDaContingencia.esquecer();
        return;
      }
      if (leitura.tipo === 'semLeitura') {
        this.falhaVideoDaContingencia.falhou(leitura.motivo);
        return;
      }
      // A lista diz que toca, mas a posição não anda: o fim andaria com o relógio, e cada leitura viraria um fato novo.
      if (corrente.posicaoDaContingencia.parada(leitura.inicio, leitura.fim, lido)) {
        this.falhaVideoDaContingencia.falhou('posição parada');
        return;
      }
      const maximoMs = this._tempos.videoMaximoContingenciaMs;
      if (leitura.fim - leitura.inicio > maximoMs) {
        const minutos = Math.ceil((leitura.fim - leitura.inicio) / 60_000);
        this.falhaVideoDaContingencia.falhou(`vídeo de ${minutos} min, mais que ${Math.floor(maximoMs / 60_000)} min`);
      } else {
        this.falhaVideoDaContingencia.passou();
      }
      corrente.motor.observarVideoDaContingencia(leitura.inicio, leitura.fim, chegada);
    } catch (erro) {
      this.falhaVideoDaContingencia.falhou(erro);
    }
  }

  /**
   * Diz à central se o playout está saudável, e ela liga ou para o sinal de vida. Saudável: sem motor, o último ciclo
   * concluído foi há no máximo 10 s; com motor, o último tick bem-sucedido (antes do primeiro, a criação do motor, que
   * pode esperar até 5 s pela decisão de sinal das lives). Um ciclo que só capturou o erro do tick não conta. Na
   * partida, antes do primeiro ciclo, não diz nada (não conta como doente). Suspenso o sinal por 60 s seguidos
   * (`TRAVADO_APOS_MS`), relata o playout travado, uma vez por suspensão. Sem central, não faz nada. Nunca lança.
   */
  cuidarDoSinal(agora: Instante): void {
    const central = this.central;
    if (!central) return;
    const corrente = this.corrente;
    const referencia = corrente ? (corrente.ultimoTickOk ?? corrente.criadoEm) : this.ultimoCicloConcluido;
    if (referencia === null) return;
    const saudavel = agora - referencia <= CICLO_RECENTE_MS;
    try {
      central.manterSinal(saudavel);
      this.falhaDoSinal.passou();
    } catch (erro) {
      this.falhaDoSinal.falhou(erro);
    }
    if (saudavel) {
      this.pulsoSuspenso.passou();
      this.suspensoDesde = null;
      this.travadoRelatado = false;
      return;
    }
    const motivo = corrente ? 'nenhum tick do motor bem-sucedido' : 'nenhum ciclo do relógio concluído';
    this.pulsoSuspenso.falhou(motivo);
    this.suspensoDesde ??= agora;
    if (this.travadoRelatado || agora - this.suspensoDesde < TRAVADO_APOS_MS) return;
    this.travadoRelatado = true;
    const detalhe = `${hora(agora)} — ${motivo} há ${Math.round((agora - referencia) / 1000)} s; o sinal de vida parou`;
    this.relatar(
      corrente
        ? { tipo: 'playoutTravado', data: corrente.data, detalhe }
        : { tipo: 'playoutTravadoSemGrade', detalhe },
    );
  }

  /**
   * Um passo do vigia do vMix. Sem motor (nenhuma grade em andamento) ou sem vigia, não faz nada: fora da grade o serviço
   * não olha o vMix. Com motor, também não faz nada até a primeira tentativa de leitura dele terminar (deu certo ou não):
   * a primeira leitura sai até 250 ms depois do motor, e sem essa espera a conta de `ultimaRespostaDoVmix` abriria uma
   * falta falsa em quase todo início. O vigia não é reentrante: com um passo dele em andamento, o seguinte retorna na hora.
   */
  async vigiar(agora: Instante): Promise<void> {
    const { vigia, corrente } = this;
    if (!vigia || !corrente || !corrente.primeiraLeituraConcluida) return;
    try {
      await vigia.passo(agora, this.contextoDoVigia(corrente, agora));
      this.falhaVigia.passou();
    } catch (erro) {
      this.falhaVigia.falhou(erro, corrente.data);
    }
  }

  /**
   * O estado do vigia para a tela "No ar"; só memória. `null` sem vigia, sem grade em andamento e em manual (no manual
   * o vigia não reabre o vMix).
   */
  estadoDoVigia(): EstadoDoVigia | null {
    const { vigia, corrente } = this;
    if (!vigia || !corrente || corrente.motor.manual) return null;
    return vigia.estado();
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
   * Laços reais: ciclo e leitura a cada 250 ms, o vigia (se há) a cada 500 ms, a saúde (o sinal de vida da central) a
   * cada 5 s; não seguram o processo. Uma segunda chamada não faz nada.
   */
  iniciar(): void {
    if (this.timers.length > 0) return;
    const laco = (intervaloMs: number, passo: () => Promise<void> | void): NodeJS.Timeout => {
      const timer = setInterval(() => void passo(), intervaloMs);
      timer.unref();
      return timer;
    };
    this.timers = [
      laco(INTERVALO_CICLO_MS, () => this.ciclo(Date.now())),
      laco(INTERVALO_LEITURA_MS, () => this.lerSinais(Date.now())),
      ...(this.vigia ? [laco(INTERVALO_VIGIA_MS, () => this.vigiar(Date.now()))] : []),
      laco(INTERVALO_SAUDE_MS, () => this.cuidarDoSinal(Date.now())),
    ];
  }

  /** Para os laços. Um ciclo, leitura ou passo do vigia em andamento termina sozinho. */
  parar(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }

  /**
   * Motor da grade armada, se chegou o preparo e o trecho dela não encerrou; grade que o motor recusa encerra o trecho.
   * O primeiro motor do processo que nasce de sementes com fatos entre o início e o fim da grade é um reinício no meio
   * dela: o relato fica pendente até o primeiro tick bom (`reinicioPendente`).
   */
  private criarMotor(agora: Instante): Corrente | null {
    const grade = this.fonte.gradeEm(agora);
    if (!grade || this.trechosEncerrados.get(grade.data) === chaveDoTrecho(grade)) return null;
    const inicio = inicioDaGrade(grade);
    if (agora < inicio - this._preparoMs) return null;

    const sementes = this.lerSementes(grade.data);
    let motor: Motor;
    try {
      motor = new Motor(grade, this.portasDeAvisos(), this._tempos, {
        sementes,
        aoAcrescentarFatos: (fatos) => this.entregarFatos(grade.data, fatos),
      });
    } catch (erro) {
      this.trechosEncerrados.set(grade.data, chaveDoTrecho(grade));
      const motivo = motivoDe(erro);
      // O trecho fica encerrado, não a data: um trecho novo dela (uma continuação) ainda ganha motor.
      escreverNoLog(
        this.log,
        'erro',
        `Grade de ${grade.data} não pôde ser usada (${motivo}); ela não vai ao ar ` +
          '(na grade continuada, o trecho atual)',
      );
      return null;
    }
    const inputs = inputsDasLives(grade);
    const detector = this.criarDetector(inputs, (input, presente, em) => motor.observarSinal(input, presente, em));

    escreverNoLog(this.log, 'info', `Grade de ${grade.data}: motor criado (primeiro item às ${hora(inicio)})`);
    // Não é um reinício no meio da grade: um trecho novo (ou a grade seguinte) no mesmo processo, mesmo com os fatos de
    // antes nas sementes; o motor que nasce no preparo; o que nasce depois do fim, só para fechar a grade.
    const reinicioPendente =
      !this.motorJaCriado && (sementes?.fatos.length ?? 0) > 0 && agora >= inicio && agora < fimDaGrade(motor);
    this.motorJaCriado = true;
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
      ultimaLeituraOk: null,
      externo: null,
      detectandoDesde: null,
      respondeuAte: null,
      primeiraLeituraConcluida: false,
      posicaoDaContingencia: new PosicaoParada(),
      reinicioPendente,
    };
  }

  /**
   * Uma falha para a central, sem esperar nada; sem central, só o log (que quem chama já escreveu). A central nunca
   * lança, mas, se lançasse, o `try` não a deixa derrubar o laço, o tick ou o gancho que relatou.
   */
  private relatar(falha: Falha): void {
    if (!this.central) return;
    try {
      this.central.relatarFalha(falha);
    } catch (erro) {
      escreverNoLog(this.log, 'erro', `Relato à central de avisos falhou: ${motivoDe(erro)}`);
    }
  }

  /** As sementes da data; sem o gancho, `null` ou com o gancho lançando (vai para o log), o motor nasce sem elas. */
  private lerSementes(data: string): SementesMotor | undefined {
    try {
      return this.sementes?.(data) ?? undefined;
    } catch (erro) {
      escreverNoLog(
        this.log,
        'erro',
        `Grade de ${data}: sementes não puderam ser lidas (${motivoDe(erro)}); o motor nasce sem elas`,
      );
      return undefined;
    }
  }

  /** Fato novo do motor da data para o gancho; um gancho que lança não chega ao tick nem ao sinal (vai para o log). */
  private entregarFatos(data: string, fatos: readonly Fato[]): void {
    if (!this.aoAcrescentarFatos) return;
    try {
      this.aoAcrescentarFatos(data, fatos);
      this.falhaGanchoDeFatos.passou();
    } catch (erro) {
      this.falhaGanchoDeFatos.falhou(erro, data);
    }
  }

  /**
   * As portas do motor: cada aviso passa por `aoAvisar` antes da porta de avisos, que o recebe mesmo assim. A data da
   * grade vem com o aviso (o motor passa a da sua grade; o vigia, a da grade corrente) e segue para as duas.
   */
  private portasDeAvisos(): PortasMotor {
    const aoAvisar = this.aoAvisar;
    if (!aoAvisar) return this.portas;
    return {
      ...this.portas,
      avisos: {
        enviar: (aviso, data) => {
          try {
            aoAvisar(data, aviso);
            this.falhaGanchoDeAvisos.passou();
          } catch (erro) {
            this.falhaGanchoDeAvisos.falhou(erro, data);
          }
          return this.portas.avisos.enviar(aviso, data);
        },
      },
    };
  }

  /**
   * A última vez que o vMix respondeu a este motor, para o vigia (chamada só depois da primeira tentativa de leitura,
   * em `vigiar`). Em ordem:
   * - Uma leitura presa no detector (snapshot de uma live sem sinal: até ~5,5 s) cujo `estado()` já deu certo: não há
   *   leitura nova do estado enquanto ela dura, mas o vMix respondeu e os snapshots dela falam com ele (e têm prazo).
   *   Vale `agora`, para o silêncio dela não parecer um vMix calado, e o passo fica guardado em `respondeuAte`. Só por
   *   `DETECTANDO_VALE_MS`: um detector que não termina não pode deixar o vigia cego (passado o prazo, o silêncio volta a
   *   contar do último passo guardado).
   * - Senão, a mais recente entre a última leitura que deu certo e `respondeuAte`. Este cobre o intervalo entre o fim da
   *   detecção e a leitura seguinte (até 250 ms mais a latência do `estado()`), em que a última leitura boa tem o
   *   instante do começo da detecção e já parece velha. Um vMix que cala depois disso abre a falta contada daqui.
   * - Sem nenhuma leitura boa (a primeira falhou) e sem detecção: a criação do motor menos o silêncio que abre uma falta
   *   (`OLHAR_APOS_MS`, R5). O vMix não respondeu a este motor, e o vigia olha desde o primeiro passo em vez de aprender
   *   o PID de um vMix que ainda está carregando.
   */
  private ultimaRespostaDoVmix(corrente: Corrente, agora: Instante): Instante {
    const detectandoDesde = corrente.detectandoDesde;
    if (detectandoDesde !== null && agora - detectandoDesde <= DETECTANDO_VALE_MS) {
      corrente.respondeuAte = agora;
      return agora;
    }
    const visto = Math.max(corrente.ultimaLeituraOk ?? -Infinity, corrente.respondeuAte ?? -Infinity);
    return Number.isFinite(visto) ? visto : corrente.criadoEm - OLHAR_APOS_MS;
  }

  /**
   * O que o vigia recebe a cada passo. O `manual` e o `externo` são lidos na hora em que o vigia pergunta: um "Assumir
   * manual" no meio de um passo lento vale para o resto dele.
   */
  private contextoDoVigia(corrente: Corrente, agora: Instante): ContextoDoVigia {
    const { motor, data } = corrente;
    return {
      ultimaRespostaEm: this.ultimaRespostaDoVmix(corrente, agora),
      get externo(): boolean | null {
        return corrente.externo;
      },
      get manual(): boolean {
        return motor.manual;
      },
      noAr: () => descreverNoAr(motor.grade, motor.linha(), agora),
      avisar: (aviso) => this.avisarPeloVigia(data, aviso),
      aoVoltar: async () => {
        await this.vmix.esquecerInputs();
        this.marcarEstadoDesconhecido();
      },
    };
  }

  /** Um aviso do vigia: pela porta de avisos da data (que passa por `aoAvisar`); a que recusa vai ao log. */
  private avisarPeloVigia(data: string, aviso: Aviso): void {
    const naoSaiu = (erro: unknown): void =>
      escreverNoLog(this.log, 'erro', `Aviso do vigia do vMix não saiu: ${motivoDe(erro)}`);
    try {
      this.portasDeAvisos().avisos.enviar(aviso, data).catch(naoSaiu);
    } catch (erro) {
      naoSaiu(erro);
    }
  }

  private async avancar(corrente: Corrente, agora: Instante): Promise<void> {
    const { motor } = corrente;
    // Encerrado sem precisar de tick: só o motor que nunca ticou, quando o serviço subiu 30 min ou mais depois do fim
    // da grade (aí nada a fazer no vMix). O motor que vem ticando dá mais um tick e o fim é visto logo depois dele,
    // abaixo: uma edição que acaba a grade no passado (o operador apaga o que vem depois da Rede Minas já no ar, ou
    // depois de uma live que acabou há mais de 30 min) precisa dele para o ar ficar limpo e o resumo do fim sair.
    if (corrente.ultimoTickOk === null && motor.encerrado(agora)) {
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
    // O reinício no meio da grade se confirma no primeiro tick bom de um motor que segue corrente: o que fecha a grade
    // nele não relata nada.
    if (tickOk && corrente.reinicioPendente && this.corrente === corrente) {
      corrente.reinicioPendente = false;
      this.relatar({
        tipo: 'reinicioNaGrade',
        data: corrente.data,
        detalhe: `${hora(agora)} — o playout voltou no meio da grade e retomou de onde parou`,
      });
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

  /**
   * Fecha o motor corrente. O trecho encerrado é o da grade que o motor tem agora (depois de cada `trocarGrade`), não o
   * de quando nasceu: tirado o primeiro item no preparo, a fonte passa a dar o trecho começando no seguinte, e ele não
   * pode ganhar outro motor. Um motor que já não é o corrente (fechado por `encerrarNoManual` durante o tick) não fecha
   * de novo.
   */
  private encerrar(corrente: Corrente): void {
    if (this.corrente !== corrente) return;
    escreverNoLog(this.log, 'info', `Grade de ${corrente.data} encerrada`);
    this.trechosEncerrados.set(corrente.data, chaveDoTrecho(corrente.motor.grade));
    this.corrente = null;
    this.estadoDesconhecidoPedido = false;
    this.varreduraPedida = false;
    // A próxima grade começa a contar as falhas de leitura do zero (e as registra de novo).
    this.falhaLeitura.esquecer();
    this.falhaDetector.esquecer();
    this.falhaTick.esquecer();
    this.falhaGanchoDeFatos.esquecer();
    this.falhaGanchoDeAvisos.esquecer();
    this.falhaVigia.esquecer();
    this.falhaVideoDaContingencia.esquecer();
    // Entre grades ninguém vigia: o vigia esquece a falta em andamento (e o PID do vMix).
    this.vigia?.fimDaGrade();
  }
}
