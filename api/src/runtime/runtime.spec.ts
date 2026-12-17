import { registradorMudo } from '../adaptadores/registrador';
import { CentralFalsa } from '../adaptadores/testes/central-falsa';
import { AoMudarSinal } from '../adaptadores/vmix/detector-de-sinal';
import { EstadoVmix, LeituraDoVideo } from '../adaptadores/vmix/estado-vmix';
import { OlharDoWindows } from '../adaptadores/windows/windows-do-vmix';
import { Aviso, EdicaoRecusada, Fato, GradeDoDia, Instante } from '../motor';
import { grade, gravado, live, programaG, rede, reserva, sinal } from '../motor/testes/fabricas';
import { AvisosFalsos, GcFalso, VmixFalso, esvaziar, terminou } from '../motor/testes/portas-falsas';
import { h, hms } from '../motor/testes/tempo';
import { chaveDoTrecho, DependenciasRuntime, Runtime } from './runtime';
import { ContextoDoVigia, EstadoDoVigia, OLHAR_APOS_MS, VigiaDoVmix } from './vigia-do-vmix';

// Jest falha o teste em qualquer rejeição sem dono: todos os testes daqui também conferem que ciclo, leitura,
// vigia e varredura nunca deixam uma escapar.

interface Adiado<T> {
  promessa: Promise<T>;
  resolver(valor: T): void;
  rejeitar(erro: unknown): void;
}

function adiado<T = void>(): Adiado<T> {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

const dormir = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function estadoVmix(): EstadoVmix {
  return { versao: '29.0.0.0', edicao: '4K', inputs: [], ativo: 1, externo: true, gravando: false };
}

/** O `vmix` do runtime (leitura do estado e varredura de órfãos); a varredura entra nas chamadas da porta do motor. */
class LeitorVmixFalso {
  leituras = 0;
  varreduras = 0;
  varredurasEmAndamento = 0;
  maximoDeVarredurasJuntas = 0;
  estadoAtual = estadoVmix();
  falhaLeitura: Error | null = null;
  falhaVarredura: Error | null = null;
  esquecimentos = 0;
  /** O que `videoDaContingencia` devolve, e os `lido` com que foi chamado. */
  leituraDoVideo: LeituraDoVideo = { tipo: 'foraDoPrograma' };
  readonly lidosDoVideo: Instante[] = [];
  segurarLeituras = false;
  segurarVarreduras = false;
  segurarEsquecimentos = false;
  readonly leiturasRetidas: Array<Adiado<void>> = [];
  readonly varredurasRetidas: Array<Adiado<string[]>> = [];
  readonly esquecimentosRetidos: Array<Adiado<void>> = [];

  constructor(private readonly porta: VmixFalso) {}

  async esquecerInputs(): Promise<void> {
    if (this.segurarEsquecimentos) {
      const retido = adiado();
      this.esquecimentosRetidos.push(retido);
      await retido.promessa;
    }
    this.esquecimentos++;
  }

  async estado(): Promise<EstadoVmix> {
    this.leituras++;
    if (this.segurarLeituras) {
      const retida = adiado();
      this.leiturasRetidas.push(retida);
      await retida.promessa;
    }
    if (this.falhaLeitura) throw this.falhaLeitura;
    return this.estadoAtual;
  }

  videoDaContingencia(_estado: EstadoVmix, lido: Instante): LeituraDoVideo {
    this.lidosDoVideo.push(lido);
    return this.leituraDoVideo;
  }

  async removerOrfaos(): Promise<string[]> {
    this.varreduras++;
    this.porta.chamadas.push(`${hms(this.porta.agora)} removerOrfaos`);
    this.varredurasEmAndamento++;
    this.maximoDeVarredurasJuntas = Math.max(this.maximoDeVarredurasJuntas, this.varredurasEmAndamento);
    try {
      if (this.segurarVarreduras) {
        const retida = adiado<string[]>();
        this.varredurasRetidas.push(retida);
        return await retida.promessa;
      }
      if (this.falhaVarredura) throw this.falhaVarredura;
      return [];
    } finally {
      this.varredurasEmAndamento--;
    }
  }
}

/** Detector controlado pelo teste: `decidir` entrega a decisão ao motor (como o real) e conta para o `pronto`. */
class DetectorFalso {
  readonly observacoes: Array<{ estado: EstadoVmix; agora: Instante }> = [];
  readonly retidas: Array<Adiado<void>> = [];
  segurar = false;
  falha: Error | null = null;
  private readonly decididos = new Set<string>();

  constructor(
    readonly inputs: readonly string[],
    private readonly aoMudar: AoMudarSinal,
  ) {}

  get pronto(): boolean {
    return this.inputs.every((input) => this.decididos.has(input));
  }

  decidir(input: string, presente: boolean, em: Instante): void {
    this.aoMudar(input, presente, em);
    this.decididos.add(input);
  }

  async observar(estado: EstadoVmix, agora: Instante): Promise<void> {
    this.observacoes.push({ estado, agora });
    if (this.segurar) {
      const retida = adiado();
      this.retidas.push(retida);
      await retida.promessa;
    }
    if (this.falha) throw this.falha;
  }
}

/** O vigia de mentira: guarda cada passo (o instante, o contexto e o manual de então) e devolve o estado que o teste mandar. */
class VigiaFalso {
  readonly passos: Array<{ agora: Instante; ctx: ContextoDoVigia; manual: boolean }> = [];
  fins = 0;
  situacao: EstadoDoVigia = { situacao: 'ok', desde: 0, tentativas: 0 };
  falha: Error | null = null;

  async passo(agora: Instante, ctx: ContextoDoVigia): Promise<void> {
    this.passos.push({ agora, ctx, manual: ctx.manual });
    if (this.falha) throw this.falha;
  }

  estado(): EstadoDoVigia {
    return this.situacao;
  }

  fimDaGrade(): void {
    this.fins++;
  }

  get ultimo(): { agora: Instante; ctx: ContextoDoVigia; manual: boolean } {
    return this.passos[this.passos.length - 1];
  }
}

class FonteFalsa {
  chamadas = 0;
  falha: Error | null = null;

  constructor(public grade: GradeDoDia | null) {}

  gradeEm(): GradeDoDia | null {
    this.chamadas++;
    if (this.falha) throw this.falha;
    return this.grade;
  }
}

/**
 * Runtime com tudo falso; `ciclo(t)` acerta o relógio das portas antes (as chamadas saem com a hora). O relógio do
 * runtime (`relogio`) é, sem `extras.relogio`, o instante do último `ler(t)`: a leitura do vMix responde na hora.
 */
function montar(g: GradeDoDia | null = null, extras: Partial<DependenciasRuntime> = {}) {
  const vmix = new VmixFalso();
  const gc = new GcFalso();
  const avisos = new AvisosFalsos();
  const leitor = new LeitorVmixFalso(vmix);
  const fonte = new FonteFalsa(g);
  const central = new CentralFalsa();
  const detectores: DetectorFalso[] = [];
  const linhas: string[] = [];
  let ultimaLeitura: Instante = 0;
  const runtime = new Runtime({
    fonte,
    portas: { vmix, gc, avisos },
    vmix: leitor,
    criarDetector: (inputs, aoMudar) => {
      const detector = new DetectorFalso(inputs, aoMudar);
      detectores.push(detector);
      return detector;
    },
    central,
    log: { info: (msg) => linhas.push(`info: ${msg}`), erro: (msg) => linhas.push(`erro: ${msg}`) },
    relogio: () => ultimaLeitura,
    ...extras,
  });
  const ciclo = (agora: Instante) => {
    vmix.agora = agora;
    gc.agora = agora;
    return runtime.ciclo(agora);
  };
  const ler = (agora: Instante) => {
    ultimaLeitura = agora;
    return runtime.lerSinais(agora);
  };
  return { runtime, vmix, gc, avisos, leitor, fonte, central, detectores, linhas, ciclo, ler };
}

const noAr = (chamadas: string[]) => chamadas.filter((c) => c.includes(' noAr '));

describe('Runtime — vida do motor', () => {
  it('sem grade: nenhuma chamada ao vMix, nem leitura', async () => {
    const { runtime, vmix, gc, leitor, detectores, ciclo, ler } = montar(null);
    for (let t = h('09:00'); t <= h('12:00'); t += 250) {
      await ciclo(t);
      await ler(t);
    }
    expect(runtime.motor).toBeNull();
    expect(detectores).toEqual([]);
    expect(vmix.chamadas).toEqual([]);
    expect(gc.chamadas).toEqual([]);
    expect(leitor.leituras).toBe(0);
    expect(leitor.varreduras).toBe(0);
  });

  it('motor nasce 10 min antes do primeiro item, não antes', async () => {
    const { runtime, vmix, leitor, detectores, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    for (let t = h('09:40'); t < h('09:50'); t += 250) {
      await ciclo(t);
      await ler(t);
    }
    expect(runtime.motor).toBeNull();
    expect(leitor.leituras).toBe(0);
    expect(vmix.chamadas).toEqual([]);

    await ciclo(h('09:50'));
    expect(runtime.motor).not.toBeNull();
    expect(detectores.map((d) => d.inputs)).toEqual([[]]);
    // Antes da grade o tick não mexe no ar (a Rede Minas já está nele); a varredura vem depois do primeiro tick.
    expect(vmix.chamadas).toEqual(['09:50:00 removerOrfaos']);
    await ler(h('09:50') + 250);
    expect(leitor.leituras).toBe(1);
  });

  it('serviço que sobe no meio do gravado: corta para ele na posição do relógio e depois varre órfãos', async () => {
    const { runtime, vmix, gc, leitor, linhas, ciclo } = montar(grade([programaG()]));
    vmix.segurar('noAr carregado:G:item');
    const primeiro = ciclo(h('12:20'));
    await esvaziar();
    // O tick ainda está cortando: a varredura não sai antes (removeria o input que o motor está adotando).
    expect(vmix.chamadas).toEqual([
      '12:20:00 carregar G:item C:/videos/G.mp4',
      '12:20:00 noAr carregado:G:item corte pos:1200000',
    ]);
    expect(leitor.varreduras).toBe(0);

    vmix.retida('noAr carregado:G:item').resolver();
    await primeiro;
    expect(vmix.chamadas).toEqual([
      '12:20:00 carregar G:item C:/videos/G.mp4',
      '12:20:00 noAr carregado:G:item corte pos:1200000',
      '12:20:00 gravacao parar',
      '12:20:00 removerOrfaos',
    ]);
    // O estado do vMix é desconhecido: todo GC da grade que não deve estar no ar sai.
    expect(gc.chamadas).toEqual(['12:20:00 gc sair gc1', '12:20:00 gc sair gc2']);
    expect(linhas).toContain(
      'info: Grade de 2026-11-29: serviço iniciado no meio da grade; o motor refaz o ar pelo relógio',
    );

    for (let t = h('12:20') + 250; t <= h('12:21'); t += 250) await ciclo(t);
    expect(leitor.varreduras).toBe(1);
    expect(runtime.motor).not.toBeNull();
  });

  it('espera a primeira decisão de sinal, no máximo 5 s, antes do primeiro tick com live', async () => {
    // A decisão chega em 2,5 s: o primeiro tick já põe a live no ar, sem passar pela contingência.
    const decide = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await decide.ciclo(h('09:59:58'));
    expect(decide.detectores.map((d) => d.inputs)).toEqual([['SRT-1']]);
    for (let t = h('09:59:58') + 250; t <= h('10:00'); t += 250) await decide.ciclo(t);
    expect(decide.vmix.chamadas).toEqual([]);
    decide.detectores[0].decidir('SRT-1', true, h('10:00') + 500);
    await decide.ciclo(h('10:00') + 750);
    expect(decide.vmix.chamadas).toEqual(['10:00:00 noAr srt:SRT-1 corte pos:0', '10:00:00 removerOrfaos']);

    // A decisão não chega: 5 s depois da criação o motor segue sem ela (sem sinal conhecido, a contingência).
    const naoDecide = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    for (let t = h('09:59:58'); t < h('10:00:03'); t += 250) await naoDecide.ciclo(t);
    expect(naoDecide.vmix.chamadas).toEqual([]);
    await naoDecide.ciclo(h('10:00:03'));
    expect(noAr(naoDecide.vmix.chamadas)).toEqual(['10:00:03 noAr fixo:contingencia corte pos:0']);
    expect(naoDecide.linhas).toContain(
      'info: Grade de 2026-11-29: sem decisão de sinal de SRT-1 em 5 s; o motor segue sem ela',
    );
  });

  it('ciclo nunca rejeita', async () => {
    const { runtime, fonte, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    fonte.falha = new Error('banco fora');
    await expect(ciclo(h('09:50'))).resolves.toBeUndefined();
    await expect(ciclo(h('09:50') + 250)).resolves.toBeUndefined();
    expect(runtime.motor).toBeNull();
    // Uma linha por sequência de falhas, não uma a cada 250 ms.
    expect(linhas).toEqual(['erro: Ciclo do relógio falhou: banco fora']);

    fonte.falha = null;
    await ciclo(h('09:50') + 500);
    expect(runtime.motor).not.toBeNull();
    expect(linhas).toContain('info: Ciclo do relógio voltou a funcionar');
  });

  it('porta do vMix que demora: ciclos não se sobrepõem e o laço segue', async () => {
    const { runtime, vmix, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    const tick = jest.spyOn(runtime.motor!, 'tick');
    // O vMix não responde na hora do fixo: cada chamada leva 100 ms e o corte para A falha (como num timeout).
    vmix.atraso(100);
    vmix.falharNoArEntre('carregado:A:item', h('10:00'), h('10:00:01'));

    const lento = ciclo(h('10:00'));
    expect(await terminou(ciclo(h('10:00') + 250))).toBe(true);
    expect(await terminou(ciclo(h('10:00') + 500))).toBe(true);
    expect(tick).toHaveBeenCalledTimes(1);
    await lento;

    // O ciclo seguinte tenta de novo e A entra, na posição do relógio.
    await ciclo(h('10:00:01'));
    expect(tick).toHaveBeenCalledTimes(2);
    expect(vmix.chamadas).toEqual([
      '09:50:00 removerOrfaos',
      '10:00:00 carregar A:item C:/videos/A.mp4',
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:00:00 noAr fixo:contingencia corte pos:0',
      '10:00:01 noAr carregado:A:item corte pos:1000',
    ]);
  });

  it('encerra depois do fim da grade e não recria a mesma data', async () => {
    const { runtime, vmix, leitor, fonte, detectores, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    await ciclo(h('10:00'));
    await ciclo(h('10:29:59'));
    expect(runtime.motor).not.toBeNull();
    await ciclo(h('10:30'));
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:30:00 noAr fixo:redeMinas corte pos:0']);
    expect(runtime.motor).toBeNull();
    expect(linhas).toContain('info: Grade de 2026-11-29 encerrada');

    // A fonte segue devolvendo a mesma grade: nada é recriado e nada é chamado.
    const chamadas = vmix.chamadas.length;
    const leituras = leitor.leituras;
    for (let t = h('10:30') + 250; t <= h('12:00'); t += 250) {
      await ciclo(t);
      await ler(t);
    }
    expect(runtime.motor).toBeNull();
    expect(detectores).toHaveLength(1);
    expect(vmix.chamadas).toHaveLength(chamadas);
    expect(leitor.leituras).toBe(leituras);

    // No dia seguinte, a grade nova (outra data) ganha o seu motor no preparo.
    fonte.grade = grade([gravado('B', 30, '2026-11-30 10:00')], [], '2026-11-30');
    await ciclo(h('2026-11-30 09:49'));
    expect(runtime.motor).toBeNull();
    await ciclo(h('2026-11-30 09:50'));
    expect(runtime.motor).not.toBeNull();
    expect(detectores).toHaveLength(2);
  });

  it('serviço que sobe depois do fim da grade: até 30 min põe a Rede Minas e encerra; depois não toca o vMix', async () => {
    const pouco = montar(grade([gravado('A', 30, '10:00')]));
    await pouco.ciclo(h('10:45'));
    // O tick fecha a grade e ela encerra no mesmo ciclo: a varredura de órfãos não sai depois de encerrada.
    expect(pouco.vmix.chamadas).toEqual(['10:45:00 noAr fixo:redeMinas corte pos:0', '10:45:00 gravacao parar']);
    expect(pouco.leitor.varreduras).toBe(0);
    expect(pouco.runtime.motor).toBeNull();

    const muito = montar(grade([gravado('A', 30, '10:00')]));
    await muito.ciclo(h('11:00'));
    await muito.ler(h('11:00'));
    expect(muito.vmix.chamadas).toEqual([]);
    expect(muito.leitor.leituras).toBe(0);
    expect(muito.runtime.motor).toBeNull();
    expect(muito.linhas).toContain('info: Grade de 2026-11-29 encerrada');
  });

  it('tick final que encerra a grade não dispara a varredura de órfãos pedida (I3)', async () => {
    const { runtime, vmix, leitor, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    await ciclo(h('10:00'));
    expect(leitor.varreduras).toBe(1);

    // Pedido de estado desconhecido no último instante: o tick seguinte já é o que fecha a grade.
    runtime.marcarEstadoDesconhecido();
    await ciclo(h('10:30'));

    expect(runtime.motor).toBeNull();
    expect(leitor.varreduras).toBe(1);
    expect(vmix.chamadas.slice(-1)).toEqual(['10:30:00 gravacao parar']);
  });

  it('com GC preso no fim, a grade não encerra (o NTV-GC segue sendo chamado) até ele sair (I3)', async () => {
    const gcFim = { gcPadraoId: 'gcFim', referencia: 'fim' as const, deslocamentoMs: 30_000, duracaoMs: 60_000 };
    const { runtime, gc, ciclo } = montar(grade([gravado('A', 30, '10:00', { gcs: [gcFim] })]));
    await ciclo(h('09:50'));
    await ciclo(h('10:00'));
    await ciclo(h('10:29:30'));
    gc.falharGc('gcFim');
    await ciclo(h('10:30'));
    expect(runtime.motor).not.toBeNull();

    gc.normalizarGc('gcFim');
    await ciclo(h('10:30:05'));
    expect(gc.chamadas.slice(-1)).toEqual(['10:30:05 gc sair gcFim']);
    expect(runtime.motor).toBeNull();
  });

  it('grade inválida: log e a data conta como encerrada', async () => {
    const { runtime, vmix, fonte, linhas, ciclo } = montar(grade([gravado('A', 30)]));
    await ciclo(h('09:00'));
    await ciclo(h('09:00') + 250);
    expect(runtime.motor).toBeNull();
    expect(linhas).toEqual([
      'erro: Grade de 2026-11-29 não pôde ser usada (grade inválida: primeiroNaoFixo); ela não vai ao ar (na grade ' +
        'continuada, o trecho atual)',
    ]);
    fonte.grade = grade([gravado('A', 30, '10:00')]);
    await ciclo(h('10:00'));
    expect(runtime.motor).toBeNull();
    expect(vmix.chamadas).toEqual([]);
  });
});

describe('Runtime — trechos da mesma data', () => {
  const DATA = '2026-11-29';
  const trechoA = () => grade([gravado('a', 30, '14:00')]);
  const trechoB = () => grade([gravado('b', 30, '16:00')]);

  it('chaveDoTrecho: a data e o primeiro item', () => {
    expect(chaveDoTrecho(trechoA())).toBe('2026-11-29#a');
    expect(chaveDoTrecho(grade([gravado('b', 30, '16:00'), gravado('c', 30)]))).toBe('2026-11-29#b');
    expect(chaveDoTrecho(grade([]))).toBe('2026-11-29#');
  });

  it('um trecho novo da mesma data ganha motor; o encerrado não volta', async () => {
    const { runtime, vmix, fonte, linhas, ciclo } = montar(trechoA());
    expect(runtime.trechoEncerrado(DATA)).toBeNull();
    await ciclo(h('13:50'));
    await ciclo(h('14:00'));
    await ciclo(h('14:30'));
    expect(runtime.motor).toBeNull();
    expect(runtime.trechoEncerrado(DATA)).toBe('2026-11-29#a');

    // A continuação: a fonte passa a dar o trecho [b], da mesma data. O motor dele nasce no preparo das 16h00.
    fonte.grade = trechoB();
    await ciclo(h('15:50') - 250);
    expect(runtime.motor).toBeNull();
    // Desfeita antes do preparo, a fonte volta a [a]: o trecho encerrado não ganha motor de novo.
    fonte.grade = trechoA();
    await ciclo(h('15:50'));
    expect(runtime.motor).toBeNull();

    fonte.grade = trechoB();
    await ciclo(h('15:50') + 250);
    expect(runtime.dataEmAndamento).toBe(DATA);
    expect(runtime.motor!.grade).toEqual(trechoB());
    expect(linhas).toContain('info: Grade de 2026-11-29: motor criado (primeiro item às 16h00)');
    // Até o b, a Rede Minas (o tick antes do primeiro item não mexe no ar); às 16h00, o b.
    await ciclo(h('16:00'));
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['16:00:00 noAr carregado:b:item corte pos:0']);
    await ciclo(h('16:30'));
    expect(runtime.motor).toBeNull();
    expect(runtime.trechoEncerrado(DATA)).toBe('2026-11-29#b');
    expect(linhas.filter((l) => l.endsWith('encerrada'))).toEqual([
      'info: Grade de 2026-11-29 encerrada',
      'info: Grade de 2026-11-29 encerrada',
    ]);
  });

  it('o trecho encerrado é o da grade que o motor tinha no fim, depois das edições', async () => {
    const b = gravado('b', 30, '16:00');
    const c = gravado('c', 30, '16:30');
    const { runtime, fonte, ciclo } = montar(grade([b, c]));
    await ciclo(h('15:50'));
    // No preparo, o operador tira o b: o c passa a ser o primeiro do trecho, no motor e na memória.
    const soC = grade([c]);
    runtime.trocarGrade(soC, h('15:55'));
    fonte.grade = soC;
    await ciclo(h('16:30'));
    await ciclo(h('17:00'));
    expect(runtime.motor).toBeNull();
    expect(runtime.trechoEncerrado(DATA)).toBe('2026-11-29#c');
    // A fonte segue dando [c]: ele não vai ao ar duas vezes.
    await ciclo(h('17:00') + 250);
    expect(runtime.motor).toBeNull();
  });

  it('a grade recusada pelo motor encerra o trecho dela, não a data', async () => {
    const { runtime, fonte, ciclo } = montar(grade([gravado('a', 30)]));
    await ciclo(h('09:00'));
    expect(runtime.motor).toBeNull();
    expect(runtime.trechoEncerrado(DATA)).toBe('2026-11-29#a');
    fonte.grade = trechoB();
    await ciclo(h('15:50'));
    expect(runtime.motor!.grade).toEqual(trechoB());
  });

  it('encerrarNoManual fecha a corrente em manual e não mexe na automática', async () => {
    const vigia = new VigiaFalso();
    const { runtime, linhas, ciclo } = montar(trechoA(), { vigia });
    // Sem motor: nada a fechar.
    expect(runtime.encerrarNoManual(DATA)).toBe(false);

    await ciclo(h('14:00'));
    const motor = runtime.motor;
    expect(runtime.encerrarNoManual(DATA)).toBe(false);
    expect(runtime.motor).toBe(motor);

    motor!.assumirManual();
    // Em manual, mas de outra data: nada.
    expect(runtime.encerrarNoManual('2026-11-30')).toBe(false);
    expect(runtime.motor).toBe(motor);
    expect(vigia.fins).toBe(0);

    expect(runtime.encerrarNoManual(DATA)).toBe(true);
    expect(runtime.motor).toBeNull();
    expect(runtime.dataEmAndamento).toBeNull();
    expect(runtime.trechoEncerrado(DATA)).toBe('2026-11-29#a');
    expect(linhas).toContain('info: Grade de 2026-11-29 encerrada');
    expect(vigia.fins).toBe(1);
    // O trecho fechado não volta.
    await ciclo(h('14:05'));
    expect(runtime.motor).toBeNull();
  });

  it('encerrarNoManual com um tick em andamento: o motor fecha uma vez só', async () => {
    const vigia = new VigiaFalso();
    const { runtime, vmix, linhas, ciclo } = montar(trechoA(), { vigia });
    await ciclo(h('13:50'));
    await ciclo(h('14:00'));
    vmix.segurar('noAr fixo:redeMinas');
    const fim = ciclo(h('14:30'));
    await esvaziar();
    // O operador assume o manual e fecha a grade enquanto o tick do fim espera o vMix.
    runtime.motor!.assumirManual();
    expect(runtime.encerrarNoManual(DATA)).toBe(true);
    vmix.retida('noAr fixo:redeMinas').resolver();
    await fim;

    expect(runtime.motor).toBeNull();
    expect(linhas.filter((l) => l.endsWith('encerrada'))).toEqual(['info: Grade de 2026-11-29 encerrada']);
    expect(vigia.fins).toBe(1);
  });
});

describe('Runtime — leitura de sinais', () => {
  it('entrega o estado lido ao detector das lives (inputs distintos), que alimenta o motor', async () => {
    const g = grade([
      live('L1', 'SRT-1', '10:00', '10:30'),
      live('L2', 'SRT-2', '10:30', '11:00'),
      live('L3', 'SRT-1', '11:00', '11:30'),
    ]);
    const { runtime, leitor, detectores, ciclo, ler } = montar(g);
    await ciclo(h('09:50'));
    expect(detectores.map((d) => d.inputs)).toEqual([['SRT-1', 'SRT-2']]);
    await ler(h('09:50:01'));
    expect(detectores[0].observacoes).toEqual([{ estado: leitor.estadoAtual, agora: h('09:50:01') }]);
    detectores[0].decidir('SRT-1', true, h('09:50:01'));
    expect(runtime.motor!.fatos()).toEqual([sinal('SRT-1', true, '09:50:01')]);
  });

  it('leitura que não se sobrepõe: o detector não é reentrante', async () => {
    const { detectores, leitor, ciclo, ler } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    detectores[0].segurar = true;
    const lenta = ler(h('09:50:01'));
    await esvaziar();
    expect(await terminou(ler(h('09:50:01') + 250))).toBe(true);
    expect(leitor.leituras).toBe(1);
    expect(detectores[0].observacoes).toHaveLength(1);
    detectores[0].retidas[0].resolver();
    await lenta;
    detectores[0].segurar = false;
    await ler(h('09:50:02'));
    expect(detectores[0].observacoes).toHaveLength(2);
  });

  it('leitura do estado que falha: log uma vez por sequência e uma vez na volta; nunca rejeita', async () => {
    const { leitor, detectores, linhas, ciclo, ler } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    leitor.falhaLeitura = new Error('vMix estado: sem resposta em 2000 ms');
    const daLeitura = () => linhas.filter((l) => l.includes('Leitura do estado'));
    for (let t = h('09:50:01'); t < h('09:50:04'); t += 250) await expect(ler(t)).resolves.toBeUndefined();
    expect(detectores[0].observacoes).toEqual([]);
    expect(daLeitura()).toEqual([
      'erro: Leitura do estado do vMix falhou (vMix estado: sem resposta em 2000 ms); os sinais ficam como estavam',
    ]);

    leitor.falhaLeitura = null;
    await ler(h('09:50:04'));
    await ler(h('09:50:05'));
    expect(detectores[0].observacoes).toHaveLength(2);
    expect(daLeitura().slice(1)).toEqual(['info: Leitura do estado do vMix voltou']);

    leitor.falhaLeitura = new Error('vMix estado: HTTP 500');
    await ler(h('09:50:06'));
    expect(daLeitura().slice(2)).toEqual([
      'erro: Leitura do estado do vMix falhou (vMix estado: HTTP 500); os sinais ficam como estavam',
    ]);
  });

  it('detector que lança: log e a leitura nunca rejeita', async () => {
    const { detectores, linhas, ciclo, ler } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    detectores[0].falha = new Error('pasta sem permissão');
    await expect(ler(h('09:50:01'))).resolves.toBeUndefined();
    await expect(ler(h('09:50:02'))).resolves.toBeUndefined();
    expect(linhas.filter((l) => l.includes('Detector'))).toEqual(['erro: Detector de sinal falhou: pasta sem permissão']);
  });

  it('grade que encerra com uma leitura em andamento: o detector não observa fora da grade', async () => {
    const { runtime, leitor, detectores, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    await ciclo(h('10:00'));
    leitor.segurarLeituras = true;
    const lendo = ler(h('10:30'));
    await ciclo(h('10:30'));
    expect(runtime.motor).toBeNull();
    leitor.leiturasRetidas[0].resolver();
    await lendo;
    expect(detectores[0].observacoes).toEqual([]);
  });
});

describe('Runtime — o vídeo da contingência', () => {
  const FALHA_SEM_LEITURA = (motivo: string) =>
    `erro: Contingência no ar sem leitura do vídeo da vez (${motivo}): ela sai na hora da grade, mesmo no meio de um vídeo`;
  const VOLTOU = 'info: Contingência: a leitura do vídeo da vez voltou';
  const daContingencia = (linhas: string[]) => linhas.filter((l) => l.includes('Contingência'));

  it('a contingência no programa vira fato: o vídeo lido no meio da leitura, o fato anotado na chegada dela', async () => {
    const chegada = h('10:30:20') + 300;
    const { runtime, leitor, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]), { relogio: () => chegada });
    await ciclo(h('09:50'));
    const inicio = h('10:30:08');
    const fim = h('10:30:38');
    leitor.leituraDoVideo = { tipo: 'video', inicio, fim };

    await ler(h('10:30:20'));

    // O vMix mediu a posição em algum ponto do pedido (o meio, `lido`); o fato só se sabe quando a resposta chega.
    const lido = h('10:30:20') + 150;
    expect(leitor.lidosDoVideo).toEqual([lido]);
    expect(runtime.motor!.fatos()).toEqual([{ tipo: 'videoDaContingencia', inicio, fim, em: chegada }]);
  });

  describe('a leitura lenta (mais de 400 ms entre o pedido e a resposta) não conta', () => {
    const VIDEO: LeituraDoVideo = { tipo: 'video', inicio: h('10:30:08'), fim: h('10:30:38') };

    it('uma leitura de 900 ms não vira fato; uma de 300 ms vira', async () => {
      let chegada = 0;
      const { runtime, leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]), {
        relogio: () => chegada,
      });
      await ciclo(h('09:50'));
      leitor.leituraDoVideo = VIDEO;

      chegada = h('10:30:20') + 900;
      await ler(h('10:30:20'));
      expect(runtime.motor!.fatos()).toEqual([]);
      expect(daContingencia(linhas)).toEqual([]);

      chegada = h('10:30:21') + 300;
      await ler(h('10:30:21'));
      expect(runtime.motor!.fatos()).toEqual([{ ...VIDEO, tipo: 'videoDaContingencia', em: chegada }]);
    });

    it('400 ms ainda conta; 401 ms não', async () => {
      let chegada = 0;
      const { runtime, leitor, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]), { relogio: () => chegada });
      await ciclo(h('09:50'));
      leitor.leituraDoVideo = VIDEO;

      chegada = h('10:30:20') + 401;
      await ler(h('10:30:20'));
      expect(runtime.motor!.fatos()).toEqual([]);

      chegada = h('10:30:21') + 400;
      await ler(h('10:30:21'));
      expect(runtime.motor!.fatos()).toHaveLength(1);
    });

    it('não mexe na sequência de falhas: nem abre uma, nem diz que voltou', async () => {
      let chegada = 0;
      const { leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]), { relogio: () => chegada });
      await ciclo(h('09:50'));
      leitor.leituraDoVideo = { tipo: 'semLeitura', motivo: 'sem duração' };
      chegada = h('10:30:20') + 900;
      await ler(h('10:30:20'));
      expect(daContingencia(linhas)).toEqual([]);

      chegada = h('10:30:21') + 100;
      await ler(h('10:30:21'));
      expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('sem duração')]);

      leitor.leituraDoVideo = VIDEO;
      chegada = h('10:30:22') + 900;
      await ler(h('10:30:22'));
      expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('sem duração')]);
    });
  });

  describe('a posição parada com a lista tocando (state="Running")', () => {
    /** A lista no programa, tocando, com a posição parada em `posicaoMs` de um vídeo de `duracaoMs`: o fim anda com o relógio. */
    const parada =
      (posicaoMs: number, duracaoMs: number) =>
      (_estado: EstadoVmix, lido: Instante): LeituraDoVideo => ({
        tipo: 'video',
        inicio: lido - posicaoMs,
        fim: lido - posicaoMs + duracaoMs,
      });

    it('vira sem leitura (posição parada): uma linha no log, nenhum fato depois dela, e a volta quando ela anda', async () => {
      const { runtime, leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
      await ciclo(h('09:50'));
      const de = h('10:30:20');
      leitor.videoDaContingencia = parada(10_000, 30_000);
      for (let t = de; t < de + 60_000; t += 250) await ler(t);

      expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('posição parada')]);
      // A conta precisa de 4 s de leituras: só os fatos de antes dela; depois, o fim que anda com o relógio não vira fato.
      const antes = runtime.motor!.fatos();
      expect(antes.length).toBeGreaterThan(0);
      expect(antes.every((f) => f.em <= de + 4_000)).toBe(true);

      // Volta a andar (do mesmo ponto): a leitura volta, e o fato também.
      const volta = de + 60_000;
      const video: LeituraDoVideo = { tipo: 'video', inicio: volta - 10_000, fim: volta + 20_000 };
      leitor.videoDaContingencia = () => video;
      for (let t = volta; t < volta + 10_000; t += 250) await ler(t);

      expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('posição parada'), VOLTOU]);
      expect(runtime.motor!.fatos().at(-1)).toMatchObject({ inicio: video.inicio, fim: video.fim });
    });

    it.each<[string, LeituraDoVideo]>([
      ['sai do programa', { tipo: 'foraDoPrograma' }],
      ['para (Paused)', { tipo: 'semLeitura', motivo: 'parada (Paused)' }],
    ])('a lista que %s recomeça a conta', async (_nome, fora) => {
      const { leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
      await ciclo(h('09:50'));
      const de = h('10:30:20');
      leitor.videoDaContingencia = parada(10_000, 30_000);
      for (let t = de; t < de + 3_000; t += 250) await ler(t);
      leitor.videoDaContingencia = () => fora;
      await ler(de + 3_000);
      leitor.videoDaContingencia = parada(10_000, 30_000);
      for (let t = de + 3_250; t < de + 7_000; t += 250) await ler(t);

      expect(daContingencia(linhas).filter((l) => l.includes('posição parada'))).toEqual([]);
    });

    it('a grade que encerra recomeça a conta', async () => {
      const { runtime, fonte, leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
      await ciclo(h('09:50'));
      await ciclo(h('10:00'));
      leitor.videoDaContingencia = parada(10_000, 30_000);
      for (let t = h('10:29:50'); t < h('10:30'); t += 250) await ler(t);
      await ciclo(h('10:30'));
      expect(runtime.motor).toBeNull();

      fonte.grade = grade([gravado('B', 30, '11:00')]);
      await ciclo(h('10:50'));
      for (let t = h('10:50:01'); t < h('10:50:04'); t += 250) await ler(t);

      // A da grade que encerrou, e nenhuma da seguinte (que ainda não tem 4 s de leituras).
      expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('posição parada')]);
    });
  });

  it('o mesmo vídeo lido de novo (o fim oscila pouco): um fato só, pela regra do motor', async () => {
    const { runtime, leitor, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]), {
      relogio: () => h('10:30:20') + 300,
    });
    await ciclo(h('09:50'));
    leitor.leituraDoVideo = { tipo: 'video', inicio: h('10:30:08'), fim: h('10:30:38') };
    await ler(h('10:30:20'));
    leitor.leituraDoVideo = { tipo: 'video', inicio: h('10:30:08') + 100, fim: h('10:30:38') + 100 };
    await ler(h('10:30:20') + 250);

    expect(leitor.lidosDoVideo).toHaveLength(2);
    expect(runtime.motor!.fatos()).toHaveLength(1);
  });

  it('fora do programa: nenhum fato e nenhum log', async () => {
    const { runtime, leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    leitor.leituraDoVideo = { tipo: 'foraDoPrograma' };

    await ler(h('10:30:20'));
    await ler(h('10:30:21'));

    expect(runtime.motor!.fatos()).toEqual([]);
    expect(daContingencia(linhas)).toEqual([]);
  });

  it('sem leitura: uma linha de log por sequência, e outra quando volta', async () => {
    const { runtime, leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    leitor.leituraDoVideo = { tipo: 'semLeitura', motivo: 'sem duração' };

    await ler(h('10:30:20'));
    await ler(h('10:30:21'));

    expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('sem duração')]);
    expect(runtime.motor!.fatos()).toEqual([]);

    leitor.leituraDoVideo = { tipo: 'video', inicio: h('10:30:10'), fim: h('10:30:40') };
    await ler(h('10:30:22'));

    expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('sem duração'), VOLTOU]);
    expect(runtime.motor!.fatos()).toHaveLength(1);
  });

  it('a contingência que sai do programa zera a sequência: a falha seguinte volta ao log, sem "voltou"', async () => {
    const { leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    leitor.leituraDoVideo = { tipo: 'semLeitura', motivo: 'parada (Paused)' };
    await ler(h('10:30:20'));
    leitor.leituraDoVideo = { tipo: 'foraDoPrograma' };
    await ler(h('10:30:21'));
    leitor.leituraDoVideo = { tipo: 'semLeitura', motivo: 'parada (Paused)' };
    await ler(h('10:30:22'));

    expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('parada (Paused)'), FALHA_SEM_LEITURA('parada (Paused)')]);
  });

  it('vídeo de mais de 10 min: vai para o log como sem leitura', async () => {
    const { leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    leitor.leituraDoVideo = { tipo: 'video', inicio: h('10:30:00'), fim: h('10:30:00') + 11 * 60_000 };

    await ler(h('10:30:20'));
    await ler(h('10:30:21'));

    expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('vídeo de 11 min, mais que 10 min')]);
  });

  it('vídeo de 10 min exatos vale: nenhuma linha no log', async () => {
    const { runtime, leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    leitor.leituraDoVideo = { tipo: 'video', inicio: h('10:30:00'), fim: h('10:30:00') + 10 * 60_000 };

    await ler(h('10:30:20'));

    expect(daContingencia(linhas)).toEqual([]);
    expect(runtime.motor!.fatos()).toHaveLength(1);
  });

  it('a grade que encerra zera a sequência: a falha da grade seguinte vai de novo para o log', async () => {
    const { runtime, fonte, leitor, linhas, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    await ciclo(h('10:00'));
    leitor.leituraDoVideo = { tipo: 'semLeitura', motivo: 'sem duração' };
    await ler(h('10:20:00'));
    await ciclo(h('10:30'));
    expect(runtime.motor).toBeNull();

    fonte.grade = grade([gravado('B', 30, '11:00')]);
    await ciclo(h('10:50'));
    expect(runtime.motor).not.toBeNull();
    await ler(h('10:50:01'));

    expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('sem duração'), FALHA_SEM_LEITURA('sem duração')]);
  });

  it('a leitura do vídeo que lança não impede o detector de sinal de ver o estado', async () => {
    const { leitor, detectores, linhas, ciclo, ler } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    leitor.videoDaContingencia = () => {
      throw new Error('estado estranho');
    };

    await expect(ler(h('09:50:01'))).resolves.toBeUndefined();

    expect(detectores[0].observacoes).toHaveLength(1);
    expect(daContingencia(linhas)).toEqual([FALHA_SEM_LEITURA('estado estranho')]);
  });
});

describe('Runtime — varredura de órfãos e estado desconhecido', () => {
  it('varredura pendurada não segura ciclos nem ticks; nunca duas ao mesmo tempo', async () => {
    const { runtime, leitor, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    leitor.segurarVarreduras = true;
    await ciclo(h('09:50'));
    expect(leitor.varreduras).toBe(1);
    const tick = jest.spyOn(runtime.motor!, 'tick');

    // A varredura segue pendurada; os ciclos terminam e dão tick.
    expect(await terminou(ciclo(h('09:50') + 250))).toBe(true);
    expect(tick).toHaveBeenCalledTimes(1);

    // Estado desconhecido pede outra varredura, que espera a pendurada terminar.
    runtime.marcarEstadoDesconhecido();
    for (let t = h('09:51'); t < h('09:51:01'); t += 250) expect(await terminou(ciclo(t))).toBe(true);
    expect(tick).toHaveBeenCalledTimes(5);
    expect(leitor.varreduras).toBe(1);

    leitor.segurarVarreduras = false;
    leitor.varredurasRetidas[0].resolver([]);
    await esvaziar();
    await ciclo(h('09:52'));
    expect(leitor.varreduras).toBe(2);
    expect(leitor.maximoDeVarredurasJuntas).toBe(1);
    await ciclo(h('09:52') + 250);
    expect(leitor.varreduras).toBe(2);
    expect(linhas.filter((l) => l.startsWith('erro'))).toEqual([]);
  });

  it('varredura que falha vai para o log', async () => {
    const { leitor, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    leitor.falhaVarredura = new Error('vMix estado: sem resposta em 2000 ms');
    await ciclo(h('09:50'));
    await esvaziar();
    expect(linhas).toContain('erro: Varredura de inputs órfãos falhou: vMix estado: sem resposta em 2000 ms');
  });

  it('estado desconhecido marcado durante um tick: aplicado só no ciclo seguinte, antes do tick, e varre depois dele', async () => {
    const { runtime, vmix, leitor, ciclo } = montar(grade([programaG()]));
    await ciclo(h('11:50'));
    expect(leitor.varreduras).toBe(1);
    const motor = runtime.motor!;
    const desconhecido = jest.spyOn(motor, 'estadoDesconhecido');
    const tick = jest.spyOn(motor, 'tick');

    vmix.segurar('noAr carregado:G:item');
    const noMeio = ciclo(h('12:00'));
    await esvaziar();
    runtime.marcarEstadoDesconhecido();
    expect(desconhecido).not.toHaveBeenCalled();
    vmix.retida('noAr carregado:G:item').resolver();
    await noMeio;
    // O ciclo do tick em andamento não aplica nem varre.
    expect(desconhecido).not.toHaveBeenCalled();
    expect(leitor.varreduras).toBe(1);

    // (O corte para G segue retido pelo `segurar`: este ciclo o solta também.)
    const seguinte = ciclo(h('12:00:05'));
    await esvaziar();
    vmix.retida('noAr carregado:G:item').resolver();
    await seguinte;
    expect(desconhecido).toHaveBeenCalledTimes(1);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(desconhecido.mock.invocationCallOrder[0]).toBeGreaterThan(tick.mock.invocationCallOrder[0]);
    expect(desconhecido.mock.invocationCallOrder[0]).toBeLessThan(tick.mock.invocationCallOrder[1]);
    // O motor esqueceu o vMix: recarrega, corta de novo e confirma a gravação; a varredura vem depois disso tudo.
    expect(vmix.chamadas.slice(-4)).toEqual([
      '12:00:05 carregar G:item C:/videos/G.mp4',
      '12:00:05 noAr carregado:G:item corte pos:5000',
      '12:00:05 gravacao parar',
      '12:00:05 removerOrfaos',
    ]);

    await ciclo(h('12:00:06'));
    expect(desconhecido).toHaveBeenCalledTimes(1);
    expect(leitor.varreduras).toBe(2);
  });

  it('estado desconhecido sem motor não faz nada; o motor seguinte nasce limpo', async () => {
    const { runtime, vmix, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    runtime.marcarEstadoDesconhecido();
    await ciclo(h('09:50'));
    // Antes da grade, sem estado desconhecido, a Rede Minas não é cortada (R6).
    expect(noAr(vmix.chamadas)).toEqual([]);
  });

  it('com o motor em manual a varredura espera: só depois de um tick fora do manual', async () => {
    const { runtime, leitor, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    expect(leitor.varreduras).toBe(1);
    runtime.motor!.assumirManual();
    runtime.marcarEstadoDesconhecido();
    await ciclo(h('09:51'));
    await ciclo(h('09:52'));
    expect(leitor.varreduras).toBe(1);
    runtime.motor!.retomar();
    await ciclo(h('09:53'));
    expect(leitor.varreduras).toBe(2);
  });
});

describe('Runtime — sinal de vida', () => {
  const DATA = '2026-11-29';

  it('na partida, antes do primeiro ciclo do relógio, não chama manterSinal', () => {
    const { runtime, central, linhas } = montar(grade([gravado('A', 30, '10:00')]));
    runtime.cuidarDoSinal(h('09:00'));
    // Nem 2 min depois, ainda sem ciclo: a partida não conta como doente, nem vira um "travado".
    runtime.cuidarDoSinal(h('09:02'));
    expect(central.sinal).toEqual([]);
    expect(central.falhas).toEqual([]);
    expect(linhas.filter((l) => l.includes('Sinal de vida'))).toEqual([]);
  });

  it('sem motor, com um ciclo concluído há até 10 s: manterSinal(true); 10,001 s: manterSinal(false)', async () => {
    const { runtime, central, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    // Ciclo sem motor (fora da grade) conta: o serviço está vivo.
    await ciclo(h('09:00'));
    expect(runtime.motor).toBeNull();
    runtime.cuidarDoSinal(h('09:00:10'));
    expect(central.sinal).toEqual([true]);
    runtime.cuidarDoSinal(h('09:00:10') + 1);
    expect(central.sinal).toEqual([true, false]);
    expect(linhas).toContain('erro: Sinal de vida suspenso: nenhum ciclo do relógio concluído nos últimos 10 s');

    // Um ciclo concluído de novo: o sinal volta.
    await ciclo(h('09:00:11'));
    runtime.cuidarDoSinal(h('09:00:15'));
    expect(central.sinal).toEqual([true, false, true]);
    expect(linhas).toContain('info: Sinal de vida retomado');
    expect(central.falhas).toEqual([]);
  });

  it('com motor, vale o último tick bom (ou a criação, antes do primeiro)', async () => {
    const { runtime, central, ciclo } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    // Recém-criado, esperando a decisão de sinal da live (até 5 s): nenhum tick ainda, e conta a criação (09:50), não o
    // último ciclo concluído (09:50:02).
    await ciclo(h('09:50'));
    await ciclo(h('09:50:02'));
    runtime.cuidarDoSinal(h('09:50:10'));
    runtime.cuidarDoSinal(h('09:50:10') + 1);
    expect(central.sinal).toEqual([true, false]);

    // Passada a espera, o tick sai: dele em diante, vale o último tick bom.
    await ciclo(h('09:50:20'));
    runtime.cuidarDoSinal(h('09:50:30'));
    runtime.cuidarDoSinal(h('09:50:30') + 1);
    expect(central.sinal).toEqual([true, false, true, false]);
  });

  it('ciclo preso num tick: o sinal para; quando o tick termina, volta', async () => {
    const { runtime, vmix, central, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    expect(runtime.motor).not.toBeNull();
    // O ciclo das 10:00 fica preso na carga de A: o último tick bom é o das 09:50.
    vmix.segurar('carregar A:item');
    const preso = ciclo(h('10:00'));
    await esvaziar();
    runtime.cuidarDoSinal(h('10:00:10'));
    expect(central.sinal).toEqual([false]);
    vmix.retida('carregar A:item').resolver();
    await preso;
    runtime.cuidarDoSinal(h('10:00:10'));
    expect(central.sinal).toEqual([false, true]);
    expect(linhas).toContain('info: Sinal de vida retomado');
  });

  // Revisão final, I4: com motor, o que conta é o último tick bem-sucedido, não o ciclo que só capturou o erro.
  it('motor cujo tick lança sempre: manterSinal(false); quando o tick volta a funcionar, manterSinal(true)', async () => {
    const { runtime, central, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    const tick = jest.spyOn(runtime.motor!, 'tick').mockRejectedValue(new Error('linha quebrada'));
    for (let t = h('09:50') + 250; t <= h('09:51'); t += 250) await ciclo(t);

    runtime.cuidarDoSinal(h('09:51'));
    expect(central.sinal).toEqual([false]);
    expect(linhas).toContain('erro: Sinal de vida suspenso: nenhum tick do motor bem-sucedido nos últimos 10 s');

    tick.mockRestore();
    await ciclo(h('09:51:01'));
    runtime.cuidarDoSinal(h('09:51:05'));
    expect(central.sinal).toEqual([false, true]);
    expect(linhas).toContain('info: Sinal de vida retomado');
  });

  it('60 s seguidos sem tick bom, com motor: um playoutTravado com a data; aos 59 s, nenhum', async () => {
    const { runtime, central, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    jest.spyOn(runtime.motor!, 'tick').mockRejectedValue(new Error('linha quebrada'));
    // Os laços: o ciclo segue concluindo (o tick lança em todos) e a saúde é vista a cada 5 s. Às 09:50:10 o tick bom
    // das 09:50 ainda vale; às 09:50:15 o sinal para, e a suspensão conta daí.
    for (let t = h('09:50:05'); t <= h('09:51:10'); t += 5_000) {
      await ciclo(t);
      runtime.cuidarDoSinal(t);
    }
    expect(central.sinal.slice(0, 3)).toEqual([true, true, false]);
    runtime.cuidarDoSinal(h('09:51:14'));
    expect(central.falhas).toEqual([]);

    runtime.cuidarDoSinal(h('09:51:15'));
    expect(central.falhas).toEqual([
      { tipo: 'playoutTravado', data: DATA, detalhe: expect.stringContaining('o sinal de vida parou') },
    ]);
    expect(central.falhas[0].detalhe).toBe('09h51 — nenhum tick do motor bem-sucedido há 75 s; o sinal de vida parou');
    // A suspensão que continua não relata de novo.
    for (let t = h('09:51:20'); t <= h('09:55'); t += 5_000) runtime.cuidarDoSinal(t);
    expect(central.falhas).toHaveLength(1);
    expect(central.sinal.slice(2).every((saudavel) => !saudavel)).toBe(true);
  });

  it('sem motor, 60 s sem ciclo concluído: playoutTravadoSemGrade, sem data', async () => {
    const { runtime, fonte, central, linhas, ciclo } = montar(null);
    await ciclo(h('09:00'));
    // A fonte das grades passa a lançar: cada ciclo falha antes de concluir.
    fonte.falha = new Error('banco travado');
    for (let t = h('09:00:05'); t <= h('09:01:10'); t += 5_000) {
      await ciclo(t);
      runtime.cuidarDoSinal(t);
    }
    // Suspenso desde 09:00:15: aos 59 s, nada.
    runtime.cuidarDoSinal(h('09:01:14'));
    expect(central.falhas).toEqual([]);

    runtime.cuidarDoSinal(h('09:01:15'));
    expect(central.falhas).toEqual([
      {
        tipo: 'playoutTravadoSemGrade',
        detalhe: '09h01 — nenhum ciclo do relógio concluído há 75 s; o sinal de vida parou',
      },
    ]);
    expect(central.falhas[0]).not.toHaveProperty('data');
    expect(linhas).toContain('erro: Ciclo do relógio falhou: banco travado');
  });

  it('a suspensão que volta e cai de novo relata de novo; a que continua, não', async () => {
    // Nenhum ciclo entre as chamadas: é como um ciclo preso.
    const { runtime, central, ciclo } = montar(null);
    const travados = () => central.falhas.filter((f) => f.tipo === 'playoutTravadoSemGrade');
    await ciclo(h('09:00'));

    // 50 s suspenso (09:00:15 a 09:01:05) e volta: nada (um vMix lento não é um playout travado).
    runtime.cuidarDoSinal(h('09:00:15'));
    runtime.cuidarDoSinal(h('09:01:05'));
    await ciclo(h('09:01:06'));
    runtime.cuidarDoSinal(h('09:01:10'));
    expect(central.sinal).toEqual([false, false, true]);

    // Cai de novo: a suspensão conta do zero (09:01:25), não da primeira.
    runtime.cuidarDoSinal(h('09:01:25'));
    runtime.cuidarDoSinal(h('09:02:24'));
    expect(travados()).toEqual([]);
    runtime.cuidarDoSinal(h('09:02:25'));
    expect(travados()).toHaveLength(1);

    // Continua: nenhum relato a mais.
    for (let t = h('09:02:30'); t <= h('09:10'); t += 5_000) runtime.cuidarDoSinal(t);
    expect(travados()).toHaveLength(1);

    // Volta e cai de novo: relata de novo, 60 s depois.
    await ciclo(h('09:10:01'));
    runtime.cuidarDoSinal(h('09:10:05'));
    runtime.cuidarDoSinal(h('09:10:15'));
    runtime.cuidarDoSinal(h('09:11:14'));
    expect(travados()).toHaveLength(1);
    runtime.cuidarDoSinal(h('09:11:15'));
    expect(travados().map((f) => f.detalhe)).toEqual([
      '09h02 — nenhum ciclo do relógio concluído há 79 s; o sinal de vida parou',
      '09h11 — nenhum ciclo do relógio concluído há 74 s; o sinal de vida parou',
    ]);
  });

  it('a central que lança (fora do contrato) não derruba cuidarDoSinal; a falha vai ao log uma vez por sequência', async () => {
    const central = new CentralFalsa();
    let quebrada = true;
    central.manterSinal = (saudavel) => {
      if (quebrada) throw new Error('cliente quebrado');
      central.sinal.push(saudavel);
    };
    central.relatarFalha = () => {
      throw new Error('cliente quebrado');
    };
    const { runtime, linhas, ciclo } = montar(null, { central });
    await ciclo(h('09:00'));
    // Sem ciclo até 09:02: o sinal para às 09:00:15 e o "travado" sai (e lança) às 09:01:15.
    for (let t = h('09:00:05'); t <= h('09:02'); t += 5_000) expect(() => runtime.cuidarDoSinal(t)).not.toThrow();
    expect(linhas.filter((l) => l.includes('central'))).toEqual([
      'erro: Sinal de vida da central falhou: cliente quebrado',
      'erro: Relato à central de avisos falhou: cliente quebrado',
    ]);

    quebrada = false;
    await ciclo(h('09:02:01'));
    runtime.cuidarDoSinal(h('09:02:05'));
    expect(central.sinal).toEqual([true]);
    expect(linhas).toContain('info: Sinal de vida da central voltou a funcionar');
  });

  it('sem central, cuidarDoSinal não faz nada e nada lança', async () => {
    const { runtime, linhas, ciclo } = montar(null, { central: null });
    await ciclo(h('09:00'));
    expect(() => runtime.cuidarDoSinal(h('09:00:01'))).not.toThrow();
    // Nem suspenso, nem travado: sem central, não há sinal a cuidar.
    expect(() => runtime.cuidarDoSinal(h('09:05'))).not.toThrow();
    expect(linhas.filter((l) => l.includes('Sinal de vida'))).toEqual([]);

    // A central ausente das dependências vale o mesmo.
    const vmix = new VmixFalso();
    const semCentral = new Runtime({
      fonte: new FonteFalsa(null),
      portas: { vmix, gc: new GcFalso(), avisos: new AvisosFalsos() },
      vmix: new LeitorVmixFalso(vmix),
      criarDetector: (inputs, aoMudar) => new DetectorFalso(inputs, aoMudar),
      log: { info: () => undefined, erro: () => undefined },
    });
    await semCentral.ciclo(h('09:00'));
    expect(() => semCentral.cuidarDoSinal(h('09:05'))).not.toThrow();
  });
});

describe('Runtime — falhas relatadas à central', () => {
  const DATA = '2026-11-29';
  const gradeA = () => grade([gravado('A', 30, '10:00')]);
  const gradeL = () => grade([live('L', 'SRT-1', '10:00', '11:00')]);

  it('o passo do vigia que lança: um vigiaComFalha por sequência; de novo só depois de um passo que passa', async () => {
    const vigia = new VigiaFalso();
    const { runtime, central, ciclo, ler } = montar(gradeA(), { vigia });
    await ciclo(h('09:50'));
    await ler(h('09:50'));
    vigia.falha = new Error('estourou');
    for (let t = h('09:51'); t < h('09:52'); t += 500) await runtime.vigiar(t);
    expect(central.falhas).toEqual([{ tipo: 'vigiaComFalha', data: DATA, detalhe: 'Vigia do vMix falhou: estourou' }]);

    vigia.falha = null;
    await runtime.vigiar(h('09:52'));
    vigia.falha = new Error('estourou de novo');
    await runtime.vigiar(h('09:52') + 500);
    await runtime.vigiar(h('09:53'));
    expect(central.falhas).toEqual([
      { tipo: 'vigiaComFalha', data: DATA, detalhe: 'Vigia do vMix falhou: estourou' },
      { tipo: 'vigiaComFalha', data: DATA, detalhe: 'Vigia do vMix falhou: estourou de novo' },
    ]);
  });

  it('o detector que lança: um detectorComFalha por sequência', async () => {
    const { central, detectores, ciclo, ler } = montar(gradeL());
    await ciclo(h('09:50'));
    detectores[0].falha = new Error('pasta sem permissão');
    for (let t = h('09:50:01'); t < h('09:50:04'); t += 250) await ler(t);
    expect(central.falhas).toEqual([
      { tipo: 'detectorComFalha', data: DATA, detalhe: 'Detector de sinal falhou: pasta sem permissão' },
    ]);

    // Volta e lança de novo: outra sequência, outro relato.
    detectores[0].falha = null;
    await ler(h('09:50:04'));
    detectores[0].falha = new Error('disco cheio');
    await ler(h('09:50:05'));
    await ler(h('09:50:06'));
    expect(central.falhas.map((f) => f.detalhe)).toEqual([
      'Detector de sinal falhou: pasta sem permissão',
      'Detector de sinal falhou: disco cheio',
    ]);
  });

  it('o gancho de fatos ou de avisos que lança: um registroSemGravar com a data', async () => {
    // Fatos: cada decisão do detector vira um fato, e o gancho lança em todas.
    const comFatos = montar(gradeL(), {
      aoAcrescentarFatos: () => {
        throw new Error('disco cheio');
      },
    });
    await comFatos.ciclo(h('09:58'));
    comFatos.detectores[0].decidir('SRT-1', true, h('09:58:01'));
    comFatos.detectores[0].decidir('SRT-1', false, h('09:58:02'));
    expect(comFatos.central.falhas).toEqual([
      { tipo: 'registroSemGravar', data: DATA, detalhe: 'Gancho de fatos falhou: disco cheio' },
    ]);

    // Avisos: a gravação que não respondeu ao iniciar e ao parar, e o resumo do fim; o gancho lança nos três.
    const comAvisos = montar(grade([gravado('A', 30, '10:00', { gravar: true })]), {
      aoAvisar: () => {
        throw new Error('banco fora');
      },
    });
    comAvisos.vmix.falharGravacao();
    await comAvisos.ciclo(h('10:00'));
    await comAvisos.ciclo(h('10:30'));
    expect(comAvisos.avisos.avisos).toHaveLength(3);
    expect(comAvisos.central.falhas).toEqual([
      { tipo: 'registroSemGravar', data: DATA, detalhe: 'Gancho de avisos falhou: banco fora' },
    ]);
  });

  it('a falha que atravessa o fim da grade relata de novo na grade seguinte, com a data dela', async () => {
    const { fonte, vmix, central, ciclo } = montar(grade([gravado('A', 30, '10:00', { gravar: true })]), {
      aoAvisar: () => {
        throw new Error('banco fora');
      },
    });
    vmix.falharGravacao();
    await ciclo(h('10:00'));
    await ciclo(h('10:30'));
    // O dia seguinte, com o gancho ainda lançando: a gravação que não respondeu avisa no tick depois da chamada.
    fonte.grade = grade([gravado('B', 30, '2026-11-30 10:00', { gravar: true })], [], '2026-11-30');
    await ciclo(h('2026-11-30 10:00'));
    await ciclo(h('2026-11-30 10:00') + 250);
    expect(central.falhas.map((f) => [f.tipo, f.data])).toEqual([
      ['registroSemGravar', DATA],
      ['registroSemGravar', '2026-11-30'],
    ]);
  });

  it('o registroSemGravar leva a data que o gancho recebe, não a da grade em andamento', async () => {
    let falhar = false;
    const vigia = new VigiaFalso();
    const { runtime, fonte, central, detectores, ciclo, ler } = montar(gradeL(), {
      vigia,
      aoAcrescentarFatos: () => {
        if (falhar) throw new Error('disco cheio');
      },
      aoAvisar: () => {
        if (falhar) throw new Error('banco fora');
      },
    });
    await ciclo(h('09:50'));
    await ler(h('09:50'));
    await runtime.vigiar(h('09:50') + 500);
    const detectorDo29 = detectores[0];
    const vigiaDo29 = vigia.ultimo.ctx;
    // O dia 29 encerra (30 min depois do fim, o prazo para fechar) e o motor do dia 30 já nasceu.
    await ciclo(h('11:30'));
    expect(runtime.motor).toBeNull();
    fonte.grade = grade([gravado('B', 30, '2026-11-30 10:00')], [], '2026-11-30');
    await ciclo(h('2026-11-30 09:55'));
    expect(runtime.dataEmAndamento).toBe('2026-11-30');

    // Uma decisão do detector e um aviso do vigia do dia 29 que chegam agora, com o banco fora.
    falhar = true;
    detectorDo29.decidir('SRT-1', true, h('2026-11-30 09:56'));
    vigiaDo29.avisar({ chave: 'vmix:inicio:1', tipo: 'vmixFora', texto: '10h05 — vMix fechou', em: h('10:05') });
    await esvaziar();
    expect(central.falhas).toEqual([
      { tipo: 'registroSemGravar', data: DATA, detalhe: 'Gancho de fatos falhou: disco cheio' },
      { tipo: 'registroSemGravar', data: DATA, detalhe: 'Gancho de avisos falhou: banco fora' },
    ]);
  });

  it('o primeiro motor do processo que nasce de sementes com fatos: um reinicioNaGrade com a data', async () => {
    // O serviço volta às 10:30:58, no meio da live: o relato só sai no primeiro tick bom, que espera a decisão de sinal
    // da live (até 5 s), e leva a hora dele.
    const { runtime, central, ciclo } = montar(gradeL(), {
      sementes: () => ({ fatos: [sinal('SRT-1', true, '10:00')], avisosEmitidos: [], manual: false }),
    });
    await ciclo(h('10:30:58'));
    expect(runtime.motor).not.toBeNull();
    expect(central.falhas).toEqual([]);

    await ciclo(h('10:31:03'));
    expect(central.falhas).toEqual([
      {
        tipo: 'reinicioNaGrade',
        data: DATA,
        detalhe: '10h31 — o playout voltou no meio da grade e retomou de onde parou',
      },
    ]);
    // Os ciclos seguintes do mesmo motor não relatam de novo.
    await ciclo(h('10:31:03') + 250);
    expect(central.falhas).toHaveLength(1);
  });

  it('o reinício no preparo ou depois do fim da grade, mesmo com fatos: nenhum reinicioNaGrade', async () => {
    const comFatos = {
      sementes: () => ({ fatos: [sinal('SRT-1', true, '09:51')], avisosEmitidos: [], manual: false }),
    };
    // No preparo (09:55): o motor nasce, tica e leva a grade inteira sem relatar.
    const preparo = montar(gradeA(), comFatos);
    for (const t of [h('09:55'), h('10:00'), h('10:15')]) await preparo.ciclo(t);
    expect(preparo.runtime.motor).not.toBeNull();
    expect(preparo.central.falhas).toEqual([]);

    // Bem depois do fim (a live das 10:00 às 11:00; o serviço volta às 15:00): o motor fecha a grade no primeiro ciclo.
    const depois = montar(gradeL(), comFatos);
    await depois.ciclo(h('15:00'));
    expect(depois.runtime.motor).toBeNull();
    expect(depois.central.falhas).toEqual([]);

    // Logo depois do fim (A acabou às 10:30), com o vMix sem responder: a Rede Minas não entra e o motor segue, depois
    // dos primeiros ticks bons, tentando fechar a grade. Também não é um reinício no meio dela.
    const fechando = montar(gradeA(), comFatos);
    fechando.vmix.semRespostaEntre(h('10:00'), h('11:00'));
    await fechando.ciclo(h('10:40'));
    await fechando.ciclo(h('10:40') + 250);
    expect(fechando.runtime.motor).not.toBeNull();
    expect(fechando.central.falhas).toEqual([]);
  });

  it('sementes sem fatos, sem sementes, ou o segundo motor do mesmo processo: nenhum reinicioNaGrade', async () => {
    // No meio da grade (A vai das 10:00 às 10:30): o motor nasce e tica no mesmo ciclo.
    const semFatos = montar(gradeA(), { sementes: () => ({ fatos: [], avisosEmitidos: [], manual: false }) });
    const nulas = montar(gradeA(), { sementes: () => null });
    const ausentes = montar(gradeA());
    const quebradas = montar(gradeA(), {
      sementes: () => {
        throw new Error('banco fora');
      },
    });
    for (const caso of [semFatos, nulas, ausentes, quebradas]) {
      await caso.ciclo(h('10:15'));
      await caso.ciclo(h('10:15') + 250);
      expect(caso.runtime.motor).not.toBeNull();
      expect(caso.central.falhas).toEqual([]);
    }

    // A continuação da grade no mesmo processo: o motor do trecho novo nasce das sementes da data, que já têm os fatos
    // do primeiro trecho. Não é um reinício.
    let fatos: Fato[] = [];
    const { runtime, fonte, central, ciclo } = montar(grade([gravado('a', 30, '14:00')]), {
      sementes: () => ({ fatos, avisosEmitidos: [], manual: false }),
    });
    await ciclo(h('13:50'));
    await ciclo(h('14:00'));
    await ciclo(h('14:30'));
    expect(runtime.motor).toBeNull();
    fatos = [sinal('SRT-1', true, '14:10')];
    fonte.grade = grade([gravado('b', 30, '16:00')]);
    await ciclo(h('16:05'));
    await ciclo(h('16:05') + 250);
    expect(runtime.motor!.fatos()).toEqual(fatos);
    expect(central.falhas).toEqual([]);
  });
});

describe('Runtime — sementes, fatos e avisos guardados', () => {
  const liveComReserva = () => grade([live('L', 'SRT-1', '10:00', '11:00', { reserva: reserva('R', 30) })]);

  it('motor nasce com as sementes da data', async () => {
    const consultas: string[] = [];
    const { runtime, vmix, detectores, ciclo } = montar(liveComReserva(), {
      sementes: (data) => {
        consultas.push(data);
        return {
          fatos: [sinal('SRT-1', true, '10:00')],
          avisosEmitidos: [],
          manual: false,
        };
      },
    });
    await ciclo(h('10:30'));
    // A decisão do detector repete o sinal da semente: não vira fato novo.
    detectores[0].decidir('SRT-1', true, h('10:30'));
    await ciclo(h('10:30') + 250);

    expect(consultas).toEqual(['2026-11-29']);
    expect(runtime.motor!.fatos()).toEqual([sinal('SRT-1', true, '10:00')]);
    expect(noAr(vmix.chamadas)).toEqual(['10:30:00 noAr srt:SRT-1 corte pos:0']);
  });

  it('sementes ausentes, nulas ou que lançam: o motor nasce sem elas (e o erro vai para o log)', async () => {
    const ausente = montar(liveComReserva());
    await ausente.ciclo(h('10:30'));
    expect(ausente.runtime.motor!.fatos()).toEqual([]);

    const nula = montar(liveComReserva(), { sementes: () => null });
    await nula.ciclo(h('10:30'));
    expect(nula.runtime.motor!.fatos()).toEqual([]);
    expect(nula.linhas.filter((l) => l.startsWith('erro'))).toEqual([]);

    const quebrada = montar(liveComReserva(), {
      sementes: () => {
        throw new Error('banco fora');
      },
    });
    await quebrada.ciclo(h('10:30'));
    expect(quebrada.runtime.motor).not.toBeNull();
    expect(quebrada.runtime.motor!.fatos()).toEqual([]);
    expect(quebrada.runtime.motor!.manual).toBe(false);
    expect(quebrada.linhas).toContain(
      'erro: Grade de 2026-11-29: sementes não puderam ser lidas (banco fora); o motor nasce sem elas',
    );
  });

  it('ganchos que são métodos do objeto de dependências mantêm o `this` desse objeto', async () => {
    const vmix = new VmixFalso();
    const deps = {
      consultas: [] as string[],
      fonte: new FonteFalsa(liveComReserva()),
      portas: { vmix, gc: new GcFalso(), avisos: new AvisosFalsos() },
      vmix: new LeitorVmixFalso(vmix),
      criarDetector: (inputs: readonly string[], aoMudar: AoMudarSinal) => new DetectorFalso(inputs, aoMudar),
      central: null,
      log: { info: () => undefined, erro: () => undefined },
      sementes(data: string) {
        this.consultas.push(data);
        return null;
      },
    };
    await new Runtime(deps).ciclo(h('10:30'));
    expect(deps.consultas).toEqual(['2026-11-29']);
  });

  it('manual nas sementes: o motor nasce em manual e não comanda o vMix', async () => {
    const { runtime, vmix, gc, leitor, ciclo } = montar(grade([gravado('A', 30, '10:00')]), {
      sementes: () => ({ fatos: [], avisosEmitidos: [], manual: true }),
    });
    await ciclo(h('10:00'));
    await ciclo(h('10:00') + 250);
    await ciclo(h('10:05'));

    expect(runtime.motor!.manual).toBe(true);
    expect(vmix.chamadas).toEqual([]);
    expect(gc.chamadas).toEqual([]);
    expect(leitor.varreduras).toBe(0);
  });

  it('fatos novos vão para aoAcrescentarFatos com a data', async () => {
    const recebidos: Array<{ data: string; fatos: readonly Fato[] }> = [];
    const { detectores, ciclo } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
      aoAcrescentarFatos: (data, fatos) => recebidos.push({ data, fatos }),
    });
    await ciclo(h('09:58'));
    detectores[0].decidir('SRT-1', true, h('09:58:01'));
    // A mesma decisão de novo não é fato.
    detectores[0].decidir('SRT-1', true, h('09:58:02'));
    detectores[0].decidir('SRT-1', false, h('09:58:03'));

    expect(recebidos).toEqual([
      { data: '2026-11-29', fatos: [sinal('SRT-1', true, '09:58:01')] },
      { data: '2026-11-29', fatos: [sinal('SRT-1', false, '09:58:03')] },
    ]);
  });

  it('fato que nasce do tick (arquivo que falhou) também vai para aoAcrescentarFatos', async () => {
    const recebidos: Array<{ data: string; fatos: readonly Fato[] }> = [];
    const { vmix, ciclo } = montar(grade([gravado('A', 30, '10:00')]), {
      aoAcrescentarFatos: (data, fatos) => recebidos.push({ data, fatos }),
    });
    vmix.falharCarregar('C:/videos/A.mp4');
    await ciclo(h('09:58'));
    await ciclo(h('09:58:01'));
    expect(recebidos).toEqual([
      {
        data: '2026-11-29',
        fatos: [
          {
            tipo: 'arquivoFalhou',
            itemId: 'A',
            alvo: 'item',
            caminho: 'C:/videos/A.mp4',
            em: h('09:58:01'),
          },
        ],
      },
    ]);
  });

  it('aoAcrescentarFatos que lança: log uma vez por sequência e uma na volta; o fato fica no motor', async () => {
    let falhar = true;
    const { runtime, detectores, linhas, ciclo } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), {
      aoAcrescentarFatos: () => {
        if (falhar) throw new Error('disco cheio');
      },
    });
    await ciclo(h('09:58'));
    const doGancho = () => linhas.filter((l) => l.includes('Gancho de fatos'));

    // A decisão do detector (e o sinal que ela alimenta) não pode lançar por causa do gancho.
    expect(() => detectores[0].decidir('SRT-1', true, h('09:58:01'))).not.toThrow();
    expect(() => detectores[0].decidir('SRT-1', false, h('09:58:02'))).not.toThrow();
    expect(doGancho()).toEqual(['erro: Gancho de fatos falhou: disco cheio']);
    expect(runtime.motor!.fatos()).toEqual([sinal('SRT-1', true, '09:58:01'), sinal('SRT-1', false, '09:58:02')]);

    falhar = false;
    detectores[0].decidir('SRT-1', true, h('09:58:03'));
    expect(doGancho().slice(1)).toEqual(['info: Gancho de fatos voltou a funcionar']);
  });

  it('aoAcrescentarFatos que lança dentro do tick: o tick conclui e o ar segue', async () => {
    const { runtime, vmix, central, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30)]), {
      aoAcrescentarFatos: () => {
        throw new Error('disco cheio');
      },
    });
    vmix.falharCarregar('C:/videos/A.mp4');
    await ciclo(h('09:58'));
    await ciclo(h('09:58:01'));
    await ciclo(h('10:00'));

    expect(runtime.motor!.fatos()).toHaveLength(1);
    expect(linhas.filter((l) => l.includes('Tick do motor'))).toEqual([]);
    expect(linhas.filter((l) => l.includes('Gancho de fatos'))).toEqual(['erro: Gancho de fatos falhou: disco cheio']);
    // O tick das 10:00 aconteceu: sem A, B entra.
    expect(noAr(vmix.chamadas).slice(-1)).toEqual(['10:00:00 noAr carregado:B:item corte pos:0']);
    runtime.cuidarDoSinal(h('10:00:01'));
    expect(central.sinal).toEqual([true]);
  });

  it('avisos passam por aoAvisar antes da porta; aoAvisar que lança não impede o aviso', async () => {
    const aoAvisar = jest.fn((_data: string, _aviso: Aviso): void => {
      throw new Error('banco fora');
    });
    const { vmix, avisos, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00', { gravar: true })]), { aoAvisar });
    const enviar = jest.spyOn(avisos, 'enviar');
    vmix.falharGravacao();
    await ciclo(h('10:00'));
    await ciclo(h('10:30'));

    // Três avisos (a gravação que não respondeu ao iniciar e ao parar, e o resumo do fim): todos chegam à porta,
    // cada um depois do gancho, que lança em todos.
    const chaves = [`gravacao:${h('10:00')}`, `gravacao:${h('10:30')}`, 'resumo:2026-11-29'];
    expect(avisos.avisos.map((a) => a.chave)).toEqual(chaves);
    expect(aoAvisar.mock.calls.map(([data, aviso]) => [data, aviso.chave])).toEqual(
      chaves.map((chave) => ['2026-11-29', chave]),
    );
    expect(enviar).toHaveBeenCalledTimes(3);
    // A porta embrulhada repassa a data da grade como segundo argumento.
    expect(avisos.datas).toEqual(chaves.map(() => '2026-11-29'));
    for (let i = 0; i < 3; i++) {
      expect(aoAvisar.mock.invocationCallOrder[i]).toBeLessThan(enviar.mock.invocationCallOrder[i]);
    }
    // Uma linha só para a sequência de falhas.
    expect(linhas.filter((l) => l.includes('Gancho de avisos'))).toEqual(['erro: Gancho de avisos falhou: banco fora']);
    expect(linhas.filter((l) => l.includes('Tick do motor'))).toEqual([]);
  });

  it('aviso entregue ao gancho que não lança: a porta recebe o mesmo aviso, e a falha da porta segue ignorada', async () => {
    const recebidos: Aviso[] = [];
    const { vmix, avisos, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00', { gravar: true })]), {
      aoAvisar: (_data, aviso) => recebidos.push(aviso),
    });
    avisos.falharEnvio();
    vmix.falharGravacao();
    await ciclo(h('10:00'));
    await esvaziar();
    expect(recebidos).toEqual(avisos.avisos);
    expect(recebidos).toHaveLength(1);
    expect(linhas.filter((l) => l.startsWith('erro'))).toEqual([]);
  });
});

describe('Runtime — troca de grade em andamento', () => {
  const duasLives = () => grade([live('L1', 'SRT-1', '10:00', '11:00'), live('L2', 'SRT-2', '11:00', '12:00')]);

  it('trocarGrade sem motor da data: erro', async () => {
    const { runtime, gc, leitor, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    const nova = grade([gravado('A', 40, '10:00')]);
    // Antes do preparo (sem motor).
    expect(() => runtime.trocarGrade(nova, h('09:00'))).toThrow('nenhuma grade de 2026-11-29 em andamento');

    // Motor de outra data.
    await ciclo(h('09:50'));
    const deOutraData = grade([gravado('A', 30, '2026-11-30 10:00')], [], '2026-11-30');
    expect(() => runtime.trocarGrade(deOutraData, h('09:55'))).toThrow('nenhuma grade de 2026-11-30 em andamento');
    expect(runtime.motor!.grade.itens[0]).toEqual(gravado('A', 30, '10:00'));

    // Depois do fim (a data encerrou).
    await ciclo(h('10:30'));
    expect(runtime.motor).toBeNull();
    expect(() => runtime.trocarGrade(nova, h('10:31'))).toThrow('nenhuma grade de 2026-11-29 em andamento');
    expect(leitor.leituras).toBe(0);
    expect(gc.chamadas).toEqual([]);
  });

  it('trocarGrade com live nova: detector refeito com o input novo', async () => {
    const { runtime, leitor, detectores, ciclo, ler } = montar(grade([live('L1', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    expect(detectores.map((d) => d.inputs)).toEqual([['SRT-1']]);

    runtime.trocarGrade(duasLives(), h('09:55'));
    expect(runtime.motor!.grade).toEqual(duasLives());
    expect(detectores.map((d) => d.inputs)).toEqual([['SRT-1'], ['SRT-1', 'SRT-2']]);

    // A leitura seguinte vai para o detector novo, que alimenta o mesmo motor.
    await ler(h('09:56'));
    expect(detectores[0].observacoes).toEqual([]);
    expect(detectores[1].observacoes).toEqual([{ estado: leitor.estadoAtual, agora: h('09:56') }]);
    detectores[1].decidir('SRT-2', true, h('09:56:01'));
    expect(runtime.motor!.fatos()).toEqual([sinal('SRT-2', true, '09:56:01')]);
    expect(runtime.motor!.sinais()).toEqual([
      { input: 'SRT-1', presente: null },
      { input: 'SRT-2', presente: true },
    ]);
  });

  it('trocarGrade com os mesmos inputs, em outra ordem: o detector fica', async () => {
    const { runtime, detectores, ciclo } = montar(duasLives());
    await ciclo(h('09:50'));
    const invertida = grade([live('L2', 'SRT-2', '10:00', '11:00'), live('L1', 'SRT-1', '11:00', '12:00')]);
    runtime.trocarGrade(invertida, h('09:55'));
    expect(runtime.motor!.grade).toEqual(invertida);
    expect(detectores).toHaveLength(1);
  });

  it('trocarGrade que tira as lives: detector novo sem inputs, e os ticks não esperam por ele', async () => {
    const { runtime, vmix, detectores, ciclo } = montar(
      grade([live('L1', 'SRT-1', '10:00', '11:00'), gravado('A', 30)]),
    );
    await ciclo(h('09:50'));
    // O detector antigo nunca decide: o primeiro tick espera (a varredura de órfãos só sai depois dele).
    await ciclo(h('09:50:01'));
    expect(vmix.chamadas).toEqual([]);

    runtime.trocarGrade(grade([gravado('A', 30, '10:00')]), h('09:50:02'));
    expect(detectores.map((d) => d.inputs)).toEqual([['SRT-1'], []]);
    // O detector novo, sem inputs, já está pronto: o tick sai antes dos 5 s da espera.
    await ciclo(h('09:50:03'));
    expect(vmix.chamadas).toEqual(['09:50:03 removerOrfaos']);
  });

  it('trocarGrade: os ticks já liberados não voltam a esperar o detector novo', async () => {
    const { runtime, detectores, ciclo } = montar(grade([live('L1', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    const tick = jest.spyOn(runtime.motor!, 'tick');
    detectores[0].decidir('SRT-1', true, h('09:50:01'));
    await ciclo(h('09:50:01'));
    expect(tick).toHaveBeenCalledTimes(1);

    runtime.trocarGrade(duasLives(), h('09:50:02'));
    expect(detectores[1].pronto).toBe(false);
    // Dentro dos 5 s desde a criação, sem decisão do detector novo: se os ticks voltassem a esperar, não sairiam.
    await ciclo(h('09:50:03'));
    await ciclo(h('09:50:04'));
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it('trocarGrade recusada pelo motor: o erro passa para quem chamou e o detector fica', async () => {
    const { runtime, detectores, linhas, ciclo } = montar(duasLives());
    await ciclo(h('10:30'));
    const antes = runtime.motor!.grade;

    // L1 já começou: a edição mexeria no que está no ar.
    const mexe = grade([live('L1', 'SRT-1', '10:00', '10:50'), live('L3', 'SRT-3', '11:00', '12:00')]);
    expect(() => runtime.trocarGrade(mexe, h('10:30'))).toThrow(EdicaoRecusada);
    // Grade inválida.
    expect(() => runtime.trocarGrade(grade([gravado('A', 30)]), h('10:30'))).toThrow(/^grade inválida: /);

    expect(runtime.motor!.grade).toBe(antes);
    expect(detectores).toHaveLength(1);
    expect(linhas.filter((l) => l.startsWith('erro'))).toEqual([]);
  });

  it('trocarGrade com uma leitura em andamento no detector antigo: ela termina sozinha e a seguinte usa o novo', async () => {
    const { runtime, detectores, ciclo, ler } = montar(grade([live('L1', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    detectores[0].segurar = true;
    const lenta = ler(h('09:50:01'));
    await esvaziar();
    expect(detectores[0].observacoes).toHaveLength(1);

    runtime.trocarGrade(duasLives(), h('09:50:02'));
    expect(detectores).toHaveLength(2);
    // Com a leitura antiga ainda presa, a nova não sai (nunca duas leituras juntas).
    expect(await terminou(ler(h('09:50:02')))).toBe(true);
    expect(detectores[1].observacoes).toEqual([]);

    detectores[0].retidas[0].resolver();
    await lenta;
    await ler(h('09:50:03'));
    expect(detectores[0].observacoes).toHaveLength(1);
    expect(detectores[1].observacoes).toHaveLength(1);
  });

  describe('a edição que acaba a grade com ela em andamento (o motor já vinha ticando)', () => {
    const RESUMO = 'resumo:2026-11-29';
    const resumos = (avisos: AvisosFalsos) => avisos.avisos.filter((a) => a.chave === RESUMO);

    // A Rede Minas das 9h fica no ar até o B, das 14h. Sem o B, o último item é ela: a grade acaba às 9h, no passado.
    const comB = () => grade([gravado('A', 50, '08:00'), rede('R', '09:00'), gravado('B', 30, '14:00')]);
    const semB = () => grade([gravado('A', 50, '08:00'), rede('R', '09:00')]);

    it.each([['09:10'], ['12:00']])(
      'o operador apaga o que vem depois da Rede Minas já no ar, às %s: o ciclo seguinte ainda dá o tick, manda o resumo e encerra',
      async (hora) => {
        const { runtime, vmix, avisos, linhas, ciclo } = montar(comB());
        await ciclo(h('07:50'));
        await ciclo(h('08:00'));
        await ciclo(h('08:50'));
        await ciclo(h('09:00'));
        expect(noAr(vmix.chamadas).slice(-1)).toEqual(['09:00:00 noAr fixo:redeMinas corte pos:0']);
        expect(resumos(avisos)).toEqual([]);

        runtime.trocarGrade(semB(), h(hora));
        expect(runtime.motor!.grade).toEqual(semB());
        await ciclo(h(hora));

        const texto = resumos(avisos).map((a) => a.texto);
        expect(texto).toHaveLength(1);
        expect(texto[0]).toContain('fim da grade de 29/11: 2 itens, 2 ok, 0 com ocorrência');
        expect(runtime.motor).toBeNull();
        expect(linhas).toContain('info: Grade de 2026-11-29 encerrada');
        expect(runtime.trechoEncerrado('2026-11-29')).toBe('2026-11-29#A');
        // A Rede Minas já estava no ar: o tick da edição não corta de novo.
        expect(noAr(vmix.chamadas).filter((c) => c.startsWith(hms(h(hora))))).toEqual([]);
      },
    );

    it('o último item que o operador deixa é uma live que acabou há mais de 30 min, com a contingência no ar: corta para a Rede Minas e manda o resumo', async () => {
      // O L acaba às 9h; a sobra até o B, das 14h, é contingência. O vMix ficou na contingência (sem ciclos entre 8h e 9h40).
      const comLive = () => grade([live('L', 'SRT-1', '08:00', '09:00'), gravado('B', 30, '14:00')]);
      const soLive = () => grade([live('L', 'SRT-1', '08:00', '09:00')]);
      const { runtime, vmix, avisos, detectores, ciclo } = montar(comLive());
      await ciclo(h('07:50'));
      detectores[0].decidir('SRT-1', false, h('07:50:01'));
      await ciclo(h('08:00:05'));
      expect(noAr(vmix.chamadas).slice(-1)).toEqual(['08:00:05 noAr fixo:contingencia corte pos:0']);

      runtime.trocarGrade(soLive(), h('09:40'));
      await ciclo(h('09:40'));

      // O ar não fica na contingência: o tick põe a Rede Minas e só depois o runtime encerra.
      expect(noAr(vmix.chamadas).slice(-1)).toEqual(['09:40:00 noAr fixo:redeMinas corte pos:0']);
      expect(resumos(avisos)).toHaveLength(1);
      expect(resumos(avisos)[0].texto).toContain('fim da grade de 29/11:');
      expect(runtime.motor).toBeNull();
    });
  });

  it('dataEmAndamento: a data do motor corrente, ou null fora da grade', async () => {
    const { runtime, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    expect(runtime.dataEmAndamento).toBeNull();
    await ciclo(h('09:49'));
    expect(runtime.dataEmAndamento).toBeNull();
    await ciclo(h('09:50'));
    expect(runtime.dataEmAndamento).toBe('2026-11-29');
    await ciclo(h('10:00'));
    await ciclo(h('10:30'));
    expect(runtime.motor).toBeNull();
    expect(runtime.dataEmAndamento).toBeNull();
  });
});

describe('Runtime — o que a tela "No ar" lê', () => {
  it('gravandoEm: o último estado lido vale 15 s', async () => {
    const { runtime, leitor, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:55'));
    leitor.estadoAtual = { ...estadoVmix(), gravando: true };
    const t = h('10:00');
    await ler(t);
    expect(runtime.gravandoEm(t + 1_000)).toBe(true);
    // Uma leitura presa num snapshot (~5,5 s, live sem sinal) não apaga o que se sabe da gravação.
    expect(runtime.gravandoEm(t + 5_500)).toBe(true);
    expect(runtime.gravandoEm(t + 14_000)).toBe(true);
    expect(runtime.gravandoEm(t + 15_000)).toBe(true);
    expect(runtime.gravandoEm(t + 15_001)).toBeNull();

    // A leitura seguinte troca o valor; a que falha não renova o último.
    leitor.estadoAtual = estadoVmix();
    await ler(t + 16_000);
    expect(runtime.gravandoEm(t + 16_000)).toBe(false);
    leitor.falhaLeitura = new Error('vMix fora');
    await ler(t + 17_000);
    expect(runtime.gravandoEm(t + 31_000)).toBe(false);
    expect(runtime.gravandoEm(t + 31_001)).toBeNull();
  });

  it('gravandoEm antes de qualquer leitura: null', async () => {
    const { runtime, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    expect(runtime.gravandoEm(h('10:00'))).toBeNull();
    await ciclo(h('09:55'));
    expect(runtime.gravandoEm(h('09:55'))).toBeNull();
  });

  it('preparoMs: o configurado, ou 10 min', () => {
    expect(montar(null).runtime.preparoMs).toBe(600_000);
    expect(montar(null, { preparoMs: 120_000 }).runtime.preparoMs).toBe(120_000);
  });
});

describe('Runtime — o vigia do vMix', () => {
  const gradeA = () => grade([gravado('A', 30, '10:00')]);
  const aviso = (): Aviso => ({
    chave: `vmix:inicio:${h('10:05')}`,
    tipo: 'vmixFora',
    texto: '10h05 — vMix fechou → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
    em: h('10:05'),
  });

  it('sem vigia: nada muda (os testes que já existem passam)', async () => {
    const { runtime, vmix, leitor, ciclo, ler } = montar(gradeA());
    expect(runtime.estadoDoVigia()).toBeNull();
    await ciclo(h('09:50'));
    for (let t = h('09:50'); t <= h('09:51'); t += 250) {
      await ler(t);
      await expect(runtime.vigiar(t)).resolves.toBeUndefined();
    }
    expect(runtime.estadoDoVigia()).toBeNull();
    // Só o que o motor faz (a varredura depois do primeiro tick) e as leituras do laço de sinais.
    expect(vmix.chamadas).toEqual(['09:50:00 removerOrfaos']);
    expect(leitor.leituras).toBe(241);
    expect(leitor.esquecimentos).toBe(0);
  });

  it('o vigia só é chamado com motor, com a última leitura boa (ou a criação do motor) e o manual', async () => {
    const vigia = new VigiaFalso();
    const { runtime, leitor, ciclo, ler } = montar(gradeA(), { vigia });
    // Sem motor, o vigia não é chamado.
    await runtime.vigiar(h('09:49'));
    expect(vigia.passos).toEqual([]);

    // R7: o vigia só passa a vigiar o motor quando a primeira tentativa de leitura dele termina (deu certo ou não).
    await ciclo(h('09:50'));
    await runtime.vigiar(h('09:50') + 250);
    expect(vigia.passos).toEqual([]);

    // A primeira leitura falhou: "a última resposta" é a criação do motor menos o silêncio que abre a falta (R5). O vMix
    // ainda não respondeu a este motor, e o vigia olha desde o primeiro passo.
    leitor.falhaLeitura = new Error('vMix fora');
    await ler(h('09:50') + 250);
    await runtime.vigiar(h('09:50') + 500);
    expect(vigia.passos).toHaveLength(1);
    expect(vigia.ultimo.agora).toBe(h('09:50') + 500);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(h('09:50') - OLHAR_APOS_MS);
    expect(vigia.ultimo.manual).toBe(false);

    // Depois: o instante da última leitura que deu certo.
    leitor.falhaLeitura = null;
    await ler(h('09:50:01'));
    await runtime.vigiar(h('09:50:01') + 500);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(h('09:50:01'));
    leitor.falhaLeitura = new Error('vMix fora');
    await ler(h('09:50:02'));
    await runtime.vigiar(h('09:50:02') + 500);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(h('09:50:01'));

    // O manual é o do motor.
    runtime.motor!.assumirManual();
    await runtime.vigiar(h('09:50:03'));
    expect(vigia.ultimo.manual).toBe(true);
    runtime.motor!.retomar();
    await runtime.vigiar(h('09:50:04'));
    expect(vigia.ultimo.manual).toBe(false);
    expect(vigia.passos).toHaveLength(5);
  });

  it('o contexto: "o que está no ar" sai da linha do motor, no instante do passo', async () => {
    const vigia = new VigiaFalso();
    const { runtime, ciclo, ler } = montar(gradeA(), { vigia });
    await ciclo(h('09:50'));
    await ler(h('09:50'));
    await runtime.vigiar(h('09:55'));
    expect(vigia.ultimo.ctx.noAr()).toBe('Rede Minas no ar');
    await ciclo(h('10:00'));
    await runtime.vigiar(h('10:05'));
    expect(vigia.ultimo.ctx.noAr()).toBe('A no ar');

    // O manual do contexto segue o motor, mesmo no meio de um passo que demora.
    expect(vigia.ultimo.ctx.manual).toBe(false);
    runtime.motor!.assumirManual();
    expect(vigia.ultimo.ctx.manual).toBe(true);
  });

  it('a leitura boa de um motor não vale para o motor seguinte', async () => {
    const vigia = new VigiaFalso();
    const { runtime, fonte, leitor, ciclo, ler } = montar(gradeA(), { vigia });
    await ciclo(h('09:50'));
    await ler(h('09:50:01'));
    await ciclo(h('10:00'));
    await ciclo(h('10:30'));
    expect(runtime.motor).toBeNull();

    fonte.grade = grade([gravado('B', 30, '2026-11-30 10:00')], [], '2026-11-30');
    await ciclo(h('2026-11-30 09:50'));
    expect(runtime.motor).not.toBeNull();
    // A primeira leitura do motor novo falha: vale a criação dele, não a leitura boa do motor anterior.
    leitor.falhaLeitura = new Error('vMix fora');
    await ler(h('2026-11-30 09:50') + 250);
    await runtime.vigiar(h('2026-11-30 09:50') + 500);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(h('2026-11-30 09:50') - OLHAR_APOS_MS);
  });

  it('um detector preso por mais de 15 s não cega o vigia: passado o prazo, o silêncio volta a contar do último passo dentro dele', async () => {
    const vigia = new VigiaFalso();
    const { runtime, detectores, ciclo, ler } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]), { vigia });
    await ciclo(h('09:55'));
    const t0 = h('09:55:01');
    await ler(t0);
    detectores[0].segurar = true;
    const lendo = ler(t0 + 250);
    await esvaziar();
    expect(detectores[0].retidas).toHaveLength(1);

    // Dentro do prazo, o vMix conta como respondendo agora. Passado o prazo (15 s), a última resposta fica no último passo
    // do vigia dentro dele, e a partir daí o silêncio volta a contar: o detector preso não cega o vigia para sempre.
    await runtime.vigiar(t0 + 250 + 15_000);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(t0 + 250 + 15_000);
    await runtime.vigiar(t0 + 250 + 15_500);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(t0 + 250 + 15_000);
    await runtime.vigiar(t0 + 250 + 17_000);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(t0 + 250 + 15_000);

    detectores[0].segurar = false;
    detectores[0].retidas[0].resolver();
    await lendo;
    await runtime.vigiar(t0 + 250 + 17_500);
    expect(vigia.ultimo.ctx.ultimaRespostaEm).toBe(t0 + 250 + 15_000);
  });

  it('aoVoltar: esquece os inputs e o próximo ciclo refaz o ar pelo relógio e varre os órfãos', async () => {
    const vigia = new VigiaFalso();
    const { runtime, vmix, leitor, ciclo, ler } = montar(gradeA(), { vigia });
    await ciclo(h('09:50'));
    await ciclo(h('10:00'));
    await ciclo(h('10:05'));
    await ler(h('10:05'));
    expect(leitor.varreduras).toBe(1);
    const motor = runtime.motor!;
    const desconhecido = jest.spyOn(motor, 'estadoDesconhecido');
    await runtime.vigiar(h('10:05'));
    const antes = vmix.chamadas.length;

    // O esquecimento passa pela fila do adaptador: o motor só é avisado depois que ele termina.
    leitor.segurarEsquecimentos = true;
    const voltando = vigia.ultimo.ctx.aoVoltar();
    await esvaziar();
    await ciclo(h('10:05') + 250);
    expect(desconhecido).not.toHaveBeenCalled();
    expect(leitor.esquecimentos).toBe(0);
    leitor.esquecimentosRetidos[0].resolver();
    await voltando;
    expect(leitor.esquecimentos).toBe(1);
    // Nada ao vMix até aqui: quem refaz o ar é o ciclo.
    expect(vmix.chamadas).toHaveLength(antes);

    await ciclo(h('10:05') + 500);
    expect(desconhecido).toHaveBeenCalledTimes(1);
    expect(vmix.chamadas.slice(antes)).toEqual([
      '10:05:00 carregar A:item C:/videos/A.mp4',
      '10:05:00 noAr carregado:A:item corte pos:300500',
      '10:05:00 gravacao parar',
      '10:05:00 removerOrfaos',
    ]);
    expect(leitor.varreduras).toBe(2);
  });

  it('aviso do vigia vai ao aoAvisar com a data e à porta de avisos', async () => {
    const vigia = new VigiaFalso();
    const aoAvisar = jest.fn((_data: string, _aviso: Aviso): void => undefined);
    const { runtime, avisos, ciclo, ler } = montar(gradeA(), { vigia, aoAvisar });
    const enviar = jest.spyOn(avisos, 'enviar');
    await ciclo(h('09:50'));
    await ler(h('09:50'));
    await runtime.vigiar(h('10:05'));

    vigia.ultimo.ctx.avisar(aviso());
    await esvaziar();
    expect(aoAvisar.mock.calls).toEqual([['2026-11-29', aviso()]]);
    expect(avisos.avisos).toEqual([aviso()]);
    // O gancho (que grava o evento da data) vem antes da porta de avisos.
    expect(aoAvisar.mock.invocationCallOrder[0]).toBeLessThan(enviar.mock.invocationCallOrder[0]);
  });

  it('o aviso do vigia chega à porta com a data da grade', async () => {
    const vigia = new VigiaFalso();
    const { runtime, avisos, ciclo, ler } = montar(gradeA(), { vigia });
    await ciclo(h('09:50'));
    await ler(h('09:50'));
    await runtime.vigiar(h('10:05'));

    vigia.ultimo.ctx.avisar(aviso());
    await esvaziar();
    expect(avisos.avisos).toEqual([aviso()]);
    expect(avisos.datas).toEqual(['2026-11-29']);
  });

  it('aviso do vigia que a porta recusa vai ao log, e o vigia nem fica sabendo', async () => {
    const vigia = new VigiaFalso();
    const { runtime, avisos, linhas, ciclo, ler } = montar(gradeA(), { vigia });
    avisos.falharEnvio();
    await ciclo(h('09:50'));
    await ler(h('09:50'));
    await runtime.vigiar(h('10:05'));

    expect(() => vigia.ultimo.ctx.avisar(aviso())).not.toThrow();
    await esvaziar();
    expect(avisos.avisos).toEqual([aviso()]);
    expect(linhas).toContain(`erro: Aviso do vigia do vMix não saiu: falha simulada: aviso ${aviso().chave}`);
  });

  it('fim da grade chama fimDaGrade; estadoDoVigia é null fora da grade e em manual', async () => {
    const vigia = new VigiaFalso();
    vigia.situacao = { situacao: 'reabrindo', desde: h('10:05'), tentativas: 1 };
    const { runtime, ciclo } = montar(gradeA(), { vigia });
    expect(runtime.estadoDoVigia()).toBeNull();

    await ciclo(h('09:50'));
    expect(runtime.estadoDoVigia()).toEqual({ situacao: 'reabrindo', desde: h('10:05'), tentativas: 1 });
    runtime.motor!.assumirManual();
    expect(runtime.estadoDoVigia()).toBeNull();
    runtime.motor!.retomar();
    expect(runtime.estadoDoVigia()).not.toBeNull();

    await ciclo(h('10:00'));
    expect(vigia.fins).toBe(0);
    await ciclo(h('10:30'));
    expect(runtime.motor).toBeNull();
    expect(vigia.fins).toBe(1);
    expect(runtime.estadoDoVigia()).toBeNull();
    // A data encerrada não volta: nenhum fim a mais.
    await ciclo(h('10:31'));
    expect(vigia.fins).toBe(1);
  });

  it('vigiar nunca rejeita: um passo que lança vai ao log, uma vez por sequência', async () => {
    const vigia = new VigiaFalso();
    const { runtime, linhas, ciclo, ler } = montar(gradeA(), { vigia });
    await ciclo(h('09:50'));
    await ler(h('09:50'));
    vigia.falha = new Error('estourou');
    await expect(runtime.vigiar(h('09:51'))).resolves.toBeUndefined();
    await expect(runtime.vigiar(h('09:51') + 500)).resolves.toBeUndefined();
    expect(linhas.filter((l) => l.includes('Vigia do vMix'))).toEqual(['erro: Vigia do vMix falhou: estourou']);

    vigia.falha = null;
    await runtime.vigiar(h('09:52'));
    expect(linhas).toContain('info: Vigia do vMix voltou a funcionar');
  });
});

describe('Runtime — o vigia de verdade, com o Windows falso', () => {
  type Olhar = Awaited<ReturnType<OlharDoWindows['olhar']>>;

  /** O Windows roteirizado por instante; a tarefa que reabre o vMix só fica anotada. */
  class WindowsFalso implements OlharDoWindows {
    agora: Instante = 0;
    mostra: (t: Instante) => Olhar = () => ({ processo: null, usuarioNoConsole: true });
    readonly disparos: Instante[] = [];
    readonly olhares: Instante[] = [];

    async olhar(): Promise<Olhar> {
      this.olhares.push(this.agora);
      return this.mostra(this.agora);
    }

    async dispararTarefa(): Promise<void> {
      this.disparos.push(this.agora);
    }
  }

  /** Um runtime com o vigia real; "ligar a saída externa" liga a de `leitor.estadoAtual`, como o vMix. */
  function montarComVigia(g: GradeDoDia) {
    const windows = new WindowsFalso();
    const saidas: Instante[] = [];
    let relogio: Instante = 0;
    let leitor!: ReturnType<typeof montar>['leitor'];
    const real = new VigiaDoVmix({
      windows,
      vmix: {
        estado: () => leitor.estado(),
        ligarSaidaExterna: async () => {
          saidas.push(relogio);
          leitor.estadoAtual = { ...leitor.estadoAtual, externo: true };
        },
      },
      log: registradorMudo,
    });
    /** O que cada passo recebeu como "última resposta do vMix". */
    const passos: Array<{ agora: Instante; ultimaRespostaEm: Instante }> = [];
    const vigia = {
      passo: (agora: Instante, ctx: ContextoDoVigia) => {
        passos.push({ agora, ultimaRespostaEm: ctx.ultimaRespostaEm });
        return real.passo(agora, ctx);
      },
      estado: () => real.estado(),
      fimDaGrade: () => real.fimDaGrade(),
    };
    const m = montar(g, { vigia });
    leitor = m.leitor;
    /** Um passo de 250 ms do serviço: o ciclo, a leitura e, a cada 500 ms, o vigia (como os três laços reais). */
    async function passo(t: Instante): Promise<void> {
      relogio = t;
      windows.agora = t;
      await m.ciclo(t);
      await m.ler(t);
      if ((t / 250) % 2 === 0) await m.runtime.vigiar(t);
    }
    async function rodar(de: Instante, ate: Instante): Promise<void> {
      for (let t = de; t <= ate; t += 250) await passo(t);
    }
    return { ...m, windows, saidas, passos, passo, rodar };
  }

  it('cenário: vMix trava no meio de um gravado, a tarefa sai aos 30 s, o vMix volta sem o input PO· → o gravado volta ao ar na posição do relógio', async () => {
    const c = montarComVigia(grade([gravado('A', 30, '10:00')]));
    const { runtime, windows, leitor, vmix, avisos } = c;
    // O vMix que abriu às 9h: o vigia o conhece (aprende o PID) enquanto ele responde.
    const aberto = { pid: 100, inicio: h('09:00') };
    windows.mostra = (t) => ({ processo: t < h('10:10:35') ? aberto : { pid: 200, inicio: h('10:10:35') }, usuarioNoConsole: true });
    await c.ciclo(h('09:50'));
    await c.ciclo(h('10:00'));
    await c.rodar(h('10:09:30'), h('10:09:59') + 750);
    expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);
    expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
    const antes = vmix.chamadas.length;

    // 10:10:00: o vMix trava (a leitura falha), com o processo aberto. Aos 30 s sem resposta, o vigia dispara a tarefa.
    leitor.falhaLeitura = new Error('vMix sem resposta');
    await c.rodar(h('10:10:00'), h('10:10:29') + 750);
    expect(windows.disparos).toEqual([]);
    expect(runtime.estadoDoVigia()).toMatchObject({ situacao: 'semResposta', tentativas: 0 });
    await c.rodar(h('10:10:30'), h('10:10:30') + 250);
    expect(windows.disparos).toEqual([h('10:10:30')]);
    expect(runtime.estadoDoVigia()).toMatchObject({ situacao: 'reabrindo', tentativas: 1 });
    expect(avisos.avisos.map((a) => a.texto)).toEqual([
      '10h10 — vMix sem resposta há 30 s → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
    ]);
    // O vigia só dispara a tarefa e espera: o motor segue com os ticks, sem refazer nada ainda.
    expect(noAr(vmix.chamadas.slice(antes))).toEqual([]);

    // A tarefa fechou e abriu o vMix (processo novo às 10:10:35), que responde às 10:10:41 sem o input PO· e sem a SDI.
    await c.rodar(h('10:10:30') + 500, h('10:10:40') + 750);
    expect(leitor.esquecimentos).toBe(0);
    leitor.falhaLeitura = null;
    leitor.estadoAtual = { ...estadoVmix(), externo: false };
    await c.rodar(h('10:10:41'), h('10:10:45'));

    // A SDI religou, o adaptador esqueceu os inputs, e o motor refez o ar pelo relógio: o gravado volta na posição dele.
    expect(c.saidas.length).toBeGreaterThanOrEqual(1);
    expect(leitor.esquecimentos).toBe(1);
    expect(windows.disparos).toEqual([h('10:10:30')]);
    expect(runtime.estadoDoVigia()).toMatchObject({ situacao: 'ok', tentativas: 0 });
    const refeito = vmix.chamadas.slice(antes);
    expect(refeito).toEqual([
      '10:10:41 carregar A:item C:/videos/A.mp4',
      expect.stringMatching(/^10:10:41 noAr carregado:A:item corte pos:6\d{5}$/),
      '10:10:41 gravacao parar',
      '10:10:41 removerOrfaos',
    ]);
    expect(avisos.avisos.map((a) => a.texto)).toEqual([
      '10h10 — vMix sem resposta há 30 s → reabrindo o vMix; sem vMix, nada vai ao ar até ele voltar',
      expect.stringMatching(/^10h10 — vMix reaberto em \d+ s, saída SDI religada → no ar: A no ar$/),
    ]);
    expect(avisos.avisos.map((a) => a.chave)).toEqual([
      `vmix:inicio:${h('10:09:59') + 750}`,
      `vmix:voltou:${h('10:09:59') + 750}`,
    ]);
  });

  it('serviço que sobe no meio da grade com o vMix ainda abrindo: liga a SDI e retoma uma vez, sem disparar a tarefa', async () => {
    const c = montarComVigia(grade([gravado('A', 30, '10:00')]));
    const { runtime, windows, leitor, avisos } = c;
    // O vMix abriu às 10:04:50 (o processo é novo: está carregando o preset) e só responde às 10:05:04.
    windows.mostra = () => ({ processo: { pid: 300, inicio: h('10:04:50') }, usuarioNoConsole: true });
    leitor.falhaLeitura = new Error('vMix sem resposta');
    leitor.estadoAtual = { ...estadoVmix(), externo: false };

    await c.rodar(h('10:05:00'), h('10:05:03') + 750);
    // Sem leitura boa, o vigia olha desde o primeiro passo: o vMix está abrindo.
    expect(runtime.estadoDoVigia()).toMatchObject({ situacao: 'abrindo', tentativas: 0 });
    expect(leitor.esquecimentos).toBe(0);

    leitor.falhaLeitura = null;
    await c.rodar(h('10:05:04'), h('10:05:10'));
    expect(windows.disparos).toEqual([]);
    expect(c.saidas).toHaveLength(1);
    expect(leitor.esquecimentos).toBe(1);
    expect(runtime.estadoDoVigia()).toMatchObject({ situacao: 'ok', tentativas: 0 });
    expect(avisos.avisos.map((a) => a.texto)).toEqual(['10h05 — vMix aberto, saída SDI religada → no ar: A no ar']);
  });

  it('cenário: reboot de madrugada, o vMix abriu sozinho com a saída externa desligada → no preparo, o vigia a liga uma vez e avisa, sem falta e sem refazer o ar', async () => {
    const c = montarComVigia(grade([gravado('A', 30, '10:00')]));
    const { runtime, windows, leitor, avisos } = c;
    // A tarefa de logon abriu o vMix às 3h12, depois do reboot; ele responde, mas com a SDI desligada (spike S6).
    windows.mostra = () => ({ processo: { pid: 500, inicio: h('03:12') }, usuarioNoConsole: true });
    leitor.estadoAtual = { ...estadoVmix(), externo: false };

    await c.rodar(h('09:50'), h('09:52'));

    // O primeiro passo do vigia (depois da primeira leitura) liga; o seguinte confere e avisa.
    expect(c.saidas).toEqual([h('09:50')]);
    expect(avisos.avisos).toEqual([
      {
        chave: `vmix:saidaExterna:${h('09:50')}`,
        tipo: 'vmixSdiLigada',
        texto: '09h50 — a saída externa (SDI) do vMix estava desligada; liguei',
        em: h('09:50') + 500,
      },
    ]);
    expect(windows.disparos).toEqual([]);
    expect(leitor.esquecimentos).toBe(0);
    expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
  });

  it('o contexto do vigia leva a saída externa da última leitura boa do motor (null antes da primeira)', async () => {
    const vigia = new VigiaFalso();
    const { runtime, leitor, ciclo, ler } = montar(grade([gravado('A', 30, '10:00')]), { vigia });
    await ciclo(h('09:50'));
    leitor.falhaLeitura = new Error('vMix fora');
    await ler(h('09:50') + 250);
    await runtime.vigiar(h('09:50') + 500);
    expect(vigia.ultimo.ctx.externo).toBeNull();

    leitor.falhaLeitura = null;
    leitor.estadoAtual = { ...estadoVmix(), externo: false };
    await ler(h('09:50:01'));
    await runtime.vigiar(h('09:50:01') + 500);
    expect(vigia.ultimo.ctx.externo).toBe(false);

    // Uma leitura que falha não apaga o que a última boa disse.
    leitor.falhaLeitura = new Error('vMix fora');
    await ler(h('09:50:02'));
    await runtime.vigiar(h('09:50:02') + 500);
    expect(vigia.ultimo.ctx.externo).toBe(false);

    leitor.falhaLeitura = null;
    // Lida na hora em que o vigia pergunta, como o manual.
    leitor.estadoAtual = { ...estadoVmix(), externo: true };
    await ler(h('09:50:03'));
    expect(vigia.ultimo.ctx.externo).toBe(true);
  });

  // R6(a): a leitura do runtime fica presa no detector (snapshot de uma live sem sinal, até ~5,5 s) e não há leitura nova
  // do estado nesse tempo; o vMix que respondeu no começo dela não pode virar "calado".
  describe('detector ocupado', () => {
    const preparoDeLive = () => grade([live('L', 'SRT-1', '10:00', '11:00')]);
    const vMixAberto = { processo: { pid: 100, inicio: h('09:00') }, usuarioNoConsole: true };

    /** O vMix respondendo há alguns segundos e o vigia já com o PID dele (a partir de 09:55:05 o detector prende). */
    async function prepararPreparo() {
      const c = montarComVigia(preparoDeLive());
      c.windows.mostra = () => vMixAberto;
      await c.ciclo(h('09:55'));
      c.detectores[0].decidir('SRT-1', false, h('09:55'));
      await c.rodar(h('09:55'), h('09:55:05'));
      expect(c.windows.olhares).toHaveLength(1);
      return c;
    }

    it('vMix respondendo durante uma leitura de ~5 s no detector: o vigia nunca vê silêncio, não olha o Windows e a situação segue ok', async () => {
      const c = await prepararPreparo();
      const { runtime, windows, detectores, passos } = c;
      const antes = passos.length;

      detectores[0].segurar = true;
      const t0 = h('09:55:05') + 250;
      const lendo = c.ler(t0);
      await esvaziar();
      expect(detectores[0].retidas).toHaveLength(1);
      for (let s = 0.5; s <= 5; s += 0.5) {
        const t = t0 + s * 1000;
        windows.agora = t;
        await runtime.vigiar(t);
        expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
      }

      const durante = passos.slice(antes);
      expect(durante).toHaveLength(10);
      for (const p of durante) expect(p.agora - p.ultimaRespostaEm).toBeLessThan(OLHAR_APOS_MS);
      expect(windows.olhares).toHaveLength(1);
      expect(windows.disparos).toEqual([]);

      detectores[0].segurar = false;
      detectores[0].retidas[0].resolver();
      await lendo;
    });

    it('o vMix para de responder logo depois de uma detecção: a falta abre como antes, contada da última resposta vista', async () => {
      const c = await prepararPreparo();
      const { runtime, windows, detectores, leitor, passos } = c;

      detectores[0].segurar = true;
      const t0 = h('09:55:05') + 250;
      const lendo = c.ler(t0);
      await esvaziar();
      for (const s of [3_000, 5_000]) {
        windows.agora = t0 + s;
        await runtime.vigiar(t0 + s);
        expect(passos.at(-1)!.ultimaRespostaEm).toBe(t0 + s);
      }

      // A detecção termina aos 5 s e, daí em diante, o vMix não responde mais: a última resposta é a do último passo
      // dentro da detecção, e o silêncio só passa dos 2 s dois segundos depois dela.
      detectores[0].segurar = false;
      detectores[0].retidas[0].resolver();
      await lendo;
      leitor.falhaLeitura = new Error('vMix sem resposta');
      await c.ler(t0 + 5_250);
      windows.agora = t0 + 5_500;
      await runtime.vigiar(t0 + 5_500);
      expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
      expect(windows.olhares).toHaveLength(1);

      windows.agora = t0 + 7_000;
      await runtime.vigiar(t0 + 7_000);
      expect(passos.at(-1)).toEqual({ agora: t0 + 7_000, ultimaRespostaEm: t0 + 5_000 });
      expect(runtime.estadoDoVigia()).toEqual({ situacao: 'semResposta', desde: t0 + 5_000, tentativas: 0 });
      expect(windows.olhares).toHaveLength(2);
    });

    // Fix round 1: o `finally` do detector limpa a detecção, e a leitura seguinte só chega até 250 ms depois; nesse
    // intervalo o vigia não pode cair na leitura de ~5 s atrás.
    it('logo depois da detecção, antes da leitura seguinte, o vigia não vê silêncio e não olha o Windows', async () => {
      const c = await prepararPreparo();
      const { runtime, windows, detectores, passos } = c;

      detectores[0].segurar = true;
      const t0 = h('09:55:05') + 250;
      const lendo = c.ler(t0);
      await esvaziar();
      for (let s = 0.5; s <= 5; s += 0.5) {
        windows.agora = t0 + s * 1000;
        await runtime.vigiar(t0 + s * 1000);
      }
      detectores[0].segurar = false;
      detectores[0].retidas[0].resolver();
      await lendo;

      // Nenhuma leitura nova ainda (a próxima sai no próximo tick de 250 ms).
      windows.agora = t0 + 5_100;
      await runtime.vigiar(t0 + 5_100);
      const passo = passos.at(-1)!;
      expect(passo.agora).toBe(t0 + 5_100);
      expect(passo.agora - passo.ultimaRespostaEm).toBeLessThan(OLHAR_APOS_MS);
      expect(windows.olhares).toHaveLength(1);
      expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });
    });
  });

  // R7: o vigia só vigia o motor depois que a primeira tentativa de leitura dele terminou (deu certo ou não). Sem isso,
  // a conta de R5 (criação do motor menos 2 s) abria uma falta falsa em todo início cuja primeira leitura ainda não tinha
  // chegado, que é o caso comum: a primeira leitura sai até 250 ms depois do motor, e o primeiro passo do vigia, 500 ms.
  describe('primeira leitura do motor (R7)', () => {
    const vMixAberto = { processo: { pid: 100, inicio: h('09:00') }, usuarioNoConsole: true };
    const t0 = h('09:55');

    it('início normal: o primeiro passo do vigia vem antes da primeira leitura, que dá certo: só o olhar que aprende o PID, e nunca semResposta', async () => {
      const c = montarComVigia(grade([gravado('A', 30, '10:00')]));
      const { runtime, windows, leitor, passos } = c;
      windows.mostra = () => vMixAberto;
      await c.ciclo(t0);
      leitor.segurarLeituras = true;
      const lendo = c.ler(t0 + 250);
      await esvaziar();

      // O primeiro passo chega com a primeira leitura ainda no ar: nada acontece (nem o vigia é chamado).
      await runtime.vigiar(t0 + 500);
      expect(passos).toEqual([]);
      expect(windows.olhares).toEqual([]);
      expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });

      // A leitura chega e dá certo: daí em diante o vMix responde, e o vigia só aprende o PID dele.
      leitor.segurarLeituras = false;
      leitor.leiturasRetidas[0].resolver();
      await lendo;
      for (let t = t0 + 500; t <= t0 + 10_000; t += 250) {
        await c.passo(t);
        expect(runtime.estadoDoVigia()?.situacao).toBe('ok');
      }
      expect(windows.olhares).toHaveLength(1);
      expect(windows.disparos).toEqual([]);
      expect(c.avisos.avisos).toEqual([]);
    });

    it('início em que a primeira leitura demora ~2 s e falha: o vigia espera até lá e então abre a falta (a conta de R5)', async () => {
      const c = montarComVigia(grade([gravado('A', 30, '10:00')]));
      const { runtime, windows, leitor, passos } = c;
      windows.mostra = () => vMixAberto;
      await c.ciclo(t0);
      leitor.segurarLeituras = true;
      const lendo = c.ler(t0 + 250);
      await esvaziar();

      for (let s = 500; s <= 2_000; s += 500) {
        windows.agora = t0 + s;
        await runtime.vigiar(t0 + s);
      }
      expect(passos).toEqual([]);
      expect(windows.olhares).toEqual([]);
      expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });

      // A leitura falha (como o timeout do cliente do vMix): o vigia olha desde o primeiro passo, contando da criação do
      // motor menos 2 s.
      leitor.falhaLeitura = new Error('vMix sem resposta em 2000 ms');
      leitor.segurarLeituras = false;
      leitor.leiturasRetidas[0].resolver();
      await lendo;
      windows.agora = t0 + 2_250;
      await runtime.vigiar(t0 + 2_250);
      expect(passos).toEqual([{ agora: t0 + 2_250, ultimaRespostaEm: t0 - OLHAR_APOS_MS }]);
      expect(windows.olhares).toEqual([t0 + 2_250]);
      expect(runtime.estadoDoVigia()).toEqual({ situacao: 'semResposta', desde: t0 - OLHAR_APOS_MS, tentativas: 0 });
    });
  });
});

describe('Runtime — laços reais', () => {
  /** Grade com um gravado de 30 min que começa `deslocamentoMs` depois de agora (relógio real). */
  const gradeReal = (deslocamentoMs: number) =>
    grade([gravado('A', 30, undefined, { inicio: { tipo: 'fixo', horario: Date.now() + deslocamentoMs } })]);

  it('leitura lenta (snapshot de 3 s) não atrasa o ciclo', async () => {
    const { runtime, detectores } = montar(gradeReal(60_000));
    await runtime.ciclo(Date.now());
    const tick = jest.spyOn(runtime.motor!, 'tick');
    detectores[0].segurar = true;
    runtime.iniciar();
    try {
      await dormir(1_100);
      expect(detectores[0].observacoes).toHaveLength(1);
      expect(tick.mock.calls.length).toBeGreaterThanOrEqual(3);
      detectores[0].segurar = false;
      detectores[0].retidas[0].resolver();
      await dormir(600);
      expect(detectores[0].observacoes.length).toBeGreaterThanOrEqual(2);
    } finally {
      runtime.parar();
    }
  });

  it('ciclo lento não atrasa a leitura', async () => {
    const { runtime, vmix, leitor } = montar(gradeReal(-1_000));
    vmix.segurar('carregar A:item');
    runtime.iniciar();
    try {
      await dormir(1_100);
      // O primeiro ciclo criou o motor (no meio da grade) e está preso na carga de A; a leitura segue a cada 250 ms.
      expect(runtime.motor).not.toBeNull();
      expect(vmix.retidas.map((r) => r.chamada)).toEqual([expect.stringContaining('carregar A:item')]);
      expect(leitor.leituras).toBeGreaterThanOrEqual(3);
    } finally {
      runtime.parar();
      for (const retida of [...vmix.retidas]) retida.resolver();
    }
    await dormir(50);
    const leituras = leitor.leituras;
    await dormir(600);
    expect(leitor.leituras).toBe(leituras);
  });

  it('iniciar: ciclo e leitura a cada 250 ms, a saúde a cada 5 s; iniciar de novo não duplica; parar limpa tudo', async () => {
    jest.useFakeTimers({ now: h('09:00') });
    try {
      const { runtime, fonte, central } = montar(null);
      runtime.iniciar();
      runtime.iniciar();
      expect(jest.getTimerCount()).toBe(3);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(fonte.chamadas).toBe(4);
      expect(central.sinal).toEqual([]);
      await jest.advanceTimersByTimeAsync(59_000);
      expect(fonte.chamadas).toBe(240);
      // Um a cada 5 s, cada um logo depois de um ciclo concluído: saudável.
      expect(central.sinal).toEqual(Array(12).fill(true));
      runtime.parar();
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(120_000);
      expect(fonte.chamadas).toBe(240);
      expect(central.sinal).toHaveLength(12);
      // Depois de parar, iniciar volta a ligar os laços.
      runtime.iniciar();
      expect(jest.getTimerCount()).toBe(3);
      runtime.parar();
    } finally {
      jest.useRealTimers();
    }
  });

  it('com vigia, iniciar liga um laço a mais, de 500 ms, que só chama o vigia com a grade em andamento', async () => {
    jest.useFakeTimers({ now: h('09:00') });
    try {
      const vigia = new VigiaFalso();
      const { runtime, fonte } = montar(null, { vigia });
      runtime.iniciar();
      expect(jest.getTimerCount()).toBe(4);
      await jest.advanceTimersByTimeAsync(2_000);
      // Sem grade em andamento, o vigia não é chamado.
      expect(vigia.passos).toEqual([]);

      // Chega o preparo da grade: o motor nasce e o vigia passa a ser chamado a cada 500 ms.
      fonte.grade = grade([gravado('A', 30, '09:05')]);
      await jest.advanceTimersByTimeAsync(250);
      expect(runtime.motor).not.toBeNull();
      await jest.advanceTimersByTimeAsync(2_000);
      expect(vigia.passos).toHaveLength(4);
      expect(vigia.passos.map((p) => p.agora - vigia.passos[0].agora)).toEqual([0, 500, 1_000, 1_500]);
      runtime.parar();
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(vigia.passos).toHaveLength(4);
    } finally {
      jest.useRealTimers();
    }
  });
});
