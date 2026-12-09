import { InfoArquivo } from './arquivos';
import { CacheDeDuracoes } from './duracoes';
import { LeitorDeMidia } from './leitor-de-midia';

const a: InfoArquivo = { caminho: 'D:\\P\\a.mp4', modificadoEm: 1, tamanho: 10 };
const b: InfoArquivo = { caminho: 'D:\\P\\b.mp4', modificadoEm: 1, tamanho: 10 };
const c: InfoArquivo = { caminho: 'D:\\P\\c.mp4', modificadoEm: 1, tamanho: 10 };

/** Deixa rodar tudo que está pronto para rodar (as continuações das promessas já resolvidas). */
const virada = (): Promise<void> => new Promise((resolver) => setImmediate(resolver));

/** Um leitor em que cada leitura fica presa até o teste a soltar (ou a fazer falhar). */
function midiaPresa() {
  const pedidos: Array<{ caminho: string; soltar(ms: number): void; falhar(erro: Error): void }> = [];
  const midia = {
    duracaoMs: jest.fn(
      (caminho: string) =>
        new Promise<number>((soltar, falhar) => {
          pedidos.push({ caminho, soltar, falhar });
        }),
    ),
  } satisfies LeitorDeMidia;
  return { midia, pedidos };
}

describe('CacheDeDuracoes', () => {
  it('lê uma vez por arquivo e versão', async () => {
    const midia = { duracaoMs: jest.fn(async () => 1000) };
    const cache = new CacheDeDuracoes(midia);
    await cache.duracaoMs(a);
    await cache.duracaoMs(a);
    expect(midia.duracaoMs).toHaveBeenCalledTimes(1);
    expect(midia.duracaoMs).toHaveBeenCalledWith(a.caminho);
    expect(cache.emCache(a)).toBe(1000);
    await cache.duracaoMs({ ...a, tamanho: 11 });
    expect(midia.duracaoMs).toHaveBeenCalledTimes(2);
    await cache.duracaoMs({ ...a, modificadoEm: 2 });
    expect(midia.duracaoMs).toHaveBeenCalledTimes(3);
  });

  it('emCache: nulo para o que ainda não foi lido, sem ler', () => {
    const midia = { duracaoMs: jest.fn(async () => 1000) };
    expect(new CacheDeDuracoes(midia).emCache(a)).toBeNull();
    expect(midia.duracaoMs).not.toHaveBeenCalled();
  });

  it('um ffprobe por vez', async () => {
    const { midia, pedidos } = midiaPresa();
    const cache = new CacheDeDuracoes(midia);
    const lidas = [cache.duracaoMs(a), cache.duracaoMs(b), cache.duracaoMs(c)];

    await virada();
    expect(pedidos.map((p) => p.caminho)).toEqual([a.caminho]);
    pedidos[0].soltar(1000);
    await virada();
    expect(pedidos.map((p) => p.caminho)).toEqual([a.caminho, b.caminho]);
    pedidos[1].soltar(2000);
    await virada();
    expect(pedidos.map((p) => p.caminho)).toEqual([a.caminho, b.caminho, c.caminho]);
    pedidos[2].soltar(3000);

    expect(await Promise.all(lidas)).toEqual([1000, 2000, 3000]);
  });

  it('o mesmo arquivo pedido duas vezes ao mesmo tempo lê uma vez', async () => {
    const { midia, pedidos } = midiaPresa();
    const cache = new CacheDeDuracoes(midia);
    const primeira = cache.duracaoMs(a);
    const segunda = cache.duracaoMs({ ...a });

    await virada();
    expect(pedidos).toHaveLength(1);
    pedidos[0].soltar(1000);

    expect(await Promise.all([primeira, segunda])).toEqual([1000, 1000]);
    expect(midia.duracaoMs).toHaveBeenCalledTimes(1);
  });

  it('falha não fica guardada: o próximo pedido lê de novo', async () => {
    const midia = { duracaoMs: jest.fn<Promise<number>, [string]>() };
    midia.duracaoMs.mockRejectedValueOnce(new Error('arquivo corrompido')).mockResolvedValue(1000);
    const cache = new CacheDeDuracoes(midia);

    await expect(cache.duracaoMs(a)).rejects.toThrow('arquivo corrompido');
    expect(cache.emCache(a)).toBeNull();
    expect(await cache.duracaoMs(a)).toBe(1000);
    expect(midia.duracaoMs).toHaveBeenCalledTimes(2);
  });

  it('a falha de um arquivo na fila não trava os outros, e quem esperava o mesmo recebe a falha', async () => {
    const { midia, pedidos } = midiaPresa();
    const cache = new CacheDeDuracoes(midia);
    const ruim = cache.duracaoMs(a);
    const ruimDeNovo = cache.duracaoMs(a);
    const boa = cache.duracaoMs(b);
    // As falhas são esperadas abaixo; sem isto o Node acusaria uma rejeição sem tratador enquanto o teste solta o resto.
    const falhas = Promise.allSettled([ruim, ruimDeNovo]);

    await virada();
    pedidos[0].falhar(new Error('arquivo corrompido'));
    await virada();
    expect(pedidos.map((p) => p.caminho)).toEqual([a.caminho, b.caminho]);
    pedidos[1].soltar(2000);

    expect(await boa).toBe(2000);
    expect((await falhas).map((f) => f.status)).toEqual(['rejected', 'rejected']);
    expect(cache.emCache(a)).toBeNull();
    expect(cache.emCache(b)).toBe(2000);
  });

  it('passou do máximo: o mais velho sai', async () => {
    const midia = { duracaoMs: jest.fn(async (caminho: string) => caminho.length * 100) };
    const cache = new CacheDeDuracoes(midia, 2);
    await cache.duracaoMs(a);
    await cache.duracaoMs(b);
    await cache.duracaoMs(c);

    expect(cache.emCache(a)).toBeNull();
    expect(cache.emCache(b)).toEqual(expect.any(Number));
    expect(cache.emCache(c)).toEqual(expect.any(Number));
  });
});
