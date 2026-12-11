import { instante } from './horarios';
import { GravacaoModelo, ItemDia, Trecho } from './tipos';

/**
 * A chave do evento `continuar` que desfaz a última continuação (o da continuação não tem chave). As sementes do banco
 * (`PlayoutService.sementesDoBanco`) leem os eventos `continuar` como uma pilha: a continuação entra, o desfazer tira.
 */
export const CHAVE_DO_DESFAZER = 'continuar:desfeita';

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
 * O índice, em `itens`, do primeiro item do trecho. Lança se o item não está na grade: um trecho só nasce de um item da
 * grade, então isso é dado corrompido.
 */
function inicioDo(grade: ComTrechos, trecho: Trecho): number {
  const indice = grade.itens.findIndex((item) => item.id === trecho.primeiroItemId);
  if (indice === -1) {
    throw new Error(`o trecho da grade de ${grade.data} começa no item "${trecho.primeiroItemId}", que não está nela`);
  }
  return indice;
}

/** O índice, em `itens`, do primeiro item do trecho atual; 0 sem trechos. Lança como `inicioDo`. */
export function inicioDoTrechoAtual(grade: ComTrechos): number {
  const trecho = ultimoTrecho(grade);
  return trecho === undefined ? 0 : inicioDo(grade, trecho);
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

/**
 * A grade partida nos trechos, do primeiro (o que foi armado) ao atual. Cada um tem os itens dele, do primeiro até o
 * primeiro do trecho seguinte, e as gravações marcadas enquanto ele era o atual: de quando ele abriu até o seguinte
 * abrir (o primeiro fica com as de antes, o atual com as de depois). O último é o `trechoAtual`. A grade sem trechos é
 * um trecho só. O resto da grade fica como está. Lança como `inicioDo`.
 */
export function trechosDaGrade<T extends ComTrechos>(grade: T): T[] {
  const trechos = grade.trechos ?? [];
  const inicios = [0, ...trechos.map((trecho) => inicioDo(grade, trecho))];
  const aberturas = [-Infinity, ...trechos.map((trecho) => trecho.abertoEm)];
  return inicios.map((inicio, k) => {
    const abertoEm = aberturas[k];
    const seguinteEm = aberturas[k + 1] ?? Infinity;
    const gravacoes = grade.gravacoes.filter((g) => {
      const horario = instante(grade.data, g.horario);
      return horario >= abertoEm && horario < seguinteEm;
    });
    return { ...grade, itens: grade.itens.slice(inicio, inicios[k + 1]), gravacoes };
  });
}

/** Os itens dos trechos que já foram encerrados por uma continuação: os que vêm antes do trecho atual. */
export function itensDeTrechosEncerrados(grade: ComTrechos): ItemDia[] {
  return grade.itens.slice(0, inicioDoTrechoAtual(grade));
}

/**
 * As gravações dos trechos que já foram encerrados por uma continuação: as marcadas antes de o trecho atual abrir, na
 * ordem da lista. Sem trechos, nenhuma.
 */
export function gravacoesDeTrechosEncerrados(grade: ComTrechos): GravacaoModelo[] {
  const trecho = ultimoTrecho(grade);
  if (trecho === undefined) return [];
  return grade.gravacoes.filter((g) => instante(grade.data, g.horario) < trecho.abertoEm);
}
