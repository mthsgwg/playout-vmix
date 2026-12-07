import axios from 'axios';
import { PortaGc } from '../motor';
import { motivoDaFalha } from './falha-http';

/**
 * Põe os GCs padrão no ar e tira pelo NTV-GC, serviço local à parte: `POST {url}/operador/gcs-padrao/{id}/on-air`
 * (e `/off-air`). Qualquer resposta fora de 2xx, falha de rede ou timeout rejeita.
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

  private async chamar(operacao: string, id: string, acao: 'on-air' | 'off-air'): Promise<void> {
    try {
      await axios.post(`${this.url}/operador/gcs-padrao/${encodeURIComponent(id)}/${acao}`, undefined, {
        timeout: this.timeoutMs,
        // O NTV-GC roda na própria máquina: um HTTP_PROXY do ambiente não pode desviar essa chamada.
        proxy: false,
        // O `timeout` do axios vigia o socket parado; o sinal limita o tempo total, mesmo com bytes pingando.
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new Error(`NTV-GC ${operacao} ${id}: ${motivoDaFalha(e, this.timeoutMs)}`);
    }
  }
}
