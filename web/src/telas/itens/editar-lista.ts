/**
 * As mudanças da lista de itens (ou de gravações) que a tela manda para a API. Sempre uma lista nova: a de entrada é a
 * do servidor, que fica como está até a API aceitar a mudança. Índice fora da lista não muda nada.
 */

const dentro = (l: readonly unknown[], i: number): boolean => Number.isInteger(i) && i >= 0 && i < l.length;

/** Troca os itens `i` e `j` de lugar (os dois dentro da lista). */
function permutar<T>(l: readonly T[], i: number, j: number): T[] {
  const nova = [...l];
  if (dentro(l, i) && dentro(l, j)) [nova[i], nova[j]] = [nova[j], nova[i]];
  return nova;
}

/** O item `i` passa para cima do anterior; o primeiro fica onde está. */
export const subir = <T>(l: readonly T[], i: number): T[] => permutar(l, i, i - 1);

/** O item `i` passa para baixo do seguinte; o último fica onde está. */
export const descer = <T>(l: readonly T[], i: number): T[] => permutar(l, i, i + 1);

/** O `novo` no lugar do item `i`. */
export const trocar = <T>(l: readonly T[], i: number, novo: T): T[] => l.map((x, j) => (j === i ? novo : x));

/** Sem o item `i`. */
export const tirar = <T>(l: readonly T[], i: number): T[] => l.filter((_, j) => j !== i);

/** O `novo` no fim. */
export const incluir = <T>(l: readonly T[], novo: T): T[] => [...l, novo];
