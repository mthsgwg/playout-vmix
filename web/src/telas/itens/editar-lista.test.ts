import { describe, expect, it } from 'vitest';
import { descer, incluir, subir, tirar, trocar } from './editar-lista';

const LISTA = ['a', 'b', 'c'] as const;

describe('editar-lista', () => {
  it('subir troca o item com o de cima; descer, com o de baixo', () => {
    expect(subir(LISTA, 1)).toEqual(['b', 'a', 'c']);
    expect(subir(LISTA, 2)).toEqual(['a', 'c', 'b']);
    expect(descer(LISTA, 0)).toEqual(['b', 'a', 'c']);
    expect(descer(LISTA, 1)).toEqual(['a', 'c', 'b']);
  });

  it('subir o primeiro e descer o último não mudam nada', () => {
    expect(subir(LISTA, 0)).toEqual(['a', 'b', 'c']);
    expect(descer(LISTA, 2)).toEqual(['a', 'b', 'c']);
    // Índice fora da lista também não muda nada.
    expect(subir(LISTA, 3)).toEqual(['a', 'b', 'c']);
    expect(descer(LISTA, -1)).toEqual(['a', 'b', 'c']);
  });

  it('trocar põe o novo no lugar; tirar tira; incluir põe no fim', () => {
    expect(trocar(LISTA, 1, 'B')).toEqual(['a', 'B', 'c']);
    expect(trocar(LISTA, 5, 'X')).toEqual(['a', 'b', 'c']);
    expect(tirar(LISTA, 0)).toEqual(['b', 'c']);
    expect(tirar(LISTA, 2)).toEqual(['a', 'b']);
    expect(tirar(LISTA, 7)).toEqual(['a', 'b', 'c']);
    expect(incluir(LISTA, 'd')).toEqual(['a', 'b', 'c', 'd']);
    expect(incluir([], 'a')).toEqual(['a']);
  });

  it('sempre uma lista nova; a de entrada fica como estava', () => {
    const original = ['a', 'b', 'c'];
    const resultados = [
      subir(original, 1),
      subir(original, 0),
      descer(original, 0),
      descer(original, 2),
      trocar(original, 0, 'x'),
      tirar(original, 1),
      incluir(original, 'd'),
    ];
    for (const r of resultados) expect(r).not.toBe(original);
    expect(original).toEqual(['a', 'b', 'c']);
  });
});
