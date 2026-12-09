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
 * A imagem do snapshot em cinza pelo `ffmpeg`: decodifica o JPEG e reduz para 480×270, 1 byte por pixel, na saída
 * padrão. As mensagens de erro não levam o caminho do arquivo: a fonte de snapshots só repete no log a mensagem que
 * muda, e o nome do arquivo muda a cada snapshot.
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
      throw this.erroDe(erro as ErroDeExecucao);
    }
    if (saida.length !== TAMANHO) throw new Error(`o ffmpeg devolveu ${saida.length} bytes; esperava ${TAMANHO}`);
    return new Uint8Array(saida.buffer, saida.byteOffset, saida.length);
  }

  private erroDe(erro: ErroDeExecucao): Error {
    if (erro.code === 'ENOENT') {
      return new Error(`ffmpeg não encontrado ("${this.ffmpeg}"); confira midia.ffmpeg na configuração`);
    }
    if (erro.killed) return new Error(`ffmpeg não respondeu em ${this.timeoutMs / 1000} s`);
    const motivo = primeiraLinha(String(erro.stderr ?? '')) || primeiraLinha(erro.message);
    return new Error(`o ffmpeg não leu o snapshot: ${motivo}`);
  }
}
