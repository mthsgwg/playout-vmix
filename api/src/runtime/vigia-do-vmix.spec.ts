import { Registrador } from '../adaptadores/registrador';
import { OlharDoWindows } from '../adaptadores/windows/windows-do-vmix';
import { Aviso, Instante, TipoAviso } from '../motor';
import { h } from '../motor/testes/tempo';
import { ContextoDoVigia, SituacaoDoVmix, VigiaDoVmix, VmixDoVigia } from './vigia-do-vmix';

// Windows e vMix falsos, roteirizados por instante; um laço de teste anda em passos de 500 ms (como o laço do
// runtime) e, como a leitura do runtime, põe `ultimaRespostaEm` no instante de cada passo em que o vMix responde (e
// `externo`, a saída externa que ele mostra nessa leitura).

type Olhar = Awaited<ReturnType<OlharDoWindows['olhar']>>;

interface Adiado {
  promessa: Promise<void>;
  resolver(): void;
}

function adiado(): Adiado {
  let resolver!: () => void;
  const promessa = new Promise<void>((res) => {
    resolver = res;
  });
  return { promessa, resolver };
}

/** 10:47:50 em Brasília: os avisos dos primeiros 10 s saem às 10h47; os dos 30 s, às 10h48. */
const T0 = h('10:47:50');
const seg = (s: number): Instante => T0 + s * 1000;
const emSegundos = (t: Instante): number => (t - T0) / 1000;

const NO_AR = 'Missa no ar';
/** O vMix que já estava aberto havia 1 h. */
const P1 = { pid: 100, inicio: seg(-3600) };
const comUsuario = (processo: Olhar['processo']): Olhar => ({ processo, usuarioNoConsole: true });
const SEM_USUARIO: Olhar = { processo: null, usuarioNoConsole: false };

const FECHOU = '10h47 — vMix fechou → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar';

class WindowsFalso implements OlharDoWindows {
  agora: Instante = 0;
  /** O que o Windows mostra em `t`; um `Error` faz o `olhar()` rejeitar. */
  mostra: (t: Instante) => Olhar | Error = () => comUsuario(P1);
  /** Com valor, `dispararTarefa()` rejeita com ele. */
  falhaDoDisparo: Error | null = null;
  /** Com valor, a próxima chamada fica pendente até o teste resolver. */
  segurarOlhar: Adiado | null = null;
  segurarDisparo: Adiado | null = null;
  readonly olhares: Instante[] = [];
  readonly disparos: Instante[] = [];

  constructor(private readonly eventos: string[]) {}

  async olhar(): Promise<Olhar> {
    const agora = this.agora;
    this.olhares.push(agora);
    const retido = this.segurarOlhar;
    this.segurarOlhar = null;
    if (retido) await retido.promessa;
    const visto = this.mostra(agora);
    if (visto instanceof Error) throw visto;
    return visto;
  }

  async dispararTarefa(): Promise<void> {
    this.disparos.push(this.agora);
    this.eventos.push('disparo');
    const retido = this.segurarDisparo;
    this.segurarDisparo = null;
    if (retido) await retido.promessa;
    if (this.falhaDoDisparo) throw this.falhaDoDisparo;
  }
}

class VmixFalso implements VmixDoVigia {
  agora: Instante = 0;
  /** O vMix responde (à leitura do runtime e à do vigia) em `t`. */
  responde: (t: Instante) => boolean = () => true;
  /** A saída externa (SDI): ligada, como no vMix que está no ar. */
  externo = true;
  /** O pedido de ligar a saída externa liga mesmo. */
  ligaDeVerdade = true;
  /** Com valor, o próximo pedido de ligar a saída fica pendente até o teste resolver. */
  segurarSaida: Adiado | null = null;
  readonly leituras: Instante[] = [];
  readonly pedidosDeSaida: Instante[] = [];

  constructor(private readonly eventos: string[]) {}

  async estado(): Promise<{ externo: boolean }> {
    this.leituras.push(this.agora);
    if (!this.responde(this.agora)) throw new Error('vMix sem resposta');
    return { externo: this.externo };
  }

  async ligarSaidaExterna(): Promise<void> {
    this.pedidosDeSaida.push(this.agora);
    this.eventos.push('ligarSaida');
    const retido = this.segurarSaida;
    this.segurarSaida = null;
    if (retido) await retido.promessa;
    if (!this.responde(this.agora)) throw new Error('vMix sem resposta');
    if (this.ligaDeVerdade) this.externo = true;
  }
}

function cenario(opcoes: { ultimaRespostaEm?: Instante } = {}) {
  const eventos: string[] = [];
  const windows = new WindowsFalso(eventos);
  const vmix = new VmixFalso(eventos);
  const log = { info: [] as string[], erro: [] as string[] };
  const registrador: Registrador = { info: (m) => log.info.push(m), erro: (m) => log.erro.push(m) };
  const avisos: Aviso[] = [];
  const voltas: Instante[] = [];
  /** Cada mudança de situação, depois do passo em que aconteceu: `[segundos, situação]`. */
  const situacoes: Array<[number, SituacaoDoVmix]> = [];
  let agora: Instante = 0;
  let falhaDoAoVoltar: Error | null = null;
  /** O que o teste manda acontecer num instante: roda no primeiro `irPara` nele ou depois. */
  let agendadas: Array<{ t: Instante; acao: () => void }> = [];

  const ctx: ContextoDoVigia = {
    ultimaRespostaEm: opcoes.ultimaRespostaEm ?? 0,
    externo: null,
    manual: false,
    noAr: () => NO_AR,
    avisar: (aviso) => {
      avisos.push(aviso);
      eventos.push(`aviso ${aviso.chave.split(':')[1]}`);
    },
    aoVoltar: async () => {
      voltas.push(agora);
      eventos.push('aoVoltar');
      if (falhaDoAoVoltar) throw falhaDoAoVoltar;
    },
  };
  const vigia = new VigiaDoVmix({ windows, vmix, log: registrador });

  /**
   * Põe os relógios em `t`, roda o que estava agendado até ele e, se o vMix responde em `t`, a última resposta e a saída
   * externa também (a leitura do runtime).
   */
  function irPara(t: Instante): void {
    agora = t;
    windows.agora = t;
    vmix.agora = t;
    const vencidas = agendadas.filter((a) => a.t <= t);
    agendadas = agendadas.filter((a) => a.t > t);
    for (const a of vencidas) a.acao();
    if (vmix.responde(t)) {
      ctx.ultimaRespostaEm = t;
      ctx.externo = vmix.externo;
    }
  }

  /** Passos de 500 ms de `de` a `ate` (inclusive). */
  async function rodar(de: Instante, ate: Instante): Promise<void> {
    for (let t = de; t <= ate; t += 500) {
      irPara(t);
      await vigia.passo(t, ctx);
      const { situacao } = vigia.estado();
      const anterior = situacoes[situacoes.length - 1]?.[1] ?? 'ok';
      if (situacao !== anterior) situacoes.push([emSegundos(t), situacao]);
    }
  }

  return {
    windows,
    vmix,
    log,
    avisos,
    voltas,
    eventos,
    situacoes,
    ctx,
    vigia,
    irPara,
    rodar,
    textos: () => avisos.map((a) => a.texto),
    falharAoVoltar: (erro: Error) => {
      falhaDoAoVoltar = erro;
    },
    em: (t: Instante, acao: () => void) => {
      agendadas.push({ t, acao });
    },
  };
}

/**
 * O vMix que fechou ou travou estava com a saída externa ligada; o que volta (reaberto, ou aberto por alguém) abre com
 * ela desligada (spike S6), a partir de `t`, quando o vMix já não responde.
 */
function voltaSemSaida(c: ReturnType<typeof cenario>, t: Instante = seg(1)): void {
  c.em(t, () => {
    c.vmix.externo = false;
  });
}

/** O vMix já visto (PID aprendido aos −5 s) que fecha logo depois dos 0 s; o Windows deixa de mostrar o processo. */
function vmixQueFecha(depois: (t: Instante) => Olhar = () => comUsuario(null)) {
  const c = cenario();
  c.vmix.responde = (t) => t <= seg(0);
  c.windows.mostra = (t) => (t <= seg(0) ? comUsuario(P1) : depois(t));
  return c;
}

describe('VigiaDoVmix', () => {
  it('respondendo: aprende o PID com um olhar só, em muitos passos', async () => {
    const c = cenario();
    await c.rodar(seg(0), seg(120));

    expect(c.windows.olhares).toEqual([seg(0)]);
    expect(c.vmix.leituras).toEqual([]);
    expect(c.avisos).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
  });

  it('respondendo sem processo à vista: olha no máximo a cada 5 s', async () => {
    const c = cenario();
    c.windows.mostra = () => comUsuario(null);
    await c.rodar(seg(0), seg(12));

    expect(c.windows.olhares).toEqual([seg(0), seg(5), seg(10)]);
  });

  it('vMix já visto que fecha: aos 2 s dispara a tarefa uma vez e avisa "vMix fechou → reabrindo"', async () => {
    const c = vmixQueFecha();
    await c.rodar(seg(-5), seg(60));

    expect(c.windows.disparos).toEqual([seg(2)]);
    expect(c.avisos).toEqual([{ chave: `vmix:inicio:${seg(0)}`, tipo: 'vmixFora', texto: FECHOU, em: seg(2) }]);
    expect(c.vigia.estado()).toEqual({ situacao: 'reabrindo', desde: seg(0), tentativas: 1 });
  });

  it('aberto e mudo: não dispara aos 29,5 s, dispara aos 30 s e avisa "sem resposta há 30 s"', async () => {
    const c = cenario();
    c.vmix.responde = (t) => t <= seg(0);

    await c.rodar(seg(-5), seg(29.5));
    expect(c.windows.disparos).toEqual([]);
    expect(c.avisos).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'semResposta', desde: seg(0), tentativas: 0 });

    await c.rodar(seg(30), seg(40));
    expect(c.windows.disparos).toEqual([seg(30)]);
    expect(c.avisos).toEqual([
      {
        chave: `vmix:inicio:${seg(0)}`,
        tipo: 'vmixFora',
        texto: '10h48 — vMix sem resposta há 30 s → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
        em: seg(30),
      },
    ]);
  });

  it('mudo que responde aos 29 s com o mesmo PID: nenhuma tarefa e nenhum aviso', async () => {
    const c = cenario();
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(29);
    await c.rodar(seg(-5), seg(60));

    expect(c.windows.disparos).toEqual([]);
    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.voltas).toEqual([]);
    expect(c.avisos).toEqual([]);
    expect(c.situacoes).toEqual([
      [2, 'semResposta'],
      [29, 'ok'],
    ]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(29), tentativas: 0 });
  });

  it('responde aos trancos, uma vez a cada 20 s por 5 min: nenhuma tarefa e nenhum aviso', async () => {
    const c = cenario();
    c.vmix.responde = (t) => t <= seg(0) || (t <= seg(300) && (t - seg(0)) % 20_000 === 0);
    await c.rodar(seg(-5), seg(300));

    expect(c.windows.disparos).toEqual([]);
    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.voltas).toEqual([]);
    expect(c.avisos).toEqual([]);
    // Abriu e fechou uma falta a cada volta, sem nunca passar de semResposta.
    expect(c.situacoes).toHaveLength(30);
    expect(new Set(c.situacoes.map(([, s]) => s))).toEqual(new Set(['semResposta', 'ok']));
    expect(c.vigia.estado().situacao).toBe('ok');
  });

  it('em manual: nunca dispara; aviso "em manual, o playout não reabre" uma vez só', async () => {
    const c = cenario();
    c.ctx.manual = true;
    c.vmix.responde = (t) => t <= seg(0);
    // Mudo e, aos 100 s, fechado pelo operador.
    c.windows.mostra = (t) => comUsuario(t < seg(100) ? P1 : null);
    await c.rodar(seg(-5), seg(600));

    expect(c.windows.disparos).toEqual([]);
    expect(c.avisos).toEqual([
      {
        chave: `vmix:manual:${seg(0)}`,
        tipo: 'vmixManual',
        texto: '10h48 — vMix sem resposta desde 10h47; em manual, o playout não reabre o vMix',
        em: seg(30),
      },
    ]);
    expect(c.vigia.estado()).toEqual({ situacao: 'semResposta', desde: seg(0), tentativas: 0 });
  });

  it('em manual, mudo que volta com o mesmo PID depois do aviso: "vMix voltou a responder", sem SDI nem aoVoltar', async () => {
    const c = cenario();
    c.ctx.manual = true;
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(40);
    await c.rodar(seg(-5), seg(60));

    expect(c.textos()).toEqual([
      '10h48 — vMix sem resposta desde 10h47; em manual, o playout não reabre o vMix',
      `10h48 — vMix voltou a responder → no ar: ${NO_AR}`,
    ]);
    expect(c.avisos[1]).toMatchObject({ chave: `vmix:voltouAResponder:${seg(0)}`, tipo: 'vmixVoltou', em: seg(40) });
    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.voltas).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(40), tentativas: 0 });
  });

  it('sem usuário no console: esperandoLogin, nenhuma tarefa em 10 min, aviso de login aos 5 min e não aos 4:55', async () => {
    // A máquina acabou de ligar: o vigia nunca viu o vMix e o motor nasceu aos 0 s.
    const c = cenario({ ultimaRespostaEm: seg(0) });
    c.vmix.responde = () => false;
    c.windows.mostra = () => SEM_USUARIO;

    // Em esperandoLogin desde o olhar dos 2 s (a abertura da falta).
    await c.rodar(seg(0), seg(2 + 295));
    expect(c.avisos).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'esperandoLogin', desde: seg(0), tentativas: 0 });

    await c.rodar(seg(297.5), seg(301.5));
    expect(c.avisos).toEqual([]);

    await c.rodar(seg(302), seg(302));
    expect(c.avisos).toEqual([
      {
        chave: `vmix:login:${seg(0)}`,
        tipo: 'vmixSemLogin',
        texto:
          '10h52 — o usuário do vMix não entrou há 5 min: o login automático pode ter falhado; sem vMix, nada vai ao ar',
        em: seg(302),
      },
    ]);

    await c.rodar(seg(302.5), seg(600));
    expect(c.avisos).toHaveLength(1);
    expect(c.windows.disparos).toEqual([]);
    expect(c.situacoes).toEqual([[2, 'esperandoLogin']]);
  });

  it('sem usuário no console, um olhar que rejeita no meio da espera não a desmonta: nenhuma tarefa, e o aviso de login aos 5 min do começo', async () => {
    const c = cenario({ ultimaRespostaEm: seg(0) });
    c.vmix.responde = () => false;
    // Os olhares dos 102, 107 e 112 s rejeitam; os outros veem a máquina sem ninguém logado.
    const erro = new Error('não deu para olhar o vMix no Windows: código 1');
    c.windows.mostra = (t) => (t >= seg(100) && t < seg(115) ? erro : SEM_USUARIO);

    await c.rodar(seg(0), seg(301.5));
    expect(c.windows.disparos).toEqual([]);
    expect(c.avisos).toEqual([]);
    expect(c.situacoes).toEqual([[2, 'esperandoLogin']]);

    await c.rodar(seg(302), seg(400));
    expect(c.windows.disparos).toEqual([]);
    expect(c.textos()).toEqual([
      '10h52 — o usuário do vMix não entrou há 5 min: o login automático pode ter falhado; sem vMix, nada vai ao ar',
    ]);
    expect(c.avisos[0].em).toBe(seg(302));
    expect(c.situacoes).toEqual([[2, 'esperandoLogin']]);
  });

  it('nunca visto, usuário entrou e sem processo: abrindo até 60 s; dispara aos 60 s (causa naoAbriu)', async () => {
    const c = cenario({ ultimaRespostaEm: seg(0) });
    c.vmix.responde = () => false;
    // O usuário entra aos 20 s; o primeiro olhar que o vê é o dos 22 s (olhares aos 2, 7, 12, 17, 22 s).
    c.windows.mostra = (t) => (t < seg(20) ? SEM_USUARIO : comUsuario(null));

    await c.rodar(seg(0), seg(81.5));
    expect(c.windows.disparos).toEqual([]);
    expect(c.situacoes).toEqual([
      [2, 'esperandoLogin'],
      [22, 'abrindo'],
    ]);

    await c.rodar(seg(82), seg(90));
    expect(c.windows.disparos).toEqual([seg(22) + 60_000]);
    expect(c.avisos).toEqual([
      {
        chave: `vmix:inicio:${seg(0)}`,
        tipo: 'vmixFora',
        texto:
          '10h49 — o vMix não abriu depois do login → abrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
        em: seg(82),
      },
    ]);
  });

  it('processo aberto há 100 s e mudo: só dispara aos inicio + 120 s + 30 s', async () => {
    const c = cenario();
    const processo = { pid: 100, inicio: seg(-100) };
    c.windows.mostra = () => comUsuario(processo);
    c.vmix.responde = (t) => t <= seg(0);

    await c.rodar(seg(-5), seg(49.5));
    expect(c.windows.disparos).toEqual([]);
    expect(c.situacoes).toEqual([
      [2, 'abrindo'],
      [20, 'semResposta'],
    ]);

    await c.rodar(seg(50), seg(55));
    expect(c.windows.disparos).toEqual([processo.inicio + 120_000 + 30_000]);
    expect(c.textos()).toEqual([
      '10h48 — vMix sem resposta há 30 s → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
    ]);
  });

  it('reabertura: API aos 5 s com externo false → ligarSaidaExterna, externo true → aoVoltar e "vMix reaberto em 5 s, saída SDI religada → no ar: <noAr>"', async () => {
    // Disparo aos 2 s; o vMix novo responde 4,5 s depois com a saída desligada e a SDI liga no passo seguinte (5 s).
    const P2 = { pid: 200, inicio: seg(3) };
    const c = vmixQueFecha((t) => comUsuario(t < seg(3) ? null : P2));
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(6.5);
    voltaSemSaida(c);

    await c.rodar(seg(-5), seg(20));

    expect(c.windows.disparos).toEqual([seg(2)]);
    expect(c.vmix.pedidosDeSaida).toEqual([seg(6.5)]);
    expect(c.voltas).toEqual([seg(7)]);
    expect(c.avisos).toEqual([
      { chave: `vmix:inicio:${seg(0)}`, tipo: 'vmixFora', texto: FECHOU, em: seg(2) },
      {
        chave: `vmix:voltou:${seg(0)}`,
        tipo: 'vmixVoltou',
        texto: `10h47 — vMix reaberto em 5 s, saída SDI religada → no ar: ${NO_AR}`,
        em: seg(7),
      },
    ]);
    expect(c.eventos).toEqual(['aviso inicio', 'disparo', 'ligarSaida', 'aoVoltar', 'aviso voltou']);
    expect(c.situacoes).toEqual([
      [2, 'reabrindo'],
      [7, 'ok'],
    ]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(7), tentativas: 0 });

    // O PID novo foi aprendido no sucesso: com o vMix respondendo, nenhum olhar a mais.
    const olhares = c.windows.olhares.length;
    await c.rodar(seg(20.5), seg(60));
    expect(c.windows.olhares).toHaveLength(olhares);
  });

  it('SDI que não liga: dois pedidos (0 e 10 s), sucesso aos 20 s com "mas a saída SDI não religou: confira o vMix"', async () => {
    const c = vmixQueFecha((t) => comUsuario(t < seg(5) ? null : { pid: 200, inicio: seg(5) }));
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(10);
    voltaSemSaida(c);
    c.vmix.ligaDeVerdade = false;

    await c.rodar(seg(-5), seg(40));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(10), seg(20)]);
    expect(c.voltas).toEqual([seg(30)]);
    expect(c.avisos[c.avisos.length - 1]).toEqual({
      chave: `vmix:voltou:${seg(0)}`,
      tipo: 'vmixSemSdi',
      texto: `10h48 — vMix reaberto em 28 s, mas a saída SDI não religou: confira o vMix → no ar: ${NO_AR}`,
      em: seg(30),
    });
    expect(c.log.erro).toEqual([expect.stringContaining('saída SDI não religou')]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(30), tentativas: 0 });
  });

  it('API que não volta: segunda tentativa logo depois de 120 s; duas falhas → aviso naoReabriu uma vez; depois a cada 2 min, de disparo a disparo, sem aviso; volta → "(6 tentativas)"', async () => {
    const c = vmixQueFecha((t) => comUsuario(t < seg(605) ? null : { pid: 200, inicio: seg(605) }));
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(610);
    c.vmix.externo = true;

    await c.rodar(seg(-5), seg(121.5));
    expect(c.windows.disparos).toEqual([seg(2)]);
    expect(c.vigia.estado()).toEqual({ situacao: 'reabrindo', desde: seg(0), tentativas: 1 });

    await c.rodar(seg(122), seg(242));
    expect(c.windows.disparos).toEqual([seg(2), seg(122.5)]);
    expect(c.vigia.estado()).toEqual({ situacao: 'reabrindo', desde: seg(0), tentativas: 2 });
    expect(c.avisos).toHaveLength(1);

    // A segunda falha (a API não voltou em 120 s) avisa. A terceira conta 2 min do disparo da segunda, não da falha: sai
    // no passo seguinte ao fim da espera (R14), e não 2 min depois dele.
    await c.rodar(seg(242.5), seg(242.5));
    expect(c.windows.disparos).toEqual([seg(2), seg(122.5)]);
    expect(c.vigia.estado()).toEqual({ situacao: 'naoReabriu', desde: seg(0), tentativas: 2 });

    await c.rodar(seg(243), seg(243));
    expect(c.windows.disparos).toEqual([seg(2), seg(122.5), seg(243)]);
    expect(c.vigia.estado()).toEqual({ situacao: 'naoReabriu', desde: seg(0), tentativas: 3 });

    // E assim por diante: 120 s de espera da API e o disparo no passo seguinte (120,5 s de disparo a disparo).
    await c.rodar(seg(243.5), seg(620));
    expect(c.windows.disparos).toEqual([seg(2), seg(122.5), seg(243), seg(363.5), seg(484), seg(604.5)]);
    expect(c.avisos).toEqual([
      { chave: `vmix:inicio:${seg(0)}`, tipo: 'vmixFora', texto: FECHOU, em: seg(2) },
      {
        chave: `vmix:naoReabriu:${seg(0)}`,
        tipo: 'vmixNaoReabriu',
        texto:
          '10h51 — o vMix não reabriu depois de 2 tentativas (o vMix não respondeu em 120 s); continuo tentando a cada 2 min; sem vMix, nada vai ao ar',
        em: seg(242.5),
      },
      {
        chave: `vmix:voltou:${seg(0)}`,
        tipo: 'vmixVoltou',
        texto: `10h58 — vMix reaberto em 608 s (6 tentativas), saída SDI religada → no ar: ${NO_AR}`,
        em: seg(610),
      },
    ]);
    expect(c.voltas).toEqual([seg(610)]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(610), tentativas: 0 });
  });

  it('tarefa que não roda conta como tentativa falha, e o motivo aparece no aviso naoReabriu', async () => {
    const motivo = 'a tarefa PlayoutReabrirVmix não rodou: ERRO: O sistema não pode encontrar o arquivo especificado.';
    const c = vmixQueFecha();
    c.windows.falhaDoDisparo = new Error(motivo);

    await c.rodar(seg(-5), seg(250));

    // A tarefa que falha na hora: a terceira e a quarta, 120 s depois do disparo de cada uma (sem esperar a API).
    expect(c.windows.disparos).toEqual([seg(2), seg(2.5), seg(122.5), seg(242.5)]);
    expect(c.vmix.leituras).toEqual([]);
    expect(c.textos()).toEqual([
      FECHOU,
      `10h47 — o vMix não reabriu depois de 2 tentativas (${motivo}); continuo tentando a cada 2 min; sem vMix, nada vai ao ar`,
    ]);
    expect(c.vigia.estado()).toEqual({ situacao: 'naoReabriu', desde: seg(0), tentativas: 4 });
    expect(c.log.erro).toHaveLength(4);
    expect(c.log.erro.every((l) => l.includes(motivo))).toBe(true);
  });

  it('outro PID respondendo sem tentativa: religa a SDI, aoVoltar e "vMix reaberto fora do playout"', async () => {
    // Mudo desde os 0 s; alguém o reabre à mão e o vMix novo responde aos 4 s.
    const c = cenario();
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(4);
    voltaSemSaida(c);
    c.windows.mostra = (t) => comUsuario(t < seg(4) ? P1 : { pid: 200, inicio: seg(3) });

    await c.rodar(seg(-5), seg(10));

    expect(c.windows.disparos).toEqual([]);
    expect(c.vmix.pedidosDeSaida).toEqual([seg(4)]);
    expect(c.voltas).toEqual([seg(4.5)]);
    expect(c.avisos).toEqual([
      {
        chave: `vmix:reabertoFora:${seg(0)}`,
        tipo: 'vmixAbriu',
        texto: `10h47 — vMix reaberto fora do playout, saída SDI religada → no ar: ${NO_AR}`,
        em: seg(4.5),
      },
    ]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(4.5), tentativas: 0 });
  });

  it('queda de energia: sem usuário 40 s → usuário sem processo 10 s → processo novo mudo 20 s → responde: nenhuma tarefa, SDI religada e aoVoltar', async () => {
    // O serviço sobe antes do login: o vigia nunca viu o vMix, então o aviso é "vMix aberto" (não "fora do playout").
    const c = cenario({ ultimaRespostaEm: seg(0) });
    c.vmix.responde = (t) => t >= seg(70);
    c.vmix.externo = false;
    c.windows.mostra = (t) =>
      t < seg(40) ? SEM_USUARIO : comUsuario(t < seg(50) ? null : { pid: 300, inicio: seg(50) });

    await c.rodar(seg(0), seg(90));

    expect(c.windows.disparos).toEqual([]);
    expect(c.vmix.pedidosDeSaida).toEqual([seg(70)]);
    expect(c.voltas).toEqual([seg(70.5)]);
    expect(c.avisos).toEqual([
      {
        chave: `vmix:abriu:${seg(0)}`,
        tipo: 'vmixAbriu',
        texto: `10h49 — vMix aberto, saída SDI religada → no ar: ${NO_AR}`,
        em: seg(70.5),
      },
    ]);
    expect(c.situacoes).toEqual([
      [2, 'esperandoLogin'],
      [42, 'abrindo'],
      [70.5, 'ok'],
    ]);
  });

  it("travada logo depois de uma reabertura, mesmo PID e ainda abrindo: fecha a falta sem SDI, sem aoVoltar e sem 'reaberto fora'", async () => {
    // Reaberto pelo vigia (PID 200 aprendido no sucesso, aos 7 s, com o vMix respondendo); aos 20 s, com o processo de
    // 17 s (ainda carregando o preset), trava por 5 s e volta com o mesmo PID.
    const P2 = { pid: 200, inicio: seg(3) };
    const c = vmixQueFecha((t) => comUsuario(t < seg(3) ? null : P2));
    c.vmix.responde = (t) => t <= seg(0) || (t >= seg(6.5) && t <= seg(20)) || t >= seg(25);
    voltaSemSaida(c);

    await c.rodar(seg(-5), seg(40));

    expect(c.situacoes).toEqual([
      [2, 'reabrindo'],
      [7, 'ok'],
      [22, 'abrindo'],
      [25, 'ok'],
    ]);
    expect(c.windows.disparos).toEqual([seg(2)]);
    expect(c.vmix.pedidosDeSaida).toEqual([seg(6.5)]);
    expect(c.vmix.leituras.filter((t) => t > seg(7))).toEqual([]);
    expect(c.voltas).toEqual([seg(7)]);
    expect(c.textos()).toEqual([FECHOU, `10h47 — vMix reaberto em 5 s, saída SDI religada → no ar: ${NO_AR}`]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(25), tentativas: 0 });
  });

  it('vMix reaberto entre grades: depois de fimDaGrade, a grade seguinte reaprende o PID respondendo; uma travada curta com esse PID não religa a SDI nem chama aoVoltar', async () => {
    const c = cenario();
    await c.rodar(seg(-5), seg(10));
    expect(c.windows.olhares).toEqual([seg(-5)]);
    c.vigia.fimDaGrade();

    // Entre as grades (ninguém vigia) o vMix foi reaberto: outro processo, já aberto há 30 min quando a grade começa.
    const P3 = { pid: 300, inicio: seg(1800) };
    c.windows.mostra = () => comUsuario(P3);
    c.vmix.responde = (t) => (t >= seg(3600) && t <= seg(3620)) || t >= seg(3625);
    c.ctx.ultimaRespostaEm = seg(3600);

    await c.rodar(seg(3600), seg(3640));

    // O PID foi reaprendido no primeiro passo, com o vMix respondendo; a travada (3620–3625 s) volta com ele.
    expect(c.windows.olhares).toEqual([seg(-5), seg(3600), seg(3622), seg(3625)]);
    expect(c.situacoes).toEqual([
      [3622, 'semResposta'],
      [3625, 'ok'],
    ]);
    expect(c.vmix.leituras).toEqual([]);
    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.voltas).toEqual([]);
    expect(c.avisos).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(3625), tentativas: 0 });
  });

  it('serviço que sobe no meio da grade com a primeira leitura lenta (processo antigo, PID ainda não conhecido): volta sem SDI, sem aoVoltar e sem aviso', async () => {
    // O motor nasceu aos 0 s e a primeira leitura do runtime só dá certo aos 5 s; o primeiro passo do vigia já encontra
    // 2 s de silêncio, então o PID não foi aprendido antes da falta.
    const c = cenario({ ultimaRespostaEm: seg(0) });
    c.vmix.responde = (t) => t >= seg(5);
    c.windows.mostra = () => comUsuario(P1);

    await c.rodar(seg(2), seg(20));

    expect(c.windows.olhares[0]).toBe(seg(2));
    expect(c.windows.disparos).toEqual([]);
    expect(c.vmix.leituras).toEqual([]);
    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.voltas).toEqual([]);
    expect(c.avisos).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(5), tentativas: 0 });

    // O PID ficou conhecido na volta: o vMix que cai e volta com outro processo é "reaberto fora do playout".
    c.vmix.responde = (t) => t <= seg(20) || t >= seg(30);
    c.vmix.externo = true;
    c.windows.mostra = (t) => comUsuario(t < seg(30) ? P1 : { pid: 200, inicio: seg(-3000) });
    await c.rodar(seg(20.5), seg(31));
    expect(c.textos()).toEqual([`10h48 — vMix reaberto fora do playout, saída SDI religada → no ar: ${NO_AR}`]);
  });

  it('manual durante a reabertura: o vMix volta, a SDI é religada, sem aoVoltar', async () => {
    const c = vmixQueFecha((t) => comUsuario(t < seg(3) ? null : { pid: 200, inicio: seg(3) }));
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(8);
    voltaSemSaida(c);

    await c.rodar(seg(-5), seg(3.5));
    expect(c.windows.disparos).toEqual([seg(2)]);

    c.ctx.manual = true;
    await c.rodar(seg(4), seg(20));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(8)]);
    expect(c.voltas).toEqual([]);
    expect(c.textos()).toEqual([FECHOU, `10h47 — vMix reaberto em 7 s, saída SDI religada → no ar: ${NO_AR}`]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(8.5), tentativas: 0 });
  });

  it('fimDaGrade no meio da falta: ok e 0 tentativas; na grade seguinte, sem processo, dispara aos 2 s (já visto)', async () => {
    const c = vmixQueFecha();
    await c.rodar(seg(-5), seg(10));
    expect(c.vigia.estado()).toEqual({ situacao: 'reabrindo', desde: seg(0), tentativas: 1 });

    c.vigia.fimDaGrade();
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(10), tentativas: 0 });

    // A grade seguinte: o motor nasce 1 h depois e o vMix continua fechado.
    c.ctx.ultimaRespostaEm = seg(3600);
    const leiturasAntes = c.vmix.leituras.length;
    await c.rodar(seg(3600), seg(3610));

    // A espera da API da grade anterior foi esquecida: nenhuma leitura antes do novo disparo.
    expect(c.vmix.leituras.slice(leiturasAntes).every((t) => t > seg(3602))).toBe(true);
    expect(c.windows.disparos).toEqual([seg(2), seg(3602)]);
    expect(c.avisos.slice(1)).toEqual([
      {
        chave: `vmix:inicio:${seg(3600)}`,
        tipo: 'vmixFora',
        texto: '11h47 — vMix fechou → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
        em: seg(3602),
      },
    ]);
    expect(c.vigia.estado()).toEqual({ situacao: 'reabrindo', desde: seg(3600), tentativas: 1 });
  });

  it('fimDaGrade com um olhar em andamento: depois do fim da grade o passo não dispara a tarefa nem avisa', async () => {
    const c = vmixQueFecha();
    await c.rodar(seg(-5), seg(1.5));

    // A abertura da falta (2 s): o olhar fica pendente, e a grade acaba antes dele responder "sem processo".
    const retido = adiado();
    c.windows.segurarOlhar = retido;
    c.irPara(seg(2));
    const emAndamento = c.vigia.passo(seg(2), c.ctx);
    c.vigia.fimDaGrade();
    retido.resolver();
    await emAndamento;

    expect(c.windows.olhares).toEqual([seg(-5), seg(2)]);
    expect(c.windows.disparos).toEqual([]);
    expect(c.avisos).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(2), tentativas: 0 });
  });

  it('fimDaGrade com um disparo em andamento: a grade seguinte não continua a espera da API da anterior', async () => {
    const c = vmixQueFecha();
    await c.rodar(seg(-5), seg(1.5));

    const retido = adiado();
    c.windows.segurarDisparo = retido;
    c.irPara(seg(2));
    const emAndamento = c.vigia.passo(seg(2), c.ctx);
    await new Promise((resolve) => setImmediate(resolve));
    expect(c.windows.disparos).toEqual([seg(2)]);

    c.vigia.fimDaGrade();
    retido.resolver();
    await emAndamento;
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(2), tentativas: 0 });

    // A grade seguinte: o vMix responde dos 100 aos 110 s e fica mudo (aberto). Nada de ler a API antes da hora.
    c.vmix.responde = (t) => t >= seg(100) && t <= seg(110);
    c.windows.mostra = () => comUsuario(P1);
    c.ctx.ultimaRespostaEm = seg(100);
    await c.rodar(seg(100), seg(139.5));
    expect(c.vmix.leituras).toEqual([]);
    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.voltas).toEqual([]);
    expect(c.textos()).toEqual([FECHOU]);
    expect(c.vigia.estado()).toEqual({ situacao: 'semResposta', desde: seg(110), tentativas: 0 });

    await c.rodar(seg(140), seg(140));
    expect(c.windows.disparos).toEqual([seg(2), seg(140)]);
  });

  it('vMix travado que a tarefa reabre e continua mudo: a segunda tentativa sai logo depois dos 120 s, mesmo com o processo novo "carregando"', async () => {
    const c = cenario();
    c.vmix.responde = (t) => t <= seg(0);
    // A tarefa fecha o travado e abre outro aos 33 s, que também não responde.
    c.windows.mostra = (t) => comUsuario(t < seg(33) ? P1 : { pid: 200, inicio: seg(33) });

    await c.rodar(seg(-5), seg(151));

    expect(c.windows.disparos).toEqual([seg(30), seg(150.5)]);
    expect(c.vigia.estado()).toEqual({ situacao: 'reabrindo', desde: seg(0), tentativas: 2 });
  });

  it('resposta que um passo lento perdeu: a falta fecha e a seguinte começa na resposta nova', async () => {
    const c = cenario();
    c.vmix.responde = (t) => t <= seg(0) || t === seg(18);
    await c.rodar(seg(-5), seg(16.5));
    expect(c.vigia.estado()).toEqual({ situacao: 'semResposta', desde: seg(0), tentativas: 0 });

    // O olhar dos 17 s demora 3 s; nesse meio-tempo o vMix responde uma vez (aos 18 s) e cala de novo.
    const retido = adiado();
    c.windows.segurarOlhar = retido;
    c.irPara(seg(17));
    const lento = c.vigia.passo(seg(17), c.ctx);
    for (let t = seg(17.5); t <= seg(20); t += 500) {
      c.irPara(t);
      await c.vigia.passo(t, c.ctx);
    }
    retido.resolver();
    await lento;

    await c.rodar(seg(20.5), seg(47.5));
    expect(c.vigia.estado()).toEqual({ situacao: 'semResposta', desde: seg(18), tentativas: 0 });
    expect(c.windows.disparos).toEqual([]);

    await c.rodar(seg(48), seg(48));
    expect(c.windows.disparos).toEqual([seg(48)]);
    expect(c.avisos.map((a) => a.chave)).toEqual([`vmix:inicio:${seg(18)}`]);
  });

  it('olhar que rejeita: log uma vez por falta, e só a regra dos 30 s reabre', async () => {
    const erro = new Error('não deu para olhar o vMix no Windows: código 1');
    const c = cenario();
    c.vmix.responde = (t) => t <= seg(0) || (t >= seg(45) && t <= seg(60));
    c.vmix.externo = true;
    c.windows.mostra = (t) => (t <= seg(-5) ? comUsuario(P1) : erro);
    const errosDoOlhar = () => c.log.erro.filter((l) => l.includes('código 1'));

    await c.rodar(seg(-5), seg(29.5));
    expect(c.windows.disparos).toEqual([]);
    expect(c.vigia.estado().situacao).toBe('semResposta');

    await c.rodar(seg(30), seg(44.5));
    expect(c.windows.disparos).toEqual([seg(30)]);
    expect(c.textos()).toEqual([
      '10h48 — vMix sem resposta há 30 s → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
    ]);
    expect(errosDoOlhar()).toHaveLength(1);

    // Volta aos 45 s (o olhar do sucesso também falha: PID desconhecido) e cala de novo depois dos 60 s.
    await c.rodar(seg(45), seg(95));
    expect(c.voltas).toEqual([seg(45)]);
    expect(c.windows.disparos).toEqual([seg(30), seg(90)]);
    expect(errosDoOlhar()).toHaveLength(2);
  });

  it('passo não reentrante: um segundo passo durante um olhar() pendente não chama nada', async () => {
    const c = cenario({ ultimaRespostaEm: seg(0) });
    c.vmix.responde = () => false;
    const retido = adiado();
    c.windows.segurarOlhar = retido;

    // Falta aberta aos 2 s: o olhar da abertura fica pendente.
    c.irPara(seg(2));
    const primeiro = c.vigia.passo(seg(2), c.ctx);
    for (const t of [seg(2.5), seg(40), seg(400)]) {
      c.irPara(t);
      await c.vigia.passo(t, c.ctx);
    }
    expect(c.windows.olhares).toEqual([seg(2)]);
    expect(c.windows.disparos).toEqual([]);
    expect(c.vmix.leituras).toEqual([]);
    expect(c.avisos).toEqual([]);

    retido.resolver();
    await primeiro;
    expect(c.windows.olhares).toEqual([seg(2)]);
  });

  it('aoVoltar que rejeita não derruba o passo (log) e a situação volta a ok', async () => {
    const c = vmixQueFecha((t) => comUsuario(t < seg(3) ? null : { pid: 200, inicio: seg(3) }));
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(6.5);
    c.vmix.externo = true;
    c.falharAoVoltar(new Error('motor sumiu'));

    await expect(c.rodar(seg(-5), seg(10))).resolves.toBeUndefined();

    expect(c.voltas).toEqual([seg(6.5)]);
    expect(c.log.erro).toEqual([expect.stringContaining('motor sumiu')]);
    expect(c.textos()).toEqual([FECHOU, `10h47 — vMix reaberto em 5 s, saída SDI religada → no ar: ${NO_AR}`]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(6.5), tentativas: 0 });
  });

  it('nunca rejeita: avisar e noAr que lançam vão ao log', async () => {
    const c = vmixQueFecha((t) => comUsuario(t < seg(3) ? null : { pid: 200, inicio: seg(3) }));
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(6.5);
    c.vmix.externo = true;
    c.ctx.avisar = () => {
      throw new Error('registro caiu');
    };
    c.ctx.noAr = () => {
      throw new Error('linha do tempo sem segmento');
    };

    await expect(c.rodar(seg(-5), seg(10))).resolves.toBeUndefined();

    expect(c.windows.disparos).toEqual([seg(2)]);
    expect(c.voltas).toEqual([seg(6.5)]);
    expect(c.log.erro).toEqual([
      expect.stringContaining('registro caiu'),
      expect.stringContaining('linha do tempo sem segmento'),
      expect.stringContaining('registro caiu'),
    ]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: seg(6.5), tentativas: 0 });
  });
});

describe('VigiaDoVmix — a saída externa de um vMix que já responde (R13)', () => {
  /** O vMix que a tarefa de logon abriu depois de um reboot de madrugada, fora da grade. */
  const DO_REBOOT = { pid: 400, inicio: seg(-5 * 3600) };
  const LIGUEI = '10h47 — a saída externa (SDI) do vMix estava desligada; liguei';

  /** O vMix respondendo desde o primeiro passo da grade, com a saída externa desligada. */
  function semSaidaNoComeco(processo: Olhar['processo'] = DO_REBOOT) {
    const c = cenario();
    c.windows.mostra = () => comUsuario(processo);
    c.vmix.externo = false;
    return c;
  }

  it('reboot fora da grade: o vMix já responde na primeira leitura com a saída desligada → liga uma vez, confere e avisa, sem falta, sem mudar a situação e sem mexer no ar', async () => {
    const c = semSaidaNoComeco();
    await c.rodar(seg(0), seg(120));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(0)]);
    // A conferência é a da volta: lê o vMix no passo seguinte ao pedido, e para quando vê a saída ligada.
    expect(c.vmix.leituras).toEqual([seg(0.5)]);
    expect(c.avisos).toEqual([
      { chave: `vmix:saidaExterna:${seg(0)}`, tipo: 'vmixSdiLigada', texto: LIGUEI, em: seg(0.5) },
    ]);
    expect(c.eventos).toEqual(['ligarSaida', 'aviso saidaExterna']);
    expect(c.situacoes).toEqual([]);
    expect(c.windows.disparos).toEqual([]);
    expect(c.voltas).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
  });

  it('com a saída já ligada: nenhum pedido, nenhuma leitura e nenhum aviso', async () => {
    const c = semSaidaNoComeco();
    c.vmix.externo = true;
    await c.rodar(seg(0), seg(120));

    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.vmix.leituras).toEqual([]);
    expect(c.avisos).toEqual([]);
  });

  it('em manual: não liga; quando o operador retoma, o vigia liga (o processo ainda não tinha sido conferido)', async () => {
    const c = semSaidaNoComeco();
    c.ctx.manual = true;
    await c.rodar(seg(0), seg(120));
    expect(c.vmix.pedidosDeSaida).toEqual([]);
    expect(c.vmix.leituras).toEqual([]);
    expect(c.avisos).toEqual([]);

    c.ctx.manual = false;
    await c.rodar(seg(120.5), seg(130));
    expect(c.vmix.pedidosDeSaida).toEqual([seg(120.5)]);
    expect(c.textos()).toEqual(['10h49 — a saída externa (SDI) do vMix estava desligada; liguei']);
  });

  it('o operador desliga de novo no mesmo processo: o vigia não briga, nem na grade seguinte com o mesmo vMix', async () => {
    const c = semSaidaNoComeco();
    await c.rodar(seg(0), seg(10));
    expect(c.vmix.pedidosDeSaida).toEqual([seg(0)]);

    c.em(seg(30), () => {
      c.vmix.externo = false;
    });
    await c.rodar(seg(10.5), seg(300));
    c.vigia.fimDaGrade();
    c.ctx.ultimaRespostaEm = seg(3600);
    await c.rodar(seg(3600), seg(3700));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(0)]);
    expect(c.vmix.leituras).toEqual([seg(0.5)]);
    expect(c.textos()).toEqual([LIGUEI]);
  });

  it('processo novo com a saída desligada (reboot entre duas grades): liga de novo, com outro aviso', async () => {
    const c = semSaidaNoComeco();
    await c.rodar(seg(0), seg(10));
    c.vigia.fimDaGrade();

    // Entre as grades, outro reboot: o vMix da grade seguinte é outro processo, de novo sem a saída.
    c.windows.mostra = () => comUsuario({ pid: 500, inicio: seg(1800) });
    c.vmix.externo = false;
    c.ctx.ultimaRespostaEm = seg(3600);
    await c.rodar(seg(3600), seg(3610));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(0), seg(3600)]);
    expect(c.avisos).toEqual([
      { chave: `vmix:saidaExterna:${seg(0)}`, tipo: 'vmixSdiLigada', texto: LIGUEI, em: seg(0.5) },
      {
        chave: `vmix:saidaExterna:${seg(3600)}`,
        tipo: 'vmixSdiLigada',
        texto: '11h47 — a saída externa (SDI) do vMix estava desligada; liguei',
        em: seg(3600.5),
      },
    ]);
  });

  it('a saída que não liga: dois pedidos (0 e 10 s), aos 20 s o aviso de que não ligou, e nada mais para este vMix', async () => {
    const c = semSaidaNoComeco();
    c.vmix.ligaDeVerdade = false;
    await c.rodar(seg(0), seg(600));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(0), seg(10)]);
    expect(c.avisos).toEqual([
      {
        chave: `vmix:saidaExterna:${seg(0)}`,
        tipo: 'vmixSemSdi',
        texto: '10h48 — a saída externa (SDI) do vMix está desligada e não consegui ligar; ligue no vMix',
        em: seg(20),
      },
    ]);
    // Conferiu a cada passo até desistir, e depois não leu mais.
    expect(c.vmix.leituras[0]).toBe(seg(0.5));
    expect(c.vmix.leituras[c.vmix.leituras.length - 1]).toBe(seg(20));
    expect(c.vmix.leituras).toHaveLength(40);
    expect(c.log.erro).toEqual([expect.stringContaining('não ligou')]);
    expect(c.situacoes).toEqual([]);
    expect(c.windows.disparos).toEqual([]);
    expect(c.vigia.estado()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
  });

  it('fimDaGrade com o pedido da saída em andamento: a grade seguinte, com o mesmo vMix, confere de novo', async () => {
    const c = semSaidaNoComeco();
    // O pedido não pega, e a grade acaba antes de ele responder: ninguém conferiu se a saída ligou.
    c.vmix.ligaDeVerdade = false;
    const retido = adiado();
    c.vmix.segurarSaida = retido;
    c.irPara(seg(0));
    const emAndamento = c.vigia.passo(seg(0), c.ctx);
    await new Promise((resolve) => setImmediate(resolve));
    expect(c.vmix.pedidosDeSaida).toEqual([seg(0)]);

    c.vigia.fimDaGrade();
    retido.resolver();
    await emAndamento;
    expect(c.avisos).toEqual([]);

    // A grade seguinte, com o mesmo processo do vMix e a saída ainda desligada: pede de novo e confere.
    c.vmix.ligaDeVerdade = true;
    c.ctx.ultimaRespostaEm = seg(3600);
    await c.rodar(seg(3600), seg(3610));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(0), seg(3600)]);
    expect(c.textos()).toEqual(['11h47 — a saída externa (SDI) do vMix estava desligada; liguei']);
  });

  it('sem olhar (o Windows não responde): uma vez por grade', async () => {
    const c = semSaidaNoComeco();
    c.windows.mostra = () => new Error('não deu para olhar o vMix no Windows: código 1');
    await c.rodar(seg(0), seg(60));
    expect(c.vmix.pedidosDeSaida).toEqual([seg(0)]);

    // Desligada de novo na mesma grade: não briga; na grade seguinte, sem saber o processo, confere de novo.
    c.vmix.externo = false;
    await c.rodar(seg(60.5), seg(120));
    c.vigia.fimDaGrade();
    c.ctx.ultimaRespostaEm = seg(3600);
    await c.rodar(seg(3600), seg(3610));

    expect(c.vmix.pedidosDeSaida).toEqual([seg(0), seg(3600)]);
    expect(c.textos()).toHaveLength(2);
  });
});

describe('VigiaDoVmix — o tipo de cada aviso (para a central)', () => {
  type Cenario = ReturnType<typeof cenario>;
  /** O cenário montado e os instantes entre os quais o vigia roda. */
  interface Montado {
    c: Cenario;
    de: Instante;
    ate: Instante;
  }

  /** O vMix já visto que fecha e a tarefa reabre, com a saída externa desligada na volta (a SDI liga, ou não). */
  function reabertoPelaTarefa(sdiLiga: boolean): Montado {
    const c = vmixQueFecha((t) => comUsuario(t < seg(5) ? null : { pid: 200, inicio: seg(5) }));
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(10);
    voltaSemSaida(c);
    c.vmix.ligaDeVerdade = sdiLiga;
    return { c, de: seg(-5), ate: seg(60) };
  }

  /** O vMix mudo que alguém reabre à mão (outro PID). Em manual e depois dos 30 s, o aviso `manual` já saiu na volta. */
  function reabertoPorFora(sdiLiga: boolean, comAvisoAntes: boolean): Montado {
    const c = cenario();
    c.ctx.manual = comAvisoAntes;
    const volta = comAvisoAntes ? 40 : 4;
    c.vmix.responde = (t) => t <= seg(0) || t >= seg(volta);
    voltaSemSaida(c);
    c.vmix.ligaDeVerdade = sdiLiga;
    c.windows.mostra = (t) => comUsuario(t < seg(volta) ? P1 : { pid: 200, inicio: seg(volta - 1) });
    return { c, de: seg(-5), ate: seg(120) };
  }

  /** O serviço que sobe antes do login e nunca viu o vMix: ele abre sozinho, com a saída desligada. */
  function abertoPelaPrimeiraVez(sdiLiga: boolean, comAvisoAntes: boolean): Montado {
    const c = cenario({ ultimaRespostaEm: seg(0) });
    // Com aviso antes: o usuário só entra depois dos 5 min (aviso `login`).
    const login = comAvisoAntes ? 350 : 40;
    c.vmix.responde = (t) => t >= seg(login + 30);
    c.vmix.externo = false;
    c.vmix.ligaDeVerdade = sdiLiga;
    c.windows.mostra = (t) =>
      t < seg(login) ? SEM_USUARIO : comUsuario(t < seg(login + 10) ? null : { pid: 300, inicio: seg(login + 10) });
    return { c, de: seg(0), ate: seg(login + 120) };
  }

  /** O vMix que já responde na primeira leitura com a saída desligada (reboot fora da grade). */
  function saidaDesligadaNoComeco(sdiLiga: boolean): Montado {
    const c = cenario();
    c.windows.mostra = () => comUsuario({ pid: 400, inicio: seg(-5 * 3600) });
    c.vmix.externo = false;
    c.vmix.ligaDeVerdade = sdiLiga;
    return { c, de: seg(0), ate: seg(60) };
  }

  // [o aviso do vigia (o `TipoDeAviso` interno, o da chave), o tipo que vai para a central, o cenário]
  const casos: Array<[string, TipoAviso, () => Montado]> = [
    ['inicio', 'vmixFora', () => ({ c: vmixQueFecha(), de: seg(-5), ate: seg(60) })],
    ['naoReabriu', 'vmixNaoReabriu', () => ({ c: vmixQueFecha(), de: seg(-5), ate: seg(250) })],
    [
      'login',
      'vmixSemLogin',
      () => {
        const c = cenario({ ultimaRespostaEm: seg(0) });
        c.vmix.responde = () => false;
        c.windows.mostra = () => SEM_USUARIO;
        return { c, de: seg(0), ate: seg(302) };
      },
    ],
    [
      'manual',
      'vmixManual',
      () => {
        const c = cenario();
        c.ctx.manual = true;
        c.vmix.responde = (t) => t <= seg(0);
        return { c, de: seg(-5), ate: seg(60) };
      },
    ],
    [
      'voltouAResponder',
      'vmixVoltou',
      () => {
        const c = cenario();
        c.ctx.manual = true;
        c.vmix.responde = (t) => t <= seg(0) || t >= seg(40);
        return { c, de: seg(-5), ate: seg(60) };
      },
    ],
    ['voltou, SDI religada', 'vmixVoltou', () => reabertoPelaTarefa(true)],
    ['reabertoFora, SDI religada, a falta já mandou aviso', 'vmixVoltou', () => reabertoPorFora(true, true)],
    ['abriu, SDI religada, a falta já mandou aviso', 'vmixVoltou', () => abertoPelaPrimeiraVez(true, true)],
    ['reabertoFora, SDI religada, nenhum aviso antes', 'vmixAbriu', () => reabertoPorFora(true, false)],
    ['abriu, SDI religada, nenhum aviso antes', 'vmixAbriu', () => abertoPelaPrimeiraVez(true, false)],
    ['voltou, SDI não religou', 'vmixSemSdi', () => reabertoPelaTarefa(false)],
    ['reabertoFora, SDI não religou', 'vmixSemSdi', () => reabertoPorFora(false, false)],
    ['abriu, SDI não religou', 'vmixSemSdi', () => abertoPelaPrimeiraVez(false, false)],
    ['saidaExterna, ligou', 'vmixSdiLigada', () => saidaDesligadaNoComeco(true)],
    ['saidaExterna, não ligou', 'vmixSemSdi', () => saidaDesligadaNoComeco(false)],
  ];

  it.each(casos)('%s → tipo %s', async (descricao, esperado, montar) => {
    const { c, de, ate } = montar();
    await c.rodar(de, ate);
    const interno = descricao.split(',')[0];
    const aviso = c.avisos.find((a) => a.chave.startsWith(`vmix:${interno}:`));
    expect(aviso).toBeDefined();
    expect(aviso?.tipo).toBe(esperado);
    // A chave de hoje não muda: `vmix:<tipo interno>:<desde>`.
    expect(aviso?.chave).toMatch(new RegExp(`^vmix:${interno}:\\d+$`));
    expect(aviso).not.toHaveProperty('item');
  });
});
