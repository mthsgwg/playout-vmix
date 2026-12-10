import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { falhaDaApi, falhaDeRede, instalarApiFalsa } from '@/testes/api-falsa';
import { enviar, ler, mensagensDoErro, statusDoErro } from './cliente';

const capturar = async (promessa: Promise<unknown>): Promise<unknown> => {
  try {
    await promessa;
  } catch (erro) {
    return erro;
  }
  throw new Error('devia ter falhado');
};

describe('cliente da API', () => {
  it('POST sem corpo vai com Content-Type JSON e {}', async () => {
    const falsa = instalarApiFalsa({ 'POST /grades/2026-12-12/armar': () => ({ ok: true }) });
    await enviar('post', '/grades/2026-12-12/armar');
    expect(String(falsa.chamadas[0].headers['Content-Type'])).toContain('application/json');
    expect(falsa.chamadas[0].corpo).toEqual({});
  });

  it('PUT e DELETE também vão com Content-Type JSON e o corpo', async () => {
    const falsa = instalarApiFalsa({
      'PUT /modelos/6': () => ({ ok: true }),
      'DELETE /grades/2026-12-12': () => ({ ok: true }),
    });
    await enviar('put', '/modelos/6', { itens: [], gravacoes: [], versao: null });
    await enviar('delete', '/grades/2026-12-12');
    expect(falsa.chamadas.map((c) => `${c.metodo} ${c.url}`)).toEqual(['PUT /modelos/6', 'DELETE /grades/2026-12-12']);
    for (const chamada of falsa.chamadas) expect(String(chamada.headers['Content-Type'])).toContain('application/json');
    expect(falsa.chamadas[0].corpo).toEqual({ itens: [], gravacoes: [], versao: null });
    expect(falsa.chamadas[1].corpo).toEqual({});
  });

  it('todo pedido do cliente leva X-Playout: 1 (as rotas de arquivos só aceitam quem o manda)', async () => {
    const falsa = instalarApiFalsa({
      'GET /arquivos': () => ({ pasta: null }),
      'POST /no-ar/retomar': () => ({ ok: true }),
      'PUT /modelos/6': () => ({ ok: true }),
      'DELETE /grades/2026-12-12': () => ({ ok: true }),
    });
    await ler('/arquivos');
    await enviar('post', '/no-ar/retomar');
    await enviar('put', '/modelos/6', {});
    await enviar('delete', '/grades/2026-12-12');
    expect(falsa.chamadas).toHaveLength(4);
    for (const chamada of falsa.chamadas) expect(chamada.headers['X-Playout']).toBe('1');
    // O Content-Type do `enviar` continua junto com o cabeçalho novo.
    expect(String(falsa.chamadas[1].headers['Content-Type'])).toContain('application/json');
  });

  it('enviar devolve o corpo da resposta', async () => {
    instalarApiFalsa({ 'POST /no-ar/retomar': () => ({ retomado: true }) });
    await expect(enviar<{ retomado: boolean }>('post', '/no-ar/retomar')).resolves.toEqual({ retomado: true });
  });

  it('ler devolve o corpo e manda os parâmetros na consulta', async () => {
    const falsa = instalarApiFalsa({
      'GET /grades': ({ params }) => [{ data: params.de, ate: params.ate }],
    });
    const lista = await ler<Array<{ data: string; ate: string }>>('/grades', { de: '2026-12-07', ate: '2026-12-13' });
    expect(lista).toEqual([{ data: '2026-12-07', ate: '2026-12-13' }]);
    expect(falsa.chamadas[0]).toMatchObject({ metodo: 'GET', url: '/grades' });
  });

  it('o prazo de cada pedido é de 10 s, ou o que a chamada pedir', async () => {
    const falsa = instalarApiFalsa({ 'GET /a': () => 1, 'POST /b': () => 2 });
    await ler('/a');
    await ler('/a', undefined, { timeoutMs: 30_000 });
    await enviar('post', '/b', {}, { timeoutMs: 45_000 });
    expect(falsa.chamadas.map((c) => c.timeout)).toEqual([10_000, 30_000, 45_000]);
  });

  it('mensagens do erro: as da API, ou "não respondeu"', async () => {
    instalarApiFalsa({
      'PUT /modelos/6': () => {
        throw falhaDaApi(400, ['a', 'b']);
      },
      'GET /no-ar': () => {
        throw falhaDeRede();
      },
    });
    const daApi = await capturar(enviar('put', '/modelos/6', {}));
    expect(mensagensDoErro(daApi)).toEqual(['a', 'b']);
    expect(statusDoErro(daApi)).toBe(400);

    const semResposta = await capturar(ler('/no-ar'));
    expect(mensagensDoErro(semResposta)).toEqual(['o serviço do playout não respondeu']);
    expect(statusDoErro(semResposta)).toBeNull();
  });

  it('erro de rede de verdade, vindo do axios sem resposta, é "não respondeu"', async () => {
    const erro = new AxiosError('timeout of 10000ms exceeded', AxiosError.ECONNABORTED);
    expect(mensagensDoErro(erro)).toEqual(['o serviço do playout não respondeu']);
    expect(statusDoErro(erro)).toBeNull();
  });

  it('resposta sem o formato da API (a web aberta sem o serviço, um proxy): diz o código', async () => {
    instalarApiFalsa({
      'GET /a': () => {
        throw falhaDaApi(502, []);
      },
      'GET /b': () => {
        throw falhaDaApi(500, []);
      },
    });
    expect(mensagensDoErro(await capturar(ler('/a')))).toEqual(['o serviço do playout não respondeu']);
    expect(mensagensDoErro(await capturar(ler('/b')))).toEqual(['o serviço do playout respondeu com erro 500']);
  });

  it('o que não é erro do axios vira um texto, nunca explode', () => {
    expect(mensagensDoErro(new Error('x quebrou'))).toEqual(['erro inesperado: x quebrou']);
    expect(mensagensDoErro('qualquer coisa')).toEqual(['erro inesperado']);
    expect(statusDoErro(new Error('x'))).toBeNull();
  });

  it('rota que a API falsa não conhece falha alto, com a rota no texto', async () => {
    instalarApiFalsa({});
    const erro = await capturar(ler('/nao-existe'));
    expect(statusDoErro(erro)).toBe(404);
    expect(mensagensDoErro(erro)[0]).toContain('GET /nao-existe');
  });
});
