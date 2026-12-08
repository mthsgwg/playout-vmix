import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** De onde o serviço sabe quanto dura um vídeo, sem nunca carregá-lo no vMix. */
export interface LeitorDeMidia {
  /** Duração em ms; rejeita com o motivo se o arquivo não existe, não abre ou não tem duração legível. */
  duracaoMs(caminho: string): Promise<number>;
}

/**
 * Roda um programa e devolve o que ele escreveu na saída padrão. Se falha, rejeita com o erro do `execFile`
 * (`code` 'ENOENT' se o programa não existe, `code` numérico se saiu com erro, `killed` se estourou o tempo,
 * `stderr` com o que ele escreveu na saída de erro).
 */
export type Executar = (arquivo: string, args: readonly string[], opcoes: { timeoutMs: number }) => Promise<string>;

const execFileAsync = promisify(execFile);

const executarComExecFile: Executar = async (arquivo, args, { timeoutMs }) => {
  const { stdout } = await execFileAsync(arquivo, [...args], { timeout: timeoutMs, windowsHide: true });
  return stdout;
};

/** As propriedades do erro do `execFile` que o leitor olha. */
interface ErroDeExecucao extends Error {
  code?: string | number | null;
  killed?: boolean;
  stderr?: string;
}

/** A primeira linha não vazia do texto. */
const primeiraLinha = (texto: string): string => texto.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? '';

/** A duração dos vídeos pelo `ffprobe`: lê só o cabeçalho do arquivo, no disco, sem tocar no vMix. */
export class LeitorFfprobe implements LeitorDeMidia {
  private readonly ffprobe: string;
  private readonly timeoutMs: number;
  private readonly executar: Executar;

  constructor(opcoes: { ffprobe: string; timeoutMs: number; executar?: Executar }) {
    this.ffprobe = opcoes.ffprobe;
    this.timeoutMs = opcoes.timeoutMs;
    this.executar = opcoes.executar ?? executarComExecFile;
  }

  async duracaoMs(caminho: string): Promise<number> {
    const args = ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', caminho];
    let saida: string;
    try {
      saida = await this.executar(this.ffprobe, args, { timeoutMs: this.timeoutMs });
    } catch (erro) {
      throw this.erroDe(erro as ErroDeExecucao, caminho);
    }
    const segundos = Number(primeiraLinha(saida));
    if (!Number.isFinite(segundos) || segundos <= 0) throw new Error(`o arquivo "${caminho}" não tem duração legível`);
    return Math.round(segundos * 1000);
  }

  private erroDe(erro: ErroDeExecucao, caminho: string): Error {
    if (erro.code === 'ENOENT') {
      return new Error(`ffprobe não encontrado ("${this.ffprobe}"); confira midia.ffprobe na configuração`);
    }
    if (erro.killed) return new Error(`ffprobe não respondeu em ${this.timeoutMs / 1000} s`);
    const motivo = primeiraLinha(erro.stderr ?? '') || primeiraLinha(erro.message);
    return new Error(`o arquivo "${caminho}" não abriu: ${motivo}`);
  }
}
