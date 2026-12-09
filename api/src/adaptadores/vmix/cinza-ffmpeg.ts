import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ALTURA_CINZA, LARGURA_CINZA, LeitorDeCinza } from './imagem';

/**
 * Roda um programa e devolve os bytes que ele escreveu na saída padrão. Se falha, rejeita com o erro do `execFile`
 * (`code` 'ENOENT' se o programa não existe, `code` numérico se saiu com erro, `killed` se estourou o tempo,
 * `stderr` com o que ele escreveu na saída de erro).
 */
export type ExecutarBinario = (
  arquivo: string,
  args: readonly string[],
  opcoes: { timeoutMs: number; maxBytes: number },
) => Promise<Buffer>;

const execFileAsync = promisify(execFile);

const executarComExecFile: ExecutarBinario = async (arquivo, args, { timeoutMs, maxBytes }) => {
  const { stdout } = await execFileAsync(arquivo, [...args], {
    timeout: timeoutMs,
    windowsHide: true,
    encoding: 'buffer',
    maxBuffer: maxBytes,
  });
  return stdout;
};

/** As propriedades do erro do `execFile` que o leitor olha. */
interface ErroDeExecucao extends Error {
  code?: string | number | null;
  killed?: boolean;
  stderr?: Buffer | string;
}

const TAMANHO = LARGURA_CINZA * ALTURA_CINZA;

/** A primeira linha não vazia do texto. */
const primeiraLinha = (texto: string): string => texto.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? '';

/**
 * A linha do ffmpeg sem o que muda a cada execução: o `[componente @ endereço]` que ele põe no começo
 * (`[mjpeg @ 0x7afcc38380]`; no Windows, `[mjpeg @ 000001e7b8b1e3c0]`) e o caminho do snapshot.
 */
function semOQueMuda(linha: string, arquivo: string): string {
  return linha
    .replace(/\[[^\]@]*@ (?:0x)?[0-9a-f]+\]\s*/gi, '')
    .split(arquivo)
    .join('')
    .replace(/\s+([.,:;])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A imagem do snapshot em cinza pelo `ffmpeg`: decodifica o JPEG e reduz para 480×270, 1 byte por pixel, na saída
 * padrão. As mensagens de erro não levam nada que muda a cada snapshot (o caminho do arquivo, o endereço que o ffmpeg
 * põe no começo da linha, a linha de comando): a fonte de snapshots só repete no log a mensagem que muda.
 */
export class CinzaFfmpeg implements LeitorDeCinza {
  private readonly ffmpeg: string;
  private readonly timeoutMs: number;
  private readonly executar: ExecutarBinario;

  constructor(opcoes: { ffmpeg: string; timeoutMs: number; executar?: ExecutarBinario }) {
    this.ffmpeg = opcoes.ffmpeg;
    this.timeoutMs = opcoes.timeoutMs;
    this.executar = opcoes.executar ?? executarComExecFile;
  }

  async cinza(arquivo: string): Promise<Uint8Array> {
    const args = [
      '-v', 'error',
      '-i', arquivo,
      '-vf', `scale=${LARGURA_CINZA}:${ALTURA_CINZA},format=gray`,
      '-frames:v', '1',
      '-f', 'rawvideo',
      '-',
    ];
    let saida: Buffer;
    try {
      saida = await this.executar(this.ffmpeg, args, { timeoutMs: this.timeoutMs, maxBytes: 2 * TAMANHO });
    } catch (erro) {
      throw this.erroDe(erro as ErroDeExecucao, arquivo);
    }
    if (saida.length !== TAMANHO) throw new Error(`o ffmpeg devolveu ${saida.length} bytes; esperava ${TAMANHO}`);
    return new Uint8Array(saida.buffer, saida.byteOffset, saida.length);
  }

  private erroDe(erro: ErroDeExecucao, arquivo: string): Error {
    if (erro.code === 'ENOENT') {
      return new Error(`ffmpeg não encontrado ("${this.ffmpeg}"); confira midia.ffmpeg na configuração`);
    }
    if (erro.killed) return new Error(`ffmpeg não respondeu em ${this.timeoutMs / 1000} s`);
    // Nunca a mensagem do `execFile`: ela é a linha de comando, com o caminho do snapshot.
    const motivo = semOQueMuda(primeiraLinha(String(erro.stderr ?? '')), arquivo);
    if (motivo !== '') return new Error(`o ffmpeg não leu o snapshot: ${motivo}`);
    return new Error(`o ffmpeg não leu o snapshot (saiu com o código ${erro.code ?? 'desconhecido'})`);
  }
}
