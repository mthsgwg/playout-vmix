import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { falhar, lerOuFalhar } from '../servico/erros';
import { ArmadaService } from './armada.service';
import { GradeDaTela, GradesService, ResumoDaGrade } from './grades.service';
import { lerData, somarDias } from './horarios';
import { lerCorpoDeGerar, lerCorpoDeItens } from './leitura';
import { PlanoPrevisto } from './plano';
import { PlanoService } from './plano.service';
import { GradeSalva } from './tipos';
import { problemasDosItens } from './validacao';

/** O texto da rota `:data`: precisa ser uma data que existe, 'AAAA-MM-DD'. */
const lerDataDaRota = (texto: string): string => lerOuFalhar(() => lerData(texto, 'data'));

@Controller('grades')
export class GradesController {
  constructor(
    private readonly grades: GradesService,
    private readonly armada: ArmadaService,
    private readonly plano: PlanoService,
  ) {}

  @Get()
  listar(@Query('de') de: unknown, @Query('ate') ate: unknown): Promise<ResumoDaGrade[]> {
    const inicio = lerOuFalhar(() => lerData(de, 'de'));
    const fim = lerOuFalhar(() => lerData(ate, 'ate'));
    if (fim < inicio) falhar(400, 'ate: precisa ser a mesma data de "de" ou depois');
    if (fim > somarDias(inicio, 31)) falhar(400, 'o intervalo de "de" a "ate" passa de 31 dias');
    return this.grades.listar(inicio, fim);
  }

  /**
   * A grade, a prévia de cada item do trecho atual (na armada, com o episódio mais novo de cada pasta), as exceções da
   * data e se ela pode ser continuada agora.
   */
  @Get(':data')
  async daData(@Param('data') texto: string): Promise<GradeDaTela> {
    const data = lerDataDaRota(texto);
    const tela = await this.grades.daTela(data);
    return { ...tela, continuacao: await this.armada.estadoDaContinuacao(data) };
  }

  /** O horário previsto de cada item, as contingências, os conflitos e os problemas da grade; sem grade, 404. */
  @Get(':data/plano')
  planoDaData(@Param('data') texto: string): Promise<PlanoPrevisto> {
    return this.plano.daGrade(lerDataDaRota(texto));
  }

  @Post(':data/gerar')
  @HttpCode(200)
  gerar(@Param('data') texto: string, @Body() corpo: unknown): Promise<GradeSalva> {
    const data = lerDataDaRota(texto);
    const { substituir } = lerOuFalhar(() => lerCorpoDeGerar(corpo));
    return this.grades.gerar(data, substituir);
  }

  /**
   * O rascunho troca tudo; a grade armada só muda o que ainda não começou (`ArmadaService.editar`). Com `versao` (a que
   * a tela leu), 409 se outra pessoa mudou a grade depois; sem ela, não confere.
   */
  @Put(':data')
  async salvar(@Param('data') texto: string, @Body() corpo: unknown): Promise<GradeSalva> {
    const data = lerDataDaRota(texto);
    const { itens, gravacoes, versao } = lerOuFalhar(() => lerCorpoDeItens(corpo));
    // `null` é do modelo ("o dia não tinha modelo"); a grade que se edita sempre tem versão.
    if (versao === null) falhar(400, 'versao: deve ser o número que veio com a grade, não null');
    // Antes de tudo: a conferência da edição armada (`conferirEdicao`) supõe uma grade válida.
    const problemas = problemasDosItens(itens, gravacoes);
    if (problemas.length > 0) falhar(400, problemas);
    const atual = await this.grades.daData(data);
    return atual.armada
      ? this.armada.editar(data, itens, gravacoes, versao)
      : this.grades.salvarRascunho(data, itens, gravacoes, versao);
  }

  @Post(':data/armar')
  @HttpCode(200)
  armar(@Param('data') texto: string): Promise<{ grade: GradeSalva; conflitos: string[] }> {
    return this.armada.armar(lerDataDaRota(texto));
  }

  @Post(':data/desarmar')
  @HttpCode(200)
  desarmar(@Param('data') texto: string): Promise<GradeSalva> {
    return this.armada.desarmar(lerDataDaRota(texto));
  }

  /**
   * Continua a grade armada de hoje que já terminou (`ArmadaService.continuar`). O corpo é o do PUT, mas só com os
   * itens e as gravações novos, e a `versao` que a tela leu é obrigatória.
   */
  @Post(':data/continuar')
  @HttpCode(200)
  continuar(@Param('data') texto: string, @Body() corpo: unknown): Promise<GradeSalva> {
    const data = lerDataDaRota(texto);
    const { itens, gravacoes, versao } = lerOuFalhar(() => lerCorpoDeItens(corpo));
    if (versao === undefined || versao === null) falhar(400, 'versao: obrigatório (o número que veio com a grade)');
    return this.armada.continuar(data, itens, gravacoes, versao);
  }

  @Post(':data/itens/:id/reescolher')
  @HttpCode(200)
  reescolher(@Param('data') texto: string, @Param('id') id: string): Promise<GradeSalva> {
    return this.armada.reescolher(lerDataDaRota(texto), id);
  }

  @Delete(':data')
  @HttpCode(204)
  apagar(@Param('data') texto: string): Promise<void> {
    return this.grades.apagar(lerDataDaRota(texto));
  }
}
