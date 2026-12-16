import { describe, expect, it } from 'vitest';
import type { ItemModelo } from '@/api/tipos';
import { doItem, inicioPadraoDoNovo, lerCorte, novoGc, paraItem, segundosParaMs, type ItemFormulario } from './formulario';

describe('doItem e paraItem', () => {
  it('ida e volta de um item com GC e fade', () => {
    const item: ItemModelo = {
      id: 'a',
      nome: 'Missa',
      tipo: 'gravado',
      inicio: { tipo: 'fixo', horario: '10:00:00' },
      transicao: { tipo: 'fade', duracaoMs: 1500 },
      gravar: true,
      origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
      gcs: [{ gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }],
    };
    expect(paraItem(doItem(item))).toEqual(item);
  });

  it('ida e volta de uma live em seguida, com stinger, reserva e GC antes do fim', () => {
    const item: ItemModelo = {
      id: 'b',
      nome: 'Culto',
      tipo: 'live',
      inicio: { tipo: 'emSeguida' },
      transicao: { tipo: 'stinger', numero: 3 },
      gravar: false,
      input: 'SRT-1',
      limite: '12:30:00',
      reserva: { tipo: 'arquivo', caminho: 'E:\\Reservas\\culto.mp4' },
      gcs: [{ gcPadraoId: 'gc2', referencia: 'fim', deslocamentoMs: 90_000, duracaoMs: 10_000 }],
    };
    expect(paraItem(doItem(item))).toEqual(item);
  });

  it('ida e volta de uma live sem reserva, com corte', () => {
    const item: ItemModelo = {
      id: 'c',
      nome: 'Jogo',
      tipo: 'live',
      inicio: { tipo: 'fixo', horario: '16:00:00' },
      transicao: { tipo: 'corte' },
      gravar: true,
      input: 'SRT-2',
      limite: '18:00:00',
      reserva: null,
      gcs: [],
    };
    expect(paraItem(doItem(item))).toEqual(item);
  });

  it('Rede Minas: do item ao form e de volta', () => {
    const R: ItemModelo = {
      id: 'r1',
      nome: 'Rede Minas',
      tipo: 'rede',
      inicio: { tipo: 'fixo', horario: '09:00:00' },
      transicao: { tipo: 'corte' },
      gravar: false,
      gcs: [],
    };
    expect(paraItem(doItem(R))).toEqual(R);
  });

  it('Rede Minas: não leva gravar nem GCs, mesmo com o que ficou no form', () => {
    const f: ItemFormulario = {
      ...doItem(null),
      id: 'r2',
      nome: ' Rede Minas ',
      tipo: 'rede',
      inicio: 'emSeguida',
      gravar: true,
      origem: { tipo: 'arquivo', caminho: 'D:\\P\\missa.mp4' },
      input: 'SRT-1',
      limite: '12:00',
      gcs: [{ chave: 'k', gcPadraoId: 'gc1', referencia: 'inicio', deslocamento: '00:00:05', duracao: '8' }],
    };
    expect(paraItem(f)).toEqual({
      id: 'r2',
      nome: 'Rede Minas',
      tipo: 'rede',
      inicio: { tipo: 'emSeguida' },
      transicao: { tipo: 'corte' },
      gravar: false,
      gcs: [],
    });
  });

  it('item novo com início padrão "fixo" (o primeiro do dia): horário fixo, ainda sem horário; o item que existe não muda', () => {
    expect(doItem(null, 'fixo')).toEqual({ ...doItem(null), inicio: 'fixo', horario: '' });
    expect(doItem(null, 'emSeguida').inicio).toBe('emSeguida');
    const emSeguida: ItemModelo = {
      id: 'n',
      nome: 'Novela',
      tipo: 'gravado',
      inicio: { tipo: 'emSeguida' },
      transicao: { tipo: 'corte' },
      gravar: false,
      origem: { tipo: 'arquivo', caminho: 'D:\\P\\novela.mp4' },
      gcs: [],
    };
    expect(doItem(emSeguida, 'fixo').inicio).toBe('emSeguida');
  });

  it('item novo: gravado, em seguida, corte, pasta vazia, sem GC', () => {
    expect(doItem(null)).toEqual({
      id: null,
      nome: '',
      tipo: 'gravado',
      inicio: 'emSeguida',
      horario: '',
      transicao: 'corte',
      fade: '1',
      stinger: 1,
      origem: { tipo: 'pasta', caminho: '' },
      pularInicio: '',
      cortarFim: '',
      input: '',
      limite: '',
      reserva: null,
      gravar: false,
      gcs: [],
    });
  });

  it('o form mostra horários como vieram, fade e GC em segundos, deslocamento em HH:MM:SS', () => {
    const f = doItem({
      id: 'a',
      nome: 'Missa',
      tipo: 'gravado',
      inicio: { tipo: 'fixo', horario: '10:00:00' },
      transicao: { tipo: 'fade', duracaoMs: 1500 },
      gravar: false,
      origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
      gcs: [{ gcPadraoId: 'gc1', referencia: 'fim', deslocamentoMs: 3_725_000, duracaoMs: 8000 }],
    });
    expect(f).toMatchObject({ horario: '10:00:00', transicao: 'fade', fade: '1.5' });
    expect(f.gcs).toEqual([
      { chave: expect.any(String), gcPadraoId: 'gc1', referencia: 'fim', deslocamento: '01:02:05', duracao: '8' },
    ]);
  });

  it('item novo ganha um id novo; o texto digitado vira horário HH:MM:SS, fade e GC em ms', () => {
    const f: ItemFormulario = {
      ...doItem(null),
      nome: '  Missa ',
      inicio: 'fixo',
      horario: '9:05',
      transicao: 'fade',
      fade: '1,5',
      origem: { tipo: 'arquivo', caminho: ' D:\\P\\missa.mp4 ' },
      gcs: [{ chave: 'k', gcPadraoId: 'gc1', referencia: 'fim', deslocamento: '00:01:30', duracao: '8' }],
    };
    const item = paraItem(f);
    expect(item.id).toMatch(/^[0-9a-f]{12}$/);
    expect(item).toEqual({
      id: item.id,
      nome: 'Missa',
      tipo: 'gravado',
      inicio: { tipo: 'fixo', horario: '09:05:00' },
      transicao: { tipo: 'fade', duracaoMs: 1500 },
      gravar: false,
      origem: { tipo: 'arquivo', caminho: 'D:\\P\\missa.mp4' },
      gcs: [{ gcPadraoId: 'gc1', referencia: 'fim', deslocamentoMs: 90_000, duracaoMs: 8000 }],
    });
    expect(paraItem(f).id).not.toBe(item.id);
  });

  it('a live leva só os campos dela: o caminho do gravado que ficou no form não vai', () => {
    const f: ItemFormulario = {
      ...doItem(null),
      id: 'x',
      nome: 'Culto',
      tipo: 'live',
      inicio: 'fixo',
      horario: '10:00',
      origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
      input: ' SRT-1 ',
      limite: '11:30',
      reserva: { tipo: 'pasta', caminho: 'E:\\Reservas' },
    };
    expect(paraItem(f)).toEqual({
      id: 'x',
      nome: 'Culto',
      tipo: 'live',
      inicio: { tipo: 'fixo', horario: '10:00:00' },
      transicao: { tipo: 'corte' },
      gravar: false,
      input: 'SRT-1',
      limite: '11:30:00',
      reserva: { tipo: 'pasta', caminho: 'E:\\Reservas' },
      gcs: [],
    });
  });

  it('o gravado leva só os campos dele: input, limite e reserva que ficaram no form não vão', () => {
    const f: ItemFormulario = {
      ...doItem(null),
      id: 'x',
      nome: 'Missa',
      input: 'SRT-1',
      limite: '11:30',
      reserva: { tipo: 'pasta', caminho: 'E:\\Reservas' },
      transicao: 'stinger',
      stinger: 2,
      fade: 'lixo',
      origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
    };
    expect(paraItem(f)).toEqual({
      id: 'x',
      nome: 'Missa',
      tipo: 'gravado',
      inicio: { tipo: 'emSeguida' },
      transicao: { tipo: 'stinger', numero: 2 },
      gravar: false,
      origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
      gcs: [],
    });
  });

  it('GC novo: depois do início, +00:00:05, por 8 s, sem GC escolhido; cada um com a sua chave', () => {
    const a = novoGc();
    expect(a).toEqual({ chave: expect.any(String), gcPadraoId: '', referencia: 'inicio', deslocamento: '00:00:05', duracao: '8' });
    expect(novoGc().chave).not.toBe(a.chave);
  });
});

describe('cortes do gravado', () => {
  const GRAVADO: ItemModelo = {
    id: 'g',
    nome: 'Missa',
    tipo: 'gravado',
    inicio: { tipo: 'emSeguida' },
    transicao: { tipo: 'corte' },
    gravar: false,
    origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
    gcs: [],
  };

  it('cortes 10 s e 0 viram pularInicio 00:10 e cortarFim vazio, e de volta', () => {
    const item: ItemModelo = { ...GRAVADO, cortes: { inicioMs: 10_000, fimMs: 0 } };
    const f = doItem(item);
    expect(f).toMatchObject({ pularInicio: '00:10', cortarFim: '' });
    expect(paraItem(f)).toEqual(item);
  });

  it('a partir de 1 h o texto vem em hh:mm:ss', () => {
    const item: ItemModelo = { ...GRAVADO, cortes: { inicioMs: 3_723_000, fimMs: 90_000 } };
    const f = doItem(item);
    expect(f).toMatchObject({ pularInicio: '01:02:03', cortarFim: '01:30' });
    expect(paraItem(f)).toEqual(item);
  });

  it('os dois vazios: o item sem cortes (nem a chave)', () => {
    expect(doItem(GRAVADO)).toMatchObject({ pularInicio: '', cortarFim: '' });
    expect(paraItem(doItem(GRAVADO))).not.toHaveProperty('cortes');
    const f: ItemFormulario = { ...doItem(null), nome: 'Missa', origem: GRAVADO.origem, pularInicio: ' ', cortarFim: '' };
    expect(paraItem(f)).not.toHaveProperty('cortes');
    expect(paraItem({ ...f, pularInicio: '00:00', cortarFim: '0:00' })).not.toHaveProperty('cortes');
  });

  it('só o fim: pular vazio vale 0', () => {
    const f: ItemFormulario = { ...doItem(null), nome: 'Missa', origem: GRAVADO.origem, cortarFim: '00:20' };
    expect(paraItem(f)).toMatchObject({ cortes: { inicioMs: 0, fimMs: 20_000 } });
  });

  it('a live não leva cortes, mesmo com o que ficou no form', () => {
    const f: ItemFormulario = {
      ...doItem(null),
      nome: 'Culto',
      tipo: 'live',
      input: 'SRT-1',
      limite: '11:00',
      pularInicio: '00:10',
      cortarFim: '00:20',
    };
    expect(paraItem(f)).not.toHaveProperty('cortes');
  });
});

describe('lerCorte', () => {
  it.each([
    ['', 0],
    ['  ', 0],
    ['00:10', 10_000],
    ['0:10', 10_000],
    [' 29:30 ', 1_770_000],
    ['59:59', 3_599_000],
    ['1:02:03', 3_723_000],
    ['01:02:03', 3_723_000],
    ['10:00:00', 36_000_000],
  ])('"%s" → %i ms', (texto, ms) => expect(lerCorte(texto)).toBe(ms));

  it.each(['61:00', '10:60', '1:60:00', '1:00:60', 'abc', '10', '1:5', '10s', '-0:10', '00:10.5', '1:2:3:4', '100:00:00', '1,5'])(
    '"%s" não é um corte',
    (texto) => expect(lerCorte(texto)).toBeNull(),
  );
});

describe('segundosParaMs', () => {
  it.each([
    ['1', 1000],
    ['1.5', 1500],
    ['1,5', 1500],
    [' 8 ', 8000],
    ['0.25', 250],
  ])('%s s → %i ms', (texto, ms) => expect(segundosParaMs(texto)).toBe(ms));

  it.each(['', ' ', '0', '-1', 'abc', '0.0001', '1s', 'Infinity'])('"%s" não é uma duração', (texto) =>
    expect(segundosParaMs(texto)).toBeNull(),
  );
});

describe('inicioPadraoDoNovo', () => {
  const GRAVADO: Pick<ItemModelo, 'tipo'> = { tipo: 'gravado' };
  const LIVE: Pick<ItemModelo, 'tipo'> = { tipo: 'live' };
  const REDE: Pick<ItemModelo, 'tipo'> = { tipo: 'rede' };

  it('a lista vazia: o primeiro item precisa de horário fixo', () => {
    expect(inicioPadraoDoNovo([])).toBe('fixo');
  });

  it('depois de um gravado ou de uma live: em seguida', () => {
    expect(inicioPadraoDoNovo([GRAVADO])).toBe('emSeguida');
    expect(inicioPadraoDoNovo([GRAVADO, LIVE])).toBe('emSeguida');
  });

  it('depois de uma Rede Minas (o último da lista): fixo, porque a Rede Minas fica no ar até o FIXO seguinte', () => {
    expect(inicioPadraoDoNovo([REDE])).toBe('fixo');
    expect(inicioPadraoDoNovo([GRAVADO, REDE])).toBe('fixo');
  });

  it('uma Rede Minas no meio da lista não conta: o novo entra no fim, depois do último', () => {
    expect(inicioPadraoDoNovo([REDE, GRAVADO])).toBe('emSeguida');
  });
});
