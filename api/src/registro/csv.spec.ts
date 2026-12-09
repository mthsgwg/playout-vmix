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

  it.each(['=1+1', '+5', '-2', '@SOMA(A1)', '\tx'])('protege %j contra fórmula no Excel', (valor) => {
    expect(paraCsv([[valor]])).toBe(`${BOM}'${valor}\r\n`);
  });

  it('começo por CR também é protegido, e a quebra de linha pede as aspas do CSV', () => {
    expect(paraCsv([['\rx']])).toBe(`${BOM}"'\rx"\r\n`);
  });

  it.each(['=1+1', '+5', '-2', '@SOMA(A1)', '\tx'])('protege %j também fora da primeira coluna', (valor) => {
    expect(paraCsv([['Missa', valor]])).toBe(`${BOM}Missa;'${valor}\r\n`);
  });

  it('fórmula com ponto e vírgula leva a aspa de fórmula e depois as aspas do CSV', () => {
    expect(paraCsv([['=SOMA(1;2)']])).toBe(`${BOM}"'=SOMA(1;2)"\r\n`);
  });

  it('só o começo do valor conta: = + - @ no meio do texto não mudam nada', () => {
    expect(paraCsv([['a=b', 'x+y', 'Missa - 10:00', 'fulano@exemplo']])).toBe(`${BOM}a=b;x+y;Missa - 10:00;fulano@exemplo\r\n`);
  });

  it('texto comum não muda', () => {
    expect(paraCsv([['Missa', '10:00:00']])).toBe(`${BOM}Missa;10:00:00\r\n`);
  });
});
