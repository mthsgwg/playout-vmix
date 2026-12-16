import { ItemModelo } from './tipos';
import { problemasDosItens } from './validacao';

const gravado = (id: string, horario: string | null): ItemModelo => ({
  id,
  nome: id,
  tipo: 'gravado',
  inicio: horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
  origem: { tipo: 'pasta', caminho: 'D:\\Programas' },
});

const rede = (id: string, horario: string | null): ItemModelo => ({
  id,
  nome: 'Rede Minas',
  tipo: 'rede',
  inicio: horario === null ? { tipo: 'emSeguida' } : { tipo: 'fixo', horario },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
});

describe('problemasDosItens', () => {
  it('lista vazia: nada a dizer (o dia sem itens fica sem modelo)', () => {
    expect(problemasDosItens([], [])).toEqual([]);
    expect(problemasDosItens([], [{ horario: '06:00:00', comando: 'iniciar' }])).toEqual([]);
  });

  it('itens certos: sem problemas, com item em seguida e live', () => {
    const itens: ItemModelo[] = [
      gravado('a', '06:00:00'),
      gravado('b', null),
      {
        id: 'c',
        nome: 'c',
        tipo: 'live',
        inicio: { tipo: 'fixo', horario: '10:00:00' },
        transicao: { tipo: 'fade', duracaoMs: 500 },
        gravar: true,
        gcs: [{ gcPadraoId: 'gc', referencia: 'fim', deslocamentoMs: 0, duracaoMs: 1000 }],
        input: 'SRT',
        limite: '11:00:00',
        reserva: { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' },
      },
    ];
    expect(problemasDosItens(itens, [{ horario: '09:59:00', comando: 'iniciar' }])).toEqual([]);
  });

  it('o primeiro item em seguida', () => {
    expect(problemasDosItens([gravado('a', null), gravado('b', '07:00:00')], [])).toEqual([
      'item "a": o primeiro item da grade precisa ter horário fixo (não pode ser "emSeguida")',
    ]);
  });

  it('id repetido e horários fixos fora de ordem: uma linha de cada', () => {
    expect(problemasDosItens([gravado('a', '08:00:00'), gravado('a', '07:00:00')], [])).toEqual([
      'item "a": id repetido (cada item precisa de um id só dele)',
      'item "a": horário fixo fora de ordem (precisa ser depois do horário fixo do item anterior)',
    ]);
  });

  it('o mesmo problema dito duas vezes só aparece uma', () => {
    const problemas = problemasDosItens(
      [gravado('a', '06:00:00'), gravado('a', '07:00:00'), gravado('a', '08:00:00')],
      [],
    );
    expect(problemas).toEqual(['item "a": id repetido (cada item precisa de um id só dele)']);
  });

  it('GC com duração zero (que a leitura não deixa passar, mas a validação confere)', () => {
    const item = {
      ...gravado('a', '06:00:00'),
      gcs: [{ gcPadraoId: 'gc', referencia: 'inicio' as const, deslocamentoMs: 0, duracaoMs: 0 }],
    };
    expect(problemasDosItens([item], [])).toEqual(['item "a": GC com deslocamento negativo ou duração zero']);
  });

  it('Rede Minas no meio, entre dois itens fixos: sem problemas', () => {
    expect(problemasDosItens([gravado('A', '08:00:00'), rede('R', '09:00:00'), gravado('B', '14:00:00')], [])).toEqual([]);
  });

  it('Rede Minas como último item, ou seguida de um item fixo: sem problemas', () => {
    expect(problemasDosItens([gravado('A', '08:00:00'), rede('R', '09:00:00')], [])).toEqual([]);
    expect(problemasDosItens([rede('R', '09:00:00'), gravado('B', '14:00:00')], [])).toEqual([]);
  });

  it('Rede Minas seguida de um em seguida: a Rede Minas fica no ar até um fixo, que esse item não tem', () => {
    expect(problemasDosItens([gravado('A', '08:00:00'), rede('R', '09:00:00'), gravado('B', null)], [])).toEqual([
      'item "R": o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)',
    ]);
  });
});
