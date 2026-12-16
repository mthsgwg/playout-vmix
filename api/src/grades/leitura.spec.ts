import crypto from 'node:crypto';
import { lerCorpoDeGerar, lerCorpoDeItens, lerGravacoes, lerItens } from './leitura';

/** O texto do Error que a leitura lança (o que a API devolve ao operador). */
function erroDe(acao: () => unknown): string {
  try {
    acao();
  } catch (erro) {
    return (erro as Error).message;
  }
  throw new Error('a leitura não lançou nada');
}

const gravado = (extra: object = {}) => ({
  nome: 'Jornal',
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario: '06:00' },
  origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
  ...extra,
});

const live = (extra: object = {}) => ({
  nome: 'Missa',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: '10:00' },
  input: 'SRT-1',
  limite: '11:00',
  ...extra,
});

const rede = (extra: object = {}) => ({
  nome: 'Rede Minas',
  tipo: 'rede',
  inicio: { tipo: 'fixo', horario: '09:00' },
  ...extra,
});

describe('lerItens', () => {
  describe('o que cada tipo de item leva', () => {
    it('gravado: o que falta recebe o padrão (corte, sem gravar, sem GCs) e o horário vira HH:MM:SS', () => {
      const [item] = lerItens([gravado({ id: 'jornal' })], 'itens');
      expect(item).toEqual({
        id: 'jornal',
        nome: 'Jornal',
        tipo: 'gravado',
        inicio: { tipo: 'fixo', horario: '06:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
        origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
      });
    });

    it('live: input, limite e reserva (que pode faltar ou ser null)', () => {
      const reserva = { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' };
      const itens = lerItens(
        [live({ id: 'a' }), live({ id: 'b', reserva }), live({ id: 'c', reserva: null })],
        'itens',
      );
      expect(itens[0]).toEqual({
        id: 'a',
        nome: 'Missa',
        tipo: 'live',
        inicio: { tipo: 'fixo', horario: '10:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
        input: 'SRT-1',
        limite: '11:00:00',
        reserva: null,
      });
      expect(itens.map((i) => (i.tipo === 'live' ? i.reserva : 'x'))).toEqual([null, reserva, null]);
    });

    it('o input da live pode ser o número do input do vMix', () => {
      const [item] = lerItens([live({ input: 3 })], 'itens');
      expect(item.tipo === 'live' && item.input).toBe('3');
    });

    it('item em seguida: só o tipo', () => {
      const [, item] = lerItens([gravado(), gravado({ inicio: { tipo: 'emSeguida' } })], 'itens');
      expect(item.inicio).toEqual({ tipo: 'emSeguida' });
    });

    it('gravar, transição e GCs lidos como vieram', () => {
      const gc = { gcPadraoId: 'gc-1', referencia: 'fim', deslocamentoMs: 0, duracaoMs: 5000 };
      const [item] = lerItens(
        [gravado({ gravar: true, transicao: { tipo: 'fade', duracaoMs: 500 }, gcs: [gc] })],
        'itens',
      );
      expect(item).toMatchObject({ gravar: true, transicao: { tipo: 'fade', duracaoMs: 500 }, gcs: [gc] });
    });

    it('lê o item Rede Minas: só os campos comuns, com o padrão do que falta', () => {
      const [item] = lerItens([rede()], 'itens');
      expect(item).toEqual({
        id: expect.stringMatching(/^[0-9a-f]{8}$/),
        nome: 'Rede Minas',
        tipo: 'rede',
        inicio: { tipo: 'fixo', horario: '09:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
      });
      // Sem chave de arquivo, input ou reserva, nem `undefined`: a grade é comparada com `isDeepStrictEqual`.
      expect(Object.keys(item).sort()).toEqual(['gcs', 'gravar', 'id', 'inicio', 'nome', 'tipo', 'transicao']);
    });

    it('Rede Minas: o que a tela manda (gravar false, gcs [], transição, id e em seguida) é lido como veio', () => {
      const [item] = lerItens(
        [rede({ id: 'r', gravar: false, gcs: [], transicao: { tipo: 'fade', duracaoMs: 500 }, inicio: { tipo: 'emSeguida' } })],
        'itens',
      );
      expect(item).toEqual({
        id: 'r',
        nome: 'Rede Minas',
        tipo: 'rede',
        inicio: { tipo: 'emSeguida' },
        transicao: { tipo: 'fade', duracaoMs: 500 },
        gravar: false,
        gcs: [],
      });
    });

    it('Rede Minas com gravar true: erro no campo gravar', () => {
      expect(erroDe(() => lerItens([rede({ gravar: true })], 'itens'))).toBe(
        'itens[0].gravar: o item Rede Minas não grava (use false ou tire o campo)',
      );
    });

    it('Rede Minas com GC: erro no campo gcs', () => {
      const gc = { gcPadraoId: 'gc-1', referencia: 'fim', deslocamentoMs: 0, duracaoMs: 5000 };
      expect(erroDe(() => lerItens([rede({ gcs: [gc] })], 'itens'))).toBe(
        'itens[0].gcs: o item Rede Minas não tem GCs (use [] ou tire o campo)',
      );
    });

    it('Rede Minas com origem, input, limite, reserva ou cortes: campo desconhecido', () => {
      expect(erroDe(() => lerItens([rede({ origem: { tipo: 'arquivo', caminho: 'x' } })], 'itens'))).toBe(
        'itens[0].origem: campo desconhecido (os aceitos aqui são: id, nome, tipo, inicio, transicao, gravar, gcs, congelado)',
      );
      for (const campo of ['input', 'limite', 'reserva', 'cortes']) {
        expect(erroDe(() => lerItens([rede({ [campo]: 'x' })], 'itens'))).toMatch(
          new RegExp(`^itens\\[0\\]\\.${campo}: campo desconhecido`),
        );
      }
    });

    it('"congelado" (que a tela devolve do que leu) é aceito e ignorado', () => {
      const [item] = lerItens([gravado({ congelado: { tipo: 'gravado', arquivo: { caminho: 'x' } } })], 'itens');
      expect(item).not.toHaveProperty('congelado');
    });

    it('"congelado" do Rede Minas também é aceito e ignorado', () => {
      const [item] = lerItens([rede({ congelado: { tipo: 'rede' } })], 'itens');
      expect(item).not.toHaveProperty('congelado');
    });

    it('a lista vazia é uma lista vazia', () => {
      expect(lerItens([], 'itens')).toEqual([]);
    });
  });

  describe('horários', () => {
    it.each([
      ['06:00', '06:00:00'],
      ['06:00:30', '06:00:30'],
      ['00:00', '00:00:00'],
      ['23:59', '23:59:00'],
      ['23:59:59', '23:59:59'],
      [' 06:05 ', '06:05:00'],
    ])('%s vira %s', (lido, esperado) => {
      const [item] = lerItens([gravado({ inicio: { tipo: 'fixo', horario: lido } })], 'itens');
      expect(item.inicio).toEqual({ tipo: 'fixo', horario: esperado });
    });

    it.each(['24:00', '6:00', '06:60', '06:00:60', '06h', '', '0600', 600])('%j não é horário', (horario) => {
      const mensagem = erroDe(() => lerItens([gravado({ inicio: { tipo: 'fixo', horario } })], 'itens'));
      expect(mensagem).toMatch(/^itens\[0\]\.inicio\.horario: /);
    });

    it('horário que falta diz o caminho', () => {
      expect(erroDe(() => lerItens([gravado({ inicio: { tipo: 'fixo' } })], 'itens'))).toBe(
        'itens[0].inicio.horario: obrigatório',
      );
    });
  });

  describe('o limite da live', () => {
    it('antes do início, ou igual a ele: erro com o caminho', () => {
      const esperado = 'itens[1].limite: o limite precisa ser depois do início (nada passa da meia-noite)';
      expect(erroDe(() => lerItens([gravado(), live({ limite: '09:59' })], 'itens'))).toBe(esperado);
      expect(erroDe(() => lerItens([gravado(), live({ limite: '10:00' })], 'itens'))).toBe(esperado);
      expect(erroDe(() => lerItens([gravado(), live({ limite: '10:00:00' })], 'itens'))).toBe(esperado);
    });

    it('um segundo depois do início serve', () => {
      expect(() => lerItens([live({ limite: '10:00:01' })], 'itens')).not.toThrow();
    });

    it('live em seguida: o limite não é comparado (o início só se sabe no ar)', () => {
      expect(() =>
        lerItens([gravado(), live({ inicio: { tipo: 'emSeguida' }, limite: '00:01' })], 'itens'),
      ).not.toThrow();
    });
  });

  describe('id', () => {
    it('sem id: 8 hexadecimais, um diferente por item', () => {
      const itens = lerItens([gravado(), gravado(), gravado()], 'itens');
      for (const item of itens) expect(item.id).toMatch(/^[0-9a-f]{8}$/);
      expect(new Set(itens.map((i) => i.id)).size).toBe(3);
    });

    it('o id gerado não repete o de outro item da lista, nem o que vem depois dele', () => {
      const sorteio = jest
        .spyOn(crypto, 'randomUUID')
        .mockReturnValueOnce('aaaaaaaa-0000-4000-8000-000000000001')
        .mockReturnValueOnce('aaaaaaaa-0000-4000-8000-000000000002')
        .mockReturnValueOnce('bbbbbbbb-0000-4000-8000-000000000003')
        .mockReturnValueOnce('bbbbbbbb-0000-4000-8000-000000000004')
        .mockReturnValueOnce('cccccccc-0000-4000-8000-000000000005');
      try {
        const itens = lerItens([gravado(), gravado({ id: 'aaaaaaaa' }), gravado()], 'itens');
        // O 1º sorteou aaaaaaaa (do 2º item) duas vezes e ficou com bbbbbbbb; o 3º, bbbbbbbb (já usado) e ficou com cccccccc.
        expect(itens.map((i) => i.id)).toEqual(['bbbbbbbb', 'aaaaaaaa', 'cccccccc']);
      } finally {
        sorteio.mockRestore();
      }
    });

    it('id repetido na lista não é erro de leitura (quem diz é a validação da grade)', () => {
      const itens = lerItens([gravado({ id: 'x' }), gravado({ id: 'x' })], 'itens');
      expect(itens.map((i) => i.id)).toEqual(['x', 'x']);
    });

    it('id vazio ou que não é texto: erro', () => {
      expect(erroDe(() => lerItens([gravado({ id: '  ' })], 'itens'))).toBe('itens[0].id: não pode ficar vazio');
      expect(erroDe(() => lerItens([gravado({ id: 7 })], 'itens'))).toBe('itens[0].id: deve ser um texto entre aspas');
    });
  });

  describe('transição', () => {
    it.each([
      [{ tipo: 'corte' }],
      [{ tipo: 'fade', duracaoMs: 1000 }],
      [{ tipo: 'stinger', numero: 1 }],
      [{ tipo: 'stinger', numero: 4 }],
    ])('%j', (transicao) => {
      expect(lerItens([gravado({ transicao })], 'itens')[0].transicao).toEqual(transicao);
    });

    it.each([
      [
        { tipo: 'fade', duracaoMs: 0 },
        'itens[0].transicao.duracaoMs: deve ser um número inteiro maior que zero, não 0',
      ],
      [
        { tipo: 'fade', duracaoMs: -5 },
        'itens[0].transicao.duracaoMs: deve ser um número inteiro maior que zero, não -5',
      ],
      [
        { tipo: 'fade', duracaoMs: 1.5 },
        'itens[0].transicao.duracaoMs: deve ser um número inteiro maior que zero, não 1.5',
      ],
      [
        { tipo: 'fade', duracaoMs: '500' },
        'itens[0].transicao.duracaoMs: deve ser um número inteiro maior que zero, não "500"',
      ],
      [{ tipo: 'fade' }, 'itens[0].transicao.duracaoMs: obrigatório'],
      [{ tipo: 'stinger', numero: 5 }, 'itens[0].transicao.numero: deve ser 1, 2, 3 ou 4, não 5'],
      [{ tipo: 'stinger', numero: 0 }, 'itens[0].transicao.numero: deve ser 1, 2, 3 ou 4, não 0'],
      [{ tipo: 'stinger' }, 'itens[0].transicao.numero: obrigatório (use 1, 2, 3 ou 4)'],
      [{ tipo: 'dissolve' }, 'itens[0].transicao.tipo: deve ser "corte", "fade" ou "stinger", não "dissolve"'],
      [{}, 'itens[0].transicao.tipo: obrigatório (use "corte", "fade" ou "stinger")'],
      [
        { tipo: 'corte', duracaoMs: 500 },
        'itens[0].transicao.duracaoMs: campo desconhecido (os aceitos aqui são: tipo)',
      ],
      [
        { tipo: 'fade', duracaoMs: 500, numero: 2 },
        'itens[0].transicao.numero: campo desconhecido (os aceitos aqui são: tipo, duracaoMs)',
      ],
      ['corte', 'itens[0].transicao: deve ser um objeto { ... }'],
    ])('%j: %s', (transicao, mensagem) => {
      expect(erroDe(() => lerItens([gravado({ transicao })], 'itens'))).toBe(mensagem);
    });
  });

  describe('GCs', () => {
    const gc = { gcPadraoId: 'gc-1', referencia: 'inicio', deslocamentoMs: 1000, duracaoMs: 5000 };

    it('deslocamento zero serve; duração zero não', () => {
      expect(() => lerItens([gravado({ gcs: [{ ...gc, deslocamentoMs: 0 }] })], 'itens')).not.toThrow();
      expect(erroDe(() => lerItens([gravado({ gcs: [gc, { ...gc, duracaoMs: 0 }] })], 'itens'))).toBe(
        'itens[0].gcs[1].duracaoMs: deve ser um número inteiro maior que zero, não 0',
      );
    });

    it.each([
      [
        { deslocamentoMs: -1 },
        'itens[0].gcs[0].deslocamentoMs: deve ser um número inteiro maior ou igual a zero, não -1',
      ],
      [
        { deslocamentoMs: 0.5 },
        'itens[0].gcs[0].deslocamentoMs: deve ser um número inteiro maior ou igual a zero, não 0.5',
      ],
      [{ duracaoMs: 2.5 }, 'itens[0].gcs[0].duracaoMs: deve ser um número inteiro maior que zero, não 2.5'],
      [{ duracaoMs: undefined }, 'itens[0].gcs[0].duracaoMs: obrigatório'],
      [{ deslocamentoMs: undefined }, 'itens[0].gcs[0].deslocamentoMs: obrigatório'],
      [{ referencia: 'meio' }, 'itens[0].gcs[0].referencia: deve ser "inicio" ou "fim", não "meio"'],
      [{ referencia: undefined }, 'itens[0].gcs[0].referencia: obrigatório (use "inicio" ou "fim")'],
      [{ gcPadraoId: undefined }, 'itens[0].gcs[0].gcPadraoId: obrigatório'],
      [
        { duracao: 5 },
        'itens[0].gcs[0].duracao: campo desconhecido (os aceitos aqui são: gcPadraoId, referencia, deslocamentoMs, duracaoMs)',
      ],
    ])('%j: %s', (troca, mensagem) => {
      expect(erroDe(() => lerItens([gravado({ gcs: [{ ...gc, ...troca }] })], 'itens'))).toBe(mensagem);
    });

    it('"gcs" que não é lista diz o caminho', () => {
      expect(erroDe(() => lerItens([gravado({ gcs: {} })], 'itens'))).toBe('itens[0].gcs: deve ser uma lista [ ... ]');
    });
  });

  describe('origem', () => {
    it.each([
      { tipo: 'arquivo', caminho: 'D:\\a.mp4' },
      { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
    ])('%j', (origem) => {
      expect(lerItens([gravado({ origem })], 'itens')[0]).toMatchObject({ origem });
    });

    it.each([
      [{ tipo: 'url', caminho: 'x' }, 'itens[0].origem.tipo: deve ser "arquivo" ou "pasta", não "url"'],
      [{ caminho: 'x' }, 'itens[0].origem.tipo: obrigatório (use "arquivo" ou "pasta")'],
      [{ tipo: 'pasta' }, 'itens[0].origem.caminho: obrigatório'],
      [{ tipo: 'pasta', caminho: ' ' }, 'itens[0].origem.caminho: não pode ficar vazio'],
      [
        { tipo: 'pasta', caminho: 'x', pasta: 'y' },
        'itens[0].origem.pasta: campo desconhecido (os aceitos aqui são: tipo, caminho)',
      ],
    ])('%j: %s', (origem, mensagem) => {
      expect(erroDe(() => lerItens([gravado({ origem })], 'itens'))).toBe(mensagem);
    });

    it('origem que falta no gravado: erro com o caminho', () => {
      const { origem: _, ...semOrigem } = gravado();
      expect(erroDe(() => lerItens([semOrigem], 'itens'))).toBe('itens[0].origem: obrigatório');
    });

    it('a reserva da live é uma origem, com o caminho dela nos erros', () => {
      expect(erroDe(() => lerItens([live({ reserva: { tipo: 'pasta' } })], 'itens'))).toBe(
        'itens[0].reserva.caminho: obrigatório',
      );
    });
  });

  describe('cortes do gravado', () => {
    const NAO_INTEIRO = 'deve ser um número inteiro maior ou igual a zero, não';

    it('cortes válidos ficam no item', () => {
      const [item, soNoFim] = lerItens(
        [gravado({ cortes: { inicioMs: 10_000, fimMs: 20_000 } }), gravado({ cortes: { inicioMs: 0, fimMs: 5000 } })],
        'itens',
      );
      expect(item).toMatchObject({ tipo: 'gravado', cortes: { inicioMs: 10_000, fimMs: 20_000 } });
      expect(soNoFim).toMatchObject({ cortes: { inicioMs: 0, fimMs: 5000 } });
    });

    it('cortes 0 e 0 somem do item', () => {
      const [zerados, sem] = lerItens([gravado({ cortes: { inicioMs: 0, fimMs: 0 } }), gravado()], 'itens');
      // Sem a chave, nem `undefined`: a grade é comparada com `isDeepStrictEqual`.
      expect(zerados).not.toHaveProperty('cortes');
      expect(sem).not.toHaveProperty('cortes');
      expect(Object.keys(zerados)).toEqual(Object.keys(sem));
    });

    it('cortes com fimMs negativo é erro no campo cortes.fimMs', () => {
      expect(erroDe(() => lerItens([gravado({ cortes: { inicioMs: 0, fimMs: -1 } })], 'itens'))).toBe(
        `itens[0].cortes.fimMs: ${NAO_INTEIRO} -1`,
      );
    });

    it.each([
      [{ fimMs: 0 }, 'itens[0].cortes.inicioMs: obrigatório'],
      [{ inicioMs: 1.5, fimMs: 0 }, `itens[0].cortes.inicioMs: ${NAO_INTEIRO} 1.5`],
      [{ inicioMs: '10', fimMs: 0 }, `itens[0].cortes.inicioMs: ${NAO_INTEIRO} "10"`],
      [{ inicioMs: 0 }, 'itens[0].cortes.fimMs: obrigatório'],
      [
        { inicioMs: 0, fimMs: 0, meioMs: 0 },
        'itens[0].cortes.meioMs: campo desconhecido (os aceitos aqui são: inicioMs, fimMs)',
      ],
      [null, 'itens[0].cortes: deve ser um objeto { ... }'],
      [[0, 0], 'itens[0].cortes: deve ser um objeto { ... }'],
    ])('%j: %s', (cortes, mensagem) => {
      expect(erroDe(() => lerItens([gravado({ cortes })], 'itens'))).toBe(mensagem);
    });

    it('cortes na live é campo desconhecido', () => {
      expect(erroDe(() => lerItens([live({ cortes: { inicioMs: 10_000, fimMs: 0 } })], 'itens'))).toMatch(
        /^itens\[0\]\.cortes: campo desconhecido/,
      );
    });
  });

  describe('erros com o caminho', () => {
    it('o caminho recebido é o prefixo (a PUT da grade do dia usa o mesmo leitor)', () => {
      expect(erroDe(() => lerItens([{}], 'itens'))).toBe(
        'itens[0].tipo: obrigatório (use "gravado", "live" ou "rede")',
      );
      expect(erroDe(() => lerItens([gravado({ nome: undefined })], 'corpo.itens'))).toBe(
        'corpo.itens[0].nome: obrigatório',
      );
    });

    it('itens que não é lista, ou que falta', () => {
      expect(erroDe(() => lerItens({}, 'itens'))).toBe('itens: deve ser uma lista [ ... ]');
      expect(erroDe(() => lerItens('x', 'itens'))).toBe('itens: deve ser uma lista [ ... ]');
      expect(erroDe(() => lerItens(undefined, 'itens'))).toBe('itens: obrigatório');
    });

    it('item que não é objeto', () => {
      expect(erroDe(() => lerItens([gravado(), 'x'], 'itens'))).toBe('itens[1]: deve ser um objeto { ... }');
      expect(erroDe(() => lerItens([null], 'itens'))).toBe('itens[0]: deve ser um objeto { ... }');
    });

    it('nome é obrigatório', () => {
      expect(erroDe(() => lerItens([gravado({ nome: undefined })], 'itens'))).toBe('itens[0].nome: obrigatório');
      expect(erroDe(() => lerItens([gravado({ nome: '' })], 'itens'))).toBe('itens[0].nome: não pode ficar vazio');
    });

    it('tipo desconhecido', () => {
      expect(erroDe(() => lerItens([gravado({ tipo: 'filme' })], 'itens'))).toBe(
        'itens[0].tipo: deve ser "gravado", "live" ou "rede", não "filme"',
      );
    });

    it('início que falta, ou torto', () => {
      expect(erroDe(() => lerItens([gravado({ inicio: undefined })], 'itens'))).toBe('itens[0].inicio: obrigatório');
      expect(erroDe(() => lerItens([gravado({ inicio: '06:00' })], 'itens'))).toBe(
        'itens[0].inicio: deve ser um objeto { ... }',
      );
      expect(erroDe(() => lerItens([gravado({ inicio: { tipo: 'depois' } })], 'itens'))).toBe(
        'itens[0].inicio.tipo: deve ser "fixo" ou "emSeguida", não "depois"',
      );
      expect(erroDe(() => lerItens([gravado({ inicio: { tipo: 'emSeguida', horario: '06:00' } })], 'itens'))).toBe(
        'itens[0].inicio.horario: campo desconhecido (os aceitos aqui são: tipo)',
      );
    });

    it('gravar que não é true/false', () => {
      expect(erroDe(() => lerItens([gravado({ gravar: 'sim' })], 'itens'))).toBe(
        'itens[0].gravar: deve ser true ou false, não "sim"',
      );
    });

    it('campo desconhecido, com o que o item aceita', () => {
      expect(erroDe(() => lerItens([gravado({ trasicao: { tipo: 'corte' } })], 'itens'))).toBe(
        'itens[0].trasicao: campo desconhecido (os aceitos aqui são: id, nome, tipo, inicio, transicao, gravar, gcs, congelado, origem, cortes)',
      );
    });

    it('campo que é do outro tipo de item é desconhecido', () => {
      expect(erroDe(() => lerItens([gravado({ limite: '11:00' })], 'itens'))).toMatch(
        /^itens\[0\]\.limite: campo desconhecido/,
      );
      expect(erroDe(() => lerItens([live({ origem: { tipo: 'arquivo', caminho: 'x' } })], 'itens'))).toMatch(
        /^itens\[0\]\.origem: campo desconhecido/,
      );
    });

    it('input e limite da live são obrigatórios', () => {
      expect(erroDe(() => lerItens([live({ input: undefined })], 'itens'))).toBe('itens[0].input: obrigatório');
      expect(erroDe(() => lerItens([live({ limite: undefined })], 'itens'))).toBe('itens[0].limite: obrigatório');
    });

    it('o primeiro erro, na ordem da lista, é o dito', () => {
      expect(erroDe(() => lerItens([gravado({ nome: undefined }), gravado({ origem: undefined })], 'itens'))).toBe(
        'itens[0].nome: obrigatório',
      );
    });
  });
});

describe('lerGravacoes', () => {
  it('sem gravações: lista vazia', () => {
    expect(lerGravacoes(undefined, 'gravacoes')).toEqual([]);
    expect(lerGravacoes([], 'gravacoes')).toEqual([]);
  });

  it('lê horário (HH:MM vira HH:MM:SS) e comando', () => {
    expect(
      lerGravacoes(
        [
          { horario: '06:00', comando: 'iniciar' },
          { horario: '09:30:15', comando: 'parar' },
        ],
        'gravacoes',
      ),
    ).toEqual([
      { horario: '06:00:00', comando: 'iniciar' },
      { horario: '09:30:15', comando: 'parar' },
    ]);
  });

  it.each([
    [{ horario: '25:00', comando: 'iniciar' }, /^gravacoes\[1\]\.horario: horário inválido "25:00"/],
    [{ horario: '06:00', comando: 'pausar' }, /^gravacoes\[1\]\.comando: deve ser "iniciar" ou "parar", não "pausar"$/],
    [{ horario: '06:00' }, /^gravacoes\[1\]\.comando: obrigatório \(use "iniciar" ou "parar"\)$/],
    [{ comando: 'parar' }, /^gravacoes\[1\]\.horario: obrigatório$/],
    [{ horario: '06:00', comando: 'parar', item: 'x' }, /^gravacoes\[1\]\.item: campo desconhecido/],
    ['06:00', /^gravacoes\[1\]: deve ser um objeto/],
  ])('%j', (gravacao, mensagem) => {
    expect(erroDe(() => lerGravacoes([{ horario: '05:00', comando: 'iniciar' }, gravacao], 'gravacoes'))).toMatch(
      mensagem,
    );
  });

  it('o que não é lista diz o caminho', () => {
    expect(erroDe(() => lerGravacoes({}, 'gravacoes'))).toBe('gravacoes: deve ser uma lista [ ... ]');
    expect(erroDe(() => lerGravacoes(null, 'gravacoes'))).toBe('gravacoes: deve ser uma lista [ ... ]');
  });
});

describe('lerCorpoDeItens', () => {
  it('itens e gravações (que podem faltar)', () => {
    expect(lerCorpoDeItens({ itens: [gravado({ id: 'a' })] })).toMatchObject({ itens: [{ id: 'a' }], gravacoes: [] });
    expect(lerCorpoDeItens({ itens: [], gravacoes: [{ horario: '07:00', comando: 'iniciar' }] })).toEqual({
      itens: [],
      gravacoes: [{ horario: '07:00:00', comando: 'iniciar' }],
    });
  });

  it.each([undefined, null, [], 'texto', 7])('corpo %j: erro no itens', (corpo) => {
    expect(erroDe(() => lerCorpoDeItens(corpo))).toBe(
      'itens: obrigatório (o corpo precisa ser um objeto { "itens": [ ... ] })',
    );
  });

  it('sem itens: erro no itens; campo desconhecido no corpo: erro com o nome', () => {
    expect(erroDe(() => lerCorpoDeItens({}))).toBe('itens: obrigatório');
    expect(erroDe(() => lerCorpoDeItens({ itens: [], dia: 6 }))).toBe(
      'dia: campo desconhecido (os aceitos aqui são: itens, gravacoes, versao)',
    );
  });

  it('versao: número, null ou ausente; texto é erro com o caminho', () => {
    expect(lerCorpoDeItens({ itens: [], versao: 1_765_378_800_000 }).versao).toBe(1_765_378_800_000);
    expect(lerCorpoDeItens({ itens: [], versao: 0 }).versao).toBe(0);
    expect(lerCorpoDeItens({ itens: [], versao: null }).versao).toBeNull();
    expect(lerCorpoDeItens({ itens: [] }).versao).toBeUndefined();
    for (const [versao, escrito] of [
      ['77', '"77"'],
      [1.5, '1.5'],
      [true, 'true'],
      [{}, 'um objeto'],
    ] as const) {
      expect(erroDe(() => lerCorpoDeItens({ itens: [], versao }))).toBe(
        `versao: deve ser um número inteiro ou null, não ${escrito}`,
      );
    }
  });

  it('erro de item leva o caminho completo', () => {
    expect(erroDe(() => lerCorpoDeItens({ itens: [gravado(), gravado({ nome: '' })] }))).toBe(
      'itens[1].nome: não pode ficar vazio',
    );
    expect(erroDe(() => lerCorpoDeItens({ itens: [], gravacoes: [{}] }))).toBe('gravacoes[0].horario: obrigatório');
  });
});

describe('lerCorpoDeGerar', () => {
  it('sem corpo, ou sem substituir, não substitui', () => {
    expect(lerCorpoDeGerar(undefined)).toEqual({ substituir: false });
    expect(lerCorpoDeGerar({})).toEqual({ substituir: false });
  });

  it('substituir true ou false', () => {
    expect(lerCorpoDeGerar({ substituir: true })).toEqual({ substituir: true });
    expect(lerCorpoDeGerar({ substituir: false })).toEqual({ substituir: false });
  });

  it('substituir que não é booleano, campo desconhecido e corpo que não é objeto: erro com o caminho', () => {
    expect(erroDe(() => lerCorpoDeGerar({ substituir: 'true' }))).toBe(
      'substituir: deve ser true ou false, não "true"',
    );
    expect(erroDe(() => lerCorpoDeGerar({ substituir: null }))).toBe('substituir: deve ser true ou false, não null');
    expect(erroDe(() => lerCorpoDeGerar({ trocar: true }))).toBe(
      'trocar: campo desconhecido (os aceitos aqui são: substituir)',
    );
    expect(erroDe(() => lerCorpoDeGerar([]))).toMatch(/^substituir: o corpo precisa ser um objeto/);
    expect(erroDe(() => lerCorpoDeGerar('sim'))).toMatch(/^substituir: o corpo precisa ser um objeto/);
  });
});
