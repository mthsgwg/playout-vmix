import { CinzaFfmpeg, ExecutarBinario } from './cinza-ffmpeg';
import { ALTURA_CINZA, LARGURA_CINZA } from './imagem';

type Chamada = { arquivo: string; args: readonly string[]; timeoutMs: number; maxBytes: number };

const TAMANHO = LARGURA_CINZA * ALTURA_CINZA;

/** Um `executar` que devolve `saida` (ou rejeita com `erro`) e guarda como foi chamado. */
function executarFalso(resposta: { saida?: Buffer; erro?: Error }): { executar: ExecutarBinario; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const executar: ExecutarBinario = async (arquivo, args, { timeoutMs, maxBytes }) => {
    chamadas.push({ arquivo, args, timeoutMs, maxBytes });
    if (resposta.erro) throw resposta.erro;
    return resposta.saida ?? Buffer.alloc(0);
  };
  return { executar, chamadas };
}

/** Como o `execFile` rejeita com `encoding: 'buffer'`: um Error com `code`, `killed` e `stderr` (Buffer) soltos nele. */
const erroDoExecFile = (campos: { code?: string | number | null; killed?: boolean; stderr?: Buffer }) =>
  Object.assign(new Error('Command failed'), { killed: false, signal: null, stderr: Buffer.alloc(0), ...campos });

function leitor(resposta: { saida?: Buffer; erro?: Error }, ffmpeg = 'ffmpeg', timeoutMs = 2000) {
  const { executar, chamadas } = executarFalso(resposta);
  return { leitor: new CinzaFfmpeg({ ffmpeg, timeoutMs, executar }), chamadas };
}

describe('CinzaFfmpeg', () => {
  it('chama o ffmpeg para reduzir a 480×270 em cinza, com os argumentos exatos e o tempo limite', async () => {
    const { leitor: l, chamadas } = leitor({ saida: Buffer.alloc(TAMANHO, 7) }, 'C:\\ffmpeg\\ffmpeg.exe', 2500);

    await l.cinza('C:\\playout\\snapshots\\k-srt-3.jpg');

    expect(chamadas).toEqual([
      {
        arquivo: 'C:\\ffmpeg\\ffmpeg.exe',
        args: [
          '-v', 'error',
          '-i', 'C:\\playout\\snapshots\\k-srt-3.jpg',
          '-vf', 'scale=480:270,format=gray',
          '-frames:v', '1',
          '-f', 'rawvideo',
          '-',
        ],
        timeoutMs: 2500,
        maxBytes: 2 * TAMANHO,
      },
    ]);
  });

  it('devolve os 129 600 bytes da imagem em cinza', async () => {
    const saida = Buffer.alloc(TAMANHO);
    saida[0] = 10;
    saida[TAMANHO - 1] = 200;
    const { leitor: l } = leitor({ saida });

    const cinza = await l.cinza('snap.jpg');

    expect(cinza).toBeInstanceOf(Uint8Array);
    expect(cinza.length).toBe(129_600);
    expect([cinza[0], cinza[TAMANHO - 1]]).toEqual([10, 200]);
  });

  it('saída de outro tamanho: erro, com os bytes recebidos e os esperados', async () => {
    const { leitor: l } = leitor({ saida: Buffer.alloc(100) });

    await expect(l.cinza('snap.jpg')).rejects.toThrow('o ffmpeg devolveu 100 bytes; esperava 129600');
  });

  it('ffmpeg que não existe: diz qual executável e onde conferir', async () => {
    const { leitor: l } = leitor({ erro: erroDoExecFile({ code: 'ENOENT' }) }, 'C:\\ffmpeg\\ffmpeg.exe');

    await expect(l.cinza('snap.jpg')).rejects.toThrow(
      'ffmpeg não encontrado ("C:\\ffmpeg\\ffmpeg.exe"); confira midia.ffmpeg na configuração',
    );
  });

  it('estouro do tempo: usa o tempo configurado, em segundos', async () => {
    const { leitor: l } = leitor({ erro: erroDoExecFile({ killed: true }) }, 'ffmpeg', 2500);

    await expect(l.cinza('snap.jpg')).rejects.toThrow('ffmpeg não respondeu em 2.5 s');
  });

  it('saída diferente de 0: a primeira linha do stderr, sem o caminho do arquivo', async () => {
    const stderr = Buffer.from('\nInvalid data found when processing input\nmais uma linha\n');
    const { leitor: l } = leitor({ erro: erroDoExecFile({ code: 1, stderr }) });

    await expect(l.cinza('C:\\pasta\\snap.jpg')).rejects.toThrow(
      'o ffmpeg não leu o snapshot: Invalid data found when processing input',
    );
  });
});
