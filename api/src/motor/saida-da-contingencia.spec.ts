import { saidaDaContingencia, videosDaContingencia } from './saida-da-contingencia';
import { Fato, TEMPOS_PADRAO, Transicao } from './tipos';
import { sinal, video } from './testes/fabricas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;
const CORTE: Transicao = { tipo: 'corte' };
const FADE: Transicao = { tipo: 'fade', duracaoMs: 1_000 };

/** Um `h()` mais `delta` milissegundos. */
const ms = (hora: string, delta: number) => h(hora) + delta;

/** Um vídeo com os instantes já calculados (para somar milissegundos a um `h()`). */
function videoEm(inicio: number, fim: number, em: number): Fato {
  return { tipo: 'videoDaContingencia', inicio, fim, em };
}

function saida(fatos: Fato[], t: string, transicao: Transicao = CORTE, teto = Infinity): number {
  return saidaDaContingencia(h(t), videosDaContingencia(fatos, T), T, transicao, teto);
}

// O vídeo "no meio" das specs: roda em 10:31 e acaba 10:31:20.
const NO_MEIO = video('10:30:50', '10:31:20', '10:30:51');

describe('saidaDaContingencia — a regra da saída (§2)', () => {
  it('nada sabido: sai em t', () => expect(saida([], '10:31')).toBe(h('10:31')));

  it('vídeo no meio: sai no fim dele, 300 ms antes', () => expect(saida([NO_MEIO], '10:31')).toBe(ms('10:31:20', -300)));

  it('com 30 s, roda o seguinte (o pedido): sai no fim do vídeo da vez', () =>
    expect(saida([video('10:30:20', '10:30:50', '10:30:21'), NO_MEIO], '10:31')).toBe(ms('10:31:20', -300)));

  it('fade: antecipa também a duração dele', () =>
    expect(saida([NO_MEIO], '10:31', FADE)).toBe(ms('10:31:20', -1_300)));

  it('nunca antes de t', () =>
    expect(saida([videoEm(h('10:30:50'), ms('10:31', 200), h('10:30:51'))], '10:31')).toBe(h('10:31')));

  it('o teto do próximo FIXO vale', () =>
    expect(saida([NO_MEIO], '10:31', CORTE, h('10:31:10'))).toBe(h('10:31:10')));

  it('vídeo velho: sai em t', () => expect(saida([video('10:20:00', '10:20:30', '10:20:01')], '10:31')).toBe(h('10:31')));

  describe('o vídeo seguinte (regra 2)', () => {
    it('ainda não foi lido, e não é lido até fim + 2 s: sai ali', () =>
      expect(saida([video('10:30:30', '10:30:59', '10:30:31')], '10:31')).toBe(h('10:31:01')));

    it('não foi lido em t, mas é lido antes de fim + 2 s: sai no fim dele', () =>
      expect(
        saida([video('10:30:30', '10:30:59', '10:30:31'), videoEm(h('10:30:59'), h('10:31:29'), ms('10:31', 500))], '10:31'),
      ).toBe(ms('10:31:29', -300)));
  });

  it('sabido em x: um fato lido depois da saída não a muda', () =>
    expect(saida([NO_MEIO, video('10:31:10', '10:31:40', '10:31:25')], '10:31')).toBe(ms('10:31:20', -300)));

  describe('a conferência no fim marcado', () => {
    it('troca até 1 s antes do fim previsto conta como o fim', () =>
      expect(saida([NO_MEIO, videoEm(ms('10:31:20', -500), h('10:31:50'), h('10:31:19'))], '10:31')).toBe(ms('10:31:20', -300)));

    it('troca mais de 1 s antes (salto, pausa) empurra a saída para o fim do novo', () =>
      expect(saida([NO_MEIO, video('10:31:05', '10:31:35', '10:31:06')], '10:31')).toBe(ms('10:31:35', -300)));

    it('o vídeo que acabou logo antes do fim marcado espera a leitura do seguinte', () =>
      expect(saida([NO_MEIO, video('10:31:05', '10:31:19', '10:31:06')], '10:31')).toBe(h('10:31:21')));

    it('trocas seguidas empurram de fim em fim e terminam', () =>
      expect(
        saida([NO_MEIO, video('10:31:05', '10:31:35', '10:31:06'), video('10:31:20', '10:31:50', '10:31:21')], '10:31'),
      ).toBe(ms('10:31:50', -300)));
  });

  it('guarda: um vídeo de mais de 10 min é ignorado', () =>
    expect(saida([video('10:25:00', '10:36:00', '10:25:01')], '10:31')).toBe(h('10:31')));

  it('fatos fora de ordem de em valem pela ordem de em', () =>
    expect(saida([video('10:31:05', '10:31:35', '10:31:06'), NO_MEIO], '10:31')).toBe(ms('10:31:35', -300)));

  describe('o limite absoluto: t + o vídeo mais longo + a leitura do seguinte', () => {
    const LIMITE = T.videoMaximoContingenciaMs + T.leituraDoVideoMs;

    it('a posição parada (o fim anda com o relógio, um fato a cada 750 ms por 1 h) não prende a contingência', () => {
      // A lista diz `Running`, mas a posição parou em 10 s de um vídeo de 30 s: cada leitura dá o fim 20 s depois dela.
      const fatos: Fato[] = [];
      for (let em = ms('10:31', -20_000); em <= ms('11:31', -20_000); em += 750) {
        fatos.push(videoEm(em - 10_000, em + 20_000, em));
      }
      expect(saida(fatos, '10:31')).toBe(h('10:31') + LIMITE);
    });

    it('o teto do próximo FIXO, antes do limite, ainda vale', () => {
      const fatos: Fato[] = [];
      for (let em = ms('10:31', -20_000); em <= ms('11:31', -20_000); em += 750) {
        fatos.push(videoEm(em - 10_000, em + 20_000, em));
      }
      expect(saida(fatos, '10:31', CORTE, h('10:35'))).toBe(h('10:35'));
    });
  });
});

describe('videosDaContingencia', () => {
  it('só os fatos de vídeo, em ordem de em (estável nos empates)', () => {
    const a = video('10:30:00', '10:30:30', '10:30:05');
    const b = video('10:29:00', '10:29:30', '10:29:05');
    const c = video('10:30:10', '10:30:40', '10:30:05');
    expect(videosDaContingencia([a, sinal('SRT', true, '10:00'), b, c], T)).toEqual([b, a, c]);
  });

  it('a guarda: 10 min exatos ficam, mais de 10 min saem', () => {
    const exato = video('10:20:00', '10:30:00', '10:20:01');
    const longo = videoEm(h('10:20:00'), ms('10:30:00', 1), h('10:20:01'));
    expect(videosDaContingencia([exato, longo], T)).toEqual([exato]);
  });
});
