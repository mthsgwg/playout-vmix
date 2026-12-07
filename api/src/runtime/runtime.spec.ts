import { AoMudarSinal } from '../adaptadores/vmix/detector-de-sinal';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { GradeDoDia, Instante } from '../motor';
import { grade, gravado, live, programaG, sinal } from '../motor/testes/fabricas';
import { AvisosFalsos, GcFalso, VmixFalso, esvaziar, terminou } from '../motor/testes/portas-falsas';
import { h, hms } from '../motor/testes/tempo';
import { Runtime } from './runtime';

// Jest falha o teste em qualquer rejeição sem dono: todos os testes daqui também conferem que ciclo, leitura,
// pulso e varredura nunca deixam uma escapar.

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
  segurarLeituras = false;
  segurarVarreduras = false;
  readonly leiturasRetidas: Array<Adiado<void>> = [];
  readonly varredurasRetidas: Array<Adiado<string[]>> = [];

  constructor(private readonly porta: VmixFalso) {}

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

class SinalDeVidaFalso {
  pulsos = 0;
  segurar = false;
  readonly retidos: Array<Adiado<void>> = [];

  async pulsar(): Promise<void> {
    this.pulsos++;
    if (this.segurar) {
      const retido = adiado();
      this.retidos.push(retido);
      await retido.promessa;
    }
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

/** Runtime com tudo falso; `ciclo(t)` acerta o relógio das portas antes (as chamadas saem com a hora). */
function montar(g: GradeDoDia | null = null) {
  const vmix = new VmixFalso();
  const gc = new GcFalso();
  const avisos = new AvisosFalsos();
  const leitor = new LeitorVmixFalso(vmix);
  const fonte = new FonteFalsa(g);
  const sinalDeVida = new SinalDeVidaFalso();
  const detectores: DetectorFalso[] = [];
  const linhas: string[] = [];
  const runtime = new Runtime({
    fonte,
    portas: { vmix, gc, avisos },
    vmix: leitor,
    criarDetector: (inputs, aoMudar) => {
      const detector = new DetectorFalso(inputs, aoMudar);
      detectores.push(detector);
      return detector;
    },
    sinalDeVida,
    log: { info: (msg) => linhas.push(`info: ${msg}`), erro: (msg) => linhas.push(`erro: ${msg}`) },
  });
  const ciclo = (agora: Instante) => {
    vmix.agora = agora;
    gc.agora = agora;
    return runtime.ciclo(agora);
  };
  const ler = (agora: Instante) => runtime.lerSinais(agora);
  return { runtime, vmix, gc, avisos, leitor, fonte, sinalDeVida, detectores, linhas, ciclo, ler };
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
      'erro: Grade de 2026-11-29 não pôde ser usada (grade inválida: primeiroNaoFixo); a data fica encerrada',
    ]);
    fonte.grade = grade([gravado('A', 30, '10:00')]);
    await ciclo(h('10:00'));
    expect(runtime.motor).toBeNull();
    expect(vmix.chamadas).toEqual([]);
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
  it('sinal de vida só com ciclo concluído nos últimos 10 s', async () => {
    const { runtime, vmix, sinalDeVida, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await runtime.pulsar(h('09:00'));
    expect(sinalDeVida.pulsos).toBe(0);

    // Ciclo sem motor (fora da grade) conta: o serviço está vivo.
    await ciclo(h('09:00'));
    expect(runtime.motor).toBeNull();
    await runtime.pulsar(h('09:00:10'));
    expect(sinalDeVida.pulsos).toBe(1);
    await runtime.pulsar(h('09:00:10') + 1);
    expect(sinalDeVida.pulsos).toBe(1);
    expect(linhas).toContain('erro: Sinal de vida suspenso: nenhum ciclo do relógio concluído nos últimos 10 s');

    // Ciclo preso num tick não conta como concluído: o último concluído é o das 09:50.
    await ciclo(h('09:50'));
    expect(runtime.motor).not.toBeNull();
    vmix.segurar('carregar A:item');
    const preso = ciclo(h('10:00'));
    await runtime.pulsar(h('10:00:10'));
    expect(sinalDeVida.pulsos).toBe(1);
    vmix.retida('carregar A:item').resolver();
    await preso;
    await runtime.pulsar(h('10:00:10'));
    expect(sinalDeVida.pulsos).toBe(2);
    expect(linhas).toContain('info: Sinal de vida retomado');
  });

  // Revisão final, I4: com motor, o que conta é o último tick bem-sucedido, não o ciclo que só capturou o erro.
  it('motor cujo tick lança sempre: nenhum pulso; quando o tick volta a funcionar, volta a pulsar', async () => {
    const { runtime, sinalDeVida, linhas, ciclo } = montar(grade([gravado('A', 30, '10:00')]));
    await ciclo(h('09:50'));
    const tick = jest.spyOn(runtime.motor!, 'tick').mockRejectedValue(new Error('linha quebrada'));
    for (let t = h('09:50') + 250; t <= h('09:51'); t += 250) await ciclo(t);

    await runtime.pulsar(h('09:51'));
    expect(sinalDeVida.pulsos).toBe(0);
    expect(linhas).toContain('erro: Sinal de vida suspenso: nenhum tick do motor bem-sucedido nos últimos 10 s');

    tick.mockRestore();
    await ciclo(h('09:51:01'));
    await runtime.pulsar(h('09:51:05'));
    expect(sinalDeVida.pulsos).toBe(1);
    expect(linhas).toContain('info: Sinal de vida retomado');
  });

  it('motor recém-criado ainda sem tick (esperando a decisão de sinal): a criação conta, por até 10 s', async () => {
    const { runtime, sinalDeVida, ciclo } = montar(grade([live('L', 'SRT-1', '10:00', '11:00')]));
    await ciclo(h('09:50'));
    await ciclo(h('09:50:02'));
    await runtime.pulsar(h('09:50:03'));
    expect(sinalDeVida.pulsos).toBe(1);
  });

  it('pulso em andamento: o seguinte não sai', async () => {
    const { runtime, sinalDeVida, ciclo } = montar(null);
    await ciclo(h('09:00'));
    sinalDeVida.segurar = true;
    const primeiro = runtime.pulsar(h('09:00:01'));
    expect(await terminou(runtime.pulsar(h('09:00:02')))).toBe(true);
    expect(sinalDeVida.pulsos).toBe(1);
    sinalDeVida.retidos[0].resolver();
    await primeiro;
    sinalDeVida.segurar = false;
    await runtime.pulsar(h('09:00:03'));
    expect(sinalDeVida.pulsos).toBe(2);
  });

  it('sem sinal de vida configurado, pulsar não faz nada', async () => {
    const vmix = new VmixFalso();
    const runtime = new Runtime({
      fonte: new FonteFalsa(null),
      portas: { vmix, gc: new GcFalso(), avisos: new AvisosFalsos() },
      vmix: new LeitorVmixFalso(vmix),
      criarDetector: (inputs, aoMudar) => new DetectorFalso(inputs, aoMudar),
      sinalDeVida: null,
      log: { info: () => undefined, erro: () => undefined },
    });
    await runtime.ciclo(h('09:00'));
    await expect(runtime.pulsar(h('09:00:01'))).resolves.toBeUndefined();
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

  it('iniciar: ciclo e leitura a cada 250 ms, pulso a cada 60 s; iniciar de novo não duplica; parar limpa tudo', async () => {
    jest.useFakeTimers({ now: h('09:00') });
    try {
      const { runtime, fonte, sinalDeVida } = montar(null);
      runtime.iniciar();
      runtime.iniciar();
      expect(jest.getTimerCount()).toBe(3);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(fonte.chamadas).toBe(4);
      await jest.advanceTimersByTimeAsync(59_000);
      expect(fonte.chamadas).toBe(240);
      expect(sinalDeVida.pulsos).toBe(1);
      runtime.parar();
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(120_000);
      expect(fonte.chamadas).toBe(240);
      expect(sinalDeVida.pulsos).toBe(1);
      // Depois de parar, iniciar volta a ligar os laços.
      runtime.iniciar();
      expect(jest.getTimerCount()).toBe(3);
      runtime.parar();
    } finally {
      jest.useRealTimers();
    }
  });
});
