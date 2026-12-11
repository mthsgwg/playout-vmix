import { conflitos, Instante, planoNominal, TEMPOS_PADRAO } from '../motor';
import * as conflitosModulo from '../motor/conflitos';
import { linhaDoTempo } from '../motor/linha-do-tempo';
import { grade, gravado, live, reserva } from '../motor/testes/fabricas';
import { h, hms } from '../motor/testes/tempo';
import { PlanoArmado } from './grades-no-ar';
import { FontesDaSituacao, listaDoDia, situacaoNoAr } from './situacao';

const T = TEMPOS_PADRAO;
const hm = (t: Instante): string => hms(t).slice(0, 5);

describe('listaDoDia', () => {
  it('listaDoDia: contingência entre dois itens e item pulado com o texto do conflito', () => {
    // A fixo 10:00 30 min; B fixo 11:00; C em seguida que não cabe antes de D fixo 11:30 (B tem 30 min).
    const g = grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00'), gravado('C', 10), gravado('D', 30, '11:30')]);
    const lista = listaDoDia(g, planoNominal(g, T), conflitos(g, T));
    expect(lista.map((l) => [l.tipo, l.nome, l.desfecho, l.conflito])).toEqual([
      ['item', 'A', 'ok', null],
      ['contingencia', null, null, null],
      ['item', 'B', 'ok', null],
      ['item', 'C', 'pulado', '"C" não cabe antes do próximo fixo e vai ser pulado'],
      ['item', 'D', 'ok', null],
    ]);
    expect([hm(lista[1].inicio), hm(lista[1].fim)]).toEqual(['10:30', '11:00']);
  });

  it('cada linha: o item com id, nome e janela; a contingência sem item', () => {
    const g = grade([gravado('A', 30, '10:00', { nome: 'Abertura' }), gravado('B', 20, '11:00', { nome: 'Bloco' })]);
    const semConflito = { desfecho: 'ok', conflito: null };
    expect(listaDoDia(g, planoNominal(g, T), [])).toEqual([
      { tipo: 'item', itemId: 'A', nome: 'Abertura', inicio: h('10:00'), fim: h('10:30'), ...semConflito },
      { tipo: 'contingencia', itemId: null, nome: null, inicio: h('10:30'), fim: h('11:00'), desfecho: null, conflito: null },
      { tipo: 'item', itemId: 'B', nome: 'Bloco', inicio: h('11:00'), fim: h('11:20'), ...semConflito },
    ]);
  });

  it('o item que passa do fixo leva o texto do conflito; o conflito de gravação não é de item', () => {
    const g = grade(
      [gravado('A', 40, '10:00'), gravado('B', 30, '10:30')],
      [{ horario: h('09:00'), comando: 'iniciar' }],
    );
    const lista = listaDoDia(g, planoNominal(g, T), conflitos(g, T));
    expect(lista.map((l) => [l.nome, l.desfecho, l.conflito])).toEqual([
      ['A', 'cortadoPorFixo', '"A" passa das 10h30 em 10 min'],
      ['B', 'ok', null],
    ]);
  });

  it('com o que aconteceu de fato: a contingência que segura a live vem antes dela; sem grade, nada', () => {
    // A até 11:00 e a live às 11:00 sem sinal: a contingência até a reserva entrar, às 11:05.
    const g = grade([gravado('A', 60, '10:00'), live('L', 'SRT-1', '11:00', '12:00', { reserva: reserva('R', 60) })]);
    const lista = listaDoDia(g, linhaDoTempo(g, [], T), conflitos(g, T));
    expect(lista.map((l) => [l.tipo, l.nome, hm(l.inicio), hm(l.fim), l.desfecho])).toEqual([
      ['item', 'A', '10:00', '11:00', 'ok'],
      ['contingencia', null, '11:00', '11:05', null],
      ['item', 'L', '11:00', '12:00', 'reserva'],
    ]);
  });
});

describe('situacaoNoAr sem motor', () => {
  const g = grade([gravado('A', 30, '10:00'), gravado('B', 60, '11:00')]);
  const plano: PlanoArmado = { grade: g, linha: planoNominal(g, T) };

  /** `encerrou`: o trecho atual da data (o do plano) já encerrou. */
  function fontes(armado: PlanoArmado | null, encerrou = false): FontesDaSituacao {
    return {
      runtime: {
        motor: null,
        dataEmAndamento: null,
        preparoMs: 600_000,
        tempos: T,
        gravandoEm: () => null,
        estadoDoVigia: () => null,
      },
      planoArmadoDe: (data) => (armado !== null && data === armado.grade.data ? armado : null),
      manualDesde: () => null,
      encerrou: (data) => encerrou && data === g.data,
    };
  }

  it('a data que o runtime já encerrou: encerrada, mesmo antes do fim do plano', () => {
    expect(situacaoNoAr(fontes(plano), h('10:40')).fase).toBe('preparo');
    expect(situacaoNoAr(fontes(plano, true), h('10:40'))).toMatchObject({
      fase: 'encerrada',
      data: g.data,
      inicioDaGrade: h('10:00'),
      fimDaGrade: h('12:00'),
    });
  });

  it('a data que o runtime já encerrou nunca volta a "antes", nem antes do preparo', () => {
    expect(situacaoNoAr(fontes(plano), h('08:00')).fase).toBe('antes');
    expect(situacaoNoAr(fontes(plano, true), h('08:00')).fase).toBe('encerrada');
    expect(situacaoNoAr(fontes(plano, true), h('00:00')).fase).toBe('encerrada');
  });

  it('a data com um trecho novo à frente volta para antes', () => {
    // O trecho [A, B] encerrou, e a continuação trocou o plano para [C] às 16h00: o trecho atual não encerrou.
    const c = grade([gravado('C', 30, '16:00')]);
    const continuada = fontes({ grade: c, linha: planoNominal(c, T) });
    expect(situacaoNoAr(continuada, h('15:20'))).toMatchObject({
      fase: 'antes',
      data: g.data,
      inicioDaGrade: h('16:00'),
      fimDaGrade: h('16:30'),
    });
    expect(situacaoNoAr(continuada, h('15:55')).fase).toBe('preparo');
  });

  it('os conflitos de uma grade são calculados uma vez, não a cada consulta', () => {
    const calcular = jest.spyOn(conflitosModulo, 'conflitos');
    try {
      // Grades novas: nenhuma consulta anterior as viu.
      const primeira = grade([gravado('A', 30, '10:00'), gravado('B', 60, '11:00')]);
      const outra = grade([gravado('A', 30, '10:00')]);
      const armada = { grade: primeira, linha: planoNominal(primeira, T) };
      for (let i = 0; i < 3; i++) situacaoNoAr(fontes(armada), h('09:00') + i * 500);
      expect(calcular).toHaveBeenCalledTimes(1);
      // Outra grade (a editada é outro objeto): calcula de novo, uma vez.
      for (let i = 0; i < 3; i++) situacaoNoAr(fontes({ grade: outra, linha: planoNominal(outra, T) }), h('09:00'));
      expect(calcular).toHaveBeenCalledTimes(2);
    } finally {
      calcular.mockRestore();
    }
  });
});
