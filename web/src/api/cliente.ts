import axios, { isAxiosError } from 'axios';

/**
 * O serviço do playout: a mesma origem da web (em desenvolvimento, o Vite repassa `/api` para a porta 3200). Todo pedido
 * leva `X-Playout: 1`: as rotas de arquivos do serviço só respondem a quem o manda (uma página de outro endereço não
 * consegue mandá-lo, o navegador pede permissão antes e o serviço não dá).
 */
export const api = axios.create({ baseURL: '/api', timeout: 10_000, headers: { 'X-Playout': '1' } });

interface Opcoes {
  /** Prazo deste pedido, no lugar dos 10 s de sempre (conferência e leitura de arquivos podem demorar mais). */
  timeoutMs?: number;
}

const prazo = (opcoes?: Opcoes) => (opcoes?.timeoutMs === undefined ? {} : { timeout: opcoes.timeoutMs });

/** GET: o corpo da resposta. */
export async function ler<T>(url: string, params?: Record<string, string>, opcoes?: Opcoes): Promise<T> {
  const resposta = await api.get<T>(url, { params, ...prazo(opcoes) });
  return resposta.data;
}

/**
 * POST, PUT ou DELETE: sempre com `Content-Type: application/json` e um corpo JSON (`{}` quando não há o que mandar);
 * sem isso a API responde 415. Devolve o corpo da resposta.
 */
export async function enviar<T>(
  metodo: 'post' | 'put' | 'delete',
  url: string,
  corpo: unknown = {},
  opcoes?: Opcoes,
): Promise<T> {
  const resposta = await api.request<T>({
    method: metodo,
    url,
    data: corpo,
    headers: { 'Content-Type': 'application/json' },
    ...prazo(opcoes),
  });
  return resposta.data;
}

const NAO_RESPONDEU = 'o serviço do playout não respondeu';

/** 502, 503 e 504: quem está no meio (o proxy do Vite, por exemplo) não achou o serviço. */
const SERVICO_FORA = new Set([502, 503, 504]);

/**
 * O que mostrar ao operador de um pedido que falhou: o `message` da API (sempre uma lista de textos); sem resposta
 * (serviço fora, rede, prazo estourado), "o serviço do playout não respondeu".
 */
export function mensagensDoErro(erro: unknown): string[] {
  if (!isAxiosError(erro)) {
    return [erro instanceof Error ? `erro inesperado: ${erro.message}` : 'erro inesperado'];
  }
  const resposta = erro.response;
  if (resposta === undefined) return [NAO_RESPONDEU];
  const mensagem = (resposta.data as { message?: unknown } | null | undefined)?.message;
  if (Array.isArray(mensagem) && mensagem.length > 0 && mensagem.every((m) => typeof m === 'string')) {
    return mensagem as string[];
  }
  if (typeof mensagem === 'string' && mensagem !== '') return [mensagem];
  return SERVICO_FORA.has(resposta.status) ? [NAO_RESPONDEU] : [`o serviço do playout respondeu com erro ${resposta.status}`];
}

/** O status HTTP da resposta do erro; `null` se não houve resposta (ou se não é erro de pedido). */
export function statusDoErro(erro: unknown): number | null {
  return isAxiosError(erro) ? (erro.response?.status ?? null) : null;
}
