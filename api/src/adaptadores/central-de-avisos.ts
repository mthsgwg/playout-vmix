import { Aviso, Instante, PortaAvisos, TipoAviso } from '../motor';
import { AvisosNtv, criarAvisosNtv, RelatoDeErro } from './avisos-ntv';
import { escreverNoLog, Registrador } from './registrador';

/** O monitor do serviço na central (`monitor:criar playout servico`). */
export const MONITOR_DO_SERVICO = 'servico';
/** Um sinal por minuto; a tolerância do monitor (300 s) fica na central. */
export const INTERVALO_DO_SINAL_MS = 60_000;

const DESLIGADA = 'Central de avisos desligada: sem AVISOS_URL ou AVISOS_CHAVE; os avisos ficam só no log';

/** Falhas do próprio serviço que não são avisos da grade (hoje só no log): vão direto à central, uma por sequência. */
export type TipoFalha =
  | 'playoutTravado' | 'playoutTravadoSemGrade' | 'vigiaComFalha' | 'detectorComFalha'
  | 'registroSemGravar' | 'reinicioNaGrade' | 'erroNoServico';

export interface Falha {
  tipo: TipoFalha;
  /** Em português; vai no `detalhe`. Nunca segredo. */
  detalhe: string;
  /** A data da grade, quando há uma. */
  data?: string;
  /** Só `erroNoServico`: `<nome do erro>:<método> <rota>`. */
  agrupamento?: string;
  /** Só `erroNoServico`: `{ metodo, rota, status }`. */
  contexto?: Record<string, string | number>;
}

export type EstadoDaCentral =
  | { situacao: 'desligada' }
  | { situacao: 'aguardando' }
  | { situacao: 'respondendo' }
  | { situacao: 'chaveRecusada' }
  | { situacao: 'monitorNaoCadastrado' }
  | { situacao: 'semResposta'; desde: Instante };

export interface OpcoesDaCentral {
  url?: string;
  chave?: string;
  ambiente?: string;
}

export interface CentralDoServico {
  readonly ligada: boolean;
  /** `producao` sem `AVISOS_AMBIENTE` (ou com ela em branco). */
  readonly ambiente: string;
  estado(): EstadoDaCentral;
  relatarFalha(falha: Falha): void;
  /** Liga o sinal de vida se `saudavel` e parado; para se doente e ligado. Nunca lança. */
  manterSinal(saudavel: boolean): void;
  /** Para o sinal e o reenvio do cliente. Pode ser chamado mais de uma vez. */
  encerrar(): void;
}

/** Uma linha da tabela: o que a central recebe. Sem `agrupamento` (ou com ele `undefined`), vale o título. */
export interface Linha {
  gravidade: 'aviso' | 'erro' | 'critico';
  /** Estável: nada que varie (nome, hora, item, arquivo); isso vai no `detalhe` e no `contexto`. */
  titulo: string;
  agrupamento?: string | ((aviso: Aviso) => string | undefined);
}

/** As lives agrupam pelo item: duas lives com problema na mesma meia hora avisam as duas. Sem item, vale o título. */
const porItem =
  (prefixo: string) =>
  (aviso: Aviso): string | undefined =>
    aviso.item ? `${prefixo}:${aviso.item}` : undefined;

/**
 * O que cada aviso vira na central (desenho, "A tabela"). `null` = não sai: só log e registro. O compilador exige uma
 * linha por `tipo`.
 */
export const DOS_AVISOS: Readonly<Record<TipoAviso, Readonly<Linha> | null>> = {
  // Motor
  semSinal: { gravidade: 'erro', titulo: 'Live sem sinal', agrupamento: porItem('live-sem-sinal') },
  reserva: { gravidade: 'erro', titulo: 'Live não entrou: reserva no ar', agrupamento: porItem('live-reserva') },
  caiu: { gravidade: 'erro', titulo: 'Live caiu', agrupamento: porItem('live-caiu') },
  instavel: { gravidade: 'erro', titulo: 'Live instável', agrupamento: porItem('live-instavel') },
  chegou: { gravidade: 'aviso', titulo: 'Live chegou atrasada', agrupamento: porItem('live-chegou') },
  voltou: { gravidade: 'aviso', titulo: 'Live voltou', agrupamento: porItem('live-voltou') },
  // O par divide o agrupamento: o "nada no ar" que vem depois escala para critico.
  liveFalhou: { gravidade: 'erro', titulo: 'vMix não pôs a live no ar', agrupamento: 'live-falhou' },
  liveFalhouNadaNoAr: { gravidade: 'critico', titulo: 'vMix não pôs a live no ar', agrupamento: 'live-falhou' },
  fonteFixa: { gravidade: 'erro', titulo: 'Fonte fixa do vMix falhou', agrupamento: 'fonte-fixa' },
  fonteFixaNadaNoAr: { gravidade: 'critico', titulo: 'Fonte fixa do vMix falhou', agrupamento: 'fonte-fixa' },
  falhou: { gravidade: 'erro', titulo: 'Arquivo da grade falhou' },
  gravacao: { gravidade: 'erro', titulo: 'Gravação não respondeu' },
  gcPreso: { gravidade: 'erro', titulo: 'GC preso no ar' },
  pulado: { gravidade: 'erro', titulo: 'Item da grade pulado' },
  gc: { gravidade: 'aviso', titulo: 'GC não entrou' },
  cortado: { gravidade: 'aviso', titulo: 'Gravado cortado pelo horário fixo' },
  encerrada: null,
  resumo: null,
  // Vigia do vMix: `vmix-fora` comum, o erro do início toca e o critico que vier depois toca de novo.
  vmixFora: { gravidade: 'erro', titulo: 'vMix fora do ar', agrupamento: 'vmix-fora' },
  vmixNaoReabriu: { gravidade: 'critico', titulo: 'vMix não reabriu', agrupamento: 'vmix-fora' },
  vmixSemLogin: { gravidade: 'critico', titulo: 'Usuário do vMix não entrou no Windows', agrupamento: 'vmix-fora' },
  vmixManual: { gravidade: 'critico', titulo: 'vMix sem resposta em manual', agrupamento: 'vmix-fora' },
  vmixVoltou: { gravidade: 'aviso', titulo: 'vMix voltou', agrupamento: 'vmix-voltou' },
  vmixAbriu: null,
  vmixSemSdi: { gravidade: 'critico', titulo: 'Saída SDI do vMix desligada', agrupamento: 'vmix-sem-sdi' },
  vmixSdiLigada: null,
  // Agenda e conferência
  gradeNaoArmada: { gravidade: 'critico', titulo: 'Grade não armada' },
  conferenciaAntes: { gravidade: 'erro', titulo: 'Conferência antes da grade com problemas' },
  conferenciaSemanal: { gravidade: 'aviso', titulo: 'Conferência semanal com problemas' },
  conferenciaOk: null,
};

/** As falhas novas (desenho, "Falhas novas"). O `erroNoServico` leva o agrupamento da própria falha. */
export const DAS_FALHAS: Readonly<Record<TipoFalha, Readonly<Linha>>> = {
  // Mesmo título: a central escala do erro (sem grade) para o critico (com grade).
  playoutTravado: { gravidade: 'critico', titulo: 'Playout travado' },
  playoutTravadoSemGrade: { gravidade: 'erro', titulo: 'Playout travado' },
  vigiaComFalha: { gravidade: 'erro', titulo: 'Vigia do vMix com falha' },
  detectorComFalha: { gravidade: 'erro', titulo: 'Detector de sinal com falha' },
  registroSemGravar: { gravidade: 'erro', titulo: 'Registro da grade não está gravando' },
  reinicioNaGrade: { gravidade: 'aviso', titulo: 'Playout reiniciou no meio da grade' },
  erroNoServico: { gravidade: 'erro', titulo: 'Erro do serviço numa ação do operador' },
};

/** Como terminou o último pedido à central, para o `estado()`. */
type Ultimo = 'nenhum' | 'respondeu' | 'recusouAChave' | 'falhou';

/**
 * A central de avisos (NTV Avisos) do lado do playout. Traduz cada aviso pelo `tipo` (a tabela acima) num relato do
 * cliente copiado (`avisos-ntv.ts`), manda as falhas novas, mantém o sinal de vida do serviço e guarda como a central
 * respondeu, para a tela e a conferência.
 *
 * Nada aqui espera a rede nem lança: `enviar` resolve na hora, os relatos vão com `void`, e o cliente cuida do prazo
 * (3 s) e do reenvio. Sem `url` ou `chave`, não há cliente: os avisos ficam só no log, como antes sem Telegram. A chave
 * nunca vai ao log nem ao `detalhe` (o que viesse com ela sai com `***`).
 */
export class CentralDeAvisos implements PortaAvisos, CentralDoServico {
  readonly ambiente: string;

  private readonly cliente: AvisosNtv | null;
  private readonly chave: string;
  private readonly log: Registrador;
  private readonly maquina: string;
  private readonly versao: string;
  private readonly relogio: () => Instante;
  private pararSinal: (() => void) | null = null;
  private encerrada = false;

  private ultimo: Ultimo = 'nenhum';
  /** O primeiro pedido da sequência de falhas em curso (vale com `ultimo === 'falhou'`). */
  private semRespostaDesde: Instante = 0;
  /** Um sinal levou 404: o monitor não está cadastrado. Vale até um sinal 2xx. */
  private monitorFaltando = false;

  constructor(
    opcoes: OpcoesDaCentral & {
      maquina: string;
      versao: string;
      log: Registrador;
      buscar?: typeof fetch;
      relogio?: () => Instante;
    },
  ) {
    this.log = opcoes.log;
    this.maquina = opcoes.maquina;
    this.versao = opcoes.versao;
    this.relogio = opcoes.relogio ?? (() => Date.now());
    this.ambiente = opcoes.ambiente?.trim() || 'producao';
    const url = opcoes.url?.trim() ?? '';
    this.chave = opcoes.chave?.trim() ?? '';
    if (url === '' || this.chave === '') {
      escreverNoLog(this.log, 'info', DESLIGADA);
      this.cliente = null;
      return;
    }
    const buscar = opcoes.buscar;
    this.cliente = criarAvisosNtv({
      url,
      chave: this.chave,
      ambiente: this.ambiente,
      logar: (m) => escreverNoLog(this.log, 'erro', `Central de avisos: ${this.ocultarChave(m)}`),
      buscar: (entrada, init) => this.buscarAnotando(buscar ?? fetch, entrada, init),
    });
  }

  get ligada(): boolean {
    return this.cliente !== null;
  }

  estado(): EstadoDaCentral {
    if (!this.cliente) return { situacao: 'desligada' };
    switch (this.ultimo) {
      case 'nenhum':
        return { situacao: 'aguardando' };
      case 'recusouAChave':
        return { situacao: 'chaveRecusada' };
      case 'falhou':
        return { situacao: 'semResposta', desde: this.semRespostaDesde };
      case 'respondeu':
        return this.monitorFaltando ? { situacao: 'monitorNaoCadastrado' } : { situacao: 'respondendo' };
    }
  }

  /** Escreve `Aviso: <texto>` no log (todo aviso, saia ou não) e relata os que saem. Resolve na hora; nunca rejeita. */
  enviar(aviso: Aviso, data: string): Promise<void> {
    try {
      escreverNoLog(this.log, 'info', `Aviso: ${aviso.texto}`);
      const linha = DOS_AVISOS[aviso.tipo];
      if (linha) {
        const agrupamento = typeof linha.agrupamento === 'function' ? linha.agrupamento(aviso) : linha.agrupamento;
        const contexto = { chave: aviso.chave, data, maquina: this.maquina, versao: this.versao };
        this.relatar(linha, aviso.texto, agrupamento, contexto);
      }
    } catch {
      // Um aviso nunca derruba quem avisa.
    }
    return Promise.resolve();
  }

  /** As falhas novas: o mesmo caminho dos avisos, sem a linha `Aviso:` (quem chama já escreveu a sua no log). */
  relatarFalha(falha: Falha): void {
    try {
      const linha = DAS_FALHAS[falha.tipo];
      const contexto = {
        ...(falha.data !== undefined ? { data: falha.data } : {}),
        maquina: this.maquina,
        versao: this.versao,
        ...falha.contexto,
      };
      const agrupamento = falha.agrupamento ?? (typeof linha.agrupamento === 'string' ? linha.agrupamento : undefined);
      this.relatar(linha, falha.detalhe, agrupamento, contexto);
    } catch {
      // Idem.
    }
  }

  manterSinal(saudavel: boolean): void {
    try {
      if (!this.cliente || this.encerrada) return;
      if (saudavel && !this.pararSinal) {
        this.pararSinal = this.cliente.iniciarSinalDeVida(MONITOR_DO_SERVICO, INTERVALO_DO_SINAL_MS);
      } else if (!saudavel && this.pararSinal) {
        this.pararDeSinalizar();
      }
    } catch {
      // O sinal nunca derruba o laço que cuida dele.
    }
  }

  /** Depois de encerrada, `manterSinal` não religa o sinal (o serviço está saindo, ou o ensaio não sinaliza). */
  encerrar(): void {
    this.encerrada = true;
    try {
      this.pararDeSinalizar();
      this.cliente?.encerrar();
    } catch {
      // Idem.
    }
  }

  private pararDeSinalizar(): void {
    const parar = this.pararSinal;
    this.pararSinal = null;
    parar?.();
  }

  private relatar(
    linha: Readonly<Linha>,
    detalhe: string,
    agrupamento: string | undefined,
    contexto: Record<string, unknown>,
  ): void {
    if (!this.cliente) return;
    const relato: RelatoDeErro = {
      gravidade: linha.gravidade,
      titulo: linha.titulo,
      detalhe: this.ocultarChave(detalhe),
      agrupamento,
      contexto,
    };
    // Sem `await`: o relato segue sozinho. O cliente nunca rejeita; o `catch` é só para nunca virar rejeição solta.
    void this.cliente.relatarErro(relato).catch(() => undefined);
  }

  /**
   * O `buscar` do cliente: o mesmo pedido, a mesma resposta (ou o mesmo erro), e o desfecho anotado para o `estado()`.
   * Só olha o status e a URL; o corpo é do cliente.
   */
  private async buscarAnotando(
    buscar: typeof fetch,
    entrada: Parameters<typeof fetch>[0],
    init: Parameters<typeof fetch>[1],
  ): Promise<Response> {
    let resposta: Response;
    try {
      resposta = await buscar(entrada, init);
    } catch (erro) {
      this.anotar(entrada, null);
      throw erro;
    }
    this.anotar(entrada, resposta.status);
    return resposta;
  }

  /** `status` `null`: o pedido não teve resposta (rede, prazo). */
  private anotar(entrada: Parameters<typeof fetch>[0], status: number | null): void {
    try {
      const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
      const sinal = url.includes('/v1/sinais/');
      if (status === null || status === 408 || status === 429 || status >= 500) {
        if (this.ultimo !== 'falhou') this.semRespostaDesde = this.relogio();
        this.ultimo = 'falhou';
        return;
      }
      this.ultimo = status === 401 || status === 403 ? 'recusouAChave' : 'respondeu';
      if (sinal && status === 404) this.monitorFaltando = true;
      else if (sinal && status >= 200 && status < 300) this.monitorFaltando = false;
    } catch {
      // Anotar nunca atrapalha o pedido.
    }
  }

  private ocultarChave(texto: string): string {
    return this.chave === '' ? texto : texto.split(this.chave).join('***');
  }
}
