import { Stats } from 'node:fs';
import { readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { escreverNoLog, Registrador } from '../adaptadores/registrador';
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

/** Um vídeo que o `stat` não conseguiu ler, e por quê: o `code` do sistema ('EACCES', 'EBUSY'...) ou, sem ele, a mensagem. */
interface VideoIlegivel {
  caminho: string;
  motivo: string;
}

const INICIO_DO_ERRO_DE_VIDEO = 'não deu para ler o vídeo "';

/**
 * O erro que `listar` lança quando um vídeo da pasta não pode ser lido. Quem só precisa saber se foi esse o motivo da
 * falha (a conferência da grade armada) usa `ehErroDeVideoIlegivel`: o texto é o que atravessa o disco falso dos testes.
 */
const erroDeVideoIlegivel = (caminho: string, motivo: string): Error =>
  new Error(`${INICIO_DO_ERRO_DE_VIDEO}${caminho}" (${motivo})`);

/** `erro` é o de um vídeo da pasta que não deu para ler (diferente de a pasta não existir ou não ter vídeo). */
export const ehErroDeVideoIlegivel = (erro: unknown): boolean =>
  erro instanceof Error && erro.message.startsWith(INICIO_DO_ERRO_DE_VIDEO);

function motivoDe(erro: unknown): string {
  const codigo = codigoDe(erro);
  if (typeof codigo === 'string' && codigo !== '') return codigo;
  return erro instanceof Error ? erro.message : String(erro);
}

/**
 * Os vídeos (`ehVideo`) de `pasta` entre os `nomes`, sem ler (`stat`) o que não é vídeo: numa pasta de rede, cada
 * leitura custa. O que sumiu no meio do caminho (ENOENT) e o que não é arquivo (uma pasta com nome de vídeo) ficam de
 * fora, sem erro. O vídeo que não dá para ler (sem permissão, em uso, atalho quebrado...) é outra coisa: com `'falhar'`
 * rejeita com o nome dele (o primeiro, na ordem de `nomes`), porque pular em silêncio deixaria um episódio mais antigo
 * ser escolhido como se fosse o mais novo; com `'pular'` fica de fora e vem em `ilegiveis`, para quem chamou avisar.
 */
async function soVideos(
  pasta: string,
  nomes: readonly string[],
  seIlegivel: 'falhar' | 'pular',
): Promise<{ videos: InfoArquivo[]; ilegiveis: VideoIlegivel[] }> {
  const lidos = await Promise.all(
    nomes.filter(ehVideo).map(async (nome): Promise<InfoArquivo | VideoIlegivel | null> => {
      const caminho = join(pasta, nome);
      try {
        const s = await statOuNada(caminho);
        return s !== null && s.isFile() ? infoDe(caminho, s) : null;
      } catch (erro) {
        return { caminho, motivo: motivoDe(erro) };
      }
    }),
  );
  const videos: InfoArquivo[] = [];
  const ilegiveis: VideoIlegivel[] = [];
  for (const lido of lidos) {
    if (lido === null) continue;
    if ('motivo' in lido) ilegiveis.push(lido);
    else videos.push(lido);
  }
  if (seIlegivel === 'falhar' && ilegiveis.length > 0) {
    throw erroDeVideoIlegivel(ilegiveis[0].caminho, ilegiveis[0].motivo);
  }
  return { videos, ilegiveis };
}

/** Ordem de nome sem diferença de maiúsculas (e com os acentos no lugar), a de um explorador de arquivos. */
const porNome = (a: string, b: string): number => a.localeCompare(b, 'pt-BR', { sensitivity: 'accent' });

export class ArquivosDoDisco implements SistemaDeArquivos, NavegadorDePastas {
  /** Os caminhos de vídeo ilegível que o **Escolher…** já pôs no log: a tela relê a pasta a cada abertura, e a linha repetiria. */
  private readonly jaNoLog = new Set<string>();
  private readonly log: Registrador | undefined;

  constructor(opcoes: { log?: Registrador } = {}) {
    this.log = opcoes.log;
  }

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
    // A escolha do episódio não pode pular um vídeo: o mais novo podia ser justamente o que não deu para ler.
    return (await soVideos(pasta, nomes, 'falhar')).videos;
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
    // A tela só mostra o que há: o vídeo ilegível fica fora da lista, e o log diz que ele existe.
    const { videos, ilegiveis } = await soVideos(pasta, nomes, 'pular');
    for (const { caminho, motivo } of ilegiveis) this.avisarIlegivel(caminho, motivo);
    return { pastas: subpastas.map((nome) => join(pasta, nome)), arquivos: videos };
  }

  /** Uma linha de log por caminho, a primeira vez que ele aparece ilegível. */
  private avisarIlegivel(caminho: string, motivo: string): void {
    if (this.log === undefined || this.jaNoLog.has(caminho)) return;
    this.jaNoLog.add(caminho);
    escreverNoLog(this.log, 'erro', `Escolher…: o vídeo "${caminho}" não pôde ser lido (${motivo}); fica fora da lista`);
  }

  async espacoLivre(pasta: string): Promise<number> {
    const s = await statfs(pasta);
    return s.bavail * s.bsize;
  }
}
