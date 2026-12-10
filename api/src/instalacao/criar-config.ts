import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, win32 } from 'node:path';
import { lerConfig } from '../runtime/config';

/**
 * Cria `playout.config.json` a partir do modelo `exemplos/playout.config.json`. Quem chama é o `setup.ps1`:
 *
 *   node api/dist/instalacao/criar-config.js --saida <arquivo> --programa <exe> --preset <vmix> --ffmpeg <pasta bin> --dados <pasta>
 *
 * Nunca recebe nem escreve segredo: o token do Telegram, o chat e a URL do sinal de vida ficam `null`, para escrever à mão.
 */

const USO = `Uso: node api/dist/instalacao/criar-config.js --saida <arquivo> --programa <exe> --preset <vmix> --ffmpeg <pasta bin> --dados <pasta>

  --saida <arquivo>    onde criar a configuração (se o arquivo já existe, não mexo nele)
  --programa <exe>     o executável do vMix (por exemplo C:\\Program Files (x86)\\vMix\\vMix64.exe)
  --preset <arquivo>   o preset do vMix que o playout abre
  --ffmpeg <pasta>     a pasta bin do ffmpeg (com ffmpeg.exe e ffprobe.exe)
  --dados <pasta>      a pasta de dados do playout (os snapshots ficam em <pasta>\\snapshots)`;

/** De onde sai o modelo: `api/exemplos`, a partir de `api/dist/instalacao` ou de `api/src/instalacao`. */
const MODELO = join(__dirname, '..', '..', 'exemplos', 'playout.config.json');

export interface OpcoesDaConfigNova {
  /** O executável do vMix. */
  programa: string;
  /** O preset do vMix que a tarefa agendada abre. */
  preset: string;
  /** A pasta `bin` do ffmpeg (com `ffprobe.exe` e `ffmpeg.exe`). */
  ffmpeg: string;
  /** A pasta de dados do playout (os snapshots do detector de sinal ficam dentro dela). */
  dados: string;
}

type Objeto = Record<string, unknown>;

/** Um bloco do modelo que precisa ser objeto, para o resto do arquivo poder ser copiado como está. */
function bloco(valor: unknown, nome: string): Objeto {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
    throw new Error(nome === '' ? 'o modelo da configuração não é um objeto' : `o modelo da configuração não tem o bloco "${nome}"`);
  }
  return valor as Objeto;
}

/**
 * O modelo com os campos desta máquina: o vMix que a tarefa reabre, os snapshots e o ffmpeg dentro das pastas do
 * playout, nenhuma pasta de vídeos nem de gravações, e os segredos `null`. O resto fica como no modelo. Os caminhos são
 * do Windows em qualquer sistema (`win32`), e o `JSON.stringify` escapa as barras, os espaços e os acentos.
 */
export function configNova(modelo: unknown, o: OpcoesDaConfigNova): string {
  const raiz = bloco(modelo, '');
  const vmix = bloco(raiz.vmix, 'vmix');
  const midia = bloco(raiz.midia, 'midia');
  const nova = {
    ...raiz,
    vmix: {
      ...vmix,
      pastaSnapshots: win32.join(o.dados, 'snapshots'),
      pastaGravacoes: null,
      reabrir: { tarefa: 'PlayoutReabrirVmix', programa: o.programa, preset: o.preset },
    },
    telegram: null,
    sinalDeVida: null,
    servico: { porta: 3200, banco: 'dados/playout.sqlite' },
    midia: {
      ...midia,
      ffprobe: win32.join(o.ffmpeg, 'ffprobe.exe'),
      ffmpeg: win32.join(o.ffmpeg, 'ffmpeg.exe'),
      pastas: [],
    },
  };
  return `${JSON.stringify(nova, null, 2)}\n`;
}

const OPCOES_DA_LINHA: Record<string, keyof OpcoesDaConfigNova | 'saida'> = {
  '--saida': 'saida',
  '--programa': 'programa',
  '--preset': 'preset',
  '--ffmpeg': 'ffmpeg',
  '--dados': 'dados',
};

type Argumentos = OpcoesDaConfigNova & { saida: string };

/** Cada opção com o seu valor, uma vez só. */
function lerArgumentos(argv: readonly string[]): { argumentos: Partial<Argumentos>; erro: string | null } {
  const argumentos: Partial<Argumentos> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const opcao = argv[i];
    const nome = OPCOES_DA_LINHA[opcao];
    if (nome === undefined) return { argumentos, erro: `opção desconhecida: ${opcao}` };
    const valor = argv[i + 1];
    if (valor === undefined || valor.trim() === '' || valor.startsWith('--')) {
      return { argumentos, erro: `a opção ${opcao} precisa de um valor logo depois` };
    }
    if (argumentos[nome] !== undefined) return { argumentos, erro: `a opção ${opcao} foi dada mais de uma vez` };
    argumentos[nome] = valor;
  }
  return { argumentos, erro: null };
}

export interface DependenciasCriar {
  /** Padrão: o sistema de arquivos. */
  existe?(caminho: string): boolean;
  /** Lê um arquivo de texto (o modelo). Padrão: o sistema de arquivos, em UTF-8. */
  ler?(caminho: string): string;
  /** Escreve o arquivo em UTF-8 sem BOM, criando a pasta, e nunca por cima de um que já existe. */
  escrever?(caminho: string, texto: string): void;
  /** Padrão: o console. */
  saida?(texto: string): void;
}

const lerNoDisco = (caminho: string): string => readFileSync(caminho, 'utf8');

function escreverNoDisco(caminho: string, texto: string): void {
  mkdirSync(dirname(caminho), { recursive: true });
  // 'wx': se alguém criou o arquivo entre a conferência e agora, falha em vez de apagar a configuração dele.
  writeFileSync(caminho, texto, { encoding: 'utf8', flag: 'wx' });
}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/** A linha de comando: 0 criou, 1 a configuração já existe (ou não deu para criar), 2 argumentos errados (ou que dão uma configuração que não vale). */
export function main(argv: readonly string[], deps: DependenciasCriar = {}): number {
  const existe = deps.existe ?? existsSync;
  const ler = deps.ler ?? lerNoDisco;
  const escrever = deps.escrever ?? escreverNoDisco;
  const saida = deps.saida ?? ((texto: string): void => console.log(texto));

  const { argumentos, erro } = lerArgumentos(argv);
  // Uma configuração que já existe nunca é tocada, nem com os outros argumentos errados.
  if (erro === null && argumentos.saida !== undefined && existe(argumentos.saida)) {
    saida(`A configuração ${argumentos.saida} já existe: não mexo nela.`);
    return 1;
  }
  const { saida: arquivo, programa, preset, ffmpeg, dados } = argumentos;
  const completo = arquivo !== undefined && programa !== undefined && preset !== undefined && ffmpeg !== undefined && dados !== undefined;
  if (erro !== null || !completo) {
    const faltam = Object.keys(OPCOES_DA_LINHA).filter((opcao) => argumentos[OPCOES_DA_LINHA[opcao]] === undefined);
    saida(`Erro: ${erro ?? `falta${faltam.length > 1 ? 'm as opções' : ' a opção'} ${faltam.join(', ')}`}\n\n${USO}`);
    return 2;
  }

  let texto: string;
  try {
    // O Bloco de Notas antigo grava o UTF-8 com uma marca no começo, que o JSON não aceita.
    const modelo = JSON.parse(ler(MODELO).replace(/^\uFEFF/, '')) as unknown;
    texto = configNova(modelo, { programa, preset, ffmpeg, dados });
  } catch (falha) {
    saida(`Erro: não consegui criar a configuração: ${motivoDe(falha)}`);
    return 1;
  }
  // Uma configuração que o serviço recusaria (um --programa que não é .exe, por exemplo) não pode ser escrita: como
  // uma que já existe nunca é tocada, ela ficaria lá, e rodar de novo com o argumento certo não a trocaria.
  try {
    lerConfig(JSON.parse(texto));
  } catch (falha) {
    // As mensagens do `lerConfig` só dizem o caminho do campo, nunca o que foi escrito nele.
    saida(`Erro: a configuração nova não vale: ${motivoDe(falha)}`);
    return 2;
  }
  try {
    escrever(arquivo, texto);
  } catch (falha) {
    saida(`Erro: não consegui criar a configuração: ${motivoDe(falha)}`);
    return 1;
  }
  saida(
    `Configuração criada em ${arquivo}. Escreva à mão o token do Telegram, o chat e a URL do sinal de vida ` +
      '(veja api/ENSAIO.md, Segredos).',
  );
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
