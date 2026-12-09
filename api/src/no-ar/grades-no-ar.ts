import { dataDe, somarDias } from '../grades/horarios';
import {
  Fato,
  GradeDoDia,
  Instante,
  Linha,
  planoNominal,
  PRAZO_PARA_FECHAR_A_GRADE_MS,
  SementesMotor,
  Tempos,
} from '../motor';
import { FonteDeGrades } from '../runtime/runtime';

/** A grade armada de uma data e o plano nominal dela. */
export interface PlanoArmado {
  grade: GradeDoDia;
  linha: Linha;
}

interface Armada extends PlanoArmado {
  /** O fim da grade no plano nominal (o maior `fim` das janelas). */
  fim: Instante;
}

/** As sementes de uma data, que o runtime vai acrescentando enquanto o motor dela roda. */
interface Guardadas {
  fatos: Fato[];
  avisosEmitidos: string[];
  manual: boolean;
}

/**
 * A memória das grades armadas, para o runtime: `gradeEm` é chamada a cada ciclo sem motor (250 ms) e precisa ser
 * síncrona e barata, então tudo que ela lê está aqui, já pronto. Guarda também as sementes de cada data (fatos, avisos
 * já emitidos e manual), que o `PlayoutService` mantém em dia junto com o banco.
 */
export class GradesNoAr implements FonteDeGrades {
  private readonly armadas = new Map<string, Armada>();
  private readonly guardadas = new Map<string, Guardadas>();

  constructor(private readonly tempos: Tempos) {}

  /**
   * A grade armada da data (`null`: a data não tem grade armada) e as sementes dela, trocando o que havia. Lança se o
   * motor não consegue montar o plano nominal da grade.
   */
  definir(data: string, grade: GradeDoDia | null, sementes: SementesMotor): void {
    if (grade === null) {
      this.armadas.delete(data);
    } else {
      const linha = planoNominal(grade, this.tempos);
      const fim = Math.max(...linha.janelas.map((janela) => janela.fim));
      this.armadas.set(data, { grade, linha, fim });
    }
    this.guardadas.set(data, {
      fatos: [...sementes.fatos],
      avisosEmitidos: [...sementes.avisosEmitidos],
      manual: sementes.manual,
    });
  }

  /**
   * A grade de ontem enquanto ela pode estar fechando (até o fim nominal + `PRAZO_PARA_FECHAR_A_GRADE_MS`); senão, a de
   * hoje; senão, `null`.
   */
  gradeEm(agora: Instante): GradeDoDia | null {
    const hoje = dataDe(agora);
    const deOntem = this.armadas.get(somarDias(hoje, -1));
    if (deOntem && agora < deOntem.fim + PRAZO_PARA_FECHAR_A_GRADE_MS) return deOntem.grade;
    return this.armadas.get(hoje)?.grade ?? null;
  }

  /**
   * A grade armada da data e o plano nominal dela, o que `definir` calculou (sem copiar: quem lê não mexe); `null` se a
   * data não tem grade armada.
   */
  planoDe(data: string): PlanoArmado | null {
    const armada = this.armadas.get(data);
    return armada ? { grade: armada.grade, linha: armada.linha } : null;
  }

  /** Uma cópia das sementes da data; `null` se a data nunca foi definida. */
  sementes(data: string): SementesMotor | null {
    const guardadas = this.guardadas.get(data);
    if (!guardadas) return null;
    return {
      fatos: [...guardadas.fatos],
      avisosEmitidos: [...guardadas.avisosEmitidos],
      manual: guardadas.manual,
    };
  }

  acrescentarFatos(data: string, fatos: readonly Fato[]): void {
    this.daData(data).fatos.push(...fatos);
  }

  acrescentarAviso(data: string, chave: string): void {
    this.daData(data).avisosEmitidos.push(chave);
  }

  definirManual(data: string, manual: boolean): void {
    this.daData(data).manual = manual;
  }

  private daData(data: string): Guardadas {
    let guardadas = this.guardadas.get(data);
    if (!guardadas) {
      guardadas = { fatos: [], avisosEmitidos: [], manual: false };
      this.guardadas.set(data, guardadas);
    }
    return guardadas;
  }
}
