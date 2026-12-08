import { paraCsv } from './csv';

const BOM = '﻿';

describe('paraCsv', () => {
  it('CSV com BOM, ponto e vírgula e aspas escapadas', () => {
    const csv = paraCsv([
      ['tipo', 'nome', 'resultado'],
      ['item', 'Jornal', 'ok'],
      ['item', 'Missa; ao vivo', 'ok (limite)'],
      ['item', 'O "Programa"', 'ok'],
      ['item', 'duas\nlinhas', 'ok'],
      ['item', 'com\r\nCRLF', 'ok'],
      ['item', '"; tudo\n"', ''],
    ]);

    expect(csv).toBe(
      BOM +
        'tipo;nome;resultado\r\n' +
        'item;Jornal;ok\r\n' +
        'item;"Missa; ao vivo";ok (limite)\r\n' +
        'item;"O ""Programa""";ok\r\n' +
        'item;"duas\nlinhas";ok\r\n' +
        'item;"com\r\nCRLF";ok\r\n' +
        'item;"""; tudo\n""";\r\n',
    );
  });

  it('o BOM vem uma vez só, no começo, e toda linha termina em CRLF, a última também', () => {
    const csv = paraCsv([['a'], ['b']]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.indexOf(BOM, 1)).toBe(-1);
    expect(csv).toBe(`${BOM}a\r\nb\r\n`);
  });

  it('campo vazio fica vazio, sem aspas; vírgula e espaço não pedem aspas', () => {
    expect(paraCsv([['gc', 'Jornal — GC gc1', '', 'a, b ', '']])).toBe(`${BOM}gc;Jornal — GC gc1;;a, b ;\r\n`);
  });

  it('sem linhas: só o BOM', () => {
    expect(paraCsv([])).toBe(BOM);
  });
});
