import { Stats } from 'node:fs';
import { readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Instante } from '../motor';
import { ehVideo } from './episodio';

export interface InfoArquivo {
  caminho: string;
  /** Data de modificação, em ms desde 1970 (o que decide qual episódio é o mais novo da pasta). */
  modificadoEm: Instante;
  /** Bytes. */
  tamanho: number;
}

/** O disco, como o serviço o enxerga; os testes trocam por um falso. */
export interface SistemaDeArquivos {
  /** Rejeita com `code` 'ENOENT' se o arquivo não existe. */
  info(caminho: string): Promise<InfoArquivo>;
  /** Só os vídeos (`ehVideo`), sem subpastas. */
  listar(pasta: string): Promise<InfoArquivo[]>;
  /** Bytes livres no disco da pasta. */
  espacoLivre(pasta: string): Promise<number>;
}

/** O que o serviço precisa para navegar pelas pastas da máquina do vMix (a tela de escolher vídeos). */
export interface NavegadorDePastas {
  /**
   * O que há na pasta: as subpastas (caminho inteiro, em ordem de nome sem diferença de maiúsculas, sem as que começam
   * com '.' e sem links simbólicos) e os vídeos (`ehVideo`). Rejeita com o erro do sistema (`code` 'ENOENT' ou
   * 'ENOTDIR') se a pasta não existe ou não é uma pasta, 'EACCES' ou 'EPERM' se não há permissão para abri-la.
   */
  conteudo(pasta: string): Promise<{ pastas: string[]; arquivos: InfoArquivo[] }>;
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

/**
 * Os vídeos (`ehVideo`) de `pasta` entre os `nomes`, sem ler (`stat`) o que não é vídeo: numa pasta de rede, cada
 * leitura custa. O que sumiu no meio do caminho, o que é pasta e o vídeo que não dá para ler (sem permissão, atalho
 * quebrado...) ficam de fora, sem derrubar a lista inteira.
 */
async function soVideos(pasta: string, nomes: readonly string[]): Promise<InfoArquivo[]> {
  const itens = await Promise.all(
    nomes.filter(ehVideo).map(async (nome) => {
      const caminho = join(pasta, nome);
      try {
        const s = await stat(caminho);
        return s.isFile() ? infoDe(caminho, s) : null;
      } catch {
        return null;
      }
    }),
  );
  return itens.filter((i): i is InfoArquivo => i !== null);
}

/** Ordem de nome sem diferença de maiúsculas (e com os acentos no lugar), a de um explorador de arquivos. */
const porNome = (a: string, b: string): number => a.localeCompare(b, 'pt-BR', { sensitivity: 'accent' });

export class ArquivosDoDisco implements SistemaDeArquivos, NavegadorDePastas {
  async info(caminho: string): Promise<InfoArquivo> {
    const s = await statOuNada(caminho);
    // Com o `code` do sistema: é por ele que a rota diz 404 (e não pelo texto).
    if (s === null) throw Object.assign(new Error(`o arquivo "${caminho}" não existe`), { code: 'ENOENT' });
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
    return soVideos(pasta, nomes);
  }

  async conteudo(pasta: string): Promise<{ pastas: string[]; arquivos: InfoArquivo[] }> {
    // Sem tratar o erro: o `code` do sistema ('ENOENT', 'ENOTDIR', 'EACCES', 'EPERM') é o que a rota usa para responder.
    const entradas = await readdir(pasta, { withFileTypes: true });
    // `isDirectory` é falso para um link simbólico, mesmo para uma pasta: quem navega não segue atalhos.
    const subpastas = entradas
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort(porNome);
    const nomes = entradas.filter((e) => !e.isDirectory()).map((e) => e.name);
    return { pastas: subpastas.map((nome) => join(pasta, nome)), arquivos: await soVideos(pasta, nomes) };
  }

  async espacoLivre(pasta: string): Promise<number> {
    const s = await statfs(pasta);
    return s.bavail * s.bsize;
  }
}
