import { ArgumentsHost, BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { Falha } from '../adaptadores/central-de-avisos';
import { Registrador } from '../adaptadores/registrador';
import { corpoNaoEJson, falhar, FalhaDoServico, FiltroDeErros, INTERVALO_DO_MESMO_ERRO_MS, lerOuFalhar } from './erros';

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

/** O que o filtro enxerga de uma requisição Express: método, endereço, a rota que casou (se casou) e a resposta. */
interface Requisicao {
  method?: string;
  originalUrl?: string;
  route?: { path?: string };
  headers?: Record<string, string>;
  body?: unknown;
}

/** `ordem`, se vier, recebe `'resposta'` quando a resposta sai (o `json`), para conferir o que vem antes do quê. */
function chamar(
  filtro: FiltroDeErros,
  erro: unknown,
  requisicao: Requisicao = { method: 'GET', originalUrl: '/api/x?q=1' },
  ordem: string[] = [],
) {
  const resposta = { status: 0, corpo: undefined as unknown };
  const res = {
    status(codigo: number) {
      resposta.status = codigo;
      return res;
    },
    json(corpo: unknown) {
      resposta.corpo = corpo;
      ordem.push('resposta');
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

describe('lerOuFalhar', () => {
  it('devolve o que a leitura devolve', () => {
    expect(lerOuFalhar(() => ({ itens: [] }))).toEqual({ itens: [] });
  });

  it('o Error da leitura vira o 400 com a linha dele', () => {
    const lancado = capturar(() =>
      lerOuFalhar(() => {
        throw new Error('itens[1].limite: o limite precisa ser depois do início');
      }),
    ) as HttpException;
    expect(lancado).toBeInstanceOf(FalhaDoServico);
    expect(lancado.getStatus()).toBe(400);
    expect(lancado.getResponse()).toEqual({
      statusCode: 400,
      message: ['itens[1].limite: o limite precisa ser depois do início'],
    });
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
      message: ['requisição inválida'],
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

  it.each([
    ['status 5xx', { status: 503, expose: true }],
    ['status 3xx', { status: 302, expose: true }],
    ['status que não é número', { status: '404', expose: true }],
    ['só statusCode 5xx', { statusCode: 500, expose: true }],
    ['sem status', { expose: true }],
  ])('erro exposto com %s não é do cliente: 500 e vai para o log', (_nome, campos) => {
    const log = registradorDeTeste();
    const resposta = chamar(new FiltroDeErros(log), Object.assign(new Error('falhou'), campos));
    expect(resposta).toEqual({ status: 500, corpo: { statusCode: 500, message: ['erro interno do serviço'] } });
    expect(log.linhas).toHaveLength(1);
  });

  it('erro exposto com só statusCode 4xx vale como esse status', () => {
    const erro = Object.assign(new Error('x'), { statusCode: 404, expose: true });
    expect(chamar(new FiltroDeErros(registradorDeTeste()), erro)).toEqual({
      status: 404,
      corpo: { statusCode: 404, message: ['rota não encontrada'] },
    });
  });

  it('erro de biblioteca com status 4xx e sem expose (um AxiosError do vMix) é 500, com uma linha no log', () => {
    const log = registradorDeTeste();
    const resposta = chamar(
      new FiltroDeErros(log),
      Object.assign(new Error('Request failed with status code 404'), { status: 404 }),
    );
    expect(resposta).toEqual({ status: 500, corpo: { statusCode: 500, message: ['erro interno do serviço'] } });
    expect(log.linhas).toEqual(['erro: Erro interno em GET /api/x: Error: Request failed with status code 404']);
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

describe('FiltroDeErros: o 5xx vira relato', () => {
  const SEGREDO = 'ntv_segredo';
  const GET_GRADE = { method: 'GET', originalUrl: '/api/grades/2026-12-19?x=1', route: { path: '/api/grades/:data' } };
  const RESPOSTA_500 = { status: 500, corpo: { statusCode: 500, message: ['erro interno do serviço'] } };

  /** O filtro com a central de mentira e o relógio nas mãos do teste. */
  function comRelatos(segredos: string[] = [SEGREDO]) {
    const falhas: Falha[] = [];
    const relogio = { agora: 0 };
    const filtro = new FiltroDeErros(registradorDeTeste(), segredos, {
      relatar: (falha) => falhas.push(falha),
      relogio: () => relogio.agora,
    });
    return { filtro, falhas, relogio };
  }

  it('500 de um bug: a resposta sai igual e depois um erroNoServico com a rota do Express', () => {
    const falhas: Falha[] = [];
    const filtro = new FiltroDeErros(registradorDeTeste(), ['ntv_segredo'], {
      relatar: (f) => falhas.push(f),
      relogio: () => 0,
    });
    const resposta = chamar(filtro, new TypeError('quebrou ntv_segredo'), {
      method: 'GET',
      originalUrl: '/api/grades/2026-12-19',
      route: { path: '/api/grades/:data' },
    });
    expect(resposta).toEqual({ status: 500, corpo: { statusCode: 500, message: ['erro interno do serviço'] } });
    expect(falhas).toEqual([
      {
        tipo: 'erroNoServico',
        agrupamento: 'TypeError:GET /api/grades/:data',
        detalhe: expect.stringContaining('TypeError: quebrou ***'),
        contexto: { metodo: 'GET', rota: '/api/grades/:data', status: 500 },
      },
    ]);
    expect(falhas[0].detalhe).not.toContain('ntv_segredo');
  });

  it('a pilha vai no detalhe, com os segredos trocados por ***', () => {
    const { filtro, falhas } = comRelatos();
    const erro = new Error(`falhou com ${SEGREDO}`);
    erro.stack = `Error: falhou com ${SEGREDO}\n    at montar (/srv/${SEGREDO}/x.ts:1:1)\n    at rota (/srv/y.ts:2:2)`;

    chamar(filtro, erro, GET_GRADE);

    expect(falhas).toHaveLength(1);
    expect(falhas[0].detalhe).toBe(
      'Error: falhou com ***\n    at montar (/srv/***/x.ts:1:1)\n    at rota (/srv/y.ts:2:2)',
    );
  });

  it('a pilha de um erro de verdade traz a mensagem uma vez só, seguida das linhas "at"', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, new RangeError('fora da faixa'), GET_GRADE);

    const linhas = falhas[0].detalhe.split('\n');
    expect(linhas[0]).toBe('RangeError: fora da faixa');
    expect(linhas[1]).toMatch(/^\s+at /);
    expect(falhas[0].detalhe.split('fora da faixa')).toHaveLength(2);
  });

  it('o erro sem pilha leva só o nome e a mensagem', () => {
    const { filtro, falhas } = comRelatos();
    const erro = new Error('sem pilha');
    erro.stack = undefined;

    chamar(filtro, erro, GET_GRADE);

    expect(falhas[0].detalhe).toBe('Error: sem pilha');
  });

  it('falhar(500, ...) também relata, com as linhas da mensagem no detalhe', () => {
    const { filtro, falhas } = comRelatos();
    const erro = capturar(() => falhar(500, ['o manual valeu mas não foi gravado', `motivo: ${SEGREDO}`]));

    const resposta = chamar(filtro, erro, {
      method: 'POST',
      originalUrl: '/api/no-ar/assumir-manual',
      route: { path: '/api/no-ar/assumir-manual' },
    });

    expect(resposta).toEqual({
      status: 500,
      corpo: { statusCode: 500, message: ['o manual valeu mas não foi gravado', `motivo: ${SEGREDO}`] },
    });
    expect(falhas).toEqual([
      {
        tipo: 'erroNoServico',
        agrupamento: 'FalhaDoServico:POST /api/no-ar/assumir-manual',
        detalhe: 'o manual valeu mas não foi gravado; motivo: ***',
        contexto: { metodo: 'POST', rota: '/api/no-ar/assumir-manual', status: 500 },
      },
    ]);
  });

  it('sem rota (erro antes do roteamento): rota "(sem rota)"', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, new Error('quebrou'), { method: 'GET', originalUrl: '/api/x?q=1' });

    expect(falhas).toHaveLength(1);
    expect(falhas[0].agrupamento).toBe('Error:GET (sem rota)');
    expect(falhas[0].contexto).toEqual({ metodo: 'GET', rota: '(sem rota)', status: 500 });
  });

  it('a rota que não é texto (uma expressão regular) também vira "(sem rota)"', () => {
    const { filtro, falhas } = comRelatos();
    const requisicao = { method: 'GET', originalUrl: '/api/x', route: { path: /^\/api\/x$/ } } as unknown as Requisicao;

    chamar(filtro, new Error('quebrou'), requisicao);

    expect(falhas[0].contexto).toEqual({ metodo: 'GET', rota: '(sem rota)', status: 500 });
  });

  it('o que se lança sem ser Error: nome "Erro" e nada do valor lançado', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, `lançado ${SEGREDO}`, GET_GRADE);

    expect(falhas).toEqual([
      {
        tipo: 'erroNoServico',
        agrupamento: 'Erro:GET /api/grades/:data',
        detalhe: 'lançaram algo que não é um Error',
        contexto: { metodo: 'GET', rota: '/api/grades/:data', status: 500 },
      },
    ]);
  });

  it('o contexto leva só método, rota e status: nunca o caminho com a query, o corpo nem os cabeçalhos', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, new Error('quebrou'), {
      ...GET_GRADE,
      headers: { authorization: 'Bearer abc' },
      body: { senha: 'xyz' },
    });

    expect(Object.keys(falhas[0].contexto ?? {}).sort()).toEqual(['metodo', 'rota', 'status']);
    expect(JSON.stringify(falhas[0])).not.toMatch(/Bearer|xyz|2026-12-19|x=1/);
  });

  it('o mesmo agrupamento a cada 5 s: um relato; passados 10 min, outro', () => {
    const { filtro, falhas, relogio } = comRelatos();

    for (relogio.agora = 0; relogio.agora < INTERVALO_DO_MESMO_ERRO_MS; relogio.agora += 5_000) {
      expect(chamar(filtro, new Error('quebrou'), GET_GRADE)).toEqual(RESPOSTA_500);
    }
    expect(INTERVALO_DO_MESMO_ERRO_MS).toBe(600_000);
    expect(falhas).toHaveLength(1); // das 120 chamadas, a primeira

    relogio.agora = INTERVALO_DO_MESMO_ERRO_MS;
    expect(chamar(filtro, new Error('quebrou'), GET_GRADE)).toEqual(RESPOSTA_500);
    expect(falhas).toHaveLength(2);
  });

  it('o intervalo conta do último relato, não da última ocorrência', () => {
    const { filtro, falhas, relogio } = comRelatos();

    relogio.agora = 0;
    chamar(filtro, new Error('a'), GET_GRADE); // relata
    relogio.agora = INTERVALO_DO_MESMO_ERRO_MS - 1;
    chamar(filtro, new Error('b'), GET_GRADE); // suprimido: não adia o relógio
    relogio.agora = INTERVALO_DO_MESMO_ERRO_MS;
    chamar(filtro, new Error('c'), GET_GRADE); // relata

    expect(falhas).toHaveLength(2);
  });

  it('agrupamentos diferentes (outra rota, outro método, outro erro) relatam cada um o seu', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, new TypeError('a'), GET_GRADE);
    chamar(filtro, new TypeError('a'), { ...GET_GRADE, route: { path: '/api/registro/:data' } });
    chamar(filtro, new TypeError('a'), { ...GET_GRADE, method: 'PUT' });
    chamar(filtro, new RangeError('a'), GET_GRADE);

    expect(falhas.map((f) => f.agrupamento)).toEqual([
      'TypeError:GET /api/grades/:data',
      'TypeError:GET /api/registro/:data',
      'TypeError:PUT /api/grades/:data',
      'RangeError:GET /api/grades/:data',
    ]);
  });

  it('o 500 do falhar e o de um bug na mesma rota agrupam à parte (o nome do erro difere)', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, capturar(() => falhar(500, 'não gravou')), GET_GRADE);
    chamar(filtro, new Error('bug'), GET_GRADE);

    expect(falhas.map((f) => f.agrupamento)).toEqual([
      'FalhaDoServico:GET /api/grades/:data',
      'Error:GET /api/grades/:data',
    ]);
  });

  it('4xx e FalhaDoServico 4xx não relatam', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, capturar(() => falhar(409, 'conflito')), GET_GRADE);
    chamar(filtro, capturar(() => falhar(422, ['a', 'b'])), GET_GRADE);
    chamar(filtro, new NotFoundException('Cannot GET /api/x'), GET_GRADE);
    chamar(filtro, new BadRequestException('Unexpected token'), GET_GRADE);
    chamar(filtro, Object.assign(new Error('grande'), { status: 413, expose: true }), GET_GRADE);

    expect(falhas).toEqual([]);
  });

  it('o relato vem depois da resposta', () => {
    const ordem: string[] = [];
    const filtro = new FiltroDeErros(registradorDeTeste(), [], {
      relatar: () => ordem.push('relato'),
      relogio: () => 0,
    });

    chamar(filtro, new Error('quebrou'), GET_GRADE, ordem);
    chamar(filtro, capturar(() => falhar(500, 'não gravou')), GET_GRADE, ordem);

    expect(ordem).toEqual(['resposta', 'relato', 'resposta', 'relato']);
  });

  it('o relato que falha não derruba a resposta nem o filtro', () => {
    const filtro = new FiltroDeErros(registradorDeTeste(), [], {
      relatar: () => {
        throw new Error('central caiu');
      },
      relogio: () => 0,
    });

    expect(chamar(filtro, new Error('quebrou'), GET_GRADE)).toEqual(RESPOSTA_500);
    expect(chamar(filtro, new Error('quebrou'), GET_GRADE)).toEqual(RESPOSTA_500);
  });

  it('sem `relatar`, só responde e escreve no log', () => {
    const log = registradorDeTeste();

    expect(chamar(new FiltroDeErros(log, [SEGREDO]), new Error('quebrou'), GET_GRADE)).toEqual(RESPOSTA_500);
    expect(log.linhas).toHaveLength(1);
  });

  it('o 500 que o relato conta é o da resposta, mesmo vindo de uma HttpException 5xx', () => {
    const { filtro, falhas } = comRelatos();

    chamar(filtro, new HttpException('Service Unavailable', 503), GET_GRADE);

    expect(falhas[0].contexto).toEqual({ metodo: 'GET', rota: '/api/grades/:data', status: 500 });
    expect(falhas[0].agrupamento).toBe('HttpException:GET /api/grades/:data');
  });
});

describe('corpoNaoEJson', () => {
  /** O que o `next` do Express recebe. */
  function passar(erro: unknown): unknown[] {
    const recebidos: unknown[] = [];
    corpoNaoEJson(erro, {}, {}, (e) => recebidos.push(e));
    return recebidos;
  }

  it('a falha de JSON do body-parser vira o 400 com a dica do JSON', () => {
    const jsonTorto = Object.assign(new SyntaxError('Unexpected end of JSON input'), {
      status: 400,
      statusCode: 400,
      expose: true,
      type: 'entity.parse.failed',
    });
    const [erro, ...resto] = passar(jsonTorto);
    expect(resto).toEqual([]);
    expect(erro).toBeInstanceOf(FalhaDoServico);
    expect((erro as FalhaDoServico).getStatus()).toBe(400);
    expect((erro as FalhaDoServico).getResponse()).toEqual({
      statusCode: 400,
      message: ['requisição inválida (confira se o corpo é um JSON válido)'],
    });
  });

  it('outro erro do body-parser segue como veio (a conexão cortada no meio do corpo não é problema de JSON)', () => {
    const abortada = Object.assign(new Error('request aborted'), {
      status: 400,
      statusCode: 400,
      expose: true,
      type: 'request.aborted',
    });
    expect(passar(abortada)).toEqual([abortada]);
    expect(passar(new Error('x'))).toHaveLength(1);
    expect(passar(undefined)).toEqual([undefined]);
  });
});
