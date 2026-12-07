import { estadoDesejado } from './estado-desejado';
import { linhaDoTempo } from './linha-do-tempo';
import { Fato, GradeDoDia, TEMPOS_PADRAO } from './tipos';
import { gravado, grade, live, programaG, reserva, sinal } from './testes/fabricas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;

const G = programaG();
const em = (g: GradeDoDia, hora: string, fatos: Fato[] = []) =>
  estadoDesejado(g, linhaDoTempo(g, fatos, T), h(hora), T);

describe('estadoDesejado', () => {
  it('Rede Minas fora da grade', () => expect(em(grade([G]), '11:00').segmento.fonte).toEqual({ tipo: 'redeMinas' }));

  it('pré-carrega 2 min antes e mantém no ar', () => {
    expect(em(grade([G]), '11:57:59').preCarregar).toEqual([]);
    expect(em(grade([G]), '11:58').preCarregar).toEqual([{ chave: 'G:item', caminho: 'C:/videos/G.mp4' }]);
    expect(em(grade([G]), '12:30').preCarregar).toEqual([{ chave: 'G:item', caminho: 'C:/videos/G.mp4' }]);
  });

  it('reserva também é pré-carregada', () =>
    expect(em(grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 40) })]), '10:03').preCarregar).toEqual([
      { chave: 'L:reserva', caminho: 'C:/videos/R.mp4' },
    ]));

  it('GCs pelo início e pelo fim', () => {
    const g = grade([G]);
    expect(['12:00:04', '12:00:05', '12:00:13', '12:43:00', '12:43:10'].map((x) => em(g, x).gcs)).toEqual([
      [],
      ['gc1'],
      [],
      ['gc2'],
      [],
    ]);
  });

  it('GC da live conta da entrada real e some na contingência', () => {
    const g = grade([
      live('L', 'SRT-1', '10:00', '11:00', {
        gcs: [{ gcPadraoId: 'gc', referencia: 'inicio', deslocamentoMs: 60_000, duracaoMs: 30_000 }],
      }),
    ]);
    expect(em(g, '10:02:00', [sinal('SRT-1', true, '10:01')]).gcs).toEqual(['gc']);
    expect(em(g, '10:02:25', [sinal('SRT-1', true, '10:01'), sinal('SRT-1', false, '10:02:10')]).gcs).toEqual([]);
  });

  it('inputsSemSinal: o que o chamador informou; vazio por padrão', () => {
    const g = grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const linha = linhaDoTempo(g, [], T);
    expect(estadoDesejado(g, linha, h('10:30'), T).inputsSemSinal).toEqual(new Set());
    expect(estadoDesejado(g, linha, h('10:30'), T, new Set(['SRT-1'])).inputsSemSinal).toEqual(new Set(['SRT-1']));
  });

  it('GC fora do item nunca aparece', () => {
    const g = grade([
      gravado('A', 45, '12:00', {
        gcs: [
          { gcPadraoId: 'x', referencia: 'inicio', deslocamentoMs: 50 * 60_000, duracaoMs: 10_000 },
          { gcPadraoId: 'y', referencia: 'fim', deslocamentoMs: 50 * 60_000, duracaoMs: 10_000 },
        ],
      }),
    ]);
    for (let m = 0; m < 60; m++) {
      expect(estadoDesejado(g, linhaDoTempo(g, [], T), h('11:55') + m * 60_000, T).gcs).toEqual([]);
    }
  });

  it('gravação pelo item e por ação solta', () => {
    const g = grade(
      [gravado('D', 40, '09:30', { gravar: true })],
      [
        { horario: h('14:00'), comando: 'iniciar' },
        { horario: h('14:30'), comando: 'parar' },
      ],
    );
    expect(['09:29', '09:30', '10:10', '14:10', '14:31'].map((x) => em(g, x).gravando)).toEqual([
      false,
      true,
      false,
      true,
      false,
    ]);
  });

  it('gravacaoId: item com gravar cuja janela contém agora, senão "solta" pela ação solta, senão null (I9)', () => {
    const g = grade(
      [gravado('D', 40, '09:30', { gravar: true }), gravado('E', 30, undefined, { gravar: true }), gravado('F', 20)],
      [
        { horario: h('09:00'), comando: 'iniciar' },
        { horario: h('11:30'), comando: 'parar' },
      ],
    );
    const horas = ['08:59', '09:00', '09:30', '10:09:59', '10:10', '10:40', '11:00', '11:30'];
    expect(horas.map((x) => em(g, x).gravacaoId)).toEqual([null, 'solta', 'D', 'D', 'E', 'solta', 'solta', null]);
    expect(horas.map((x) => em(g, x).gravando)).toEqual([false, true, true, true, true, true, true, false]);
  });
});
