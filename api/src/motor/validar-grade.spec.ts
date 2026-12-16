import { gravado, live, grade, rede, reserva } from './testes/fabricas';
import { validarGrade } from './validar-grade';

describe('validarGrade', () => {
  it('aceita grade válida', () =>
    expect(validarGrade(grade([gravado('A', 30, '10:00'), gravado('B', 30)]))).toEqual([]));

  it('grade vazia', () => expect(validarGrade(grade([]))).toEqual([{ tipo: 'gradeVazia' }]));

  it('primeiro item precisa ser fixo', () =>
    expect(validarGrade(grade([gravado('A', 30)]))).toEqual([{ tipo: 'primeiroNaoFixo', itemId: 'A' }]));

  it('fixos em ordem crescente', () =>
    expect(validarGrade(grade([gravado('A', 30, '10:00'), gravado('B', 30, '09:00')]))).toEqual([
      { tipo: 'fixosForaDeOrdem', itemId: 'B' },
    ]));

  it('limite depois do início fixo', () =>
    expect(validarGrade(grade([live('L', 'SRT-1', '10:00', '10:00')]))).toEqual([
      { tipo: 'limiteInvalido', itemId: 'L' },
    ]));

  it('duração positiva', () =>
    expect(validarGrade(grade([gravado('A', 0, '10:00')]))).toEqual([{ tipo: 'duracaoInvalida', itemId: 'A' }]));

  it('id repetido: acusa a segunda ocorrência em diante', () =>
    expect(
      validarGrade(grade([gravado('X', 30, '10:00'), gravado('Y', 30), gravado('X', 30), gravado('X', 30)])),
    ).toEqual([
      { tipo: 'idDuplicado', itemId: 'X' },
      { tipo: 'idDuplicado', itemId: 'X' },
    ]));

  it('valores não finitos: horário fixo, limite, duração do arquivo e da reserva', () => {
    const horario = gravado('A', 30, undefined, { inicio: { tipo: 'fixo', horario: NaN } });
    const limite = live('L', 'SRT-1', '11:00', '12:00', { limite: Infinity });
    const arquivo = gravado('B', 30, undefined, { arquivo: { caminho: 'C:/videos/B.mp4', duracaoMs: Infinity } });
    const daReserva = live('M', 'SRT-2', '13:00', '14:00', { reserva: { ...reserva('R', 10), duracaoMs: NaN } });
    expect(validarGrade(grade([horario, limite, arquivo, daReserva]))).toEqual([
      { tipo: 'valorInvalido', itemId: 'A' },
      { tipo: 'valorInvalido', itemId: 'L' },
      { tipo: 'valorInvalido', itemId: 'B' },
      { tipo: 'valorInvalido', itemId: 'M' },
    ]);
  });

  it('inicioMs negativo, não inteiro ou não finito é problema', () => {
    const comInicio = (id: string, inicioMs: number, fixoEm?: string) =>
      gravado(id, 30, fixoEm, { arquivo: { caminho: `C:/videos/${id}.mp4`, duracaoMs: 30 * 60_000, inicioMs } });
    expect(
      validarGrade(
        grade([
          comInicio('A', 10_000, '10:00'),
          comInicio('B', -1),
          comInicio('C', 1.5),
          comInicio('D', NaN),
          comInicio('E', Infinity),
          comInicio('F', 0),
        ]),
      ),
    ).toEqual([
      { tipo: 'valorInvalido', itemId: 'B' },
      { tipo: 'valorInvalido', itemId: 'C' },
      { tipo: 'valorInvalido', itemId: 'D' },
      { tipo: 'valorInvalido', itemId: 'E' },
    ]);
  });

  it('data fora do formato AAAA-MM-DD', () => {
    expect(validarGrade(grade([gravado('A', 30, '10:00')], [], '29/11/2026'))).toEqual([{ tipo: 'dataInvalida' }]);
    expect(validarGrade(grade([gravado('A', 30, '10:00')], [], '2026-11-29 '))).toEqual([{ tipo: 'dataInvalida' }]);
    expect(validarGrade(grade([gravado('A', 30, '10:00')], [], '2026-11-29'))).toEqual([]);
  });

  it('GC inválido: deslocamento negativo, duração não positiva ou valor não finito', () => {
    const gc = (deslocamentoMs: number, duracaoMs: number) => [
      { gcPadraoId: 'g', referencia: 'inicio' as const, deslocamentoMs, duracaoMs },
    ];
    expect(
      validarGrade(
        grade([
          gravado('A', 30, '10:00', { gcs: gc(0, 1_000) }),
          gravado('B', 30, undefined, { gcs: gc(-1, 1_000) }),
          gravado('C', 30, undefined, { gcs: gc(0, 0) }),
          gravado('D', 30, undefined, { gcs: gc(Infinity, 1_000) }),
          live('E', 'SRT-1', '12:00', '13:00', { gcs: [...gc(0, 1_000), ...gc(0, NaN), ...gc(-5, -5)] }),
        ]),
      ),
    ).toEqual([
      { tipo: 'gcInvalido', itemId: 'B' },
      { tipo: 'gcInvalido', itemId: 'C' },
      { tipo: 'gcInvalido', itemId: 'D' },
      { tipo: 'gcInvalido', itemId: 'E' },
    ]);
  });

  it('Rede Minas seguida de um item em seguida', () =>
    expect(validarGrade(grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30)]))).toEqual([
      { tipo: 'redeSemFixoDepois', itemId: 'R' },
    ]));

  it('Rede Minas seguida de um fixo, ou como último item, não é problema', () => {
    expect(validarGrade(grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]))).toEqual([]);
    expect(validarGrade(grade([gravado('A', 50, '08:00'), rede('R', '09:00')]))).toEqual([]);
  });
});
