import { escreverNoLog, Registrador } from '../adaptadores/registrador';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { OlharDoWindows } from '../adaptadores/windows/windows-do-vmix';
import { Aviso, hora, Instante, TipoAviso } from '../motor';

/** Silêncio (desde a última leitura boa do runtime) que abre uma falta. */
export const OLHAR_APOS_MS = 2_000;
/** `olhar()` no máximo a cada 5 s (menos na volta de uma falta e no sucesso, que olham na hora). */
export const REOLHAR_MS = 5_000;
/** Sem o usuário do vMix no console por tanto tempo: o login automático pode ter falhado. */
export const AVISO_SEM_LOGIN_MS = 300_000;
/** Depois que o usuário entra, o tempo da tarefa de logon abrir o vMix (que o vigia nunca viu). */
export const ESPERA_LOGON_MS = 60_000;
/** Um processo mais novo que isto está carregando o preset: ainda não conta como mudo. */
export const CARREGANDO_MS = 120_000;
/** Aberto (e já carregado) e sem resposta por tanto tempo: reabrir. */
export const SEM_RESPOSTA_MS = 30_000;
/** Espera pela API do vMix depois de disparar a tarefa. */
export const ESPERA_API_MS = 120_000;
/** Espera pela saída externa (SDI) depois de cada pedido; são dois pedidos. */
export const ESPERA_SAIDA_MS = 10_000;
/** Depois de duas tentativas falhas, uma nova a cada 2 min, contados do disparo da anterior (Ruling R14). */
export const INTERVALO_TENTATIVAS_MS = 120_000;

export type SituacaoDoVmix = 'ok' | 'semResposta' | 'esperandoLogin' | 'abrindo' | 'reabrindo' | 'naoReabriu';

export interface EstadoDoVigia {
  situacao: SituacaoDoVmix;
  /** Fora de `ok`, o início da falta (a última resposta do vMix); em `ok`, quando a falta fechou (0: nenhuma). */
  desde: number;
  tentativas: number;
}

export interface VmixDoVigia {
  estado(): Promise<Pick<EstadoVmix, 'externo'>>;
  ligarSaidaExterna(): Promise<void>;
}

export interface ContextoDoVigia {
  /** A última leitura bem-sucedida do estado do vMix pelo runtime (antes da primeira, a criação do motor). */
  ultimaRespostaEm: number;
  /** A saída externa (SDI) nessa leitura; `null` antes da primeira que deu certo. */
  externo: boolean | null;
  manual: boolean;
  /** O texto do que está no ar agora (o mesmo de `SituacaoNoAr.noAr`). */
  noAr(): string;
  avisar(aviso: Aviso): void;
  /** O vMix voltou depois de reaberto: esquecer os inputs e refazer o ar pelo relógio. */
  aoVoltar(): Promise<void>;
}

type Olhar = Awaited<ReturnType<OlharDoWindows['olhar']>>;

/** `livre`: decide pelas regras de cada passo; `esperandoApi`: uma tentativa disparada; `ligandoSaida`: a SDI. */
type Fase = 'livre' | 'esperandoApi' | 'ligandoSaida';
type Causa = 'fechou' | 'mudo' | 'naoAbriu';
type TipoDeAviso =
  | 'inicio'
  | 'naoReabriu'
  | 'voltou'
  | 'reabertoFora'
  | 'abriu'
  | 'voltouAResponder'
  | 'login'
  | 'manual'
  | 'saidaExterna';

const INICIO: Record<Causa, string> = {
  fechou: 'vMix fechou → reabrindo o vMix',
  mudo: 'vMix sem resposta há 30 s → reabrindo o vMix',
  naoAbriu: 'o vMix não abriu depois do login → abrindo o vMix',
};

/** Uma falta do vMix: do silêncio de `OLHAR_APOS_MS` até ele voltar (ou a grade acabar). */
interface Falta {
  /** A última resposta antes da falta (`ctx.ultimaRespostaEm`); entra na chave dos avisos. */
  readonly desde: Instante;
  /** O último olhar desta falta (`null`: rejeitou) e quando foi (`null`: nenhum ainda). */
  olhar: Olhar | null;
  olharEm: Instante | null;
  /**
   * Nesta falta o vMix esteve abrindo, esperando o login, ou um olhar não viu o processo. Só decide a volta quando o PID
   * guardado não é conhecido (Ruling R4, c).
   */
  vmixNovo: boolean;
  /**
   * O usuário no console no último olhar desta falta que deu certo (`null`: nenhum ainda). Um olhar que rejeita não o
   * apaga: sem ele, a espera do login cairia na regra dos 30 s e dispararia a tarefa sem ninguém logado.
   */
  usuarioNoConsole: boolean | null;
  esperandoLoginDesde: Instante | null;
  /** O primeiro olhar desta falta com o usuário no console (regra b). */
  usuarioDesde: Instante | null;
  readonly avisos: Set<TipoDeAviso>;
  primeiroDisparoEm: Instante | null;
  /** Depois de uma tentativa falha: quando sai a próxima (`null`: no passo seguinte). */
  proximaTentativaEm: Instante | null;
  /** O disparo da última tentativa (a cuja API o vigia espera, ou a que falhou). */
  disparoEm: Instante;
  /** Os pedidos de ligar a saída externa, na fase `ligandoSaida` (`null`: nenhum ainda). */
  saida: { pedidos: number; em: Instante } | null;
}

/**
 * R13: o vigia achou desligada a saída externa de um vMix que já responde e pediu para ligá-la; a conferência é a da
 * volta de uma falta (`cuidarDaSaida`): dois pedidos, `ESPERA_SAIDA_MS` cada.
 */
interface PedidoDaExterna {
  /** Quando o vigia a achou desligada: entra na chave do aviso. */
  readonly desde: Instante;
  pedidos: number;
  /** O último pedido. */
  em: Instante;
}

type Resultado<T> = { ok: true; valor: T } | { ok: false; erro: unknown };

/** A grade acabou enquanto o passo esperava uma porta: o que ele descobriu não vale mais. */
class PassoEsquecido extends Error {}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/**
 * Vigia o vMix durante a grade e o reabre pela tarefa agendada quando ele fecha ou fica mudo (desenho do Plano 5,
 * §7.2 e §7.3). Sem relógio próprio: o runtime chama `passo` a cada 500 ms com o instante e o contexto; cada passo
 * decide com o `agora` com que começou. Nunca fecha nem abre o vMix: só dispara a tarefa.
 */
export class VigiaDoVmix {
  private readonly windows: OlharDoWindows;
  private readonly vmix: VmixDoVigia;
  private readonly log: Registrador;

  private fase: Fase = 'livre';
  private situacao: SituacaoDoVmix = 'ok';
  private desde: Instante = 0;
  private tentativas = 0;
  /** Algum processo do vMix já foi visto nesta execução (com o vMix respondendo, ou num sucesso). */
  private jaViu = false;
  /**
   * O PID do vMix que responde: aprendido só com ele respondendo, ou no sucesso; os olhares da falta não o trocam, e o
   * fim da grade o esquece.
   */
  private pid: number | null = null;
  /** O mesmo processo, como `pid:início`: a hora de início distingue um PID que o Windows reusou. */
  private processo: string | null = null;
  /**
   * R13: a saída externa de que vMix o vigia já conferiu (`pid:início`; sem o processo, `grade:<geração>`), ligada ou
   * não: uma vez por processo. Se o operador a desliga de novo, o vigia não briga. Fica de uma grade para a outra.
   */
  private externaConferida: string | null = null;
  /** R13: a saída externa pedida e ainda não vista ligada (nem desistida). */
  private ligandoExterna: PedidoDaExterna | null = null;
  private ultimoOlharEm: Instante | null = null;
  private falta: Falta | null = null;
  private olharFalhouNaFalta = false;
  private emAndamento = false;
  /** Muda a cada `fimDaGrade`: um passo que começou antes descarta o que descobrir depois. */
  private geracao = 0;
  private geracaoDoPasso = 0;
  private ultimoAgora: Instante = 0;

  constructor(deps: { windows: OlharDoWindows; vmix: VmixDoVigia; log: Registrador }) {
    this.windows = deps.windows;
    this.vmix = deps.vmix;
    this.log = deps.log;
  }

  /** Nunca rejeita. Não reentrante: com um passo em andamento, retorna sem chamar nada. */
  async passo(agora: Instante, ctx: ContextoDoVigia): Promise<void> {
    if (this.emAndamento) return;
    this.emAndamento = true;
    this.geracaoDoPasso = this.geracao;
    this.ultimoAgora = agora;
    try {
      await this.decidir(agora, ctx);
    } catch (erro) {
      if (!(erro instanceof PassoEsquecido)) {
        escreverNoLog(this.log, 'erro', `Vigia do vMix: o passo falhou (${motivoDe(erro)})`);
      }
    } finally {
      this.emAndamento = false;
    }
  }

  estado(): EstadoDoVigia {
    return { situacao: this.situacao, desde: this.desde, tentativas: this.tentativas };
  }

  /**
   * Fim da grade: a falta em andamento é esquecida (situação ok, 0 tentativas), e o PID também (entre grades ninguém
   * vigia: o vMix pode ter sido reaberto); a grade seguinte o reaprende pela regra 1, com o vMix respondendo. "Já viu o
   * vMix" fica, e a saída externa conferida também (R13); a que ainda estava sendo ligada volta a ser conferida.
   */
  fimDaGrade(): void {
    this.geracao++;
    if (this.ligandoExterna !== null) this.externaConferida = null;
    this.ligandoExterna = null;
    this.conhecer(null);
    this.fase = 'livre';
    this.falta = null;
    this.situacao = 'ok';
    this.desde = this.ultimoAgora;
    this.tentativas = 0;
    this.ultimoOlharEm = null;
    this.olharFalhouNaFalta = false;
  }

  private async decidir(agora: Instante, ctx: ContextoDoVigia): Promise<void> {
    const falta = this.falta;
    if (falta !== null && this.fase === 'esperandoApi') return this.esperarApi(agora, ctx, falta);
    if (falta !== null && this.fase === 'ligandoSaida') return this.cuidarDaSaida(agora, ctx, falta);

    const respondendo = agora - ctx.ultimaRespostaEm < OLHAR_APOS_MS;
    if (falta === null) {
      if (!respondendo) return this.emFalta(agora, ctx, this.abrirFalta(ctx));
      await this.aprenderPid(agora);
      return this.cuidarDaExterna(agora, ctx);
    }
    // Respondeu depois que a falta abriu, mesmo que já esteja calado de novo (um passo lento pode perder a resposta).
    if (respondendo || ctx.ultimaRespostaEm > falta.desde) return this.voltar(agora, ctx, falta);
    return this.emFalta(agora, ctx, falta);
  }

  /** Regra 1, sem falta: guarda o PID do vMix que responde, com um olhar a cada `REOLHAR_MS` no máximo. */
  private async aprenderPid(agora: Instante): Promise<void> {
    if (this.pid !== null) return;
    if (this.ultimoOlharEm !== null && agora - this.ultimoOlharEm < REOLHAR_MS) return;
    const o = await this.olhar(agora);
    if (o?.processo) {
      this.conhecer(o.processo);
      this.jaViu = true;
    }
  }

  /**
   * R13: depois de um reboot fora da grade, o vMix que a tarefa de logon abre está com a saída externa desligada (spike
   * S6), responde, e nunca passaria pela volta de uma falta: a grade inteira iria sem nada na SDI. Com o vMix
   * respondendo, fora de uma falta e fora do manual, a saída desligada na última leitura do runtime é ligada uma vez
   * por processo do vMix, com o pedido e a conferência da volta, e um aviso próprio. Não abre falta, não muda a situação
   * e não mexe no ar. No manual, espera: o processo só conta como conferido quando o operador retoma.
   */
  private async cuidarDaExterna(agora: Instante, ctx: ContextoDoVigia): Promise<void> {
    if (ctx.manual) return;
    const pedido = this.ligandoExterna;
    if (pedido !== null) return this.conferirExterna(agora, ctx, pedido);

    const chave = this.chaveDaExterna();
    if (chave === this.externaConferida) return;
    // Conferida nesta grade quando o olhar ainda não achava o processo: era este.
    if (this.externaConferida === this.chaveDaGrade()) {
      this.externaConferida = chave;
      return;
    }
    if (ctx.externo === null) return;
    this.externaConferida = chave;
    if (ctx.externo) return;
    escreverNoLog(this.log, 'info', 'Vigia do vMix: a saída externa (SDI) do vMix está desligada; ligando');
    // Antes do pedido: se a grade acaba enquanto ele responde, `fimDaGrade` vê o pedido sem conferência e esquece o
    // processo conferido, e a grade seguinte confere de novo.
    this.ligandoExterna = { desde: agora, pedidos: 1, em: agora };
    await this.pedirSaida();
  }

  /** R13: como `cuidarDaSaida`, confere a cada passo; passados `ESPERA_SAIDA_MS`, pede de novo, uma vez; e desiste. */
  private async conferirExterna(agora: Instante, ctx: ContextoDoVigia, pedido: PedidoDaExterna): Promise<void> {
    const lido = await this.chamar(() => this.vmix.estado());
    if (lido.ok && lido.valor.externo) {
      this.ligandoExterna = null;
      const texto = `${hora(agora)} — a saída externa (SDI) do vMix estava desligada; liguei`;
      return this.enviarAviso(agora, ctx, 'saidaExterna', pedido.desde, texto, 'vmixSdiLigada');
    }
    if (agora - pedido.em < ESPERA_SAIDA_MS) return;
    if (pedido.pedidos === 1) {
      await this.pedirSaida();
      pedido.pedidos = 2;
      pedido.em = agora;
      return;
    }
    this.ligandoExterna = null;
    const desisto = 'Vigia do vMix: a saída externa (SDI) não ligou depois de 2 pedidos; não peço de novo a este vMix';
    escreverNoLog(this.log, 'erro', desisto);
    const texto = `${hora(agora)} — a saída externa (SDI) do vMix está desligada e não consegui ligar; ligue no vMix`;
    this.enviarAviso(agora, ctx, 'saidaExterna', pedido.desde, texto, 'vmixSemSdi');
  }

  /** O processo do vMix para a conferência da saída externa; sem ele (o olhar não achou), a grade. */
  private chaveDaExterna(): string {
    return this.processo ?? this.chaveDaGrade();
  }

  private chaveDaGrade(): string {
    return `grade:${this.geracao}`;
  }

  /** O vMix que responde agora (`null`: nenhum conhecido). */
  private conhecer(processo: Olhar['processo']): void {
    this.pid = processo?.pid ?? null;
    this.processo = processo ? `${processo.pid}:${processo.inicio}` : null;
  }

  private abrirFalta(ctx: ContextoDoVigia): Falta {
    const falta: Falta = {
      desde: ctx.ultimaRespostaEm,
      olhar: null,
      olharEm: null,
      vmixNovo: false,
      usuarioNoConsole: null,
      esperandoLoginDesde: null,
      usuarioDesde: null,
      avisos: new Set(),
      primeiroDisparoEm: null,
      proximaTentativaEm: null,
      disparoEm: 0,
      saida: null,
    };
    this.falta = falta;
    this.olharFalhouNaFalta = false;
    this.situacao = 'semResposta';
    this.desde = falta.desde;
    return falta;
  }

  /** Regra 2: em falta, com o último olhar (na abertura e depois a cada `REOLHAR_MS`). */
  private async emFalta(agora: Instante, ctx: ContextoDoVigia, falta: Falta): Promise<void> {
    if (falta.olharEm === null || agora - falta.olharEm >= REOLHAR_MS) {
      const visto = await this.olhar(agora);
      falta.olharEm = agora;
      falta.olhar = visto;
      if (visto !== null) {
        falta.usuarioNoConsole = visto.usuarioNoConsole;
        if (!visto.usuarioNoConsole || visto.processo === null) falta.vmixNovo = true;
        if (visto.usuarioNoConsole) falta.usuarioDesde ??= agora;
      }
    }
    const o = falta.olhar;

    // a. Sem o usuário, a tarefa não roda: espera o login, sem tentativa (também entre tentativas falhas). Pelo último
    // olhar que deu certo: um que rejeita no meio da espera não a desmonta.
    if (falta.usuarioNoConsole === false) {
      falta.esperandoLoginDesde ??= agora;
      this.situacao = 'esperandoLogin';
      if (agora - falta.esperandoLoginDesde >= AVISO_SEM_LOGIN_MS) {
        this.avisar(
          agora,
          ctx,
          falta,
          'login',
          `${hora(agora)} — o usuário do vMix não entrou há 5 min: o login automático pode ter falhado; sem vMix, nada vai ao ar`,
          'vmixSemLogin',
        );
      }
      return;
    }
    falta.esperandoLoginDesde = null;

    // Já houve tentativa nesta falta (todas falharam): a próxima segue o ritmo das falhas, não as regras b–e; a espera
    // da API (120 s) já deu ao vMix o tempo de carregar.
    if (this.tentativas > 0) {
      this.situacao = this.tentativas >= 2 ? 'naoReabriu' : 'reabrindo';
      return this.pedirReabertura(agora, ctx, falta, null);
    }

    // Sem saber do processo, só a regra e, contando da última resposta.
    if (o === null) {
      this.situacao = 'semResposta';
      if (agora - ctx.ultimaRespostaEm >= SEM_RESPOSTA_MS) return this.pedirReabertura(agora, ctx, falta, 'mudo');
      return;
    }

    if (o.processo === null) {
      // c. Já visto e sem processo: fechou (ou quebrou).
      if (this.jaViu) return this.pedirReabertura(agora, ctx, falta, 'fechou');
      // b. Nunca visto: a tarefa de logon está abrindo o vMix; 60 s desde o primeiro olhar com o usuário.
      this.situacao = 'abrindo';
      if (falta.usuarioDesde !== null && agora - falta.usuarioDesde >= ESPERA_LOGON_MS) {
        return this.pedirReabertura(agora, ctx, falta, 'naoAbriu');
      }
      return;
    }

    // d. Processo novo: carregando o preset.
    if (agora - o.processo.inicio < CARREGANDO_MS) {
      falta.vmixNovo = true;
      this.situacao = 'abrindo';
      return;
    }

    // e. Aberto, carregado e mudo.
    this.situacao = 'semResposta';
    if (agora - Math.max(ctx.ultimaRespostaEm, o.processo.inicio + CARREGANDO_MS) >= SEM_RESPOSTA_MS) {
      return this.pedirReabertura(agora, ctx, falta, 'mudo');
    }
  }

  /** "Reabrir": em manual, só avisa (uma vez por falta); depois de falhas, espera `proximaTentativaEm`. */
  private async pedirReabertura(
    agora: Instante,
    ctx: ContextoDoVigia,
    falta: Falta,
    causa: Causa | null,
  ): Promise<void> {
    if (ctx.manual) {
      this.situacao = 'semResposta';
      this.avisar(
        agora,
        ctx,
        falta,
        'manual',
        `${hora(agora)} — vMix sem resposta desde ${hora(falta.desde)}; em manual, o playout não reabre o vMix`,
        'vmixManual',
      );
      return;
    }
    if (falta.proximaTentativaEm !== null && agora < falta.proximaTentativaEm) return;
    return this.tentar(agora, ctx, falta, causa);
  }

  /**
   * Regra 3: uma tentativa — o aviso de início (na primeira) e o disparo da tarefa. `causa` é `null` nas seguintes, que
   * não avisam o início.
   */
  private async tentar(agora: Instante, ctx: ContextoDoVigia, falta: Falta, causa: Causa | null): Promise<void> {
    this.tentativas += 1;
    const n = this.tentativas;
    if (n === 1 && causa !== null) {
      const texto = `${hora(agora)} — ${INICIO[causa]}; sem vMix, nada vai ao ar até ele voltar`;
      this.avisar(agora, ctx, falta, 'inicio', texto, 'vmixFora');
    }
    falta.primeiroDisparoEm ??= agora;
    this.situacao = n > 2 ? 'naoReabriu' : 'reabrindo';
    escreverNoLog(this.log, 'info', `Vigia do vMix: disparando a tarefa que reabre o vMix (tentativa ${n})`);
    // Antes do disparo: a tarefa que falha também conta o intervalo até a próxima daqui.
    falta.disparoEm = agora;
    const disparo = await this.chamar(() => this.windows.dispararTarefa());
    if (!disparo.ok) return this.falhou(agora, ctx, falta, motivoDe(disparo.erro));
    this.fase = 'esperandoApi';
  }

  /** Esperando a API depois do disparo: respondeu → a saída SDI; passados `ESPERA_API_MS`, tentativa falha. */
  private async esperarApi(agora: Instante, ctx: ContextoDoVigia, falta: Falta): Promise<void> {
    const lido = await this.chamar(() => this.vmix.estado());
    if (lido.ok) return this.cuidarDaSaida(agora, ctx, falta, lido.valor.externo);
    if (agora - falta.disparoEm >= ESPERA_API_MS) {
      return this.falhou(agora, ctx, falta, 'o vMix não respondeu em 120 s');
    }
  }

  /**
   * Uma tentativa falhou: a segunda sai no passo seguinte; da terceira em diante, `INTERVALO_TENTATIVAS_MS` depois do
   * disparo da que falhou (Ruling R14). Contar da falha somaria a espera da API (120 s) e daria 4 min de uma para outra.
   */
  private falhou(agora: Instante, ctx: ContextoDoVigia, falta: Falta, motivo: string): void {
    const n = this.tentativas;
    escreverNoLog(this.log, 'erro', `Vigia do vMix: a tentativa ${n} de reabrir o vMix falhou (${motivo})`);
    this.fase = 'livre';
    if (n < 2) {
      falta.proximaTentativaEm = null;
      return;
    }
    this.avisar(
      agora,
      ctx,
      falta,
      'naoReabriu',
      `${hora(agora)} — o vMix não reabriu depois de 2 tentativas (${motivo}); continuo tentando a cada 2 min; sem vMix, nada vai ao ar`,
      'vmixNaoReabriu',
    );
    falta.proximaTentativaEm = falta.disparoEm + INTERVALO_TENTATIVAS_MS;
    this.situacao = 'naoReabriu';
  }

  /**
   * Regra 1, volta de uma falta (Ruling R4): é um vMix novo se (a) houve tentativa nesta falta; (b) o PID guardado é
   * conhecido e o olhar da volta mostra outro; ou (c) o PID guardado não é conhecido e nesta falta o vMix esteve
   * abrindo, esperando o login ou sem processo. O mesmo PID conhecido nunca é novo (a travada enquanto o preset carrega,
   * logo depois de uma reabertura). Novo → SDI e sucesso; senão a falta só fecha.
   */
  private async voltar(agora: Instante, ctx: ContextoDoVigia, falta: Falta): Promise<void> {
    const o = await this.olhar(agora);
    const pidAgora = o?.processo?.pid ?? null;
    const outroPid = this.pid !== null && pidAgora !== null && pidAgora !== this.pid;
    const novoSemPid = this.pid === null && falta.vmixNovo;
    if (this.tentativas > 0 || outroPid || novoSemPid) return this.cuidarDaSaida(agora, ctx, falta);
    // O mesmo vMix: com ele respondendo, o PID pode ser aprendido aqui.
    if (this.pid === null && o?.processo) {
      this.conhecer(o.processo);
      this.jaViu = true;
    }
    if (falta.avisos.size > 0) {
      const texto = `${hora(agora)} — vMix voltou a responder → no ar: ${this.noAr(ctx)}`;
      this.avisar(agora, ctx, falta, 'voltouAResponder', texto, 'vmixVoltou');
    }
    this.fecharFalta(agora);
  }

  /**
   * Regra 4: com `externo` já `true`, segue; senão pede a saída externa e confere a cada passo; passados
   * `ESPERA_SAIDA_MS`, pede de novo, uma vez; mais `ESPERA_SAIDA_MS` sem `true`, segue sem ela. O vMix já responde:
   * a situação é `reabrindo` (com tentativa) ou `abrindo` (o vMix novo que voltou sozinho).
   */
  private async cuidarDaSaida(agora: Instante, ctx: ContextoDoVigia, falta: Falta, externo?: boolean): Promise<void> {
    this.fase = 'ligandoSaida';
    this.situacao = this.tentativas > 0 ? 'reabrindo' : 'abrindo';
    if (externo === undefined) {
      const lido = await this.chamar(() => this.vmix.estado());
      externo = lido.ok && lido.valor.externo;
    }
    if (externo) return this.sucesso(agora, ctx, falta, true);

    const saida = falta.saida;
    if (saida === null) {
      await this.pedirSaida();
      falta.saida = { pedidos: 1, em: agora };
      return;
    }
    if (agora - saida.em < ESPERA_SAIDA_MS) return;
    if (saida.pedidos === 1) {
      await this.pedirSaida();
      falta.saida = { pedidos: 2, em: agora };
      return;
    }
    escreverNoLog(this.log, 'erro', 'Vigia do vMix: a saída SDI não religou depois de 2 pedidos; seguindo sem ela');
    return this.sucesso(agora, ctx, falta, false);
  }

  private async pedirSaida(): Promise<void> {
    const pedido = await this.chamar(() => this.vmix.ligarSaidaExterna());
    if (!pedido.ok) {
      const motivo = motivoDe(pedido.erro);
      escreverNoLog(this.log, 'erro', `Vigia do vMix: o pedido para ligar a saída SDI falhou (${motivo})`);
    }
  }

  /** Regra 5: o PID novo, o ar refeito pelo relógio (fora do manual) e o aviso da volta. */
  private async sucesso(agora: Instante, ctx: ContextoDoVigia, falta: Falta, sdiReligada: boolean): Promise<void> {
    const jaViaAntes = this.jaViu;
    const o = await this.olhar(agora);
    this.conhecer(o?.processo ?? null);
    this.jaViu = true;
    // A volta já cuidou da saída externa deste vMix (R13).
    this.externaConferida = this.chaveDaExterna();
    this.ligandoExterna = null;
    if (!ctx.manual) {
      const volta = await this.chamar(() => ctx.aoVoltar());
      if (!volta.ok) {
        const motivo = motivoDe(volta.erro);
        escreverNoLog(this.log, 'erro', `Vigia do vMix: refazer o ar depois da volta do vMix falhou (${motivo})`);
      }
    }

    const hh = hora(agora);
    const sdi = sdiReligada ? 'saída SDI religada' : 'mas a saída SDI não religou: confira o vMix';
    const noAr = this.noAr(ctx);
    const n = this.tentativas;
    // Calculado antes do `avisar`, que acrescenta este aviso a `falta.avisos`: "voltou" só se a falta já tinha avisado.
    const central: TipoAviso = !sdiReligada ? 'vmixSemSdi' : falta.avisos.size > 0 ? 'vmixVoltou' : 'vmixAbriu';
    if (n > 0) {
      const s = Math.round((agora - (falta.primeiroDisparoEm ?? agora)) / 1000);
      const vezes = n > 1 ? ` (${n} tentativas)` : '';
      const texto = `${hh} — vMix reaberto em ${s} s${vezes}, ${sdi} → no ar: ${noAr}`;
      this.avisar(agora, ctx, falta, 'voltou', texto, central);
    } else if (jaViaAntes) {
      const texto = `${hh} — vMix reaberto fora do playout, ${sdi} → no ar: ${noAr}`;
      this.avisar(agora, ctx, falta, 'reabertoFora', texto, central);
    } else {
      this.avisar(agora, ctx, falta, 'abriu', `${hh} — vMix aberto, ${sdi} → no ar: ${noAr}`, central);
    }
    escreverNoLog(
      this.log,
      'info',
      `Vigia do vMix: o vMix voltou (PID ${this.pid ?? 'desconhecido'}, ${n} tentativa${n === 1 ? '' : 's'})`,
    );
    this.fecharFalta(agora);
  }

  private fecharFalta(agora: Instante): void {
    this.falta = null;
    this.fase = 'livre';
    this.situacao = 'ok';
    this.desde = agora;
    this.tentativas = 0;
  }

  /** O Windows visto agora; `null` se o olhar rejeitou (vai ao log uma vez por falta). */
  private async olhar(agora: Instante): Promise<Olhar | null> {
    this.ultimoOlharEm = agora;
    const visto = await this.chamar(() => this.windows.olhar());
    if (visto.ok) return visto.valor;
    if (!this.olharFalhouNaFalta) {
      this.olharFalhouNaFalta = true;
      escreverNoLog(this.log, 'erro', `Vigia do vMix: não deu para olhar o processo do vMix (${motivoDe(visto.erro)})`);
    }
    return null;
  }

  /** Um aviso por tipo e por falta. `central` é o tipo que o aviso leva para a central de avisos. */
  private avisar(
    agora: Instante,
    ctx: ContextoDoVigia,
    falta: Falta,
    tipo: TipoDeAviso,
    texto: string,
    central: TipoAviso,
  ): void {
    if (falta.avisos.has(tipo)) return;
    falta.avisos.add(tipo);
    this.enviarAviso(agora, ctx, tipo, falta.desde, texto, central);
  }

  /** O aviso com a chave `vmix:<tipo>:<desde>`. Um `avisar` que lança vai ao log. */
  private enviarAviso(
    agora: Instante,
    ctx: ContextoDoVigia,
    tipo: TipoDeAviso,
    desde: Instante,
    texto: string,
    central: TipoAviso,
  ): void {
    try {
      ctx.avisar({ chave: `vmix:${tipo}:${desde}`, texto, em: agora, tipo: central });
    } catch (erro) {
      escreverNoLog(this.log, 'erro', `Vigia do vMix: o aviso "${tipo}" não saiu (${motivoDe(erro)})`);
    }
  }

  private noAr(ctx: ContextoDoVigia): string {
    try {
      return ctx.noAr();
    } catch (erro) {
      escreverNoLog(this.log, 'erro', `Vigia do vMix: não deu para saber o que está no ar (${motivoDe(erro)})`);
      return 'não deu para saber';
    }
  }

  /**
   * Chama uma porta sem deixar o erro dela escapar. Se a grade acabou enquanto ela respondia (`fimDaGrade`), lança
   * `PassoEsquecido`: o passo para ali e nada do que ele descobriu entra no estado.
   */
  private async chamar<T>(f: () => Promise<T>): Promise<Resultado<T>> {
    let resultado: Resultado<T>;
    try {
      resultado = { ok: true, valor: await f() };
    } catch (erro) {
      resultado = { ok: false, erro };
    }
    if (this.geracaoDoPasso !== this.geracao) throw new PassoEsquecido();
    return resultado;
  }
}
