import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Executar, SaidaDoProcesso, saidaDoExecFile, WindowsDoVmix } from './windows-do-vmix';

interface Chamada {
  programa: string;
  args: readonly string[];
  timeoutMs: number;
}

/** `Executar` falso: guarda o que o código pediu e responde com o que o teste mandou, sem abrir processo nenhum. */
class ExecutarFalso {
  readonly chamadas: Chamada[] = [];
  resposta: SaidaDoProcesso | Error = { codigo: 0, saida: '', erro: '' };

  readonly executar: Executar = async (programa, args, timeoutMs) => {
    this.chamadas.push({ programa, args, timeoutMs });
    if (this.resposta instanceof Error) throw this.resposta;
    return this.resposta;
  };

  responder(saida: string, codigo = 0, erro = ''): void {
    this.resposta = { codigo, saida, erro };
  }
}

const roteiro = (nome: string): string =>
  [
    '$u = (Get-CimInstance Win32_ComputerSystem).UserName',
    '"usuario=$u"',
    `Get-CimInstance Win32_Process -Filter "Name='${nome}'" | ForEach-Object { "processo={0} {1}" -f $_.ProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }`,
  ].join('\n');

describe('WindowsDoVmix', () => {
  let falso: ExecutarFalso;
  let windows: WindowsDoVmix;

  beforeEach(() => {
    falso = new ExecutarFalso();
    windows = new WindowsDoVmix({ processo: 'vMix64.exe', tarefa: 'PlayoutReabrirVmix', executar: falso.executar });
  });

  describe('olhar', () => {
    it('roda o powershell com o roteiro (o nome do processo no filtro) e o prazo de 10 s', async () => {
      falso.responder('usuario=\r\n');

      await windows.olhar();

      expect(falso.chamadas).toEqual([
        {
          programa: 'powershell.exe',
          args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', roteiro('vMix64.exe')],
          timeoutMs: 10_000,
        },
      ]);
    });

    it('o nome do processo vem das opções, dentro do filtro', async () => {
      falso.responder('usuario=\r\n');
      windows = new WindowsDoVmix({ processo: 'vMix.exe', tarefa: 'T', executar: falso.executar });

      await windows.olhar();

      expect(falso.chamadas[0].args.at(-1)).toContain(`-Filter "Name='vMix.exe'"`);
      expect(falso.chamadas[0].args.at(-1)).not.toContain('vMix64.exe');
    });

    it('com usuário no console e um processo: devolve o pid e o início em ms', async () => {
      falso.responder('usuario=NTV-VMIX\\operador\r\nprocesso=4242 1765360800000\r\n');

      await expect(windows.olhar()).resolves.toEqual({
        processo: { pid: 4242, inicio: 1_765_360_800_000 },
        usuarioNoConsole: true,
      });
    });

    it('usuário vazio e sem processo: ninguém logado e vMix fechado', async () => {
      falso.responder('usuario=\r\n');

      await expect(windows.olhar()).resolves.toEqual({ processo: null, usuarioNoConsole: false });
    });

    it('usuário só com espaços não conta como logado', async () => {
      falso.responder('usuario=   \r\n');

      await expect(windows.olhar()).resolves.toEqual({ processo: null, usuarioNoConsole: false });
    });

    it('com dois processos: fica o mais antigo (o de início menor), em qualquer ordem', async () => {
      falso.responder('usuario=NTV\\op\r\nprocesso=900 2000\r\nprocesso=500 1000\r\nprocesso=700 3000\r\n');

      const olhar = await windows.olhar();

      expect(olhar.processo).toEqual({ pid: 500, inicio: 1000 });
    });

    it('processo sem ninguém logado (vMix aberto por outra sessão ou serviço): o processo vem e o usuário não', async () => {
      falso.responder('usuario=\nprocesso=10 5\n');

      await expect(windows.olhar()).resolves.toEqual({ processo: { pid: 10, inicio: 5 }, usuarioNoConsole: false });
    });

    it('ignora linhas em branco, lixo e processo malformado; aceita só \\n', async () => {
      falso.responder('\nlixo qualquer\nusuario=ana\n\nprocesso=abc 1\nprocesso=12\nprocesso=33 44\nprocesso=1 2 3\n');

      await expect(windows.olhar()).resolves.toEqual({ processo: { pid: 33, inicio: 44 }, usuarioNoConsole: true });
    });

    it('código de saída 1 com erro: rejeita com o texto do erro', async () => {
      falso.responder('', 1, '  Get-CimInstance : acesso negado\r\n');

      await expect(windows.olhar()).rejects.toThrow('não deu para olhar o vMix no Windows: Get-CimInstance : acesso negado');
    });

    it('código de saída 1 sem erro: rejeita com o código', async () => {
      falso.responder('usuario=ana\n', 1, '');

      await expect(windows.olhar()).rejects.toThrow('não deu para olhar o vMix no Windows: código 1');
    });

    it('saída sem a linha usuario=: rejeita (não dá para saber nada)', async () => {
      falso.responder('processo=10 5\r\n');

      await expect(windows.olhar()).rejects.toThrow(/^não deu para olhar o vMix no Windows: /);
    });

    it('o powershell que não pôde ser iniciado: rejeita com o erro do executor', async () => {
      falso.resposta = new Error('spawn powershell.exe ENOENT');

      await expect(windows.olhar()).rejects.toThrow('spawn powershell.exe ENOENT');
    });
  });

  describe('dispararTarefa', () => {
    it('roda schtasks /run /tn <tarefa> com o prazo de 10 s', async () => {
      falso.responder('ÊXITO: A tarefa agendada "PlayoutReabrirVmix" foi executada.\r\n');

      await expect(windows.dispararTarefa()).resolves.toBeUndefined();

      expect(falso.chamadas).toEqual([
        { programa: 'schtasks.exe', args: ['/run', '/tn', 'PlayoutReabrirVmix'], timeoutMs: 10_000 },
      ]);
    });

    it('código de saída 1: rejeita com o nome da tarefa e o erro, sem espaços nas pontas', async () => {
      falso.responder('', 1, '\r\nERRO: O sistema não pode encontrar o arquivo especificado.\r\n');

      await expect(windows.dispararTarefa()).rejects.toThrow(
        'a tarefa PlayoutReabrirVmix não rodou: ERRO: O sistema não pode encontrar o arquivo especificado.',
      );
    });

    it('sem nada em erro, o motivo é a saída; sem saída também, o código', async () => {
      falso.responder('  ERRO: acesso negado  \r\n', 1, '');
      await expect(windows.dispararTarefa()).rejects.toThrow(/^a tarefa PlayoutReabrirVmix não rodou: ERRO: acesso negado$/);

      falso.responder('', 5, '');
      await expect(windows.dispararTarefa()).rejects.toThrow(/^a tarefa PlayoutReabrirVmix não rodou: código 5$/);
    });

    it('o schtasks que não pôde ser iniciado: rejeita com o erro do executor', async () => {
      falso.resposta = new Error('spawn schtasks.exe ENOENT');

      await expect(windows.dispararTarefa()).rejects.toThrow('spawn schtasks.exe ENOENT');
    });
  });
});

describe('saidaDoExecFile (o que o executor padrão faz com o resultado do execFile)', () => {
  const erroComCodigo = (code: string | number | null, extra: object = {}): Error =>
    Object.assign(new Error('Command failed'), { code, ...extra });

  it('sem erro: código 0, com a saída e o erro do programa', () => {
    expect(saidaDoExecFile(null, 'ok\n', 'aviso\n', 10_000)).toEqual({ codigo: 0, saida: 'ok\n', erro: 'aviso\n' });
  });

  it('programa que saiu com código ≠ 0: resolve com o código (não rejeita)', () => {
    expect(saidaDoExecFile(erroComCodigo(1), '', 'ERRO: x\n', 10_000)).toEqual({ codigo: 1, saida: '', erro: 'ERRO: x\n' });
  });

  it('programa que passou do prazo (morto pelo timeout): resolve com código -1 e o prazo no erro', () => {
    const morto = erroComCodigo(null, { killed: true, signal: 'SIGTERM' });

    expect(saidaDoExecFile(morto, 'parcial', '', 10_000)).toEqual({
      codigo: -1,
      saida: 'parcial',
      erro: 'não terminou em 10000 ms',
    });
  });

  it('programa que não pôde ser iniciado (ENOENT, EACCES): rejeita com o erro', () => {
    const faltando = erroComCodigo('ENOENT');

    expect(() => saidaDoExecFile(faltando, '', '', 10_000)).toThrow(faltando);
  });
});

describe('o serviço nunca fecha o vMix', () => {
  const raiz = join(__dirname, '..', '..');

  function arquivos(pasta: string): string[] {
    return readdirSync(pasta).flatMap((nome) => {
      const caminho = join(pasta, nome);
      return statSync(caminho).isDirectory() ? arquivos(caminho) : [caminho];
    });
  }

  it('nenhum arquivo de api/src, fora dos *.spec.ts, contém `taskkill` (nem em comentário)', () => {
    const palavra = 'taskkill';
    const codigo = arquivos(raiz).filter((a) => !a.endsWith('.spec.ts'));
    expect(codigo.length).toBeGreaterThan(50);

    const achados = codigo.filter((a) => readFileSync(a, 'utf8').toLowerCase().includes(palavra));

    expect(achados).toEqual([]);
  });
});
