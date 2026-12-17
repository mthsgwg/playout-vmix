import { Aviso, Instante, TipoAviso } from '../motor';
import {
  CentralDeAvisos,
  DAS_FALHAS,
  DOS_AVISOS,
  Falha,
  INTERVALO_DO_SINAL_MS,
  MONITOR_DO_SERVICO,
  TipoFalha,
} from './central-de-avisos';
import { Registrador } from './registrador';
import { isolarProxyDoAmbiente } from './testes/proxy-do-ambiente';
import { RequisicaoRecebida, ServidorHttpFalso } from './testes/servidor-http-falso';

const CHAVE = 'ntv_teste';
const DATA = '2026-12-19';
/** 10h47 em São Paulo. */
const AGORA: Instante = Date.UTC(2026, 11, 19, 13, 47);
const DESLIGADA = 'Central de avisos desligada: sem AVISOS_URL ou AVISOS_CHAVE; os avisos ficam só no log';

type Gravidade = 'aviso' | 'erro' | 'critico';

interface Corpo {
  gravidade: Gravidade;
  titulo: string;
  detalhe?: string;
  agrupamento?: string;
  ambiente?: string;
  contexto?: Record<string, unknown>;
}

/** As tabelas do desenho (`docs/superpowers/specs/2026-12-17-avisos-ntv-design.md`, "A tabela"), escritas de novo. */
const DESENHO_DOS_AVISOS: Record<TipoAviso, [Gravidade, string, string?] | null> = {
  semSinal: ['erro', 'Live sem sinal', 'live-sem-sinal:I'],
  reserva: ['erro', 'Live não entrou: reserva no ar', 'live-reserva:I'],
  caiu: ['erro', 'Live caiu', 'live-caiu:I'],
  instavel: ['erro', 'Live instável', 'live-instavel:I'],
  chegou: ['aviso', 'Live chegou atrasada', 'live-chegou:I'],
  voltou: ['aviso', 'Live voltou', 'live-voltou:I'],
  liveFalhou: ['erro', 'vMix não pôs a live no ar', 'live-falhou'],
  liveFalhouNadaNoAr: ['critico', 'vMix não pôs a live no ar', 'live-falhou'],
  fonteFixa: ['erro', 'Fonte fixa do vMix falhou', 'fonte-fixa'],
  fonteFixaNadaNoAr: ['critico', 'Fonte fixa do vMix falhou', 'fonte-fixa'],
  falhou: ['erro', 'Arquivo da grade falhou'],
  gravacao: ['erro', 'Gravação não respondeu'],
  gcPreso: ['erro', 'GC preso no ar'],
  pulado: ['erro', 'Item da grade pulado'],
  gc: ['aviso', 'GC não entrou'],
  cortado: ['aviso', 'Gravado cortado pelo horário fixo'],
  encerrada: null,
  resumo: null,
  vmixFora: ['erro', 'vMix fora do ar', 'vmix-fora'],
  vmixNaoReabriu: ['critico', 'vMix não reabriu', 'vmix-fora'],
  vmixSemLogin: ['critico', 'Usuário do vMix não entrou no Windows', 'vmix-fora'],
  vmixManual: ['critico', 'vMix sem resposta em manual', 'vmix-fora'],
  vmixVoltou: ['aviso', 'vMix voltou', 'vmix-voltou'],
  vmixAbriu: null,
  vmixSemSdi: ['critico', 'Saída SDI do vMix desligada', 'vmix-sem-sdi'],
  vmixSdiLigada: null,
  gradeNaoArmada: ['critico', 'Grade não armada'],
  conferenciaAntes: ['erro', 'Conferência antes da grade com problemas'],
  conferenciaSemanal: ['aviso', 'Conferência semanal com problemas'],
  conferenciaOk: null,
};

const DESENHO_DAS_FALHAS: Record<TipoFalha, [Gravidade, string]> = {
  playoutTravado: ['critico', 'Playout travado'],
  playoutTravadoSemGrade: ['erro', 'Playout travado'],
  vigiaComFalha: ['erro', 'Vigia do vMix com falha'],
  detectorComFalha: ['erro', 'Detector de sinal com falha'],
  registroSemGravar: ['erro', 'Registro da grade não está gravando'],
  reinicioNaGrade: ['aviso', 'Playout reiniciou no meio da grade'],
  erroNoServico: ['erro', 'Erro do serviço numa ação do operador'],
};

const avisoDe = (tipo: TipoAviso, extras: Partial<Aviso> = {}): Aviso => ({
  chave: `${tipo}:I`,
  texto: `10h47 — ${tipo}`,
  em: AGORA,
  tipo,
  ...extras,
});
const avisoDeErro = (i: number): Aviso => avisoDe('falhou', { chave: `falhou:${i}`, texto: `10h47 — arquivo ${i} falhou` });

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function ate(condicao: () => boolean, limiteMs = 2000): Promise<void> {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > limiteMs) throw new Error('a condição não se cumpriu a tempo');
    await esperar(5);
  }
}

function logFalso(): { log: Registrador; linhas: { nivel: 'info' | 'erro'; msg: string }[] } {
  const linhas: { nivel: 'info' | 'erro'; msg: string }[] = [];
  return {
    log: {
      info: (msg) => linhas.push({ nivel: 'info', msg }),
      erro: (msg) => linhas.push({ nivel: 'erro', msg }),
    },
    linhas,
  };
}

/** Só o setInterval é falso (o sinal e o reenvio do cliente): o servidor, o prazo dos pedidos e a espera seguem reais. */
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

describe('CentralDeAvisos', () => {
  isolarProxyDoAmbiente();
  let servidor: ServidorHttpFalso;
  let url: string;
  let log: ReturnType<typeof logFalso>;
  let agora: Instante;
  let central: CentralDeAvisos | null;
  /** Cada chamada ao `buscar` (a URL), na hora em que o cliente chama: conta sem esperar a rede. */
  let chamadas: string[];
  let emVoo: number;

  const buscar: typeof fetch = (entrada, init) => {
    chamadas.push(String(entrada));
    emVoo += 1;
    return fetch(entrada, init).finally(() => {
      emVoo -= 1;
    });
  };

  const criar = (extras: Partial<ConstructorParameters<typeof CentralDeAvisos>[0]> = {}): CentralDeAvisos => {
    central = new CentralDeAvisos({
      url,
      chave: CHAVE,
      maquina: 'PC-AR',
      versao: '1.2.3',
      log: log.log,
      relogio: () => agora,
      buscar,
      ...extras,
    });
    return central;
  };

  async function aguardarPedidos(n: number): Promise<RequisicaoRecebida[]> {
    await ate(() => servidor.requisicoes.length >= n);
    return servidor.requisicoes;
  }

  const corpo = (p: RequisicaoRecebida): Corpo => JSON.parse(p.corpo) as Corpo;
  const sinais = (): string[] => chamadas.filter((c) => c.includes('/v1/sinais/'));

  beforeEach(async () => {
    soIntervaloFalso();
    servidor = new ServidorHttpFalso();
    url = await servidor.iniciar();
    log = logFalso();
    agora = AGORA;
    central = null;
    chamadas = [];
    emVoo = 0;
  });

  afterEach(async () => {
    // Derruba os pedidos pendurados, espera o cliente guardar o que falhou e só então encerra (para o reenvio).
    await servidor.parar();
    await ate(() => emVoo === 0);
    await esperar(10);
    central?.encerrar();
    jest.useRealTimers();
  });

  describe('enviar', () => {
    it('um aviso que sai: um POST /v1/eventos com gravidade, título, agrupamento, detalhe, contexto e o Bearer', async () => {
      criar();
      await central!.enviar({ chave: 'caiu:I:5', tipo: 'caiu', item: 'I', em: 5, texto: '10h47 — live Missa caiu → ...' }, '2026-12-19');
      const [p] = await aguardarPedidos(1);
      expect(p.metodo).toBe('POST');
      expect(p.caminho).toBe('/v1/eventos');
      expect(p.cabecalhos.authorization).toBe('Bearer ntv_teste');
      expect(JSON.parse(p.corpo)).toMatchObject({
        gravidade: 'erro',
        titulo: 'Live caiu',
        agrupamento: 'live-caiu:I',
        detalhe: '10h47 — live Missa caiu → ...',
        contexto: { chave: 'caiu:I:5', data: '2026-12-19', maquina: 'PC-AR', versao: '1.2.3' },
      });
      expect(p.corpo).not.toContain('ntv_teste');
    });

    it.each(['encerrada', 'resumo', 'vmixAbriu', 'vmixSdiLigada', 'conferenciaOk'] as const)('%s não sai: nenhum pedido', async (tipo) => {
      criar();
      await central!.enviar(avisoDe(tipo), DATA);
      expect(chamadas).toEqual([]);
      await esperar(20);
      expect(servidor.requisicoes).toEqual([]);
    });

    it('todo aviso, saia ou não, escreve "Aviso: <texto>" no log (info)', async () => {
      criar();
      await central!.enviar(avisoDe('caiu', { item: 'I', texto: '10h47 — live Missa caiu' }), DATA);
      await central!.enviar(avisoDe('resumo', { texto: 'Fim da grade: nada a relatar' }), DATA);
      await aguardarPedidos(1);
      expect(log.linhas.filter((l) => l.msg.startsWith('Aviso: '))).toEqual([
        { nivel: 'info', msg: 'Aviso: 10h47 — live Missa caiu' },
        { nivel: 'info', msg: 'Aviso: Fim da grade: nada a relatar' },
      ]);
    });

    it('um aviso de live sem item: sem agrupamento (vale o título)', async () => {
      criar();
      await central!.enviar(avisoDe('semSinal'), DATA);
      const [p] = await aguardarPedidos(1);
      expect(corpo(p).titulo).toBe('Live sem sinal');
      expect(corpo(p)).not.toHaveProperty('agrupamento');
    });

    it('com a central que não responde (atrasoMs 10 000), 50 enviar resolvem antes do próximo setImmediate', async () => {
      criar();
      servidor.atrasoMs = 10_000;
      const todos = Promise.all(Array.from({ length: 50 }, (_, i) => central!.enviar(avisoDeErro(i), DATA)));
      await expect(
        Promise.race([todos.then(() => 'ok'), new Promise((r) => setImmediate(() => r('preso')))]),
      ).resolves.toBe('ok');
    });
  });

  describe('a tabela', () => {
    it('cada tipo da tabela tem título sem dígito e gravidade aviso, erro ou critico', () => {
      const linhas = [...Object.values(DOS_AVISOS), ...Object.values(DAS_FALHAS)].filter((l) => l !== null);
      expect(linhas.length).toBe(25 + 7);
      for (const linha of linhas) {
        expect(linha.titulo).not.toMatch(/\d/);
        expect(linha.titulo.trim()).toBe(linha.titulo);
        expect(linha.titulo.length).toBeGreaterThan(0);
        expect(['aviso', 'erro', 'critico']).toContain(linha.gravidade);
      }
    });

    it('a tabela dos avisos é a do desenho: gravidade, título e agrupamento no corpo; os "não sai" sem pedido', async () => {
      criar();
      const tipos = Object.keys(DESENHO_DOS_AVISOS) as TipoAviso[];
      expect(Object.keys(DOS_AVISOS).sort()).toEqual([...tipos].sort());
      for (const tipo of tipos) {
        const antes = servidor.requisicoes.length;
        const chamadasAntes = chamadas.length;
        await central!.enviar(avisoDe(tipo, { item: 'I' }), DATA);
        const esperado = DESENHO_DOS_AVISOS[tipo];
        if (esperado === null) {
          expect({ tipo, linha: DOS_AVISOS[tipo] }).toEqual({ tipo, linha: null });
          expect(chamadas).toHaveLength(chamadasAntes);
          continue;
        }
        const pedidos = await aguardarPedidos(antes + 1);
        const [gravidade, titulo, agrupamento] = esperado;
        expect({ tipo, ...corpo(pedidos[antes]) }).toMatchObject({ tipo, gravidade, titulo });
        expect(corpo(pedidos[antes]).agrupamento).toBe(agrupamento);
      }
      expect(servidor.requisicoes).toHaveLength(25);
    });

    it('a tabela das falhas é a do desenho', async () => {
      criar();
      const tipos = Object.keys(DESENHO_DAS_FALHAS) as TipoFalha[];
      expect(Object.keys(DAS_FALHAS).sort()).toEqual([...tipos].sort());
      for (const [i, tipo] of tipos.entries()) {
        central!.relatarFalha({ tipo, detalhe: `falha ${tipo}` });
        const pedidos = await aguardarPedidos(i + 1);
        const [gravidade, titulo] = DESENHO_DAS_FALHAS[tipo];
        expect({ tipo, ...corpo(pedidos[i]) }).toMatchObject({ tipo, gravidade, titulo, detalhe: `falha ${tipo}` });
      }
    });

    it('liveFalhou e liveFalhouNadaNoAr dividem o agrupamento live-falhou; fonteFixa e fonteFixaNadaNoAr, fonte-fixa', async () => {
      criar();
      const tipos: TipoAviso[] = ['liveFalhou', 'liveFalhouNadaNoAr', 'fonteFixa', 'fonteFixaNadaNoAr'];
      for (const [i, tipo] of tipos.entries()) {
        await central!.enviar(avisoDe(tipo), DATA);
        await aguardarPedidos(i + 1);
      }
      expect(servidor.requisicoes.map((p) => [corpo(p).gravidade, corpo(p).agrupamento])).toEqual([
        ['erro', 'live-falhou'],
        ['critico', 'live-falhou'],
        ['erro', 'fonte-fixa'],
        ['critico', 'fonte-fixa'],
      ]);
    });
  });

  describe('relatarFalha', () => {
    it('relatarFalha: título e gravidade da tabela; o erroNoServico usa o agrupamento e o contexto da falha', async () => {
      criar();
      central!.relatarFalha({ tipo: 'playoutTravado', detalhe: '10h47 — sem tick bom há 60 s; o sinal de vida parou', data: DATA });
      await aguardarPedidos(1);
      central!.relatarFalha({ tipo: 'playoutTravadoSemGrade', detalhe: '10h47 — sem ciclo há 60 s; o sinal de vida parou' });
      await aguardarPedidos(2);
      const falha: Falha = {
        tipo: 'erroNoServico',
        detalhe: 'TypeError: x is undefined\n    at rota',
        agrupamento: 'TypeError:GET /api/grades/:data',
        contexto: { metodo: 'GET', rota: '/api/grades/:data', status: 500 },
      };
      central!.relatarFalha(falha);
      const pedidos = await aguardarPedidos(3);

      expect(pedidos.map((p) => p.caminho)).toEqual(['/v1/eventos', '/v1/eventos', '/v1/eventos']);
      const [travado, semGrade, servico] = pedidos.map(corpo);
      expect(travado).toEqual({
        gravidade: 'critico',
        titulo: 'Playout travado',
        detalhe: '10h47 — sem tick bom há 60 s; o sinal de vida parou',
        ambiente: 'producao',
        contexto: { data: DATA, maquina: 'PC-AR', versao: '1.2.3' },
      });
      expect(semGrade).toEqual({
        gravidade: 'erro',
        titulo: 'Playout travado',
        detalhe: '10h47 — sem ciclo há 60 s; o sinal de vida parou',
        ambiente: 'producao',
        contexto: { maquina: 'PC-AR', versao: '1.2.3' },
      });
      expect(servico).toEqual({
        gravidade: 'erro',
        titulo: 'Erro do serviço numa ação do operador',
        detalhe: 'TypeError: x is undefined\n    at rota',
        agrupamento: 'TypeError:GET /api/grades/:data',
        ambiente: 'producao',
        contexto: { maquina: 'PC-AR', versao: '1.2.3', metodo: 'GET', rota: '/api/grades/:data', status: 500 },
      });
      // As falhas não passam pelo log de avisos.
      expect(log.linhas.filter((l) => l.msg.startsWith('Aviso: '))).toEqual([]);
    });

    it('a chave nunca sai: no detalhe vira ***, e o que o cliente escreve no log também', async () => {
      criar();
      servidor.proximas({ status: 400, corpo: `chave ${CHAVE} não confere` });
      central!.relatarFalha({ tipo: 'vigiaComFalha', detalhe: `Error: falhou com Bearer ${CHAVE}` });
      const [p] = await aguardarPedidos(1);
      expect(p.corpo).not.toContain(CHAVE);
      expect(corpo(p).detalhe).toBe('Error: falhou com Bearer ***');
      await ate(() => log.linhas.some((l) => l.msg.includes('recusado')));
      expect(log.linhas.map((l) => l.msg).join('\n')).not.toContain(CHAVE);
      expect(log.linhas).toContainEqual({
        nivel: 'erro',
        msg: expect.stringMatching(/^Central de avisos: relato "Vigia do vMix com falha" recusado .*chave \*\*\* não confere/),
      });
    });
  });

  describe('sem rede', () => {
    it('porta fechada: nada lança, e o estado vira semResposta com a hora', async () => {
      const fechado = new ServidorHttpFalso();
      const urlFechada = await fechado.iniciar();
      await fechado.parar();
      // Com o `fetch` de verdade (sem `buscar`): é o que vai ao ar.
      criar({ url: urlFechada, buscar: undefined });

      expect(() => central!.manterSinal(true)).not.toThrow();
      await expect(central!.enviar(avisoDeErro(1), DATA)).resolves.toBeUndefined();
      expect(() => central!.relatarFalha({ tipo: 'vigiaComFalha', detalhe: 'x' })).not.toThrow();
      await ate(() => central!.estado().situacao === 'semResposta');
      expect(central!.estado()).toEqual({ situacao: 'semResposta', desde: AGORA });

      // O sinal, o aviso e a falha não chegaram: cada um com a sua linha no log.
      const erros = (): string[] => log.linhas.filter((l) => l.nivel === 'erro').map((l) => l.msg);
      await ate(() => erros().length >= 3);
      expect(erros()).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^Central de avisos: sinal de vida "servico" não enviado/),
          expect.stringMatching(/^Central de avisos: relato "Arquivo da grade falhou" não enviado/),
          expect.stringMatching(/^Central de avisos: relato "Vigia do vMix com falha" não enviado/),
        ]),
      );

      // A falha seguinte (o sinal religado), mais tarde, não muda o "desde": vale o primeiro da sequência.
      agora = AGORA + 60_000;
      central!.manterSinal(false);
      central!.manterSinal(true);
      await ate(() => erros().length >= 4);
      expect(central!.estado()).toEqual({ situacao: 'semResposta', desde: AGORA });
    });
  });

  describe('sinal de vida', () => {
    it('manterSinal(true) duas vezes: um POST /v1/sinais/servico só; false para; true de novo manda na hora', async () => {
      criar();
      central!.manterSinal(true);
      central!.manterSinal(true);
      expect(sinais()).toHaveLength(1);
      const [p] = await aguardarPedidos(1);
      expect([p.metodo, p.caminho, p.cabecalhos.authorization]).toEqual(['POST', `/v1/sinais/${MONITOR_DO_SERVICO}`, 'Bearer ntv_teste']);

      jest.advanceTimersByTime(INTERVALO_DO_SINAL_MS);
      expect(sinais()).toHaveLength(2);

      central!.manterSinal(false);
      central!.manterSinal(false);
      jest.advanceTimersByTime(3 * INTERVALO_DO_SINAL_MS);
      expect(sinais()).toHaveLength(2);

      central!.manterSinal(true);
      expect(sinais()).toHaveLength(3);
      await aguardarPedidos(3);
      expect(servidor.requisicoes.map((r) => r.caminho)).toEqual(Array(3).fill('/v1/sinais/servico'));
    });

    it('encerrar para o sinal e pode ser chamado duas vezes', async () => {
      criar();
      central!.manterSinal(true);
      expect(sinais()).toHaveLength(1);
      central!.encerrar();
      expect(() => central!.encerrar()).not.toThrow();
      jest.advanceTimersByTime(3 * INTERVALO_DO_SINAL_MS);
      expect(sinais()).toHaveLength(1);
      // Encerrada, a central não religa o sinal.
      central!.manterSinal(true);
      expect(sinais()).toHaveLength(1);
    });
  });

  describe('estado', () => {
    it('estado: aguardando → respondendo (2xx); 401 ou 403 → chaveRecusada; 404 num sinal → monitorNaoCadastrado até um sinal 2xx', async () => {
      criar();
      const depois = async (acao: () => void): Promise<string> => {
        acao();
        await ate(() => emVoo === 0);
        return central!.estado().situacao;
      };
      const relato = (): void => void central!.enviar(avisoDeErro(1), DATA);

      expect(central!.estado()).toEqual({ situacao: 'aguardando' });
      expect(await depois(relato)).toBe('respondendo');
      servidor.proximas({ status: 401 });
      expect(await depois(relato)).toBe('chaveRecusada');
      expect(await depois(relato)).toBe('respondendo');
      servidor.proximas({ status: 403 });
      expect(await depois(() => central!.manterSinal(true))).toBe('chaveRecusada');
      expect(await depois(relato)).toBe('respondendo');

      central!.manterSinal(false);
      servidor.proximas({ status: 404 });
      expect(await depois(() => central!.manterSinal(true))).toBe('monitorNaoCadastrado');
      // Um relato que chega não desfaz: o monitor continua sem cadastro até um sinal passar.
      expect(await depois(relato)).toBe('monitorNaoCadastrado');
      // Um 404 num relato não é o monitor.
      expect(await depois(() => jest.advanceTimersByTime(INTERVALO_DO_SINAL_MS))).toBe('respondendo');
      servidor.proximas({ status: 404 });
      expect(await depois(relato)).toBe('respondendo');
    });

    it('408, 429 e 5xx são semResposta desde o primeiro da sequência; uma resposta encerra a sequência', async () => {
      criar();
      const depois = async (acao: () => void): Promise<unknown> => {
        acao();
        await ate(() => emVoo === 0);
        await esperar(10);
        return central!.estado();
      };
      const relato = (): void => void central!.enviar(avisoDeErro(1), DATA);

      servidor.proximas({ status: 503 });
      expect(await depois(() => central!.manterSinal(true))).toEqual({ situacao: 'semResposta', desde: AGORA });
      agora = AGORA + 30_000;
      servidor.proximas({ status: 429 });
      expect(await depois(() => jest.advanceTimersByTime(INTERVALO_DO_SINAL_MS))).toEqual({ situacao: 'semResposta', desde: AGORA });
      agora = AGORA + 60_000;
      expect(await depois(() => jest.advanceTimersByTime(INTERVALO_DO_SINAL_MS))).toEqual({ situacao: 'respondendo' });

      agora = AGORA + 90_000;
      servidor.proximas({ status: 408 });
      expect(await depois(relato)).toEqual({ situacao: 'semResposta', desde: AGORA + 90_000 });
    });
  });

  describe('configuração', () => {
    it.each([
      ['sem url', { url: undefined }],
      ['url em branco', { url: '   ' }],
      ['sem chave', { chave: undefined }],
      ['chave em branco', { chave: '  ' }],
    ])('sem url, ou sem chave (%s): desligada, nenhum pedido, uma linha no log, e enviar ainda escreve o Aviso:', async (_, extras) => {
      criar(extras);
      expect(central!.ligada).toBe(false);
      expect(central!.ambiente).toBe('producao');
      expect(central!.estado()).toEqual({ situacao: 'desligada' });
      expect(log.linhas).toEqual([{ nivel: 'info', msg: DESLIGADA }]);

      await central!.enviar(avisoDe('caiu', { item: 'I', texto: '10h47 — live caiu' }), DATA);
      central!.relatarFalha({ tipo: 'vigiaComFalha', detalhe: 'x' });
      central!.manterSinal(true);
      central!.encerrar();

      expect(chamadas).toEqual([]);
      expect(central!.estado()).toEqual({ situacao: 'desligada' });
      expect(log.linhas).toEqual([
        { nivel: 'info', msg: DESLIGADA },
        { nivel: 'info', msg: 'Aviso: 10h47 — live caiu' },
      ]);
    });

    it('com url e chave: ligada', () => {
      expect(criar().ligada).toBe(true);
      expect(log.linhas).toEqual([]);
    });

    it.each([
      [undefined, 'producao'],
      ['', 'producao'],
      ['   ', 'producao'],
      ['teste', 'teste'],
      [' teste ', 'teste'],
    ])('ambiente vazio ou só espaços vale producao; teste vai no corpo como teste (%p)', async (ambiente, esperado) => {
      criar({ ambiente });
      expect(central!.ambiente).toBe(esperado);
      await central!.enviar(avisoDeErro(1), DATA);
      const [p] = await aguardarPedidos(1);
      expect(corpo(p).ambiente).toBe(esperado);
    });

    it('a url com barra no fim não vira barra dupla', async () => {
      criar({ url: `${url}/` });
      await central!.enviar(avisoDeErro(1), DATA);
      await aguardarPedidos(1);
      central!.manterSinal(true);
      await aguardarPedidos(2);
      expect(servidor.requisicoes.map((r) => r.caminho)).toEqual(['/v1/eventos', '/v1/sinais/servico']);
    });
  });
});
