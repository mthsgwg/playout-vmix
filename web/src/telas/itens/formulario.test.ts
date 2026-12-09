import { describe, expect, it } from 'vitest';
import type { ItemModelo } from '@/api/tipos';
import { doItem, novoGc, paraItem, segundosParaMs, type ItemFormulario } from './formulario';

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
