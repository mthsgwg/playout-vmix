import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { Falha } from '../adaptadores/central-de-avisos';
import { escreverNoLog, Registrador } from '../adaptadores/registrador';
import { Instante } from '../motor';

/**
 * O corpo de todo erro do serviço: `{ statusCode, message: string[] }`, com as linhas em português.
 * Use `falhar` para recusar um pedido; o `FiltroDeErros` cuida do resto (rota que não existe, JSON torto, bug).
 */
export class FalhaDoServico extends HttpException {
  constructor(status: number, linhas: string[]) {
    super({ statusCode: status, message: linhas }, status);
  }
}

/**
 * Recusa o pedido com `status` e as linhas que a tela vai mostrar ao operador. O 500 é para a falha nossa que o
 * operador precisa entender (o manual que valeu mas não foi gravado); o bug que ninguém previu é o `FiltroDeErros`.
 */
export function falhar(status: 400 | 403 | 404 | 409 | 422 | 500, linhas: string | string[]): never {
  throw new FalhaDoServico(status, Array.isArray(linhas) ? linhas : [linhas]);
}

/**
 * Roda a leitura de um corpo (`runtime/campos.ts`, `grades/leitura.ts`): o `Error` dela, cuja mensagem começa pelo
 * caminho do campo (`itens[1].limite: ...`), vira o 400 com essa linha.
 */
export function lerOuFalhar<T>(ler: () => T): T {
  try {
    return ler();
  } catch (erro) {
    return falhar(400, erro instanceof Error ? erro.message : String(erro));
  }
}

/** A mensagem de um erro numa linha só (a de uma biblioteca pode vir em várias), para `falhar` e para o log. */
export function motivoDe(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).replace(/\s+/g, ' ').trim();
}

const ERRO_INTERNO = 'erro interno do serviço';

/** O que o Nest e o Express dizem em inglês, trocado por um texto em português que não repete o que o cliente mandou. */
const TEXTO_POR_STATUS: Record<number, string> = {
  400: 'requisição inválida',
  404: 'rota não encontrada',
  405: 'método não permitido',
  413: 'corpo da requisição grande demais',
  415: 'tipo de conteúdo não aceito',
};
const TEXTO_PADRAO = 'requisição não atendida';
/** O único 400 em que a dica de JSON faz sentido: o corpo da requisição não é um JSON. */
const TEXTO_JSON_INVALIDO = 'requisição inválida (confira se o corpo é um JSON válido)';

/** Só o que o filtro usa do `Response` e do `Request` do Express (o serviço não depende dos tipos dele). */
interface RespostaHttp {
  status(codigo: number): RespostaHttp;
  json(corpo: unknown): void;
}
interface RequisicaoHttp {
  method?: string;
  originalUrl?: string;
  url?: string;
  /** A rota do Express que casou (`/api/grades/:data`); ausente no erro que vem antes do roteamento. */
  route?: { path?: string };
}

/** O mesmo erro (mesmo nome, método e rota) só é relatado de novo à central depois de tanto tempo. */
export const INTERVALO_DO_MESMO_ERRO_MS = 600_000;

/** A rota de um erro que não passou por uma rota (o 404, o JSON torto): o agrupamento perde a rota. */
const SEM_ROTA = '(sem rota)';

/**
 * O status 4xx de um erro que o cliente causou e que não é nosso: o de uma `HttpException` ou o do body-parser (JSON
 * grande demais, charset errado), que segue a convenção do `http-errors`: `status`/`statusCode` 4xx com `expose`. Sem
 * `expose`, o 4xx é de outra origem (um `AxiosError` do vMix, por exemplo): vira 500 e vai para o log. O `URIError` do
 * roteador (`%` malformado num parâmetro da URL) já chega aqui como `BadRequestException`: o Nest o troca antes.
 */
function statusDoCliente(erro: unknown): number | null {
  if (erro instanceof HttpException) {
    const status = erro.getStatus();
    return status >= 400 && status < 500 ? status : null;
  }
  if (typeof erro === 'object' && erro !== null) {
    const { status, statusCode, expose } = erro as { status?: unknown; statusCode?: unknown; expose?: unknown };
    const codigo = status ?? statusCode;
    if (expose === true && typeof codigo === 'number' && codigo >= 400 && codigo < 500) return codigo;
  }
  return null;
}

/** Os métodos que só leem: vêm sem corpo, e sem `Content-Type`. */
const SO_LEEM = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Middleware do Express, antes do parser de JSON e das rotas (`criarApp`): o pedido que muda alguma coisa (qualquer
 * método fora GET, HEAD e OPTIONS) precisa vir com `Content-Type: application/json` (com ou sem parâmetros, como
 * `; charset=utf-8`), mesmo sem corpo; senão, 415. Um navegador só manda esse tipo para outra origem depois de
 * perguntar (o preflight do CORS), e o serviço não responde ao preflight: uma página qualquer aberta na rede interna
 * não consegue armar, desarmar nem assumir o manual pelas costas do operador.
 */
export function exigirJson(
  req: { method?: string; headers: Record<string, string | string[] | undefined> },
  _res: unknown,
  proximo: (erro?: unknown) => void,
): void {
  if (SO_LEEM.has((req.method ?? '').toUpperCase())) return proximo();
  const tipo = req.headers['content-type'];
  const essencia = typeof tipo === 'string' ? tipo.split(';')[0].trim().toLowerCase() : '';
  if (essencia === 'application/json') return proximo();
  proximo(new FalhaDoServico(415, ['tipo de conteúdo não aceito: envie application/json']));
}

/**
 * Middleware de erro do Express, logo depois do parser de JSON (`criarApp`). O Nest troca o `SyntaxError` do body-parser
 * por uma `BadRequestException` com a mensagem em inglês e sem o `type`, e daí o filtro não distingue mais um corpo que
 * não é JSON de outro 400 (um `%` malformado na URL, por exemplo). Aqui o `type` ainda existe: só esse erro ganha a dica
 * do JSON; qualquer outro segue adiante como veio.
 */
export function corpoNaoEJson(erro: unknown, _req: unknown, _res: unknown, proximo: (erro?: unknown) => void): void {
  const tipo = typeof erro === 'object' && erro !== null ? (erro as { type?: unknown }).type : undefined;
  const naoEJson = tipo === 'entity.parse.failed';
  proximo(naoEJson ? new FalhaDoServico(400, [TEXTO_JSON_INVALIDO]) : erro);
}

/**
 * Filtro global: **toda** resposta de erro sai como `{ statusCode, message: string[] }`.
 *
 * - `falhar(...)`: como foi escrito.
 * - Erro do cliente que não é nosso (404 de rota, JSON torto, corpo grande, `%` malformado na URL): texto padrão em
 *   português, sem repetir o que o cliente mandou.
 * - Qualquer outra coisa: 500 `erro interno do serviço`, sem detalhe na resposta. A linha no log leva o método, o
 *   caminho (sem a query) e a mensagem do erro, sem a pilha, e com `segredos` (a chave da central de avisos, o
 *   proxy...) trocados por `***`.
 *
 * Todo 5xx (o bug e o `falhar(500, ...)`) também vira um relato `erroNoServico` (`opcoes.relatar`): **depois** da
 * resposta, sem esperar, e um por agrupamento (`<erro>:<método> <rota>`) a cada `INTERVALO_DO_MESMO_ERRO_MS`. O
 * `detalhe` leva a mensagem e a pilha (ou as linhas do `falhar`) com os `segredos` trocados por `***`; o `contexto`,
 * só `{ metodo, rota, status }`: nunca o caminho com a query, o corpo nem os cabeçalhos.
 */
@Catch()
export class FiltroDeErros implements ExceptionFilter {
  /** Do maior para o menor: um segredo que contém outro (a URL com o token) sai inteiro. */
  private readonly segredos: string[];
  private readonly relatar: ((falha: Falha) => void) | undefined;
  private readonly relogio: () => Instante;
  /** Agrupamento → quando foi relatado pela última vez. Poucas chaves: erros do código × métodos × rotas. */
  private readonly relatados = new Map<string, Instante>();

  constructor(
    private readonly log: Registrador,
    segredos: readonly string[] = [],
    opcoes: { relatar?: (falha: Falha) => void; relogio?: () => Instante } = {},
  ) {
    this.segredos = segredos.filter((s) => s !== '').sort((a, b) => b.length - a.length);
    this.relatar = opcoes.relatar;
    this.relogio = opcoes.relogio ?? (() => Date.now());
  }

  catch(erro: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const resposta = http.getResponse<RespostaHttp>();

    if (erro instanceof FalhaDoServico) {
      const status = erro.getStatus();
      resposta.status(status).json(erro.getResponse());
      if (status >= 500) {
        this.relatarErroNoServico(erro, status, http.getRequest<RequisicaoHttp>(), () => this.linhasDe(erro));
      }
      return;
    }
    const status = statusDoCliente(erro);
    if (status !== null) {
      resposta.status(status).json({ statusCode: status, message: [TEXTO_POR_STATUS[status] ?? TEXTO_PADRAO] });
      return;
    }

    const requisicao = http.getRequest<RequisicaoHttp>();
    const caminho = (requisicao.originalUrl ?? requisicao.url ?? '').split('?')[0];
    escreverNoLog(this.log, 'erro', `Erro interno em ${requisicao.method ?? '?'} ${caminho}: ${this.descrever(erro)}`);
    resposta.status(500).json({ statusCode: 500, message: [ERRO_INTERNO] });
    this.relatarErroNoServico(erro, 500, requisicao, () => this.pilhaDe(erro));
  }

  /**
   * Relata o 5xx à central, no máximo um por agrupamento a cada `INTERVALO_DO_MESMO_ERRO_MS`. Roda depois da resposta
   * e nunca lança: o que falhar aqui não pode tirar do cliente uma resposta que já saiu.
   */
  private relatarErroNoServico(erro: unknown, status: number, requisicao: RequisicaoHttp, detalhe: () => string): void {
    if (this.relatar === undefined) return;
    try {
      const metodo = requisicao.method ?? '?';
      const caminhoDaRota = requisicao.route?.path;
      const rota = typeof caminhoDaRota === 'string' ? caminhoDaRota : SEM_ROTA;
      const agrupamento = this.ocultar(`${erro instanceof Error ? erro.name : 'Erro'}:${metodo} ${rota}`);
      const agora = this.relogio();
      const ultimo = this.relatados.get(agrupamento);
      if (ultimo !== undefined && agora - ultimo < INTERVALO_DO_MESMO_ERRO_MS) return;
      this.relatados.set(agrupamento, agora);
      this.relatar({
        tipo: 'erroNoServico',
        agrupamento,
        detalhe: detalhe(),
        contexto: { metodo, rota, status },
      });
    } catch {
      // A resposta já saiu; um relato que não saiu não tem a quem avisar (e o log é o do erro, já escrito).
    }
  }

  /** O `falhar(500, ...)`: as linhas da mensagem juntas por `; `. */
  private linhasDe(erro: FalhaDoServico): string {
    const { message } = erro.getResponse() as { message: string[] };
    return this.ocultar(message.join('; '));
  }

  /** O bug: `Nome: mensagem` e as linhas `at` da pilha. Um valor lançado que não é um `Error` não é repetido. */
  private pilhaDe(erro: unknown): string {
    if (!(erro instanceof Error)) return this.descrever(erro);
    const cabeca = `${erro.name}: ${erro.message}`;
    const pilha = erro.stack ?? '';
    return this.ocultar(pilha === '' ? cabeca : pilha.startsWith(cabeca) ? pilha : `${cabeca}\n${pilha}`);
  }

  private descrever(erro: unknown): string {
    if (!(erro instanceof Error)) return 'lançaram algo que não é um Error';
    return this.ocultar(`${erro.name}: ${erro.message}`);
  }

  private ocultar(texto: string): string {
    return this.segredos.reduce((resto, segredo) => resto.split(segredo).join('***'), texto);
  }
}
