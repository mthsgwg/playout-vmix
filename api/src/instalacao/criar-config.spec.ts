import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { camposObsoletos, lerConfig } from '../runtime/config';
import { configNova, main, OpcoesDaConfigNova } from './criar-config';

const ARQUIVO_DO_MODELO = join(__dirname, '..', '..', 'exemplos', 'playout.config.json');
const modelo = (): unknown => JSON.parse(readFileSync(ARQUIVO_DO_MODELO, 'utf8')) as unknown;

const OPCOES: OpcoesDaConfigNova = {
  programa: 'C:\\Program Files (x86)\\vMix\\vMix64.exe',
  preset: 'D:\\Presets\\Programação da Tarde.vmix',
  ffmpeg: 'C:\\ProgramData\\NTV-Playout\\bin\\ffmpeg\\bin',
  dados: 'C:\\ProgramData\\NTV-Playout',
};

const ARGV = [
  '--saida', 'C:\\ProgramData\\NTV-Playout\\playout.config.json',
  '--programa', OPCOES.programa,
  '--preset', OPCOES.preset,
  '--ffmpeg', OPCOES.ffmpeg,
  '--dados', OPCOES.dados,
];

describe('configNova', () => {
  it('passa no lerConfig', () => {
    expect(() => lerConfig(JSON.parse(configNova(modelo(), OPCOES)))).not.toThrow();
  });

  it('põe os campos da máquina: reabrir, snapshots, gravações, ffprobe/ffmpeg, pastas, serviço', () => {
    const config = lerConfig(JSON.parse(configNova(modelo(), OPCOES)));
    expect(config.vmix.reabrir).toEqual({
      tarefa: 'PlayoutReabrirVmix',
      programa: 'C:\\Program Files (x86)\\vMix\\vMix64.exe',
      preset: 'D:\\Presets\\Programação da Tarde.vmix',
    });
    expect(config.vmix.pastaSnapshots).toBe('C:\\ProgramData\\NTV-Playout\\snapshots');
    expect(config.vmix.pastaGravacoes).toBeNull();
    expect(config.midia.ffprobe).toBe('C:\\ProgramData\\NTV-Playout\\bin\\ffmpeg\\bin\\ffprobe.exe');
    expect(config.midia.ffmpeg).toBe('C:\\ProgramData\\NTV-Playout\\bin\\ffmpeg\\bin\\ffmpeg.exe');
    expect(config.midia.pastas).toEqual([]);
    expect(config.servico).toEqual({ porta: 3200, banco: 'dados/playout.sqlite' });
  });

  it('o resto fica como no modelo, na mesma ordem', () => {
    const base = modelo() as Record<string, Record<string, unknown>>;
    const nova = JSON.parse(configNova(base, OPCOES)) as Record<string, Record<string, unknown>>;
    expect(Object.keys(nova)).toEqual(Object.keys(base));
    expect(nova.ntvGc).toEqual(base.ntvGc);
    expect(nova.tempos).toEqual(base.tempos);
    expect(nova.conferencia).toEqual(base.conferencia);
    expect(nova.vmix.url).toBe(base.vmix.url);
    expect(nova.vmix.inputs).toEqual(base.vmix.inputs);
  });

  it('não mexe no modelo que recebeu', () => {
    const base = modelo();
    const copia = JSON.stringify(base);
    configNova(base, OPCOES);
    expect(JSON.stringify(base)).toBe(copia);
  });

  it('escreve JSON com 2 espaços e \\n no fim', () => {
    const texto = configNova(modelo(), OPCOES);
    expect(texto.endsWith('}\n')).toBe(true);
    expect(texto).toBe(`${JSON.stringify(JSON.parse(texto), null, 2)}\n`);
  });

  it('um preset com espaço e acento volta igual depois do JSON.parse, com as barras escapadas no texto', () => {
    const texto = configNova(modelo(), OPCOES);
    const lido = JSON.parse(texto) as { vmix: { reabrir: { preset: string } } };
    expect(lido.vmix.reabrir.preset).toBe('D:\\Presets\\Programação da Tarde.vmix');
    expect(texto).toContain('"preset": "D:\\\\Presets\\\\Programação da Tarde.vmix"');
  });

  it('um modelo que não é objeto, ou sem vmix e midia, é recusado com a mensagem pronta', () => {
    expect(() => configNova([], OPCOES)).toThrow('o modelo da configuração não é um objeto');
    expect(() => configNova({ midia: {} }, OPCOES)).toThrow('o modelo da configuração não tem o bloco "vmix"');
    expect(() => configNova({ vmix: {} }, OPCOES)).toThrow('o modelo da configuração não tem o bloco "midia"');
  });
});

describe('main', () => {
  const MENSAGEM_DE_CRIADA =
    'Configuração criada em C:\\ProgramData\\NTV-Playout\\playout.config.json. A central de avisos não fica nela: ' +
    'depois de instalar o serviço, rode deploy\\avisos.bat.';

  function ambiente(existeSaida: boolean) {
    const escritos: Array<[string, string]> = [];
    const mensagens: string[] = [];
    const lidos: string[] = [];
    return {
      escritos,
      mensagens,
      lidos,
      deps: {
        existe: (c: string) => existeSaida && c === ARGV[1],
        ler: (c: string) => {
          lidos.push(c);
          return readFileSync(ARQUIVO_DO_MODELO, 'utf8');
        },
        escrever: (c: string, t: string) => {
          escritos.push([c, t]);
        },
        saida: (t: string) => {
          mensagens.push(t);
        },
      },
    };
  }

  it('cria a configuração, avisa o que escrever à mão e devolve 0', () => {
    const a = ambiente(false);
    expect(main(ARGV, a.deps)).toBe(0);
    expect(a.escritos).toHaveLength(1);
    const [caminho, texto] = a.escritos[0];
    expect(caminho).toBe('C:\\ProgramData\\NTV-Playout\\playout.config.json');
    expect(texto).toBe(configNova(modelo(), OPCOES));
    expect(texto.charCodeAt(0)).not.toBe(0xfeff);
    expect(() => lerConfig(JSON.parse(texto))).not.toThrow();
    expect(a.mensagens).toEqual([MENSAGEM_DE_CRIADA]);
  });

  it('a configuração criada não tem telegram nem sinalDeVida, e a mensagem aponta deploy\\avisos.bat', () => {
    const a = ambiente(false);
    expect(main(ARGV, a.deps)).toBe(0);
    const json = JSON.parse(a.escritos[0][1]) as Record<string, unknown>;
    expect(json).not.toHaveProperty('telegram');
    expect(json).not.toHaveProperty('sinalDeVida');
    expect(camposObsoletos(json)).toEqual([]);
    expect(a.mensagens.join('\n')).toContain('deploy\\avisos.bat');
    expect(a.mensagens.join('\n')).not.toMatch(/telegram|sinal de vida/i);
  });

  it('lê o modelo de api/exemplos/playout.config.json', () => {
    const a = ambiente(false);
    main(ARGV, a.deps);
    expect(a.lidos).toHaveLength(1);
    expect(a.lidos[0]).toBe(ARQUIVO_DO_MODELO);
    expect(existsSync(a.lidos[0])).toBe(true);
  });

  it('se a saída já existe: não mexo nela, nada é lido nem escrito, devolve 1', () => {
    const a = ambiente(true);
    expect(main(ARGV, a.deps)).toBe(1);
    expect(a.escritos).toEqual([]);
    expect(a.lidos).toEqual([]);
    expect(a.mensagens).toEqual([
      'A configuração C:\\ProgramData\\NTV-Playout\\playout.config.json já existe: não mexo nela.',
    ]);
  });

  it.each([
    ['um programa que não é .exe', 'C:\\vMix\\vmix64.bat'],
    ['um programa com aspa simples no nome', "C:\\vMix\\v'mix64.exe"],
  ])('%s: a configuração nova não vale, nada é escrito e devolve 2', (_nome, programa) => {
    const a = ambiente(false);
    const argv = ARGV.map((valor, i) => (i === 3 ? programa : valor));
    expect(main(argv, a.deps)).toBe(2);
    expect(a.escritos).toEqual([]);
    expect(a.mensagens).toHaveLength(1);
    expect(a.mensagens[0]).toMatch(/^Erro: a configuração nova não vale: vmix\.reabrir\.programa: /);
    expect(a.mensagens[0]).not.toContain(programa);
  });

  it.each([
    ['nenhum argumento', []],
    ['sem --saida', ARGV.slice(2)],
    ['sem --programa', [...ARGV.slice(0, 2), ...ARGV.slice(4)]],
    ['sem --preset', [...ARGV.slice(0, 4), ...ARGV.slice(6)]],
    ['sem --ffmpeg', [...ARGV.slice(0, 6), ...ARGV.slice(8)]],
    ['sem --dados', ARGV.slice(0, 8)],
    ['valor faltando no fim', [...ARGV.slice(0, 9), '--dados']],
    ['valor que é outra opção', ['--saida', '--programa', ...ARGV.slice(2)]],
    ['valor vazio', ['--saida', '', ...ARGV.slice(2)]],
    ['opção repetida', [...ARGV, '--dados', 'D:\\outra']],
    ['opção desconhecida', [...ARGV, '--force', 'sim']],
  ])('argumento errado (%s): escreve o uso, não escreve nada e devolve 2', (_nome, argv) => {
    const a = ambiente(false);
    expect(main(argv, a.deps)).toBe(2);
    expect(a.escritos).toEqual([]);
    expect(a.mensagens).toHaveLength(1);
    expect(a.mensagens[0]).toContain(
      'Uso: node api/dist/instalacao/criar-config.js --saida <arquivo> --programa <exe> --preset <vmix> --ffmpeg <pasta bin> --dados <pasta>',
    );
  });

  it('se o modelo não pode ser lido, diz o motivo e devolve 1 sem escrever', () => {
    const a = ambiente(false);
    const deps = {
      ...a.deps,
      ler: () => {
        throw new Error('ENOENT: no such file');
      },
    };
    expect(main(ARGV, deps)).toBe(1);
    expect(a.escritos).toEqual([]);
    expect(a.mensagens).toEqual(['Erro: não consegui criar a configuração: ENOENT: no such file']);
  });
});
