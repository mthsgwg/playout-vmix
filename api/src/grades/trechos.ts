import { instante } from './horarios';
import { GravacaoModelo, ItemDia, Trecho } from './tipos';

/** O que um trecho precisa de uma grade: a `GradeSalva` serve, e a linha antiga do banco (`trechos` nulo) também. */
export interface ComTrechos {
  data: string;
  itens: ItemDia[];
  gravacoes: GravacaoModelo[];
  trechos: readonly Trecho[] | null;
}

/** O trecho que está no ar: o último; `undefined` na grade sem trechos (ela inteira é o trecho). */
const ultimoTrecho = (grade: ComTrechos): Trecho | undefined => grade.trechos?.at(-1);

/**
 * O índice, em `itens`, do primeiro item do trecho atual; 0 sem trechos. Lança se o item não está na grade: um trecho
 * só nasce de um item da grade, então isso é dado corrompido.
 */
export function inicioDoTrechoAtual(grade: ComTrechos): number {
  const trecho = ultimoTrecho(grade);
  if (trecho === undefined) return 0;
  const indice = grade.itens.findIndex((item) => item.id === trecho.primeiroItemId);
  if (indice === -1) {
    throw new Error(`o trecho da grade de ${grade.data} começa no item "${trecho.primeiroItemId}", que não está nela`);
  }
  return indice;
}

/**
 * A grade só com o trecho atual: os itens dele em diante e as gravações marcadas desde que ele abriu (as de antes
 * pertencem aos trechos encerrados). O resto da grade fica como está.
 */
export function trechoAtual<T extends ComTrechos>(grade: T): T {
  const trecho = ultimoTrecho(grade);
  const itens = grade.itens.slice(inicioDoTrechoAtual(grade));
  if (trecho === undefined) return { ...grade, itens };
  const gravacoes = grade.gravacoes.filter((g) => instante(grade.data, g.horario) >= trecho.abertoEm);
  return { ...grade, itens, gravacoes };
}

/** Os itens dos trechos que já foram encerrados por uma continuação: os que vêm antes do trecho atual. */
export function itensDeTrechosEncerrados(grade: ComTrechos): ItemDia[] {
  return grade.itens.slice(0, inicioDoTrechoAtual(grade));
}
