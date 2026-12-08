import { Controller, Get, Param, StreamableFile } from '@nestjs/common';
import { lerData } from '../grades/horarios';
import { lerOuFalhar } from '../servico/erros';
import { RegistroDoDia, RegistroService } from './registro.service';

/** O texto da rota `:data`: precisa ser uma data que existe, 'AAAA-MM-DD'. */
const lerDataDaRota = (texto: string): string => lerOuFalhar(() => lerData(texto, 'data'));

@Controller('registro')
export class RegistroController {
  constructor(private readonly registro: RegistroService) {}

  @Get(':data')
  daData(@Param('data') texto: string): Promise<RegistroDoDia> {
    return this.registro.daData(lerDataDaRota(texto));
  }

  /**
   * O registro para baixar. O corpo e os cabeçalhos só saem depois de o registro ficar pronto: se não há grade armada,
   * a resposta é o mesmo erro em JSON da rota acima.
   */
  @Get(':data/csv')
  async csv(@Param('data') texto: string): Promise<StreamableFile> {
    const data = lerDataDaRota(texto);
    const csv = await this.registro.csvDaData(data);
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="registro-${data}.csv"`,
    });
  }
}
