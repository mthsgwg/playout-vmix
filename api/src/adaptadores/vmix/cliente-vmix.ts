import axios, { isAxiosError } from 'axios';
import { VmixSemResposta } from '../../motor';
import { EstadoVmix, lerEstadoVmix } from './estado-vmix';

/** Fala com a API HTTP do vMix: `GET {url}/api/?Function=<Nome>&<Param>=<valor>` e `GET {url}/api/` (XML). */
export class ClienteVmix {
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(opcoes: { url: string; timeoutMs?: number }) {
    this.url = opcoes.url.replace(/\/+$/, '');
    this.timeoutMs = opcoes.timeoutMs ?? 2000;
  }

  /**
   * Resolve em qualquer 2xx. Rejeita com `vMix função <nome>: ...`: `VmixSemResposta` em falha de rede, timeout ou HTTP
   * 5xx (o vMix não respondeu ao pedido); erro comum em HTTP 4xx.
   */
  async funcao(nome: string, params: Record<string, string | number> = {}): Promise<void> {
    const consulta = Object.entries({ Function: nome, ...params })
      .map(([chave, valor]) => `${encodeURIComponent(chave)}=${encodeURIComponent(String(valor))}`)
      .join('&');
    await this.pegar(`/api/?${consulta}`, `função ${nome}`);
  }

  /** Como `funcao`; um XML que não dá para ler (o vMix respondeu) é erro comum. */
  async estado(): Promise<EstadoVmix> {
    const xml = await this.pegar('/api/', 'estado');
    try {
      return lerEstadoVmix(xml);
    } catch (e) {
      throw new Error(`vMix estado: ${(e as Error).message}`);
    }
  }

  private async pegar(caminho: string, rotulo: string): Promise<string> {
    try {
      const resposta = await axios.get<string>(`${this.url}${caminho}`, {
        responseType: 'text',
        transformResponse: [(corpo: string) => corpo],
        timeout: this.timeoutMs,
        // Um HTTP_PROXY na máquina da emissora não pode desviar para um proxy as chamadas ao vMix local.
        proxy: false,
        // O `timeout` do axios vigia o socket parado; o sinal limita o tempo total, mesmo com bytes pingando.
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return resposta.data;
    } catch (e) {
      const mensagem = `vMix ${rotulo}: ${this.motivo(e)}`;
      // Só uma resposta HTTP abaixo de 500 é o vMix dizendo "não"; o resto é o vMix que não respondeu.
      const respondeu = isAxiosError(e) && e.response !== undefined && e.response.status < 500;
      throw respondeu ? new Error(mensagem) : new VmixSemResposta(mensagem);
    }
  }

  private motivo(erro: unknown): string {
    if (isAxiosError(erro)) {
      if (erro.response) return `HTTP ${erro.response.status}`;
      if (erro.code === 'ECONNABORTED' || erro.code === 'ETIMEDOUT' || erro.code === 'ERR_CANCELED') {
        return `sem resposta em ${this.timeoutMs} ms`;
      }
      return erro.code ? `${erro.code} (${erro.message})` : erro.message;
    }
    return erro instanceof Error ? erro.message : String(erro);
  }
}
