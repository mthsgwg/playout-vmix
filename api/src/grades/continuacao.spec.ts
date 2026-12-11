import { HttpException } from '@nestjs/common';
import { conferirTrechosEncerrados } from './continuacao';
import { instante } from './horarios';
import { GradeSalva, GravacaoModelo, ItemDia, ItemModelo } from './tipos';

const DATA = '2026-12-12';

/** Um item gravado como a leitura do PUT o devolve (com os padrões: corte, sem gravar, sem GC). */
const item = (id: string, horario: string | null): ItemModelo => ({
  id,
  nome: id.toUpperCase(),
  tipo: 'gravado',
  inicio: horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
  origem: { tipo: 'arquivo', caminho: `D:\\${id}.mp4` },
});

/** O item como a grade armada o guarda: com o congelado. */
const guardado = (modelo: ItemModelo): ItemDia => ({
  ...modelo,
  congelado: { tipo: 'gravado', arquivo: { caminho: `D:\\${modelo.id}.mp4`, modificadoEm: 1, tamanho: 1, duracaoMs: 1 } },
});

const A = item('a', '14:00:00');
const A2 = item('a2', null);
const B = item('b', '16:00:00');
const X = item('x', null);

/** A grade de A e A2, que foram ao ar, continuada às 15h20 com B. */
const continuada = (gravacoes: GravacaoModelo[] = []): GradeSalva => ({
  data: DATA,
  armada: true,
  armadaEm: 1,
  itens: [A, A2, B].map(guardado),
  gravacoes,
  trechos: [{ primeiroItemId: 'b', abertoEm: instante(DATA, '15:20:00') }],
  versao: 1,
});

/** A resposta do 409 (ou outro) que a conferência lançou. */
function recusa(conferir: () => unknown): unknown {
  try {
    conferir();
  } catch (erro) {
    return (erro as HttpException).getResponse();
  }
  throw new Error('não recusou');
}
const jaTerminou = (nome: string) => `o item "${nome}" é de uma parte da grade que já terminou`;

describe('conferirTrechosEncerrados', () => {
  it('sem trechos, nada a conferir', () => {
    expect(conferirTrechosEncerrados({ ...continuada(), trechos: [] }, [B], [])).toEqual([]);
  });

  it('os itens encerrados iguais e na ordem: devolve os guardados, com o congelado', () => {
    const grade = continuada();
    expect(conferirTrechosEncerrados(grade, [A, A2, X], [])).toEqual(grade.itens.slice(0, 2));
  });

  it('os itens encerrados trocados de ordem: 409, um por item', () => {
    expect(recusa(() => conferirTrechosEncerrados(continuada(), [A2, A, B], []))).toEqual({
      statusCode: 409,
      message: [jaTerminou('A'), jaTerminou('A2')],
    });
  });

  it('um item novo no meio dos encerrados: 409', () => {
    expect(recusa(() => conferirTrechosEncerrados(continuada(), [A, X, A2, B], []))).toEqual({
      statusCode: 409,
      message: [jaTerminou('A2')],
    });
  });

  it('o item guardado sem um campo que a leitura de hoje preenche vale como o que a tela manda', () => {
    const grade = continuada();
    // Uma linha antiga do modelo, sem transição, GC nem "gravar": a leitura do PUT põe os padrões no que a tela manda.
    const { transicao: _t, gcs: _g, gravar: _r, ...antigo } = grade.itens[0];
    const comAntigo = { ...grade, itens: [antigo as ItemDia, ...grade.itens.slice(1)] };
    expect(conferirTrechosEncerrados(comAntigo, [A, A2, B], [])).toEqual(comAntigo.itens.slice(0, 2));
    expect(recusa(() => conferirTrechosEncerrados(comAntigo, [{ ...A, gravar: true }, A2, B], []))).toEqual({
      statusCode: 409,
      message: [jaTerminou('A')],
    });
  });

  it('as gravações de antes de o trecho abrir vêm iguais; as do trecho atual mudam à vontade', () => {
    const manha: GravacaoModelo[] = [
      { horario: '13:58:00', comando: 'iniciar' },
      { horario: '15:00:00', comando: 'parar' },
    ];
    const daTarde: GravacaoModelo = { horario: '15:58:00', comando: 'iniciar' };
    const grade = continuada([...manha, daTarde]);
    expect(conferirTrechosEncerrados(grade, [A, A2, B], manha)).toHaveLength(2);
    expect(recusa(() => conferirTrechosEncerrados(grade, [A, A2, B], [manha[0], daTarde]))).toEqual({
      statusCode: 409,
      message: ['a gravação das 15h00 é de uma parte da grade que já terminou'],
    });
  });
});
