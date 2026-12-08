import axios from 'axios';
import { PortaGc } from '../motor';
import { motivoDaFalha } from './falha-http';

/** Um GC padrão do NTV-GC, como a conferência e a tela o enxergam (o template e os valores ficam de fora). */
export interface GcPadrao {
  id: string;
  nome: string | null;
  ativo: boolean;
}

/**
 * Põe os GCs padrão no ar e tira pelo NTV-GC, serviço local à parte: `POST {url}/operador/gcs-padrao/{id}/on-air`
 * (e `/off-air`), e lê a lista deles em `GET {url}/gcs-padrao`. Qualquer resposta fora de 2xx, falha de rede ou timeout
 * rejeita.
 */
export class AdaptadorGc implements PortaGc {
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(opcoes: { url: string; timeoutMs: number }) {
    this.url = opcoes.url.replace(/\/+$/, '');
    this.timeoutMs = opcoes.timeoutMs;
  }

  entrar(gcPadraoId: string): Promise<void> {
    return this.chamar('entrar', gcPadraoId, 'on-air');
  }

  sair(gcPadraoId: string): Promise<void> {
    return this.chamar('sair', gcPadraoId, 'off-air');
  }

  /** Os GCs padrão que o NTV-GC tem, ativos ou não. Resposta que não é a lista esperada rejeita (nunca uma lista pela metade). */
  async listar(): Promise<GcPadrao[]> {
    let corpo: unknown;
    try {
      ({ data: corpo } = await axios.get<unknown>(`${this.url}/gcs-padrao`, this.opcoes()));
    } catch (e) {
      throw new Error(`NTV-GC listar: ${motivoDaFalha(e, this.timeoutMs)}`);
    }
    const gcs = Array.isArray(corpo) ? corpo.map(gcDaLista) : null;
    // Só o formato: o que veio na resposta não entra na mensagem.
    if (gcs === null || gcs.includes(null)) throw new Error('NTV-GC listar: resposta fora do formato esperado');
    return gcs as GcPadrao[];
  }

  private async chamar(operacao: string, id: string, acao: 'on-air' | 'off-air'): Promise<void> {
    try {
      await axios.post(`${this.url}/operador/gcs-padrao/${encodeURIComponent(id)}/${acao}`, undefined, this.opcoes());
    } catch (e) {
      throw new Error(`NTV-GC ${operacao} ${id}: ${motivoDaFalha(e, this.timeoutMs)}`);
    }
  }

  private opcoes(): { timeout: number; proxy: false; signal: AbortSignal } {
    return {
      timeout: this.timeoutMs,
      // O NTV-GC roda na própria máquina: um HTTP_PROXY do ambiente não pode desviar essa chamada.
      proxy: false,
      // O `timeout` do axios vigia o socket parado; o sinal limita o tempo total, mesmo com bytes pingando.
      signal: AbortSignal.timeout(this.timeoutMs),
    };
  }
}

/** Um item da lista do NTV-GC, ou `null` se não tem `id` (texto), `ativo` (verdadeiro ou falso) e `nome` (texto ou nada). */
function gcDaLista(item: unknown): GcPadrao | null {
  if (typeof item !== 'object' || item === null) return null;
  const { id, nome, ativo } = item as { id?: unknown; nome?: unknown; ativo?: unknown };
  if (typeof id !== 'string' || id === '' || typeof ativo !== 'boolean') return null;
  if (nome !== undefined && nome !== null && typeof nome !== 'string') return null;
  return { id, nome: nome ?? null, ativo };
}
