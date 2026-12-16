import { Inject, Injectable } from '@nestjs/common';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { procurar } from '../adaptadores/vmix/inputs';
import { InfoArquivo } from '../midia/arquivos';
import { CacheDeDuracoes } from '../midia/duracoes';
import { infoDaOrigem, nomeDe, Origem } from '../midia/episodio';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG, DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar, motivoDe } from '../servico/erros';
import { GradesService } from './grades.service';
import { dataDe, nomeDoDiaDaSemana, proximaDataDoDia } from './horarios';
import { ModelosService } from './modelos.service';
import { Escolhido, gradeDoMotorPrevista, paraGradeDoMotor } from './para-o-motor';
import { ArquivoPrevisto, arquivoPrevisto, ArquivosDoItem, juntarPlanos, montarPlano, PlanoPrevisto } from './plano';
import { problemaDosCortes } from './textos';
import { gerarGrade, GradeSalva, GravacaoModelo, ItemModelo } from './tipos';
import { trechosDaGrade } from './trechos';

/** O que se achou de uma origem: o vídeo (com a duração, se o ffprobe leu) e, se algo falhou, o motivo. */
interface Achado {
  arquivo: ArquivoPrevisto | null;
  problema: string | null;
}

/** O arquivo que o motor lê do que o plano achou: `null` se não há arquivo ou não se leu a duração (ocupa zero). */
const paraOMotor = (arquivo: ArquivoPrevisto | null): Escolhido['item'] =>
  arquivo === null || arquivo.duracaoMs === null ? null : { caminho: arquivo.caminho, duracaoMs: arquivo.duracaoMs };

/**
 * O plano previsto de uma grade (a armada, pelo congelado; as outras, pelo disco de agora) ou do modelo de um dia da
 * semana (na próxima data com esse dia): o horário de cada item, as contingências, os conflitos e os problemas, antes
 * de armar. Só lê: o disco, o ffprobe (pelo cache de durações) e o vMix.
 */
@Injectable()
export class PlanoService {
  constructor(
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) private readonly config: ConfigPlayout,
    private readonly grades: GradesService,
    private readonly modelos: ModelosService,
    private readonly duracoes: CacheDeDuracoes,
  ) {}

  /** O plano da grade da data; 404 se não há grade. A armada não toca o disco, o ffprobe nem o vMix. */
  async daGrade(data: string): Promise<PlanoPrevisto> {
    const grade = await this.grades.daData(data);
    return grade.armada ? this.doCongelado(grade) : this.doDisco(grade.data, grade.itens, grade.gravacoes);
  }

  /** O plano do modelo do dia da semana (0 a 6), na próxima data com esse dia; 404 se o dia não tem modelo. */
  async doModelo(dia: number): Promise<PlanoPrevisto> {
    const modelo = await this.modelos.doDia(dia);
    if (modelo.itens.length === 0) falhar(404, `não há modelo para ${nomeDoDiaDaSemana(dia)}`);
    const data = proximaDataDoDia(dataDe(this.dependencias.relogio()), dia);
    const grade = gerarGrade(modelo, data);
    return this.doDisco(data, grade.itens, grade.gravacoes);
  }

  /**
   * A grade armada: o que o armar congelou, que é o que vai ao ar. Sem problemas: já foi conferido ao armar. Um plano
   * por trecho (`trechosDaGrade`), como o motor de cada um o vê, juntos na ordem da grade (`juntarPlanos`).
   */
  private doCongelado(grade: GradeSalva): PlanoPrevisto {
    const arquivos = new Map<string, ArquivosDoItem>();
    for (const item of grade.itens) {
      const { congelado } = item;
      if (congelado?.tipo === 'gravado') {
        const { arquivo } = congelado;
        arquivos.set(item.id, { arquivo: arquivoPrevisto(arquivo, arquivo.duracaoMs, grade.data), reserva: null });
      } else if (congelado?.tipo === 'live' && congelado.reserva !== null) {
        const { reserva } = congelado;
        arquivos.set(item.id, { arquivo: null, reserva: arquivoPrevisto(reserva, reserva.duracaoMs, grade.data) });
      }
      // A Rede Minas (`congelado.tipo === 'rede'`) não tem arquivo nem reserva: fica sem entrada.
    }
    const planos = trechosDaGrade(grade).map((trecho) =>
      montarPlano(paraGradeDoMotor(trecho), this.config.tempos, { arquivos, problemas: [] }),
    );
    return juntarPlanos(grade.data, planos);
  }

  /**
   * Itens ainda não congelados (o rascunho de uma data, o modelo): o vídeo de cada origem pelo disco de agora, com a
   * duração do cache. O vMix é lido uma vez, só se há live. O que falha vira um problema do item, e o item segue no
   * plano sem aquele arquivo (duração zero).
   */
  private async doDisco(data: string, itens: ItemModelo[], gravacoes: GravacaoModelo[]): Promise<PlanoPrevisto> {
    const estado = itens.some((item) => item.tipo === 'live') ? await this.lerVmix() : null;
    // O ffprobe do cache roda um arquivo por vez; o resto (o disco) vai junto.
    const achados = await Promise.all(itens.map((item) => this.achar(item, data, estado)));

    const arquivos = new Map<string, ArquivosDoItem>();
    const escolhidos = new Map<string, Escolhido>();
    const problemas: PlanoPrevisto['problemas'] = [];
    itens.forEach((item, indice) => {
      const { arquivo, reserva, textos } = achados[indice];
      arquivos.set(item.id, { arquivo, reserva });
      escolhidos.set(item.id, { item: paraOMotor(arquivo), reserva: paraOMotor(reserva) });
      for (const texto of textos) problemas.push({ itemId: item.id, texto });
    });
    const grade = gradeDoMotorPrevista(data, itens, gravacoes, escolhidos);
    return montarPlano(grade, this.config.tempos, { arquivos, problemas });
  }

  /**
   * O vídeo (gravado) ou a reserva e o input (live) do item (a Rede Minas, nada), e o texto de cada problema, na ordem
   * em que aparecem. No gravado com a duração lida, os cortes que não deixam nada do vídeo também são um problema (e o
   * item não ocupa tempo no plano: `gradeDoMotorPrevista`).
   */
  private async achar(
    item: ItemModelo,
    data: string,
    estado: EstadoVmix | null,
  ): Promise<ArquivosDoItem & { textos: string[] }> {
    if (item.tipo === 'gravado') {
      const { arquivo, problema } = await this.acharOrigem(item.origem, data);
      const textos = problema === null ? [] : [problema];
      if (arquivo !== null && arquivo.duracaoMs !== null) {
        const dosCortes = problemaDosCortes(item.cortes, { caminho: arquivo.caminho, duracaoMs: arquivo.duracaoMs });
        if (dosCortes !== null) textos.push(dosCortes);
      }
      return { arquivo, reserva: null, textos };
    }
    // A Rede Minas não tem arquivo, input nem reserva: não há o que achar nem o que conferir.
    if (item.tipo === 'rede') return { arquivo: null, reserva: null, textos: [] };
    const textos: string[] = [];
    const problemaDoInput = this.conferirInput(item.input, estado);
    if (problemaDoInput !== null) textos.push(problemaDoInput);
    if (item.reserva === null) return { arquivo: null, reserva: null, textos };
    const { arquivo: reserva, problema } = await this.acharOrigem(item.reserva, data);
    if (problema !== null) textos.push(`reserva: ${problema}`);
    return { arquivo: null, reserva, textos };
  }

  /** O vídeo da origem com a duração. Não acha: sem arquivo e o motivo do disco. Não lê a duração: o arquivo, sem ela. */
  private async acharOrigem(origem: Origem, data: string): Promise<Achado> {
    let info: InfoArquivo;
    try {
      info = await infoDaOrigem(origem, this.dependencias.arquivos);
    } catch (erro) {
      return { arquivo: null, problema: motivoDe(erro) };
    }
    try {
      return { arquivo: arquivoPrevisto(info, await this.duracoes.duracaoMs(info), data), problema: null };
    } catch (erro) {
      const problema = `não deu para ler a duração de "${nomeDe(info.caminho)}": ${motivoDe(erro)}`;
      return { arquivo: arquivoPrevisto(info, null, data), problema };
    }
  }

  /** O motivo de o input da live não servir, ou `null` se serve. Sem o estado do vMix, não dá para conferir. */
  private conferirInput(input: string, estado: EstadoVmix | null): string | null {
    if (estado === null) return `não deu para conferir o input "${input}": o vMix não respondeu`;
    const achado = procurar(estado, input);
    return 'problema' in achado ? achado.problema : null;
  }

  /** O estado do vMix, só leitura; fora do ar, `null` (o plano diz que não deu para conferir, e segue). */
  private async lerVmix(): Promise<EstadoVmix | null> {
    try {
      return await this.dependencias.vmixEstado();
    } catch {
      return null;
    }
  }
}
