import { Instante } from '../../motor';
import { h } from '../../motor/testes/tempo';
import { Registrador } from '../registrador';
import { DetectorDeSinal, FonteSnapshots } from './detector-de-sinal';
import { EstadoVmix, InputVmix } from './estado-vmix';

const SRT = 'k-srt';
const OUTRO = 'k-outro';

function input(key: string, meterF1 = 0, meterF2 = meterF1): InputVmix {
  return {
    key,
    number: 1,
    title: key,
    type: 'SRT',
    state: 'Running',
    posicaoMs: 0,
    duracaoMs: 0,
    meterF1,
    meterF2,
  };
}

function estado(...inputs: InputVmix[]): EstadoVmix {
  return { versao: '29', edicao: '4K', inputs, ativo: null, externo: true, gravando: false };
}

const COM_AUDIO = (key = SRT): EstadoVmix => estado(input(key, 0.0006, 0.0007));
const ZERADO = (key = SRT): EstadoVmix => estado(input(key, 0, 0));

const T0 = h('10:00:00');
/** Instante `s` segundos depois de 10:00:00. */
const seg = (s: number): Instante => T0 + Math.round(s * 1000);

/** Fonte de snapshots com os hashes roteirizados por input; `null` = o arquivo não apareceu. */
class FonteRoteirizada implements FonteSnapshots {
  readonly chamadas: string[] = [];
  private readonly roteiros = new Map<string, Array<string | null>>();

  roteirizar(key: string, ...hashes: Array<string | null>): this {
    this.roteiros.set(key, [...(this.roteiros.get(key) ?? []), ...hashes]);
    return this;
  }

  async tirar(inputKey: string): Promise<string | null> {
    this.chamadas.push(inputKey);
    const fila = this.roteiros.get(inputKey) ?? [];
    if (fila.length === 0) throw new Error(`roteiro de snapshots esgotado para ${inputKey}`);
    return fila.shift() ?? null;
  }
}

function registradorEspiao(): { [K in keyof Registrador]: jest.Mock } {
  return { info: jest.fn(), erro: jest.fn() };
}

describe('DetectorDeSinal', () => {
  let fonte: FonteRoteirizada;
  let aoMudar: jest.Mock;
  let log: ReturnType<typeof registradorEspiao>;

  beforeEach(() => {
    fonte = new FonteRoteirizada();
    aoMudar = jest.fn();
    log = registradorEspiao();
  });

  const novo = (inputs: string[] = [SRT], opcoes: { intervaloSnapshotMs?: number } = {}): DetectorDeSinal =>
    new DetectorDeSinal(inputs, fonte, aoMudar, { ...opcoes, log });

  it('áudio presente: presente na primeira leitura e pronto', async () => {
    const detector = novo();
    expect(detector.pronto).toBe(false);

    await detector.observar(COM_AUDIO(), h('10:00:00'));

    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(aoMudar).toHaveBeenCalledWith(SRT, true, h('10:00:00'));
    expect(detector.pronto).toBe(true);
    expect(fonte.chamadas).toEqual([]);
  });

  it.each([
    ['só o medidor 1', 0.001, 0],
    ['só o medidor 2', 0, 0.001],
  ])('qualquer medidor acima de zero é sinal (%s)', async (_nome, f1, f2) => {
    await novo().observar(estado(input(SRT, f1, f2)), h('10:00:00'));

    expect(aoMudar).toHaveBeenCalledWith(SRT, true, h('10:00:00'));
    expect(fonte.chamadas).toEqual([]);
  });

  it('áudio presente repetido não chama aoMudar de novo', async () => {
    const detector = novo();

    await detector.observar(COM_AUDIO(), seg(0));
    await detector.observar(COM_AUDIO(), seg(0.25));
    await detector.observar(COM_AUDIO(), seg(0.5));

    expect(aoMudar).toHaveBeenCalledTimes(1);
  });

  it('áudio zero e duas imagens iguais: ausente desde o início do zero', async () => {
    fonte.roteirizar(SRT, 'imagem-A', 'imagem-A');
    const detector = novo();

    await detector.observar(ZERADO(), h('10:00:00'));
    expect(aoMudar).not.toHaveBeenCalled();
    expect(detector.pronto).toBe(false);

    await detector.observar(ZERADO(), h('10:00:01'));

    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(aoMudar).toHaveBeenCalledWith(SRT, false, h('10:00:00'));
    expect(detector.pronto).toBe(true);
  });

  it('o zero conta desde a primeira leitura zerada, não desde o primeiro snapshot que apareceu', async () => {
    fonte.roteirizar(SRT, null, 'imagem-A', 'imagem-A');
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));
    await detector.observar(ZERADO(), seg(2));

    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(aoMudar).toHaveBeenCalledWith(SRT, false, seg(0));
  });

  it('áudio zero por 2 s com imagem mudando: continua presente (como às 14:40:34 no S1)', async () => {
    fonte.roteirizar(SRT, 'quadro-1', 'quadro-2', 'quadro-3');
    const detector = novo();

    await detector.observar(COM_AUDIO(), seg(0));
    // O áudio zera por 2 s, a leitura é a cada 250 ms, e a imagem continua andando.
    for (let t = 10; t <= 12; t += 0.25) await detector.observar(ZERADO(), seg(t));
    await detector.observar(COM_AUDIO(), seg(12.25));

    expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(0)]]);
    expect(fonte.chamadas).toHaveLength(3);
    expect(detector.pronto).toBe(true);
  });

  it('sem decisão anterior, imagem que muda no zero é presente na segunda imagem', async () => {
    fonte.roteirizar(SRT, 'imagem-A', 'imagem-B');
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));

    expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(1)]]);
    expect(detector.pronto).toBe(true);
  });

  it('o zero que acaba esquece a sequência: a imagem igual de antes não vira ausente', async () => {
    fonte.roteirizar(SRT, 'imagem-A', 'imagem-A', 'imagem-A');
    const detector = novo();

    await detector.observar(ZERADO(), seg(0)); // primeira imagem da sequência
    await detector.observar(COM_AUDIO(), seg(0.25)); // presente: esquece a sequência
    await detector.observar(ZERADO(), seg(1)); // nova sequência: primeira imagem, sem comparar com a velha

    expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(0.25)]]);

    await detector.observar(ZERADO(), seg(2)); // agora sim, duas iguais na sequência nova

    expect(aoMudar.mock.calls).toEqual([
      [SRT, true, seg(0.25)],
      [SRT, false, seg(1)],
    ]);
  });

  it('áudio que pisca não faz mais de um snapshot por segundo', async () => {
    fonte.roteirizar(SRT, 'imagem-A', 'imagem-B');
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(COM_AUDIO(), seg(0.25));
    await detector.observar(ZERADO(), seg(0.5));
    await detector.observar(COM_AUDIO(), seg(0.75));
    await detector.observar(ZERADO(), seg(1));

    expect(fonte.chamadas).toHaveLength(2);
  });

  it('snapshot que não aparece não decide', async () => {
    fonte.roteirizar(SRT, null, null, null);
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));
    await detector.observar(ZERADO(), seg(2));

    expect(aoMudar).not.toHaveBeenCalled();
    expect(detector.pronto).toBe(false);
    expect(fonte.chamadas).toHaveLength(3);
    expect(log.erro).toHaveBeenCalled();
  });

  it('snapshot que não aparece mantém o estado decidido (presente continua presente)', async () => {
    fonte.roteirizar(SRT, null, null, null, null);
    const detector = novo();

    await detector.observar(COM_AUDIO(), seg(0));
    for (let t = 1; t <= 4; t += 1) await detector.observar(ZERADO(), seg(t));

    expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(0)]]);
  });

  it('snapshot que falha no meio da sequência não conta como imagem igual', async () => {
    fonte.roteirizar(SRT, 'imagem-A', null, 'imagem-A');
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));
    expect(aoMudar).not.toHaveBeenCalled();

    await detector.observar(ZERADO(), seg(2));

    // A e A (o null no meio não decide nem quebra a sequência): ausente desde o início do zero.
    expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
  });

  it('fonte que lança é tratada como snapshot que não apareceu', async () => {
    const quebrada: FonteSnapshots = {
      tirar: async () => {
        throw new Error('disco sumiu');
      },
    };
    const detector = new DetectorDeSinal([SRT], quebrada, aoMudar, { log });

    await expect(detector.observar(ZERADO(), seg(0))).resolves.toBeUndefined();

    expect(aoMudar).not.toHaveBeenCalled();
    expect(log.erro).toHaveBeenCalledTimes(1);
    expect(log.erro.mock.calls[0][0]).toContain('disco sumiu');
  });

  it('snapshots só com o áudio zerado e no máximo um por segundo', async () => {
    fonte.roteirizar(SRT, 'imagem-A', 'imagem-B', 'imagem-C');
    const detector = novo();
    const acumulado: number[] = [];

    // Leituras a cada 250 ms: 1 s com áudio, depois 2 s zerado.
    for (let t = 0; t < 1; t += 0.25) {
      await detector.observar(COM_AUDIO(), seg(t));
      acumulado.push(fonte.chamadas.length);
    }
    for (let t = 1; t < 3; t += 0.25) {
      await detector.observar(ZERADO(), seg(t));
      acumulado.push(fonte.chamadas.length);
    }

    // Nenhum com áudio; um na primeira leitura zerada (1,0 s) e outro um segundo depois (2,0 s).
    expect(acumulado).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it('respeita o intervalo de snapshot configurado', async () => {
    fonte.roteirizar(SRT, 'imagem-A', 'imagem-B', 'imagem-C');
    const detector = novo([SRT], { intervaloSnapshotMs: 500 });

    for (let t = 0; t < 1.5; t += 0.25) await detector.observar(ZERADO(), seg(t));

    expect(fonte.chamadas).toHaveLength(3);
  });

  it('input que sumiu do vMix: ausente', async () => {
    const detector = novo();
    await detector.observar(COM_AUDIO(), seg(0));

    await detector.observar(estado(), seg(1));

    expect(aoMudar.mock.calls).toEqual([
      [SRT, true, seg(0)],
      [SRT, false, seg(1)],
    ]);
    expect(fonte.chamadas).toEqual([]);
  });

  it('input que nunca apareceu no vMix: ausente na primeira leitura e pronto', async () => {
    const detector = novo();

    await detector.observar(estado(input('k-outro-input', 1, 1)), seg(0));

    expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
    expect(detector.pronto).toBe(true);
  });

  it('volta do áudio depois de ausente: presente', async () => {
    fonte.roteirizar(SRT, 'imagem-A', 'imagem-A');
    const detector = novo();
    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));

    await detector.observar(COM_AUDIO(), seg(5));

    expect(aoMudar.mock.calls).toEqual([
      [SRT, false, seg(0)],
      [SRT, true, seg(5)],
    ]);
  });

  describe('depois de ausente, com o áudio ainda zerado', () => {
    it('continua tirando snapshots, no máximo um por intervalo, e imagem que volta a mexer é presente', async () => {
      fonte.roteirizar(SRT, 'imagem-A', 'imagem-A', 'imagem-B', 'imagem-C');
      const detector = novo();

      for (let t = 0; t <= 3; t += 0.25) await detector.observar(ZERADO(), seg(t));

      expect(fonte.chamadas).toHaveLength(4);
      expect(aoMudar.mock.calls).toEqual([
        [SRT, false, seg(0)], // A e A
        [SRT, true, seg(2)], // B é diferente de A, o anterior
      ]); // C diferente de B: continua presente, sem evento novo
    });

    it('compara com o snapshot anterior, não com o primeiro', async () => {
      fonte.roteirizar(SRT, 'imagem-A', 'imagem-B', 'imagem-A', 'imagem-A');
      const detector = novo();

      await detector.observar(ZERADO(), seg(0));
      await detector.observar(ZERADO(), seg(1)); // B != A: presente
      await detector.observar(ZERADO(), seg(2)); // A != B: continua presente (igual ao primeiro não conta)
      expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(1)]]);

      await detector.observar(ZERADO(), seg(3)); // A == A: parou de novo

      expect(aoMudar.mock.calls).toEqual([
        [SRT, true, seg(1)],
        [SRT, false, seg(2)],
      ]);
    });
  });

  describe('o em dos eventos de um input nunca volta no tempo', () => {
    it('imagem A às :00, B às :01 e B de novo às :02: ausente em :01, nunca em :00', async () => {
      fonte.roteirizar(SRT, 'imagem-A', 'imagem-B', 'imagem-B');
      const detector = novo();

      await detector.observar(ZERADO(), h('10:00:00'));
      await detector.observar(ZERADO(), h('10:00:01'));
      await detector.observar(ZERADO(), h('10:00:02'));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, true, h('10:00:01')],
        [SRT, false, h('10:00:01')],
      ]);
    });

    it('input que estava ausente, mexeu (presente) e congelou de novo: o segundo ausente não é anterior ao presente', async () => {
      fonte.roteirizar(SRT, 'imagem-A', 'imagem-A', 'imagem-B', 'imagem-B');
      const detector = novo();

      for (let t = 0; t <= 3; t += 1) await detector.observar(ZERADO(), seg(t));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, false, seg(0)],
        [SRT, true, seg(2)],
        [SRT, false, seg(2)],
      ]);
      const ems = aoMudar.mock.calls.map((c) => c[2] as number);
      expect(ems).toEqual([...ems].sort((a, b) => a - b));
    });

    it('relógio que recua não faz o em voltar', async () => {
      const detector = novo();
      await detector.observar(COM_AUDIO(), seg(10));

      await detector.observar(estado(), seg(9));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, true, seg(10)],
        [SRT, false, seg(10)],
      ]);
    });
  });

  describe('vários inputs', () => {
    it('cada input tem a sua sequência e o pronto espera todos', async () => {
      fonte.roteirizar(SRT, 'a', 'a').roteirizar(OUTRO, 'x', 'y');
      const detector = novo([SRT, OUTRO]);
      const dois = (): EstadoVmix => estado(input(SRT, 0, 0), input(OUTRO, 0, 0));

      await detector.observar(dois(), seg(0));
      expect(detector.pronto).toBe(false);
      await detector.observar(dois(), seg(1));

      expect(detector.pronto).toBe(true);
      expect(aoMudar).toHaveBeenCalledTimes(2);
      expect(aoMudar).toHaveBeenCalledWith(SRT, false, seg(0));
      expect(aoMudar).toHaveBeenCalledWith(OUTRO, true, seg(1));
    });

    it('os snapshots de inputs diferentes na mesma observar saem em paralelo', async () => {
      const eventos: string[] = [];
      const lenta: FonteSnapshots = {
        tirar: async (key) => {
          eventos.push(`início ${key}`);
          await new Promise((r) => setTimeout(r, 40));
          eventos.push(`fim ${key}`);
          return `imagem-${key}`;
        },
      };
      const detector = new DetectorDeSinal([SRT, OUTRO], lenta, aoMudar, { log });

      await detector.observar(estado(input(SRT, 0, 0), input(OUTRO, 0, 0)), seg(0));

      // Se fossem em série, o início de OUTRO viria depois do fim de SRT.
      expect(eventos.slice(0, 2)).toEqual([`início ${SRT}`, `início ${OUTRO}`]);
      expect(eventos.slice(2).sort()).toEqual([`fim ${OUTRO}`, `fim ${SRT}`].sort());
    });

    it('um input sem áudio e outro zerado: só o zerado tira snapshot', async () => {
      fonte.roteirizar(OUTRO, 'a');
      const detector = novo([SRT, OUTRO]);

      await detector.observar(estado(input(SRT, 0.1, 0.1), input(OUTRO, 0, 0)), seg(0));

      expect(fonte.chamadas).toEqual([OUTRO]);
      expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(0)]]);
    });
  });

  describe('log', () => {
    it('"snapshot não apareceu" sai uma vez por sequência de zero, não a cada tentativa', async () => {
      fonte.roteirizar(SRT, null, null, null, null);
      const detector = novo();

      for (let t = 0; t <= 3; t += 1) await detector.observar(ZERADO(), seg(t));

      expect(fonte.chamadas).toHaveLength(4);
      expect(log.erro).toHaveBeenCalledTimes(1);
      expect(log.erro.mock.calls[0][0]).toContain(SRT);
      expect(log.erro.mock.calls[0][0]).toMatch(/snapshot/i);
    });

    it('uma nova sequência de zero (depois de voltar o áudio) loga de novo', async () => {
      fonte.roteirizar(SRT, null, null, null);
      const detector = novo();

      await detector.observar(ZERADO(), seg(0));
      await detector.observar(ZERADO(), seg(1));
      expect(log.erro).toHaveBeenCalledTimes(1);

      await detector.observar(COM_AUDIO(), seg(2));
      await detector.observar(ZERADO(), seg(3));

      expect(log.erro).toHaveBeenCalledTimes(2);
    });

    it('é uma vez por input', async () => {
      fonte.roteirizar(SRT, null, null).roteirizar(OUTRO, null, null);
      const detector = novo([SRT, OUTRO]);
      const dois = (): EstadoVmix => estado(input(SRT, 0, 0), input(OUTRO, 0, 0));

      await detector.observar(dois(), seg(0));
      await detector.observar(dois(), seg(1));

      expect(log.erro).toHaveBeenCalledTimes(2);
    });
  });
});
