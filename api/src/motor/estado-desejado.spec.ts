import { estadoDesejado, fimDosGcsEm } from './estado-desejado';
import { linhaDoTempo } from './linha-do-tempo';
import { Fato, GradeDoDia, TEMPOS_PADRAO } from './tipos';
import { gravado, grade, live, programaG, rede, reserva, sinal } from './testes/fabricas';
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

describe('fimDosGcsEm', () => {
  const gc1 = { gcPadraoId: 'gc1', referencia: 'inicio' as const, deslocamentoMs: 5_000, duracaoMs: 8_000 };

  it('fimDosGcsEm: o fim da ação que está no ar', () => {
    const g = grade([gravado('A', 30, '10:00', { gcs: [gc1] })]);
    const linha = linhaDoTempo(g, [], T);
    expect(fimDosGcsEm(g, linha, h('10:00:06'))).toEqual(new Map([['gc1', h('10:00:13')]]));
    // Fora da ação, nada: é o mesmo que `estadoDesejado` põe no ar.
    expect(fimDosGcsEm(g, linha, h('10:00:04'))).toEqual(new Map());
    expect(fimDosGcsEm(g, linha, h('10:00:13'))).toEqual(new Map());
  });

  it('recortado pela janela do item; só com a fonte própria do item no ar', () => {
    // Pelo fim, 5 s antes do fim do arquivo, por 60 s: a janela acaba antes, às 10:30.
    const gcFim = { gcPadraoId: 'gcFim', referencia: 'fim' as const, deslocamentoMs: 5_000, duracaoMs: 60_000 };
    const g = grade([gravado('A', 30, '10:00', { gcs: [gcFim] })]);
    expect(fimDosGcsEm(g, linhaDoTempo(g, [], T), h('10:29:56'))).toEqual(new Map([['gcFim', h('10:30')]]));

    // A live na contingência (sem sinal): o GC não está no ar.
    const l = grade([live('L', 'SRT-1', '10:00', '11:00', { gcs: [gc1] })]);
    expect(fimDosGcsEm(l, linhaDoTempo(l, [], T), h('10:00:06'))).toEqual(new Map());
    const comSinal = linhaDoTempo(l, [sinal('SRT-1', true, '09:59')], T);
    expect(fimDosGcsEm(l, comSinal, h('10:00:06'))).toEqual(new Map([['gc1', h('10:00:13')]]));
  });

  it('duas ações do mesmo GC valendo agora: o fim da que termina depois', () => {
    const outra = { ...gc1, deslocamentoMs: 7_000, duracaoMs: 20_000 };
    const g = grade([gravado('A', 30, '10:00', { gcs: [gc1, outra] })]);
    expect(fimDosGcsEm(g, linhaDoTempo(g, [], T), h('10:00:08'))).toEqual(new Map([['gc1', h('10:00:27')]]));
  });

  it('na Rede Minas do meio, sem GC e sem carga até 2 min antes do próximo', () => {
    const g = grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]);
    const meio = em(g, '12:00');
    expect(meio.segmento.fonte).toEqual({ tipo: 'redeMinas' });
    expect(meio.segmento.itemId).toBe('R');
    expect(meio.gcs).toEqual([]);
    expect(meio.preCarregar).toEqual([]);
    expect(em(g, '13:58:30').preCarregar).toEqual([{ chave: 'B:item', caminho: 'C:/videos/B.mp4' }]);
  });
});
