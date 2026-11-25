import { TEMPOS_PADRAO } from './tipos';
import { linhaDoTempo } from './linha-do-tempo';
import { falha, gravado, grade } from './testes/fabricas';
import { faixas } from './testes/faixas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;

describe('linhaDoTempo — gravados e horários', () => {
  it('Rede Minas antes e depois; em seguida encadeia (R2, R6)', () => {
    const l = linhaDoTempo(grade([gravado('A', 50, '06:00'), gravado('B', 30)]), [], T);
    expect(faixas(l.segmentos)).toEqual([
      '…-06:00:00 redeMinas',
      '06:00:00-06:50:00 gravado A',
      '06:50:00-07:20:00 gravado B',
      '07:20:00-… redeMinas',
    ]);
    expect(l.janelas.map((j) => [j.itemId, j.desfecho])).toEqual([
      ['A', 'ok'],
      ['B', 'ok'],
    ]);
  });

  it('sobra antes de fixo vira contingência (R3)', () =>
    expect(
      faixas(linhaDoTempo(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]), [], T).segmentos),
    ).toContain('10:30:00-11:00:00 contingencia'));

  it('fixo corta o em seguida que não cabe (R1, R4)', () => {
    const l = linhaDoTempo(grade([gravado('A', 30, '10:00'), gravado('B', 45), gravado('C', 30, '11:00')]), [], T);
    expect(faixas(l.segmentos)).toContain('10:30:00-11:00:00 gravado B');
    expect(l.janelas[1].desfecho).toBe('cortadoPorFixo');
  });

  it('fixo corta fixo anterior longo', () =>
    expect(
      linhaDoTempo(grade([gravado('A', 90, '10:00'), gravado('C', 30, '11:00')]), [], T).janelas[0],
    ).toMatchObject({ fim: h('11:00'), desfecho: 'cortadoPorFixo' }));

  it('em seguida sem espaço é pulado', () => {
    const l = linhaDoTempo(grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]), [], T);
    expect(l.janelas[1]).toEqual({ itemId: 'B', inicio: h('11:00'), fim: h('11:00'), inicioNoAr: null, desfecho: 'pulado' });
    expect(faixas(l.segmentos).some((f) => f.endsWith(' B'))).toBe(false);
  });

  it('falha no meio encerra o item na hora da falha', () => {
    const l = linhaDoTempo(grade([gravado('A', 30, '10:00'), gravado('B', 20)]), [falha('A', 'item', '10:10')], T);
    expect(faixas(l.segmentos)).toEqual([
      '…-10:00:00 redeMinas',
      '10:00:00-10:10:00 gravado A',
      '10:10:00-10:30:00 gravado B',
      '10:30:00-… redeMinas',
    ]);
    expect(l.janelas[0].desfecho).toBe('falhou');
  });

  it('falha antes do início: duração zero e contingência até o próximo fixo', () => {
    const l = linhaDoTempo(
      grade([gravado('B', 30, '10:00'), gravado('C', 30, '11:00')]),
      [falha('B', 'item', '09:58')],
      T,
    );
    expect(faixas(l.segmentos)).toEqual([
      '…-10:00:00 redeMinas',
      '10:00:00-11:00:00 contingencia',
      '11:00:00-11:30:00 gravado C',
      '11:30:00-… redeMinas',
    ]);
    expect(l.janelas[0]).toMatchObject({ inicio: h('10:00'), fim: h('10:00'), inicioNoAr: null, desfecho: 'falhou' });
  });

  it('transição do item só na entrada da fonte própria', () => {
    const l = linhaDoTempo(
      grade([gravado('A', 30, '10:00', { transicao: { tipo: 'fade', duracaoMs: 1000 } }), gravado('B', 30, '11:00')]),
      [],
      T,
    );
    expect(l.segmentos[1].entrada).toEqual({ tipo: 'fade', duracaoMs: 1000 });
    expect(l.segmentos[2].entrada).toEqual({ tipo: 'corte' }); // contingência
  });

  it('segmentos adjacentes com a mesma fonte são fundidos', () => {
    const l = linhaDoTempo(
      grade([gravado('A', 30, '10:00'), gravado('B', 30, '10:30'), gravado('C', 30, '11:00')]),
      [falha('A', 'item', '09:00'), falha('B', 'item', '09:00')],
      T,
    );
    expect(faixas(l.segmentos)).toEqual([
      '…-10:00:00 redeMinas',
      '10:00:00-11:00:00 contingencia',
      '11:00:00-11:30:00 gravado C',
      '11:30:00-… redeMinas',
    ]);
  });

  it('grade que passa da meia-noite', () => {
    const l = linhaDoTempo(grade([gravado('A', 60, '2026-11-28 23:30')], [], '2026-11-28'), [], T);
    expect(l.janelas[0].fim).toBe(h('2026-11-29 00:30'));
  });
});
