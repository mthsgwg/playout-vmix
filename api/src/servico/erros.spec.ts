import { ArgumentsHost, BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { Registrador } from '../adaptadores/registrador';
import { falhar, FiltroDeErros } from './erros';

/** Um registrador que guarda as linhas, para conferir o que foi (e o que não foi) para o log. */
function registradorDeTeste(): Registrador & { linhas: string[] } {
  const linhas: string[] = [];
  return { linhas, info: (m) => linhas.push(`info: ${m}`), erro: (m) => linhas.push(`erro: ${m}`) };
}

/** O erro que `acao` lança. */
function capturar(acao: () => void): unknown {
  try {
    acao();
  } catch (erro) {
    return erro;
  }
  throw new Error('a ação não lançou nada');
}

/** O que o filtro enxerga de uma requisição Express: método, endereço e a resposta. */
function chamar(filtro: FiltroDeErros, erro: unknown, requisicao = { method: 'GET', originalUrl: '/api/x?q=1' }) {
  const resposta = { status: 0, corpo: undefined as unknown };
  const res = {
    status(codigo: number) {
      resposta.status = codigo;
      return res;
    },
    json(corpo: unknown) {
      resposta.corpo = corpo;
    },
  };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => requisicao }) } as unknown as ArgumentsHost;
  filtro.catch(erro, host);
  return resposta;
}

describe('falhar', () => {
  it.each([400, 404, 409, 422] as const)('lança HttpException %i com { statusCode, message: string[] }', (status) => {
    const lancado = capturar(() => falhar(status, 'deu ruim'));
    expect(lancado).toBeInstanceOf(HttpException);
    expect((lancado as HttpException).getStatus()).toBe(status);
    expect((lancado as HttpException).getResponse()).toEqual({ statusCode: status, message: ['deu ruim'] });
  });

  it('aceita várias linhas', () => {
    const lancado = capturar(() => falhar(422, ['a', 'b'])) as HttpException;
    expect(lancado.getResponse()).toEqual({ statusCode: 422, message: ['a', 'b'] });
  });
});

describe('FiltroDeErros', () => {
  const TOKEN = '123456:TOKEN-SECRETO';
  const URL_SINAL = 'https://monitor.exemplo/ping/CHAVE-SECRETA';
  const CHAT = '-1009876543210';

  it('o erro de falhar passa como está', () => {
    const filtro = new FiltroDeErros(registradorDeTeste());
    const erro = capturar(() => falhar(409, ['conflito um', 'conflito dois']));
    expect(chamar(filtro, erro)).toEqual({
      status: 409,
      corpo: { statusCode: 409, message: ['conflito um', 'conflito dois'] },
    });
  });

  it('HttpException do Nest: texto genérico em português, nunca a mensagem em inglês', () => {
    const filtro = new FiltroDeErros(registradorDeTeste());
    expect(chamar(filtro, new NotFoundException('Cannot GET /api/x')).corpo).toEqual({
      statusCode: 404,
      message: ['rota não encontrada'],
    });
    expect(chamar(filtro, new BadRequestException('Unexpected token } in JSON at position 5')).corpo).toEqual({
      statusCode: 400,
      message: ['requisição inválida (confira se o corpo é um JSON válido)'],
    });
    expect(chamar(filtro, new HttpException('Teapot', 418)).corpo).toEqual({
      statusCode: 418,
      message: ['requisição não atendida'],
    });
  });

  it('erro do body-parser (status 4xx exposto) vira esse status', () => {
    const filtro = new FiltroDeErros(registradorDeTeste());
    const grande = Object.assign(new Error('request entity too large'), { status: 413, statusCode: 413, expose: true });
    expect(chamar(filtro, grande)).toEqual({
      status: 413,
      corpo: { statusCode: 413, message: ['corpo da requisição grande demais'] },
    });
  });

  it('erro que não é HTTP: 500 genérico, e o log não leva pilha nem segredo', () => {
    const log = registradorDeTeste();
    const filtro = new FiltroDeErros(log, [TOKEN, URL_SINAL, CHAT]);
    const erro = new Error(`falhou ao chamar ${URL_SINAL} com ${TOKEN} no chat ${CHAT}`);
    const resposta = chamar(filtro, erro, { method: 'POST', originalUrl: '/api/grades?token=1' });

    expect(resposta).toEqual({ status: 500, corpo: { statusCode: 500, message: ['erro interno do serviço'] } });
    expect(JSON.stringify(resposta)).not.toContain('TOKEN');
    expect(log.linhas).toHaveLength(1);
    expect(log.linhas[0]).toBe('erro: Erro interno em POST /api/grades: Error: falhou ao chamar *** com *** no chat ***');
    for (const segredo of [TOKEN, URL_SINAL, CHAT, 'TOKEN-SECRETO', 'CHAVE-SECRETA']) {
      expect(log.linhas[0]).not.toContain(segredo);
    }
    expect(log.linhas[0]).not.toContain('\n'); // sem a pilha
    expect(log.linhas[0]).not.toContain('erros.spec');
  });

  it('o que se lança sem ser Error também vira 500, sem repetir o valor', () => {
    const log = registradorDeTeste();
    const resposta = chamar(new FiltroDeErros(log, [TOKEN]), `lançado ${TOKEN}`);
    expect(resposta.status).toBe(500);
    expect(log.linhas).toEqual(['erro: Erro interno em GET /api/x: lançaram algo que não é um Error']);
  });

  it('HttpException 5xx também é erro interno (e vai para o log)', () => {
    const log = registradorDeTeste();
    const resposta = chamar(new FiltroDeErros(log), new HttpException('Service Unavailable', 503));
    expect(resposta).toEqual({ status: 500, corpo: { statusCode: 500, message: ['erro interno do serviço'] } });
    expect(log.linhas).toHaveLength(1);
  });

  it('um log que falha não derruba a resposta', () => {
    const log: Registrador = {
      info: () => undefined,
      erro: () => {
        throw new Error('disco cheio');
      },
    };
    expect(chamar(new FiltroDeErros(log), new Error('x')).status).toBe(500);
  });
});
