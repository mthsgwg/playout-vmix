import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { falhar, lerOuFalhar } from '../servico/erros';
import { lerCorpoDeItens } from './leitura';
import { ModelosService } from './modelos.service';
import { PlanoPrevisto } from './plano';
import { PlanoService } from './plano.service';
import { ModeloDoDia } from './tipos';
import { problemasDosItens } from './validacao';

/** O texto de um dia da semana (`:dia`): um inteiro de 0 a 6 escrito assim, sem sinal, zero à esquerda nem ponto. */
function lerDia(texto: string): number {
  if (!/^[0-6]$/.test(texto)) falhar(400, 'dia da semana inválido: use 0 (domingo) a 6 (sábado)');
  return Number(texto);
}

@Controller('modelos')
export class ModelosController {
  constructor(
    private readonly modelos: ModelosService,
    private readonly plano: PlanoService,
  ) {}

  @Get()
  todos(): Promise<ModeloDoDia[]> {
    return this.modelos.todos();
  }

  @Get(':dia')
  doDia(@Param('dia') dia: string): Promise<ModeloDoDia> {
    return this.modelos.doDia(lerDia(dia));
  }

  /** O plano do modelo na próxima data do dia da semana (hoje, se hoje é ele); sem modelo, 404. */
  @Get(':dia/plano')
  planoDoDia(@Param('dia') dia: string): Promise<PlanoPrevisto> {
    return this.plano.doModelo(lerDia(dia));
  }

  /** Troca o modelo do dia; com `versao` (a que a tela leu; `null`: não tinha modelo), 409 se outra pessoa mudou. */
  @Put(':dia')
  async salvar(@Param('dia') dia: string, @Body() corpo: unknown): Promise<ModeloDoDia> {
    const diaSemana = lerDia(dia);
    const { itens, gravacoes, versao } = lerOuFalhar(() => lerCorpoDeItens(corpo));
    const problemas = problemasDosItens(itens, gravacoes);
    if (problemas.length > 0) falhar(400, problemas);
    return this.modelos.salvar(diaSemana, itens, gravacoes, versao);
  }
}
