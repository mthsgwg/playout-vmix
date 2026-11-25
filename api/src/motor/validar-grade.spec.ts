import { gravado, live, grade } from './testes/fabricas';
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
});
