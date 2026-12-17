import { registradorMudo } from '../../adaptadores/registrador';
import { AoMudarSinal } from '../../adaptadores/vmix/detector-de-sinal';
import { EstadoVmix } from '../../adaptadores/vmix/estado-vmix';
import { Instante } from '../../motor';
import { AvisosFalsos, GcFalso, VmixFalso } from '../../motor/testes/portas-falsas';
import { hms } from '../../motor/testes/tempo';
import { DependenciasRuntime, DetectorDoRuntime, Runtime } from '../../runtime/runtime';
import { DependenciasServico } from '../dependencias';

export interface RuntimeDeTeste {
  /** Para `criarAppDeTeste({ dependencias: { criarRuntime } })`: o runtime com as portas falsas daqui. */
  criarRuntime: DependenciasServico['criarRuntime'];
  /**
   * As chamadas ao vMix saem com a hora de `vmix.agora`: o teste a acerta antes de cada ciclo. A varredura de órfãos do
   * runtime entra nelas também (`'HH:MM:SS removerOrfaos'`).
   */
  vmix: VmixFalso;
  gc: GcFalso;
  avisos: AvisosFalsos;
  /** O sinal de cada input SRT, como o detector vai decidir na próxima leitura (`runtime.lerSinais`). */
  sinais: { definir(input: string, presente: boolean): void };
  /** O estado do vMix que a próxima leitura (`runtime.lerSinais`) devolve: o teste muda o `gravando`. */
  estado: EstadoVmix;
}

const ESTADO: EstadoVmix = { versao: '29.0.0.0', edicao: '4K', inputs: [], ativo: 1, externo: true, gravando: false };

/** Detector sem snapshots: a cada leitura, entrega ao motor o sinal definido pelo teste de cada input seu. */
class DetectorFalso implements DetectorDoRuntime {
  private readonly decididos = new Set<string>();

  constructor(
    private readonly inputs: readonly string[],
    private readonly aoMudar: AoMudarSinal,
    private readonly sinais: ReadonlyMap<string, boolean>,
  ) {}

  get pronto(): boolean {
    return this.inputs.every((input) => this.decididos.has(input));
  }

  async observar(_estado: EstadoVmix, agora: Instante): Promise<void> {
    for (const input of this.inputs) {
      const presente = this.sinais.get(input);
      if (presente === undefined) continue;
      // Como o detector real, repetir a decisão não muda nada: o motor só guarda o sinal que mudou.
      this.aoMudar(input, presente, agora);
      this.decididos.add(input);
    }
  }
}

/**
 * Um runtime de verdade com portas falsas (vMix, NTV-GC, avisos), detector falso e sem central de avisos (nem sinal de
 * vida), para os testes do serviço. Os laços ficam desligados (`criarAppDeTeste` tem `lacos: false`): o teste chama
 * `runtime.ciclo(t)`, `runtime.lerSinais(t)` e `runtime.vigiar(t)`. Sem `vigia` (o padrão), ninguém vigia o vMix.
 * Nenhuma rede.
 */
export function criarRuntimeDeTeste(opcoes: { vigia?: DependenciasRuntime['vigia'] } = {}): RuntimeDeTeste {
  const vmix = new VmixFalso();
  const gc = new GcFalso();
  const avisos = new AvisosFalsos();
  const sinais = new Map<string, boolean>();
  const estado: EstadoVmix = { ...ESTADO };
  return {
    criarRuntime: (fonte, ganchos) =>
      new Runtime({
        fonte,
        portas: { vmix, gc, avisos },
        vmix: {
          estado: async () => ({ ...estado }),
          removerOrfaos: async () => {
            vmix.chamadas.push(`${hms(vmix.agora)} removerOrfaos`);
            return [];
          },
          esquecerInputs: async () => undefined,
          videoDaContingencia: () => ({ tipo: 'foraDoPrograma' }),
        },
        vigia: opcoes.vigia ?? null,
        criarDetector: (inputs, aoMudar) => new DetectorFalso(inputs, aoMudar, sinais),
        central: null,
        log: registradorMudo,
        sementes: ganchos.sementes?.bind(ganchos),
        aoAcrescentarFatos: ganchos.aoAcrescentarFatos?.bind(ganchos),
        aoAvisar: ganchos.aoAvisar?.bind(ganchos),
      }),
    vmix,
    gc,
    avisos,
    sinais: { definir: (input, presente) => void sinais.set(input, presente) },
    estado,
  };
}
