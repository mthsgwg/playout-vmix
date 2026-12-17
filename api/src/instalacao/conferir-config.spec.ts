import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AmbienteDaConferencia, conferirConfig, LinhaDaConferencia, main } from './conferir-config';
import { configNova } from './criar-config';

const PROGRAMA = 'C:\\Program Files (x86)\\vMix\\vMix64.exe';
const PRESET = 'D:\\Presets\\Programação da Tarde.vmix';
const FFPROBE = 'C:\\ffmpeg\\bin\\ffprobe.exe';
const FFMPEG = 'C:\\ffmpeg\\bin\\ffmpeg.exe';
const VIDEOS = 'D:\\Programas';
const GRAVACOES = 'E:\\Gravacoes';
const TOKEN = '123:SEGREDO';
const CHAT = '-1009876543210';
const SINAL = 'https://hc-ping.example/SEGREDO-DO-SINAL';
/**
 * O erro de edição à mão que vaza: o token sem aspas. Aí o `JSON.parse` do Node não dá a posição: cita um pedaço do texto
 * em volta (`Unexpected token 'a', ..." "token": abc123:SEG"... is not valid JSON`).
 */
const JSON_COM_TOKEN_SEM_ASPAS = `{ "telegram": { "token": abc123:SEGREDO, "chatId": "${CHAT}" } }`;
/** Pedaços do texto acima que nenhuma mensagem sobre ele pode repetir (nem o começo do token, nem o nome do campo). */
const PEDACOS_DO_TEXTO = ['abc123', ':SEG', 'SEG', CHAT, '"token"', '"chatId"'];

const MODELO = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'exemplos', 'playout.config.json'), 'utf8'),
) as Record<string, unknown>;

/** Uma configuração completa: tudo configurado (sem os campos velhos `telegram` e `sinalDeVida`). */
function completa(): Record<string, any> {
  const config = JSON.parse(
    configNova(MODELO, {
      programa: PROGRAMA,
      preset: PRESET,
      ffmpeg: 'C:\\ffmpeg\\bin',
      dados: 'C:\\ProgramData\\NTV-Playout',
    }),
  ) as Record<string, any>;
  config.vmix.pastaGravacoes = GRAVACOES;
  config.midia.pastas = [VIDEOS];
  return config;
}

/** A configuração instalada antes da central de avisos, com o token e a URL do monitor ainda preenchidos. */
function comCamposVelhos(): Record<string, any> {
  return { ...completa(), telegram: { token: TOKEN, chatId: CHAT }, sinalDeVida: { url: SINAL } };
}

const TELEGRAM_COM_VALOR =
  'o campo "telegram" não é mais usado (os avisos vão pela central de avisos) e guarda um segredo velho: apague-o';
const SINAL_COM_VALOR =
  'o campo "sinalDeVida" não é mais usado (o sinal de vida vai pela central de avisos) e guarda um segredo velho: apague-o';

interface Ambiente extends AmbienteDaConferencia {
  rodou: Array<[string, readonly string[]]>;
}

/** Um ambiente de mentira: o que existe, o que roda. Nada de arquivo nem processo de verdade. */
function ambiente(existentes: string[], rodam: string[]): Ambiente {
  const rodou: Array<[string, readonly string[]]> = [];
  return {
    rodou,
    existe: (c) => existentes.includes(c),
    roda: (programa, args) => {
      rodou.push([programa, args]);
      return Promise.resolve(rodam.includes(programa));
    },
  };
}

const TUDO_EXISTE = [PROGRAMA, PRESET, VIDEOS, GRAVACOES];
const TUDO_RODA = [FFPROBE, FFMPEG];
const textos = (linhas: LinhaDaConferencia[]): string[] => linhas.map((l) => l.texto);

describe('conferirConfig', () => {
  it('tudo certo: as linhas, em ordem, todas OK', async () => {
    const linhas = await conferirConfig(JSON.stringify(completa()), ambiente(TUDO_EXISTE, TUDO_RODA));
    expect(linhas).toEqual([
      { ok: true, texto: 'a configuração é válida' },
      { ok: true, texto: `programa do vMix: ${PROGRAMA}` },
      { ok: true, texto: `preset do vMix: ${PRESET}` },
      { ok: true, texto: `ffprobe: ${FFPROBE}` },
      { ok: true, texto: `ffmpeg: ${FFMPEG}` },
    ]);
  });

  it('roda o ffprobe e o ffmpeg com -version, nessa ordem', async () => {
    const amb = ambiente(TUDO_EXISTE, TUDO_RODA);
    await conferirConfig(JSON.stringify(completa()), amb);
    expect(amb.rodou).toEqual([
      [FFPROBE, ['-version']],
      [FFMPEG, ['-version']],
    ]);
  });

  it('a configuração recém-criada pelo instalador: cada ATENÇÃO, na ordem', async () => {
    const nova = configNova(MODELO, {
      programa: PROGRAMA,
      preset: PRESET,
      ffmpeg: 'C:\\ffmpeg\\bin',
      dados: 'C:\\ProgramData\\NTV-Playout',
    });
    const linhas = await conferirConfig(nova, ambiente([PROGRAMA, PRESET], TUDO_RODA));
    expect(linhas).toEqual([
      { ok: true, texto: 'a configuração é válida' },
      { ok: true, texto: `programa do vMix: ${PROGRAMA}` },
      { ok: true, texto: `preset do vMix: ${PRESET}` },
      { ok: true, texto: `ffprobe: ${FFPROBE}` },
      { ok: true, texto: `ffmpeg: ${FFMPEG}` },
      { ok: false, texto: 'midia.pastas vazia: o Escolher… das telas não mostra pasta nenhuma' },
      { ok: false, texto: 'vmix.pastaGravacoes vazia: a conferência não olha o espaço em disco' },
    ]);
  });

  it('tudo errado: todas as ATENÇÕES, com os textos exatos e na ordem', async () => {
    const config = completa();
    config.midia.pastas = [VIDEOS, 'D:\\Outra'];
    config.telegram = null;
    config.sinalDeVida = null;
    const linhas = await conferirConfig(JSON.stringify(config), ambiente([], []));
    expect(linhas).toEqual([
      { ok: true, texto: 'a configuração é válida' },
      { ok: false, texto: `o programa do vMix não existe: ${PROGRAMA}` },
      { ok: false, texto: `o preset do vMix não existe: ${PRESET}` },
      { ok: false, texto: `o ffprobe não roda (${FFPROBE}): sem ele, armar e conferir falham` },
      {
        ok: false,
        texto: `o ffmpeg não roda (${FFMPEG}): sem ele, uma imagem congelada na origem passa por live normal`,
      },
      { ok: false, texto: `a pasta de vídeos não existe: ${VIDEOS}` },
      { ok: false, texto: 'a pasta de vídeos não existe: D:\\Outra' },
      { ok: false, texto: `a pasta de gravações não existe: ${GRAVACOES}` },
      { ok: false, texto: 'o campo "telegram" não é mais usado (os avisos vão pela central de avisos)' },
      { ok: false, texto: 'o campo "sinalDeVida" não é mais usado (o sinal de vida vai pela central de avisos)' },
    ]);
  });

  it('telegram com valor: ATENÇÃO que manda apagar o segredo velho, sem repetir o valor', async () => {
    const linhas = await conferirConfig(JSON.stringify(comCamposVelhos()), ambiente(TUDO_EXISTE, TUDO_RODA));
    expect(linhas.slice(-2)).toEqual([
      { ok: false, texto: TELEGRAM_COM_VALOR },
      { ok: false, texto: SINAL_COM_VALOR },
    ]);
    const tudo = textos(linhas).join('\n');
    for (const segredo of [TOKEN, CHAT, SINAL, 'SEGREDO']) expect(tudo).not.toContain(segredo);
  });

  it('telegram e sinalDeVida malformados (o lerConfig os ignora): a configuração vale e a ATENÇÃO não repete o valor', async () => {
    const config = { ...completa(), telegram: `token ${TOKEN}`, sinalDeVida: [SINAL] };
    const linhas = await conferirConfig(JSON.stringify(config), ambiente(TUDO_EXISTE, TUDO_RODA));
    expect(linhas[0]).toEqual({ ok: true, texto: 'a configuração é válida' });
    expect(linhas.slice(-2)).toEqual([
      { ok: false, texto: TELEGRAM_COM_VALOR },
      { ok: false, texto: SINAL_COM_VALOR },
    ]);
    const tudo = textos(linhas).join('\n');
    for (const segredo of [TOKEN, SINAL, 'SEGREDO']) expect(tudo).not.toContain(segredo);
  });

  it('só o preset faltando: o programa continua OK', async () => {
    const linhas = await conferirConfig(JSON.stringify(completa()), ambiente([PROGRAMA, VIDEOS, GRAVACOES], TUDO_RODA));
    expect(linhas.slice(1, 3)).toEqual([
      { ok: true, texto: `programa do vMix: ${PROGRAMA}` },
      { ok: false, texto: `o preset do vMix não existe: ${PRESET}` },
    ]);
  });

  it('só o ffmpeg que não roda: o ffprobe continua OK', async () => {
    const linhas = await conferirConfig(JSON.stringify(completa()), ambiente(TUDO_EXISTE, [FFPROBE]));
    expect(linhas.slice(3, 5).map((l) => l.ok)).toEqual([true, false]);
  });

  it('um programa que falha ao rodar (a promessa rejeita) vale como "não roda"', async () => {
    const amb: AmbienteDaConferencia = {
      existe: () => true,
      roda: () => Promise.reject(new Error('EPERM')),
    };
    const linhas = await conferirConfig(JSON.stringify(completa()), amb);
    expect(linhas[3]).toEqual({
      ok: false,
      texto: `o ffprobe não roda (${FFPROBE}): sem ele, armar e conferir falham`,
    });
  });

  it('sem vmix.reabrir: avisa e não confere programa nem preset', async () => {
    const config = completa();
    config.vmix.reabrir = null;
    const linhas = await conferirConfig(JSON.stringify(config), ambiente(TUDO_EXISTE, TUDO_RODA));
    expect(textos(linhas).slice(0, 3)).toEqual([
      'a configuração é válida',
      'sem vmix.reabrir: o playout não reabre o vMix se ele fechar ou travar',
      `ffprobe: ${FFPROBE}`,
    ]);
    expect(linhas[1].ok).toBe(false);
  });

  it('o nome do ffprobe no PATH (o modelo antigo) também é rodado como está', async () => {
    const config = completa();
    config.midia.ffprobe = 'ffprobe';
    config.midia.ffmpeg = 'ffmpeg';
    const amb = ambiente(TUDO_EXISTE, ['ffprobe', 'ffmpeg']);
    const linhas = await conferirConfig(JSON.stringify(config), amb);
    expect(textos(linhas).slice(3, 5)).toEqual(['ffprobe: ffprobe', 'ffmpeg: ffmpeg']);
  });

  it('pasta de vídeos que existe e pasta de gravações que existe não geram linha', async () => {
    const linhas = await conferirConfig(JSON.stringify(completa()), ambiente(TUDO_EXISTE, TUDO_RODA));
    expect(textos(linhas).filter((t) => /pasta/i.test(t))).toEqual([]);
  });

  describe('configuração que não vale', () => {
    it.each([
      ['vírgula faltando', `{ "telegram": { "token": "${TOKEN}" "chatId": "${CHAT}" } }`],
      ['token sem aspas (o Node cita um pedaço do texto)', JSON_COM_TOKEN_SEM_ASPAS],
    ])('JSON quebrado, %s: só uma linha, sem pedaço do texto', async (_nome, quebrado) => {
      const linhas = await conferirConfig(quebrado, ambiente(TUDO_EXISTE, TUDO_RODA));
      expect(linhas).toHaveLength(1);
      expect(linhas[0].ok).toBe(false);
      expect(linhas[0].texto.startsWith('a configuração não vale: ')).toBe(true);
      expect(linhas[0].texto).not.toContain(TOKEN);
      for (const pedaco of PEDACOS_DO_TEXTO) expect(linhas[0].texto).not.toContain(pedaco);
    });

    it('texto vazio e JSON truncado também são uma linha só', async () => {
      for (const texto of ['', '{"vmix":']) {
        const linhas = await conferirConfig(texto, ambiente([], []));
        expect(linhas).toHaveLength(1);
        expect(linhas[0].ok).toBe(false);
        expect(linhas[0].texto.startsWith('a configuração não vale: ')).toBe(true);
      }
    });

    it('lerConfig recusa: a mensagem dele, só o caminho do campo', async () => {
      const config = completa();
      config.vmix.reabrir.programa = 'C:\\vMix\\vmix64.bat';
      const linhas = await conferirConfig(JSON.stringify(config), ambiente(TUDO_EXISTE, TUDO_RODA));
      expect(linhas).toHaveLength(1);
      expect(linhas[0].ok).toBe(false);
      expect(linhas[0].texto).toMatch(/^a configuração não vale: vmix\.reabrir\.programa: /);
    });

    it('campo desconhecido: nenhum processo é rodado', async () => {
      const config = { ...completa(), telegrma: { token: TOKEN } };
      const amb = ambiente(TUDO_EXISTE, TUDO_RODA);
      const linhas = await conferirConfig(JSON.stringify(config), amb);
      expect(linhas).toHaveLength(1);
      expect(linhas[0].texto).not.toContain(TOKEN);
      expect(amb.rodou).toEqual([]);
    });

    it('aceita o arquivo com a marca de UTF-8 no começo (Bloco de Notas antigo)', async () => {
      const linhas = await conferirConfig(`\uFEFF${JSON.stringify(completa())}`, ambiente(TUDO_EXISTE, TUDO_RODA));
      expect(linhas[0]).toEqual({ ok: true, texto: 'a configuração é válida' });
    });
  });

  it('nunca mostra o token, o chat nem a URL do sinal de vida', async () => {
    const saidas: string[] = [];
    const casos: Array<[string, Ambiente]> = [
      [JSON.stringify(comCamposVelhos()), ambiente(TUDO_EXISTE, TUDO_RODA)],
      [JSON.stringify(comCamposVelhos()), ambiente([], [])],
      [`{ "telegram": { "token": "${TOKEN}", "chatId": "${CHAT}" } ]`, ambiente([], [])],
      [JSON_COM_TOKEN_SEM_ASPAS, ambiente([], [])],
      [JSON.stringify({ ...comCamposVelhos(), tempos: { naoExiste: 1 } }), ambiente([], [])],
    ];
    for (const [texto, amb] of casos) saidas.push(...textos(await conferirConfig(texto, amb)));
    expect(saidas).toContain(TELEGRAM_COM_VALOR);
    const tudo = saidas.join('\n');
    expect(tudo).not.toContain(TOKEN);
    expect(tudo).not.toContain(SINAL);
    for (const pedaco of PEDACOS_DO_TEXTO) expect(tudo).not.toContain(pedaco);
  });
});

describe('main', () => {
  const ARQUIVO = 'C:\\ProgramData\\NTV-Playout\\playout.config.json';

  async function roda(argv: string[], texto: string, amb: AmbienteDaConferencia) {
    const linhas: string[] = [];
    const lidos: string[] = [];
    const codigo = await main(argv, {
      ler: (c) => {
        lidos.push(c);
        return texto;
      },
      amb,
      saida: (t) => {
        linhas.push(t);
      },
    });
    return { codigo, linhas, lidos };
  }

  it('escreve cada linha como "OK       <texto>" ou "ATENÇÃO  <texto>" e devolve 0', async () => {
    const config = completa();
    config.telegram = null;
    const { codigo, linhas, lidos } = await roda(
      ['--config', ARQUIVO],
      JSON.stringify(config),
      ambiente(TUDO_EXISTE, TUDO_RODA),
    );
    expect(codigo).toBe(0);
    expect(lidos).toEqual([ARQUIVO]);
    expect(linhas).toEqual([
      'OK       a configuração é válida',
      `OK       programa do vMix: ${PROGRAMA}`,
      `OK       preset do vMix: ${PRESET}`,
      `OK       ffprobe: ${FFPROBE}`,
      `OK       ffmpeg: ${FFMPEG}`,
      'ATENÇÃO  o campo "telegram" não é mais usado (os avisos vão pela central de avisos)',
    ]);
  });

  it('configuração que não vale: uma linha ATENÇÃO e ainda assim 0 (é um relatório)', async () => {
    const { codigo, linhas } = await roda(['--config', ARQUIVO], '{ quebrado', ambiente([], []));
    expect(codigo).toBe(0);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].startsWith('ATENÇÃO  a configuração não vale: ')).toBe(true);
  });

  it('arquivo que não abre: uma linha ATENÇÃO e 0, sem repetir o erro do sistema', async () => {
    const linhas: string[] = [];
    const codigo = await main(['--config', ARQUIVO], {
      ler: () => {
        throw Object.assign(new Error(`ENOENT: no such file or directory, open '${ARQUIVO}'`), { code: 'ENOENT' });
      },
      amb: ambiente([], []),
      saida: (t) => {
        linhas.push(t);
      },
    });
    expect(codigo).toBe(0);
    expect(linhas).toEqual([`ATENÇÃO  a configuração não vale: não consegui ler o arquivo "${ARQUIVO}" (ENOENT)`]);
  });

  it('nunca mostra o token, o chat nem a URL do sinal de vida', async () => {
    const { linhas } = await roda(['--config', ARQUIVO], JSON.stringify(completa()), ambiente([], []));
    const tudo = linhas.join('\n');
    expect(tudo).not.toContain('SEGREDO');
    expect(tudo).not.toContain(CHAT);
    expect(tudo).not.toContain(SINAL);
  });

  it('JSON quebrado com o token sem aspas: a linha ATENÇÃO não cita pedaço do texto', async () => {
    const { codigo, linhas } = await roda(['--config', ARQUIVO], JSON_COM_TOKEN_SEM_ASPAS, ambiente([], []));
    expect(codigo).toBe(0);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].startsWith('ATENÇÃO  a configuração não vale: ')).toBe(true);
    for (const pedaco of PEDACOS_DO_TEXTO) expect(linhas[0]).not.toContain(pedaco);
  });

  it.each([
    ['nenhum argumento', []],
    ['--config sem arquivo', ['--config']],
    ['--config com outra opção no lugar', ['--config', '--x']],
    ['--config repetido', ['--config', ARQUIVO, '--config', ARQUIVO]],
    ['opção desconhecida', ['--config', ARQUIVO, '--x', 'y']],
  ])('argumento errado (%s): escreve o uso e devolve 2, sem ler nada', async (_nome, argv) => {
    const { codigo, linhas, lidos } = await roda(argv, '{}', ambiente([], []));
    expect(codigo).toBe(2);
    expect(lidos).toEqual([]);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toContain('Uso: node api/dist/instalacao/conferir-config.js --config <arquivo>');
  });
});
