import { VmixSemResposta } from '../../motor';
import { VmixHttpFalso } from '../testes/vmix-http-falso';
import { ClienteVmix } from './cliente-vmix';
import { InputVmix } from './estado-vmix';

function input(parcial: Partial<InputVmix>): InputVmix {
  return {
    key: 'k',
    number: 1,
    title: 't',
    type: 'Video',
    state: 'Paused',
    posicaoMs: 0,
    duracaoMs: 0,
    meterF1: 0,
    meterF2: 0,
    ...parcial,
  };
}

describe('ClienteVmix', () => {
  let falso: VmixHttpFalso;
  let url: string;

  beforeEach(async () => {
    falso = new VmixHttpFalso();
    url = await falso.iniciar();
  });

  afterEach(async () => {
    await falso.parar();
  });

  it('funcao: manda GET /api/?Function=<Nome>&<Param>=<valor> e o falso registra', async () => {
    const cliente = new ClienteVmix({ url, timeoutMs: 2000 });

    await cliente.funcao('Cut', { Input: 'abc' });

    expect(falso.chamadas).toHaveLength(1);
    expect(falso.chamadas[0]).toMatchObject({ nome: 'Cut', params: { Input: 'abc' } });
    expect(falso.chamadas[0].em).toBeGreaterThan(0);
  });

  it('funcao sem parâmetros e com parâmetro numérico', async () => {
    const cliente = new ClienteVmix({ url, timeoutMs: 2000 });

    await cliente.funcao('StartRecording');
    await cliente.funcao('Fade', { Input: 'abc', Duration: 500 });

    expect(falso.chamadas.map((c) => c.nome)).toEqual(['StartRecording', 'Fade']);
    expect(falso.chamadas[0].params).toEqual({});
    expect(falso.chamadas[1].params).toEqual({ Input: 'abc', Duration: '500' });
  });

  it('valores com espaço, barra invertida, "|", "&", "·" e acento chegam intactos', async () => {
    const cliente = new ClienteVmix({ url, timeoutMs: 2000 });
    const valor = 'Video|D:\\Gravados\\Programa Ação & Cia\\PO·G:item=1·1a2b3c4d.mp4';

    await cliente.funcao('AddInput', { Value: valor });

    expect(falso.chamadas[0].params.Value).toBe(valor);
  });

  it('url com barra no final funciona', async () => {
    const cliente = new ClienteVmix({ url: `${url}/`, timeoutMs: 2000 });

    await cliente.funcao('Cut', { Input: 'abc' });

    expect(falso.chamadas).toHaveLength(1);
  });

  it('função que responde 500: rejeita com o nome da função na mensagem', async () => {
    falso.falhar('Cut');
    const cliente = new ClienteVmix({ url, timeoutMs: 2000 });

    await expect(cliente.funcao('Cut', { Input: 'abc' })).rejects.toThrow(/Cut/);
    await expect(cliente.funcao('Cut', { Input: 'abc' })).rejects.toThrow(/500/);
  });

  it('vMix que não responde (travado): rejeita no timeout, em menos de 600 ms, e o ciclo seguinte tenta de novo', async () => {
    falso.travar(1000);
    const cliente = new ClienteVmix({ url, timeoutMs: 200 });

    const inicio = Date.now();
    await expect(cliente.funcao('Cut', { Input: 'abc' })).rejects.toThrow(/Cut/);
    expect(Date.now() - inicio).toBeLessThan(600);

    falso.travar(0);
    await expect(cliente.funcao('Cut', { Input: 'abc' })).resolves.toBeUndefined();
    expect(falso.chamadas).toHaveLength(2);
  });

  it('vMix que não responde: a leitura do estado também rejeita no timeout', async () => {
    falso.travar(1000);
    const cliente = new ClienteVmix({ url, timeoutMs: 200 });

    const inicio = Date.now();
    await expect(cliente.estado()).rejects.toThrow(/estado/);
    expect(Date.now() - inicio).toBeLessThan(600);
  });

  it('vMix fora do ar (conexão recusada): rejeita com o nome da função', async () => {
    const cliente = new ClienteVmix({ url, timeoutMs: 2000 });
    await falso.parar();

    await expect(cliente.funcao('Cut', { Input: 'abc' })).rejects.toThrow(/Cut/);
    await expect(cliente.estado()).rejects.toThrow(/estado/);
  });

  it('estado: lê o XML do falso', async () => {
    falso.inputs = [
      input({ key: 'k1', number: 1, title: 'SRT  5000', type: 'SRT', state: 'Running', meterF1: 0.5, meterF2: 0.25 }),
      input({ key: 'k2', number: 2, title: 'a.mp4', duracaoMs: 60000, posicaoMs: 1500 }),
    ];
    falso.ativo = 2;
    falso.gravando = true;
    const cliente = new ClienteVmix({ url, timeoutMs: 2000 });

    const estado = await cliente.estado();

    // O falso manda o shortTitle como o vMix: igual ao título, fora das listas.
    expect(estado.inputs).toEqual(falso.inputs.map((i) => ({ ...i, shortTitle: i.title })));
    expect(estado.ativo).toBe(2);
    expect(estado.externo).toBe(true);
    expect(estado.gravando).toBe(true);
    expect(falso.chamadas).toHaveLength(0);
  });

  it('HTTP_PROXY apontando para uma porta morta não desvia as chamadas ao vMix local', async () => {
    const guardado = { HTTP_PROXY: process.env.HTTP_PROXY, http_proxy: process.env.http_proxy };
    process.env.HTTP_PROXY = 'http://127.0.0.1:1';
    process.env.http_proxy = 'http://127.0.0.1:1';
    try {
      const cliente = new ClienteVmix({ url, timeoutMs: 2000 });

      await expect(cliente.funcao('Cut', { Input: 'abc' })).resolves.toBeUndefined();
      await expect(cliente.estado()).resolves.toMatchObject({ versao: '29.0.0.49' });
      expect(falso.chamadas).toHaveLength(1);
    } finally {
      for (const [nome, valor] of Object.entries(guardado)) {
        if (valor === undefined) delete process.env[nome];
        else process.env[nome] = valor;
      }
    }
  });

  describe('VmixSemResposta (o vMix não respondeu) e erro comum (o vMix respondeu que não)', () => {
    it('timeout: VmixSemResposta, na função e no estado', async () => {
      falso.travar(1000);
      const cliente = new ClienteVmix({ url, timeoutMs: 100 });

      await expect(cliente.funcao('Cut', { Input: 'abc' })).rejects.toBeInstanceOf(VmixSemResposta);
      await expect(cliente.estado()).rejects.toBeInstanceOf(VmixSemResposta);
      await expect(cliente.estado()).rejects.toThrow(/vMix estado: sem resposta em 100 ms/);
    });

    it('HTTP 5xx: VmixSemResposta, com o nome da função e o status', async () => {
      falso.falhar('Cut');
      const cliente = new ClienteVmix({ url, timeoutMs: 2000 });

      const erro = await cliente.funcao('Cut', { Input: 'abc' }).catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(VmixSemResposta);
      expect((erro as Error).message).toBe('vMix função Cut: HTTP 500');
    });

    it('conexão recusada (vMix fechado): VmixSemResposta', async () => {
      const cliente = new ClienteVmix({ url, timeoutMs: 2000 });
      await falso.parar();

      await expect(cliente.funcao('Cut', { Input: 'abc' })).rejects.toBeInstanceOf(VmixSemResposta);
      await expect(cliente.estado()).rejects.toBeInstanceOf(VmixSemResposta);
    });

    it('HTTP 4xx: erro comum (o vMix respondeu)', async () => {
      // O vMix falso responde 404 fora de /api.
      const cliente = new ClienteVmix({ url: `${url}/outro`, timeoutMs: 2000 });

      const erro = await cliente.funcao('Cut', { Input: 'abc' }).catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(Error);
      expect(erro).not.toBeInstanceOf(VmixSemResposta);
      expect((erro as Error).message).toBe('vMix função Cut: HTTP 404');
    });
  });

  it('timeout padrão é 2000 ms', async () => {
    falso.travar(4000);
    const cliente = new ClienteVmix({ url });

    const inicio = Date.now();
    await expect(cliente.funcao('Cut', { Input: 'abc' })).rejects.toThrow(/Cut/);
    const gasto = Date.now() - inicio;

    expect(gasto).toBeGreaterThanOrEqual(1900);
    expect(gasto).toBeLessThan(3500);
  });
});
