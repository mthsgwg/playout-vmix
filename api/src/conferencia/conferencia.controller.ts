import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { GcPadrao } from '../adaptadores/ntv-gc';
import { lerData } from '../grades/horarios';
import { erroNoCampo, Objeto, somenteCampos } from '../runtime/campos';
import { lerOuFalhar } from '../servico/erros';
import { ResultadoConferencia } from './conferencia';
import { ConferenciaService, EstadoDosServicos } from './conferencia.service';

/** O corpo `{ data }` do POST da conferência: só a data, que precisa existir. */
function lerCorpoDaConferencia(corpo: unknown): string {
  if (corpo !== undefined && (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo))) {
    throw erroNoCampo('data', 'o corpo precisa ser um objeto { "data": "2026-12-12" }');
  }
  const campos = (corpo ?? {}) as Objeto;
  somenteCampos(campos, '', ['data']);
  return lerData(campos.data, 'data');
}

@Controller()
export class ConferenciaController {
  constructor(private readonly conferencia: ConferenciaService) {}

  /** A conferência a pedido da tela: mostra o resultado, sem mandar aviso (quem avisa é a agenda). */
  @Post('conferencia')
  @HttpCode(200)
  conferir(@Body() corpo: unknown): Promise<ResultadoConferencia> {
    const data = lerOuFalhar(() => lerCorpoDaConferencia(corpo));
    return this.conferencia.conferir(data, { avisar: false });
  }

  /**
   * vMix e NTV-GC respondem, e como a central de avisos respondeu por último? Serviço fora é `ok: false` com o motivo,
   * nunca erro.
   */
  @Get('servicos')
  servicos(): Promise<EstadoDosServicos> {
    return this.conferencia.servicos();
  }

  /** Os GCs padrão do NTV-GC, para a tela escolher o GC do item. */
  @Get('gcs')
  gcs(): Promise<GcPadrao[]> {
    return this.conferencia.gcs();
  }
}
