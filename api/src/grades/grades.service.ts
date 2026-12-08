import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import { InfoArquivo } from '../midia/arquivos';
import { episodioAntigo, infoDaOrigem, Origem } from '../midia/episodio';
import { DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar } from '../servico/erros';
import { diaDaSemana, Horario, nomeDoDiaDaSemana, textoDaData } from './horarios';
import { GradeEntidade } from './grade.entity';
import { ModelosService } from './modelos.service';
import { Congelado, gerarGrade, GradeSalva, GravacaoModelo, ItemModelo, Previa } from './tipos';

/** Uma linha da lista de grades. */
export interface ResumoDaGrade {
  data: string;
  armada: boolean;
  /** Quantos itens. */
  itens: number;
  /** O horário fixo do primeiro item; `null` se a grade não tem itens. */
  primeiro: Horario | null;
}

type PreviaDeUmArquivo = NonNullable<Previa['reserva']>;

/** O 404 da data sem grade. */
export const semGrade = (data: string): string => `não há grade de ${textoDaData(data)}`;

/** O 409 de quem tenta mexer na grade armada; `acao` completa "desarme para ...". */
const armadaPara = (data: string, acao: string): string =>
  `a grade de ${textoDaData(data)} está armada: desarme para ${acao}`;

/** A grade como a API a mostra (sem `atualizadoEm`). */
export const doBanco = (linha: GradeEntidade): GradeSalva => ({
  data: linha.data,
  armada: linha.armada,
  armadaEm: linha.armadaEm,
  itens: linha.itens,
  gravacoes: linha.gravacoes,
});

/** Só o que é de `InfoArquivo`: o episódio do congelado traz a duração, e a prévia do rascunho não a tem. */
const infoDe = (arquivo: InfoArquivo): InfoArquivo => ({
  caminho: arquivo.caminho,
  modificadoEm: arquivo.modificadoEm,
  tamanho: arquivo.tamanho,
});

const doArquivo = (arquivo: InfoArquivo, data: string): PreviaDeUmArquivo => ({
  arquivo: infoDe(arquivo),
  antigo: episodioAntigo(arquivo, data),
  erro: null,
});

/** O horário fixo do primeiro item (de uma grade ou de um modelo); `null` sem itens ou sem horário fixo no primeiro. */
export const primeiroHorario = (itens: ReadonlyArray<Pick<ItemModelo, 'inicio'>>): Horario | null =>
  itens.length > 0 && itens[0].inicio.tipo === 'fixo' ? itens[0].inicio.horario : null;

/** A prévia de uma grade armada: o que foi congelado, sem tocar o disco. */
function previaDoCongelado(itemId: string, congelado: Congelado, data: string): Previa {
  if (congelado.tipo === 'gravado') return { itemId, ...doArquivo(congelado.arquivo, data), reserva: null };
  return {
    itemId,
    arquivo: null,
    antigo: false,
    erro: null,
    reserva: congelado.reserva === null ? null : doArquivo(congelado.reserva, data),
  };
}

/** As grades das datas: copiadas do modelo, editadas como rascunho enquanto não armadas, com a prévia dos arquivos. */
@Injectable()
export class GradesService {
  constructor(
    @InjectRepository(GradeEntidade) private readonly repositorio: Repository<GradeEntidade>,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    private readonly modelos: ModelosService,
  ) {}

  /** As grades de `de` a `ate` (as duas pontas entram), em ordem de data; data sem grade não aparece. */
  async listar(de: string, ate: string): Promise<ResumoDaGrade[]> {
    const linhas = await this.repositorio.find({ where: { data: Between(de, ate) }, order: { data: 'ASC' } });
    return linhas.map((l) => ({
      data: l.data,
      armada: l.armada,
      itens: l.itens.length,
      primeiro: primeiroHorario(l.itens),
    }));
  }

  /** A grade da data; 404 se não há. */
  async daData(data: string): Promise<GradeSalva> {
    const linha = await this.repositorio.findOneBy({ data });
    if (linha === null) falhar(404, semGrade(data));
    return doBanco(linha);
  }

  /**
   * Copia o modelo do dia da semana da data para a grade dela. Com grade já gravada só troca se mandarem `substituir`,
   * e a grade armada nunca é trocada.
   */
  async gerar(data: string, substituir: boolean): Promise<GradeSalva> {
    const dia = diaDaSemana(data);
    const modelo = await this.modelos.doDia(dia);
    if (modelo.itens.length === 0) falhar(404, `não há modelo para ${nomeDoDiaDaSemana(dia)}`);

    const existente = await this.repositorio.findOneBy({ data });
    if (existente?.armada) falhar(409, armadaPara(data, 'gerar de novo'));
    if (existente && !substituir) {
      falhar(409, `já existe grade de ${textoDaData(data)}: mande substituir para trocar`);
    }

    const grade = gerarGrade(modelo, data);
    if (existente === null) {
      await this.repositorio.upsert({ ...grade, atualizadoEm: this.dependencias.relogio() }, ['data']);
    } else {
      await this.trocarSeNaoArmada(grade, armadaPara(data, 'gerar de novo'));
    }
    return grade;
  }

  /**
   * Troca os itens e as gravações do rascunho, sem nada congelado. Nunca os da grade armada (a edição dela é a do
   * `ArmadaService`): armada entre a leitura do PUT e esta gravação, 409.
   */
  async salvarRascunho(data: string, itens: ItemModelo[], gravacoes: GravacaoModelo[]): Promise<GradeSalva> {
    const grade: GradeSalva = {
      data,
      armada: false,
      armadaEm: null,
      itens: itens.map((item) => ({ ...item, congelado: null })),
      gravacoes,
    };
    const armadaAgora = `a grade de ${textoDaData(data)} acabou de ser armada; abra de novo e refaça a edição`;
    await this.trocarSeNaoArmada(grade, armadaAgora);
    return grade;
  }

  /** Apaga a grade da data; 404 se não há, 409 se está armada. */
  async apagar(data: string): Promise<void> {
    // A condição vai no próprio comando: uma grade armada entre a conferência e o apagar não some.
    const { affected } = await this.repositorio.delete({ data, armada: false });
    if (affected === 0) await this.recusarSemGradeOuArmada(data, armadaPara(data, 'apagar'));
  }

  /** Para cada item: o arquivo que ele teria (a grade armada mostra o congelado, as outras olham o disco). */
  previa(grade: GradeSalva): Promise<Previa[]> {
    return Promise.all(
      grade.itens.map((item) =>
        item.congelado === null
          ? this.previaDoDisco(item, grade.data)
          : previaDoCongelado(item.id, item.congelado, grade.data),
      ),
    );
  }

  /**
   * Grava itens e gravações da grade que já existe, no mesmo comando que confere que ela não está armada (o armar
   * não pode ser atropelado por uma edição que o confere antes e grava depois). Sem a linha: 404; armada: 409 com
   * `textoSeArmada`.
   */
  private async trocarSeNaoArmada(grade: GradeSalva, textoSeArmada: string): Promise<void> {
    const { affected } = await this.repositorio.update(
      { data: grade.data, armada: false },
      {
        armada: false,
        armadaEm: null,
        itens: grade.itens,
        gravacoes: grade.gravacoes,
        atualizadoEm: this.dependencias.relogio(),
      },
    );
    if (affected === 0) await this.recusarSemGradeOuArmada(grade.data, textoSeArmada);
  }

  /** Um comando condicionado a "não armada" não mexeu em nada: foi porque a grade não existe (404) ou porque está armada (409). */
  private async recusarSemGradeOuArmada(data: string, textoSeArmada: string): Promise<never> {
    const linha = await this.repositorio.findOneBy({ data });
    return linha === null ? falhar(404, semGrade(data)) : falhar(409, textoSeArmada);
  }

  private async previaDoDisco(item: ItemModelo, data: string): Promise<Previa> {
    if (item.tipo === 'gravado')
      return { itemId: item.id, ...(await this.arquivoDaOrigem(item.origem, data)), reserva: null };
    return {
      itemId: item.id,
      arquivo: null,
      antigo: false,
      erro: null,
      reserva: item.reserva === null ? null : await this.arquivoDaOrigem(item.reserva, data),
    };
  }

  /** O arquivo da origem, sem ffprobe; o motivo de não achar vai em `erro`, e não derruba a prévia dos outros itens. */
  private async arquivoDaOrigem(origem: Origem, data: string): Promise<PreviaDeUmArquivo> {
    try {
      return doArquivo(await infoDaOrigem(origem, this.dependencias.arquivos), data);
    } catch (erro) {
      return { arquivo: null, antigo: false, erro: erro instanceof Error ? erro.message : String(erro) };
    }
  }
}
