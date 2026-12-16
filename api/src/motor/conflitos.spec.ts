import { conflitos, planoNominal } from './conflitos';
import { TEMPOS_PADRAO } from './tipos';
import { gravado, grade, live, rede } from './testes/fabricas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;

describe('conflitos de montagem', () => {
  it('em seguida que passa do fixo (exemplo do spec: D passa das 13h30 em 6 min)', () =>
    expect(conflitos(grade([gravado('C', 45, '12:00'), gravado('D', 51), gravado('E', 30, '13:30')]), T)).toEqual([
      { tipo: 'invadeFixo', itemId: 'D', excessoMs: 6 * 60_000 },
    ]));

  it('live com limite depois do próximo fixo', () =>
    expect(conflitos(grade([live('L', 'SRT-1', '10:00', '11:20'), gravado('C', 30, '11:00')]), T)).toEqual([
      { tipo: 'invadeFixo', itemId: 'L', excessoMs: 20 * 60_000 },
    ]));

  it('pulado', () =>
    expect(conflitos(grade([gravado('A', 60, '10:00'), gravado('B', 10), gravado('C', 30, '11:00')]), T)).toEqual([
      { tipo: 'pulado', itemId: 'B' },
    ]));

  it('live pulada pelo próprio limite', () =>
    // A termina às 11:00 e L (em seguida) tem limite 10:50: não há um segundo sequer para ela.
    expect(
      conflitos(grade([gravado('A', 60, '10:00'), live('L', 'SRT-1', undefined, '10:50'), gravado('C', 30, '11:00')]), T),
    ).toEqual([{ tipo: 'pulado', itemId: 'L' }]));

  it('limite igual ao próximo fixo: sem conflito', () =>
    expect(conflitos(grade([live('L', 'SRT-1', '10:00', '11:00'), gravado('C', 30, '11:00')]), T)).toEqual([]));

  it('duas lives seguidas no mesmo input: sem conflito', () =>
    expect(
      conflitos(grade([live('L1', 'SRT-1', '10:00', '10:30'), live('L2', 'SRT-1', undefined, '11:00')]), T),
    ).toEqual([]));

  it('gravado fixo que estoura o próximo fixo', () =>
    expect(conflitos(grade([gravado('A', 70, '10:00'), gravado('B', 30, '11:00')]), T)).toEqual([
      { tipo: 'invadeFixo', itemId: 'A', excessoMs: 600_000 },
    ]));

  it('gravado que termina justo no próximo fixo: sem conflito', () =>
    expect(conflitos(grade([gravado('A', 60, '10:00'), gravado('B', 30, '11:00')]), T)).toEqual([]));

  it('gravação iniciada e nunca parada', () =>
    expect(
      conflitos(grade([gravado('A', 30, '10:00')], [{ horario: h('10:05'), comando: 'iniciar' }]), T),
    ).toEqual([{ tipo: 'gravacaoIncoerente', horario: h('10:05'), problema: 'iniciarSemParar' }]));

  it('parar sem iniciar', () =>
    expect(conflitos(grade([gravado('A', 30, '10:00')], [{ horario: h('10:20'), comando: 'parar' }]), T)).toEqual([
      { tipo: 'gravacaoIncoerente', horario: h('10:20'), problema: 'pararSemIniciar' },
    ]));

  it('iniciar e parar em ordem: sem conflito, mesmo com a lista fora de ordem de horário', () =>
    expect(
      conflitos(
        grade(
          [gravado('A', 60, '10:00')],
          [
            { horario: h('10:40'), comando: 'parar' },
            { horario: h('10:10'), comando: 'iniciar' },
            { horario: h('10:50'), comando: 'iniciar' },
            { horario: h('10:55'), comando: 'parar' },
          ],
        ),
        T,
      ),
    ).toEqual([]));

  it('parar antes de iniciar, na ordem de horário, é parar sem iniciar', () =>
    expect(
      conflitos(
        grade(
          [gravado('A', 60, '10:00')],
          [
            { horario: h('10:30'), comando: 'iniciar' },
            { horario: h('10:10'), comando: 'parar' },
            { horario: h('10:50'), comando: 'parar' },
          ],
        ),
        T,
      ),
    ).toEqual([{ tipo: 'gravacaoIncoerente', horario: h('10:10'), problema: 'pararSemIniciar' }]));

  it('os conflitos de gravação vêm depois dos de montagem', () =>
    expect(
      conflitos(
        grade(
          [gravado('A', 70, '10:00'), gravado('B', 30, '11:00')],
          [{ horario: h('10:20'), comando: 'parar' }],
        ),
        T,
      ),
    ).toEqual([
      { tipo: 'invadeFixo', itemId: 'A', excessoMs: 600_000 },
      { tipo: 'gravacaoIncoerente', horario: h('10:20'), problema: 'pararSemIniciar' },
    ]));

  it('sem conflito', () =>
    expect(conflitos(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]), T)).toEqual([]));

  it('plano nominal: live vai do início ao limite', () =>
    expect(planoNominal(grade([live('L', 'SRT-1', '10:00', '11:00')]), T).janelas[0]).toMatchObject({
      inicioNoAr: h('10:00'),
      fim: h('11:00'),
    }));

  it('a Rede Minas até o próximo fixo não é conflito', () =>
    expect(conflitos(grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]), T)).toEqual([]));
});
