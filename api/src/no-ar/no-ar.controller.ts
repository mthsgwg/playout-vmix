import { Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { descreverNoAr, Fonte, Instante } from '../motor';
import { Runtime } from '../runtime/runtime';
import { DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { PlayoutService } from './playout.service';

/** O que está no ar agora, para a tela "No ar". */
export interface SituacaoNoAr {
  agora: number;
  /** A data da grade em andamento; `null` fora dela (e aí o resto vem vazio). */
  data: string | null;
  manual: boolean;
  /** O texto dos avisos (`descreverNoAr`): "Missa no ar", "contingência no ar até 11h05 (reserva de Missa)"... */
  noAr: string | null;
  /**
   * O trecho da linha do tempo de agora. `itemId` e `nome` são `null` fora de um item (Rede Minas, contingência entre
   * itens). `inicio` é `null` no trecho que vem do começo do dia, e `fim`, no que vai até o fim dele.
   */
  atual: {
    itemId: string | null;
    nome: string | null;
    fonte: Fonte['tipo'];
    inicio: number | null;
    fim: number | null;
  } | null;
  /** O primeiro item que começa depois de agora (um item que vai ser pulado não conta). */
  proximo: { itemId: string; nome: string; inicio: number } | null;
  sinais: Array<{ input: string; presente: boolean | null }>;
}

/** O JSON não tem infinito: a ponta aberta da linha do tempo sai como `null`. */
const finito = (t: Instante): number | null => (Number.isFinite(t) ? t : null);

function situacaoNoAr(runtime: Runtime, agora: Instante): SituacaoNoAr {
  const { motor, dataEmAndamento: data } = runtime;
  if (motor === null || data === null) {
    return { agora, data: null, manual: false, noAr: null, atual: null, proximo: null, sinais: [] };
  }
  const grade = motor.grade;
  const linha = motor.linha();
  const nomeDe = (itemId: string): string => grade.itens.find((item) => item.id === itemId)?.nome ?? itemId;
  const segmento = linha.segmentos.find((s) => s.inicio <= agora && agora < s.fim);
  // As janelas vêm na ordem dos itens, que é a do relógio.
  const proxima = linha.janelas.find((j) => j.inicio > agora && j.desfecho !== 'pulado');
  return {
    agora,
    data,
    manual: motor.manual,
    noAr: descreverNoAr(grade, linha, agora),
    atual: segmento
      ? {
          itemId: segmento.itemId,
          nome: segmento.itemId === null ? null : nomeDe(segmento.itemId),
          fonte: segmento.fonte.tipo,
          inicio: finito(segmento.inicio),
          fim: finito(segmento.fim),
        }
      : null,
    proximo: proxima ? { itemId: proxima.itemId, nome: nomeDe(proxima.itemId), inicio: proxima.inicio } : null,
    sinais: motor.sinais(),
  };
}

@Controller('no-ar')
export class NoArController {
  constructor(
    private readonly playout: PlayoutService,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
  ) {}

  @Get()
  situacao(): SituacaoNoAr {
    return situacaoNoAr(this.playout.runtime, this.dependencias.relogio());
  }

  @Post('assumir-manual')
  @HttpCode(200)
  async assumirManual(): Promise<SituacaoNoAr> {
    const agora = this.dependencias.relogio();
    await this.playout.assumirManual(agora);
    return situacaoNoAr(this.playout.runtime, agora);
  }

  @Post('retomar')
  @HttpCode(200)
  async retomar(): Promise<SituacaoNoAr> {
    const agora = this.dependencias.relogio();
    await this.playout.retomar(agora);
    return situacaoNoAr(this.playout.runtime, agora);
  }
}
