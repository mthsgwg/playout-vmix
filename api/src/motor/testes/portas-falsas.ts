import type { Aviso } from '../avisador';
import type { PortaAvisos } from '../motor';
import { FonteVmix, PortaGc, PortaVmix, rotuloVmix } from '../portas';
import { Instante, Transicao } from '../tipos';
import { hms } from './tempo';

function descreverTransicao(transicao: Transicao): string {
  switch (transicao.tipo) {
    case 'corte':
      return 'corte';
    case 'fade':
      return `fade:${transicao.duracaoMs}`;
    case 'stinger':
      return `stinger:${transicao.numero}`;
  }
}

/** Chamada retida por `segurar`: não termina até o teste chamar `resolver()` ou `rejeitar()`. */
export interface Retida {
  /** A chamada como em `chamadas`, sem a hora (ex.: `'carregar B:item C:/videos/B.mp4'`, `'gc sair gc1'`). */
  readonly chamada: string;
  /** Termina a chamada como a porta a terminaria (ainda lança se a porta foi mandada falhar nela). */
  resolver(): void;
  /** Termina a chamada com erro. */
  rejeitar(): void;
}

/**
 * Deixa rodar tudo o que já pode rodar (promessas resolvidas e o que elas encadeiam), sem tempo real: o
 * `setImmediate` só roda com a fila de microtarefas vazia. Num teste, marca "o tempo passou" entre dois ticks.
 */
export function esvaziar(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Se a promessa termina só com o que já pode rodar, sem o teste soltar nenhuma chamada retida. */
export async function terminou(promessa: Promise<unknown>): Promise<boolean> {
  let fim = false;
  const marcar = () => {
    fim = true;
  };
  promessa.then(marcar, marcar);
  await esvaziar();
  return fim;
}

/** Base das portas falsas: relógio controlado pelo teste, registro das chamadas, atraso e chamadas retidas. */
abstract class PortaFalsa {
  agora: Instante = 0;
  readonly chamadas: string[] = [];
  /** Chamadas retidas (`segurar`) ainda não terminadas, na ordem em que começaram. */
  readonly retidas: Retida[] = [];
  private atrasoMs = 0;
  private readonly prefixosRetidos: string[] = [];

  /** Cada chamada passa a demorar `ms` (tempo real) antes de terminar. */
  atraso(ms: number): void {
    this.atrasoMs = ms;
  }

  /**
   * Daqui em diante, cada chamada que começa com `prefixo` (`''`: todas; `'carregar X'` não pega `'descarregar X'`)
   * fica em `retidas`, sem terminar, até o teste chamar `resolver()` ou `rejeitar()` nela: uma demora controlada
   * pelo teste, sem tempo real.
   */
  segurar(prefixo = ''): void {
    this.prefixosRetidos.push(prefixo);
  }

  /** A única chamada retida cujo texto contém `trecho`. */
  retida(trecho: string): Retida {
    const achadas = this.retidas.filter((r) => r.chamada.includes(trecho));
    if (achadas.length !== 1) throw new Error(`${achadas.length} chamadas retidas com "${trecho}"`);
    return achadas[0];
  }

  /** Registra `'HH:MM:SS <chamada>'`, espera o atraso e a retenção e só então lança, se `falhar`. */
  protected async registrar(chamada: string, falhar: boolean): Promise<void> {
    this.chamadas.push(`${hms(this.agora)} ${chamada}`);
    if (this.atrasoMs > 0) await new Promise((resolve) => setTimeout(resolve, this.atrasoMs));
    if (this.prefixosRetidos.some((prefixo) => chamada.startsWith(prefixo))) await this.reter(chamada);
    if (falhar) throw new Error(`falha simulada: ${chamada}`);
  }

  private reter(chamada: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const terminar = (fim: () => void) => () => {
        const indice = this.retidas.indexOf(retida);
        if (indice < 0) throw new Error(`chamada retida já terminada: ${chamada}`);
        this.retidas.splice(indice, 1);
        fim();
      };
      const retida: Retida = {
        chamada,
        resolver: terminar(() => resolve()),
        rejeitar: terminar(() => reject(new Error(`falha simulada: ${chamada}`))),
      };
      this.retidas.push(retida);
    });
  }
}

export interface OpcoesVmixFalso {
  /**
   * Como o adaptador real (`serializar`): `carregar` e `descarregar` numa fila só, um de cada vez, na ordem em que
   * foram pedidos. Cada um só começa (e só então é registrado e pode ser retido) quando o anterior termina.
   */
  filaDeCargas?: boolean;
}

export class VmixFalso extends PortaFalsa implements PortaVmix {
  private readonly caminhosQueFalham = new Set<string>();
  private readonly rotulosQueFalham = new Set<string>();
  private readonly falhasNoTempo: Array<{ rotulo: string; de: Instante; ate: Instante }> = [];
  private gravacaoFalha = false;
  private fila: Promise<void> = Promise.resolve();

  constructor(private readonly opcoes: OpcoesVmixFalso = {}) {
    super();
  }

  /** `carregar` de `caminho` passa a lançar. */
  falharCarregar(caminho: string): void {
    this.caminhosQueFalham.add(caminho);
  }

  /** `colocarNoAr` da fonte com este rótulo (`carregado:<chave>`, `srt:<input>`, `fixo:<papel>`) passa a lançar. */
  falharNoAr(rotulo: string): void {
    this.rotulosQueFalham.add(rotulo);
  }

  /** `colocarNoAr` da fonte com este rótulo lança enquanto o relógio da porta estiver em `[de, ate)`. */
  falharNoArEntre(rotulo: string, de: Instante, ate: Instante): void {
    this.falhasNoTempo.push({ rotulo, de, ate });
  }

  /** Desfaz `falharNoAr(rotulo)`. */
  normalizarNoAr(rotulo: string): void {
    this.rotulosQueFalham.delete(rotulo);
  }

  /** `iniciarGravacao` e `pararGravacao` passam a lançar. */
  falharGravacao(): void {
    this.gravacaoFalha = true;
  }

  carregar(chave: string, caminho: string): Promise<void> {
    return this.naFila(() => this.registrar(`carregar ${chave} ${caminho}`, this.caminhosQueFalham.has(caminho)));
  }

  descarregar(chave: string): Promise<void> {
    return this.naFila(() => this.registrar(`descarregar ${chave}`, false));
  }

  colocarNoAr(fonte: FonteVmix, transicao: Transicao, posicaoMs: number): Promise<void> {
    const rotulo = rotuloVmix(fonte);
    const falhaNoTempo = this.falhasNoTempo.some((f) => f.rotulo === rotulo && f.de <= this.agora && this.agora < f.ate);
    return this.registrar(
      `noAr ${rotulo} ${descreverTransicao(transicao)} pos:${posicaoMs}`,
      this.rotulosQueFalham.has(rotulo) || falhaNoTempo,
    );
  }

  iniciarGravacao(): Promise<void> {
    return this.registrar('gravacao iniciar', this.gravacaoFalha);
  }

  pararGravacao(): Promise<void> {
    return this.registrar('gravacao parar', this.gravacaoFalha);
  }

  /** Com `filaDeCargas`, roda `tarefa` depois da anterior da fila (termine ela bem ou mal); sem, na hora. */
  private naFila(tarefa: () => Promise<void>): Promise<void> {
    if (!this.opcoes.filaDeCargas) return tarefa();
    const execucao = this.fila.then(tarefa);
    this.fila = execucao.then(
      () => undefined,
      () => undefined,
    );
    return execucao;
  }
}

export class GcFalso extends PortaFalsa implements PortaGc {
  private readonly idsQueFalham = new Set<string>();

  /** `entrar` e `sair` deste GC padrão passam a lançar. */
  falharGc(gcPadraoId: string): void {
    this.idsQueFalham.add(gcPadraoId);
  }

  /** Desfaz `falharGc(gcPadraoId)`. */
  normalizarGc(gcPadraoId: string): void {
    this.idsQueFalham.delete(gcPadraoId);
  }

  entrar(gcPadraoId: string): Promise<void> {
    return this.registrar(`gc entrar ${gcPadraoId}`, this.idsQueFalham.has(gcPadraoId));
  }

  sair(gcPadraoId: string): Promise<void> {
    return this.registrar(`gc sair ${gcPadraoId}`, this.idsQueFalham.has(gcPadraoId));
  }
}

export class AvisosFalsos implements PortaAvisos {
  readonly avisos: Aviso[] = [];
  private envioFalha = false;

  /** `enviar` passa a lançar (o aviso fica registrado em `avisos` mesmo assim). */
  falharEnvio(): void {
    this.envioFalha = true;
  }

  async enviar(aviso: Aviso): Promise<void> {
    this.avisos.push(aviso);
    if (this.envioFalha) throw new Error(`falha simulada: aviso ${aviso.chave}`);
  }
}
