import { Fato, Segmento, TEMPOS_PADRAO } from './tipos';
import { linhaDoTempo } from './linha-do-tempo';
import { falha, gravado, grade, live, rede, reserva, sinal, video } from './testes/fabricas';
import { faixas } from './testes/faixas';
import { h, hms } from './testes/tempo';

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

  it('o gravado com duracaoMs 28 min e inicioMs 10 s acaba 28 min depois de entrar; o em seguida entra aí', () => {
    // A duração já vem cortada (a API desconta os cortes): o motor não subtrai o inicioMs de nada.
    const cortado = gravado('A', 28, '10:00', { arquivo: { caminho: 'C:/videos/A.mp4', duracaoMs: 28 * 60_000, inicioMs: 10_000 } });
    const l = linhaDoTempo(grade([cortado, gravado('B', 30)]), [], T);
    expect(faixas(l.segmentos)).toEqual([
      '…-10:00:00 redeMinas',
      '10:00:00-10:28:00 gravado A',
      '10:28:00-10:58:00 gravado B',
      '10:58:00-… redeMinas',
    ]);
    expect(l.segmentos[1].fonte).toEqual({ tipo: 'gravado', itemId: 'A', caminho: 'C:/videos/A.mp4', inicioMs: 10_000 });
  });

  it('sem inicioMs, a fonte do gravado não ganha a chave (nem undefined)', () => {
    const l = linhaDoTempo(grade([gravado('A', 30, '10:00')]), [], T);
    expect(l.segmentos[1].fonte).toStrictEqual({ tipo: 'gravado', itemId: 'A', caminho: 'C:/videos/A.mp4' });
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

  it('falha de outro caminho não derruba o item', () => {
    // A falha é de um arquivo que o item já não usa (a grade armada trocou o arquivo): não vale para o atual.
    const l = linhaDoTempo(grade([gravado('A', 30, '10:00')]), [falha('A', 'item', '10:10', 'C:/videos/velho.mp4')], T);
    expect(l.janelas[0].desfecho).toBe('ok');
    expect(faixas(l.segmentos)).toContain('10:00:00-10:30:00 gravado A');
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

  it('reserva após 5 min; live que chega tem prioridade (com 10 s de sinal)', () => {
    const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 40) })]), [sinal('SRT-1', true, '10:20')], T);
    expect(faixas(l.segmentos).slice(1, 4)).toEqual([
      '10:00:00-10:05:00 contingencia L',
      '10:05:00-10:20:10 reserva L',
      '10:20:10-11:00:00 live L',
    ]);
    expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:20:10'), desfecho: 'limite' });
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

  it('falha de outro caminho não derruba a reserva', () => {
    const l = linhaDoTempo(
      grade([L('11:00', { reserva: reserva('R', 40) })]),
      [falha('L', 'reserva', '10:05', 'C:/videos/R-velho.mp4')],
      T,
    );
    expect(faixas(l.segmentos)).toContain('10:05:00-10:45:00 reserva L');
    expect(l.janelas[0].desfecho).toBe('reserva');
  });

  it('reserva que falha: contingência no lugar', () => {
    const l = linhaDoTempo(grade([L('11:00', { reserva: reserva('R', 40) })]), [falha('L', 'reserva', '10:05', 'C:/videos/R.mp4')], T);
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

  describe('pisco de sinal depois da paciência (decisão de 2026-12-08)', () => {
    // Paciência até 10:05, liveEstavelMs 10 s, queda 15 s, volta 60 s.
    const fade = { tipo: 'fade', duracaoMs: 1000 } as const;
    const comReserva = (minutos = 40, lim = '11:00') => L(lim, { transicao: fade, reserva: reserva('R', minutos) });

    it('pisco com a reserva no ar não tira a reserva', () => {
      const l = linhaDoTempo(grade([comReserva()]), [sinal('SRT-1', true, '10:06'), sinal('SRT-1', false, '10:06:02')], T);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:05:00 contingencia L',
        '10:05:00-10:45:00 reserva L',
        '10:45:00-11:00:00 contingencia L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'reserva' });
    });

    it('sinal estável com a reserva no ar corta depois de liveEstavelMs', () => {
      const l = linhaDoTempo(grade([comReserva()]), [sinal('SRT-1', true, '10:06')], T);
      expect(faixas(l.segmentos).slice(1, 4)).toEqual([
        '10:00:00-10:05:00 contingencia L',
        '10:05:00-10:06:10 reserva L',
        '10:06:10-11:00:00 live L',
      ]);
      expect(l.segmentos[3].entrada).toEqual(fade);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:06:10'), desfecho: 'limite' });
    });

    it('a reserva que acaba durante a confirmação corta no fim dela', () => {
      const l = linhaDoTempo(grade([comReserva(0.5)]), [sinal('SRT-1', true, '10:05:25')], T);
      expect(faixas(l.segmentos).slice(1, 4)).toEqual([
        '10:00:00-10:05:00 contingencia L',
        '10:05:00-10:05:30 reserva L',
        '10:05:30-11:00:00 live L',
      ]);
      expect(l.segmentos[3].entrada).toEqual(fade);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:05:30'), desfecho: 'limite' });
    });

    it('com a reserva no ar, a live conta como começada desde o sinal, não desde o corte', () => {
      // Sinal 10:05:25, corte 10:05:30 (fim da reserva), começada 10:05:35: a queda de 10:05:36 é queda de verdade.
      const l = linhaDoTempo(
        grade([comReserva(0.5)]),
        [sinal('SRT-1', true, '10:05:25'), sinal('SRT-1', false, '10:05:36')],
        T,
      );
      expect(faixas(l.segmentos).slice(1, 6)).toEqual([
        '10:00:00-10:05:00 contingencia L',
        '10:05:00-10:05:30 reserva L',
        '10:05:30-10:05:51 live L',
        '10:05:51-10:06:36 contingencia L',
        '10:06:36-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:06:36'), inicioNoAr: h('10:05:30'), desfecho: 'encerrada' });
    });

    it('a reserva que falha durante a confirmação corta na falha', () => {
      const l = linhaDoTempo(
        grade([comReserva()]),
        [sinal('SRT-1', true, '10:06'), falha('L', 'reserva', '10:06:05', 'C:/videos/R.mp4')],
        T,
      );
      expect(faixas(l.segmentos).slice(1, 4)).toEqual([
        '10:00:00-10:05:00 contingencia L',
        '10:05:00-10:06:05 reserva L',
        '10:06:05-11:00:00 live L',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:06:05'), desfecho: 'limite' });
    });

    it('a janela que acaba em confirmação termina em reserva', () => {
      // O limite (10:06:05) chega antes dos 10 s de sinal: a live não foi ao ar.
      const l = linhaDoTempo(grade([comReserva(40, '10:06:05')]), [sinal('SRT-1', true, '10:06')], T);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:05:00 contingencia L',
        '10:05:00-10:06:05 reserva L',
        '10:06:05-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:06:05'), inicioNoAr: null, desfecho: 'reserva' });
    });

    it('o sinal que some no próprio prazo da confirmação não corta (nunca uma live sem sinal)', () => {
      const l = linhaDoTempo(
        grade([comReserva()]),
        [sinal('SRT-1', true, '10:06'), sinal('SRT-1', false, '10:06:10')],
        T,
      );
      expect(faixas(l.segmentos)).toContain('10:05:00-10:45:00 reserva L');
      expect(l.segmentos.some((s) => s.fonte.tipo === 'live')).toBe(false);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'reserva' });
    });

    it('pisco depois da paciência com a contingência no ar não consome a live', () => {
      const l = linhaDoTempo(
        grade([L('11:00', { transicao: fade })]),
        [sinal('SRT-1', true, '10:06'), sinal('SRT-1', false, '10:06:03'), sinal('SRT-1', true, '10:08')],
        T,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:06:00 contingencia L',
        '10:06:00-10:06:18 live L',
        '10:06:18-10:08:00 contingencia L',
        '10:08:00-11:00:00 live L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.segmentos.filter((s) => s.fonte.tipo === 'live').map((s) => s.entrada)).toEqual([fade, fade]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:08'), desfecho: 'limite' });
    });

    it('pisco logo depois da paciência deixa a reserva entrar', () => {
      // 10:04:58 com a contingência no ar: corta na hora. A queda (10:05:04) vem antes de 10 s de sinal: pisco.
      const l = linhaDoTempo(
        grade([comReserva()]),
        [sinal('SRT-1', true, '10:04:58'), sinal('SRT-1', false, '10:05:04')],
        T,
      );
      expect(faixas(l.segmentos).slice(1, 5)).toEqual([
        '10:00:00-10:04:58 contingencia L',
        '10:04:58-10:05:19 live L',
        '10:05:19-10:45:19 reserva L',
        '10:45:19-11:00:00 contingencia L',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'reserva' });
    });

    it('a volta dentro dos 15 s recomeça a contagem', () => {
      // Volta 10:06:08 (antes de 10:06:20): a contagem recomeça e só fecharia em 10:06:18; a queda de 10:06:15 é pisco.
      const l = linhaDoTempo(
        grade([L()]),
        [
          sinal('SRT-1', true, '10:06'),
          sinal('SRT-1', false, '10:06:05'),
          sinal('SRT-1', true, '10:06:08'),
          sinal('SRT-1', false, '10:06:15'),
        ],
        T,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:06:00 contingencia L',
        '10:06:00-10:06:30 live L',
        '10:06:30-11:00:00 contingencia L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('11:00'), inicioNoAr: null, desfecho: 'semSinal' });
    });

    it('live começada que cai segue a regra de hoje', () => {
      const l = linhaDoTempo(grade([L()]), [sinal('SRT-1', true, '10:06'), sinal('SRT-1', false, '10:06:20')], T);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:06:00 contingencia L',
        '10:06:00-10:06:35 live L',
        '10:06:35-10:07:20 contingencia L',
        '10:07:20-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:07:20'), inicioNoAr: h('10:06'), desfecho: 'encerrada' });
    });

    it('a janela que acaba com a live não começada congelada não é encerrada', () => {
      // Sinal 10:29:40, queda 10:29:48 (antes de 10 s): a imagem parada fica até o limite, e a queda é pisco (R4).
      const l = linhaDoTempo(
        grade([L('10:30')]),
        [sinal('SRT-1', true, '10:29:40'), sinal('SRT-1', false, '10:29:48')],
        T,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:29:40 contingencia L',
        '10:29:40-10:30:00 live L',
        '10:30:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:30'), inicioNoAr: null, desfecho: 'semSinal' });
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
        [falha('L', 'reserva', '09:58', 'C:/videos/R.mp4')],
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

describe('linhaDoTempo — contingência sai no fim do vídeo', () => {
  // Sem a antecipação de 300 ms, as saídas caem no segundo redondo do fim do vídeo (menos no teste do fade).
  const T0 = { ...TEMPOS_PADRAO, antecipacaoSaidaMs: 0 };
  const L = live('L', 'SRT-1', '10:00', '11:00');
  const QUEDA = [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30')];
  // O vídeo que roda quando a live caída é encerrada (10:31:00); acaba 10:31:20.
  const NO_ENCERRAMENTO = video('10:30:50', '10:31:20', '10:30:51');

  describe('a live encerrada (60 s depois da queda)', () => {
    const quedaSemVolta = (outros: Fato[] = []) =>
      linhaDoTempo(grade([L, gravado('B', 30), gravado('C', 30, '12:00')]), [...QUEDA, ...outros], T0);

    it('queda sem volta: o em seguida entra no fim do vídeo', () => {
      const l = quedaSemVolta([NO_ENCERRAMENTO]);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:20 contingencia L',
        '10:31:20-11:01:20 gravado B',
        '11:01:20-12:00:00 contingencia',
        '12:00:00-12:30:00 gravado C',
        '12:30:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31:20'), inicioNoAr: h('10:00'), desfecho: 'encerrada' });
    });

    it('com 30 s, roda o seguinte: o em seguida entra no fim do vídeo da vez', () => {
      const l = quedaSemVolta([video('10:30:20', '10:30:50', '10:30:21'), NO_ENCERRAMENTO]);
      expect(faixas(l.segmentos).slice(1, 4)).toEqual([
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:20 contingencia L',
        '10:31:20-11:01:20 gravado B',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31:20'), desfecho: 'encerrada' });
    });

    it('fato anotado depois da saída não muda o passado', () => {
      const l = quedaSemVolta([NO_ENCERRAMENTO, video('10:31:20', '10:31:50', '10:31:30')]);
      expect(faixas(l.segmentos)).toEqual(faixas(quedaSemVolta([NO_ENCERRAMENTO]).segmentos));
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31:20'), inicioNoAr: h('10:00'), desfecho: 'encerrada' });
    });

    it('último item: a Rede Minas espera o vídeo', () => {
      const l = linhaDoTempo(grade([L]), [...QUEDA, NO_ENCERRAMENTO], T0);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:20 contingencia L',
        '10:31:20-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31:20'), desfecho: 'encerrada' });
    });

    it('a espera não passa do próximo fixo', () => {
      const l = linhaDoTempo(
        grade([L, gravado('B', 30), gravado('C', 30, '10:31:10')]),
        [...QUEDA, NO_ENCERRAMENTO],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:10 contingencia L',
        '10:31:10-11:01:10 gravado C',
        '11:01:10-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31:10'), desfecho: 'encerrada' });
      expect(l.janelas[1]).toMatchObject({ itemId: 'B', desfecho: 'pulado' });
    });

    it('volta depois dos 60 s, durante a espera: não traz a live', () => {
      const l = linhaDoTempo(
        grade([L, gravado('B', 30)]),
        [...QUEDA, sinal('SRT-1', true, '10:31:05'), NO_ENCERRAMENTO],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:20 contingencia L',
        '10:31:20-11:01:20 gravado B',
        '11:01:20-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31:20'), desfecho: 'encerrada' });
    });
  });

  describe('a live que chega com a contingência no ar', () => {
    it('entra no fim do vídeo', () => {
      const l = linhaDoTempo(grade([L]), [sinal('SRT-1', true, '10:01'), video('10:00:40', '10:01:10', '10:00:41')], T0);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:01:10 contingencia L',
        '10:01:10-11:00:00 live L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:01:10'), desfecho: 'limite' });
    });

    it('ausente antes do fim do vídeo: segue esperando', () => {
      const l = linhaDoTempo(
        grade([L]),
        [
          sinal('SRT-1', true, '10:01'),
          sinal('SRT-1', false, '10:01:05'),
          sinal('SRT-1', true, '10:02'),
          video('10:00:40', '10:01:10', '10:00:41'),
          video('10:01:50', '10:02:30', '10:01:51'),
        ],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:02:30 contingencia L',
        '10:02:30-11:00:00 live L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:02:30'), desfecho: 'limite' });
    });

    it('fade da live: antecipa 300 ms e o fade', () => {
      const fade = { tipo: 'fade', duracaoMs: 1_000 } as const;
      const l = linhaDoTempo(
        grade([live('L', 'SRT-1', '10:00', '11:00', { transicao: fade })]),
        [sinal('SRT-1', true, '10:01'), video('10:00:40', '10:01:10', '10:00:41')],
        TEMPOS_PADRAO,
      );
      const entrada = h('10:01:10') - 1_300;
      expect(l.segmentos.slice(1, 3)).toEqual([
        { inicio: h('10:00'), fim: entrada, fonte: { tipo: 'contingencia' }, itemId: 'L', entrada: { tipo: 'corte' } },
        { inicio: entrada, fim: h('11:00'), fonte: { tipo: 'live', itemId: 'L', input: 'SRT-1' }, itemId: 'L', entrada: fade },
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: entrada, desfecho: 'limite' });
    });

    it('a reserva e a live no mesmo fim de vídeo: a live ganha', () => {
      const l = linhaDoTempo(
        grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]),
        [sinal('SRT-1', true, '10:04:55'), video('10:04:40', '10:05:20', '10:04:41')],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:05:20 contingencia L',
        '10:05:20-11:00:00 live L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.segmentos.some((s) => s.fonte.tipo === 'reserva')).toBe(false);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:05:20'), desfecho: 'limite' });
    });
  });

  describe('a live que volta da queda', () => {
    it('volta no fim do vídeo, com corte', () => {
      const l = linhaDoTempo(
        grade([L]),
        [...QUEDA, sinal('SRT-1', true, '10:30:40'), video('10:30:20', '10:30:50', '10:30:21')],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:30:50 contingencia L',
        '10:30:50-11:00:00 live L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.segmentos[3].entrada).toEqual({ tipo: 'corte' });
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: h('10:00'), desfecho: 'limite' });
    });

    it('volta antes dos 60 s e o vídeo acaba depois deles: a live volta', () => {
      const l = linhaDoTempo(
        grade([L, gravado('B', 30)]),
        [...QUEDA, sinal('SRT-1', true, '10:30:55'), video('10:30:40', '10:31:10', '10:30:41')],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:10 contingencia L',
        '10:31:10-11:00:00 live L',
        '11:00:00-11:30:00 gravado B',
        '11:30:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('11:00'), inicioNoAr: h('10:00'), desfecho: 'limite' });
    });

    it('volta e cai antes do fim do vídeo: a mesma queda', () => {
      const l = linhaDoTempo(
        grade([L, gravado('B', 30)]),
        [
          ...QUEDA,
          sinal('SRT-1', true, '10:30:40'),
          sinal('SRT-1', false, '10:30:45'),
          video('10:30:20', '10:31:10', '10:30:21'),
        ],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:30:15 live L',
        '10:30:15-10:31:10 contingencia L',
        '10:31:10-11:01:10 gravado B',
        '11:01:10-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('10:31:10'), inicioNoAr: h('10:00'), desfecho: 'encerrada' });
    });
  });

  describe('a reserva', () => {
    it('entra no fim do vídeo depois da paciência', () => {
      const l = linhaDoTempo(
        grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]),
        [video('10:04:50', '10:05:20', '10:04:51')],
        T0,
      );
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-10:05:20 contingencia L',
        '10:05:20-10:45:20 reserva L',
        '10:45:20-11:00:00 contingencia L',
        '11:00:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('11:00'), inicioNoAr: null, desfecho: 'reserva' });
    });

    it('pisco depois da paciência: a reserva entra direto, sem esperar vídeo (a contingência não estava no ar)', () => {
      // O teste "pisco logo depois da paciência deixa a reserva entrar", com um vídeo sabido só depois da entrada da
      // live (10:04:58): a reserva entra 10:05:19, quando a imagem parada sai, e não no fim do vídeo (10:05:40).
      const fade = { tipo: 'fade', duracaoMs: 1000 } as const;
      const l = linhaDoTempo(
        grade([live('L', 'SRT-1', '10:00', '11:00', { transicao: fade, reserva: reserva('R', 40) })]),
        [sinal('SRT-1', true, '10:04:58'), sinal('SRT-1', false, '10:05:04'), video('10:04:30', '10:05:40', '10:05:00')],
        T0,
      );
      expect(faixas(l.segmentos).slice(1, 5)).toEqual([
        '10:00:00-10:04:58 contingencia L',
        '10:04:58-10:05:19 live L',
        '10:05:19-10:45:19 reserva L',
        '10:45:19-11:00:00 contingencia L',
      ]);
      expect(l.janelas[0]).toMatchObject({ inicioNoAr: null, desfecho: 'reserva' });
    });
  });

  describe('o limite da live com a contingência no ar', () => {
    const NO_LIMITE = video('10:59:40', '11:00:20', '10:59:41');

    it('o próximo é em seguida: espera o fim do vídeo', () => {
      const l = linhaDoTempo(grade([L, gravado('B', 30)]), [NO_LIMITE], T0);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-11:00:20 contingencia L',
        '11:00:20-11:30:20 gravado B',
        '11:30:20-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('11:00:20'), inicioNoAr: null, desfecho: 'semSinal' });
    });

    it('o próximo é FIXO: corta na hora', () => {
      const l = linhaDoTempo(grade([L, gravado('C', 30, '11:00')]), [NO_LIMITE], T0);
      expect(faixas(l.segmentos)).toEqual([
        '…-10:00:00 redeMinas',
        '10:00:00-11:00:00 contingencia L',
        '11:00:00-11:30:00 gravado C',
        '11:30:00-… redeMinas',
      ]);
      expect(l.janelas[0]).toMatchObject({ fim: h('11:00'), inicioNoAr: null, desfecho: 'semSinal' });
    });
  });
});

describe('item Rede Minas', () => {
  /** Cada segmento como `[início, fim, fonte, itemId]`, com as horas de `hms`. */
  const lidos = (segmentos: Segmento[]) =>
    segmentos.map((s) => [hms(s.inicio), hms(s.fim), s.fonte.tipo, s.itemId]);
  const G = () => grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]);

  it('fixo: a sobra antes é contingência e a Rede Minas vai até o próximo fixo', () => {
    const l = linhaDoTempo(G(), [], T);
    expect(lidos(l.segmentos)).toEqual([
      ['…', '08:00:00', 'redeMinas', null],
      ['08:00:00', '08:50:00', 'gravado', 'A'],
      ['08:50:00', '09:00:00', 'contingencia', null],
      ['09:00:00', '14:00:00', 'redeMinas', 'R'],
      ['14:00:00', '14:30:00', 'gravado', 'B'],
      ['14:30:00', '…', 'redeMinas', null],
    ]);
    expect(l.janelas[1]).toEqual({ itemId: 'R', inicio: h('09:00'), fim: h('14:00'), inicioNoAr: h('09:00'), desfecho: 'ok' });
  });

  it('em seguida: entra quando o anterior acaba, sem contingência', () => {
    const l = linhaDoTempo(grade([gravado('A', 50, '08:00'), rede('R'), gravado('B', 30, '14:00')]), [], T);
    expect(l.janelas[1]).toEqual({ itemId: 'R', inicio: h('08:50'), fim: h('14:00'), inicioNoAr: h('08:50'), desfecho: 'ok' });
    expect(l.segmentos.map((seg) => seg.fonte.tipo)).not.toContain('contingencia');
  });

  it('entra com a transição do item', () => {
    const fade = { tipo: 'fade', duracaoMs: 1_000 } as const;
    const l = linhaDoTempo(grade([gravado('A', 50, '08:00'), rede('R', '09:00', { transicao: fade }), gravado('B', 30, '14:00')]), [], T);
    expect(l.segmentos.find((seg) => seg.itemId === 'R')?.entrada).toEqual(fade);
  });

  it('último item: a grade acaba no início dele', () => {
    const l = linhaDoTempo(grade([gravado('A', 50, '08:00'), rede('R', '09:00')]), [], T);
    expect(lidos(l.segmentos)).toEqual([
      ['…', '08:00:00', 'redeMinas', null],
      ['08:00:00', '08:50:00', 'gravado', 'A'],
      ['08:50:00', '09:00:00', 'contingencia', null],
      ['09:00:00', '…', 'redeMinas', null],
    ]);
    expect(l.janelas[1]).toEqual({ itemId: 'R', inicio: h('09:00'), fim: h('09:00'), inicioNoAr: h('09:00'), desfecho: 'ok' });
  });

  it('em seguida de uma live sem sinal: entra no fim do vídeo da contingência', () => {
    const g = grade([live('L', 'SRT1', '10:00', '10:30'), rede('R'), gravado('B', 30, '14:00')]);
    const l = linhaDoTempo(g, [video('10:29:50', '10:30:20', '10:29:51')], T);
    expect(l.janelas[1].inicio).toBe(h('10:30:20') - T.antecipacaoSaidaMs);
  });

  it('fixo: corta o programa que passa da hora', () => {
    const l = linhaDoTempo(grade([gravado('A', 70, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]), [], T);
    expect(l.janelas[0]).toMatchObject({ itemId: 'A', fim: h('09:00'), desfecho: 'cortadoPorFixo' });
    expect(l.janelas[1].inicio).toBe(h('09:00'));
  });

  it('pulado: não cabe antes do próximo fixo', () => {
    const l = linhaDoTempo(grade([gravado('A', 70, '08:00'), rede('R'), gravado('B', 30, '09:00')]), [], T);
    expect(l.janelas[1].desfecho).toBe('pulado');
  });
});
