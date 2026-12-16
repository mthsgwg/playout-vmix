import { AcaoGc, GradeDoDia, Item } from './tipos';

export type Problema =
  | { tipo: 'gradeVazia' }
  | { tipo: 'dataInvalida' }
  | {
      tipo:
        | 'primeiroNaoFixo'
        | 'idDuplicado'
        | 'valorInvalido'
        | 'fixosForaDeOrdem'
        | 'limiteInvalido'
        | 'duracaoInvalida'
        | 'gcInvalido'
        | 'redeSemFixoDepois';
      itemId: string;
    };

const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Instantes e durações do item que precisam ser números finitos. */
function valoresDoItem(item: Item): number[] {
  const valores = item.inicio.tipo === 'fixo' ? [item.inicio.horario] : [];
  if (item.tipo === 'gravado') valores.push(item.arquivo.duracaoMs);
  else if (item.tipo === 'live') {
    valores.push(item.limite);
    if (item.reserva) valores.push(item.reserva.duracaoMs);
  }
  return valores;
}

/** O corte do começo do gravado, quando existe, é um número inteiro de ms, não negativo. */
function inicioDoArquivoValido(item: Item): boolean {
  if (item.tipo !== 'gravado' || item.arquivo.inicioMs === undefined) return true;
  return Number.isInteger(item.arquivo.inicioMs) && item.arquivo.inicioMs >= 0;
}

function gcValido({ deslocamentoMs, duracaoMs }: AcaoGc): boolean {
  return Number.isFinite(deslocamentoMs) && Number.isFinite(duracaoMs) && deslocamentoMs >= 0 && duracaoMs > 0;
}

export function validarGrade(grade: GradeDoDia): Problema[] {
  const problemas: Problema[] = [];
  if (!FORMATO_DATA.test(grade.data)) problemas.push({ tipo: 'dataInvalida' });
  if (grade.itens.length === 0) return [...problemas, { tipo: 'gradeVazia' }];

  const ids = new Set<string>();
  let ultimoFixo = -Infinity;

  grade.itens.forEach((item, indice) => {
    if (indice === 0 && item.inicio.tipo !== 'fixo') {
      problemas.push({ tipo: 'primeiroNaoFixo', itemId: item.id });
    }

    // O executor e os avisos identificam o item pelo id: um repetido confundiria fonte, carga e GC.
    if (ids.has(item.id)) problemas.push({ tipo: 'idDuplicado', itemId: item.id });
    ids.add(item.id);

    if (!valoresDoItem(item).every(Number.isFinite) || !inicioDoArquivoValido(item)) problemas.push({ tipo: 'valorInvalido', itemId: item.id });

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

    if (!item.gcs.every(gcValido)) problemas.push({ tipo: 'gcInvalido', itemId: item.id });

    // A Rede Minas fica no ar até o próximo FIXO: um EM SEGUIDA depois dela não teria quando entrar.
    if (item.tipo === 'rede' && grade.itens[indice + 1]?.inicio.tipo === 'emSeguida') {
      problemas.push({ tipo: 'redeSemFixoDepois', itemId: item.id });
    }
  });

  return problemas;
}
