import { AdaptadorGc } from './ntv-gc';
import { isolarProxyDoAmbiente } from './testes/proxy-do-ambiente';
import { ServidorHttpFalso } from './testes/servidor-http-falso';

describe('AdaptadorGc', () => {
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

  it('entrar: POST {url}/operador/gcs-padrao/{id}/on-air', async () => {
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

    await gc.entrar('u1');

    expect(falso.requisicoes).toHaveLength(1);
    expect(falso.requisicoes[0]).toMatchObject({ metodo: 'POST', caminho: '/api/operador/gcs-padrao/u1/on-air', corpo: '' });
  });

  it('sair: POST {url}/operador/gcs-padrao/{id}/off-air', async () => {
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

    await gc.sair('u1');

    expect(falso.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([['POST', '/api/operador/gcs-padrao/u1/off-air']]);
  });

  it('barra no fim da URL configurada não vira barra dupla', async () => {
    const gc = new AdaptadorGc({ url: `${url}/api///`, timeoutMs: 1000 });

    await gc.entrar('u1');

    expect(falso.requisicoes[0].caminho).toBe('/api/operador/gcs-padrao/u1/on-air');
  });

  it('o id vai codificado no caminho (encodeURIComponent)', async () => {
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

    await gc.entrar('a/b c?x=1#y');
    await gc.sair('5f0e8a3c-7d2b-4c1e-9a6f-0b1c2d3e4f5a');

    expect(falso.requisicoes.map((r) => r.caminho)).toEqual([
      '/api/operador/gcs-padrao/a%2Fb%20c%3Fx%3D1%23y/on-air',
      '/api/operador/gcs-padrao/5f0e8a3c-7d2b-4c1e-9a6f-0b1c2d3e4f5a/off-air',
    ]);
  });

  it('resposta fora de 2xx rejeita, dizendo a operação, o id e o status', async () => {
    falso.status = 500;
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

    await expect(gc.entrar('u1')).rejects.toThrow('NTV-GC entrar u1: HTTP 500');
    await expect(gc.sair('u1')).rejects.toThrow('NTV-GC sair u1: HTTP 500');
  });

  it('404 também rejeita (GC que não existe não pode parecer no ar)', async () => {
    falso.status = 404;
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

    await expect(gc.entrar('u1')).rejects.toThrow('HTTP 404');
  });

  it('atraso de 1500 ms com timeoutMs 200 rejeita no prazo', async () => {
    falso.atrasoMs = 1500;
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 200 });
    const inicio = Date.now();

    await expect(gc.entrar('u1')).rejects.toThrow('NTV-GC entrar u1: sem resposta em 200 ms');

    expect(Date.now() - inicio).toBeLessThan(1000);
  });

  it('resposta que pinga bytes sem terminar também estoura no prazo (o tempo total é limitado)', async () => {
    falso.gotejarMs = 20;
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 300 });
    const inicio = Date.now();

    await expect(gc.entrar('u1')).rejects.toThrow('NTV-GC entrar u1: sem resposta em 300 ms');

    expect(Date.now() - inicio).toBeLessThan(1500);
  });

  it('servidor fora: rejeita com o código de rede', async () => {
    await falso.parar();
    const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

    await expect(gc.entrar('u1')).rejects.toThrow(/NTV-GC entrar u1: ECONNREFUSED/);
  });

  describe('listar', () => {
    const lista = [
      { id: 'u1', nome: 'Lower third', template: 'LT.gtzip', valores: { titulo: 'x' }, ativo: true },
      { id: 'u2', nome: null, template: 'Bug.gtzip', valores: {}, ativo: false },
    ];

    it('listar: GET {url}/gcs-padrao devolve id, nome e ativo de cada GC', async () => {
      falso.corpo = lista;
      const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

      const gcs = await gc.listar();

      expect(falso.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([['GET', '/api/gcs-padrao']]);
      expect(gcs).toEqual([
        { id: 'u1', nome: 'Lower third', ativo: true },
        { id: 'u2', nome: null, ativo: false },
      ]);
    });

    it('lista vazia é uma lista vazia; barra no fim da URL não vira barra dupla', async () => {
      falso.corpo = [];
      const gc = new AdaptadorGc({ url: `${url}/api///`, timeoutMs: 1000 });

      await expect(gc.listar()).resolves.toEqual([]);

      expect(falso.requisicoes[0].caminho).toBe('/api/gcs-padrao');
    });

    it('resposta fora de 2xx rejeita com o status', async () => {
      falso.status = 500;
      const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

      await expect(gc.listar()).rejects.toThrow('NTV-GC listar: HTTP 500');
    });

    it.each([
      ['não é uma lista', { gcs: [] }],
      ['é um texto', 'ok'],
      ['GC sem id', [{ nome: 'x', ativo: true }]],
      ['GC com ativo que não é verdadeiro ou falso', [{ id: 'u1', nome: 'x', ativo: 'sim' }]],
      ['GC com nome que não é texto', [{ id: 'u1', nome: 7, ativo: true }]],
    ])('resposta que %s rejeita, sem repetir o que veio', async (_caso, corpo) => {
      falso.corpo = corpo;
      const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

      const erro = (await gc.listar().catch((e: Error) => e)) as Error;

      expect(erro.message).toBe('NTV-GC listar: resposta fora do formato esperado');
    });

    it('atraso além do timeout rejeita no prazo; servidor fora rejeita com o código de rede', async () => {
      falso.atrasoMs = 1500;
      const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 200 });
      const inicio = Date.now();

      await expect(gc.listar()).rejects.toThrow('NTV-GC listar: sem resposta em 200 ms');
      expect(Date.now() - inicio).toBeLessThan(1000);

      await falso.parar();
      await expect(gc.listar()).rejects.toThrow(/NTV-GC listar: ECONNREFUSED/);
    });
  });

  it('não usa o proxy do ambiente: o NTV-GC é local', async () => {
    const proxy = new ServidorHttpFalso();
    ambiente.usarProxy(await proxy.iniciar());
    try {
      const gc = new AdaptadorGc({ url: `${url}/api`, timeoutMs: 1000 });

      await gc.entrar('u1');

      expect(falso.requisicoes).toHaveLength(1);
      expect(proxy.requisicoes).toHaveLength(0);
    } finally {
      await proxy.parar();
    }
  });
});
