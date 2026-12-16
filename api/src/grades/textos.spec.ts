import { conflitos, TEMPOS_PADRAO } from '../motor';
import { gravado, grade, live, rede } from '../motor/testes/fabricas';
import { h } from '../motor/testes/tempo';
import { descreverProblema } from '../runtime/textos-da-grade';
import { textoDoConflito, textoDoProblemaDeEdicao } from './textos';

describe('textoDoConflito', () => {
  it('gravado que invade o fixo: passa das HHhMM (o fim da janela) em N min, arredondado para cima', () => {
    const g = grade([gravado('C', 45, '12:00'), gravado('D', 50.5), gravado('E', 30, '13:30')]);
    const [conflito] = conflitos(g, TEMPOS_PADRAO);
    expect(conflito).toEqual({ tipo: 'invadeFixo', itemId: 'D', excessoMs: 5.5 * 60_000 });
    expect(textoDoConflito(conflito, g)).toBe('"D" passa das 13h30 em 6 min');
  });

  it('live com o limite depois do próximo fixo', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:20'), gravado('C', 30, '11:00')]);
    const [conflito] = conflitos(g, TEMPOS_PADRAO);
    expect(conflito.tipo).toBe('invadeFixo');
    expect(textoDoConflito(conflito, g)).toBe('live "L": o limite 11h20 passa do próximo fixo (11h00)');
  });

  it('o item Rede Minas nunca invade o fixo: o conflito dele é um erro, não um texto', () => {
    const g = grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]);
    expect(() => textoDoConflito({ tipo: 'invadeFixo', itemId: 'R', excessoMs: 60_000 }, g)).toThrow(/Rede Minas "R"/);
  });

  it('item pulado', () => {
    const g = grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]);
    expect(textoDoConflito({ tipo: 'pulado', itemId: 'B' }, g)).toBe(
      '"B" não cabe antes do próximo fixo e vai ser pulado',
    );
  });

  it('gravação iniciada e nunca parada', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const conflito = { tipo: 'gravacaoIncoerente', horario: h('10:05'), problema: 'iniciarSemParar' } as const;
    expect(textoDoConflito(conflito, g)).toBe('gravação das 10h05: iniciada e nunca parada');
  });

  it('gravação parada sem iniciar antes', () => {
    const g = grade([gravado('A', 30, '10:00')]);
    const conflito = { tipo: 'gravacaoIncoerente', horario: h('10:20'), problema: 'pararSemIniciar' } as const;
    expect(textoDoConflito(conflito, g)).toBe('gravação das 10h20: parar sem iniciar antes');
  });
});

describe('textoDoProblemaDeEdicao', () => {
  const antiga = grade([
    gravado('A', 30, '10:00', { nome: 'Abertura' }),
    gravado('B', 30, undefined, { nome: 'Jornal' }),
  ]);
  const nova = grade([gravado('A', 30, '10:00', { nome: 'Abertura' }), gravado('N', 30, '09:00', { nome: 'Novo' })]);

  it('muda o que já começou: o nome do item da grade antiga', () =>
    expect(textoDoProblemaDeEdicao({ tipo: 'mudaOQueJaComecou', itemId: 'B' }, antiga, nova)).toBe(
      '"Jornal" já começou e não pode mudar',
    ));

  it('começaria no passado: o nome do item da grade nova e a hora em que começaria', () =>
    expect(textoDoProblemaDeEdicao({ tipo: 'comecariaNoPassado', itemId: 'N', inicio: h('09:00') }, antiga, nova)).toBe(
      '"Novo" começaria às 09h00, que já passou',
    ));

  it('muda uma gravação que já passou', () =>
    expect(textoDoProblemaDeEdicao({ tipo: 'mudaGravacaoPassada', horario: h('09:55') }, antiga, nova)).toBe(
      'a gravação das 09h55 já passou e não pode mudar',
    ));
});

describe('descreverProblema', () => {
  it('Rede Minas seguida de um item em seguida', () =>
    expect(descreverProblema({ tipo: 'redeSemFixoDepois', itemId: 'R' })).toBe(
      'item "R": o item seguinte a uma Rede Minas precisa ter horário fixo (a Rede Minas fica no ar até ele)',
    ));
});
