import { GradeDoDia } from './tipos';

export type Problema =
  | { tipo: 'gradeVazia' }
  | { tipo: 'primeiroNaoFixo' | 'fixosForaDeOrdem' | 'limiteInvalido' | 'duracaoInvalida'; itemId: string };

export function validarGrade(grade: GradeDoDia): Problema[] {
  if (grade.itens.length === 0) return [{ tipo: 'gradeVazia' }];

  const problemas: Problema[] = [];
  let ultimoFixo = -Infinity;

  grade.itens.forEach((item, indice) => {
    if (indice === 0 && item.inicio.tipo !== 'fixo') {
      problemas.push({ tipo: 'primeiroNaoFixo', itemId: item.id });
    }

    if (item.inicio.tipo === 'fixo') {
      if (item.inicio.horario <= ultimoFixo) {
        problemas.push({ tipo: 'fixosForaDeOrdem', itemId: item.id });
      }
      ultimoFixo = item.inicio.horario;

      if (item.tipo === 'live' && item.limite <= item.inicio.horario) {
        problemas.push({ tipo: 'limiteInvalido', itemId: item.id });
      }
    }

    if (item.tipo === 'gravado' && !(item.arquivo.duracaoMs > 0)) {
      problemas.push({ tipo: 'duracaoInvalida', itemId: item.id });
    }
  });

  return problemas;
}
