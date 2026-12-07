import { Registrador } from './registrador';
import { SinalDeVida } from './sinal-de-vida';
import { isolarProxyDoAmbiente } from './testes/proxy-do-ambiente';
import { ServidorHttpFalso } from './testes/servidor-http-falso';

function logFalso(): { log: Registrador; linhas: string[] } {
  const linhas: string[] = [];
  return { log: { info: (m) => linhas.push(m), erro: (m) => linhas.push(m) }, linhas };
}

describe('SinalDeVida', () => {
  const ambiente = isolarProxyDoAmbiente();
  let falso: ServidorHttpFalso;
  let url: string;

  beforeEach(async () => {
    falso = new ServidorHttpFalso();
    url = await falso.iniciar();
  });

  afterEach(async () => {
    await falso.parar();
  });

  it('pulsar: GET na URL, com o caminho e a consulta configurados', async () => {
    const { log, linhas } = logFalso();
    const sinal = new SinalDeVida({ url: `${url}/ping/abc-123?origem=playout`, log });

    await sinal.pulsar();

    expect(falso.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([['GET', '/ping/abc-123?origem=playout']]);
    expect(linhas).toEqual([]);
  });

  it('servidor fora: resolve e registra no log, sem a URL', async () => {
    await falso.parar();
    const { log, linhas } = logFalso();
    const sinal = new SinalDeVida({ url: `${url}/ping/chave-secreta`, log });

    await expect(sinal.pulsar()).resolves.toBeUndefined();

    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toContain('Sinal de vida');
    expect(linhas[0]).toContain('ECONNREFUSED');
    expect(linhas[0]).not.toContain('chave-secreta');
  });

  it('resposta fora de 2xx: resolve e registra o status', async () => {
    falso.status = 500;
    const { log, linhas } = logFalso();
    const sinal = new SinalDeVida({ url: `${url}/ping`, log });

    await expect(sinal.pulsar()).resolves.toBeUndefined();

    expect(linhas).toEqual([expect.stringContaining('HTTP 500')]);
  });

  it('sem resposta no timeout: resolve e registra', async () => {
    falso.atrasoMs = 1000;
    const { log, linhas } = logFalso();
    const sinal = new SinalDeVida({ url: `${url}/ping`, timeoutMs: 150, log });
    const inicio = Date.now();

    await expect(sinal.pulsar()).resolves.toBeUndefined();

    expect(Date.now() - inicio).toBeLessThan(800);
    expect(linhas).toEqual([expect.stringContaining('sem resposta em 150 ms')]);
  });

  it('resposta que pinga bytes sem terminar também estoura no prazo (o tempo total é limitado)', async () => {
    falso.gotejarMs = 20;
    const { log, linhas } = logFalso();
    const sinal = new SinalDeVida({ url: `${url}/ping`, timeoutMs: 300, log });
    const inicio = Date.now();

    await sinal.pulsar();

    expect(Date.now() - inicio).toBeLessThan(1500);
    expect(linhas).toEqual([expect.stringContaining('sem resposta em 300 ms')]);
  });

  it('sem log configurado, falhar não quebra', async () => {
    await falso.parar();
    const sinal = new SinalDeVida({ url: `${url}/ping` });

    await expect(sinal.pulsar()).resolves.toBeUndefined();
  });

  it('log que lança não faz o pulso rejeitar', async () => {
    falso.status = 500;
    const sinal = new SinalDeVida({
      url: `${url}/ping`,
      log: {
        info: () => undefined,
        erro: () => {
          throw new Error('disco cheio');
        },
      },
    });

    await expect(sinal.pulsar()).resolves.toBeUndefined();
  });

  it('usa o proxy do ambiente (a emissora pode precisar dele para sair para a internet)', async () => {
    const proxy = new ServidorHttpFalso();
    ambiente.usarProxy(await proxy.iniciar());
    try {
      const sinal = new SinalDeVida({ url: 'http://monitor.invalido.test/ping/abc' });

      await sinal.pulsar();

      expect(proxy.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([['GET', 'http://monitor.invalido.test/ping/abc']]);
    } finally {
      await proxy.parar();
    }
  });
});
