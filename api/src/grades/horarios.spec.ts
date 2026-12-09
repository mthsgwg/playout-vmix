import {
  dataDe,
  diaDaSemana,
  horarioDe,
  instante,
  lerData,
  nomeDoDiaDaSemana,
  proximaDataDoDia,
  somarDias,
  textoDaData,
} from './horarios';

describe('instante', () => {
  it('é o horário de Brasília (−03:00) daquela data', () => {
    expect(instante('2026-12-12', '06:00:00')).toBe(Date.parse('2026-12-12T06:00:00-03:00'));
    expect(instante('2026-12-12', '00:00:00')).toBe(Date.parse('2026-12-12T03:00:00Z'));
  });
});

describe('horarioDe e dataDe', () => {
  it.each([
    ['2026-12-12', '00:00:00'],
    ['2026-12-12', '06:00:00'],
    ['2026-12-12', '23:59:59'],
    ['2027-01-01', '02:30:15'],
    ['2028-02-29', '21:00:00'],
  ])('são o inverso de instante (%s %s)', (data, horario) => {
    const t = instante(data, horario);
    expect(dataDe(t)).toBe(data);
    expect(horarioDe(t)).toBe(horario);
  });

  it('a virada do dia é em Brasília, não em UTC', () => {
    // 2026-12-12T02:00:00Z ainda é 23:00 do dia 11 em Brasília.
    const t = Date.parse('2026-12-12T02:00:00Z');
    expect(dataDe(t)).toBe('2026-12-11');
    expect(horarioDe(t)).toBe('23:00:00');
  });
});

describe('diaDaSemana', () => {
  it('conta de 0 (domingo) a 6 (sábado)', () => {
    expect(diaDaSemana('2026-12-12')).toBe(6);
    expect(diaDaSemana('2026-12-13')).toBe(0);
    expect(diaDaSemana('2026-12-14')).toBe(1);
  });
});

describe('somarDias', () => {
  it('passa de ano e de mês', () => {
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(somarDias('2026-02-28', 1)).toBe('2026-03-01');
    expect(somarDias('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('volta no tempo e aceita zero', () => {
    expect(somarDias('2027-01-01', -1)).toBe('2026-12-31');
    expect(somarDias('2026-12-12', 0)).toBe('2026-12-12');
    expect(somarDias('2026-12-12', 7)).toBe('2026-12-19');
  });
});

describe('proximaDataDoDia', () => {
  it('hoje, se é o dia; senão a próxima data com esse dia', () => {
    expect(proximaDataDoDia('2026-12-10', 4)).toBe('2026-12-10');
    expect(proximaDataDoDia('2026-12-10', 6)).toBe('2026-12-12');
    expect(proximaDataDoDia('2026-12-10', 3)).toBe('2026-12-16');
  });

  it('passa de mês e de ano, e o domingo é o 0', () => {
    expect(proximaDataDoDia('2026-12-31', 0)).toBe('2027-01-03');
    expect(proximaDataDoDia('2026-12-31', 5)).toBe('2027-01-01');
    expect(proximaDataDoDia('2026-12-13', 0)).toBe('2026-12-13');
  });
});

describe('lerData', () => {
  it('devolve a data que existe', () => {
    expect(lerData('2026-12-12', 'data')).toBe('2026-12-12');
    expect(lerData('2028-02-29', 'data')).toBe('2028-02-29');
  });

  it('recusa um dia que não existe, com o caminho', () => {
    expect(() => lerData('2026-02-30', 'semana.inicio')).toThrow(
      'semana.inicio: data inválida "2026-02-30"; use AAAA-MM-DD, por exemplo "2026-12-12"',
    );
    expect(() => lerData('2027-02-29', 'data')).toThrow(/^data: data inválida/);
  });

  it.each(['12/12/2026', '2026-1-5', '2026-12-12T00:00:00', 'ontem'])('recusa o formato %s', (valor) => {
    expect(() => lerData(valor, 'data')).toThrow(/^data: data inválida/);
  });

  it('recusa o que não é texto, e o que falta', () => {
    expect(() => lerData(undefined, 'data')).toThrow('data: obrigatório');
    expect(() => lerData(20261212, 'x.data')).toThrow('x.data: deve ser um texto entre aspas');
  });
});

describe('nomeDoDiaDaSemana', () => {
  it('de 0 (domingo) a 6 (sábado)', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(nomeDoDiaDaSemana)).toEqual([
      'domingo',
      'segunda',
      'terça',
      'quarta',
      'quinta',
      'sexta',
      'sábado',
    ]);
  });
});

describe('textoDaData', () => {
  it('o dia da semana e DD/MM, como as mensagens falam de uma grade', () => {
    expect(textoDaData('2026-12-12')).toBe('sábado 12/12');
    expect(textoDaData('2026-12-13')).toBe('domingo 13/12');
    expect(textoDaData('2027-01-05')).toBe('terça 05/01');
  });
});
