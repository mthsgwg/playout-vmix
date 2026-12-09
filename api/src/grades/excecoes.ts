import { isDeepStrictEqual } from 'node:util';
import { ItemModelo } from './tipos';

/**
 * O que a grade de uma data mudou do modelo de onde foi gerada: por id, o item que só ela tem (`incluido`) ou que nela
 * está diferente (`alterado`); e os nomes dos itens do modelo que ela tirou, na ordem do modelo. Só a ordem diferente
 * não é exceção.
 */
export interface Excecoes {
  itens: Record<string, 'incluido' | 'alterado'>;
  tirados: string[];
}

/** O item sem o `congelado`: o que o armar fixou não é mudança de quem editou. */
function semCongelado(item: ItemModelo): object {
  const { congelado: _congelado, ...resto } = item as ItemModelo & { congelado?: unknown };
  return resto;
}

/**
 * As exceções dos `itens` da grade diante dos itens do `modelo` guardado quando ela foi gerada; sem modelo guardado
 * (grade gravada antes de ele ser guardado), nenhuma.
 */
export function excecoesDaData(itens: readonly ItemModelo[], modelo: readonly ItemModelo[] | null): Excecoes {
  if (modelo === null) return { itens: {}, tirados: [] };
  const doModelo = new Map(modelo.map((item) => [item.id, item]));
  const marcas: Array<[string, 'incluido' | 'alterado']> = [];
  for (const item of itens) {
    const original = doModelo.get(item.id);
    if (original === undefined) marcas.push([item.id, 'incluido']);
    else if (!isDeepStrictEqual(semCongelado(item), semCongelado(original))) marcas.push([item.id, 'alterado']);
  }
  const daGrade = new Set(itens.map((item) => item.id));
  return {
    // `fromEntries` cria cada chave como dela mesma: um id "__proto__" não mexe no protótipo.
    itens: Object.fromEntries(marcas),
    tirados: modelo.filter((item) => !daGrade.has(item.id)).map((item) => item.nome),
  };
}
