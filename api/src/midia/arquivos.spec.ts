import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArquivosDoDisco } from './arquivos';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const promessas = require('node:fs/promises') as typeof import('node:fs/promises');

describe('ArquivosDoDisco', () => {
  const arquivos = new ArquivosDoDisco();
  let pasta: string;

  beforeEach(async () => {
    pasta = await mkdtemp(join(tmpdir(), 'ntv-arquivos-'));
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(pasta, { recursive: true, force: true });
  });

  /** Os caminhos que o `stat` de `node:fs/promises` lê daqui em diante. */
  function espiarStat(): string[] {
    const lidos: string[] = [];
    const original = promessas.stat;
    jest.spyOn(promessas, 'stat').mockImplementation(((caminho: string, ...resto: unknown[]) => {
      lidos.push(caminho);
      return (original as (...args: unknown[]) => unknown)(caminho, ...resto);
    }) as typeof promessas.stat);
    return lidos;
  }

  /** Cria um arquivo com `conteudo` e a data de modificação `iso`. */
  async function criar(nome: string, conteudo: string, iso: string): Promise<string> {
    const caminho = join(pasta, nome);
    await writeFile(caminho, conteudo);
    const data = new Date(iso);
    await utimes(caminho, data, data);
    return caminho;
  }

  it('info: caminho, data de modificação em ms e tamanho', async () => {
    const caminho = await criar('a.mp4', '12345', '2026-12-01T10:00:00Z');
    expect(await arquivos.info(caminho)).toEqual({
      caminho,
      modificadoEm: Date.parse('2026-12-01T10:00:00Z'),
      tamanho: 5,
    });
  });

  it('info: arquivo que não existe diz isso com o caminho, e o code ENOENT (o que a rota usa para o 404)', async () => {
    const caminho = join(pasta, 'sumiu.mp4');
    await expect(arquivos.info(caminho)).rejects.toThrow(`o arquivo "${caminho}" não existe`);
    await expect(arquivos.info(caminho)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('info: uma pasta não é arquivo', async () => {
    await expect(arquivos.info(pasta)).rejects.toThrow(`"${pasta}" não é um arquivo`);
  });

  it('listar: só os arquivos, sem subpastas, com o caminho inteiro', async () => {
    const a = await criar('a.mp4', 'aaa', '2026-12-01T10:00:00Z');
    const b = await criar('b.MOV', 'bb', '2026-12-02T10:00:00Z');
    await mkdir(join(pasta, 'sub'));
    await writeFile(join(pasta, 'sub', 'dentro.mp4'), 'x');

    const lista = await arquivos.listar(pasta);
    expect(lista.sort((x, y) => x.caminho.localeCompare(y.caminho))).toEqual([
      { caminho: a, modificadoEm: Date.parse('2026-12-01T10:00:00Z'), tamanho: 3 },
      { caminho: b, modificadoEm: Date.parse('2026-12-02T10:00:00Z'), tamanho: 2 },
    ]);
  });

  it('listar: só os vídeos; o que não é vídeo nem chega a ser lido (stat)', async () => {
    const a = await criar('a.mp4', 'aaa', '2026-12-01T10:00:00Z');
    await criar('leia-me.txt', 't', '2026-12-02T10:00:00Z');
    await criar('ep2.mp4.part', 'p', '2026-12-02T10:00:00Z');
    const lidos = espiarStat();

    expect((await arquivos.listar(pasta)).map((i) => i.caminho)).toEqual([a]);
    expect(lidos).toEqual([a]);
  });

  it('listar: um vídeo que não dá para ler (stat falha) fica de fora, sem derrubar a lista', async () => {
    const a = await criar('a.mp4', 'aaa', '2026-12-01T10:00:00Z');
    await symlink('laco.mp4', join(pasta, 'laco.mp4')); // aponta para si mesmo: o stat dá ELOOP
    expect((await arquivos.listar(pasta)).map((i) => i.caminho)).toEqual([a]);
  });

  it('listar: pasta vazia dá lista vazia', async () => {
    expect(await arquivos.listar(pasta)).toEqual([]);
  });

  it('listar: pasta que não existe diz isso com o caminho', async () => {
    const falta = join(pasta, 'nao-existe');
    await expect(arquivos.listar(falta)).rejects.toThrow(`a pasta "${falta}" não existe`);
  });

  it('espacoLivre: bytes livres do disco, positivo', async () => {
    expect(await arquivos.espacoLivre(pasta)).toBeGreaterThan(0);
  });

  describe('conteudo', () => {
    it('subpastas em ordem, sem escondidas nem links; arquivos', async () => {
      await mkdir(join(pasta, 'b'));
      await mkdir(join(pasta, 'A'));
      await mkdir(join(pasta, '.x'));
      await mkdir(join(pasta, 'destino'));
      await symlink(join(pasta, 'destino'), join(pasta, 'atalho'), 'dir');
      const v = await criar('v.mp4', 'vvv', '2026-12-01T10:00:00Z');

      expect(await arquivos.conteudo(pasta)).toEqual({
        pastas: [join(pasta, 'A'), join(pasta, 'b'), join(pasta, 'destino')],
        arquivos: [{ caminho: v, modificadoEm: Date.parse('2026-12-01T10:00:00Z'), tamanho: 3 }],
      });
    });

    it('os vídeos vêm com o caminho inteiro, sem os que estão dentro das subpastas', async () => {
      const a = await criar('a.mp4', 'a', '2026-12-01T10:00:00Z');
      const b = await criar('b.MOV', 'bb', '2026-12-02T10:00:00Z');
      await mkdir(join(pasta, 'sub'));
      await writeFile(join(pasta, 'sub', 'dentro.mp4'), 'x');

      const { pastas, arquivos: achados } = await arquivos.conteudo(pasta);
      expect(pastas).toEqual([join(pasta, 'sub')]);
      expect(achados.map((i) => i.caminho).sort()).toEqual([a, b]);
    });

    it('só os vídeos: o que não é vídeo (texto, cópia pela metade, escondido) nem chega a ser lido (stat)', async () => {
      const a = await criar('a.mp4', 'a', '2026-12-01T10:00:00Z');
      await criar('b.txt', 'bb', '2026-12-02T10:00:00Z');
      await criar('c.mp4.tmp', 'c', '2026-12-02T10:00:00Z');
      await criar('.d.mp4', 'd', '2026-12-02T10:00:00Z');
      const lidos = espiarStat();

      expect((await arquivos.conteudo(pasta)).arquivos.map((i) => i.caminho)).toEqual([a]);
      expect(lidos).toEqual([a]);
    });

    it('um vídeo que não dá para ler (stat falha) fica de fora, sem derrubar a pasta inteira', async () => {
      const a = await criar('a.mp4', 'a', '2026-12-01T10:00:00Z');
      await symlink('laco.mp4', join(pasta, 'laco.mp4')); // aponta para si mesmo: o stat dá ELOOP
      expect(await arquivos.conteudo(pasta)).toEqual({
        pastas: [],
        arquivos: [{ caminho: a, modificadoEm: Date.parse('2026-12-01T10:00:00Z'), tamanho: 1 }],
      });
    });

    it('pasta vazia', async () => {
      expect(await arquivos.conteudo(pasta)).toEqual({ pastas: [], arquivos: [] });
    });

    it('pasta que não existe rejeita com ENOENT', async () => {
      await expect(arquivos.conteudo(join(pasta, 'nao-existe'))).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('um arquivo no lugar da pasta rejeita com ENOTDIR (ENOENT no Windows)', async () => {
      const v = await criar('v.mp4', 'vvv', '2026-12-01T10:00:00Z');
      await expect(arquivos.conteudo(v)).rejects.toMatchObject({ code: expect.stringMatching(/^(ENOTDIR|ENOENT)$/) });
    });
  });
});
