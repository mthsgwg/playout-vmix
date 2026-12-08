import { Executar, LeitorFfprobe } from './leitor-de-midia';

type Chamada = { arquivo: string; args: readonly string[]; timeoutMs: number };

/** Um `executar` que devolve `saida` (ou rejeita com `erro`) e guarda como foi chamado. */
function executarFalso(resposta: { saida?: string; erro?: Error }): { executar: Executar; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const executar: Executar = async (arquivo, args, { timeoutMs }) => {
    chamadas.push({ arquivo, args, timeoutMs });
    if (resposta.erro) throw resposta.erro;
    return resposta.saida ?? '';
  };
  return { executar, chamadas };
}

/** Como o `execFile` rejeita: um Error com `code`, `killed`, `signal` e `stderr` soltos nele. */
const erroDoExecFile = (campos: { code?: string | number | null; killed?: boolean; signal?: string | null; stderr?: string }) =>
  Object.assign(new Error('Command failed'), { killed: false, signal: null, stderr: '', ...campos });

function leitor(resposta: { saida?: string; erro?: Error }, ffprobe = 'ffprobe', timeoutMs = 15_000) {
  const { executar, chamadas } = executarFalso(resposta);
  return { leitor: new LeitorFfprobe({ ffprobe, timeoutMs, executar }), chamadas };
}

describe('LeitorFfprobe', () => {
  it('chama o ffprobe com os argumentos exatos e o tempo limite', async () => {
    const { leitor: l, chamadas } = leitor({ saida: '1710.123000\n' }, 'C:\\ffmpeg\\ffprobe.exe', 20_000);
    await l.duracaoMs('C:\\videos\\a.mp4');
    expect(chamadas).toEqual([
      {
        arquivo: 'C:\\ffmpeg\\ffprobe.exe',
        args: ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', 'C:\\videos\\a.mp4'],
        timeoutMs: 20_000,
      },
    ]);
  });

  it('converte segundos com fração em milissegundos, arredondando', async () => {
    expect(await leitor({ saida: '1710.123000\n' }).leitor.duracaoMs('a.mp4')).toBe(1710123);
    expect(await leitor({ saida: '0.0006\n' }).leitor.duracaoMs('a.mp4')).toBe(1);
    expect(await leitor({ saida: '59.9996\n' }).leitor.duracaoMs('a.mp4')).toBe(60000);
    expect(await leitor({ saida: '3600\r\n' }).leitor.duracaoMs('a.mp4')).toBe(3_600_000);
  });

  it('ffprobe que não existe: diz qual executável e onde conferir', async () => {
    const { leitor: l } = leitor({ erro: erroDoExecFile({ code: 'ENOENT' }) }, 'C:\\ffmpeg\\ffprobe.exe');
    await expect(l.duracaoMs('a.mp4')).rejects.toThrow(
      'ffprobe não encontrado ("C:\\ffmpeg\\ffprobe.exe"); confira midia.ffprobe na configuração',
    );
  });

  it('saída diferente de 0: o arquivo não abriu, com a primeira linha do stderr', async () => {
    const stderr = 'C:\\videos\\a.mp4: No such file or directory\nsegunda linha\n';
    const { leitor: l } = leitor({ erro: erroDoExecFile({ code: 1, stderr }) });
    await expect(l.duracaoMs('C:\\videos\\a.mp4')).rejects.toThrow(
      'o arquivo "C:\\videos\\a.mp4" não abriu: C:\\videos\\a.mp4: No such file or directory',
    );
  });

  it('saída diferente de 0 sem stderr: usa a mensagem do erro', async () => {
    const { leitor: l } = leitor({ erro: erroDoExecFile({ code: 1, stderr: '' }) });
    await expect(l.duracaoMs('a.mp4')).rejects.toThrow('o arquivo "a.mp4" não abriu: Command failed');
  });

  it.each(['N/A\n', '', '\n', '0\n', '-3.5\n', 'abc\n'])('duração %j: não tem duração legível', async (saida) => {
    const { leitor: l } = leitor({ saida });
    await expect(l.duracaoMs('a.mp4')).rejects.toThrow('o arquivo "a.mp4" não tem duração legível');
  });

  it('estouro do tempo: usa o tempo configurado, em segundos', async () => {
    const estouro = erroDoExecFile({ code: null, killed: true, signal: 'SIGTERM' });
    await expect(leitor({ erro: estouro }).leitor.duracaoMs('a.mp4')).rejects.toThrow('ffprobe não respondeu em 15 s');
    await expect(leitor({ erro: estouro }, 'ffprobe', 5_000).leitor.duracaoMs('a.mp4')).rejects.toThrow(
      'ffprobe não respondeu em 5 s',
    );
  });
});
