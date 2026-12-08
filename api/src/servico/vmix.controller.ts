import { Controller, Get, Inject } from '@nestjs/common';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { PREFIXO_DO_PLAYOUT } from '../adaptadores/vmix/inputs';
import { DEPENDENCIAS, DependenciasServico } from './dependencias';
import { falhar, motivoDe } from './erros';

/** Um input do vMix, para a tela escolher o input de uma live. */
export interface InputDoVmix {
  numero: number;
  key: string;
  titulo: string;
  tipo: string;
}

/** O vMix visto pela tela: só leitura (`vmixEstado`), nunca um comando. */
@Controller('vmix')
export class VmixController {
  constructor(@Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico) {}

  /** Os inputs, em ordem de número, sem os `PO·` (os que o playout cria e apaga). vMix fora: 422. */
  @Get('inputs')
  async inputs(): Promise<InputDoVmix[]> {
    let estado: EstadoVmix;
    try {
      estado = await this.dependencias.vmixEstado();
    } catch (erro) {
      return falhar(422, `vMix não respondeu (${motivoDe(erro)})`);
    }
    return estado.inputs
      .filter((input) => !input.title.startsWith(PREFIXO_DO_PLAYOUT))
      .sort((a, b) => a.number - b.number)
      .map((input) => ({ numero: input.number, key: input.key, titulo: input.title, tipo: input.type }));
  }
}
