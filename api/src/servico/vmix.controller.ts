import { Controller, Get, Inject } from '@nestjs/common';
import { acharInput, EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { PAPEIS_FIXOS, PapelFixo, PREFIXO_DO_PLAYOUT, procurar } from '../adaptadores/vmix/inputs';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG, DEPENDENCIAS, DependenciasServico } from './dependencias';
import { falhar, motivoDe } from './erros';

/** Um input do vMix, para a tela escolher o input de uma live. */
export interface InputDoVmix {
  numero: number;
  key: string;
  titulo: string;
  tipo: string;
}

/** Um dos três inputs fixos da configuração, como o vMix o tem agora. */
export interface InputFixo {
  papel: PapelFixo;
  /** Como a configuração o escreve: número, key ou título. */
  ref: string;
  /** `null` se o vMix não tem esse input. */
  numero: number | null;
  titulo: string | null;
  /** Por que o input não serve (numa linha); `null` se serve. */
  problema: string | null;
}

/** O vMix visto pela tela: só leitura (`vmixEstado`), nunca um comando. */
@Controller('vmix')
export class VmixController {
  constructor(
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) private readonly config: ConfigPlayout,
  ) {}

  /** O estado do vMix agora; fora do ar: 422. */
  private async estado(): Promise<EstadoVmix> {
    try {
      return await this.dependencias.vmixEstado();
    } catch (erro) {
      return falhar(422, `vMix não respondeu (${motivoDe(erro)})`);
    }
  }

  /** Os inputs, em ordem de número, sem os `PO·` (os que o playout cria e apaga). vMix fora: 422. */
  @Get('inputs')
  async inputs(): Promise<InputDoVmix[]> {
    const estado = await this.estado();
    return estado.inputs
      .filter((input) => !input.title.startsWith(PREFIXO_DO_PLAYOUT))
      .sort((a, b) => a.number - b.number)
      .map((input) => ({ numero: input.number, key: input.key, titulo: input.title, tipo: input.type }));
  }

  /**
   * Os três inputs fixos da configuração (redeMinas, contingencia, telaSeguranca) com o número e o título que o vMix
   * tem para cada um, e o problema de quem não serve (o de `procurar`). vMix fora: 422.
   */
  @Get('fixos')
  async fixos(): Promise<InputFixo[]> {
    const estado = await this.estado();
    return PAPEIS_FIXOS.map((papel) => {
      const ref = this.config.vmix.inputs[papel];
      const achado = acharInput(estado, ref);
      const resultado = procurar(estado, ref);
      return {
        papel,
        ref,
        numero: achado?.number ?? null,
        titulo: achado?.title ?? null,
        problema: 'problema' in resultado ? resultado.problema : null,
      };
    });
  }
}
