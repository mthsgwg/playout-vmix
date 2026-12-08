import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GcPadrao } from '../adaptadores/ntv-gc';
import { escreverNoLog } from '../adaptadores/registrador';
import { GradeEntidade } from '../grades/grade.entity';
import { doBanco, GradesService } from '../grades/grades.service';
import { GradeSalva } from '../grades/tipos';
import { Episodio } from '../midia/episodio';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG, DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar, motivoDe } from '../servico/erros';
import { EventosService } from '../servico/eventos.service';
import {
  Achados,
  conferirArquivos,
  conferirConflitos,
  conferirDisco,
  conferirGcs,
  conferirGrade,
  conferirTelegram,
  conferirVmix,
  juntar,
  passo,
  ResultadoConferencia,
} from './conferencia';
import { textoDaConferencia } from './textos';

/** Um serviço de fora: respondeu, ou não (e por quê). */
export interface EstadoDeUmServico {
  ok: boolean;
  motivo: string | null;
}

/** Os serviços de que o playout depende, para a tela "No ar". `telegram: null` = não configurado. */
export interface EstadoDosServicos {
  vmix: EstadoDeUmServico;
  ntvGc: EstadoDeUmServico;
  telegram: EstadoDeUmServico | null;
}

const estadoDe = (resultado: PromiseSettledResult<void>): EstadoDeUmServico =>
  resultado.status === 'fulfilled' ? { ok: true, motivo: null } : { ok: false, motivo: motivoDe(resultado.reason) };

/**
 * A conferência de uma data (arquivos, conflitos, vMix, NTV-GC, disco, Telegram), antes do fim de semana ou a pedido da
 * tela, e o estado dos serviços de fora. Só lê: nada vai ao ar, e o vMix e o NTV-GC só são consultados.
 */
@Injectable()
export class ConferenciaService {
  constructor(
    @InjectRepository(GradeEntidade) private readonly grades: Repository<GradeEntidade>,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) private readonly config: ConfigPlayout,
    private readonly gradesService: GradesService,
    private readonly eventos: EventosService,
  ) {}

  /**
   * Confere a grade da data e grava o evento `conferencia` com o resumo. `avisar` manda o mesmo resumo pelos avisos (a
   * agenda; a tela só mostra). Um passo que falha não impede os outros; evento ou aviso que não saem vão para o log, e o
   * resultado volta do mesmo jeito.
   */
  async conferir(data: string, { avisar }: { avisar: boolean }): Promise<ResultadoConferencia> {
    const em = this.dependencias.relogio();
    const resultado: ResultadoConferencia = { data, em, ...(await this.passos(data)) };
    const texto = textoDaConferencia(resultado);
    await this.guardar(resultado, texto);
    if (avisar) await this.avisar(resultado, texto);
    return resultado;
  }

  /** O vMix, o NTV-GC e o Telegram respondem? Os três ao mesmo tempo, cada um no timeout dele; nunca rejeita. */
  async servicos(): Promise<EstadoDosServicos> {
    const { vmixEstado, gcs, telegram } = this.dependencias;
    // `async` em cada um: o que lança antes de devolver uma promessa também vira "não respondeu".
    const [vmix, ntvGc, avisos] = await Promise.allSettled([
      (async () => void (await vmixEstado()))(),
      (async () => void (await gcs.listar()))(),
      (async () => void (await telegram?.conferir()))(),
    ]);
    return { vmix: estadoDe(vmix), ntvGc: estadoDe(ntvGc), telegram: telegram === null ? null : estadoDe(avisos) };
  }

  /** Os GCs padrão do NTV-GC, para a tela escolher o GC de um item. NTV-GC fora: 422. */
  async gcs(): Promise<GcPadrao[]> {
    try {
      return await this.dependencias.gcs.listar();
    } catch (erro) {
      return falhar(422, `NTV-GC não respondeu (${motivoDe(erro)})`);
    }
  }

  /** Os sete passos, na ordem, cada um com o seu resultado. Sem grade, só o primeiro. */
  private async passos(data: string): Promise<Achados> {
    let grade: GradeSalva | null;
    try {
      const linha = await this.grades.findOneBy({ data });
      grade = linha === null ? null : doBanco(linha);
    } catch (erro) {
      return { problemas: [`conferência de grade falhou: ${motivoDe(erro)}`], observacoes: [] };
    }
    const daGrade = conferirGrade(data, grade);
    return grade === null ? daGrade : juntar([daGrade, ...(await this.passosDaGrade(grade))]);
  }

  private async passosDaGrade(grade: GradeSalva): Promise<Achados[]> {
    const { arquivos, midia, vmixEstado, gcs, telegram } = this.dependencias;
    const { vmix, conferencia, tempos } = this.config;
    // As durações que o passo dos arquivos leu do rascunho, para o dos conflitos.
    const episodios = new Map<string, Episodio>();
    return [
      await passo('arquivos', () =>
        conferirArquivos(grade, { arquivos, midia, previa: (g) => this.gradesService.previa(g) }, episodios),
      ),
      await passo('conflitos', () => conferirConflitos(grade, episodios, tempos)),
      await passo('vMix', () => conferirVmix(() => vmixEstado(), vmix.inputs, grade)),
      await passo('NTV-GC', () => conferirGcs(() => gcs.listar(), grade)),
      await passo('disco', () => conferirDisco(arquivos, grade, vmix.pastaGravacoes, conferencia.espacoMinimoGb)),
      await passo('Telegram', () => conferirTelegram(telegram)),
    ];
  }

  private async guardar(resultado: ResultadoConferencia, texto: string): Promise<void> {
    const { data, em } = resultado;
    try {
      await this.eventos.registrar({ data, em, tipo: 'conferencia', texto });
    } catch (erro) {
      escreverNoLog(this.dependencias.log, 'erro', `Conferência de ${data}: o evento não foi gravado (${motivoDe(erro)})`);
    }
  }

  private async avisar(resultado: ResultadoConferencia, texto: string): Promise<void> {
    const { data, em } = resultado;
    try {
      await this.dependencias.avisos.enviar({ chave: `conferencia:${data}:${em}`, texto, em });
    } catch (erro) {
      escreverNoLog(this.dependencias.log, 'erro', `Conferência de ${data}: o aviso não saiu (${motivoDe(erro)})`);
    }
  }
}
