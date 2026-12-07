import { createHash } from 'node:crypto';
import fsp, { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Registrador } from '../registrador';
import { VmixHttpFalso } from '../testes/vmix-http-falso';
import { ClienteVmix } from './cliente-vmix';
import { InputVmix } from './estado-vmix';
import { SnapshotsVmix } from './snapshots-vmix';

const sha1 = (conteudo: string): string => createHash('sha1').update(conteudo).digest('hex');

function input(parcial: Partial<InputVmix>): InputVmix {
  return {
    key: 'k-srt',
    number: 1,
    title: 'SRT  5000',
    type: 'SRT',
    state: 'Running',
    posicaoMs: 0,
    duracaoMs: 0,
    meterF1: 0,
    meterF2: 0,
    ...parcial,
  };
}

/** vMix que responde na hora e só grava o arquivo depois (a resposta HTTP não espera o JPEG ficar pronto). */
class ClienteQueGravaDepois extends ClienteVmix {
  readonly gravacoes: Array<Promise<void>> = [];

  constructor(
    url: string,
    private readonly gravacao: Array<{ aposMs: number; conteudo: string }>,
  ) {
    super({ url, timeoutMs: 2000 });
  }

  override async funcao(nome: string, params: Record<string, string | number> = {}): Promise<void> {
    await super.funcao(nome, params);
    if (nome !== 'SnapshotInput') return;
    for (const { aposMs, conteudo } of this.gravacao) {
      this.gravacoes.push(
        new Promise<void>((resolve) => setTimeout(resolve, aposMs)).then(() =>
          writeFile(String(params.Value), conteudo).catch(() => undefined),
        ),
      );
    }
  }
}

describe('SnapshotsVmix', () => {
  let falso: VmixHttpFalso;
  let url: string;
  let cliente: ClienteVmix;
  let raiz: string;
  let pasta: string;
  let log: { [K in keyof Registrador]: jest.Mock };

  beforeEach(async () => {
    falso = new VmixHttpFalso();
    url = await falso.iniciar();
    cliente = new ClienteVmix({ url, timeoutMs: 2000 });
    raiz = await mkdtemp(join(tmpdir(), 'snapshots-vmix-'));
    pasta = join(raiz, 'snapshots');
    log = { info: jest.fn(), erro: jest.fn() };
    falso.inputs = [input({ key: 'k-srt' }), input({ key: 'k-outro', number: 2 })];
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await falso.parar();
    await rm(raiz, { recursive: true, force: true });
  });

  it('devolve o SHA-1 do conteúdo do arquivo e não deixa o arquivo na pasta', async () => {
    falso.imagemDe('k-srt', 'x');

    const hash = await new SnapshotsVmix(cliente, pasta, { log }).tirar('k-srt');

    expect(hash).toBe(sha1('x'));
    expect(hash).toBe('11f6ad8ec52a2984abaafd7c3b516503785c2072');
    expect(await readdir(pasta)).toEqual([]);
    expect(log.erro).not.toHaveBeenCalled();
  });

  it('pede o SnapshotInput da key para <pasta>/<key>-<n>.jpg, com n crescendo a cada snapshot', async () => {
    falso.imagemDe('k-srt', 'x');
    const snapshots = new SnapshotsVmix(cliente, pasta, { log });

    await snapshots.tirar('k-srt');
    await snapshots.tirar('k-srt');

    const pedidos = falso.chamadas.filter((c) => c.nome === 'SnapshotInput');
    expect(pedidos.map((c) => c.params.Input)).toEqual(['k-srt', 'k-srt']);
    expect(pedidos.map((c) => basename(c.params.Value))).toEqual(['k-srt-1.jpg', 'k-srt-2.jpg']);
    expect(pedidos[0].params.Value).toBe(join(pasta, 'k-srt-1.jpg'));
  });

  it('imagens diferentes têm hashes diferentes, iguais têm hashes iguais', async () => {
    const snapshots = new SnapshotsVmix(cliente, pasta, { log });

    falso.imagemDe('k-srt', 'quadro-1');
    const primeiro = await snapshots.tirar('k-srt');
    const repetido = await snapshots.tirar('k-srt');
    falso.imagemDe('k-srt', 'quadro-2');
    const outro = await snapshots.tirar('k-srt');

    expect(repetido).toBe(primeiro);
    expect(outro).not.toBe(primeiro);
  });

  it('sem imagem e esperaMs 200: null, sem arquivo e sem lançar', async () => {
    const inicio = Date.now();

    const hash = await new SnapshotsVmix(cliente, pasta, { esperaMs: 200, log }).tirar('k-srt');

    expect(hash).toBeNull();
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(180);
    expect(await readdir(pasta)).toEqual([]);
  });

  it('cria a pasta (inclusive os níveis que faltam) se ela não existe', async () => {
    falso.imagemDe('k-srt', 'x');
    const funda = join(raiz, 'a', 'b', 'snapshots');

    const hash = await new SnapshotsVmix(cliente, funda, { log }).tirar('k-srt');

    expect(hash).toBe(sha1('x'));
    expect((await stat(funda)).isDirectory()).toBe(true);
  });

  it('refaz a pasta que sumiu entre dois snapshots', async () => {
    falso.imagemDe('k-srt', 'x');
    const snapshots = new SnapshotsVmix(cliente, pasta, { log });
    await snapshots.tirar('k-srt');
    await rm(pasta, { recursive: true });

    expect(await snapshots.tirar('k-srt')).toBe(sha1('x'));
  });

  it('espera o arquivo aparecer, até esperaMs', async () => {
    const lento = new ClienteQueGravaDepois(url, [{ aposMs: 150, conteudo: 'chegou-tarde' }]);

    const hash = await new SnapshotsVmix(lento, pasta, { esperaMs: 1500, log }).tirar('k-srt');
    await Promise.all(lento.gravacoes);

    expect(hash).toBe(sha1('chegou-tarde'));
    expect(await readdir(pasta)).toEqual([]);
  });

  it('arquivo que só aparece depois de esperaMs: null', async () => {
    const lento = new ClienteQueGravaDepois(url, [{ aposMs: 600, conteudo: 'tarde-demais' }]);

    const hash = await new SnapshotsVmix(lento, pasta, { esperaMs: 150, log }).tirar('k-srt');
    await Promise.all(lento.gravacoes);

    expect(hash).toBeNull();
  });

  it('arquivo ainda vazio (o vMix está gravando) não é lido como snapshot', async () => {
    const lento = new ClienteQueGravaDepois(url, [
      { aposMs: 0, conteudo: '' },
      { aposMs: 120, conteudo: 'imagem-completa' },
    ]);

    const hash = await new SnapshotsVmix(lento, pasta, { esperaMs: 1500, log }).tirar('k-srt');
    await Promise.all(lento.gravacoes);

    expect(hash).toBe(sha1('imagem-completa'));
  });

  it('arquivo velho com o mesmo nome (sobra de outra execução) não é lido como o snapshot novo', async () => {
    const snapshots = new SnapshotsVmix(cliente, pasta, { esperaMs: 200, log });
    await fsp.mkdir(pasta, { recursive: true });
    await writeFile(join(pasta, 'k-srt-1.jpg'), 'sobra-velha');

    const hash = await snapshots.tirar('k-srt'); // o vMix não grava nada desta vez

    expect(hash).toBeNull();
    expect(await readdir(pasta)).toEqual([]);
  });

  it('apagar o arquivo falhou: devolve o hash e só registra no log', async () => {
    falso.imagemDe('k-srt', 'x');
    jest.spyOn(fsp, 'unlink').mockRejectedValue(Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }));

    const hash = await new SnapshotsVmix(cliente, pasta, { log }).tirar('k-srt');

    expect(hash).toBe(sha1('x'));
    expect(log.erro).toHaveBeenCalledTimes(1);
    expect(log.erro.mock.calls[0][0]).toContain('EBUSY');
  });

  it('SnapshotInput que dá erro (500): null, sem lançar e sem esperar o arquivo', async () => {
    falso.imagemDe('k-srt', 'x');
    falso.falhar('SnapshotInput');
    const inicio = Date.now();

    const hash = await new SnapshotsVmix(cliente, pasta, { esperaMs: 3000, log }).tirar('k-srt');

    expect(hash).toBeNull();
    expect(Date.now() - inicio).toBeLessThan(1500);
    expect(log.erro).toHaveBeenCalledTimes(1);
    expect(log.erro.mock.calls[0][0]).toContain('SnapshotInput');
  });

  it('SnapshotInput que estoura o timeout: null, sem lançar', async () => {
    falso.imagemDe('k-srt', 'x');
    falso.travar(500);
    const curto = new ClienteVmix({ url, timeoutMs: 100 });

    const hash = await new SnapshotsVmix(curto, pasta, { esperaMs: 3000, log }).tirar('k-srt');

    expect(hash).toBeNull();
    expect(log.erro).toHaveBeenCalledTimes(1);
    // O vMix executou o pedido e só a resposta atrasou: o arquivo que ele gravou não fica na pasta.
    expect(await readdir(pasta)).toEqual([]);
  });

  it('a mesma falha repetida entra uma vez só no log, e uma falha nova entra de novo', async () => {
    const snapshots = new SnapshotsVmix(cliente, pasta, { log });
    falso.falhar('SnapshotInput');

    await snapshots.tirar('k-srt');
    await snapshots.tirar('k-srt');
    await snapshots.tirar('k-srt');
    expect(log.erro).toHaveBeenCalledTimes(1);

    falso.falhar('SnapshotInput', false);
    falso.imagemDe('k-srt', 'x');
    expect(await snapshots.tirar('k-srt')).toBe(sha1('x'));
    falso.falhar('SnapshotInput');
    await snapshots.tirar('k-srt');

    expect(log.erro).toHaveBeenCalledTimes(2);
  });

  it('pasta impossível de criar (um arquivo no caminho): null, sem lançar', async () => {
    const ocupado = join(raiz, 'arquivo');
    await writeFile(ocupado, 'não sou uma pasta');

    const hash = await new SnapshotsVmix(cliente, join(ocupado, 'snapshots'), { log }).tirar('k-srt');

    expect(hash).toBeNull();
    expect(log.erro).toHaveBeenCalledTimes(1);
    expect(falso.chamadas).toEqual([]);
  });

  it('key com caracteres de caminho não escapa da pasta', async () => {
    falso.inputs = [input({ key: '../fora' })];
    falso.imagemDe('../fora', 'x');

    await new SnapshotsVmix(cliente, pasta, { esperaMs: 200, log }).tirar('../fora');

    const { Value } = falso.chamadas[0].params;
    expect(join(Value, '..')).toBe(pasta);
  });
});
