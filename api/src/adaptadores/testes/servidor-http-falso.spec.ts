import axios from 'axios';
import { ServidorHttpFalso } from './servidor-http-falso';

describe('ServidorHttpFalso', () => {
  let falso: ServidorHttpFalso;
  let url: string;

  beforeEach(async () => {
    falso = new ServidorHttpFalso();
    url = await falso.iniciar();
  });

  afterEach(async () => {
    await falso.parar();
  });

  it('registra método, caminho e corpo de cada requisição', async () => {
    await axios.post(`${url}/a/b?x=1`, { oi: 'tudo bem' }, { proxy: false });
    await axios.get(`${url}/c`, { proxy: false });

    expect(falso.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([
      ['POST', '/a/b?x=1'],
      ['GET', '/c'],
    ]);
    expect(JSON.parse(falso.requisicoes[0].corpo)).toEqual({ oi: 'tudo bem' });
    expect(falso.requisicoes[1].corpo).toBe('');
    expect(falso.requisicoes[0].em).toBeGreaterThan(0);
  });

  it('responde com o status e o corpo padrão; texto vai como está e objeto vai como JSON', async () => {
    falso.status = 503;
    falso.corpo = { ok: false };

    const resposta = await axios.get(`${url}/`, { proxy: false, validateStatus: () => true });

    expect(resposta.status).toBe(503);
    expect(resposta.data).toEqual({ ok: false });
  });

  it('proximas: cada resposta vale uma vez, em ordem, e depois volta o padrão', async () => {
    falso.proximas({ status: 429, corpo: { parameters: { retry_after: 7 } } }, { status: 400 });

    const respostas = [];
    for (let i = 0; i < 3; i++) respostas.push(await axios.get(`${url}/`, { proxy: false, validateStatus: () => true }));

    expect(respostas.map((r) => r.status)).toEqual([429, 400, 200]);
    expect(respostas[0].data).toEqual({ parameters: { retry_after: 7 } });
  });

  it('atrasoMs adia a resposta; o cliente com timeout menor desiste', async () => {
    falso.atrasoMs = 400;

    await expect(axios.get(`${url}/`, { proxy: false, timeout: 100 })).rejects.toMatchObject({ code: 'ECONNABORTED' });
    expect(falso.requisicoes).toHaveLength(1);
  });

  it('gotejarMs: responde o cabeçalho e segue mandando bytes sem terminar; o cliente com timeout de socket não desiste', async () => {
    falso.gotejarMs = 20;

    const resposta = await axios.get(`${url}/`, { proxy: false, timeout: 100, responseType: 'stream' });
    let bytes = 0;
    await new Promise<void>((resolve) => {
      resposta.data.on('data', (pedaco: Buffer) => {
        bytes += pedaco.length;
        if (bytes >= 8) {
          resposta.data.destroy();
          resolve();
        }
      });
    });

    expect(bytes).toBeGreaterThanOrEqual(8);
  });

  it('conta as requisições simultâneas', async () => {
    falso.atrasoMs = 100;

    await Promise.all([axios.get(`${url}/`, { proxy: false }), axios.get(`${url}/`, { proxy: false })]);

    expect(falso.maxSimultaneas).toBe(2);
    expect(falso.emAtendimento).toBe(0);
  });

  it('parar corta a resposta adiada e é idempotente', async () => {
    falso.atrasoMs = 5000;
    const pendente = axios.get(`${url}/`, { proxy: false }).catch((e: unknown) => e);
    while (falso.requisicoes.length === 0) await new Promise((r) => setImmediate(r));

    await falso.parar();
    await falso.parar();

    expect(await pendente).toBeInstanceOf(Error);
  });
});
