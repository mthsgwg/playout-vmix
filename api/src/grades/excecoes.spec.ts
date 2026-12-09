import { excecoesDaData } from './excecoes';
import { ItemDia, ItemModelo, ItemModeloGravado } from './tipos';

const item = (id: string, nome: string, horario: string): ItemModeloGravado => ({
  id,
  nome,
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
  origem: { tipo: 'pasta', caminho: `D:\\P\\${nome}` },
});

const A = item('a', 'A', '06:00:00');
const A_RENOMEADO: ItemModeloGravado = { ...A, nome: 'A da manhã' };
const B = item('b', 'B', '07:00:00');
const C = item('c', 'C', '08:00:00');
const D = item('d', 'D', '09:00:00');

describe('excecoesDaData', () => {
  it('incluído, alterado e tirados', () => {
    expect(excecoesDaData([A_RENOMEADO, C, D], [A, B, C])).toEqual({
      itens: { a: 'alterado', d: 'incluido' },
      tirados: ['B'],
    });
  });

  it('só a ordem mudou: nenhuma exceção', () => {
    expect(excecoesDaData([C, A], [A, C])).toEqual({ itens: {}, tirados: [] });
  });

  it('o congelado não conta como mudança', () => {
    const armado: ItemDia = {
      ...A,
      congelado: {
        tipo: 'gravado',
        arquivo: { caminho: 'D:\\P\\A\\ep1.mp4', modificadoEm: 1, tamanho: 1, duracaoMs: 60_000 },
      },
    };
    const rascunho: ItemDia = { ...A, congelado: null };
    expect(excecoesDaData([armado], [A])).toEqual({ itens: {}, tirados: [] });
    expect(excecoesDaData([rascunho], [A])).toEqual({ itens: {}, tirados: [] });
  });

  it('qualquer campo diferente é alteração (a origem, um GC, a transição)', () => {
    const outros: ItemModelo[] = [
      { ...A, origem: { tipo: 'arquivo', caminho: 'D:\\x.mp4' } },
      { ...A, gcs: [{ gcPadraoId: 'logo', referencia: 'inicio', deslocamentoMs: 0, duracaoMs: 5000 }] },
      { ...A, transicao: { tipo: 'fade', duracaoMs: 500 } },
    ];
    for (const outro of outros) expect(excecoesDaData([outro], [A]).itens).toEqual({ a: 'alterado' });
  });

  it('tirados vêm na ordem do modelo', () => {
    expect(excecoesDaData([B], [D, A, B, C]).tirados).toEqual(['D', 'A', 'C']);
  });

  it('sem modelo guardado: nenhuma marca', () => {
    expect(excecoesDaData([A], null)).toEqual({ itens: {}, tirados: [] });
  });

  it('um id "__proto__" vira marca como qualquer outro', () => {
    const marcas = excecoesDaData([item('__proto__', 'X', '06:00:00')], [A]).itens;
    expect(Object.keys(marcas)).toEqual(['__proto__']);
    expect(JSON.stringify(marcas)).toBe('{"__proto__":"incluido"}');
  });
});
