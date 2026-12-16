import { conferirEdicao, EdicaoRecusada } from './edicao';
import { linhaDoTempo } from './linha-do-tempo';
import { AcaoGravacao, TEMPOS_PADRAO } from './tipos';
import { gravado, grade, live, rede, sinal } from './testes/fabricas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;

const A = () => gravado('A', 30, '10:00');
const B = () => gravado('B', 20);
const C = () => gravado('C', 30, '11:00');
/** A fixo 10:00 de 30 min, B em seguida de 20 min, C fixo 11:00. */
const base = (acoesGravacao: AcaoGravacao[] = []) => grade([A(), B(), C()], acoesGravacao);

describe('conferirEdicao', () => {
  it('item que já começou não muda', () => {
    const nova = grade([gravado('A', 40, '10:00'), B(), C()]);
    expect(conferirEdicao(base(), nova, [], T, h('10:10'))).toEqual([{ tipo: 'mudaOQueJaComecou', itemId: 'A' }]);
  });

  it('item futuro pode mudar', () => {
    const outroArquivo = gravado('B', 20, undefined, {
      arquivo: { caminho: 'C:/videos/B2.mp4', duracaoMs: 20 * 60_000 },
    });
    expect(conferirEdicao(base(), grade([A(), outroArquivo, C()]), [], T, h('10:10'))).toEqual([]);
  });

  it('remover o item que já começou', () => {
    expect(conferirEdicao(base(), grade([B(), C()]), [], T, h('10:10'))).toEqual([
      { tipo: 'mudaOQueJaComecou', itemId: 'A' },
    ]);
    // Às 10:40 B também já começou (10:30): sem ele na grade nova, o problema é dele.
    expect(conferirEdicao(base(), grade([A()]), [], T, h('10:40'))).toEqual([
      { tipo: 'mudaOQueJaComecou', itemId: 'B' },
    ]);
  });

  it('item novo que começaria no passado', () => {
    // Sem B: A termina às 10:30 e a contingência vai até C. X em seguida depois de A começaria às 10:30.
    const antiga = grade([A(), C()]);
    const nova = grade([A(), gravado('X', 10), C()]);
    expect(conferirEdicao(antiga, nova, [], T, h('10:40'))).toEqual([
      { tipo: 'comecariaNoPassado', itemId: 'X', inicio: h('10:30') },
    ]);
    // Antes das 10:30 ainda pode.
    expect(conferirEdicao(antiga, nova, [], T, h('10:20'))).toEqual([]);
  });

  it('gravação passada não muda; futura pode', () => {
    const iniciar: AcaoGravacao = { horario: h('10:05'), comando: 'iniciar' };
    const parar: AcaoGravacao = { horario: h('10:50'), comando: 'parar' };
    const antiga = base([iniciar, parar]);
    const agora = h('10:10');

    // Futura: mudar o horário de parar, ou tirar a ação.
    expect(conferirEdicao(antiga, base([iniciar, { ...parar, horario: h('10:55') }]), [], T, agora)).toEqual([]);
    expect(conferirEdicao(antiga, base([iniciar]), [], T, agora)).toEqual([]);
    // A ordem na lista entre horários diferentes não muda nada.
    expect(conferirEdicao(antiga, base([parar, iniciar]), [], T, agora)).toEqual([]);

    // Passada: tirar, mudar o comando ou acrescentar uma ação com horário que já passou.
    expect(conferirEdicao(antiga, base([parar]), [], T, agora)).toEqual([
      { tipo: 'mudaGravacaoPassada', horario: h('10:05') },
    ]);
    expect(conferirEdicao(antiga, base([{ ...iniciar, comando: 'parar' }, parar]), [], T, agora)).toEqual([
      { tipo: 'mudaGravacaoPassada', horario: h('10:05') },
    ]);
    const novaPassada: AcaoGravacao = { horario: h('10:08'), comando: 'parar' };
    expect(conferirEdicao(antiga, base([iniciar, novaPassada, parar]), [], T, agora)).toEqual([
      { tipo: 'mudaGravacaoPassada', horario: h('10:08') },
    ]);
  });

  it('o que começou segue os fatos: a live encerrada antes do limite adianta o item seguinte', () => {
    // L cai às 10:10 e não volta: encerra às 10:11, e B (em seguida) começa nessa hora, não no limite (11:00).
    const antiga = grade([live('L', 'SRT-1', '10:00', '11:00'), B(), gravado('C', 30, '12:00')]);
    const fatos = [sinal('SRT-1', true, '09:59'), sinal('SRT-1', false, '10:10')];
    const nova = grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('B', 25), gravado('C', 30, '12:00')]);
    expect(conferirEdicao(antiga, nova, fatos, T, h('10:15'))).toEqual([{ tipo: 'mudaOQueJaComecou', itemId: 'B' }]);
    expect(conferirEdicao(antiga, nova, [], T, h('10:15'))).toEqual([]);
  });

  describe('com a Rede Minas no ar', () => {
    const agora = h('12:00');
    const antiga = () => grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]);

    it('apagar os itens depois da Rede Minas no ar é aceito', () => {
      const nova = grade([gravado('A', 50, '08:00'), rede('R', '09:00')]);
      expect(conferirEdicao(antiga(), nova, [], T, agora)).toEqual([]);
      expect(linhaDoTempo(nova, [], T).janelas.at(-1)?.fim).toBe(h('09:00'));
    });

    it('mudar o fixo seguinte com a Rede Minas no ar é aceito', () => {
      const nova = grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '13:00')]);
      expect(conferirEdicao(antiga(), nova, [], T, agora)).toEqual([]);
      expect(linhaDoTempo(nova, [], T).janelas[1].fim).toBe(h('13:00'));
    });
  });

  it('outra data', () => {
    const nova = grade([A(), B(), C()], [], '2026-11-30');
    expect(conferirEdicao(base(), nova, [], T, h('10:10'))).toEqual([{ tipo: 'outraData' }]);
  });

  it('EdicaoRecusada leva os problemas', () => {
    const problemas = [{ tipo: 'mudaOQueJaComecou' as const, itemId: 'A' }];
    const erro = new EdicaoRecusada(problemas);
    expect(erro).toBeInstanceOf(Error);
    expect(erro.problemas).toBe(problemas);
    expect(erro.message).toBe('edição recusada: mudaOQueJaComecou');
  });
});
