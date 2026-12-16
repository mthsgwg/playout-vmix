import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import { InfoArquivo } from '../midia/arquivos';
import { episodioAntigo, escolherEpisodio, infoDaOrigem, Origem } from '../midia/episodio';
import { DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar } from '../servico/erros';
import { Excecoes, excecoesDaData } from './excecoes';
import { diaDaSemana, Horario, nomeDoDiaDaSemana, textoDaData } from './horarios';
import { GradeEntidade } from './grade.entity';
import { ModelosService } from './modelos.service';
import {
  Congelado,
  EstadoDaContinuacao,
  gerarGrade,
  GradeSalva,
  GravacaoModelo,
  ItemDia,
  ItemModelo,
  Previa,
  PreviaDoArquivo,
} from './tipos';
import { trechoAtual } from './trechos';
import { gradeMudou, proximaVersao } from './versao';

/** Uma linha da lista de grades. */
export interface ResumoDaGrade {
  data: string;
  armada: boolean;
  /** Quantos itens. */
  itens: number;
  /** O horário fixo do primeiro item; `null` se a grade não tem itens. */
  primeiro: Horario | null;
}

/**
 * A grade como a tela a abre: a grade, o arquivo de cada item do trecho atual (os de trechos encerrados já foram ao
 * ar), o que mudou só nesta data e se ela pode ser continuada agora (`ArmadaService.estadoDaContinuacao`).
 */
export interface GradeDaTela {
  grade: GradeSalva;
  previa: Previa[];
  excecoes: Excecoes;
  continuacao: EstadoDaContinuacao;
}

/** O que o PUT e o gerar trocam numa grade que não está armada. */
type TrocaDoRascunho = Pick<GradeEntidade, 'itens' | 'gravacoes'> & Partial<Pick<GradeEntidade, 'modelo'>>;

/** O 404 da data sem grade. */
export const semGrade = (data: string): string => `não há grade de ${textoDaData(data)}`;

/** O 409 de quem tenta mexer na grade armada; `acao` completa "desarme para ...". */
const armadaPara = (data: string, acao: string): string =>
  `a grade de ${textoDaData(data)} está armada: desarme para ${acao}`;

/** A grade como a API a mostra: o `atualizadoEm` é a `versao`, e o modelo guardado fica de fora. */
export const doBanco = (linha: GradeEntidade): GradeSalva => ({
  data: linha.data,
  armada: linha.armada,
  armadaEm: linha.armadaEm,
  itens: linha.itens,
  gravacoes: linha.gravacoes,
  trechos: linha.trechos ?? [],
  versao: linha.atualizadoEm,
});

/** Só o que é de `InfoArquivo`: o episódio do congelado traz a duração, e a prévia do rascunho não a tem. */
const infoDe = (arquivo: InfoArquivo): InfoArquivo => ({
  caminho: arquivo.caminho,
  modificadoEm: arquivo.modificadoEm,
  tamanho: arquivo.tamanho,
});

const doArquivo = (arquivo: InfoArquivo, data: string): PreviaDoArquivo => ({
  arquivo: infoDe(arquivo),
  antigo: episodioAntigo(arquivo, data),
  erro: null,
  maisNovo: null,
});

/** A parte de arquivo da live, que não tem arquivo próprio (só a reserva), e da Rede Minas, que não tem nenhum. */
const SEM_ARQUIVO: PreviaDoArquivo = { arquivo: null, antigo: false, erro: null, maisNovo: null };

const mesmoArquivo = (a: InfoArquivo, b: InfoArquivo): boolean =>
  a.caminho === b.caminho && a.modificadoEm === b.modificadoEm && a.tamanho === b.tamanho;

/** O horário fixo do primeiro item (de uma grade ou de um modelo); `null` sem itens ou sem horário fixo no primeiro. */
export const primeiroHorario = (itens: ReadonlyArray<Pick<ItemModelo, 'inicio'>>): Horario | null =>
  itens.length > 0 && itens[0].inicio.tipo === 'fixo' ? itens[0].inicio.horario : null;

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
    return doBanco(await this.linhaDaData(data));
  }

  /**
   * A grade da data com a prévia (só a do trecho atual: um arquivo que já foi ao ar e saiu da pasta não é aviso) e as
   * exceções, que vêm do modelo guardado quando ela foi gerada (o modelo de agora pode já ser outro); 404 se não há. A
   * `continuacao` é o controller que junta.
   */
  async daTela(data: string): Promise<Omit<GradeDaTela, 'continuacao'>> {
    const linha = await this.linhaDaData(data);
    const grade = doBanco(linha);
    const previa = await this.previa(trechoAtual(grade));
    return { grade, previa, excecoes: excecoesDaData(grade.itens, linha.modelo) };
  }

  /**
   * Copia o modelo do dia da semana da data para a grade dela, e guarda os itens do modelo (para as exceções). Com
   * grade já gravada só troca se mandarem `substituir`, e a grade armada nunca é trocada.
   */
  async gerar(data: string, substituir: boolean): Promise<GradeSalva> {
    const dia = diaDaSemana(data);
    const modelo = await this.modelos.doDia(dia);
    if (modelo.itens.length === 0) falhar(404, `não há modelo para ${nomeDoDiaDaSemana(dia)}`);

    const existente = await this.repositorio.findOneBy({ data });
    if (existente?.armada) falhar(409, armadaPara(data, 'gerar de novo'));
    const jaExiste = `já existe grade de ${textoDaData(data)}: mande substituir para trocar`;
    if (existente && !substituir) falhar(409, jaExiste);

    const grade = gerarGrade(modelo, data);
    if (existente === null) {
      const versao = proximaVersao(null, this.dependencias.relogio());
      if (await this.inserir({ ...grade, modelo: modelo.itens, atualizadoEm: versao })) return { ...grade, versao };
      // Outro pedido gerou a da data no meio: é como se ela já existisse.
      if (!substituir) falhar(409, jaExiste);
    }
    const troca = { itens: grade.itens, gravacoes: grade.gravacoes, modelo: modelo.itens };
    const versao = await this.trocarSeNaoArmada(data, troca, undefined, armadaPara(data, 'gerar de novo'));
    return { ...grade, versao };
  }

  /**
   * Troca os itens e as gravações do rascunho, sem nada congelado. Nunca os da grade armada (a edição dela é a do
   * `ArmadaService`): armada entre a leitura do PUT e esta gravação, 409. Com `versao` (a que a tela leu), só troca se
   * a grade ainda é aquela, senão 409; sem ela, troca o que houver.
   */
  async salvarRascunho(
    data: string,
    itens: ItemModelo[],
    gravacoes: GravacaoModelo[],
    versao?: number,
  ): Promise<GradeSalva> {
    const semCongelado = itens.map((item) => ({ ...item, congelado: null }));
    const armadaAgora = `a grade de ${textoDaData(data)} acabou de ser armada; abra de novo e refaça a edição`;
    const nova = await this.trocarSeNaoArmada(data, { itens: semCongelado, gravacoes }, versao, armadaAgora);
    return { data, armada: false, armadaEm: null, itens: semCongelado, gravacoes, trechos: [], versao: nova };
  }

  /** Apaga a grade da data; 404 se não há, 409 se está armada. */
  async apagar(data: string): Promise<void> {
    // A condição vai no próprio comando: uma grade armada entre a conferência e o apagar não some.
    const { affected } = await this.repositorio.delete({ data, armada: false });
    if (affected === 0) await this.recusarSemGradeOuArmada(data, armadaPara(data, 'apagar'));
  }

  /**
   * Para cada item: o arquivo que ele teria. A grade armada mostra o congelado, e o disco só é lido nas origens
   * `pasta`, para dizer se chegou episódio mais novo; as outras olham o disco.
   */
  previa(grade: GradeSalva): Promise<Previa[]> {
    return Promise.all(
      grade.itens.map((item) =>
        item.congelado === null
          ? this.previaDoDisco(item, grade.data)
          : this.previaDoCongelado(item, item.congelado, grade.data),
      ),
    );
  }

  private async linhaDaData(data: string): Promise<GradeEntidade> {
    const linha = await this.repositorio.findOneBy({ data });
    if (linha === null) falhar(404, semGrade(data));
    return linha;
  }

  /** Insere a grade de uma data que não tinha; `false` se outro pedido criou a da data antes (a chave já existe). */
  private async inserir(linha: GradeEntidade): Promise<boolean> {
    try {
      await this.repositorio.insert(linha);
      return true;
    } catch (erro) {
      if (await this.repositorio.existsBy({ data: linha.data })) return false;
      throw erro;
    }
  }

  /**
   * Grava a `troca` na grade que já existe e devolve a versão nova, no mesmo comando que confere que ela não está
   * armada (o armar não pode ser atropelado por uma edição que o confere antes e grava depois) e que ela ainda está na
   * versão `versao`. Sem `versao`, na de agora: não confere nada, mas a versão nova ainda passa a de antes, e se outra
   * gravação passa na frente, grava de novo por cima dela. Sem a linha: 404; armada: 409 com `textoSeArmada`; outra
   * versão: 409.
   */
  private async trocarSeNaoArmada(
    data: string,
    troca: TrocaDoRascunho,
    versao: number | undefined,
    textoSeArmada: string,
  ): Promise<number> {
    for (;;) {
      const anterior = versao ?? (await this.versaoDoRascunho(data, textoSeArmada));
      const nova = proximaVersao(anterior, this.dependencias.relogio());
      const { affected } = await this.repositorio.update(
        { data, armada: false, atualizadoEm: anterior },
        { ...troca, armada: false, armadaEm: null, atualizadoEm: nova },
      );
      if (affected !== 0) return nova;
      if (versao !== undefined) {
        await this.versaoDoRascunho(data, textoSeArmada);
        falhar(409, gradeMudou(data));
      }
    }
  }

  /** A versão da grade da data que não está armada; sem grade, 404; armada, 409 com `textoSeArmada`. */
  private async versaoDoRascunho(data: string, textoSeArmada: string): Promise<number> {
    const linha = await this.linhaDaData(data);
    if (linha.armada) falhar(409, textoSeArmada);
    return linha.atualizadoEm;
  }

  /** Um comando condicionado a "não armada" não mexeu em nada: foi porque a grade não existe (404) ou porque está armada (409). */
  private async recusarSemGradeOuArmada(data: string, textoSeArmada: string): Promise<never> {
    const linha = await this.repositorio.findOneBy({ data });
    return linha === null ? falhar(404, semGrade(data)) : falhar(409, textoSeArmada);
  }

  private async previaDoDisco(item: ItemModelo, data: string): Promise<Previa> {
    if (item.tipo === 'gravado')
      return { itemId: item.id, ...(await this.arquivoDaOrigem(item.origem, data)), reserva: null };
    if (item.tipo === 'rede') return { itemId: item.id, ...SEM_ARQUIVO, reserva: null };
    return {
      itemId: item.id,
      ...SEM_ARQUIVO,
      reserva: item.reserva === null ? null : await this.arquivoDaOrigem(item.reserva, data),
    };
  }

  /** O arquivo da origem, sem ffprobe; o motivo de não achar vai em `erro`, e não derruba a prévia dos outros itens. */
  private async arquivoDaOrigem(origem: Origem, data: string): Promise<PreviaDoArquivo> {
    try {
      return doArquivo(await infoDaOrigem(origem, this.dependencias.arquivos), data);
    } catch (erro) {
      return { ...SEM_ARQUIVO, erro: erro instanceof Error ? erro.message : String(erro) };
    }
  }

  /** A prévia de um item da grade armada: o que foi congelado, sem ffprobe, e o episódio mais novo de cada pasta. */
  private async previaDoCongelado(item: ItemDia, congelado: Congelado, data: string): Promise<Previa> {
    if (congelado.tipo === 'gravado') {
      const origem = item.tipo === 'gravado' ? item.origem : null;
      return { itemId: item.id, ...(await this.arquivoCongelado(congelado.arquivo, origem, data)), reserva: null };
    }
    if (congelado.tipo === 'rede') return { itemId: item.id, ...SEM_ARQUIVO, reserva: null };
    const reserva = item.tipo === 'live' ? item.reserva : null;
    return {
      itemId: item.id,
      ...SEM_ARQUIVO,
      reserva: congelado.reserva === null ? null : await this.arquivoCongelado(congelado.reserva, reserva, data),
    };
  }

  private async arquivoCongelado(arquivo: InfoArquivo, origem: Origem | null, data: string): Promise<PreviaDoArquivo> {
    return { ...doArquivo(arquivo, data), maisNovo: await this.maisNovoQue(arquivo, origem) };
  }

  /**
   * O episódio que a pasta da `origem` escolheria agora, se não é o `congelado` (outro caminho, outra data ou outro
   * tamanho); `null` se é o mesmo, se a origem não é uma pasta ou se a pasta não pôde ser lida (a prévia segue a do
   * congelado: é ele que vai ao ar).
   */
  private async maisNovoQue(congelado: InfoArquivo, origem: Origem | null): Promise<InfoArquivo | null> {
    if (origem?.tipo !== 'pasta') return null;
    try {
      const agora = await escolherEpisodio(this.dependencias.arquivos, origem.caminho);
      return mesmoArquivo(agora, congelado) ? null : infoDe(agora);
    } catch {
      return null;
    }
  }
}
