import { Aviso } from '../motor';
import { Registrador } from './registrador';
import { AvisosNoLog, AvisosTelegram } from './telegram';
import { isolarProxyDoAmbiente } from './testes/proxy-do-ambiente';
import { ServidorHttpFalso } from './testes/servidor-http-falso';

const TOKEN = '123456:AAE-segredo_do_bot';
const CHAT = '-1001234567890';
const CAMINHO = `/bot${TOKEN}/sendMessage`;

const aviso = (texto: string, em = 0): Aviso => ({ chave: texto, texto, em, tipo: 'falhou' });

function logFalso(): { log: Registrador; linhas: string[]; erros: string[]; infos: string[] } {
  const erros: string[] = [];
  const infos: string[] = [];
  const linhas: string[] = [];
  return {
    log: {
      info: (m) => {
        infos.push(m);
        linhas.push(m);
      },
      erro: (m) => {
        erros.push(m);
        linhas.push(m);
      },
    },
    linhas,
    erros,
    infos,
  };
}

const textos = (falso: ServidorHttpFalso): string[] => falso.requisicoes.map((r) => (JSON.parse(r.corpo) as { text: string }).text);
const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function ate(condicao: () => boolean, limiteMs = 3000): Promise<void> {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > limiteMs) throw new Error('a condição não se cumpriu a tempo');
    await esperar(5);
  }
}

describe('AvisosTelegram', () => {
  const ambiente = isolarProxyDoAmbiente();
  let falso: ServidorHttpFalso;
  let url: string;
  let log: ReturnType<typeof logFalso>;

  const criar = (extras: Partial<ConstructorParameters<typeof AvisosTelegram>[0]> = {}): AvisosTelegram =>
    new AvisosTelegram({ token: TOKEN, chatId: CHAT, urlBase: url, log: log.log, ...extras });

  beforeEach(async () => {
    falso = new ServidorHttpFalso();
    url = await falso.iniciar();
    log = logFalso();
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await falso.parar();
  });

  describe('envio', () => {
    it('dois avisos ⇒ dois sendMessage na ordem, com chat_id e text em JSON', async () => {
      const avisos = criar();

      await avisos.enviar(aviso('10h00 — um'));
      await avisos.enviar(aviso('10h05 — dois'));
      await avisos.esvaziar(0);

      expect(falso.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([
        ['POST', CAMINHO],
        ['POST', CAMINHO],
      ]);
      expect(falso.requisicoes.map((r) => JSON.parse(r.corpo))).toEqual([
        { chat_id: CHAT, text: '10h00 — um' },
        { chat_id: CHAT, text: '10h05 — dois' },
      ]);
      expect(String(falso.requisicoes[0].cabecalhos['content-type'])).toContain('application/json');
      expect(avisos.pendentes).toBe(0);
      // M5: cada aviso também fica no log (info); o envio que deu certo não escreve mais nada.
      expect(log.linhas).toEqual(['Aviso: 10h00 — um', 'Aviso: 10h05 — dois']);
    });

    it('enviar só enfileira: resolve na hora, sem tocar a rede', async () => {
      falso.atrasoMs = 2000;
      const avisos = criar();

      await avisos.enviar(aviso('a'));
      await avisos.enviar(aviso('b'));

      expect(avisos.pendentes).toBe(2);
      expect(falso.requisicoes).toHaveLength(0);
    });

    it('urlBase com barra no fim não vira barra dupla', async () => {
      const avisos = criar({ urlBase: `${url}//` });

      await avisos.enviar(aviso('a'));
      await avisos.esvaziar(0);

      expect(falso.requisicoes[0].caminho).toBe(CAMINHO);
    });

    it('sem urlBase usa a API do Telegram (a URL padrão só é checada pela configuração; aqui não sai da máquina)', () => {
      const avisos = new AvisosTelegram({ token: TOKEN, chatId: CHAT });

      expect(avisos.pendentes).toBe(0);
    });

    it('um esvaziar só manda o que estava na fila, inclusive o que chegou durante o envio, na ordem', async () => {
      falso.atrasoMs = 100;
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      const andamento = avisos.esvaziar(0);
      await ate(() => falso.requisicoes.length === 1);
      await avisos.enviar(aviso('b'));
      await andamento;

      expect(textos(falso)).toEqual(['a', 'b']);
      expect(avisos.pendentes).toBe(0);
    });
  });

  describe('servidor fora (foco 3)', () => {
    it('500 ⇒ os dois ficam na fila; voltando, esvaziar depois do intervalo manda os dois na ordem', async () => {
      falso.status = 500;
      const avisos = criar();
      await avisos.enviar(aviso('a'));
      await avisos.enviar(aviso('b'));

      await avisos.esvaziar(0);
      expect(avisos.pendentes).toBe(2);
      expect(textos(falso)).toEqual(['a']); // para no primeiro erro

      falso.status = 200;
      await avisos.esvaziar(4999); // ainda dentro dos 5 s
      expect(falso.requisicoes).toHaveLength(1);

      await avisos.esvaziar(5000);
      expect(textos(falso)).toEqual(['a', 'a', 'b']);
      expect(avisos.pendentes).toBe(0);
    });

    it('o intervalo dobra a cada falha seguida: 5 s, 10 s, 20 s, 40 s, e fica em 60 s', async () => {
      falso.status = 500;
      const avisos = criar();
      await avisos.enviar(aviso('a'));
      let agora = 1_000_000;
      const esperas: number[] = [];

      for (let falha = 1; falha <= 7; falha++) {
        const antes = falso.requisicoes.length;
        await avisos.esvaziar(agora);
        expect(falso.requisicoes).toHaveLength(antes + 1);
        const espera = Math.min(5000 * 2 ** (falha - 1), 60_000);
        esperas.push(espera);
        await avisos.esvaziar(agora + espera - 1); // um milissegundo antes: nada
        expect(falso.requisicoes).toHaveLength(antes + 1);
        agora += espera;
      }

      expect(esperas).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
    });

    it('depois de um sucesso a contagem de falhas zera: a falha seguinte espera 5 s de novo', async () => {
      const avisos = criar();
      falso.proximas({ status: 500 }, { status: 500 }, { status: 200 }, { status: 500 });
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(0); // falha 1 ⇒ 5 s
      await avisos.esvaziar(5000); // falha 2 ⇒ 10 s
      await avisos.esvaziar(15_000); // sucesso
      expect(avisos.pendentes).toBe(0);

      await avisos.enviar(aviso('b'));
      await avisos.esvaziar(15_001); // falha (de novo a primeira) ⇒ 5 s
      const antes = falso.requisicoes.length;
      await avisos.esvaziar(20_000);
      expect(falso.requisicoes).toHaveLength(antes);
      await avisos.esvaziar(20_001);
      expect(falso.requisicoes).toHaveLength(antes + 1);
    });

    it('sem resposta no timeout: o aviso fica na fila e esvaziar resolve', async () => {
      falso.atrasoMs = 1000;
      const avisos = criar({ timeoutMs: 150 });
      await avisos.enviar(aviso('a'));
      const inicio = Date.now();

      await expect(avisos.esvaziar(0)).resolves.toBeUndefined();

      expect(Date.now() - inicio).toBeLessThan(800);
      expect(avisos.pendentes).toBe(1);
    });

    it('resposta que pinga bytes sem terminar também estoura no prazo: esvaziar não fica preso', async () => {
      falso.gotejarMs = 20;
      const avisos = criar({ timeoutMs: 300 });
      await avisos.enviar(aviso('a'));
      const inicio = Date.now();

      await avisos.esvaziar(0);

      expect(Date.now() - inicio).toBeLessThan(1500);
      expect(avisos.pendentes).toBe(1);
      expect(log.erros).toEqual([expect.stringContaining('sem resposta em 300 ms')]);
    });

    it('avisos enfileirados durante a queda ficam em ordem e saem todos depois', async () => {
      falso.status = 500;
      const avisos = criar();
      await avisos.enviar(aviso('1'));
      await avisos.esvaziar(0);
      await avisos.enviar(aviso('2'));
      await avisos.enviar(aviso('3'));
      await avisos.esvaziar(5000);
      falso.status = 200;
      falso.requisicoes.length = 0;

      await avisos.esvaziar(15_000);

      expect(textos(falso)).toEqual(['1', '2', '3']);
    });

    it('volta do servidor: uma linha de info, e a queda seguinte volta a registrar', async () => {
      falso.proximas({ status: 500 }, { status: 200 }, { status: 500 });
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(0);
      await avisos.esvaziar(5000);
      expect(log.erros).toHaveLength(1);
      // M5: a linha do próprio aviso vem antes; a da volta do servidor é uma só.
      expect(log.infos).toEqual(['Aviso: a', 'Telegram: voltou a responder; 0 aviso(s) na fila']);

      await avisos.enviar(aviso('b'));
      await avisos.esvaziar(5001);
      expect(log.erros).toHaveLength(2);
    });
  });

  describe('fila com limite', () => {
    it('limiteFila 2 e três avisos ⇒ o primeiro é descartado, com log do texto', async () => {
      const avisos = criar({ limiteFila: 2 });

      await avisos.enviar(aviso('10h00 — primeiro'));
      await avisos.enviar(aviso('10h01 — segundo'));
      await avisos.enviar(aviso('10h02 — terceiro'));

      expect(avisos.pendentes).toBe(2);
      expect(log.erros).toEqual([expect.stringContaining('10h00 — primeiro')]);
      expect(log.erros[0]).toMatch(/fila.*cheia|descartad/i);

      await avisos.esvaziar(0);

      expect(textos(falso)).toEqual(['10h01 — segundo', '10h02 — terceiro']);
    });

    it('o limite padrão é 1000: o 1001º aviso descarta o mais antigo', async () => {
      const avisos = criar();

      for (let i = 0; i < 1001; i++) await avisos.enviar(aviso(`aviso ${i}`));

      expect(avisos.pendentes).toBe(1000);
      expect(log.erros).toEqual([expect.stringContaining('aviso 0')]);
    });

    it('o aviso em envio que a fila cheia descartou não leva consigo o seguinte (envio com sucesso)', async () => {
      falso.proximas({ status: 200, atrasoMs: 150 });
      const avisos = criar({ limiteFila: 1 });
      await avisos.enviar(aviso('a'));

      const andamento = avisos.esvaziar(0);
      await ate(() => falso.requisicoes.length === 1);
      await avisos.enviar(aviso('b')); // fila cheia: descarta o `a`, que está no ar
      await andamento;

      expect(textos(falso)).toEqual(['a', 'b']);
      expect(avisos.pendentes).toBe(0);
    });

    it('o aviso em envio que a fila cheia descartou não leva consigo o seguinte (envio com falha)', async () => {
      falso.proximas({ status: 500, atrasoMs: 150 });
      const avisos = criar({ limiteFila: 1 });
      await avisos.enviar(aviso('a'));

      const andamento = avisos.esvaziar(0);
      await ate(() => falso.requisicoes.length === 1);
      await avisos.enviar(aviso('b'));
      await andamento;

      expect(avisos.pendentes).toBe(1);
      falso.requisicoes.length = 0;
      await avisos.esvaziar(5000);
      expect(textos(falso)).toEqual(['b']);
    });
  });

  describe('429', () => {
    it('retry_after: 7 ⇒ nada antes de 7 s', async () => {
      falso.proximas({ status: 429, corpo: { ok: false, error_code: 429, parameters: { retry_after: 7 } } });
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(1000);
      expect(falso.requisicoes).toHaveLength(1);

      await avisos.esvaziar(7999); // 1000 + 7000 - 1
      await avisos.esvaziar(5000); // o backoff normal (5 s) não vale: o Telegram pediu 7 s
      expect(falso.requisicoes).toHaveLength(1);
      expect(avisos.pendentes).toBe(1);

      await avisos.esvaziar(8000);
      expect(textos(falso)).toEqual(['a', 'a']);
      expect(avisos.pendentes).toBe(0);
    });

    it('429 sem retry_after válido cai no backoff normal', async () => {
      falso.proximas({ status: 429, corpo: 'Too Many Requests' }, { status: 429, corpo: { parameters: { retry_after: -3 } } });
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(0);
      await avisos.esvaziar(4999);
      expect(falso.requisicoes).toHaveLength(1);
      await avisos.esvaziar(5000);
      expect(falso.requisicoes).toHaveLength(2);
      await avisos.esvaziar(14_999); // segunda falha: 10 s
      expect(falso.requisicoes).toHaveLength(2);
      await avisos.esvaziar(15_000);
      expect(falso.requisicoes).toHaveLength(3);
    });
  });

  describe('rejeição permanente de uma mensagem (400)', () => {
    it('400 na primeira ⇒ ela é descartada com log (sem o token) e a segunda ainda é enviada', async () => {
      falso.proximas({ status: 400, corpo: { ok: false, error_code: 400, description: 'Bad Request: message is too long' } });
      const avisos = criar();
      await avisos.enviar(aviso('10h00 — grande demais'));
      await avisos.enviar(aviso('10h01 — normal'));

      await avisos.esvaziar(0);

      expect(textos(falso)).toEqual(['10h00 — grande demais', '10h01 — normal']);
      expect(avisos.pendentes).toBe(0);
      expect(log.erros).toHaveLength(1);
      expect(log.erros[0]).toContain('10h00 — grande demais');
      expect(log.erros[0]).toContain('message is too long');
      expect(log.linhas.join('\n')).not.toContain(TOKEN);
    });

    it('400 não abre espera: o próximo esvaziar já pode mandar o que veio depois', async () => {
      falso.proximas({ status: 400 });
      const avisos = criar();
      await avisos.enviar(aviso('a'));
      await avisos.esvaziar(0);
      await avisos.enviar(aviso('b'));

      await avisos.esvaziar(1);

      expect(textos(falso)).toEqual(['a', 'b']);
    });

    it.each([401, 403, 404])('%i (token ou chat errado) ⇒ a fila fica e vale o backoff normal', async (status) => {
      falso.status = status;
      const avisos = criar();
      await avisos.enviar(aviso('a'));
      await avisos.enviar(aviso('b'));

      await avisos.esvaziar(0);
      await avisos.esvaziar(1000); // dentro dos 5 s: nada
      expect(falso.requisicoes).toHaveLength(1);
      await avisos.esvaziar(5000);
      await avisos.esvaziar(15_000);
      await avisos.esvaziar(35_000);

      expect(falso.requisicoes).toHaveLength(4);
      expect(avisos.pendentes).toBe(2);
    });

    it.each([401, 403, 404])('%i ⇒ exatamente uma linha de log em várias tentativas', async (status) => {
      falso.status = status;
      const avisos = criar();
      await avisos.enviar(aviso('a'));
      await avisos.enviar(aviso('b'));
      // M5: as linhas dos próprios avisos (uma por `enviar`) não contam; o que se mede são as falhas de envio.
      log.linhas.length = 0;

      for (const agora of [0, 1000, 5000, 15_000, 35_000, 95_000, 155_000]) await avisos.esvaziar(agora);

      expect(falso.requisicoes.length).toBeGreaterThanOrEqual(5);
      expect(log.linhas).toHaveLength(1);
      expect(log.linhas[0]).toContain(`HTTP ${status}`);
      expect(log.linhas[0]).not.toContain(TOKEN);
    });

    it('a falha seguida muda de motivo ⇒ registra de novo, uma vez por motivo', async () => {
      falso.proximas({ status: 500 }, { status: 500 }, { status: 401 }, { status: 401 });
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      for (const agora of [0, 5000, 15_000, 35_000]) await avisos.esvaziar(agora);

      expect(log.erros).toHaveLength(2);
      expect(log.erros[0]).toContain('HTTP 500');
      expect(log.erros[1]).toContain('HTTP 401');
    });
  });

  describe('o token é segredo', () => {
    const cenarios: Array<[string, (f: ServidorHttpFalso) => Promise<void> | void, Partial<ConstructorParameters<typeof AvisosTelegram>[0]>]> = [
      ['500', (f) => void (f.status = 500), {}],
      ['timeout', (f) => void (f.atrasoMs = 800), { timeoutMs: 100 }],
      ['conexão recusada', (f) => f.parar(), {}],
      ['401', (f) => void (f.status = 401), {}],
      ['429', (f) => void f.proximas({ status: 429, corpo: { parameters: { retry_after: 1 } } }), {}],
    ];

    it.each(cenarios)('nenhuma linha de log contém o token: %s', async (_nome, preparar, extras) => {
      await preparar(falso);
      const avisos = criar(extras);
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(0);
      await avisos.esvaziar(100_000);

      expect(log.linhas.length).toBeGreaterThan(0);
      for (const linha of log.linhas) {
        expect(linha).not.toContain(TOKEN);
        expect(linha).not.toContain(encodeURIComponent(TOKEN));
        expect(linha).not.toContain('/bot');
        expect(linha).not.toContain(url);
      }
    });

    it('descrição devolvida pelo servidor que repete o token é mascarada', async () => {
      falso.proximas({ status: 400, corpo: { ok: false, description: `Bad Request: bot${TOKEN} recusado` } });
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(0);

      expect(log.erros).toHaveLength(1);
      expect(log.erros[0]).not.toContain(TOKEN);
    });

    // Revisão final, M3: a descrição é cortada em 200 caracteres; cortar antes de mascarar deixava um pedaço do token.
    it('descrição longa que o corte de 200 caracteres pegaria no meio do token: mascarada antes do corte', async () => {
      falso.proximas({ status: 400, corpo: { ok: false, description: `${'x'.repeat(190)}${TOKEN}` } });
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(0);

      expect(log.erros).toHaveLength(1);
      expect(log.erros[0]).not.toContain(TOKEN.slice(0, 10));
    });

    // Revisão final, M5: com Telegram, o aviso também fica no log da janela.
    it('enviar escreve o texto do aviso no log (info), com o token mascarado', async () => {
      const avisos = criar();

      await avisos.enviar(aviso('10h00 — um'));
      await avisos.enviar(aviso(`10h01 — texto com ${TOKEN} dentro`));

      expect(log.infos).toEqual(['Aviso: 10h00 — um', 'Aviso: 10h01 — texto com *** dentro']);
    });

    it('token vazio não estraga o texto do log (a máscara só vale com token)', async () => {
      falso.proximas({ status: 400, corpo: { description: 'Bad Request: chat not found' } });
      const avisos = criar({ token: '' });
      await avisos.enviar(aviso('a'));

      await avisos.esvaziar(0);

      expect(log.erros[0]).toContain('chat not found');
      expect(log.erros[0]).toContain('a');
    });
  });

  describe('conferir', () => {
    const CAMINHO_GET_ME = `/bot${TOKEN}/getMe`;
    const aoConferir = async (extras: Partial<ConstructorParameters<typeof AvisosTelegram>[0]> = {}): Promise<Error> =>
      (await criar(extras)
        .conferir()
        .then(
          () => new Error('não rejeitou'),
          (e: Error) => e,
        ));

    it('conferir chama getMe; erro sem o token', async () => {
      falso.corpo = { ok: true, result: { id: 1, is_bot: true, first_name: 'Playout' } };
      const avisos = criar();

      await expect(avisos.conferir()).resolves.toBeUndefined();

      expect(falso.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([['GET', CAMINHO_GET_ME]]);
      // Não passa pela fila nem escreve no log: só pergunta ao Telegram se o bot responde.
      expect(avisos.pendentes).toBe(0);
      expect(log.linhas).toEqual([]);
    });

    it('401 rejeita com o status e a descrição do Telegram', async () => {
      falso.proximas({ status: 401, corpo: { ok: false, error_code: 401, description: 'Unauthorized' } });

      const erro = await aoConferir();

      expect(erro.message).toBe('Telegram getMe: HTTP 401: Unauthorized');
    });

    it('200 que não é a resposta do bot (um portal de login, por exemplo) rejeita', async () => {
      falso.corpo = '<html>entre na rede</html>';

      const erro = await aoConferir();

      expect(erro.message).toBe('Telegram getMe: resposta inesperada');
    });

    it('descrição que repete o token é mascarada, mesmo cortada no meio dele', async () => {
      falso.proximas({ status: 404, corpo: { ok: false, description: `${'x'.repeat(190)}${TOKEN}` } });

      const erro = await aoConferir();

      expect(erro.message).toContain('HTTP 404');
      expect(erro.message).not.toContain(TOKEN.slice(0, 10));
    });

    const cenarios: Array<[string, (f: ServidorHttpFalso) => Promise<void> | void, Partial<ConstructorParameters<typeof AvisosTelegram>[0]>]> = [
      ['500', (f) => void (f.status = 500), {}],
      ['timeout', (f) => void (f.atrasoMs = 800), { timeoutMs: 100 }],
      ['conexão recusada', (f) => f.parar(), {}],
      ['401', (f) => void (f.status = 401), {}],
      ['429', (f) => void f.proximas({ status: 429, corpo: { parameters: { retry_after: 1 } } }), {}],
      ['descrição com o token', (f) => void f.proximas({ status: 400, corpo: { description: `bot${TOKEN} recusado` } }), {}],
    ];

    it.each(cenarios)('a mensagem de erro não leva o token, o caminho nem a URL: %s', async (_nome, preparar, extras) => {
      await preparar(falso);

      const erro = await aoConferir(extras);

      expect(erro.message).toMatch(/^Telegram getMe: /);
      expect(erro.message).not.toContain(TOKEN);
      expect(erro.message).not.toContain(encodeURIComponent(TOKEN));
      expect(erro.message).not.toContain('/bot');
      expect(erro.message).not.toContain(url);
      expect(log.linhas).toEqual([]);
    });

    it('sem resposta no timeout: rejeita no prazo; resposta que pinga bytes também', async () => {
      falso.atrasoMs = 1000;
      const inicio = Date.now();
      expect((await aoConferir({ timeoutMs: 150 })).message).toBe('Telegram getMe: sem resposta em 150 ms');
      expect(Date.now() - inicio).toBeLessThan(800);

      falso.atrasoMs = 0;
      falso.gotejarMs = 20;
      const outro = Date.now();
      expect((await aoConferir({ timeoutMs: 300 })).message).toBe('Telegram getMe: sem resposta em 300 ms');
      expect(Date.now() - outro).toBeLessThan(1500);
    });

    it('usa o proxy do ambiente, como o envio', async () => {
      const proxy = new ServidorHttpFalso();
      proxy.corpo = { ok: true, result: {} };
      ambiente.usarProxy(await proxy.iniciar());
      try {
        await criar({ urlBase: 'http://telegram.invalido.test' }).conferir();

        expect(proxy.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([
          ['GET', `http://telegram.invalido.test${CAMINHO_GET_ME}`],
        ]);
      } finally {
        await proxy.parar();
      }
    });
  });

  describe('nunca rejeita', () => {
    it('log que lança não faz enviar nem esvaziar rejeitarem', async () => {
      const lancador: Registrador = {
        info: () => {
          throw new Error('disco cheio');
        },
        erro: () => {
          throw new Error('disco cheio');
        },
      };
      falso.status = 500;
      const avisos = criar({ log: lancador, limiteFila: 1 });

      await expect(avisos.enviar(aviso('a'))).resolves.toBeUndefined();
      await expect(avisos.enviar(aviso('b'))).resolves.toBeUndefined(); // descarta o `a` e o log lança
      await expect(avisos.esvaziar(0)).resolves.toBeUndefined(); // falha do servidor e o log lança
      expect(avisos.pendentes).toBe(1);
    });

    it('esvaziar sem nada na fila não faz nenhuma chamada', async () => {
      const avisos = criar();

      await avisos.esvaziar(0);

      expect(falso.requisicoes).toHaveLength(0);
    });

    it('dois esvaziar ao mesmo tempo: o segundo não faz nada e o aviso sai uma vez só', async () => {
      falso.atrasoMs = 150;
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      await Promise.all([avisos.esvaziar(0), avisos.esvaziar(0)]);

      expect(falso.requisicoes).toHaveLength(1);
      expect(falso.maxSimultaneas).toBe(1);
    });
  });

  describe('proxy do ambiente', () => {
    it('usa o proxy do ambiente (a emissora pode precisar dele para chegar à internet)', async () => {
      const proxy = new ServidorHttpFalso();
      ambiente.usarProxy(await proxy.iniciar());
      try {
        const avisos = criar({ urlBase: 'http://telegram.invalido.test' });
        await avisos.enviar(aviso('a'));

        await avisos.esvaziar(0);

        expect(avisos.pendentes).toBe(0);
        expect(proxy.requisicoes.map((r) => [r.metodo, r.caminho])).toEqual([['POST', `http://telegram.invalido.test${CAMINHO}`]]);
      } finally {
        await proxy.parar();
      }
    });
  });

  describe('laço real', () => {
    // Só o setInterval é falso: o servidor e os timeouts do axios seguem com o relógio de verdade.
    const soIntervaloFalso = (): void => {
      jest.useFakeTimers({
        doNotFake: [
          'Date',
          'hrtime',
          'nextTick',
          'performance',
          'queueMicrotask',
          'requestAnimationFrame',
          'cancelAnimationFrame',
          'requestIdleCallback',
          'cancelIdleCallback',
          'setImmediate',
          'clearImmediate',
          'setTimeout',
          'clearTimeout',
        ],
      });
    };

    it('iniciar manda a fila a cada 1 s; parar encerra o laço', async () => {
      soIntervaloFalso();
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      avisos.iniciar();
      expect(falso.requisicoes).toHaveLength(0);
      jest.advanceTimersByTime(999);
      await esperar(30);
      expect(falso.requisicoes).toHaveLength(0);
      jest.advanceTimersByTime(1);
      await ate(() => avisos.pendentes === 0);
      expect(textos(falso)).toEqual(['a']);

      await avisos.enviar(aviso('b'));
      jest.advanceTimersByTime(1000);
      await ate(() => avisos.pendentes === 0);
      expect(textos(falso)).toEqual(['a', 'b']);

      avisos.parar();
      expect(jest.getTimerCount()).toBe(0);
      await avisos.enviar(aviso('c'));
      jest.advanceTimersByTime(5000);
      await esperar(30);
      expect(textos(falso)).toEqual(['a', 'b']);
    });

    it('iniciar duas vezes não abre dois laços; parar sem iniciar não faz nada', () => {
      soIntervaloFalso();
      const avisos = criar();

      avisos.parar();
      avisos.iniciar();
      avisos.iniciar();
      expect(jest.getTimerCount()).toBe(1);

      avisos.parar();
      avisos.parar();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('depois de parar dá para iniciar de novo', async () => {
      soIntervaloFalso();
      const avisos = criar();
      await avisos.enviar(aviso('a'));

      avisos.iniciar();
      avisos.parar();
      avisos.iniciar();
      jest.advanceTimersByTime(1000);
      await ate(() => avisos.pendentes === 0);
      avisos.parar();

      expect(textos(falso)).toEqual(['a']);
    });

    it('esvaziar ainda em andamento no tick seguinte: o tick é pulado, nunca dois ao mesmo tempo', async () => {
      soIntervaloFalso();
      falso.atrasoMs = 300;
      const avisos = criar();
      await avisos.enviar(aviso('a'));
      avisos.iniciar();

      jest.advanceTimersByTime(1000);
      await ate(() => falso.requisicoes.length === 1);
      jest.advanceTimersByTime(3000); // três ticks com o envio ainda sem resposta
      await esperar(60);

      expect(falso.requisicoes).toHaveLength(1);
      expect(falso.maxSimultaneas).toBe(1);

      await ate(() => avisos.pendentes === 0);
      avisos.parar();
      expect(textos(falso)).toEqual(['a']);
    });

    it('o laço respeita o intervalo depois de uma falha: não insiste a cada segundo', async () => {
      soIntervaloFalso();
      falso.status = 500;
      const avisos = criar();
      await avisos.enviar(aviso('a'));
      avisos.iniciar();

      jest.advanceTimersByTime(1000);
      await ate(() => falso.requisicoes.length === 1);
      await esperar(30);
      jest.advanceTimersByTime(3000);
      await esperar(60);
      avisos.parar();

      expect(falso.requisicoes).toHaveLength(1);
      expect(avisos.pendentes).toBe(1);
    });

    it('o timer não segura o processo (unref)', () => {
      const espiao = jest.spyOn(global, 'setInterval');
      const avisos = criar();

      avisos.iniciar();
      try {
        const timer = espiao.mock.results[0].value as NodeJS.Timeout;
        expect(espiao).toHaveBeenCalledWith(expect.any(Function), 1000);
        expect(timer.hasRef()).toBe(false);
      } finally {
        avisos.parar();
      }
    });
  });
});

describe('AvisosNoLog', () => {
  it('manda o texto do aviso para o log e resolve', async () => {
    const log = logFalso();
    const avisos = new AvisosNoLog(log.log);

    await expect(avisos.enviar(aviso('10h00 — sem sinal → Rede Minas no ar'))).resolves.toBeUndefined();

    expect(log.linhas).toEqual([expect.stringContaining('10h00 — sem sinal → Rede Minas no ar')]);
  });

  it('log que lança não faz enviar rejeitar', async () => {
    const avisos = new AvisosNoLog({
      info: () => {
        throw new Error('disco cheio');
      },
      erro: () => {
        throw new Error('disco cheio');
      },
    });

    await expect(avisos.enviar(aviso('a'))).resolves.toBeUndefined();
  });
});
