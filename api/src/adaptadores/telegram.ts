import axios from 'axios';
import { Aviso, Instante, PortaAvisos } from '../motor';
import { motivoDaFalha } from './falha-http';
import { escreverNoLog, Registrador, registradorMudo } from './registrador';

const INTERVALO_DO_LACO_MS = 1000;
const ESPERA_BASE_MS = 5000;
const ESPERA_MAXIMA_MS = 60_000;
const DESCRICAO_MAXIMA = 200;

interface Item {
  aviso: Aviso;
}

type Resultado =
  | { tipo: 'enviado' }
  /** O Telegram recusou esta mensagem (HTTP 400) e vai recusar sempre: descartar e seguir. */
  | { tipo: 'recusado'; detalhe: string }
  /** A mensagem pode ser boa e o problema ser outro (rede, token, chat, limite): fica na fila. `motivo` é estável entre tentativas. */
  | { tipo: 'falha'; motivo: string; detalhe?: string; esperaMs?: number };

/**
 * Manda os avisos para um chat do Telegram sem nunca atrasar quem avisa: `enviar` só põe na fila (em memória, com
 * limite) e `esvaziar` a manda em ordem, parando no primeiro erro e esperando antes de tentar de novo. O token vai na
 * URL e é segredo: nada que sai daqui para o log, nem em mensagem de erro, o contém.
 */
export class AvisosTelegram implements PortaAvisos {
  private readonly token: string;
  private readonly chatId: string;
  private readonly urlBase: string;
  private readonly timeoutMs: number;
  private readonly limiteFila: number;
  private readonly log: Registrador;

  private readonly fila: Item[] = [];
  private esvaziando = false;
  private falhas = 0;
  private proximaTentativa: Instante = 0;
  private ultimoMotivo: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(opcoes: {
    token: string;
    chatId: string;
    urlBase?: string;
    timeoutMs?: number;
    limiteFila?: number;
    log?: Registrador;
  }) {
    this.token = opcoes.token;
    this.chatId = opcoes.chatId;
    this.urlBase = (opcoes.urlBase ?? 'https://api.telegram.org').replace(/\/+$/, '');
    this.timeoutMs = opcoes.timeoutMs ?? 10_000;
    this.limiteFila = opcoes.limiteFila ?? 1000;
    this.log = opcoes.log ?? registradorMudo;
  }

  get pendentes(): number {
    return this.fila.length;
  }

  /**
   * Escreve o texto no log (info, como o `AvisosNoLog`: o operador acompanha os avisos na janela também) e enfileira:
   * resolve na hora e nunca rejeita. Fila cheia descarta o mais antigo e registra o texto no log.
   */
  async enviar(aviso: Aviso): Promise<void> {
    this.registrar('info', `Aviso: ${aviso.texto}`);
    this.fila.push({ aviso });
    while (this.fila.length > this.limiteFila) {
      const descartado = this.fila.shift();
      if (descartado) {
        this.registrar('erro', `Telegram: fila de avisos cheia (${this.limiteFila}); descartado o mais antigo: "${descartado.aviso.texto}"`);
      }
    }
  }

  /**
   * Manda a fila em ordem. Para no primeiro erro e só volta a tentar a partir de `agora` + a espera (5 s dobrando a
   * cada falha seguida, até 60 s; no 429, o `retry_after` do Telegram). Uma mensagem recusada com 400 é descartada e a
   * fila segue. Se outro `esvaziar` ainda está em andamento, não faz nada.
   */
  async esvaziar(agora: Instante): Promise<void> {
    if (this.esvaziando || agora < this.proximaTentativa) return;
    this.esvaziando = true;
    try {
      while (this.fila.length > 0) {
        const item = this.fila[0];
        const resultado = await this.tentar(item.aviso);
        if (resultado.tipo === 'falha') {
          this.registrarFalha(resultado, agora);
          return;
        }
        this.retirar(item);
        if (resultado.tipo === 'recusado') {
          this.zerarFalhas();
          this.registrar('erro', `Telegram: aviso recusado e descartado (${resultado.detalhe}): "${item.aviso.texto}"`);
        } else {
          this.registrarSucesso();
        }
      }
    } finally {
      this.esvaziando = false;
    }
  }

  /**
   * Pergunta ao Telegram quem é o bot (`getMe`): confere a rede e o token sem mandar mensagem e sem mexer na fila.
   * Rejeita com o motivo (`Telegram getMe: ...`), que nunca leva o token, o caminho da chamada nem a URL.
   */
  async conferir(): Promise<void> {
    let resposta: { status: number; data: unknown };
    try {
      resposta = await axios.get<unknown>(`${this.urlBase}/bot${this.token}/getMe`, {
        timeout: this.timeoutMs,
        // O `timeout` do axios vigia o socket parado; o sinal limita o tempo total, mesmo com bytes pingando.
        signal: AbortSignal.timeout(this.timeoutMs),
        // O status é decidido aqui, sem passar por um erro do axios (que carrega a URL, com o token).
        validateStatus: () => true,
      });
    } catch (e) {
      throw new Error(`Telegram getMe: ${motivoDaFalha(e, this.timeoutMs)}`);
    }
    const { status, data } = resposta;
    if (status < 200 || status >= 300) {
      throw new Error(`Telegram getMe: ${this.detalhe(status, this.descricaoDoCorpo(data))}`);
    }
    // Um 200 que não é do Telegram (o portal de login de uma rede, um proxy) não prova que o bot responde.
    if (typeof data !== 'object' || data === null || (data as { ok?: unknown }).ok !== true) {
      throw new Error('Telegram getMe: resposta inesperada');
    }
  }

  /** Laço real: `esvaziar(Date.now())` a cada 1 s, pulando o tick se o anterior ainda não terminou. Não segura o processo. */
  iniciar(): void {
    if (this.timer) return;
    const timer = setInterval(() => {
      this.esvaziar(Date.now()).catch((e: unknown) => {
        this.registrar('erro', `Telegram: erro inesperado ao esvaziar a fila (${e instanceof Error ? e.message : String(e)})`);
      });
    }, INTERVALO_DO_LACO_MS);
    timer.unref();
    this.timer = timer;
  }

  parar(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  private async tentar(aviso: Aviso): Promise<Resultado> {
    try {
      // Sem `proxy`: o axios segue o proxy do ambiente, de que a emissora pode precisar para chegar à internet.
      const resposta = await axios.post<unknown>(
        `${this.urlBase}/bot${this.token}/sendMessage`,
        { chat_id: this.chatId, text: aviso.texto },
        {
          timeout: this.timeoutMs,
          // O `timeout` do axios vigia o socket parado; o sinal limita o tempo total, mesmo com bytes pingando.
          signal: AbortSignal.timeout(this.timeoutMs),
          // O status é decidido aqui, sem passar por um erro do axios (que carrega a URL, com o token).
          validateStatus: () => true,
        },
      );
      const { status, data } = resposta;
      if (status >= 200 && status < 300) return { tipo: 'enviado' };
      const descricao = this.descricaoDoCorpo(data);
      if (status === 400) return { tipo: 'recusado', detalhe: this.detalhe(status, descricao) };
      const falha: Resultado = { tipo: 'falha', motivo: `HTTP ${status}`, detalhe: descricao };
      if (status === 429) falha.esperaMs = this.esperaDoRetryAfter(data);
      return falha;
    } catch (e) {
      return { tipo: 'falha', motivo: motivoDaFalha(e, this.timeoutMs) };
    }
  }

  private registrarFalha(falha: Extract<Resultado, { tipo: 'falha' }>, agora: Instante): void {
    this.falhas += 1;
    const esperaMs = falha.esperaMs ?? Math.min(ESPERA_BASE_MS * 2 ** (this.falhas - 1), ESPERA_MAXIMA_MS);
    this.proximaTentativa = agora + esperaMs;
    // Uma linha por sequência de falhas (e de novo se o motivo mudar), não uma por tentativa.
    if (falha.motivo === this.ultimoMotivo) return;
    this.ultimoMotivo = falha.motivo;
    const motivo = falha.detalhe ? `${falha.motivo}: ${falha.detalhe}` : falha.motivo;
    this.registrar(
      'erro',
      `Telegram: não consegui enviar os avisos (${motivo}); ${this.fila.length} na fila; nova tentativa em ${Math.ceil(esperaMs / 1000)} s`,
    );
  }

  private registrarSucesso(): void {
    if (this.ultimoMotivo !== null) {
      this.registrar('info', `Telegram: voltou a responder; ${this.fila.length} aviso(s) na fila`);
    }
    this.zerarFalhas();
  }

  private zerarFalhas(): void {
    this.falhas = 0;
    this.proximaTentativa = 0;
    this.ultimoMotivo = null;
  }

  /** Tira o item da fila pelo objeto: durante o envio um `enviar` pode ter descartado o da frente por fila cheia. */
  private retirar(item: Item): void {
    const posicao = this.fila.indexOf(item);
    if (posicao >= 0) this.fila.splice(posicao, 1);
  }

  private descricaoDoCorpo(corpo: unknown): string | undefined {
    if (typeof corpo !== 'object' || corpo === null) return undefined;
    const descricao = (corpo as { description?: unknown }).description;
    if (typeof descricao !== 'string' || descricao.trim() === '') return undefined;
    // Mascara antes de cortar: o corte no meio do token deixaria um pedaço dele que a máscara não reconhece.
    return this.ocultarToken(descricao.replace(/\s+/g, ' ').trim()).slice(0, DESCRICAO_MAXIMA);
  }

  private detalhe(status: number, descricao: string | undefined): string {
    return descricao ? `HTTP ${status}: ${descricao}` : `HTTP ${status}`;
  }

  private esperaDoRetryAfter(corpo: unknown): number | undefined {
    if (typeof corpo !== 'object' || corpo === null) return undefined;
    const parametros = (corpo as { parameters?: unknown }).parameters;
    if (typeof parametros !== 'object' || parametros === null) return undefined;
    const segundos = (parametros as { retry_after?: unknown }).retry_after;
    return typeof segundos === 'number' && Number.isFinite(segundos) && segundos > 0 ? Math.ceil(segundos * 1000) : undefined;
  }

  private registrar(nivel: 'info' | 'erro', msg: string): void {
    escreverNoLog(this.log, nivel, this.ocultarToken(msg));
  }

  /** Segurança a mais: as mensagens já são montadas sem o token, mas o que veio do servidor ou do aviso passa por aqui. */
  private ocultarToken(texto: string): string {
    if (this.token === '') return texto;
    let limpo = texto;
    for (const forma of new Set([this.token, encodeURIComponent(this.token)])) limpo = limpo.split(forma).join('***');
    return limpo;
  }
}

/** Avisos quando não há Telegram configurado: vão para o log, como qualquer outro registro. */
export class AvisosNoLog implements PortaAvisos {
  constructor(private readonly log: Registrador) {}

  async enviar(aviso: Aviso): Promise<void> {
    escreverNoLog(this.log, 'info', `Aviso: ${aviso.texto}`);
  }
}
