import type { Horario, ModeloDoDia, ResumoDaGrade } from '@/api/tipos';
import { diaDaSemana, somarDias } from '@/lib/tempo';

/** De hoje até 14 dias depois, as duas pontas inclusive. As datas que já passaram ficam no Registro. */
export const DIAS_A_FRENTE = 14;

/** A grade da data: armada, gerada e não armada, ou ainda não gerada (só o modelo do dia). */
export type EstadoDaData = 'armada' | 'naoArmada' | 'naoGerada';

export interface ProximaData {
  data: string;
  estado: EstadoDaData;
  /** O horário do primeiro item: o da grade, se há; senão o do modelo do dia. `null` sem itens. */
  primeiro: Horario | null;
}

/** O horário do primeiro item do modelo (o primeiro item é sempre fixo); `null` sem itens. */
function primeiroDoModelo(modelo: ModeloDoDia): Horario | null {
  const inicio = modelo.itens[0]?.inicio;
  return inicio?.tipo === 'fixo' ? inicio.horario : null;
}

/**
 * As datas de `hoje` a `hoje + 14` cujo dia da semana tem modelo com itens ou que já têm grade (mesmo sem itens: ela
 * existe), em ordem, com o estado e o primeiro horário. `grades` é a lista de `GET /api/grades` (o que vier fora do
 * intervalo não entra).
 */
export function proximasDatas(
  hoje: string,
  modelos: readonly ModeloDoDia[],
  grades: readonly ResumoDaGrade[],
): ProximaData[] {
  const porData = new Map(grades.map((grade) => [grade.data, grade]));
  return Array.from({ length: DIAS_A_FRENTE + 1 }, (_, i) => somarDias(hoje, i)).flatMap((data): ProximaData[] => {
    const grade = porData.get(data);
    if (grade !== undefined) return [{ data, estado: grade.armada ? 'armada' : 'naoArmada', primeiro: grade.primeiro }];
    const modelo = modelos.find((m) => m.diaSemana === diaDaSemana(data));
    if (modelo === undefined || modelo.itens.length === 0) return [];
    return [{ data, estado: 'naoGerada', primeiro: primeiroDoModelo(modelo) }];
  });
}
