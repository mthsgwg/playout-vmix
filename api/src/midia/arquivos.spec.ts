import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArquivosDoDisco } from './arquivos';

describe('ArquivosDoDisco', () => {
  const arquivos = new ArquivosDoDisco();
  let pasta: string;

  beforeEach(async () => {
    pasta = await mkdtemp(join(tmpdir(), 'ntv-arquivos-'));
  });
  afterEach(async () => {
    await rm(pasta, { recursive: true, force: true });
  });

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

  it('info: arquivo que não existe diz isso com o caminho', async () => {
    const caminho = join(pasta, 'sumiu.mp4');
    await expect(arquivos.info(caminho)).rejects.toThrow(`o arquivo "${caminho}" não existe`);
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
});
