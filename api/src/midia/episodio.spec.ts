import { instante } from '../grades/horarios';
import { InfoArquivo, SistemaDeArquivos } from './arquivos';
import { LeitorDeMidia } from './leitor-de-midia';
import { EXTENSOES_DE_VIDEO, episodioAntigo, escolherEpisodio, infoDaOrigem, resolverOrigem } from './episodio';

const DIA = 86_400_000;

const arq = (caminho: string, modificadoEm: number, tamanho = 1): InfoArquivo => ({ caminho, modificadoEm, tamanho });

/** Um sistema de arquivos em memória: `pastas` por caminho de pasta, e os arquivos soltos que `info` conhece. */
function arquivosFalsos(pastas: Record<string, InfoArquivo[]>, soltos: InfoArquivo[] = []): SistemaDeArquivos {
  return {
    info: async (caminho) => {
      const achado = soltos.find((a) => a.caminho === caminho);
      if (!achado) throw new Error(`o arquivo "${caminho}" não existe`);
      return achado;
    },
    listar: async (pasta) => pastas[pasta] ?? [],
    espacoLivre: async () => 0,
  };
}

const midiaFalsa = (duracoes: Record<string, number>): LeitorDeMidia => ({
  duracaoMs: async (caminho) => {
    const d = duracoes[caminho];
    if (d === undefined) throw new Error(`o arquivo "${caminho}" não abriu: sem duração`);
    return d;
  },
});

describe('EXTENSOES_DE_VIDEO', () => {
  it('são as da especificação', () => {
    expect([...EXTENSOES_DE_VIDEO]).toEqual([
      '.mp4', '.mov', '.mxf', '.m4v', '.avi', '.mkv', '.ts', '.mts', '.m2ts', '.mpg', '.mpeg', '.wmv',
    ]);
  });
});

describe('escolherEpisodio', () => {
  it('fica com o de modificação mais recente', async () => {
    const fs = arquivosFalsos({
      '/p': [arq('/p/velho.mp4', 1000), arq('/p/novo.mp4', 3000), arq('/p/meio.mp4', 2000)],
    });
    expect((await escolherEpisodio(fs, '/p')).caminho).toBe('/p/novo.mp4');
  });

  it('no empate de data, fica com o nome maior', async () => {
    const fs = arquivosFalsos({
      '/p': [arq('/p/ep-09.mp4', 5000), arq('/p/ep-10.mp4', 5000), arq('/p/ep-08.mp4', 5000)],
    });
    expect((await escolherEpisodio(fs, '/p')).caminho).toBe('/p/ep-10.mp4');
  });

  it('o nome do empate vale pela pasta de qualquer sistema (barra ou contrabarra)', async () => {
    const fs = arquivosFalsos({
      'C:\\p': [arq('C:\\p\\a.mp4', 5000), arq('C:\\p\\b.mp4', 5000)],
    });
    expect((await escolherEpisodio(fs, 'C:\\p')).caminho).toBe('C:\\p\\b.mp4');
  });

  it('ignora o que não é vídeo, o escondido, o temporário do Office e o que ainda está sendo copiado', async () => {
    const fs = arquivosFalsos({
      '/p': [
        arq('/p/bom.mp4', 1000),
        arq('/p/.oculto.mp4', 9000),
        arq('/p/~$bom.mp4', 9000),
        arq('/p/copiando.mp4.part', 9000),
        arq('/p/copiando.mp4.tmp', 9000),
        arq('/p/lista.txt', 9000),
        arq('/p/capa.jpg', 9000),
        arq('/p/sem-extensao', 9000),
      ],
    });
    expect((await escolherEpisodio(fs, '/p')).caminho).toBe('/p/bom.mp4');
  });

  it('a extensão vale sem diferença de maiúsculas', async () => {
    const fs = arquivosFalsos({ '/p': [arq('/p/A.MP4', 1000), arq('/p/b.Mov', 2000)] });
    expect((await escolherEpisodio(fs, '/p')).caminho).toBe('/p/b.Mov');
  });

  it.each(EXTENSOES_DE_VIDEO)('reconhece %s', async (extensao) => {
    const fs = arquivosFalsos({ '/p': [arq(`/p/ep${extensao}`, 1000)] });
    expect((await escolherEpisodio(fs, '/p')).caminho).toBe(`/p/ep${extensao}`);
  });

  it('devolve o InfoArquivo inteiro', async () => {
    const fs = arquivosFalsos({ '/p': [arq('/p/a.mp4', 1000, 77)] });
    expect(await escolherEpisodio(fs, '/p')).toEqual({ caminho: '/p/a.mp4', modificadoEm: 1000, tamanho: 77 });
  });

  it('pasta sem vídeo (ou vazia) rejeita dizendo qual', async () => {
    const fs = arquivosFalsos({ '/p': [arq('/p/lista.txt', 1000), arq('/p/x.mp4.part', 2000)], '/vazia': [] });
    await expect(escolherEpisodio(fs, '/p')).rejects.toThrow('a pasta "/p" não tem nenhum vídeo');
    await expect(escolherEpisodio(fs, '/vazia')).rejects.toThrow('a pasta "/vazia" não tem nenhum vídeo');
  });
});

describe('infoDaOrigem', () => {
  it('arquivo fixo: o info dele; pasta: o episódio mais recente; nenhum lê a duração', async () => {
    const fs = arquivosFalsos({ '/v': [arq('/v/velho.mp4', 1000), arq('/v/novo.mp4', 2000, 20)] }, [arq('/v/a.mp4', 500, 5)]);
    expect(await infoDaOrigem({ tipo: 'arquivo', caminho: '/v/a.mp4' }, fs)).toEqual(arq('/v/a.mp4', 500, 5));
    expect(await infoDaOrigem({ tipo: 'pasta', caminho: '/v' }, fs)).toEqual(arq('/v/novo.mp4', 2000, 20));
  });

  it('o erro do arquivo ou da pasta passa adiante', async () => {
    const fs = arquivosFalsos({ '/v': [] });
    await expect(infoDaOrigem({ tipo: 'arquivo', caminho: '/v/x.mp4' }, fs)).rejects.toThrow('não existe');
    await expect(infoDaOrigem({ tipo: 'pasta', caminho: '/v' }, fs)).rejects.toThrow('não tem nenhum vídeo');
  });
});

describe('resolverOrigem', () => {
  it('arquivo fixo: informações do arquivo e a duração dele', async () => {
    const fs = arquivosFalsos({}, [arq('/v/a.mp4', 1000, 10)]);
    const ep = await resolverOrigem({ tipo: 'arquivo', caminho: '/v/a.mp4' }, fs, midiaFalsa({ '/v/a.mp4': 1_710_123 }));
    expect(ep).toEqual({ caminho: '/v/a.mp4', modificadoEm: 1000, tamanho: 10, duracaoMs: 1_710_123 });
  });

  it('pasta: o episódio mais recente e a duração dele', async () => {
    const fs = arquivosFalsos({ '/v': [arq('/v/velho.mp4', 1000), arq('/v/novo.mp4', 2000, 20)] });
    const ep = await resolverOrigem(
      { tipo: 'pasta', caminho: '/v' },
      fs,
      midiaFalsa({ '/v/velho.mp4': 1, '/v/novo.mp4': 1_800_000 }),
    );
    expect(ep).toEqual({ caminho: '/v/novo.mp4', modificadoEm: 2000, tamanho: 20, duracaoMs: 1_800_000 });
  });

  it('o erro do arquivo, da pasta ou da duração passa adiante', async () => {
    const fs = arquivosFalsos({ '/v': [] }, [arq('/v/a.mp4', 1000)]);
    const midia = midiaFalsa({});
    await expect(resolverOrigem({ tipo: 'arquivo', caminho: '/v/x.mp4' }, fs, midia)).rejects.toThrow('não existe');
    await expect(resolverOrigem({ tipo: 'pasta', caminho: '/v' }, fs, midia)).rejects.toThrow('não tem nenhum vídeo');
    await expect(resolverOrigem({ tipo: 'arquivo', caminho: '/v/a.mp4' }, fs, midia)).rejects.toThrow('não abriu');
  });
});

describe('episodioAntigo', () => {
  const data = '2026-12-12';
  const meiaNoite = instante(data, '00:00:00');

  it('7 dias exatos não é antigo; 7 dias + 1 ms é', () => {
    expect(episodioAntigo(arq('/p/a.mp4', meiaNoite - 7 * DIA), data)).toBe(false);
    expect(episodioAntigo(arq('/p/a.mp4', meiaNoite - 7 * DIA - 1), data)).toBe(true);
  });

  it('episódio de hoje ou do futuro não é antigo', () => {
    expect(episodioAntigo(arq('/p/a.mp4', meiaNoite + 1000), data)).toBe(false);
    expect(episodioAntigo(arq('/p/a.mp4', meiaNoite - 1), data)).toBe(false);
  });
});
