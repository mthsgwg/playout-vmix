import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { ModeloEntidade } from './modelo.entity';
import { GravacaoModelo, ItemModelo, ModeloDoDia } from './tipos';

const DIAS = [0, 1, 2, 3, 4, 5, 6];

const semModelo = (diaSemana: number): ModeloDoDia => ({ diaSemana, itens: [], gravacoes: [] });

const doBanco = (linha: ModeloEntidade): ModeloDoDia => ({
  diaSemana: linha.diaSemana,
  itens: linha.itens,
  gravacoes: linha.gravacoes,
});

/** A grade modelo: uma por dia da semana, que as grades das datas copiam. */
@Injectable()
export class ModelosService {
  constructor(
    @InjectRepository(ModeloEntidade) private readonly repositorio: Repository<ModeloEntidade>,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
  ) {}

  /** O modelo do dia da semana (0 = domingo ... 6 = sábado); sem modelo, as listas vazias. */
  async doDia(dia: number): Promise<ModeloDoDia> {
    const linha = await this.repositorio.findOneBy({ diaSemana: dia });
    return linha ? doBanco(linha) : semModelo(dia);
  }

  /** Os 7 dias, de 0 a 6. */
  async todos(): Promise<ModeloDoDia[]> {
    const linhas = new Map((await this.repositorio.find()).map((l) => [l.diaSemana, l]));
    return DIAS.map((dia) => {
      const linha = linhas.get(dia);
      return linha ? doBanco(linha) : semModelo(dia);
    });
  }

  /** Troca o modelo do dia. Sem itens, o dia fica sem modelo (a linha sai do banco, e as gravações junto). */
  async salvar(dia: number, itens: ItemModelo[], gravacoes: GravacaoModelo[]): Promise<ModeloDoDia> {
    if (itens.length === 0) {
      await this.repositorio.delete({ diaSemana: dia });
      return semModelo(dia);
    }
    // Um comando só (insere ou troca): dois PUTs do mesmo dia ao mesmo tempo não esbarram na chave.
    const linha = { diaSemana: dia, itens, gravacoes, atualizadoEm: this.dependencias.relogio() };
    await this.repositorio.upsert(linha, ['diaSemana']);
    return { diaSemana: dia, itens, gravacoes };
  }
}
