import { BeforeApplicationShutdown, Inject, Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThanOrEqual, Repository } from 'typeorm';
import { escreverNoLog } from '../adaptadores/registrador';
import { GradeEntidade } from '../grades/grade.entity';
import { dataDe, horarioDe, somarDias } from '../grades/horarios';
import { paraGradeDoMotor } from '../grades/para-o-motor';
import { CHAVE_DO_DESFAZER, trechoAtual } from '../grades/trechos';
import { Fato, GradeDoDia, Instante, Motor, SementesMotor } from '../motor';
import { ConfigPlayout } from '../runtime/config';
import { GanchosRuntime } from '../runtime/montagem';
import { chaveDoTrecho, Runtime } from '../runtime/runtime';
import { CONFIG, DEPENDENCIAS, DependenciasServico, LACOS } from '../servico/dependencias';
import { falhar, motivoDe } from '../servico/erros';
import { Evento, TipoEvento } from '../servico/evento.entity';
import { EventosService } from '../servico/eventos.service';
import { FatoSalvo } from './fato.entity';
import { GradesNoAr, PlanoArmado } from './grades-no-ar';

const VAZIAS: SementesMotor = { fatos: [], avisosEmitidos: [], manual: false };

/** A chave do aviso do resumo do fim da grade (`Avisador`): sai um por trecho, e a continuação o deixa sair de novo. */
const chaveDoResumo = (data: string): string => `resumo:${data}`;

/** '10h05': a hora de Brasília com que os textos dos eventos começam. */
function horaDoEvento(agora: Instante): string {
  const [hh, mm] = horarioDe(agora).split(':');
  return `${hh}h${mm}`;
}

/**
 * O runtime dentro do serviço: dá a ele as grades armadas (`GradesNoAr`) e guarda no banco o que o motor produz (fatos,
 * avisos) e o manual, para o motor que nascer depois de um reinício continuar de onde o anterior parou.
 *
 * As gravações passam por uma fila só: cada uma começa quando a anterior termina, então os fatos chegam à tabela na
 * ordem em que o motor os produziu. Uma gravação que falha vai para o log e a fila segue. Os ganchos do runtime são
 * síncronos: põem na memória na hora e deixam a gravação na fila, sem esperar. O manual e o retomar esperam a vez da
 * gravação deles: o evento é o único registro do modo.
 */
@Injectable()
export class PlayoutService implements OnModuleInit, BeforeApplicationShutdown, OnApplicationShutdown {
  readonly runtime: Runtime;
  private readonly gradesNoAr: GradesNoAr;
  /** O fim da fila de gravações. Nunca rejeita. */
  private gravacoes: Promise<unknown> = Promise.resolve();
  /** Data → o `agora` do último "assumir manual" nesta execução do serviço (o `retomar` tira a data). */
  private readonly manuais = new Map<string, Instante>();
  /** O banco está falhando (a última gravação falhou, e a falha já foi relatada); uma gravação que dá certo encerra. */
  private registroEmFalha = false;

  constructor(
    @InjectRepository(FatoSalvo) private readonly fatos: Repository<FatoSalvo>,
    @InjectRepository(GradeEntidade) private readonly grades: Repository<GradeEntidade>,
    private readonly eventos: EventosService,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) config: ConfigPlayout,
    @Inject(LACOS) private readonly lacos: boolean,
  ) {
    this.gradesNoAr = new GradesNoAr(config.tempos);
    const ganchos: GanchosRuntime = {
      sementes: (data) => this.gradesNoAr.sementes(data),
      aoAcrescentarFatos: (data, fatos) => {
        this.gradesNoAr.acrescentarFatos(data, fatos);
        const linhas = fatos.map((fato) => ({ data, fato }));
        void this.gravar(data, 'fatos', () => this.fatos.insert(linhas));
      },
      aoAvisar: (data, aviso) => {
        this.gradesNoAr.acrescentarAviso(data, aviso.chave);
        const evento = { data, em: aviso.em, tipo: 'aviso' as const, chave: aviso.chave, texto: aviso.texto };
        void this.gravar(data, `o aviso ${aviso.chave}`, () => this.eventos.registrar(evento));
      },
    };
    this.runtime = dependencias.criarRuntime(this.gradesNoAr, ganchos);
  }

  /** Partida: as grades armadas de ontem em diante, com as sementes guardadas; com os laços, liga tudo. */
  async onModuleInit(): Promise<void> {
    const ontem = somarDias(dataDe(this.dependencias.relogio()), -1);
    const armadas = await this.grades.find({ where: { armada: true, data: MoreThanOrEqual(ontem) } });
    for (const grade of armadas) this.carregar(grade, await this.sementesDoBanco(grade.data));
    if (this.lacos) {
      this.dependencias.ligar();
      this.runtime.iniciar();
    }
  }

  /** Antes de o TypeORM fechar o banco (no `onApplicationShutdown` dele): para o runtime e espera a fila de gravações. */
  async beforeApplicationShutdown(): Promise<void> {
    this.runtime.parar();
    await this.esperarGravacoes();
  }

  onApplicationShutdown(): void {
    this.dependencias.desligar();
  }

  /** A data da grade em andamento (a do motor); `null` fora dela. */
  get dataEmAndamento(): string | null {
    return this.runtime.dataEmAndamento;
  }

  /**
   * O runtime já encerrou neste processo o trecho atual da data (o que está na memória dele): o que mudar nele não vai
   * mais ao ar. Data sem grade armada na memória: encerrou se algum trecho dela encerrou. Um trecho novo, aberto por
   * uma continuação, ainda não encerrou.
   */
  encerrou(data: string): boolean {
    const encerrado = this.runtime.trechoEncerrado(data);
    if (encerrado === null) return false;
    const plano = this.gradesNoAr.planoDe(data);
    return plano === null || encerrado === chaveDoTrecho(plano.grade);
  }

  /** Fecha na hora o motor da data se ele está em manual (`Runtime.encerrarNoManual`): `true` se fechou. */
  encerrarNoManual(data: string): boolean {
    return this.runtime.encerrarNoManual(data);
  }

  /**
   * Abre na memória do runtime o trecho novo da data (`grade`, só o trecho), aberto por uma continuação: o motor dele
   * nasce no preparo do primeiro item. As sementes da data seguem (os fatos e os avisos já emitidos), menos o resumo do
   * fim da grade, para o trecho novo mandar o seu; e ele começa no automático, mesmo que o anterior tenha terminado em
   * manual. Quem chama já fechou o motor do trecho anterior.
   */
  abrirTrecho(data: string, grade: GradeDoDia): void {
    const sementes = this.gradesNoAr.sementes(data) ?? VAZIAS;
    const resumo = chaveDoResumo(data);
    this.gradesNoAr.definir(data, grade, {
      fatos: sementes.fatos,
      avisosEmitidos: sementes.avisosEmitidos.filter((chave) => chave !== resumo),
      manual: false,
    });
    this.manuais.delete(data);
  }

  /**
   * As sementes da data como ficam quando a última continuação é desfeita, antes de o evento do desfazer ser gravado:
   * as do banco sem ela (`sementesDoBanco`). O manual e o resumo do trecho de antes dela voltam.
   */
  sementesAoDesfazer(data: string): Promise<SementesMotor> {
    return this.sementesDoBanco(data, true);
  }

  /**
   * O contrário do `abrirTrecho`: a memória do runtime volta ao trecho anterior da data (`grade`, só o trecho), com as
   * `sementes` de antes da continuação (`sementesAoDesfazer`). Depois de um reinício, o motor desse trecho pode nascer
   * de novo (até 30 min depois do fim dele): ele nasce como nasceria sem a continuação, no manual se ela terminou no
   * manual, e sem mandar o resumo outra vez. Com o motor da data rodando, 409 (quem chama já recusou antes).
   */
  desfazerTrecho(data: string, grade: GradeDoDia, sementes: SementesMotor): void {
    if (this.runtime.dataEmAndamento === data) falhar(409, 'a grade está no ar; use Assumir manual');
    this.gradesNoAr.definir(data, grade, sementes);
  }

  /** A grade armada da data na memória do runtime e o plano nominal dela; `null` se a data não tem grade armada. */
  planoArmadoDe(data: string): PlanoArmado | null {
    return this.gradesNoAr.planoDe(data);
  }

  /**
   * Desde quando a data está no manual: o `agora` do último "assumir manual" dela nesta execução do serviço; `null` fora
   * do manual, ou no manual que veio das sementes (de antes de um reinício).
   */
  manualDesde(data: string): Instante | null {
    return this.manuais.get(data) ?? null;
  }

  /** Edição da grade em andamento: passa ao runtime, que aceita ou lança (`EdicaoRecusada`, grade inválida). */
  trocarGrade(grade: GradeDoDia, agora: Instante): void {
    this.runtime.trocarGrade(grade, agora);
  }

  /**
   * Troca a grade armada da data que o runtime usa (`null`: desarmada), num passo só e síncrono: nenhum ciclo do
   * runtime se intercala entre a decisão "está no ar?" e a troca, e um motor que nasça depois daqui nasce da grade
   * nova. Quem muda a grade armada chama isto antes de gravar no banco, e `desfazer` se a gravação não acontece.
   * - No ar: a edição vai ao motor (`trocarGrade`, que pode recusar); desarmar é 409.
   * - Fora do ar: a memória do runtime passa a ter a grade nova, com os fatos e avisos que a data já tinha; ou nenhuma.
   */
  aplicar(data: string, grade: GradeDoDia | null, agora: Instante): void {
    if (this.runtime.dataEmAndamento === data) {
      if (grade === null) falhar(409, 'a grade está no ar; use Assumir manual');
      this.trocarGrade(grade, agora);
      return;
    }
    this.gradesNoAr.definir(data, grade, grade === null ? VAZIAS : (this.gradesNoAr.sementes(data) ?? VAZIAS));
  }

  /**
   * Desfaz um `aplicar` que não chegou ao banco: a grade da memória do runtime volta à do banco (`recarregar`). O motor
   * da data que já está no ar fica com o que recebeu (o `recarregar` não mexe nele), e o log diz isso.
   */
  async desfazer(data: string): Promise<void> {
    await this.recarregar(data);
    if (this.runtime.dataEmAndamento !== data) return;
    escreverNoLog(
      this.dependencias.log,
      'erro',
      `Grade de ${data}: a mudança não foi gravada no banco, mas a grade em andamento já está com ela (até o serviço ` +
        'reiniciar)',
    );
  }

  /**
   * Os fatos da data, os mais novos que há: os do motor, se a grade dela está em andamento; senão, os da memória do
   * runtime (que podem estar à frente do banco, com gravações na fila). Data que o serviço não conhece: nenhum.
   */
  fatosDe(data: string): readonly Fato[] {
    const { motor, dataEmAndamento } = this.runtime;
    if (motor !== null && dataEmAndamento === data) return motor.fatos();
    return this.gradesNoAr.sementes(data)?.fatos ?? [];
  }

  /**
   * Os fatos da data para o registro: de uma data que o runtime guarda (a em andamento ou uma armada na memória) vêm os
   * dele (`fatosDe`), que podem estar à frente do banco; de uma mais antiga, que ele já esqueceu, vêm do banco, na ordem
   * em que o motor os produziu.
   */
  async fatosDaData(data: string): Promise<readonly Fato[]> {
    if (this.runtime.dataEmAndamento === data || this.gradesNoAr.sementes(data) !== null) return this.fatosDe(data);
    const linhas = await this.fatos.find({ where: { data }, order: { id: 'ASC' } });
    return linhas.map((linha) => linha.fato);
  }

  /**
   * Relê a grade da data depois de uma mudança nela (armar, desarmar, editar): a armada vai para a memória do runtime;
   * a que não está armada (ou não existe) sai. As sementes vêm do banco, menos as da data em andamento: o motor dela
   * segue produzindo fatos e avisos, que chegam à memória antes do banco, então as dela ficam como estão. Não mexe num
   * motor que já está rodando (a edição em andamento é `trocarGrade`).
   */
  async recarregar(data: string): Promise<void> {
    const grade = await this.grades.findOneBy({ data });
    const doBanco = grade?.armada ? await this.sementesDoBanco(data) : VAZIAS;
    // Daqui à troca, sem `await`: "em andamento" é o de agora (um motor pode ter nascido durante a leitura).
    const daMemoria = this.runtime.dataEmAndamento === data ? this.gradesNoAr.sementes(data) : null;
    if (grade?.armada) this.carregar(grade, daMemoria ?? doBanco);
    else this.gradesNoAr.definir(data, null, daMemoria ?? VAZIAS);
  }

  /**
   * "Assumir manual" na grade em andamento: o motor para de comandar o ar. Sem grade no ar, 409. Já no manual, nada
   * muda (nem outro evento). O evento é o único registro do modo: se ele não grava, o manual vale assim mesmo, e a
   * resposta é 500 dizendo que um reinício volta ao automático.
   */
  async assumirManual(agora: Instante): Promise<void> {
    const { motor, data } = this.emAndamento();
    if (motor.manual) return;
    motor.assumirManual();
    this.gradesNoAr.definirManual(data, true);
    this.manuais.set(data, agora);
    const texto = `${horaDoEvento(agora)} — operador assumiu o manual`;
    if (await this.registrar(data, agora, 'manual', texto)) return;
    falhar(500, 'o manual vale agora, mas não foi gravado: se o serviço reiniciar, ele volta ao automático');
  }

  /**
   * Volta à automação: o motor refaz o ar pelo relógio (o estado do vMix passa a ser desconhecido). Sem grade, 409. Já
   * no automático, nada muda: um segundo clique não corta o ar de novo. Se o evento não grava, a automação vale assim
   * mesmo, e a resposta é 500 dizendo que um reinício volta ao manual.
   */
  async retomar(agora: Instante): Promise<void> {
    const { motor, data } = this.emAndamento();
    if (!motor.manual) return;
    motor.retomar();
    this.runtime.marcarEstadoDesconhecido();
    this.gradesNoAr.definirManual(data, false);
    this.manuais.delete(data);
    const texto = `${horaDoEvento(agora)} — automação retomada pelo relógio`;
    if (await this.registrar(data, agora, 'retomar', texto)) return;
    falhar(
      500,
      'a automação foi retomada agora, mas isso não foi gravado: se o serviço reiniciar, ele volta ao manual',
    );
  }

  /** Espera a fila de gravações terminar, inclusive o que entrar nela enquanto espera. */
  async esperarGravacoes(): Promise<void> {
    let pendentes: Promise<unknown>;
    do {
      pendentes = this.gravacoes;
      await pendentes;
    } while (pendentes !== this.gravacoes);
  }

  private emAndamento(): { motor: Motor; data: string } {
    const { motor, dataEmAndamento: data } = this.runtime;
    if (motor === null || data === null) falhar(409, 'nenhuma grade no ar');
    return { motor, data };
  }

  /**
   * A grade armada na memória do runtime, só o trecho atual (`trechoAtual`): os itens de trechos encerrados não voltam
   * ao ar. Uma que o motor não consegue ler (sem congelado, sem plano) fica de fora, com o motivo no log: as outras
   * datas seguem, e o serviço sobe.
   */
  private carregar(grade: GradeEntidade, sementes: SementesMotor): void {
    try {
      this.gradesNoAr.definir(grade.data, paraGradeDoMotor(trechoAtual(grade)), sementes);
    } catch (erro) {
      this.gradesNoAr.definir(grade.data, null, sementes);
      escreverNoLog(
        this.dependencias.log,
        'erro',
        `Grade de ${grade.data}: armada, mas não pôde ser carregada (${motivoDe(erro)}); ela não vai ao ar`,
      );
    }
  }

  /**
   * O que foi guardado da data: os fatos, na ordem; as chaves dos avisos já emitidos; e o manual. Os eventos vão pelo
   * `id` (o `em` vem do relógio da máquina, que pode voltar), e os `continuar` formam uma pilha: a continuação entra, o
   * desfazer (`CHAVE_DO_DESFAZER`) tira a última. O manual é o do último `manual`/`retomar`, a menos que uma
   * continuação que ainda vale tenha vindo depois dele (o trecho aberto por ela começa no automático). O resumo do fim
   * da grade emitido antes da continuação do topo da pilha é de um trecho encerrado: não conta, para o trecho atual
   * mandar o seu. Com a pilha vazia (nenhuma continuação, ou todas desfeitas), é como numa grade sem trechos: o manual
   * e o resumo do trecho de antes voltam. `desfazendo`: como se o desfazer que vai ser gravado já estivesse no banco.
   * Espera antes a fila de gravações, para ler tudo o que já está na memória.
   */
  private async sementesDoBanco(data: string, desfazendo = false): Promise<SementesMotor> {
    await this.esperarGravacoes();
    const fatos = await this.fatos.find({ where: { data }, order: { id: 'ASC' } });
    const eventos = (await this.eventos.daData(data)).sort((a, b) => a.id - b.id);
    // As continuações que valem, em pilha: cada `continuar` entra, e o do desfazer tira a última.
    const continuacoes: number[] = [];
    let modo: Evento | undefined;
    for (const e of eventos) {
      if (e.tipo === 'manual' || e.tipo === 'retomar') modo = e;
      else if (e.tipo === 'continuar' && e.chave === CHAVE_DO_DESFAZER) continuacoes.pop();
      else if (e.tipo === 'continuar') continuacoes.push(e.id);
    }
    if (desfazendo) continuacoes.pop();
    const continuadaEm = continuacoes.at(-1) ?? -Infinity;
    const resumo = chaveDoResumo(data);
    const emitido = (e: Evento): boolean => e.chave !== resumo || e.id > continuadaEm;
    return {
      fatos: fatos.map((linha) => linha.fato),
      avisosEmitidos: eventos.flatMap((e) => (e.tipo === 'aviso' && e.chave !== null && emitido(e) ? [e.chave] : [])),
      manual: modo?.tipo === 'manual' && modo.id > continuadaEm,
    };
  }

  /** O evento, pela fila de gravações: `true` se gravou. */
  private registrar(data: string, em: Instante, tipo: TipoEvento, texto: string): Promise<boolean> {
    return this.gravar(data, `o evento ${tipo}`, () => this.eventos.registrar({ data, em, tipo, texto }));
  }

  /**
   * Põe a gravação no fim da fila. A promessa devolvida é a dessa vez: resolve quando ela termina, com `true` se gravou
   * (`false`: falhou, e o log já disse), e nunca rejeita. A primeira falha de uma sequência vai também à central
   * (`registroSemGravar`); as seguintes só ao log, até uma gravação dar certo.
   */
  private gravar(data: string, oQue: string, gravacao: () => Promise<unknown>): Promise<boolean> {
    const vez = this.gravacoes.then(gravacao).then(
      () => {
        this.registroEmFalha = false;
        return true;
      },
      (erro: unknown) => {
        const linha = `Grade de ${data}: falha ao guardar ${oQue} no banco (${motivoDe(erro)})`;
        escreverNoLog(this.dependencias.log, 'erro', linha);
        if (!this.registroEmFalha) {
          this.registroEmFalha = true;
          try {
            this.dependencias.central.relatarFalha({ tipo: 'registroSemGravar', data, detalhe: linha });
          } catch {
            // A central nunca lança; se um dia lançar, a fila de gravações não pode rejeitar (as outras dependem dela).
          }
        }
        return false;
      },
    );
    this.gravacoes = vez;
    return vez;
  }
}
