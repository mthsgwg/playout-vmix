import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { falhar, lerOuFalhar } from '../servico/erros';
import { GradesService, ResumoDaGrade } from './grades.service';
import { lerData, somarDias } from './horarios';
import { lerCorpoDeGerar, lerCorpoDeItens } from './leitura';
import { GradeSalva, Previa } from './tipos';
import { problemasDosItens } from './validacao';

/** O texto da rota `:data`: precisa ser uma data que existe, 'AAAA-MM-DD'. */
const lerDataDaRota = (texto: string): string => lerOuFalhar(() => lerData(texto, 'data'));

@Controller('grades')
export class GradesController {
  constructor(private readonly grades: GradesService) {}

  @Get()
  listar(@Query('de') de: unknown, @Query('ate') ate: unknown): Promise<ResumoDaGrade[]> {
    const inicio = lerOuFalhar(() => lerData(de, 'de'));
    const fim = lerOuFalhar(() => lerData(ate, 'ate'));
    if (fim < inicio) falhar(400, 'ate: precisa ser a mesma data de "de" ou depois');
    if (fim > somarDias(inicio, 31)) falhar(400, 'o intervalo de "de" a "ate" passa de 31 dias');
    return this.grades.listar(inicio, fim);
  }

  @Get(':data')
  async daData(@Param('data') texto: string): Promise<{ grade: GradeSalva; previa: Previa[] }> {
    const grade = await this.grades.daData(lerDataDaRota(texto));
    return { grade, previa: await this.grades.previa(grade) };
  }

  @Post(':data/gerar')
  @HttpCode(200)
  gerar(@Param('data') texto: string, @Body() corpo: unknown): Promise<GradeSalva> {
    const data = lerDataDaRota(texto);
    const { substituir } = lerOuFalhar(() => lerCorpoDeGerar(corpo));
    return this.grades.gerar(data, substituir);
  }

  @Put(':data')
  salvarRascunho(@Param('data') texto: string, @Body() corpo: unknown): Promise<GradeSalva> {
    const data = lerDataDaRota(texto);
    const { itens, gravacoes } = lerOuFalhar(() => lerCorpoDeItens(corpo));
    const problemas = problemasDosItens(itens, gravacoes);
    if (problemas.length > 0) falhar(400, problemas);
    return this.grades.salvarRascunho(data, itens, gravacoes);
  }

  @Delete(':data')
  @HttpCode(204)
  apagar(@Param('data') texto: string): Promise<void> {
    return this.grades.apagar(lerDataDaRota(texto));
  }
}
