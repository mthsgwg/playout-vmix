import { estadoDesejado } from './estado-desejado';
import { Executor, Ocorrencia } from './executor';
import { linhaDoTempo } from './linha-do-tempo';
import { Fato, GradeDoDia, TEMPOS_PADRAO } from './tipos';
import { gravado, grade, live, sinal } from './testes/fabricas';
import { GcFalso, VmixFalso } from './testes/portas-falsas';
import { h } from './testes/tempo';

const T = TEMPOS_PADRAO;

// O "G da Tarefa 5" (estado-desejado.spec.ts).
const G = gravado('G', 45, '12:00', {
  gcs: [
    { gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5_000, duracaoMs: 8_000 },
    { gcPadraoId: 'gc2', referencia: 'fim', deslocamentoMs: 120_000, duracaoMs: 10_000 },
  ],
});

/**
 * Executor novo com portas falsas. `aplicar(hora)` faz o que o Motor faz a cada tick: acerta o relógio das
 * portas, projeta a linha com os fatos até aqui, calcula o estado desejado e aplica. `fatos` junta os
 * iniciais e os devolvidos; com `realimentar: false` a linha só vê os iniciais (prova uma garantia do próprio
 * executor, sem a ajuda da linha recalculada).
 */
function montar(g: GradeDoDia, { iniciais = [] as Fato[], realimentar = true } = {}) {
  const vmix = new VmixFalso();
  const gc = new GcFalso();
  const executor = new Executor({ vmix, gc }, T);
  const fatos: Fato[] = [...iniciais];
  const ocorrencias: Ocorrencia[] = [];
  const aplicar = async (hora: string) => {
    const agora = h(hora);
    vmix.agora = agora;
    gc.agora = agora;
    const linha = linhaDoTempo(g, realimentar ? fatos : iniciais, T);
    const resultado = await executor.aplicar(estadoDesejado(g, linha, agora, T), agora);
    fatos.push(...resultado.fatos);
    ocorrencias.push(...resultado.ocorrencias);
    return resultado;
  };
  return { vmix, gc, executor, fatos, ocorrencias, aplicar };
}

const noAr = (chamadas: string[]) => chamadas.filter((c) => c.includes(' noAr '));

describe('Executor', () => {
  it('entrada natural: transição do segmento e posição 0', async () => {
    const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00', { transicao: { tipo: 'fade', duracaoMs: 1000 } })]));
    await aplicar('09:58');
    await aplicar('10:00');
    expect(vmix.chamadas).toEqual(['09:58:00 carregar A:item C:/videos/A.mp4', '10:00:00 noAr carregado:A:item fade:1000 pos:0']);
  });

  it('retomada no meio (foco de revisão 1): corte e posição pelo relógio', async () => {
    const { vmix, aplicar } = montar(grade([gravado('G', 45, '12:00')]));
    await aplicar('12:20');
    expect(vmix.chamadas).toEqual(['12:20:00 carregar G:item C:/videos/G.mp4', '12:20:00 noAr carregado:G:item corte pos:1200000']);
  });

  it('retomada com menos de 30 s restantes vai para a contingência', async () => {
    const { vmix, aplicar } = montar(grade([gravado('G', 45, '12:00')]));
    await aplicar('12:44:40');
    expect(noAr(vmix.chamadas)).toEqual(['12:44:40 noAr fixo:contingencia corte pos:0']);
  });

  it('fora da grade sem nada aplicado não envia fonte', async () => {
    for (const hora of ['09:00', '10:40']) {
      const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
      await aplicar(hora);
      expect(noAr(vmix.chamadas)).toEqual([]);
    }
  });

  it('ao sair do último item corta para a Rede Minas', async () => {
    const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
    await aplicar('10:00');
    await aplicar('10:30');
    expect(vmix.chamadas).toContain('10:30:00 noAr fixo:redeMinas corte pos:0');
  });

  it('falha ao carregar vira um fato só (foco de revisão 4)', async () => {
    // Sem realimentar: a linha continua pedindo A, então quem não repete é o executor.
    const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
    vmix.falharCarregar('C:/videos/A.mp4');
    await aplicar('09:58');
    await aplicar('09:58:01');
    expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', em: h('09:58') }]);
    expect(vmix.chamadas.filter((c) => c.includes(' carregar '))).toEqual(['09:58:00 carregar A:item C:/videos/A.mp4']);
  });

  it('contingência que falha vai para a tela de segurança', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30, '11:00')]));
    vmix.falharNoAr('fixo:contingencia');
    await aplicar('10:00');
    await aplicar('10:30');
    expect(vmix.chamadas).toContain('10:30:00 noAr fixo:telaSeguranca corte pos:0');
    expect(ocorrencias).toEqual([{ tipo: 'fonteFixaFalhou', papel: 'contingencia', em: h('10:30') }]);

    // A contingência pedida conta como aplicada: o tick seguinte não tenta de novo.
    const antes = vmix.chamadas.length;
    await aplicar('10:30:01');
    expect(vmix.chamadas.slice(antes)).toEqual([]);
    expect(ocorrencias).toHaveLength(1);
  });

  it('GCs pela diferença; GC que falha não é repetido', async () => {
    const { gc, ocorrencias, aplicar } = montar(grade([G]));
    gc.falharGc('gc2');
    for (const hora of ['12:00:05', '12:00:13', '12:43:00', '12:43:01']) await aplicar(hora);
    expect(gc.chamadas).toEqual(['12:00:05 gc entrar gc1', '12:00:13 gc sair gc1', '12:43:00 gc entrar gc2']);
    expect(ocorrencias).toEqual([{ tipo: 'gcFalhou', gcPadraoId: 'gc2', itemId: 'G', em: h('12:43:00') }]);

    // Depois de sair de desejado.gcs, o mesmo id volta a ser tentado (aqui, no item seguinte).
    const gcX = [{ gcPadraoId: 'gcX', referencia: 'inicio' as const, deslocamentoMs: 0, duracaoMs: 10_000 }];
    const outro = montar(grade([gravado('A', 30, '10:00', { gcs: gcX }), gravado('B', 30, undefined, { gcs: gcX })]));
    outro.gc.falharGc('gcX');
    for (const hora of ['10:00', '10:00:05', '10:00:10', '10:30']) await outro.aplicar(hora);
    expect(outro.gc.chamadas).toEqual(['10:00:00 gc entrar gcX', '10:30:00 gc entrar gcX']);
    expect(outro.ocorrencias.map((o) => o.tipo === 'gcFalhou' && o.itemId)).toEqual(['A', 'B']);
  });

  it('gravação pela diferença', async () => {
    const { vmix, aplicar } = montar(grade([gravado('D', 40, '09:30', { gravar: true })]));
    for (const hora of ['09:30', '09:31', '10:10']) await aplicar(hora);
    expect(vmix.chamadas.filter((c) => c.includes('gravacao'))).toEqual([
      '09:30:00 gravacao iniciar',
      '10:10:00 gravacao parar',
    ]);
  });

  it('manual não envia nada; retomar força a fonte com corte', async () => {
    // O GC de 10:05 entraria se não fosse o manual.
    const gcs = [{ gcPadraoId: 'gcA', referencia: 'inicio' as const, deslocamentoMs: 5 * 60_000, duracaoMs: 30_000 }];
    const { vmix, gc, executor, aplicar } = montar(grade([gravado('A', 30, '10:00', { gcs })]));
    await aplicar('10:00');

    executor.assumirManual();
    expect(executor.manual).toBe(true);
    const antes = vmix.chamadas.length;
    expect(await aplicar('10:05')).toEqual({ fatos: [], ocorrencias: [] });
    expect(vmix.chamadas.slice(antes)).toEqual([]);
    expect(gc.chamadas).toEqual([]);

    executor.retomar();
    expect(executor.manual).toBe(false);
    await aplicar('10:06');
    expect(vmix.chamadas.slice(antes)).toEqual(['10:06:00 noAr carregado:A:item corte pos:360000']);
  });

  it('retomar depois do fim da grade corta para a Rede Minas', async () => {
    const { vmix, executor, aplicar } = montar(grade([gravado('A', 30, '10:00')]));
    await aplicar('10:00');
    executor.assumirManual();
    executor.retomar();
    await aplicar('10:40');
    expect(vmix.chamadas).toContain('10:40:00 noAr fixo:redeMinas corte pos:0');

    // Também antes do primeiro item, mesmo sem nada aplicado antes.
    const antes = montar(grade([gravado('A', 30, '10:00')]));
    antes.executor.assumirManual();
    antes.executor.retomar();
    await antes.aplicar('09:00');
    expect(noAr(antes.vmix.chamadas)).toEqual(['09:00:00 noAr fixo:redeMinas corte pos:0']);
  });

  it('descarrega o que não é mais necessário', async () => {
    const { vmix, aplicar } = montar(grade([gravado('A', 30, '10:00'), gravado('B', 30)]));
    await aplicar('10:00');
    await aplicar('10:30');
    expect(vmix.chamadas).toContain('10:30:00 descarregar A:item');

    // Mas não o que ainda está no ar: Rede Minas e tela de segurança falham, A continua no ar.
    const sem = montar(grade([gravado('A', 30, '10:00')]));
    sem.vmix.falharNoAr('fixo:redeMinas');
    sem.vmix.falharNoAr('fixo:telaSeguranca');
    await sem.aplicar('10:00');
    await sem.aplicar('10:30');
    expect(noAr(sem.vmix.chamadas)).toEqual([
      '10:00:00 noAr carregado:A:item corte pos:0',
      '10:30:00 noAr fixo:redeMinas corte pos:0',
      '10:30:00 noAr fixo:telaSeguranca corte pos:0',
    ]);
    expect(sem.vmix.chamadas.filter((c) => c.includes(' descarregar '))).toEqual([]);
    expect(sem.ocorrencias).toEqual([{ tipo: 'fonteFixaFalhou', papel: 'redeMinas', em: h('10:30') }]);
  });

  it('arquivo que falha ao entrar no ar vira um fato só', async () => {
    const { vmix, fatos, aplicar } = montar(grade([gravado('A', 30, '10:00')]), { realimentar: false });
    vmix.falharNoAr('carregado:A:item');
    await aplicar('10:00');
    await aplicar('10:00:01');
    expect(noAr(vmix.chamadas)).toEqual(['10:00:00 noAr carregado:A:item corte pos:0']);
    expect(fatos).toEqual([{ tipo: 'arquivoFalhou', itemId: 'A', alvo: 'item', em: h('10:00') }]);
  });

  it('live e gravação que falham viram ocorrência e são tentadas de novo', async () => {
    const { vmix, ocorrencias, aplicar } = montar(grade([live('L', 'SRT-1', '10:00', '11:00', { gravar: true })]), {
      iniciais: [sinal('SRT-1', true, '09:59')],
    });
    vmix.falharNoAr('srt:SRT-1');
    vmix.falharGravacao();
    await aplicar('10:00');
    await aplicar('10:00:01');
    expect(vmix.chamadas).toEqual([
      '10:00:00 noAr srt:SRT-1 corte pos:0',
      '10:00:00 gravacao iniciar',
      '10:00:01 noAr srt:SRT-1 corte pos:0',
      '10:00:01 gravacao iniciar',
    ]);
    expect(ocorrencias).toEqual([
      { tipo: 'liveFalhou', input: 'SRT-1', em: h('10:00') },
      { tipo: 'gravacaoFalhou', em: h('10:00') },
      { tipo: 'liveFalhou', input: 'SRT-1', em: h('10:00:01') },
      { tipo: 'gravacaoFalhou', em: h('10:00:01') },
    ]);
  });

  it('GC não entra sobre a contingência posta no lugar do item quase no fim', async () => {
    const g = grade([
      gravado('G', 45, '12:00', {
        gcs: [{ gcPadraoId: 'gcFim', referencia: 'fim', deslocamentoMs: 25_000, duracaoMs: 20_000 }],
      }),
    ]);
    expect(estadoDesejado(g, linhaDoTempo(g, [], T), h('12:44:40'), T).gcs).toEqual(['gcFim']);

    const { vmix, gc, aplicar } = montar(g);
    await aplicar('12:44:40');
    expect(noAr(vmix.chamadas)).toEqual(['12:44:40 noAr fixo:contingencia corte pos:0']);
    expect(gc.chamadas).toEqual([]);
  });
});
