import { planoNominal } from './conflitos';
import { linhaDoTempo } from './linha-do-tempo';
import { registro, registroDeGcs } from './registro';
import { Fato, GradeDoDia, TEMPOS_PADRAO } from './tipos';
import { falha, gravado, grade, live, programaG, reserva, sinal } from './testes/fabricas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;

/** O registro e o registro de GCs da grade com os fatos dados, como o Motor os monta. */
function montar(g: GradeDoDia, fatos: Fato[] = []) {
  return { g, linha: linhaDoTempo(g, fatos, T), nominal: planoNominal(g, T) };
}

describe('registro', () => {
  it('linha do registro traz inicioNoAr da live', () => {
    const { g, linha, nominal } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), [sinal('SRT-1', true, '10:02')]);
    expect(registro(g, linha, nominal, h('11:00'))[0]).toMatchObject({
      itemId: 'L',
      previstoInicio: h('10:00'),
      realInicio: h('10:00'),
      inicioNoAr: h('10:02'),
      desfecho: 'limite',
    });
  });

  it('inicioNoAr é null no item que não foi ao ar', () => {
    const { g, linha, nominal } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    expect(registro(g, linha, nominal, h('11:00'))[0]).toMatchObject({ inicioNoAr: null, desfecho: 'semSinal' });
  });

  it('linha de outra grade: erro', () => {
    const g = grade([gravado('A', 30, '10:00'), gravado('B', 30)]);
    const { linha, nominal } = montar(g);
    const outra = montar(grade([gravado('A', 30, '10:00')]));
    const outrosIds = montar(grade([gravado('A', 30, '10:00'), gravado('X', 30)]));

    // Menos janelas que itens, e a mesma contagem com outro id no mesmo índice: tanto a linha quanto o nominal.
    expect(() => registro(g, outra.linha, nominal, h('12:00'))).toThrow('linha de outra grade');
    expect(() => registro(g, linha, outra.nominal, h('12:00'))).toThrow('linha de outra grade');
    expect(() => registro(g, outrosIds.linha, nominal, h('12:00'))).toThrow('linha de outra grade');
    expect(() => registro(g, linha, outrosIds.nominal, h('12:00'))).toThrow('linha de outra grade');
    expect(() => registroDeGcs(g, outra.linha, nominal, h('12:00'))).toThrow('linha de outra grade');
    expect(() => registroDeGcs(g, linha, outrosIds.nominal, h('12:00'))).toThrow('linha de outra grade');
    expect(registro(g, linha, nominal, h('12:00'))).toHaveLength(2);
  });
});

describe('registroDeGcs', () => {
  it('GC de gravado: previsto e real', () => {
    const { g, linha, nominal } = montar(grade([programaG()]));
    expect(registroDeGcs(g, linha, nominal, h('12:45'))).toEqual([
      {
        itemId: 'G',
        gcPadraoId: 'gc1',
        previstoInicio: h('12:00:05'),
        realInicio: h('12:00:05'),
        realFim: h('12:00:13'),
      },
      {
        itemId: 'G',
        gcPadraoId: 'gc2',
        previstoInicio: h('12:43:00'),
        realInicio: h('12:43:00'),
        realFim: h('12:43:10'),
      },
    ]);
  });

  it('só entram os itens cuja janela terminou até agora', () => {
    const { g, linha, nominal } = montar(grade([programaG()]));
    expect(registroDeGcs(g, linha, nominal, h('12:44:59'))).toEqual([]);
    expect(registroDeGcs(g, linha, nominal, h('12:45'))).toHaveLength(2);
  });

  it('GC cortado pela janela: o real termina com ela, e o que ficou de fora é null', () => {
    // G falha 12:00:10: gc1 (12:00:05 a 12:00:13) fica até 12:00:10; gc2 (12:43) nem chega a entrar, e o previsto não muda.
    const { g, linha, nominal } = montar(grade([programaG()]), [falha('G', 'item', '12:00:10')]);
    expect(registroDeGcs(g, linha, nominal, h('12:45'))).toEqual([
      {
        itemId: 'G',
        gcPadraoId: 'gc1',
        previstoInicio: h('12:00:05'),
        realInicio: h('12:00:05'),
        realFim: h('12:00:10'),
      },
      { itemId: 'G', gcPadraoId: 'gc2', previstoInicio: h('12:43:00'), realInicio: null, realFim: null },
    ]);
  });

  it('GC de item que foi para a reserva: real null', () => {
    const l = live('L', 'SRT-1', '10:00', '11:00', {
      reserva: reserva('R', 10),
      gcs: [{ gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5_000, duracaoMs: 8_000 }],
    });
    const { g, linha, nominal } = montar(grade([l]));
    expect(linha.janelas[0]).toMatchObject({ desfecho: 'reserva', inicioNoAr: null });
    expect(registroDeGcs(g, linha, nominal, h('11:00'))).toEqual([
      { itemId: 'L', gcPadraoId: 'gc1', previstoInicio: h('10:00:05'), realInicio: null, realFim: null },
    ]);
  });

  it('GC da live conta da entrada real; o do fim conta do limite', () => {
    const l = live('L', 'SRT-1', '10:00', '11:00', {
      gcs: [
        { gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5_000, duracaoMs: 8_000 },
        { gcPadraoId: 'gc2', referencia: 'fim', deslocamentoMs: 60_000, duracaoMs: 10_000 },
      ],
    });
    const { g, linha, nominal } = montar(grade([l]), [sinal('SRT-1', true, '10:02')]);
    expect(registroDeGcs(g, linha, nominal, h('11:00'))).toEqual([
      {
        itemId: 'L',
        gcPadraoId: 'gc1',
        previstoInicio: h('10:00:05'),
        realInicio: h('10:02:05'),
        realFim: h('10:02:13'),
      },
      {
        itemId: 'L',
        gcPadraoId: 'gc2',
        previstoInicio: h('10:59:00'),
        realInicio: h('10:59:00'),
        realFim: h('10:59:10'),
      },
    ]);
  });

  it('GC que cai na contingência da live: o real é só o que a live esteve no ar', () => {
    // A live cai às 10:30 e não volta: a contingência entra às 10:30:15 e a live encerra. O gc de 10:30:10 a 10:30:40 só
    // vale até a contingência entrar.
    const l = live('L', 'SRT-1', '10:00', '11:00', {
      gcs: [{ gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 30 * 60_000 + 10_000, duracaoMs: 30_000 }],
    });
    const { g, linha, nominal } = montar(grade([l]), [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:30')]);
    expect(registroDeGcs(g, linha, nominal, h('11:00'))).toEqual([
      {
        itemId: 'L',
        gcPadraoId: 'gc1',
        previstoInicio: h('10:30:10'),
        realInicio: h('10:30:10'),
        realFim: h('10:30:15'),
      },
    ]);
  });

  it('ordem da grade e das ações, uma linha por ação', () => {
    const a = gravado('A', 30, '10:00', {
      gcs: [
        { gcPadraoId: 'gcB', referencia: 'inicio', deslocamentoMs: 10_000, duracaoMs: 5_000 },
        { gcPadraoId: 'gcA', referencia: 'inicio', deslocamentoMs: 0, duracaoMs: 5_000 },
      ],
    });
    const b = gravado('B', 30, undefined, {
      gcs: [{ gcPadraoId: 'gcA', referencia: 'inicio', deslocamentoMs: 0, duracaoMs: 5_000 }],
    });
    const { g, linha, nominal } = montar(grade([a, b, gravado('C', 30)]));
    expect(registroDeGcs(g, linha, nominal, h('11:30')).map((r) => `${r.itemId}:${r.gcPadraoId}`)).toEqual([
      'A:gcB',
      'A:gcA',
      'B:gcA',
    ]);
  });
});
