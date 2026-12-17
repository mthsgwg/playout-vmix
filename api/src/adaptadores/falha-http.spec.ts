import { AxiosError, AxiosHeaders, InternalAxiosRequestConfig } from 'axios';
import { motivoDaFalha } from './falha-http';

const SEGREDO = 'gc:senha-do-ntv-gc';
const config = { url: `http://${SEGREDO}@ntv.exemplo:3100/api/operador/gcs-padrao`, headers: new AxiosHeaders() } as InternalAxiosRequestConfig;

function falha(codigo?: string, status?: number): AxiosError {
  const resposta = status === undefined ? undefined : { status, statusText: '', data: '', headers: {}, config };
  return new AxiosError(`falhou em ${config.url}`, codigo, config, undefined, resposta);
}

describe('motivoDaFalha', () => {
  it('resposta com status: HTTP <status>', () => {
    expect(motivoDaFalha(falha('ERR_BAD_RESPONSE', 500), 10_000)).toBe('HTTP 500');
  });

  it.each(['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'])('%s: sem resposta no tempo do timeout', (codigo) => {
    expect(motivoDaFalha(falha(codigo), 1000)).toBe('sem resposta em 1000 ms');
  });

  it('outro código de rede: o próprio código', () => {
    expect(motivoDaFalha(falha('ECONNREFUSED'), 1000)).toBe('ECONNREFUSED');
  });

  it('nunca devolve a URL nem a mensagem do erro, que podem trazer segredo', () => {
    for (const erro of [falha('ECONNREFUSED'), falha('ERR_BAD_RESPONSE', 404), falha(), new Error(`quebrou ${config.url}`), config.url]) {
      expect(motivoDaFalha(erro, 1000)).not.toContain(SEGREDO);
    }
    expect(motivoDaFalha(falha(), 1000)).toBe('falha de rede');
    expect(motivoDaFalha(new Error(`quebrou ${config.url}`), 1000)).toBe('falha de rede');
  });
});
