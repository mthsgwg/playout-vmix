import { execFile } from 'node:child_process';

/** O que um programa do Windows devolveu: o código de saída e o que escreveu na saída padrão e na de erro. */
export interface SaidaDoProcesso {
  codigo: number;
  saida: string;
  erro: string;
}

/**
 * Roda um programa e espera até `timeoutMs`. Resolve com o código de saída (também quando é ≠ 0); só rejeita se o programa
 * não pôde ser iniciado (não existe, sem permissão).
 */
export type Executar = (programa: string, args: readonly string[], timeoutMs: number) => Promise<SaidaDoProcesso>;

/** O que o vigia precisa saber do Windows sobre o vMix, e o único comando que ele dá: disparar a tarefa que o reabre. */
export interface OlharDoWindows {
  /** O processo do vMix (o mais antigo, se houver mais de um) e se há alguém logado no console. */
  olhar(): Promise<{ processo: { pid: number; inicio: number } | null; usuarioNoConsole: boolean }>;
  /** `schtasks /run /tn <tarefa>`. Rejeita se o código de saída não é 0. */
  dispararTarefa(): Promise<void>;
}

const PRAZO_MS = 10_000;

/** As propriedades do erro do `execFile` que importam aqui. */
interface ErroDoExecFile extends Error {
  code?: string | number | null;
  killed?: boolean;
  signal?: string | null;
}

/**
 * Do resultado do `execFile` para `SaidaDoProcesso`. Saída com código ≠ 0 resolve com o código; programa morto pelo prazo
 * (ou por sinal) resolve com `-1` e o motivo em `erro`; o que não chegou a iniciar (`code` 'ENOENT', 'EACCES') lança.
 */
export function saidaDoExecFile(
  erro: ErroDoExecFile | null,
  saida: string,
  erroDoPrograma: string,
  timeoutMs: number,
): SaidaDoProcesso {
  if (erro === null) return { codigo: 0, saida, erro: erroDoPrograma };
  if (typeof erro.code === 'number') return { codigo: erro.code, saida, erro: erroDoPrograma };
  if (erro.killed || erro.signal) return { codigo: -1, saida, erro: `não terminou em ${timeoutMs} ms` };
  throw erro;
}

const executarComExecFile: Executar = (programa, args, timeoutMs) =>
  new Promise<SaidaDoProcesso>((resolve, reject) => {
    const filho = execFile(
      programa,
      [...args],
      { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' },
      (erro, saida, erroDoPrograma) => {
        try {
          resolve(saidaDoExecFile(erro, saida, erroDoPrograma, timeoutMs));
        } catch (e) {
          reject(e);
        }
      },
    );
    // Nada para dar ao programa: sem isso o PowerShell pode ficar esperando a entrada padrão fechar.
    filho.stdin?.end();
  });

/** O motivo de uma falha: o que o programa escreveu na saída de erro (ou, a seguir, na saída), ou o código de saída. */
const motivo = (saida: SaidaDoProcesso, tambemDaSaida = false): string =>
  saida.erro.trim() || (tambemDaSaida ? saida.saida.trim() : '') || `código ${saida.codigo}`;

/**
 * O vMix visto pelo Windows, com `powershell.exe` e `schtasks.exe` (nenhum deles fecha ou abre o vMix por conta própria:
 * quem o reabre é a tarefa agendada, que só o `schtasks /run` dispara).
 */
export class WindowsDoVmix implements OlharDoWindows {
  private readonly processo: string;
  private readonly tarefa: string;
  private readonly executar: Executar;

  /** `processo` é o nome do executável (`vMix64.exe`), `tarefa` o nome da tarefa agendada que reabre o vMix. */
  constructor(opcoes: { processo: string; tarefa: string; executar?: Executar }) {
    this.processo = opcoes.processo;
    this.tarefa = opcoes.tarefa;
    this.executar = opcoes.executar ?? executarComExecFile;
  }

  async olhar(): Promise<{ processo: { pid: number; inicio: number } | null; usuarioNoConsole: boolean }> {
    const script = [
      '$u = (Get-CimInstance Win32_ComputerSystem).UserName',
      '"usuario=$u"',
      `Get-CimInstance Win32_Process -Filter "Name='${this.processo}'" | ForEach-Object { "processo={0} {1}" -f $_.ProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }`,
    ].join('\n');
    const resultado = await this.executar(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      PRAZO_MS,
    );

    let usuario: string | undefined;
    let processo: { pid: number; inicio: number } | null = null;
    if (resultado.codigo === 0) {
      for (const linha of resultado.saida.split('\n').map((l) => l.trim())) {
        if (linha.startsWith('usuario=')) {
          usuario ??= linha.slice('usuario='.length).trim();
          continue;
        }
        const achado = /^processo=(\d+) (\d+)$/.exec(linha);
        if (!achado) continue;
        const candidato = { pid: Number(achado[1]), inicio: Number(achado[2]) };
        if (processo === null || candidato.inicio < processo.inicio) processo = candidato;
      }
    }
    if (resultado.codigo !== 0 || usuario === undefined) {
      throw new Error(`não deu para olhar o vMix no Windows: ${motivo(resultado)}`);
    }
    return { processo, usuarioNoConsole: usuario !== '' };
  }

  async dispararTarefa(): Promise<void> {
    const resultado = await this.executar('schtasks.exe', ['/run', '/tn', this.tarefa], PRAZO_MS);
    if (resultado.codigo !== 0) {
      throw new Error(`a tarefa ${this.tarefa} não rodou: ${motivo(resultado, true)}`);
    }
  }
}
