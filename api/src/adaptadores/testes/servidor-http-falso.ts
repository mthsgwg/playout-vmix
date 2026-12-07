import { createServer, IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

export interface RequisicaoRecebida {
  metodo: string;
  /** Caminho e consulta como chegaram (`req.url`); atrás de um proxy é a URL absoluta. */
  caminho: string;
  corpo: string;
  cabecalhos: IncomingHttpHeaders;
  em: number;
}

export interface RespostaFalsa {
  status?: number;
  /** Texto vai como está; objeto vai como JSON. */
  corpo?: string | object;
  atrasoMs?: number;
  /** Depois do cabeçalho (e do atraso), manda 1 byte a cada `gotejarMs` sem nunca terminar: o socket não fica parado. */
  gotejarMs?: number;
}

/**
 * Servidor HTTP de mentira em `node:http` (porta 0) para os testes de NTV-GC, Telegram e sinal de vida: registra
 * cada requisição (método, caminho e corpo) e responde com o status, o corpo e o atraso configurados. As respostas
 * de `proximas` valem uma vez cada, em ordem; acabando elas, vale o padrão (`status`, `corpo`, `atrasoMs`).
 */
export class ServidorHttpFalso {
  readonly requisicoes: RequisicaoRecebida[] = [];

  /** Resposta padrão, para quando não há nada em `proximas`. */
  status = 200;
  corpo: string | object = '';
  atrasoMs = 0;
  gotejarMs = 0;

  /** Quantas requisições estão sem resposta neste instante, e o máximo que já houve ao mesmo tempo. */
  emAtendimento = 0;
  maxSimultaneas = 0;

  private servidor: Server | null = null;
  private readonly roteiro: RespostaFalsa[] = [];
  private readonly adiadas = new Set<{ timer: NodeJS.Timeout; resposta: ServerResponse }>();

  /** Sobe o servidor em uma porta livre e devolve a URL (`http://127.0.0.1:<porta>`). */
  async iniciar(): Promise<string> {
    const servidor = createServer((req, res) => this.atender(req, res));
    this.servidor = servidor;
    await new Promise<void>((resolve, reject) => {
      servidor.once('error', reject);
      servidor.listen(0, '127.0.0.1', resolve);
    });
    return `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  }

  /** Encerra o servidor, corta as respostas adiadas e fecha as conexões. Pode ser chamado mais de uma vez. */
  async parar(): Promise<void> {
    const servidor = this.servidor;
    if (!servidor) return;
    this.servidor = null;
    for (const adiada of this.adiadas) {
      clearTimeout(adiada.timer);
      adiada.resposta.destroy();
    }
    this.adiadas.clear();
    servidor.closeAllConnections();
    await new Promise<void>((resolve) => servidor.close(() => resolve()));
  }

  /** As próximas respostas, uma por requisição, em ordem; o que faltar em cada uma vem do padrão. */
  proximas(...respostas: RespostaFalsa[]): void {
    this.roteiro.push(...respostas);
  }

  private atender(req: IncomingMessage, res: ServerResponse): void {
    this.emAtendimento += 1;
    this.maxSimultaneas = Math.max(this.maxSimultaneas, this.emAtendimento);
    res.once('close', () => {
      this.emAtendimento -= 1;
    });

    const pedacos: Buffer[] = [];
    req.on('data', (pedaco: Buffer) => pedacos.push(pedaco));
    req.on('end', () => {
      this.requisicoes.push({
        metodo: req.method ?? '',
        caminho: req.url ?? '',
        corpo: Buffer.concat(pedacos).toString('utf8'),
        cabecalhos: req.headers,
        em: Date.now(),
      });
      this.responder(res, this.roteiro.shift() ?? {});
    });
  }

  private responder(res: ServerResponse, resposta: RespostaFalsa): void {
    const status = resposta.status ?? this.status;
    const corpo = resposta.corpo ?? this.corpo;
    const atrasoMs = resposta.atrasoMs ?? this.atrasoMs;
    const gotejarMs = resposta.gotejarMs ?? this.gotejarMs;
    const enviar = (): void => {
      if (gotejarMs > 0) {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        const gota = { resposta: res, timer: setInterval(() => res.write('.'), gotejarMs) };
        this.adiadas.add(gota);
        res.once('close', () => {
          clearInterval(gota.timer);
          this.adiadas.delete(gota);
        });
        return;
      }
      if (typeof corpo === 'string') {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(corpo);
      } else {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      }
    };
    if (atrasoMs <= 0) {
      enviar();
      return;
    }
    const adiada = {
      resposta: res,
      timer: setTimeout(() => {
        this.adiadas.delete(adiada);
        enviar();
      }, atrasoMs),
    };
    this.adiadas.add(adiada);
    // Cliente que desistiu (timeout): não deixa o timer da resposta pendurado.
    res.once('close', () => {
      clearTimeout(adiada.timer);
      this.adiadas.delete(adiada);
    });
  }
}
