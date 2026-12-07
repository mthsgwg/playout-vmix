import axios from 'axios';
import { motivoDaFalha } from './falha-http';
import { escreverNoLog, Registrador, registradorMudo } from './registrador';

/**
 * Sinal de vida externo: um `GET` na URL configurada (um monitor que alerta quando os pulsos param). Falha vai para
 * o log e nunca rejeita. A URL não entra no log: monitores costumam levar a chave do serviço nela.
 */
export class SinalDeVida {
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly log: Registrador;

  constructor(opcoes: { url: string; timeoutMs?: number; log?: Registrador }) {
    this.url = opcoes.url;
    this.timeoutMs = opcoes.timeoutMs ?? 10_000;
    this.log = opcoes.log ?? registradorMudo;
  }

  async pulsar(): Promise<void> {
    try {
      // Sem `proxy`: o axios segue o proxy do ambiente, de que a emissora pode precisar para chegar à internet.
      await axios.get(this.url, {
        timeout: this.timeoutMs,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      escreverNoLog(this.log, 'erro', `Sinal de vida: o pulso falhou (${motivoDaFalha(e, this.timeoutMs)})`);
    }
  }
}
