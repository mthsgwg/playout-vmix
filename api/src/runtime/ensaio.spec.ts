import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Registrador } from '../adaptadores/registrador';
import { isolarProxyDoAmbiente } from '../adaptadores/testes/proxy-do-ambiente';
import { ServidorHttpFalso } from '../adaptadores/testes/servidor-http-falso';
import { VmixHttpFalso } from '../adaptadores/testes/vmix-http-falso';
import { tituloCarga } from '../adaptadores/vmix/adaptador-vmix';
import { EstadoVmix, InputVmix } from '../adaptadores/vmix/estado-vmix';
import { Ensaio, lerArgumentos, listarInputs, main, prepararEnsaio, resolverInput } from './ensaio';

const TOKEN = '987654:AAF-token_falso_do_ensaio';
const CAMINHO = 'C:\\videos\\a.mp4';

const dormir = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function ate(condicao: () => boolean, limiteMs: number, o_que: string): Promise<void> {
  const comeco = Date.now();
  while (!condicao()) {
    if (Date.now() - comeco > limiteMs) throw new Error(`não aconteceu em ${limiteMs} ms: ${o_que}`);
    await dormir(25);
  }
}

function logFalso(): { log: Registrador; linhas: string[] } {
  const linhas: string[] = [];
  return {
    log: {
      info: (msg) => void linhas.push(msg),
      erro: (msg) => void linhas.push(msg),
    },
    linhas,
  };
}

function input(key: string, number: number, title: string): InputVmix {
  return { key, number, title, type: 'Video', state: 'Running', posicaoMs: 0, duracaoMs: 0, meterF1: 0, meterF2: 0 };
}

/** Os inputs fixos do preset de teste. */
function inputsFixos(): InputVmix[] {
  return [input('key-rm', 2, 'Rede Minas'), input('key-cont', 3, 'CONTINGENCIA'), input('key-tela', 4, 'TELA')];
}

/** Data e hora de Brasília (−03:00 fixo) de um instante: '2026-12-07' e '14:00:02'. */
function brasilia(instante: number): { data: string; hora: string } {
  const iso = new Date(instante - 3 * 3_600_000).toISOString();
  return { data: iso.slice(0, 10), hora: iso.slice(11, 19) };
}

function configJson(vmixUrl: string, gcUrl: string, extras: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    vmix: {
      url: vmixUrl,
      inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' },
      pastaSnapshots: 'snapshots-do-teste',
    },
    ntvGc: { url: `${gcUrl}/api` },
    telegram: null,
    sinalDeVida: null,
    tempos: {},
    ...extras,
  };
}

describe('lerArgumentos', () => {
  it('--grade e --config, em qualquer ordem', () => {
    expect(lerArgumentos(['--grade', 'g.json', '--config', 'c.json'])).toEqual({ grade: 'g.json', config: 'c.json' });
    expect(lerArgumentos(['--config', 'c.json', '--grade', 'g.json'])).toEqual({ grade: 'g.json', config: 'c.json' });
  });

  it.each([
    ['nada', [], '--grade'],
    ['só a grade', ['--grade', 'g.json'], '--config'],
    ['só a config', ['--config', 'c.json'], '--grade'],
    ['opção sem valor', ['--grade'], '--grade'],
    ['opção que não existe', ['--grade', 'g.json', '--config', 'c.json', '--rapido'], '--rapido'],
    ['opção repetida', ['--grade', 'a.json', '--grade', 'b.json', '--config', 'c.json'], '--grade'],
    ['valor que parece opção', ['--grade', '--config', 'c.json'], '--grade'],
  ])('%s: erro que diz o que faltou', (_nome, argv, trecho) => {
    const resultado = lerArgumentos(argv);
    expect(resultado).toHaveProperty('erro');
    expect((resultado as { erro: string }).erro).toContain(trecho);
  });

  it('--ajuda pede só o uso, sem erro', () => {
    expect(lerArgumentos(['--ajuda'])).toEqual({ erro: null });
    expect(lerArgumentos(['-h'])).toEqual({ erro: null });
  });
});

describe('resolverInput e listarInputs', () => {
  const estado: EstadoVmix = {
    versao: '29.0.0.49',
    edicao: '4K',
    inputs: [input('key-um', 1, 'Rede  Minas'), input('key-dois', 2, 'SRT  5000'), input('key-po', 3, 'PO·a:item·0123abcd')],
    ativo: 1,
    externo: true,
    gravando: false,
  };

  it('acha por número, key, título exato e título normalizado, e devolve a key', () => {
    expect(resolverInput(estado, '2')).toBe('key-dois');
    expect(resolverInput(estado, 'key-um')).toBe('key-um');
    expect(resolverInput(estado, 'SRT  5000')).toBe('key-dois');
    expect(resolverInput(estado, 'srt 5000')).toBe('key-dois');
  });

  it('lista os inputs como `número "título"`, um por linha', () => {
    expect(listarInputs(estado)).toBe('  1 "Rede  Minas"\n  2 "SRT  5000"\n  3 "PO·a:item·0123abcd"');
  });

  it('não achou: erro com a referência e todos os inputs', () => {
    expect(() => resolverInput(estado, 'Contingência')).toThrow('"Contingência"');
    expect(() => resolverInput(estado, 'Contingência')).toThrow('\n  1 "Rede  Minas"\n  2 "SRT  5000"\n  3 "PO·a:item·0123abcd"');
  });

  it('vMix sem nenhum input: o erro diz isso', () => {
    expect(() => resolverInput({ ...estado, inputs: [] }, '1')).toThrow(/nenhum input/);
  });

  it('input com título PO· é recusado: o playout o apagaria como sobra', () => {
    expect(() => resolverInput(estado, '3')).toThrow(/PO·/);
  });
});

describe('prepararEnsaio', () => {
  isolarProxyDoAmbiente();
  let vmix: VmixHttpFalso;
  let gc: ServidorHttpFalso;
  let vmixUrl: string;
  let gcUrl: string;
  let ensaio: Ensaio | null;
  let registro: ReturnType<typeof logFalso>;

  beforeEach(async () => {
    vmix = new VmixHttpFalso();
    gc = new ServidorHttpFalso();
    vmixUrl = await vmix.iniciar();
    gcUrl = await gc.iniciar();
    vmix.inputs = [...inputsFixos(), input('key-srt', 5, 'SRT  5000')];
    vmix.ativo = 2;
    ensaio = null;
    registro = logFalso();
  });

  afterEach(async () => {
    ensaio?.parar();
    await vmix.parar();
    await gc.parar();
  });

  /** Uma grade de amanhã: o motor não nasce, nada é chamado fora a leitura da partida. */
  function gradeDeAmanha(extras: Record<string, unknown> = {}): Record<string, unknown> {
    const { data } = brasilia(Date.now() + 24 * 3_600_000);
    return {
      data,
      itens: [
        { id: 'a', nome: 'Programa A', inicio: '14:00', tipo: 'gravado', arquivo: CAMINHO, duracao: '00:28:30' },
        { id: 'b', nome: 'Live', inicio: 'emSeguida', tipo: 'live', input: 'srt 5000', limite: '15:00' },
      ],
      ...extras,
    };
  }

  // Foco 2 do brief: um input fixo que não existe aborta na partida, antes de qualquer comando.
  it('input fixo que não existe: aborta listando `número "título"` de todos os inputs, sem comandar o vMix', async () => {
    const config = configJson(vmixUrl, gcUrl);
    (config.vmix as any).inputs.contingencia = 'Contingência de Verão';
    const erro = await prepararEnsaio(config, gradeDeAmanha(), { log: registro.log }).catch((e: Error) => e);
    expect(erro).toBeInstanceOf(Error);
    const mensagem = (erro as Error).message;
    expect(mensagem).toContain('vmix.inputs.contingencia');
    expect(mensagem).toContain('Contingência de Verão');
    for (const linha of ['2 "Rede Minas"', '3 "CONTINGENCIA"', '4 "TELA"']) expect(mensagem).toContain(linha);
    expect(vmix.chamadas).toEqual([]);
  });

  it('vários inputs fixos que não existem: todos na mesma mensagem', async () => {
    const config = configJson(vmixUrl, gcUrl);
    (config.vmix as any).inputs = { redeMinas: 'RM', contingencia: 'CONT', telaSeguranca: 'TELA' };
    const mensagem = ((await prepararEnsaio(config, gradeDeAmanha(), {}).catch((e: Error) => e)) as Error).message;
    expect(mensagem).toContain('vmix.inputs.redeMinas');
    expect(mensagem).toContain('vmix.inputs.contingencia');
    expect(mensagem).not.toContain('vmix.inputs.telaSeguranca');
  });

  it('dois papéis no mesmo input: aborta', async () => {
    const config = configJson(vmixUrl, gcUrl);
    (config.vmix as any).inputs = { redeMinas: '2', contingencia: 'Rede Minas', telaSeguranca: 'TELA' };
    await expect(prepararEnsaio(config, gradeDeAmanha(), {})).rejects.toThrow(/mesmo input/);
  });

  it('input SRT da live que não existe: erro no caminho do input, com a lista', async () => {
    const grade = gradeDeAmanha();
    (grade.itens as any[])[1].input = '19';
    const erro = (await prepararEnsaio(configJson(vmixUrl, gcUrl), grade, {}).catch((e: Error) => e)) as Error;
    expect(erro.message).toMatch(/^itens\[1\]\.input: /);
    expect(erro.message).toContain('4 "TELA"');
  });

  it('grade com problemas: lista todos e recusa', async () => {
    const grade = gradeDeAmanha();
    const itens = grade.itens as any[];
    itens.push({ ...itens[0], inicio: '13:00' }); // repete o id e vem antes do fixo anterior
    const erro = (await prepararEnsaio(configJson(vmixUrl, gcUrl), grade, {}).catch((e: Error) => e)) as Error;
    expect(erro.message).toMatch(/grade.*problema/i);
    expect(erro.message).toContain('repetido');
    expect(erro.message).toContain('fora de ordem');
    expect(vmix.chamadas).toEqual([]);
  });

  it('grade vazia: recusa', async () => {
    await expect(prepararEnsaio(configJson(vmixUrl, gcUrl), gradeDeAmanha({ itens: [] }), {})).rejects.toThrow(/sem itens/);
  });

  it('configuração inválida: erro com o caminho, sem tocar no vMix', async () => {
    const config = configJson(vmixUrl, gcUrl);
    delete (config.vmix as any).inputs.telaSeguranca;
    await expect(prepararEnsaio(config, gradeDeAmanha(), {})).rejects.toThrow('vmix.inputs.telaSeguranca');
    expect(vmix.leiturasDeEstado).toBe(0);
  });

  it('vMix fora do ar: erro que diz o endereço e que ele precisa estar aberto', async () => {
    await vmix.parar();
    const erro = (await prepararEnsaio(configJson(vmixUrl, gcUrl), gradeDeAmanha(), {}).catch((e: Error) => e)) as Error;
    expect(erro.message).toContain(vmixUrl);
    expect(erro.message).toMatch(/vMix/);
  });

  it('antes da hora: uma só leitura do estado do vMix (a da partida) e nenhum comando; o Telegram e o NTV-GC ficam quietos', async () => {
    ensaio = await prepararEnsaio(configJson(vmixUrl, gcUrl), gradeDeAmanha(), { log: registro.log });
    expect(vmix.leiturasDeEstado).toBe(1);
    ensaio.iniciar();
    await dormir(1200);
    expect(vmix.leiturasDeEstado).toBe(1);
    expect(vmix.chamadas).toEqual([]);
    expect(gc.requisicoes).toEqual([]);
  });

  // Desenho do Plano 5, §7.1: "sem vmix.reabrir, ninguém vigia: é o caso do Mac e do npm run ensaio". A cópia do exemplo
  // da configuração traz o bloco `vmix.reabrir`, e o ensaio não pode tratá-lo: quem reabre o vMix é o serviço.
  it('o ensaio não tem vigia do vMix, mesmo com vmix.reabrir na configuração', async () => {
    const { data, hora } = brasilia(Date.now() + 5 * 60_000);
    const grade = {
      data,
      itens: [{ id: 'a', nome: 'Programa A', inicio: hora, tipo: 'gravado', arquivo: CAMINHO, duracao: '00:05:00' }],
    };
    const config = configJson(vmixUrl, gcUrl, {
      vmix: {
        url: vmixUrl,
        inputs: { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' },
        pastaSnapshots: 'snapshots-do-teste',
        reabrir: { programa: 'C:\\Program Files (x86)\\vMix\\vMix64.exe', preset: 'D:\\vMix\\playout.vmix' },
      },
    });
    ensaio = await prepararEnsaio(config, grade, { log: registro.log });

    // Dentro dos 10 min do preparo o motor nasce; com um vigia, `estadoDoVigia()` seria `{ situacao: 'ok', ... }`.
    await ensaio.runtime.ciclo(Date.now());
    expect(ensaio.runtime.motor).not.toBeNull();
    expect(ensaio.runtime.estadoDoVigia()).toBeNull();
  });

  it('o log da partida resume o que foi resolvido e nunca mostra token nem URL do sinal de vida', async () => {
    const telegram = new ServidorHttpFalso();
    const urlTelegram = await telegram.iniciar();
    try {
      const config = configJson(vmixUrl, gcUrl, {
        telegram: { token: TOKEN, chatId: '-100123' },
        sinalDeVida: { url: `${gcUrl}/ping/CHAVE-DO-MONITOR` },
      });
      ensaio = await prepararEnsaio(config, gradeDeAmanha(), { log: registro.log, telegramUrlBase: urlTelegram });
      const texto = registro.linhas.join('\n');
      expect(texto).toContain('Rede Minas');
      expect(texto).toMatch(/Telegram/);
      expect(texto).not.toContain(TOKEN);
      expect(texto).not.toContain('CHAVE-DO-MONITOR');
    } finally {
      await telegram.parar();
    }
  });

  it('grade de dia que já passou: o log avisa que não há nada a fazer', async () => {
    const grade = gradeDeAmanha({ data: brasilia(Date.now() - 48 * 3_600_000).data });
    ensaio = await prepararEnsaio(configJson(vmixUrl, gcUrl), grade, { log: registro.log });
    expect(registro.linhas.join('\n')).toMatch(/já terminou/);
  });

  // Revisão final, M6: até 30 min depois do fim o ensaio ainda fecha a grade (Rede Minas, gravação, GCs).
  it('grade que terminou há menos de 30 min: o log diz que o ensaio só fecha a grade, não que não fará nada', async () => {
    const { data, hora } = brasilia(Date.now() - 10 * 60_000);
    const grade = {
      data,
      itens: [{ id: 'a', nome: 'Programa A', inicio: hora, tipo: 'gravado', arquivo: CAMINHO, duracao: '00:05:00' }],
    };
    ensaio = await prepararEnsaio(configJson(vmixUrl, gcUrl), grade, { log: registro.log });

    const texto = registro.linhas.join('\n');
    expect(texto).not.toMatch(/não vai fazer nada/);
    expect(texto).toMatch(/só fecha a grade/);
    expect(texto).toMatch(/Rede Minas/);
  });

  describe('Telegram', () => {
    /** A data da grade que a porta de avisos recebe junto com cada aviso. */
    const DATA = '2026-12-17';
    let telegram: ServidorHttpFalso;
    let urlTelegram: string;

    beforeEach(async () => {
      telegram = new ServidorHttpFalso();
      urlTelegram = await telegram.iniciar();
    });

    afterEach(async () => {
      await telegram.parar();
    });

    // O token nunca vai ao log, nem quando o envio dá certo nem quando falha.
    it('com Telegram, o aviso sai pela fila; nenhuma linha do log tem o token, nem quando o envio falha', async () => {
      const config = configJson(vmixUrl, gcUrl, { telegram: { token: TOKEN, chatId: '-100123' } });
      ensaio = await prepararEnsaio(config, gradeDeAmanha(), { log: registro.log, telegramUrlBase: urlTelegram });
      ensaio.iniciar();

      await ensaio.avisos.enviar(
        { chave: 'um', tipo: 'falhou', texto: '14h00 — primeiro aviso', em: Date.now() },
        DATA,
      );
      await ate(() => telegram.requisicoes.length === 1, 5000, 'o primeiro aviso chegar ao Telegram');
      expect(telegram.requisicoes[0].caminho).toBe(`/bot${TOKEN}/sendMessage`);
      expect(JSON.parse(telegram.requisicoes[0].corpo)).toEqual({ chat_id: '-100123', text: '14h00 — primeiro aviso' });

      telegram.status = 500;
      await ensaio.avisos.enviar(
        { chave: 'dois', tipo: 'falhou', texto: '14h01 — segundo aviso', em: Date.now() },
        DATA,
      );
      await ate(() => registro.linhas.some((l) => l.includes('Telegram: não consegui enviar')), 5000, 'o erro do Telegram ir ao log');
      expect(telegram.requisicoes[1].caminho).toBe(`/bot${TOKEN}/sendMessage`);

      for (const linha of registro.linhas) {
        expect(linha).not.toContain(TOKEN);
        expect(linha).not.toContain(encodeURIComponent(TOKEN));
      }
    });

    it('parar desliga o laço da fila do Telegram', async () => {
      const config = configJson(vmixUrl, gcUrl, { telegram: { token: TOKEN, chatId: '-100123' } });
      ensaio = await prepararEnsaio(config, gradeDeAmanha(), { log: registro.log, telegramUrlBase: urlTelegram });
      ensaio.iniciar();
      await ensaio.avisos.enviar({ chave: 'um', tipo: 'falhou', texto: 'antes de parar', em: Date.now() }, DATA);
      await ate(() => telegram.requisicoes.length === 1, 5000, 'o aviso chegar com o laço ligado');
      // Um envio em andamento termina (e esvazia a fila que houver) mesmo depois do `parar`: espera ele acabar.
      await ate(() => telegram.emAtendimento === 0, 5000, 'o envio terminar');
      await dormir(100);

      ensaio.parar();
      await ensaio.avisos.enviar({ chave: 'dois', tipo: 'falhou', texto: 'depois de parar', em: Date.now() }, DATA);
      await dormir(1500);
      expect(telegram.requisicoes).toHaveLength(1);
    });

    it('sem Telegram, os avisos vão para o log', async () => {
      ensaio = await prepararEnsaio(configJson(vmixUrl, gcUrl), gradeDeAmanha(), { log: registro.log });
      await ensaio.avisos.enviar(
        { chave: 'um', tipo: 'falhou', texto: '14h00 — aviso de teste', em: Date.now() },
        DATA,
      );
      expect(registro.linhas).toContain('Aviso: 14h00 — aviso de teste');
    });
  });

  describe('main', () => {
    let pasta: string;
    let console_: { log: jest.SpyInstance; error: jest.SpyInstance };

    beforeEach(async () => {
      pasta = await mkdtemp(join(tmpdir(), 'ensaio-'));
      console_ = {
        log: jest.spyOn(console, 'log').mockImplementation(() => undefined),
        error: jest.spyOn(console, 'error').mockImplementation(() => undefined),
      };
    });

    afterEach(async () => {
      jest.restoreAllMocks();
      await rm(pasta, { recursive: true, force: true });
    });

    const escrever = async (nome: string, conteudo: unknown): Promise<string> => {
      const arquivo = join(pasta, nome);
      await writeFile(arquivo, typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo));
      return arquivo;
    };
    const saidaDeErro = (): string => console_.error.mock.calls.map((c) => String(c[0])).join('\n');

    it('sem argumentos: mostra o uso e sai com 2', async () => {
      await expect(main([])).resolves.toBe(2);
      expect(saidaDeErro()).toContain('Uso: node dist/runtime/ensaio.js --grade');
    });

    it('--ajuda: mostra o uso e sai com 0', async () => {
      await expect(main(['--ajuda'])).resolves.toBe(0);
      expect(console_.log.mock.calls.join('\n')).toContain('Uso: node dist/runtime/ensaio.js --grade');
    });

    it('arquivo que não existe, JSON quebrado e configuração inválida: sai com 1 e diz o que houve', async () => {
      const config = await escrever('config.json', configJson(vmixUrl, gcUrl));
      const grade = await escrever('grade.json', gradeDeAmanha());

      await expect(main(['--grade', join(pasta, 'nao-existe.json'), '--config', config])).resolves.toBe(1);
      expect(saidaDeErro()).toContain('nao-existe.json');

      const quebrado = await escrever('quebrado.json', '{ "telegram": { "token": "SEGREDO-DO-TOKEN", } }');
      await expect(main(['--grade', grade, '--config', quebrado])).resolves.toBe(1);
      expect(saidaDeErro()).toMatch(/não é um JSON válido \(linha 1, coluna \d+\)/);
      expect(saidaDeErro()).not.toContain('SEGREDO-DO-TOKEN');

      const semInputs = await escrever('sem-inputs.json', { vmix: { inputs: {} } });
      await expect(main(['--grade', grade, '--config', semInputs])).resolves.toBe(1);
      expect(saidaDeErro()).toContain('vmix.inputs.redeMinas');
      expect(vmix.chamadas).toEqual([]);
    });

    it('arquivo salvo com a marca de UTF-8 (BOM) do Bloco de Notas é aceito', async () => {
      const config = await escrever('config.json', `\uFEFF${JSON.stringify(configJson(vmixUrl, gcUrl))}`);
      const grade = await escrever('grade.json', gradeDeAmanha());
      const sinais = new EventEmitter();
      const execucao = main(['--grade', grade, '--config', config], {
        sinais: sinais as unknown as Pick<NodeJS.Process, 'once'>,
        log: registro.log,
      });
      await ate(() => registro.linhas.some((l) => l.includes('Ensaio rodando')), 5000, 'o ensaio partir');
      sinais.emit('SIGTERM', 'SIGTERM');
      await expect(execucao).resolves.toBe(0);
    });

    // Ctrl+C e SIGTERM: o runtime para (a fila do Telegram é a do teste de `parar`, acima) e o main devolve 0.
    it.each(['SIGINT', 'SIGTERM'])('%s: para o runtime e sai com 0', async (sinal) => {
      const inicio = (Math.floor(Date.now() / 1000) + 1) * 1000 + 1000;
      const { data, hora } = brasilia(inicio);
      const grade = await escrever('grade.json', {
        data,
        itens: [{ id: 'a', inicio: hora, tipo: 'gravado', arquivo: CAMINHO, duracao: '01:00:00' }],
      });
      const config = await escrever('config.json', configJson(vmixUrl, gcUrl));
      const sinais = new EventEmitter();
      const execucao = main(['--grade', grade, '--config', config], {
        sinais: sinais as unknown as Pick<NodeJS.Process, 'once'>,
        log: registro.log,
      });
      await ate(() => vmix.chamadas.some((c) => c.nome === 'Cut'), 10_000, 'o gravado ir ao ar');
      const antes = vmix.leiturasDeEstado;
      await dormir(700);
      expect(vmix.leiturasDeEstado).toBeGreaterThan(antes);

      sinais.emit(sinal, sinal);
      await expect(execucao).resolves.toBe(0);
      expect(registro.linhas.some((l) => l.includes(`Recebi ${sinal}`))).toBe(true);
      expect(registro.linhas.some((l) => l.includes('Ensaio parado'))).toBe(true);

      await dormir(300); // uma leitura em andamento termina
      const depois = vmix.leiturasDeEstado;
      await dormir(800);
      expect(vmix.leiturasDeEstado).toBe(depois);
    }, 20_000);
  });

  // O ensaio de verdade, em tempo real (~8 s): o motor nasce na hora (a grade começa em segundos, dentro dos 10 min de
  // preparo) e o corte do gravado cai no horário, no `PO·` do arquivo, seguido da Rede Minas ao fim.
  it('ensaio contra o vMix falso', async () => {
    const agora = Date.now();
    const inicio = (Math.floor(agora / 1000) + 1) * 1000 + 2000;
    const fim = inicio + 3000;
    const { data, hora: horaInicio } = brasilia(inicio);
    const horaFim = brasilia(fim).hora;
    const grade = {
      data,
      itens: [
        {
          id: 'a',
          nome: 'Programa A',
          inicio: horaInicio,
          tipo: 'gravado',
          arquivo: CAMINHO,
          duracao: '00:00:03',
          transicao: 'corte',
          gravar: false,
          gcs: [{ gc: 'gc-ensaio', de: 'inicio', deslocamento: '00:00:01', duracao: '00:00:01' }],
        },
      ],
      gravacoes: [
        { horario: horaInicio, comando: 'iniciar' },
        { horario: horaFim, comando: 'parar' },
      ],
    };

    ensaio = await prepararEnsaio(configJson(vmixUrl, gcUrl), grade, { log: registro.log });
    ensaio.iniciar();

    const chamadas = vmix.chamadas;
    const chaveDoPo = (): string | undefined => chamadas.find((c) => c.nome === 'SetInputName')?.params.Input;
    // O corte para a Rede Minas que vem depois do corte para o `PO·`.
    const corteNaRedeMinas = (): number => {
      const dopo = chamadas.findIndex((c) => c.nome === 'Cut' && c.params.Input === chaveDoPo());
      return dopo < 0 ? -1 : chamadas.findIndex((c, i) => i > dopo && c.nome === 'Cut' && c.params.Input === 'key-rm');
    };
    await ate(() => corteNaRedeMinas() >= 0, 15_000, 'o corte para a Rede Minas depois do gravado');
    await ate(() => chamadas.some((c) => c.nome === 'StopRecording'), 5000, 'a gravação parar');
    await ate(() => gc.requisicoes.length >= 2, 5000, 'o GC entrar e sair');
    await ate(() => registro.linhas.some((l) => l.includes('fim da grade')), 5000, 'o aviso de fim da grade no log');

    // O arquivo entra no vMix, é renomeado para `PO·<chave>·<hash8>`, toca e vai ao ar na hora.
    const adicionar = chamadas.find((c) => c.nome === 'AddInput');
    expect(adicionar?.params.Value).toBe(`Video|${CAMINHO}`);
    const renomear = chamadas.find((c) => c.nome === 'SetInputName');
    expect(renomear?.params.Value).toBe(tituloCarga('a:item', CAMINHO));
    expect(renomear?.params.Value).toMatch(/^PO·a:item·[0-9a-f]{8}$/);
    const chavePo = renomear?.params.Input as string;
    const tocar = chamadas.find((c) => c.nome === 'Play' && c.params.Input === chavePo);
    const cortar = chamadas.find((c) => c.nome === 'Cut' && c.params.Input === chavePo);
    expect(tocar).toBeDefined();
    expect(cortar).toBeDefined();
    const ordem = [adicionar, renomear, tocar, cortar].map((c) => chamadas.indexOf(c as (typeof chamadas)[number]));
    expect(ordem).toEqual([...ordem].sort((a, b) => a - b));
    expect(cortar!.em).toBeGreaterThanOrEqual(inicio);
    expect(cortar!.em - inicio).toBeLessThanOrEqual(1000);

    // Depois do fim do gravado, a Rede Minas (pela key, que a configuração resolveu do número 2).
    const voltar = chamadas[corteNaRedeMinas()];
    expect(voltar.params.Input).toBe('key-rm');
    expect(voltar.em).toBeGreaterThanOrEqual(fim);
    expect(voltar.em - fim).toBeLessThanOrEqual(1000);

    // Gravação e GC nos horários da grade.
    const comecoGravacao = chamadas.find((c) => c.nome === 'StartRecording');
    expect(comecoGravacao).toBeDefined();
    expect(comecoGravacao!.em - inicio).toBeLessThanOrEqual(1000);
    expect(gc.requisicoes.map((r) => `${r.metodo} ${r.caminho}`)).toEqual([
      'POST /api/operador/gcs-padrao/gc-ensaio/on-air',
      'POST /api/operador/gcs-padrao/gc-ensaio/off-air',
    ]);

    // Os avisos vão para o log, porque não há Telegram.
    expect(registro.linhas.some((l) => l.startsWith('Aviso: ') && l.includes('fim da grade'))).toBe(true);

    ensaio.parar();
    // Dá tempo de uma chamada ao vMix que ainda estava no ar terminar antes de os servidores fecharem.
    await dormir(300);
  }, 30_000);
});
