import { Controller, Get, Inject, Query } from '@nestjs/common';
import { dataDe, lerData } from '../grades/horarios';
import { erroNoCampo, texto } from '../runtime/campos';
import { ConfigPlayout } from '../runtime/config';
import { CONFIG, DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar, lerOuFalhar, motivoDe } from '../servico/erros';
import { InfoArquivo } from './arquivos';
import { CacheDeDuracoes } from './duracoes';
import { ehVideo, episodioAntigo, infoDaOrigem, maisNovoQue, nomeDe, Origem } from './episodio';
import { acimaDe, pastaLiberada } from './pastas-liberadas';

/** Um vídeo da pasta que a tela está mostrando. */
export interface VideoDaPasta {
  caminho: string;
  nome: string;
  modificadoEm: number;
  tamanho: number;
  /** Só a que já está no cache (a listagem nunca roda o ffprobe); `null` até a tela pedir `GET /api/arquivos/duracao`. */
  duracaoMs: number | null;
  /** É o que um item de pasta tocaria hoje (`escolherEpisodio`). */
  maisNovo: boolean;
}

/** O que a tela mostra ao navegar: sem `pasta`, as raízes (`midia.pastas`). */
export interface ConteudoDePasta {
  pasta: string | null;
  /** A pasta de cima, se ainda está numa raiz; `null` numa raiz (e na tela das raízes). */
  acima: string | null;
  pastas: string[];
  videos: VideoDaPasta[];
}

/** O que uma origem tocaria: o arquivo, a duração, se o episódio é antigo e, se algo falhou, o motivo. */
export interface PreviaDeOrigem {
  arquivo: InfoArquivo | null;
  duracaoMs: number | null;
  antigo: boolean;
  erro: string | null;
}

/** O caminho não existe (ou um pedaço dele não é pasta). */
const NAO_EXISTE = new Set<unknown>(['ENOENT', 'ENOTDIR']);
/** O sistema não deixa abrir (o usuário do serviço não tem permissão na pasta ou no arquivo). */
const SEM_PERMISSAO = new Set<unknown>(['EACCES', 'EPERM']);

const codigoDe = (erro: unknown): unknown =>
  typeof erro === 'object' && erro !== null ? (erro as { code?: unknown }).code : undefined;

/** O `tipo` da origem: 'pasta' ou 'arquivo'. */
function lerTipo(valor: unknown): Origem['tipo'] {
  const tipo = texto(valor, 'tipo');
  if (tipo !== 'pasta' && tipo !== 'arquivo') throw erroNoCampo('tipo', 'deve ser "pasta" ou "arquivo"');
  return tipo;
}

/**
 * O disco da máquina do vMix visto pela tela de escolher vídeos: só leitura. Navegar e ler a duração de um vídeo ficam
 * presos às pastas de `midia.pastas`; a prévia de uma origem aceita qualquer caminho, como a prévia da grade.
 */
@Controller('arquivos')
export class ArquivosController {
  constructor(
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) private readonly config: ConfigPlayout,
    private readonly duracoes: CacheDeDuracoes,
  ) {}

  /**
   * Sem `pasta`, as raízes; com `pasta`, as subpastas e os vídeos dela (o mais novo primeiro). A pasta que não existe é
   * 404; a que o serviço não tem permissão de abrir, 403.
   */
  @Get()
  async conteudo(@Query('pasta') pedida: unknown): Promise<ConteudoDePasta> {
    const raizes = this.config.midia.pastas;
    if (pedida === undefined) return { pasta: null, acima: null, pastas: [...raizes], videos: [] };

    const pasta = this.liberada(lerOuFalhar(() => texto(pedida, 'pasta')), 'a pasta');
    let conteudo: { pastas: string[]; arquivos: InfoArquivo[] };
    try {
      conteudo = await this.dependencias.pastas.conteudo(pasta);
    } catch (erro) {
      const codigo = codigoDe(erro);
      if (NAO_EXISTE.has(codigo)) return falhar(404, `a pasta "${pasta}" não existe`);
      if (SEM_PERMISSAO.has(codigo)) return falhar(403, `sem permissão para abrir a pasta "${pasta}"`);
      throw erro;
    }

    const novoPrimeiro = conteudo.arquivos
      .filter((arquivo) => ehVideo(nomeDe(arquivo.caminho)))
      .sort((a, b) => (maisNovoQue(a, b) ? -1 : maisNovoQue(b, a) ? 1 : 0));
    return {
      pasta,
      acima: acimaDe(pasta, raizes),
      pastas: conteudo.pastas,
      videos: novoPrimeiro.map((arquivo, i) => ({
        caminho: arquivo.caminho,
        nome: nomeDe(arquivo.caminho),
        modificadoEm: arquivo.modificadoEm,
        tamanho: arquivo.tamanho,
        duracaoMs: this.duracoes.emCache(arquivo),
        maisNovo: i === 0,
      })),
    };
  }

  /**
   * A duração de um vídeo das pastas liberadas, lida pelo ffprobe (um por vez) e guardada. O vídeo que não existe é 404;
   * o que não dá para ler (sem permissão, não é arquivo) ou que o ffprobe não lê, 422.
   */
  @Get('duracao')
  async duracao(@Query('caminho') pedido: unknown): Promise<{ duracaoMs: number }> {
    const caminho = this.liberada(lerOuFalhar(() => texto(pedido, 'caminho')), 'o arquivo');
    const nome = nomeDe(caminho);
    if (!ehVideo(nome)) return falhar(400, `"${nome}" não é um vídeo`);

    let arquivo: InfoArquivo;
    try {
      arquivo = await this.dependencias.arquivos.info(caminho);
    } catch (erro) {
      // Só o que não existe é 404; o resto (sem permissão, não é arquivo...) é 422, sem o texto em inglês do sistema.
      const codigo = codigoDe(erro);
      if (NAO_EXISTE.has(codigo)) return falhar(404, `o arquivo "${caminho}" não existe`);
      if (SEM_PERMISSAO.has(codigo)) return falhar(422, `sem permissão para ler "${nome}"`);
      return falhar(422, `não deu para ler "${nome}": ${motivoDe(erro)}`);
    }
    try {
      return { duracaoMs: await this.duracoes.duracaoMs(arquivo) };
    } catch (erro) {
      return falhar(422, `não deu para ler a duração de "${nome}": ${motivoDe(erro)}`);
    }
  }

  /**
   * O que uma origem tocaria na `data` (padrão hoje): o arquivo fixo, ou o mais novo da pasta. O que falha no disco ou
   * no ffprobe não é erro da rota: vai em `erro`, para a tela mostrar ao lado do campo.
   */
  @Get('origem')
  async origem(
    @Query('tipo') tipoPedido: unknown,
    @Query('caminho') caminhoPedido: unknown,
    @Query('data') dataPedida: unknown,
  ): Promise<PreviaDeOrigem> {
    const tipo = lerOuFalhar(() => lerTipo(tipoPedido));
    const caminho = lerOuFalhar(() => texto(caminhoPedido, 'caminho'));
    const data = dataPedida === undefined ? dataDe(this.dependencias.relogio()) : lerOuFalhar(() => lerData(dataPedida, 'data'));

    let arquivo: InfoArquivo;
    try {
      arquivo = await infoDaOrigem({ tipo, caminho }, this.dependencias.arquivos);
    } catch (erro) {
      return { arquivo: null, duracaoMs: null, antigo: false, erro: motivoDe(erro) };
    }
    const antigo = episodioAntigo(arquivo, data);
    try {
      return { arquivo, duracaoMs: await this.duracoes.duracaoMs(arquivo), antigo, erro: null };
    } catch (erro) {
      return { arquivo, duracaoMs: null, antigo, erro: motivoDe(erro) };
    }
  }

  /** O caminho normalizado, ou o 403 se não está numa das pastas liberadas. `o` é o que a mensagem chama o caminho. */
  private liberada(caminho: string, o: 'a pasta' | 'o arquivo'): string {
    const liberado = pastaLiberada(caminho, this.config.midia.pastas);
    if (liberado === null) return falhar(403, `${o} "${caminho}" está fora das pastas liberadas (midia.pastas)`);
    return liberado;
  }
}
