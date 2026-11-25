import { conflitos, planoNominal } from './conflitos';
import { TEMPOS_PADRAO } from './tipos';
import { gravado, grade, live } from './testes/fabricas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;

describe('conflitos de montagem', () => {
  it('em seguida que passa do fixo (exemplo do spec: D passa das 13h30 em 6 min)', () =>
    expect(conflitos(grade([gravado('C', 45, '12:00'), gravado('D', 51), gravado('E', 30, '13:30')]), T)).toEqual([
      { tipo: 'invadeFixo', itemId: 'D', excessoMs: 6 * 60_000 },
    ]));

  it('live com limite depois do próximo fixo', () =>
    expect(conflitos(grade([live('L', 'SRT-1', '10:00', '11:20'), gravado('C', 30, '11:00')]), T)).toEqual([
      { tipo: 'invadeFixo', itemId: 'L', excessoMs: 20 * 60_000 },
    ]));

  it('pulado', () =>
    expect(conflitos(grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]), T)).toEqual([
      { tipo: 'pulado', itemId: 'B' },
    ]));

  it('sem conflito', () =>
    expect(conflitos(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]), T)).toEqual([]));

  it('plano nominal: live vai do início ao limite', () =>
    expect(planoNominal(grade([live('L', 'SRT-1', '10:00', '11:00')]), T).janelas[0]).toMatchObject({
      inicioNoAr: h('10:00'),
      fim: h('11:00'),
    }));
});
