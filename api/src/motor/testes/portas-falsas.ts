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

/** Base das portas falsas: relógio controlado pelo teste, registro das chamadas e atraso opcional. */
abstract class PortaFalsa {
  agora: Instante = 0;
  readonly chamadas: string[] = [];
  private atrasoMs = 0;

  /** Cada chamada passa a demorar `ms` (tempo real) antes de terminar. */
  atraso(ms: number): void {
    this.atrasoMs = ms;
  }

  /** Registra `'HH:MM:SS <chamada>'`, espera o atraso e só então lança, se `falhar`. */
  protected async registrar(chamada: string, falhar: boolean): Promise<void> {
    this.chamadas.push(`${hms(this.agora)} ${chamada}`);
    if (this.atrasoMs > 0) await new Promise((resolve) => setTimeout(resolve, this.atrasoMs));
    if (falhar) throw new Error(`falha simulada: ${chamada}`);
  }
}

export class VmixFalso extends PortaFalsa implements PortaVmix {
  private readonly caminhosQueFalham = new Set<string>();
  private readonly rotulosQueFalham = new Set<string>();
  private readonly falhasNoTempo: Array<{ rotulo: string; de: Instante; ate: Instante }> = [];
  private gravacaoFalha = false;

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
    return this.registrar(`carregar ${chave} ${caminho}`, this.caminhosQueFalham.has(caminho));
  }

  descarregar(chave: string): Promise<void> {
    return this.registrar(`descarregar ${chave}`, false);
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
