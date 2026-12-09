import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { api } from '@/api/cliente';

/** O pedido como a rota falsa o recebe: os parâmetros da consulta e o corpo já lido do JSON. */
export interface PedidoFalso {
  params: Record<string, string>;
  corpo: unknown;
}

export type RotaFalsa = (pedido: PedidoFalso) => unknown;

/** Um pedido que chegou à API falsa. */
export interface ChamadaFalsa {
  metodo: string;
  url: string;
  headers: Record<string, unknown>;
  corpo: unknown;
  params: Record<string, string>;
  /** O prazo do pedido, em ms. */
  timeout: number | undefined;
}

/** O erro que a API responde: `{ statusCode, message: string[] }`. Lance-o de dentro da rota falsa. */
export class FalhaDaApi extends Error {
  constructor(
    readonly status: number,
    readonly mensagens: string[],
  ) {
    super(mensagens.join('; '));
  }
}

export const falhaDaApi = (status: number, mensagens: string[]): FalhaDaApi => new FalhaDaApi(status, mensagens);

/** O erro de quem não conseguiu falar com o serviço (sem resposta), como o axios o dá. */
export const falhaDeRede = (): AxiosError => new AxiosError('Network Error', AxiosError.ERR_NETWORK);

const adaptadorOriginal = api.defaults.adapter;

/** Devolve o `api` ao adaptador de verdade; o `setup.ts` faz isso depois de cada teste. */
export function desinstalarApiFalsa(): void {
  api.defaults.adapter = adaptadorOriginal;
}

const lerCorpo = (data: unknown): unknown => {
  if (typeof data !== 'string' || data === '') return data;
  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
};

/** O que a rede faria com o corpo: sai como JSON, e quem recebe ganha uma cópia só sua. */
const comoNaRede = (valor: unknown): unknown => (valor === undefined ? undefined : JSON.parse(JSON.stringify(valor)));

function resposta(config: InternalAxiosRequestConfig, status: number, data: unknown): AxiosResponse {
  return { data, status, statusText: String(status), headers: {}, config, request: {} };
}

function erroDaApi(config: InternalAxiosRequestConfig, falha: FalhaDaApi): AxiosError {
  const corpo = { statusCode: falha.status, message: falha.mensagens };
  return new AxiosError(
    `Request failed with status code ${falha.status}`,
    falha.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
    config,
    {},
    resposta(config, falha.status, corpo),
  );
}

/**
 * Troca o adaptador do `api` por rotas falsas, sem rede. A chave é `'MÉTODO /url'` (a url sem `/api` e sem a consulta):
 * `'GET /no-ar'`, `'PUT /modelos/6'`. A rota devolve o corpo da resposta; para responder com erro, lança
 * `falhaDaApi(status, mensagens)` (ou `falhaDeRede()` para o serviço que não responde). Pedido sem rota é 404, com a
 * rota no texto. `chamadas` guarda tudo o que chegou, na ordem.
 */
export function instalarApiFalsa(rotas: Record<string, RotaFalsa>): { chamadas: ChamadaFalsa[] } {
  const chamadas: ChamadaFalsa[] = [];
  const adaptador: AxiosAdapter = async (config) => {
    const metodo = (config.method ?? 'get').toUpperCase();
    const url = config.url ?? '';
    const params = { ...(config.params as Record<string, string> | undefined) };
    const corpo = lerCorpo(config.data);
    chamadas.push({ metodo, url, headers: config.headers.toJSON() as Record<string, unknown>, corpo, params, timeout: config.timeout });

    const rota = rotas[`${metodo} ${url}`];
    if (rota === undefined) {
      throw erroDaApi(config, new FalhaDaApi(404, [`a API falsa não tem a rota ${metodo} ${url}`]));
    }
    try {
      const resultado = await rota({ params, corpo });
      if (resultado instanceof FalhaDaApi) throw resultado;
      return resposta(config, 200, comoNaRede(resultado));
    } catch (erro) {
      throw erro instanceof FalhaDaApi ? erroDaApi(config, erro) : erro;
    }
  };
  api.defaults.adapter = adaptador;
  return { chamadas };
}
