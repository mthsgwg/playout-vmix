import { Stats } from 'node:fs';
import { readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Instante } from '../motor';

export interface InfoArquivo {
  caminho: string;
  /** Data de modificação, em ms desde 1970 (o que decide qual episódio é o mais novo da pasta). */
  modificadoEm: Instante;
  /** Bytes. */
  tamanho: number;
}

/** O disco, como o serviço o enxerga; os testes trocam por um falso. */
export interface SistemaDeArquivos {
  info(caminho: string): Promise<InfoArquivo>;
  /** Só arquivos, sem subpastas. */
  listar(pasta: string): Promise<InfoArquivo[]>;
  /** Bytes livres no disco da pasta. */
  espacoLivre(pasta: string): Promise<number>;
}

const codigoDe = (erro: unknown): unknown => (erro as { code?: unknown }).code;

/** O `stat`, ou `null` se o caminho não existe (um .tmp renomeado entre a listagem e a leitura não é erro). */
async function statOuNada(caminho: string): Promise<Stats | null> {
  try {
    return await stat(caminho);
  } catch (erro) {
    if (codigoDe(erro) === 'ENOENT') return null;
    throw erro;
  }
}

const infoDe = (caminho: string, s: Stats): InfoArquivo => ({
  caminho,
  modificadoEm: Math.trunc(s.mtimeMs),
  tamanho: s.size,
});

export class ArquivosDoDisco implements SistemaDeArquivos {
  async info(caminho: string): Promise<InfoArquivo> {
    const s = await statOuNada(caminho);
    if (s === null) throw new Error(`o arquivo "${caminho}" não existe`);
    if (!s.isFile()) throw new Error(`"${caminho}" não é um arquivo`);
    return infoDe(caminho, s);
  }

  async listar(pasta: string): Promise<InfoArquivo[]> {
    let nomes: string[];
    try {
      nomes = await readdir(pasta);
    } catch (erro) {
      if (codigoDe(erro) === 'ENOENT') throw new Error(`a pasta "${pasta}" não existe`);
      if (codigoDe(erro) === 'ENOTDIR') throw new Error(`"${pasta}" não é uma pasta`);
      throw erro;
    }
    const itens = await Promise.all(
      nomes.map(async (nome) => {
        const caminho = join(pasta, nome);
        const s = await statOuNada(caminho);
        return s?.isFile() ? infoDe(caminho, s) : null;
      }),
    );
    return itens.filter((i): i is InfoArquivo => i !== null);
  }

  async espacoLivre(pasta: string): Promise<number> {
    const s = await statfs(pasta);
    return s.bavail * s.bsize;
  }
}
