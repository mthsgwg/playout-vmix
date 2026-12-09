import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { GradeEntidade } from '../grades/grade.entity';
import { dataDe, Horario, horarioDe } from '../grades/horarios';
import { paraGradeDoMotor } from '../grades/para-o-motor';
import {
  Desfecho,
  diaMes,
  GradeDoDia,
  Instante,
  Item,
  linhaDoTempo,
  planoNominal,
  registro,
  registroDeGcs,
} from '../motor';
import { PlayoutService } from '../no-ar/playout.service';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG, DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar } from '../servico/erros';
import { EventosService } from '../servico/eventos.service';
import { paraCsv } from './csv';

/** Um item da grade que já terminou, com o previsto (plano nominal) e o real (o que aconteceu). */
export interface ItemDoRegistro {
  itemId: string;
  nome: string;
  tipo: Item['tipo'];
  previstoInicio: Horario;
  previstoFim: Horario;
  realInicio: Horario;
  realFim: Horario;
  /** Quando entrou no ar de fato; `null` se não chegou a entrar. */
  noArDesde: Horario | null;
  desfecho: Desfecho;
  /** O `desfecho` em texto para o operador. */
  resultado: string;
}

export type ResultadoDoGc = 'ok' | 'não foi ao ar' | 'falhou';

/** Uma ação de GC de um item que já terminou. */
export interface GcDoRegistro {
  itemId: string;
  /** O nome do item. */
  item: string;
  /** O id do GC padrão. */
  gc: string;
  previsto: Horario;
  /** `null` (junto com `realFim`) se o GC não chegou a ir ao ar. */
  realInicio: Horario | null;
  realFim: Horario | null;
  resultado: ResultadoDoGc;
}

/** Uma linha do registro de eventos da data (avisos, ações do operador, edições). */
export interface EventoDoRegistro {
  em: Horario;
  tipo: string;
  texto: string;
}

export interface RegistroDoDia {
  data: string;
  itens: ItemDoRegistro[];
  gcs: GcDoRegistro[];
  eventos: EventoDoRegistro[];
}

const RESULTADO_DO_DESFECHO: Record<Desfecho, string> = {
  ok: 'ok',
  limite: 'ok (limite)',
  encerrada: 'encerrada antes do limite',
  cortadoPorFixo: 'cortado pelo fixo',
  pulado: 'pulado',
  falhou: 'falhou',
  semSinal: 'sem sinal (contingência)',
  reserva: 'reserva',
};

/** Quantas datas `datas()` devolve: as 60 mais novas bastam para a tela escolher o dia. */
const MAXIMO_DE_DATAS = 60;

const CABECALHO_DO_CSV = [
  'tipo',
  'nome',
  'previsto início',
  'previsto fim',
  'real início',
  'real fim',
  'no ar desde',
  'resultado',
];

function itemDaGrade(grade: GradeDoDia, itemId: string): Item {
  const item = grade.itens.find((candidato) => candidato.id === itemId);
  if (item === undefined) throw new Error(`o item "${itemId}" não está na grade de ${grade.data}`);
  return item;
}

/** O aviso de falha do GC manda; sem ele, o GC que não chegou a entrar no ar (`realInicio` `null`) não foi ao ar. */
function resultadoDoGc(comAviso: boolean, realInicio: Instante | null): ResultadoDoGc {
  if (comAviso) return 'falhou';
  return realInicio === null ? 'não foi ao ar' : 'ok';
}

/** As linhas do CSV: o cabeçalho, os itens e depois os GCs. Campo sem valor sai vazio. */
function linhasDoCsv({ itens, gcs }: RegistroDoDia): string[][] {
  return [
    CABECALHO_DO_CSV,
    ...itens.map((i) => [
      'item',
      i.nome,
      i.previstoInicio,
      i.previstoFim,
      i.realInicio,
      i.realFim,
      i.noArDesde ?? '',
      i.resultado,
    ]),
    ...gcs.map((g) => [
      'gc',
      `${g.item} — GC ${g.gc}`,
      g.previsto,
      '',
      g.realInicio ?? '',
      g.realFim ?? '',
      '',
      g.resultado,
    ]),
  ];
}

/**
 * O registro do que foi ao ar, derivado e não guardado: da grade armada da data e dos fatos que o motor observou, as
 * funções puras do motor dizem o previsto e o real de cada item e de cada GC que já terminou.
 */
@Injectable()
export class RegistroService {
  constructor(
    @InjectRepository(GradeEntidade) private readonly grades: Repository<GradeEntidade>,
    private readonly eventos: EventosService,
    private readonly playout: PlayoutService,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) private readonly config: ConfigPlayout,
  ) {}

  /**
   * As datas das grades armadas até hoje (Brasília), da mais nova para a mais velha, no máximo 60. Uma grade armada
   * para depois de hoje ainda não tem o que registrar; o rascunho (não armado) nunca tem. Lê só a coluna da data.
   */
  async datas(): Promise<string[]> {
    const hoje = dataDe(this.dependencias.relogio());
    const linhas = await this.grades.find({
      select: { data: true },
      where: { armada: true, data: LessThanOrEqual(hoje) },
      order: { data: 'DESC' },
      take: MAXIMO_DE_DATAS,
    });
    return linhas.map((linha) => linha.data);
  }

  /** O registro da data até agora. Sem grade armada, 404; uma armada que o motor não lê é erro nosso (500). */
  async daData(data: string): Promise<RegistroDoDia> {
    const entidade = await this.grades.findOneBy({ data });
    if (entidade === null || !entidade.armada) return falhar(404, `a grade de ${diaMes(data)} não foi armada`);
    const grade = paraGradeDoMotor(entidade);
    const fatos = await this.playout.fatosDaData(data);
    const eventos = await this.eventos.daData(data);
    const agora = this.dependencias.relogio();

    const linha = linhaDoTempo(grade, fatos, this.config.tempos);
    const nominal = planoNominal(grade, this.config.tempos);
    // O Avisador guarda a falha de um GC com esta chave: `gc:<gc>:<item>`.
    const avisos = new Set(eventos.flatMap((e) => (e.tipo === 'aviso' && e.chave !== null ? [e.chave] : [])));

    return {
      data,
      itens: registro(grade, linha, nominal, agora).map((l) => ({
        itemId: l.itemId,
        nome: l.nome,
        tipo: itemDaGrade(grade, l.itemId).tipo,
        previstoInicio: horarioDe(l.previstoInicio),
        previstoFim: horarioDe(l.previstoFim),
        realInicio: horarioDe(l.realInicio),
        realFim: horarioDe(l.realFim),
        noArDesde: l.inicioNoAr === null ? null : horarioDe(l.inicioNoAr),
        desfecho: l.desfecho,
        resultado: RESULTADO_DO_DESFECHO[l.desfecho],
      })),
      gcs: registroDeGcs(grade, linha, nominal, agora).map((l) => ({
        itemId: l.itemId,
        item: itemDaGrade(grade, l.itemId).nome,
        gc: l.gcPadraoId,
        previsto: horarioDe(l.previstoInicio),
        realInicio: l.realInicio === null ? null : horarioDe(l.realInicio),
        realFim: l.realFim === null ? null : horarioDe(l.realFim),
        resultado: resultadoDoGc(avisos.has(`gc:${l.gcPadraoId}:${l.itemId}`), l.realInicio),
      })),
      eventos: eventos.map((e) => ({ em: horarioDe(e.em), tipo: e.tipo, texto: e.texto })),
    };
  }

  /** O mesmo registro como CSV (`paraCsv`): uma linha por item e, depois, uma por GC. */
  async csvDaData(data: string): Promise<string> {
    return paraCsv(linhasDoCsv(await this.daData(data)));
  }
}
