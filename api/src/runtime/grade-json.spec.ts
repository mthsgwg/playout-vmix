import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validarGrade } from '../motor';
import { lerGradeJson } from './grade-json';

/** Instante de um horário de Brasília (−03:00 fixo) em 2026-12-12. */
const em = (hhmmss: string): number => Date.parse(`2026-12-12T${hhmmss}-03:00`);

const chaves: Record<string, string> = { '19': 'key-19', SRT: 'key-srt' };
const resolver = (ref: string): string => chaves[ref] ?? ref;

/** A grade do brief, em JSON. */
function gradeDoBrief(): Record<string, unknown> {
  return {
    data: '2026-12-12',
    itens: [
      {
        id: 'a',
        nome: 'Programa A',
        inicio: '14:00',
        tipo: 'gravado',
        arquivo: 'C:\\videos\\a.mp4',
        duracao: '00:28:30',
        transicao: 'corte',
        gravar: false,
        gcs: [{ gc: 'gc-padrao', de: 'inicio', deslocamento: '00:00:05', duracao: '00:00:08' }],
      },
      {
        id: 'b',
        nome: 'Live',
        inicio: 'emSeguida',
        tipo: 'live',
        input: '19',
        limite: '15:00',
        transicao: 'fade:1000',
        reserva: { arquivo: 'C:\\videos\\r.mp4', duracao: '00:30:00' },
      },
    ],
    gravacoes: [{ horario: '14:00', comando: 'iniciar' }],
  };
}

/** Lê a grade do brief depois de `alterar` mexer no JSON. */
function ler(alterar: (grade: any) => void = () => undefined): ReturnType<typeof lerGradeJson> {
  const grade = gradeDoBrief();
  alterar(grade);
  return lerGradeJson(grade, resolver);
}

describe('lerGradeJson', () => {
  it('converte a grade do brief: horários em −03:00, durações em ms, input resolvido', () => {
    expect(ler()).toEqual({
      data: '2026-12-12',
      itens: [
        {
          id: 'a',
          nome: 'Programa A',
          tipo: 'gravado',
          inicio: { tipo: 'fixo', horario: em('14:00:00') },
          arquivo: { caminho: 'C:\\videos\\a.mp4', duracaoMs: 28 * 60_000 + 30_000 },
          transicao: { tipo: 'corte' },
          gravar: false,
          gcs: [{ gcPadraoId: 'gc-padrao', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }],
        },
        {
          id: 'b',
          nome: 'Live',
          tipo: 'live',
          inicio: { tipo: 'emSeguida' },
          inputSrt: 'key-19',
          limite: em('15:00:00'),
          transicao: { tipo: 'fade', duracaoMs: 1000 },
          gravar: false,
          gcs: [],
          reserva: { caminho: 'C:\\videos\\r.mp4', duracaoMs: 30 * 60_000 },
        },
      ],
      acoesGravacao: [{ horario: em('14:00:00'), comando: 'iniciar' }],
    });
  });

  it('lê o item Rede Minas do ensaio: só id, nome, tipo, inicio e transicao, com o padrão do que falta', () => {
    const grade = lerGradeJson(
      { data: '2026-12-12', itens: [{ id: 'r', tipo: 'rede', inicio: '09:00' }] },
      resolver,
    );
    // toStrictEqual: sem arquivo, input, limite, reserva nem `undefined`.
    expect(grade.itens).toStrictEqual([
      {
        id: 'r',
        nome: 'r',
        tipo: 'rede',
        inicio: { tipo: 'fixo', horario: em('09:00:00') },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
      },
    ]);
  });

  it('Rede Minas do ensaio com nome e transição, entre dois itens fixos: passa na validação do motor', () => {
    const grade = lerGradeJson(
      {
        data: '2026-12-12',
        itens: [
          { id: 'a', tipo: 'gravado', inicio: '08:00', arquivo: 'C:\\videos\\a.mp4', duracao: '00:30:00' },
          { id: 'r', nome: 'Rede Minas', tipo: 'rede', inicio: '09:00', transicao: 'fade:500' },
          { id: 'b', tipo: 'gravado', inicio: '14:00', arquivo: 'C:\\videos\\b.mp4', duracao: '00:30:00' },
        ],
      },
      resolver,
    );
    expect(grade.itens[1]).toStrictEqual({
      id: 'r',
      nome: 'Rede Minas',
      tipo: 'rede',
      inicio: { tipo: 'fixo', horario: em('09:00:00') },
      transicao: { tipo: 'fade', duracaoMs: 500 },
      gravar: false,
      gcs: [],
    });
    expect(validarGrade(grade)).toEqual([]);
  });

  it('a Rede Minas do ensaio não chama o resolverInput', () => {
    const resolverFalho = jest.fn((ref: string) => ref);
    lerGradeJson({ data: '2026-12-12', itens: [{ id: 'r', tipo: 'rede', inicio: '09:00' }] }, resolverFalho);
    expect(resolverFalho).not.toHaveBeenCalled();
  });

  it('a grade do brief passa na validação do motor', () => {
    expect(validarGrade(ler())).toEqual([]);
  });

  it('horários aceitam HH:MM e HH:MM:SS', () => {
    const grade = ler((g) => {
      g.itens[0].inicio = '14:00:07';
      g.itens[1].limite = '15:00:30';
      g.gravacoes[0].horario = '13:59:59';
    });
    expect(grade.itens[0].inicio).toEqual({ tipo: 'fixo', horario: em('14:00:07') });
    expect((grade.itens[1] as { limite: number }).limite).toBe(em('15:00:30'));
    expect(grade.acoesGravacao[0].horario).toBe(em('13:59:59'));
  });

  it('a data decide o dia: o horário vale em −03:00 naquele dia', () => {
    const grade = ler((g) => {
      g.data = '2027-01-02';
      g.itens[0].inicio = '00:00:00';
      g.itens[1].limite = '01:00';
    });
    expect(grade.itens[0].inicio).toEqual({ tipo: 'fixo', horario: Date.parse('2027-01-02T03:00:00Z') });
  });

  it.each([
    ['corte', { tipo: 'corte' }],
    ['fade:1000', { tipo: 'fade', duracaoMs: 1000 }],
    ['fade:250', { tipo: 'fade', duracaoMs: 250 }],
    ['stinger:2', { tipo: 'stinger', numero: 2 }],
    ['stinger:4', { tipo: 'stinger', numero: 4 }],
  ])('transição "%s"', (texto, esperada) => {
    const grade = ler((g) => {
      g.itens[0].transicao = texto;
    });
    expect(grade.itens[0].transicao).toEqual(esperada);
  });

  it('sem transição, gravar, gcs e reserva: corte, não grava, sem GC, sem reserva', () => {
    const grade = ler((g) => {
      for (const campo of ['transicao', 'gravar', 'gcs']) delete g.itens[0][campo];
      for (const campo of ['transicao', 'reserva']) delete g.itens[1][campo];
      delete g.gravacoes;
    });
    expect(grade.itens[0]).toMatchObject({ transicao: { tipo: 'corte' }, gravar: false, gcs: [] });
    expect(grade.itens[1]).toMatchObject({ transicao: { tipo: 'corte' }, reserva: null });
    expect(grade.acoesGravacao).toEqual([]);
  });

  it('reserva null vale como sem reserva; gravar true é lido', () => {
    const grade = ler((g) => {
      g.itens[1].reserva = null;
      g.itens[0].gravar = true;
    });
    expect(grade.itens[1]).toMatchObject({ reserva: null });
    expect(grade.itens[0]).toMatchObject({ gravar: true });
  });

  it('GC com de "fim" e comandos de gravação iniciar e parar', () => {
    const grade = ler((g) => {
      g.itens[0].gcs = [{ gc: 'gc-fim', de: 'fim', deslocamento: '00:02:00', duracao: '00:00:10' }];
      g.gravacoes = [
        { horario: '14:00', comando: 'iniciar' },
        { horario: '15:00:00', comando: 'parar' },
      ];
    });
    expect(grade.itens[0].gcs).toEqual([{ gcPadraoId: 'gc-fim', referencia: 'fim', deslocamentoMs: 120_000, duracaoMs: 10_000 }]);
    expect(grade.acoesGravacao).toEqual([
      { horario: em('14:00:00'), comando: 'iniciar' },
      { horario: em('15:00:00'), comando: 'parar' },
    ]);
  });

  it('input da live passa pelo resolverInput (referência exatamente como escrita, sem espaços nas pontas)', () => {
    const resolvidos: string[] = [];
    const grade = lerGradeJson(
      (() => {
        const g: any = gradeDoBrief();
        g.itens[1].input = ' SRT ';
        return g;
      })(),
      (ref: string) => {
        resolvidos.push(ref);
        return `key-de-${ref}`;
      },
    );
    expect(resolvidos).toEqual(['SRT']);
    expect(grade.itens[1]).toMatchObject({ inputSrt: 'key-de-SRT' });
  });

  it('input como número também vale', () => {
    const grade = ler((g) => {
      g.itens[1].input = 19;
    });
    expect(grade.itens[1]).toMatchObject({ inputSrt: 'key-19' });
  });

  it('gravado não chama o resolverInput', () => {
    const resolverFalho = jest.fn((ref: string) => ref);
    const g: any = gradeDoBrief();
    g.itens.pop();
    lerGradeJson(g, resolverFalho);
    expect(resolverFalho).not.toHaveBeenCalled();
  });

  describe('campo inválido => Error com o caminho do campo', () => {
    const casos: Array<[string, string, (g: any) => void]> = [
      ['horário fora do relógio', 'itens[1].limite', (g) => (g.itens[1].limite = '25:00')],
      ['horário sem formato', 'itens[1].limite', (g) => (g.itens[1].limite = '3 da tarde')],
      ['horário não é texto', 'itens[0].inicio', (g) => (g.itens[0].inicio = 1400)],
      ['início ausente', 'itens[0].inicio', (g) => delete g.itens[0].inicio],
      ['emSeguida com a grafia errada', 'itens[1].inicio', (g) => (g.itens[1].inicio = 'em seguida')],
      ['segundos fora do relógio', 'itens[0].inicio', (g) => (g.itens[0].inicio = '14:00:61')],
      ['duração sem segundos', 'itens[0].duracao', (g) => (g.itens[0].duracao = '28:30')],
      ['duração com minutos acima de 59', 'itens[0].duracao', (g) => (g.itens[0].duracao = '00:61:00')],
      ['arquivo ausente', 'itens[0].arquivo', (g) => delete g.itens[0].arquivo],
      ['arquivo vazio', 'itens[0].arquivo', (g) => (g.itens[0].arquivo = '  ')],
      ['id ausente', 'itens[1].id', (g) => delete g.itens[1].id],
      ['tipo desconhecido', 'itens[1].tipo', (g) => (g.itens[1].tipo = 'ao-vivo')],
      ['Rede Minas com arquivo', 'itens[0].arquivo', (g) => (g.itens[0] = { id: 'r', tipo: 'rede', inicio: '09:00', arquivo: 'x.mp4' })],
      ['Rede Minas com input', 'itens[0].input', (g) => (g.itens[0] = { id: 'r', tipo: 'rede', inicio: '09:00', input: '19' })],
      ['Rede Minas com GC', 'itens[0].gcs', (g) => (g.itens[0] = { id: 'r', tipo: 'rede', inicio: '09:00', gcs: [] })],
      ['Rede Minas com gravar', 'itens[0].gravar', (g) => (g.itens[0] = { id: 'r', tipo: 'rede', inicio: '09:00', gravar: false })],
      ['Rede Minas sem início', 'itens[0].inicio', (g) => (g.itens[0] = { id: 'r', tipo: 'rede' })],
      ['fade sem milissegundos', 'itens[0].transicao', (g) => (g.itens[0].transicao = 'fade')],
      ['fade com texto', 'itens[0].transicao', (g) => (g.itens[0].transicao = 'fade:longo')],
      ['fade com zero', 'itens[0].transicao', (g) => (g.itens[0].transicao = 'fade:0')],
      ['stinger acima de 4', 'itens[0].transicao', (g) => (g.itens[0].transicao = 'stinger:5')],
      ['transição desconhecida', 'itens[0].transicao', (g) => (g.itens[0].transicao = 'wipe')],
      ['gravar que não é booleano', 'itens[0].gravar', (g) => (g.itens[0].gravar = 'sim')],
      ['GC com de errado', 'itens[0].gcs[0].de', (g) => (g.itens[0].gcs[0].de = 'meio')],
      ['GC sem id', 'itens[0].gcs[0].gc', (g) => delete g.itens[0].gcs[0].gc],
      ['GC com deslocamento ruim', 'itens[0].gcs[0].deslocamento', (g) => (g.itens[0].gcs[0].deslocamento = '5s')],
      ['GC com duração ruim', 'itens[0].gcs[0].duracao', (g) => (g.itens[0].gcs[0].duracao = 8)],
      ['gcs que não é lista', 'itens[0].gcs', (g) => (g.itens[0].gcs = {})],
      ['input da live ausente', 'itens[1].input', (g) => delete g.itens[1].input],
      ['limite da live ausente', 'itens[1].limite', (g) => delete g.itens[1].limite],
      ['reserva sem arquivo', 'itens[1].reserva.arquivo', (g) => delete g.itens[1].reserva.arquivo],
      ['reserva com duração ruim', 'itens[1].reserva.duracao', (g) => (g.itens[1].reserva.duracao = 'meia hora')],
      ['comando de gravação desconhecido', 'gravacoes[0].comando', (g) => (g.gravacoes[0].comando = 'pausar')],
      ['horário de gravação ruim', 'gravacoes[0].horario', (g) => (g.gravacoes[0].horario = '14h')],
      ['data fora do formato', 'data', (g) => (g.data = '12/12/2026')],
      ['data que não existe', 'data', (g) => (g.data = '2026-02-30')],
      ['data ausente', 'data', (g) => delete g.data],
      ['itens que não é lista', 'itens', (g) => (g.itens = 'a')],
      ['item que não é objeto', 'itens[1]', (g) => (g.itens[1] = 7)],
      ['gravacoes que não é lista', 'gravacoes', (g) => (g.gravacoes = {})],
    ];

    it.each(casos)('%s', (_nome, caminho, alterar) => {
      expect(() => ler(alterar)).toThrow(Error);
      expect(() => ler(alterar)).toThrow(caminho);
    });

    it('a mensagem começa pelo caminho e diz o que esperava', () => {
      expect(() => ler((g) => (g.itens[1].limite = '25:00'))).toThrow(/^itens\[1\]\.limite: .*HH:MM/);
    });

    it('o tipo desconhecido diz as três opções; o que falta, também', () => {
      expect(() => ler((g) => (g.itens[1].tipo = 'x'))).toThrow('itens[1].tipo: deve ser "gravado", "live" ou "rede", não "x"');
      expect(() => ler((g) => delete g.itens[1].tipo)).toThrow('itens[1].tipo: deve ser "gravado", "live" ou "rede" (obrigatório)');
    });

    it('a Rede Minas do ensaio com "arquivo": campo desconhecido, com o que ela aceita', () => {
      expect(() =>
        ler((g) => (g.itens[0] = { id: 'r', tipo: 'rede', inicio: '09:00', arquivo: 'x.mp4' })),
      ).toThrow('itens[0].arquivo: campo desconhecido (os aceitos aqui são: id, nome, tipo, inicio, transicao)');
    });

    it('a raiz que não é objeto', () => {
      expect(() => lerGradeJson('texto', resolver)).toThrow(Error);
      expect(() => lerGradeJson(null, resolver)).toThrow(Error);
    });

    it('campo desconhecido é erro (um "transicao" digitado errado não pode virar corte sem aviso)', () => {
      expect(() => ler((g) => (g.itens[0].transicoes = 'fade:1000'))).toThrow('itens[0].transicoes');
      expect(() => ler((g) => (g.extra = 1))).toThrow('extra');
      // O campo de um tipo não vale no outro.
      expect(() => ler((g) => (g.itens[1].arquivo = 'x.mp4'))).toThrow('itens[1].arquivo');
      expect(() => ler((g) => (g.itens[0].limite = '15:00'))).toThrow('itens[0].limite');
    });

    it('resolverInput que lança: o erro ganha o caminho do input e mantém a mensagem', () => {
      const g: any = gradeDoBrief();
      const resolverQueFalha = (): string => {
        throw new Error('input "19" não achado\n  1 "Rede Minas"');
      };
      expect(() => lerGradeJson(g, resolverQueFalha)).toThrow(/^itens\[1\]\.input: input "19" não achado\n {2}1 "Rede Minas"/);
    });
  });

  describe('a live que cruza a meia-noite não é suportada', () => {
    it('limite igual ao início, com início fixo: erro no campo limite', () => {
      expect(() =>
        ler((g) => {
          g.itens[1].inicio = '15:00';
        }),
      ).toThrow('itens[1].limite');
    });

    it('limite antes do início fixo (23:00 até 00:30): erro no campo limite, dizendo que não cruza a meia-noite', () => {
      const alterar = (g: any): void => {
        g.itens[1].inicio = '23:00';
        g.itens[1].limite = '00:30';
      };
      expect(() => ler(alterar)).toThrow(/^itens\[1\]\.limite: .*meia-noite/);
    });

    it('com início emSeguida o motor decide (o leitor não sabe o início)', () => {
      expect(() =>
        ler((g) => {
          g.itens[1].limite = '00:30';
        }),
      ).not.toThrow();
    });
  });
});

describe('exemplos/grade.json', () => {
  const exemplo = JSON.parse(readFileSync(join(__dirname, '../../exemplos/grade.json'), 'utf8')) as unknown;

  it('é lida e passa na validação do motor', () => {
    const grade = lerGradeJson(exemplo, resolver);
    expect(grade.itens.length).toBeGreaterThanOrEqual(2);
    expect(validarGrade(grade)).toEqual([]);
  });
});
