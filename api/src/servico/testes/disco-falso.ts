import { InfoArquivo, NavegadorDePastas, SistemaDeArquivos } from '../../midia/arquivos';
import { LeitorDeMidia } from '../../midia/leitor-de-midia';

/** A pasta de cima de um caminho, com a barra de qualquer sistema (como `nomeDe`, que fica com o que vem depois). */
const pastaDeCima = (caminho: string): string => caminho.slice(0, Math.max(caminho.lastIndexOf('/'), caminho.lastIndexOf('\\')));

/**
 * O disco em memória: `pastas` por caminho de pasta (os arquivos de cada uma) e os `soltos`, arquivos que só `info`
 * conhece. As subpastas de `conteudo` são as chaves de `pastas` cuja pasta de cima é a pedida. Os dois objetos são
 * usados como estão, a cada chamada: o teste acrescenta pastas e vídeos depois de criar o disco.
 *
 * Falha como o disco de verdade: `info` de arquivo que não existe (mesma mensagem de `ArquivosDoDisco`, com `code`
 * 'ENOENT'), `listar` de pasta que não existe (mesma mensagem) e `conteudo` de pasta que não existe (erro com `code`
 * 'ENOENT'). Diferente dele, devolve os arquivos como estão, vídeos ou não: quem lê filtra com `ehVideo`.
 */
export function discoFalso(
  pastas: Record<string, InfoArquivo[]>,
  soltos: InfoArquivo[] = [],
): SistemaDeArquivos & NavegadorDePastas {
  return {
    info: async (caminho) => {
      const achado = [...soltos, ...Object.values(pastas).flat()].find((a) => a.caminho === caminho);
      if (!achado) throw Object.assign(new Error(`o arquivo "${caminho}" não existe`), { code: 'ENOENT' });
      return achado;
    },
    listar: async (pasta) => {
      const arquivos = pastas[pasta];
      if (!arquivos) throw new Error(`a pasta "${pasta}" não existe`);
      return arquivos;
    },
    espacoLivre: async () => 0,
    conteudo: async (pasta) => {
      const arquivos = pastas[pasta];
      if (!arquivos) throw Object.assign(new Error(`ENOENT: no such file or directory, scandir '${pasta}'`), { code: 'ENOENT' });
      const subpastas = Object.keys(pastas)
        .filter((caminho) => pastaDeCima(caminho) === pasta)
        .sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase()));
      return { pastas: subpastas, arquivos };
    },
  };
}

/**
 * O ffprobe em memória: a duração de cada caminho em `duracoes`, ou `padraoMs` para o que não está lá. Duração `-1`
 * rejeita com 'arquivo corrompido'. `duracaoMs` é um `jest.Mock`: o teste vê quantas leituras houve e pode trocar a
 * implementação (uma leitura presa, por exemplo).
 */
export function midiaFalsa(
  duracoes: Record<string, number> = {},
  padraoMs = 30 * 60_000,
): LeitorDeMidia & { duracaoMs: jest.Mock<Promise<number>, [string]> } {
  return {
    duracaoMs: jest.fn(async (caminho: string) => {
      const ms = duracoes[caminho] ?? padraoMs;
      if (ms === -1) throw new Error('arquivo corrompido');
      return ms;
    }),
  };
}
