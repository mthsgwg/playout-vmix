import { BeforeApplicationShutdown, Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import { escreverNoLog } from '../adaptadores/registrador';
import { GradeEntidade } from '../grades/grade.entity';
import { primeiroHorario } from '../grades/grades.service';
import { dataDe, diaDaSemana, instante, somarDias, textoDaData } from '../grades/horarios';
import { ModelosService } from '../grades/modelos.service';
import { trechoAtual } from '../grades/trechos';
import { hora, Instante } from '../motor';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG, DEPENDENCIAS, DependenciasServico, LACOS } from '../servico/dependencias';
import { motivoDe } from '../servico/erros';
import { EventosService } from '../servico/eventos.service';
import { Calendario, chaveDaTarefa, Tarefa, tarefasEm } from './agenda';
import { ResultadoConferencia } from './conferencia';
import { ConferenciaService } from './conferencia.service';
import { textoDaConferencia } from './textos';

/** De quanto em quanto tempo a agenda olha o relógio. A janela de cada tarefa (10 min) é bem maior que isto. */
export const INTERVALO_DA_AGENDA_MS = 30_000;

/** Quantos dias à frente de hoje o calendário olha (a semana seguinte inteira, com o mesmo dia de hoje). */
const DIAS_A_FRENTE = 7;

/**
 * A agenda do serviço: a conferência semanal da semana seguinte (um aviso só), a conferência 1 h antes de cada grade
 * armada e o aviso 1 h antes de uma grade que não está armada. Com os laços ligados, olha o relógio a cada 30 s; `rodar`
 * é o que um olhar faz (os testes chamam direto).
 *
 * Uma tarefa feita fica no registro como o evento `agenda` com a chave dela: nem um reinício a repete dentro da janela.
 * Ela só entra no registro depois de terminar, e não repete enquanto ainda roda. Feita, também fica na memória do
 * processo: se o registro não grava (disco cheio), ela não se repete a cada 30 s até a janela fechar.
 */
@Injectable()
export class AgendaService implements OnModuleInit, BeforeApplicationShutdown {
  /** As chaves das tarefas que estão rodando agora. */
  private readonly rodando = new Set<string>();
  /** As chaves das tarefas que este processo já fez, tenham ou não entrado no registro. */
  private readonly feitas = new Set<string>();
  private temporizador: NodeJS.Timeout | null = null;
  /** O tick em curso (nunca rejeita); `null` entre dois ticks. */
  private tickEmCurso: Promise<void> | null = null;

  constructor(
    @InjectRepository(GradeEntidade) private readonly grades: Repository<GradeEntidade>,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) private readonly config: ConfigPlayout,
    @Inject(LACOS) private readonly lacos: boolean,
    private readonly modelos: ModelosService,
    private readonly conferencia: ConferenciaService,
    private readonly eventos: EventosService,
  ) {}

  onModuleInit(): void {
    if (!this.lacos) return;
    this.temporizador = setInterval(() => void this.tick(), INTERVALO_DA_AGENDA_MS);
    // O temporizador sozinho não segura o processo aberto.
    this.temporizador.unref();
  }

  /** Antes de o banco fechar: para o temporizador e espera o tick que está rodando, que ainda grava no banco. */
  async beforeApplicationShutdown(): Promise<void> {
    if (this.temporizador !== null) clearInterval(this.temporizador);
    this.temporizador = null;
    await this.tickEmCurso;
  }

  /**
   * Cumpre as tarefas que vencem em `agora` e ainda não foram feitas, uma depois da outra. Uma tarefa que falha vai para
   * o log e não impede as outras; só o calendário que não se monta rejeita.
   */
  async rodar(agora: Instante): Promise<void> {
    const tarefas = tarefasEm(agora, await this.calendario(agora));
    for (const tarefa of tarefas) {
      try {
        await this.cumprir(tarefa, agora);
      } catch (erro) {
        const motivo = motivoDe(erro);
        escreverNoLog(this.dependencias.log, 'erro', `Agenda: a tarefa ${chaveDaTarefa(tarefa)} falhou (${motivo})`);
      }
    }
  }

  /** Um olhar do relógio: nunca dois ao mesmo tempo, e o que der errado vai para o log. */
  private async tick(): Promise<void> {
    if (this.tickEmCurso !== null) return;
    this.tickEmCurso = this.olhar();
    try {
      await this.tickEmCurso;
    } finally {
      this.tickEmCurso = null;
    }
  }

  private async olhar(): Promise<void> {
    try {
      await this.rodar(this.dependencias.relogio());
    } catch (erro) {
      escreverNoLog(this.dependencias.log, 'erro', `Agenda: a verificação das tarefas falhou (${motivoDe(erro)})`);
    }
  }

  /**
   * Os dias de hoje a hoje + 7 que têm grade com itens, ou modelo com itens se a data não tem grade. Da grade armada
   * continuada vale o trecho atual (`trechoAtual`): o primeiro item dele, e o id dele em `trecho`.
   */
  private async calendario(agora: Instante): Promise<Calendario> {
    const hoje = dataDe(agora);
    const linhas = await this.grades.find({ where: { data: Between(hoje, somarDias(hoje, DIAS_A_FRENTE)) } });
    const gradesPorData = new Map(linhas.map((grade) => [grade.data, grade]));
    const modelosPorDia = new Map((await this.modelos.todos()).map((modelo) => [modelo.diaSemana, modelo]));

    const dias: Calendario['dias'] = [];
    for (let i = 0; i <= DIAS_A_FRENTE; i++) {
      const data = somarDias(hoje, i);
      const grade = gradesPorData.get(data);
      const trecho = grade?.armada ? grade.trechos?.at(-1)?.primeiroItemId : undefined;
      // A grade da data vale mais que o modelo, mesmo vazia: um dia sem itens não tem primeiro.
      const itens =
        (grade?.armada ? trechoAtual(grade).itens : grade?.itens) ?? modelosPorDia.get(diaDaSemana(data))?.itens ?? [];
      const primeiro = primeiroHorario(itens);
      if (primeiro === null) continue;
      const dia = { data, primeiro: instante(data, primeiro), armada: grade?.armada ?? false };
      dias.push(trecho === undefined ? dia : { ...dia, trecho });
    }
    return { semanal: this.config.conferencia.semanal, dias };
  }

  /** Faz a tarefa, se ela não foi feita (neste processo ou no registro) nem está rodando, e a registra. */
  private async cumprir(tarefa: Tarefa, agora: Instante): Promise<void> {
    const chave = chaveDaTarefa(tarefa);
    if (this.rodando.has(chave) || this.feitas.has(chave)) return;
    // Antes de qualquer espera: dois olhares ao mesmo tempo não passam os dois.
    this.rodando.add(chave);
    try {
      if (await this.eventos.existeChave(chave)) return;
      await this.executar(tarefa, agora);
      this.feitas.add(chave);
      await this.registrarFeita(tarefa, chave, agora);
    } finally {
      this.rodando.delete(chave);
    }
  }

  /** O evento `agenda` da tarefa feita. Se ele não grava, o log diz: a tarefa não se repete neste processo. */
  private async registrarFeita(tarefa: Tarefa, chave: string, agora: Instante): Promise<void> {
    const data = tarefa.tipo === 'semanal' ? dataDe(tarefa.em) : tarefa.data;
    try {
      await this.eventos.registrar({ data, em: agora, tipo: 'agenda', chave, texto: `tarefa ${chave} feita` });
    } catch (erro) {
      escreverNoLog(
        this.dependencias.log,
        'erro',
        `Agenda: a tarefa ${chave} foi feita, mas não entrou no registro (${motivoDe(erro)}); ela não se repete ` +
          'enquanto o serviço não reiniciar',
      );
    }
  }

  private async executar(tarefa: Tarefa, agora: Instante): Promise<void> {
    if (tarefa.tipo === 'semanal') {
      await this.avisarSemanal(tarefa, agora);
    } else if (tarefa.tipo === 'antes') {
      await this.conferir(tarefa.data, true);
    } else {
      await this.avisarNaoArmada(tarefa, agora);
    }
  }

  /**
   * Confere a data (e grava o evento `conferencia` dela); `avisar` manda o resumo dela pelos avisos. Se ela falha, o log
   * diz, a tarefa segue e o resultado é `null`: o que falhou não se refaz a cada 30 s.
   */
  private async conferir(data: string, avisar: boolean): Promise<ResultadoConferencia | null> {
    try {
      return await this.conferencia.conferir(data, { avisar });
    } catch (erro) {
      escreverNoLog(this.dependencias.log, 'erro', `Agenda: a conferência de ${data} falhou (${motivoDe(erro)})`);
      return null;
    }
  }

  /**
   * A conferência semanal num aviso só: confere cada data (sem avisar; cada uma grava o seu evento) e manda um aviso da
   * semana, com o resumo das datas que têm problema, na ordem, separados por uma linha em branco. Sem problema em
   * nenhuma, o aviso é `conferenciaOk`, com o resumo de todas. A data cuja conferência falha vai ao log e fica de fora;
   * sem nenhuma conferida não há o que avisar.
   */
  private async avisarSemanal(tarefa: Extract<Tarefa, { tipo: 'semanal' }>, agora: Instante): Promise<void> {
    const conferidas: ResultadoConferencia[] = [];
    for (const data of tarefa.datas) {
      const resultado = await this.conferir(data, false);
      if (resultado !== null) conferidas.push(resultado);
    }
    if (conferidas.length === 0) return;
    const comProblema = conferidas.filter((resultado) => resultado.problemas.length > 0);
    const tipo = comProblema.length > 0 ? 'conferenciaSemanal' : 'conferenciaOk';
    const texto = (comProblema.length > 0 ? comProblema : conferidas).map(textoDaConferencia).join('\n\n');
    const chave = `conferencia:semanal:${agora}`;
    try {
      await this.dependencias.avisos.enviar({ chave, texto, em: agora, tipo }, dataDe(tarefa.em));
    } catch (erro) {
      escreverNoLog(this.dependencias.log, 'erro', `Agenda: o aviso ${chave} não saiu (${motivoDe(erro)})`);
    }
  }

  private async avisarNaoArmada(tarefa: Extract<Tarefa, { tipo: 'naoArmada' }>, agora: Instante): Promise<void> {
    const chave = chaveDaTarefa(tarefa);
    const texto =
      `${hora(agora)} — a grade de ${textoDaData(tarefa.data)} não está armada: ` +
      `às ${hora(tarefa.primeiro)} (primeiro item) a Rede Minas segue no ar`;
    try {
      await this.dependencias.avisos.enviar({ chave, texto, em: agora, tipo: 'gradeNaoArmada' }, tarefa.data);
    } catch (erro) {
      escreverNoLog(this.dependencias.log, 'erro', `Agenda: o aviso ${chave} não saiu (${motivoDe(erro)})`);
    }
  }
}
