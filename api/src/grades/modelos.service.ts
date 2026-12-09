import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar } from '../servico/erros';
import { ModeloEntidade } from './modelo.entity';
import { GravacaoModelo, ItemModelo, ModeloDoDia } from './tipos';
import { modeloMudou, proximaVersao } from './versao';

const DIAS = [0, 1, 2, 3, 4, 5, 6];

const semModelo = (diaSemana: number): ModeloDoDia => ({ diaSemana, itens: [], gravacoes: [], versao: null });

const doBanco = (linha: ModeloEntidade): ModeloDoDia => ({
  diaSemana: linha.diaSemana,
  itens: linha.itens,
  gravacoes: linha.gravacoes,
  versao: linha.atualizadoEm,
});

/** A grade modelo: uma por dia da semana, que as grades das datas copiam. */
@Injectable()
export class ModelosService {
  constructor(
    @InjectRepository(ModeloEntidade) private readonly repositorio: Repository<ModeloEntidade>,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
  ) {}

  /** O modelo do dia da semana (0 = domingo ... 6 = sábado); sem modelo, as listas vazias e a versão `null`. */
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

  /**
   * Troca o modelo do dia. Sem itens, o dia fica sem modelo (a linha sai do banco, e as gravações junto). Com `versao`
   * (a que a tela leu; `null`: o dia não tinha modelo), só troca se o modelo ainda é aquele, senão 409. Sem `versao`,
   * troca o que houver.
   */
  async salvar(
    dia: number,
    itens: ItemModelo[],
    gravacoes: GravacaoModelo[],
    versao?: number | null,
  ): Promise<ModeloDoDia> {
    for (;;) {
      // Sem versão, a de agora: não confere nada, mas a troca ainda é condicionada a ela, e a versão nova a passa.
      const anterior = versao === undefined ? await this.versaoGuardada(dia) : versao;
      const salvo = await this.trocar(dia, itens, gravacoes, anterior);
      if (salvo !== null) return salvo;
      if (versao !== undefined) falhar(409, modeloMudou(dia));
      // Sem versão, outra gravação passou na frente desta: de novo, por cima da dela.
    }
  }

  /** O `atualizadoEm` do modelo do dia; `null` se o dia não tem modelo. */
  private async versaoGuardada(dia: number): Promise<number | null> {
    return (await this.repositorio.findOneBy({ diaSemana: dia }))?.atualizadoEm ?? null;
  }

  /**
   * Troca o modelo do dia se a versão guardada ainda é `anterior` (`null`: não há linha), num comando só que a
   * confere; `null` se não era (nada mudou).
   */
  private async trocar(
    dia: number,
    itens: ItemModelo[],
    gravacoes: GravacaoModelo[],
    anterior: number | null,
  ): Promise<ModeloDoDia | null> {
    if (itens.length === 0) {
      if (anterior === null) return (await this.repositorio.existsBy({ diaSemana: dia })) ? null : semModelo(dia);
      const { affected } = await this.repositorio.delete({ diaSemana: dia, atualizadoEm: anterior });
      return affected === 0 ? null : semModelo(dia);
    }
    const versao = proximaVersao(anterior, this.dependencias.relogio());
    if (anterior === null) {
      return (await this.inserir({ diaSemana: dia, itens, gravacoes, atualizadoEm: versao }))
        ? { diaSemana: dia, itens, gravacoes, versao }
        : null;
    }
    const { affected } = await this.repositorio.update(
      { diaSemana: dia, atualizadoEm: anterior },
      { itens, gravacoes, atualizadoEm: versao },
    );
    return affected === 0 ? null : { diaSemana: dia, itens, gravacoes, versao };
  }

  /** Insere o modelo de um dia que não tinha; `false` se outra gravação criou o do dia antes (a chave já existe). */
  private async inserir(linha: ModeloEntidade): Promise<boolean> {
    try {
      await this.repositorio.insert(linha);
      return true;
    } catch (erro) {
      if (await this.repositorio.existsBy({ diaSemana: linha.diaSemana })) return false;
      throw erro;
    }
  }
}
