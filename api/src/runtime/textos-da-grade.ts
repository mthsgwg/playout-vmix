import { Problema } from '../motor';

const TEXTO_DO_PROBLEMA: Record<Exclude<Problema['tipo'], 'gradeVazia' | 'dataInvalida'>, string> = {
  primeiroNaoFixo: 'o primeiro item da grade precisa ter horário fixo (não pode ser "emSeguida")',
  idDuplicado: 'id repetido (cada item precisa de um id só dele)',
  valorInvalido: 'horário ou duração que não é um número válido',
  fixosForaDeOrdem: 'horário fixo fora de ordem (precisa ser depois do horário fixo do item anterior)',
  limiteInvalido: 'o limite da live precisa ser depois do início dela',
  duracaoInvalida: 'a duração do arquivo precisa ser maior que zero',
  gcInvalido: 'GC com deslocamento negativo ou duração zero',
  redeSemFixoDepois: 'o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)',
};

/** O problema que o `validarGrade` achou, em português, para o ensaio e para a API mostrarem. */
export function descreverProblema(problema: Problema): string {
  if (problema.tipo === 'gradeVazia') return 'a grade está sem itens';
  if (problema.tipo === 'dataInvalida') return 'a data da grade não está no formato AAAA-MM-DD';
  return `item "${problema.itemId}": ${TEXTO_DO_PROBLEMA[problema.tipo]}`;
}
