import { Instante } from '../../motor';
import { h } from '../../motor/testes/tempo';
import { Registrador } from '../registrador';
import { DetectorDeSinal, FonteSnapshots, Snapshot } from './detector-de-sinal';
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

/** Imagem em cinza de 100 pixels, todos com o mesmo valor (o PSNR entre duas assim é fácil de prever). */
const cinza = (valor: number): Uint8Array => new Uint8Array(100).fill(valor);

/**
 * Fonte de snapshots roteirizada por input: um texto é um snapshot só com o hash (sem a imagem em cinza, como
 * quando o ffmpeg falha); `null` = o arquivo não apareceu.
 */
class FonteRoteirizada implements FonteSnapshots {
  readonly chamadas: string[] = [];
  private readonly roteiros = new Map<string, Array<string | Snapshot | null>>();

  roteirizar(key: string, ...snapshots: Array<string | Snapshot | null>): this {
    this.roteiros.set(key, [...(this.roteiros.get(key) ?? []), ...snapshots]);
    return this;
  }

  async tirar(inputKey: string): Promise<Snapshot | null> {
    this.chamadas.push(inputKey);
    const fila = this.roteiros.get(inputKey) ?? [];
    if (fila.length === 0) throw new Error(`roteiro de snapshots esgotado para ${inputKey}`);
    const proximo = fila.shift() ?? null;
    return typeof proximo === 'string' ? { hash: proximo, cinza: null } : proximo;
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

  // S1, 2026-12-09: a imagem congelada na origem é recomprimida no envio, e cada snapshot sai um pouco diferente
  // (hash diferente, 53 a 64 dB de PSNR); com a imagem andando, nunca passou de 36 dB.
  it('áudio zero e imagem congelada na origem (hash diferente, PSNR acima do limite): ausente', async () => {
    fonte.roteirizar(SRT, { hash: 'quadro-1', cinza: cinza(128) }, { hash: 'quadro-2', cinza: cinza(129) }); // 48,1 dB
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));

    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(aoMudar).toHaveBeenCalledWith(SRT, false, seg(0));
  });

  it('áudio zero e imagem andando (PSNR abaixo do limite): presente', async () => {
    fonte.roteirizar(SRT, { hash: 'quadro-1', cinza: cinza(100) }, { hash: 'quadro-2', cinza: cinza(110) }); // 28,1 dB
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));

    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(aoMudar).toHaveBeenCalledWith(SRT, true, seg(1));
  });

  it('o limite de PSNR é configurável', async () => {
    fonte.roteirizar(SRT, { hash: 'quadro-1', cinza: cinza(128) }, { hash: 'quadro-2', cinza: cinza(129) }); // 48,1 dB
    const detector = new DetectorDeSinal([SRT], fonte, aoMudar, { limiteImagemIgualDb: 50, log });

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));

    expect(aoMudar).toHaveBeenCalledWith(SRT, true, seg(1));
  });

  it('uma falha do ffmpeg no meio da imagem congelada não decide presente', async () => {
    fonte.roteirizar(
      SRT,
      { hash: 'quadro-1', cinza: cinza(128) },
      { hash: 'quadro-2', cinza: cinza(129) },
      { hash: 'quadro-3', cinza: null }, // o ffmpeg falhou: não há com o que comparar, não decide
      { hash: 'quadro-4', cinza: cinza(128) }, // compara com a imagem em cinza de antes da falha
      { hash: 'quadro-5', cinza: cinza(129) },
    );
    const detector = novo();

    for (let s = 0; s <= 4; s += 1) await detector.observar(ZERADO(), seg(s));

    expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
  });

  it('uma falha do ffmpeg no meio da imagem andando: a próxima compara com a de antes da falha', async () => {
    fonte.roteirizar(
      SRT,
      { hash: 'quadro-1', cinza: cinza(100) },
      { hash: 'quadro-2', cinza: null },
      { hash: 'quadro-3', cinza: cinza(110) }, // 28,1 dB com a de antes da falha
    );
    const detector = novo();

    for (let s = 0; s <= 2; s += 1) await detector.observar(ZERADO(), seg(s));

    expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(2)]]);
  });

  it('sem o ffmpeg, só o hash decide', async () => {
    fonte.roteirizar(SRT, 'quadro-1', 'quadro-2', 'quadro-2');
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(ZERADO(), seg(1));
    expect(aoMudar).toHaveBeenLastCalledWith(SRT, true, seg(1));

    await detector.observar(ZERADO(), seg(2));
    expect(aoMudar).toHaveBeenLastCalledWith(SRT, false, seg(1));
  });

  it('duas falhas seguidas do ffmpeg no meio da imagem congelada não decidem presente', async () => {
    fonte.roteirizar(
      SRT,
      { hash: 'quadro-1', cinza: cinza(128) },
      { hash: 'quadro-2', cinza: cinza(129) },
      { hash: 'quadro-3', cinza: null },
      { hash: 'quadro-4', cinza: null },
      { hash: 'quadro-5', cinza: cinza(128) },
      { hash: 'quadro-6', cinza: cinza(129) },
    );
    const detector = novo();

    for (let s = 0; s <= 5; s += 1) await detector.observar(ZERADO(), seg(s));

    expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
  });

  it('o ffmpeg que para no meio da sequência: nunca presente pelo hash, e 10 s sem imagem comparável é ausente', async () => {
    fonte.roteirizar(SRT, { hash: 'quadro-1', cinza: cinza(128) });
    for (let n = 2; n <= 11; n += 1) fonte.roteirizar(SRT, { hash: `quadro-${n}`, cinza: null });
    const detector = novo();

    for (let s = 0; s <= 9; s += 1) await detector.observar(ZERADO(), seg(s));
    expect(aoMudar).not.toHaveBeenCalled();

    await detector.observar(ZERADO(), seg(10));
    expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
  });

  it('depois que o ffmpeg funcionou uma vez, snapshot sem imagem em cinza nunca decide presente pelo hash', async () => {
    fonte.roteirizar(
      SRT,
      { hash: 'quadro-1', cinza: cinza(128) }, // o ffmpeg funciona nesta máquina
      { hash: 'quadro-2', cinza: null }, // nova sequência de zeros, o ffmpeg falhando desde o começo
      { hash: 'quadro-2', cinza: null }, // o mesmo arquivo: ausente
      { hash: 'quadro-3', cinza: null }, // hash diferente, sem imagem em cinza: não decide
    );
    const detector = novo();

    await detector.observar(ZERADO(), seg(0));
    await detector.observar(COM_AUDIO(), seg(1));
    await detector.observar(ZERADO(), seg(2));
    await detector.observar(ZERADO(), seg(3));
    await detector.observar(ZERADO(), seg(4));

    expect(aoMudar.mock.calls).toEqual([
      [SRT, true, seg(1)],
      [SRT, false, seg(2)],
    ]);
  });

  it('o ffmpeg que volta no meio da sequência: a primeira imagem em cinza vira a referência', async () => {
    fonte.roteirizar(
      SRT,
      { hash: 'quadro-1', cinza: null },
      { hash: 'quadro-2', cinza: cinza(128) }, // não decide
      { hash: 'quadro-3', cinza: cinza(129) }, // 48,1 dB: ausente
    );
    const detector = novo();

    for (let s = 0; s <= 2; s += 1) await detector.observar(ZERADO(), seg(s));

    expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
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
          return { hash: `imagem-${key}`, cinza: null };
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

  describe('aoMudar que lança', () => {
    const recusa = (): never => {
      throw new Error('motor indisponível');
    };

    it('ausente que o aoMudar recusou é entregue de novo na leitura seguinte, com o mesmo em', async () => {
      fonte.roteirizar(SRT, 'imagem-A', 'imagem-A', 'imagem-A');
      aoMudar.mockImplementationOnce(recusa);
      const detector = novo();

      await detector.observar(ZERADO(), seg(0));
      await expect(detector.observar(ZERADO(), seg(1))).resolves.toBeUndefined();

      // Não foi entregue: o detector não pode achar que o motor já sabe.
      expect(detector.pronto).toBe(false);
      expect(log.erro).toHaveBeenCalledTimes(1);
      expect(log.erro.mock.calls[0][0]).toContain('motor indisponível');
      expect(log.erro.mock.calls[0][0]).toContain(SRT);

      await detector.observar(ZERADO(), seg(2));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, false, seg(0)],
        [SRT, false, seg(0)],
      ]);
      expect(detector.pronto).toBe(true);
    });

    it('presente que o aoMudar recusou é entregue na leitura seguinte', async () => {
      aoMudar.mockImplementationOnce(recusa);
      const detector = novo();

      await expect(detector.observar(COM_AUDIO(), seg(0))).resolves.toBeUndefined();
      expect(detector.pronto).toBe(false);
      await detector.observar(COM_AUDIO(), seg(0.25));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, true, seg(0)],
        [SRT, true, seg(0.25)],
      ]);
      expect(detector.pronto).toBe(true);
    });

    it('o em do evento seguinte não é anterior ao último entregue, mesmo depois de uma recusa', async () => {
      aoMudar.mockImplementationOnce(() => undefined).mockImplementationOnce(recusa);
      const detector = novo();

      await detector.observar(COM_AUDIO(), seg(10)); // entregue
      await detector.observar(estado(), seg(9)); // ausente recusado, relógio recuou
      await detector.observar(estado(), seg(11));

      expect(aoMudar.mock.calls.map((c) => c[2])).toEqual([seg(10), seg(10), seg(11)]);
    });

    it('aoMudar que lança sempre: um log só e a entrega acontece assim que voltar a funcionar', async () => {
      aoMudar.mockImplementation(recusa);
      const detector = novo();

      for (let t = 0; t < 1; t += 0.25) await detector.observar(COM_AUDIO(), seg(t));
      expect(aoMudar).toHaveBeenCalledTimes(4);
      expect(log.erro).toHaveBeenCalledTimes(1);

      aoMudar.mockImplementation(() => undefined);
      await detector.observar(COM_AUDIO(), seg(1));
      await detector.observar(COM_AUDIO(), seg(1.25));

      expect(aoMudar).toHaveBeenCalledTimes(5); // entregou e parou
      expect(detector.pronto).toBe(true);
    });

    it('com o aoMudar de um input lançando, observar espera o snapshot do outro e não rejeita', async () => {
      const eventos: string[] = [];
      const lenta: FonteSnapshots = {
        tirar: async (key) => {
          eventos.push(`início ${key}`);
          await new Promise((r) => setTimeout(r, 40));
          eventos.push(`fim ${key}`);
          return { hash: 'imagem-igual', cinza: null };
        },
      };
      aoMudar.mockImplementation(recusa);
      // SRT é o primeiro: o snapshot dele já está no ar quando o aoMudar do segundo input lança.
      const detector = new DetectorDeSinal([SRT, OUTRO], lenta, aoMudar, { log });
      const leitura = (): EstadoVmix => estado(input(SRT, 0, 0), input(OUTRO, 0.1, 0.1));

      await expect(detector.observar(leitura(), seg(0))).resolves.toBeUndefined();
      await expect(detector.observar(leitura(), seg(1))).resolves.toBeUndefined();

      // Cada observar só terminou depois do fim do snapshot em andamento.
      expect(eventos).toEqual([`início ${SRT}`, `fim ${SRT}`, `início ${SRT}`, `fim ${SRT}`]);
      // A decisão do SRT (duas imagens iguais), tomada dentro do snapshot, também chegou ao aoMudar.
      expect(aoMudar).toHaveBeenCalledWith(SRT, false, seg(0));
      expect(aoMudar).toHaveBeenCalledWith(OUTRO, true, seg(1));
    });
  });

  describe('imagem que nunca vem com o áudio zerado', () => {
    const nulos = (n: number): Array<string | null> => Array.from({ length: n }, () => null);
    const avisosSemImagem = (): number => log.erro.mock.calls.filter((c) => /sem imagem para confirmar/i.test(c[0])).length;

    it('depois de 10 s zerado sem nenhum snapshot utilizável: ausente desde o início do zero', async () => {
      fonte.roteirizar(SRT, ...nulos(20));
      const detector = novo();

      for (let t = 0; t < 10; t += 0.25) await detector.observar(ZERADO(), seg(t));
      expect(aoMudar).not.toHaveBeenCalled(); // 10:00:09,75
      expect(detector.pronto).toBe(false);

      await detector.observar(ZERADO(), seg(10));

      expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
      expect(detector.pronto).toBe(true);
      expect(avisosSemImagem()).toBe(1);
      expect(log.erro.mock.calls.find((c) => /sem imagem para confirmar/i.test(c[0]))?.[0]).toContain(SRT);

      for (let t = 10.25; t <= 12; t += 0.25) await detector.observar(ZERADO(), seg(t));
      expect(aoMudar).toHaveBeenCalledTimes(1);
      expect(avisosSemImagem()).toBe(1); // uma vez por sequência
    });

    it('input que estava presente: o em do ausente é o início do zero e não volta antes do presente', async () => {
      fonte.roteirizar(SRT, ...nulos(20));
      const detector = novo();

      await detector.observar(COM_AUDIO(), seg(0));
      for (let t = 1; t <= 11; t += 0.25) await detector.observar(ZERADO(), seg(t));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, true, seg(0)],
        [SRT, false, seg(1)],
      ]);
    });

    it('com um snapshot utilizável no meio (às :05) vale a regra normal, sem ausente por falta de imagem', async () => {
      // :00 a :04 não vêm; :05 e adiante vêm e a imagem anda.
      fonte.roteirizar(SRT, ...nulos(5), 'quadro-1', 'quadro-2', 'quadro-3', 'quadro-4', 'quadro-5', 'quadro-6', 'quadro-7');
      const detector = novo();

      for (let t = 0; t <= 12; t += 0.25) await detector.observar(ZERADO(), seg(t));

      expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(6)]]); // quadro-2 difere do quadro-1
      expect(avisosSemImagem()).toBe(0);
    });

    it('com um snapshot utilizável às :05 e a imagem parada, a regra normal decide ausente desde o início do zero', async () => {
      fonte.roteirizar(SRT, ...nulos(5), 'quadro-A', 'quadro-A');
      const detector = novo();

      for (let t = 0; t <= 6; t += 0.25) await detector.observar(ZERADO(), seg(t));

      expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
      expect(avisosSemImagem()).toBe(0);
    });

    it('o áudio volta antes dos 10 s: nada acontece', async () => {
      fonte.roteirizar(SRT, ...nulos(20));
      const detector = novo();

      await detector.observar(COM_AUDIO(), seg(0));
      for (let t = 1; t < 10.75; t += 0.25) await detector.observar(ZERADO(), seg(t)); // 9,5 s de zero
      await detector.observar(COM_AUDIO(), seg(10.75));
      for (let t = 11; t < 20; t += 0.25) await detector.observar(COM_AUDIO(), seg(t));

      expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(0)]]);
      expect(avisosSemImagem()).toBe(0);
    });

    it('um zero novo depois do áudio voltar conta os 10 s de novo', async () => {
      fonte.roteirizar(SRT, ...nulos(30));
      const detector = novo();

      for (let t = 0; t < 8; t += 0.25) await detector.observar(ZERADO(), seg(t)); // 8 s zerado
      await detector.observar(COM_AUDIO(), seg(8)); // presente em :08
      for (let t = 8.25; t < 17.75; t += 0.25) await detector.observar(ZERADO(), seg(t)); // 9,5 s zerado

      expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(8)]]);
    });

    it('depois do ausente por falta de imagem, a imagem que volta a mexer é presente pela regra normal', async () => {
      fonte.roteirizar(SRT, ...nulos(12), 'quadro-1', 'quadro-2');
      const detector = novo();

      for (let t = 0; t <= 13; t += 0.25) await detector.observar(ZERADO(), seg(t));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, false, seg(0)],
        [SRT, true, seg(13)],
      ]);
    });

    // Revisão final, I2: o prazo conta do último snapshot utilizável da sequência, não só da falta de qualquer um.
    it('sonda da revisão: presente, áudio zerado, um snapshot bom e depois só imagens que não vêm: ausente', async () => {
      fonte.roteirizar(SRT, 'quadro-A', ...nulos(30));
      const detector = novo();

      await detector.observar(COM_AUDIO(), seg(0));
      for (let t = 1; t < 11; t += 0.25) await detector.observar(ZERADO(), seg(t));
      expect(aoMudar.mock.calls).toEqual([[SRT, true, seg(0)]]); // 10:00:10,75: ainda dentro dos 10 s
      await detector.observar(ZERADO(), seg(11));

      expect(aoMudar.mock.calls).toEqual([
        [SRT, true, seg(0)],
        [SRT, false, seg(1)],
      ]);
      expect(avisosSemImagem()).toBe(1);
    });

    it('o prazo conta do último snapshot utilizável (às :05), e o em segue sendo o início do zero', async () => {
      fonte.roteirizar(SRT, ...nulos(5), 'quadro-A', ...nulos(20));
      const detector = novo();

      for (let t = 0; t < 15; t += 0.25) await detector.observar(ZERADO(), seg(t));
      expect(aoMudar).not.toHaveBeenCalled(); // 10:00:14,75: 9,75 s depois do snapshot das :05
      await detector.observar(ZERADO(), seg(15));

      expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
    });

    it('o prazo é configurável (semImagemAusenteAposMs)', async () => {
      fonte.roteirizar(SRT, ...nulos(10));
      const detector = new DetectorDeSinal([SRT], fonte, aoMudar, { semImagemAusenteAposMs: 2000, log });

      await detector.observar(ZERADO(), seg(0));
      await detector.observar(ZERADO(), seg(1.75));
      expect(aoMudar).not.toHaveBeenCalled();
      await detector.observar(ZERADO(), seg(2));

      expect(aoMudar.mock.calls).toEqual([[SRT, false, seg(0)]]);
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
