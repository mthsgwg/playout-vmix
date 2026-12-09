import { Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { PlayoutService } from './playout.service';
import { SituacaoNoAr, situacaoNoAr } from './situacao';

@Controller('no-ar')
export class NoArController {
  constructor(
    private readonly playout: PlayoutService,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
  ) {}

  @Get()
  situacao(): SituacaoNoAr {
    return situacaoNoAr(this.playout, this.dependencias.relogio());
  }

  @Post('assumir-manual')
  @HttpCode(200)
  async assumirManual(): Promise<SituacaoNoAr> {
    const agora = this.dependencias.relogio();
    await this.playout.assumirManual(agora);
    return situacaoNoAr(this.playout, agora);
  }

  @Post('retomar')
  @HttpCode(200)
  async retomar(): Promise<SituacaoNoAr> {
    const agora = this.dependencias.relogio();
    await this.playout.retomar(agora);
    return situacaoNoAr(this.playout, agora);
  }
}
