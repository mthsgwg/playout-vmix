import { TEMPOS_PADRAO } from './tipos';
import { linhaDoTempo } from './linha-do-tempo';
import { falha, gravado, grade, live, reserva, sinal } from './testes/fabricas';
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
    expect(faixas(l.segmentos)).toEqual(['…-23:30:00 redeMinas', '23:30:00-00:30:00 gravado A', '00:30:00-… redeMinas']);
    expect(l.janelas[0].fim).toBe(h('2026-11-29 00:30'));
  });
});

describe('linhaDoTempo — lives SRT', () => {
  const L = (lim = '11:00', extra = {}) => live('L', 'SRT-1', '10:00', lim, extra);

  it('sinal desde antes: live no horário', () => {
    const l = linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '09:59')], T);
    expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-11:00:00 live L', '11:00:00-… redeMinas']);
    expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), desfecho: 'limite' });
  });

  it('sem sinal no começo: contingência até chegar', () =>
    expect(faixas(linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '10:01')], T).segmentos)).toEqual([
      '…-10:00:00 redeMinas',
      '10:00:00-10:01:00 contingencia L',
      '10:01:00-11:00:00 live L',
      '11:00:00-… redeMinas',
    ]));

  it('queda sem volta: encerrada 60 s depois e o em seguida começa ali', () => {
    const l = linhaDoTempo(
      grade([L(), gravado('B', 30), gravado('C', 30, '12:00')]),
      [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30')],
      T,
    );
    expect(faixas(l.segmentos).slice(1, 5)).toEqual([
      '10:00:00-10:30:15 live L',
      '10:30:15-10:31:00 contingencia L',
      '10:31:00-11:01:00 gravado B',
      '11:01:00-12:00:00 contingencia',
    ]);
    expect(l.janelas[0].desfecho).toBe('encerrada');
  });

  it('limite tira a live mesmo com sinal (R5)', () =>
    expect(
      faixas(linhaDoTempo(grade([L('10:45'), gravado('B', 30)]), [sinal('SRT-1', true, '09:59')], T).segmentos).slice(1, 3),
    ).toEqual(['10:00:00-10:45:00 live L', '10:45:00-11:15:00 gravado B']));

  it('limite depois do próximo fixo: o fixo corta', () =>
    expect(
      linhaDoTempo(grade([L('11:30'), gravado('C', 30, '11:00')]), [sinal('SRT-1', true, '09:59')], T).janelas[0],
    ).toMatchObject({ fim: h('11:00'), desfecho: 'cortadoPorFixo' }));

  it('reserva após 5 min; live que chega tem prioridade', () => {
    const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 40) })]), [sinal('SRT-1', true, '10:20')], T);
    expect(faixas(l.segmentos).slice(1, 4)).toEqual([
      '10:00:00-10:05:00 contingencia L',
      '10:05:00-10:20:00 reserva L',
      '10:20:00-11:00:00 live L',
    ]);
    expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:20'), desfecho: 'limite' });
  });

  it('reserva acaba e a live não chegou: contingência', () => {
    const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 10) })]), [], T);
    expect(faixas(l.segmentos).slice(1, 4)).toEqual([
      '10:00:00-10:05:00 contingencia L',
      '10:05:00-10:15:00 reserva L',
      '10:15:00-11:00:00 contingencia L',
    ]);
    expect(l.janelas[0].desfecho).toBe('reserva');
  });

  it('nunca chega, sem reserva: semSinal', () =>
    expect(linhaDoTempo(grade([L()]), [], T).janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'semSinal' }));

  it('reserva que falha: contingência no lugar', () => {
    const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 40) })]), [falha('L', 'reserva', '10:05')], T);
    expect(faixas(l.segmentos)).toContain('10:00:00-11:00:00 contingencia L');
    expect(l.janelas[0].desfecho).toBe('semSinal');
  });

  it('mesmo input em duas lives seguidas (foco de revisão 2)', () => {
    const l = linhaDoTempo(
      grade([live('L1', 'SRT-1', '10:00', '11:00'), live('L2', 'SRT-1', '11:00', '12:00')]),
      [sinal('SRT-1', true, '09:59')],
      T,
    );
    expect(faixas(l.segmentos).slice(1, 3)).toEqual(['10:00:00-11:00:00 live L1', '11:00:00-12:00:00 live L2']);
  });

  it('transição do item na entrada vinda da espera; reserva e volta de queda entram com corte', () => {
    const fade = { tipo: 'fade', duracaoMs: 1000 } as const;
    const l = linhaDoTempo(
      grade([L('11:00', { transicao: fade, reserva: reserva('R', 40) })]),
      [sinal('SRT-1', true, '10:20'), sinal('SRT-1', false, '10:30'), sinal('SRT-1', true, '10:30:40')],
      T,
    );
    expect(l.segmentos.slice(1, 6).map((s) => [s.fonte.tipo, s.entrada.tipo])).toEqual([
      ['contingencia', 'corte'],
      ['reserva', 'corte'],
      ['live', 'fade'],
      ['contingencia', 'corte'],
      ['live', 'corte'],
    ]);
  });

  describe('paciência do início e queda em 15 s (§6.5)', () => {
    const fade = { tipo: 'fade', duracaoMs: 1000 } as const;

    it('pisco antes da live real não consome a live', () => {
      const l = linhaDoTempo(
        grade([L('11:00', { transicao: fade })]),
        [sinal('SRT-1', true, '10:01:00'), sinal('SRT-1', false, '10:01:03'), sinal('SRT-1', true, '10:04:00')],
        T,
      );
      expect(faixas(l.segmentos).slice(1, 5)).toEqual([
        '10:00:00-10:01:00 contingencia L',
        '10:01:00-10:01:18 live L',
        '10:01:18-10:04:00 contingencia L',
        '10:04:00-11:00:00 live L',
      ]);
      expect(l.segmentos.filter((s) => s.fonte.tipo === 'live').map((s) => s.entrada)).toEqual([fade, fade]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:04'), desfecho: 'limite' });
    });

    it('pisco e nada mais: reserva no fim da paciência', () => {
      const l = linhaDoTempo(
        grade([L('11:00', { reserva: reserva('R', 40) })]),
        [sinal('SRT-1', true, '10:01'), sinal('SRT-1', false, '10:01:03')],
        T,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:01:00 contingencia L',
        '10:01:00-10:01:18 live L',
        '10:01:18-10:05:00 contingencia L',
        '10:05:00-10:45:00 reserva L',
        '10:45:00-11:00:00 contingencia L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'reserva' });
    });

    it('queda dentro da paciência que vence depois dela: reserva entra ali', () => {
      const l = linhaDoTempo(
        grade([L('11:00', { reserva: reserva('R', 40) })]),
        [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:04:50')],
        T,
      );
      expect(faixas(l.segmentos).slice(1, 4)).toEqual([
        '10:00:00-10:05:05 live L',
        '10:05:05-10:45:05 reserva L',
        '10:45:05-11:00:00 contingencia L',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'reserva' });
    });

    it('tela congelada que volta antes de 15 s não tira do ar (dentro e depois da paciência)', () => {
      const l = linhaDoTempo(
        grade([L()]),
        [
          sinal('SRT-1', true, '09:59'),
          sinal('SRT-1', false, '10:02:00'),
          sinal('SRT-1', true, '10:02:10'),
          sinal('SRT-1', false, '10:30:00'),
          sinal('SRT-1', true, '10:30:14'),
        ],
        T,
      );
      expect(faixas(l.segmentos)).toContain('10:00:00-11:00:00 live L');
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), desfecho: 'limite' });
    });

    it('queda depois da paciência: contingência após 15 s; volta antes de 60 s', () => {
      const l = linhaDoTempo(
        grade([L()]),
        [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30:00'), sinal('SRT-1', true, '10:30:40')],
        T,
      );
      expect(faixas(l.segmentos).slice(1, 4)).toEqual([
        '10:00:00-10:30:15 live L',
        '10:30:15-10:30:40 contingencia L',
        '10:30:40-11:00:00 live L',
      ]);
      expect(l.segmentos[3].entrada).toEqual({ tipo: 'corte' });
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), desfecho: 'limite' });
    });

    it('queda depois da paciência sem volta: encerrada, sem reserva', () => {
      const l = linhaDoTempo(
        grade([L('11:00', { reserva: reserva('R', 40) })]),
        [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30')],
        T,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:00 contingencia L',
        '10:31:00-… redeMinas',
      ]);
      expect(l.segmentos.some((s) => s.fonte.tipo === 'reserva')).toBe(false);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31'), inicioNoAr: h('10:00'), desfecho: 'encerrada' });
    });

    it('queda exatamente no fim da paciência já é queda depois dela', () => {
      const l = linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:05')], T);
      expect(faixas(l.segmentos).slice(1, 3)).toEqual(['10:00:00-10:05:15 live L', '10:05:15-10:06:00 contingencia L']);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), desfecho: 'encerrada' });
    });

    it('live que termina congelada dentro da paciência: conta como espera (sem sinal), não como queda', () => {
      // O limite chega antes dos 15 s: a live fica no ar até ele, mas a queda é de paciência (não consome a live).
      const l = linhaDoTempo(grade([L('10:03')]), [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:02:50')], T);
      expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-10:03:00 live L', '10:03:00-… redeMinas']);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:03'), inicioNoAr: null, desfecho: 'semSinal' });
    });
  });

  it('live em seguida que só começaria depois do limite é pulada', () => {
    const l = linhaDoTempo(
      grade([gravado('A', 60, '10:00'), live('L', 'SRT-1', undefined, '10:30'), gravado('B', 30)]),
      [sinal('SRT-1', true, '09:59')],
      T,
    );
    expect(l.janelas[1]).toEqual({ itemId: 'L', inicio: h('11:00'), fim: h('11:00'), inicioNoAr: null, desfecho: 'pulado' });
    expect(faixas(l.segmentos)).toEqual([
      '…-10:00:00 redeMinas',
      '10:00:00-11:00:00 gravado A',
      '11:00:00-11:30:00 gravado B',
      '11:30:00-… redeMinas',
    ]);
  });

  describe('bordas', () => {
    it('sinal exatamente no início conta como presente', () => {
      const l = linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '10:00')], T);
      expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-11:00:00 live L', '11:00:00-… redeMinas']);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), desfecho: 'limite' });
    });

    it('queda cuja espera passa do fixo: encerrada no fixo, sem invadir', () => {
      const l = linhaDoTempo(
        grade([L(), gravado('C', 30, '11:00')]),
        [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:59:30')],
        T,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:59:45 live L',
        '10:59:45-11:00:00 contingencia L',
        '11:00:00-11:30:00 gravado C',
        '11:30:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('11:00'), desfecho: 'encerrada' });
    });

    it('queda nos últimos 15 s: a imagem fica até o limite e a live sai nele (R5)', () => {
      const l = linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:59:50')], T);
      expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-11:00:00 live L', '11:00:00-… redeMinas']);
      expect(l.janelas[0]).toMatchObject({ fim: h('11:00'), desfecho: 'encerrada' });
    });

    it('reserva imediata que falhou antes do início: contingência só dentro da janela', () => {
      // Com reservaAposMs > 0 a contingência inicial cobre o trecho e a fusão esconderia o erro.
      const l = linhaDoTempo(
        grade([L('11:00', { reserva: reserva('R', 40) })]),
        [falha('L', 'reserva', '09:58')],
        { ...T, reservaAposMs: 0 },
      );
      expect(faixas(l.segmentos)).toEqual(['…-10:00:00 redeMinas', '10:00:00-11:00:00 contingencia L', '11:00:00-… redeMinas']);
      expect(l.janelas[0].desfecho).toBe('semSinal');
    });

    it('volta exatamente 60 s depois da queda já não conta: encerrada', () => {
      const l = linhaDoTempo(
        grade([L()]),
        [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30'), sinal('SRT-1', true, '10:31')],
        T,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:00 contingencia L',
        '10:31:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31'), desfecho: 'encerrada' });
    });
  });
});
